import { Hono } from "hono";
import type { Context } from "hono";
import { isAllowedUntrustedUrl } from "../shared/schema.js";
import { LruTtlCache } from "./engine/cache.js";
import { CircuitBreaker } from "./engine/circuit.js";
import { EmbyClient, type FetchFn } from "./engine/emby.js";
import { filterM3u8 } from "./engine/m3u8.js";
import { MaccmsClient } from "./engine/maccms.js";
import type { MetricsTracker } from "./engine/metrics.js";
import { MAX_IMG_BYTES, MAX_KEY_BYTES, MAX_M3U8_BYTES, MAX_SEG_BYTES, SafeFetchError, safeFetchBytes, safeFetchStream, safeFetchText } from "./engine/safe_fetch.js";
import { TokenBucketLimiter, verifyM3u8Signature, verifySessionToken } from "./engine/security.js";
import { registerDetail } from "./routes/detail.js";
import { registerLibrary } from "./routes/library.js";
import { registerSearch } from "./routes/search.js";
import { registerSite } from "./routes/site.js";
import { registerSources } from "./routes/sources.js";
import { registerUsers } from "./routes/users.js";
import type { StorageAdapter } from "./storage/types.js";

export interface CreateAppOptions {
  storage: StorageAdapter;
  emby?: EmbyClient | null;
  authPassword?: string;
  requireAuth?: boolean;
  requireSignedM3u8?: boolean;
  signingSecret?: string;
  sessionSecret?: string;
  cache?: LruTtlCache<string>;
  fetcher?: FetchFn;
  maccms?: MaccmsClient;
  embySourceId?: string;
  metrics?: MetricsTracker;
  limiter?: TokenBucketLimiter;
  circuit?: CircuitBreaker;
}

type Vars = { uid?: string; role?: string };

const PUBLIC_PATHS = new Set([
  "/api/health",
  "/api/auth/login",
  "/api/auth/register",
  "/api/auth/logout",
  "/api/site/config",
  "/api/m3u8",
  "/api/m3u8/key",
  "/api/m3u8/seg",
  "/api/img",
]);

const isPublicPath = (path: string): boolean =>
  PUBLIC_PATHS.has(path) || path.startsWith("/api/provide/");

const isExpired = (iso?: string): boolean => !!iso && Date.parse(iso) <= Date.now();

const clientIp = (c: Context): string =>
  c.req.header("cf-connecting-ip") ?? c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";

/** Sniff image bytes; returns a safe image Content-Type or null (reject HTML/script/SVG). */
const sniffImageContentType = (bytes: Uint8Array, contentType: string | null): string | null => {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) return "image/png";
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61
  ) return "image/gif";
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return "image/webp";
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70 &&
    bytes[8] === 0x61 && bytes[9] === 0x76 && bytes[10] === 0x69 && bytes[11] === 0x66
  ) return "image/avif";
  const ct = (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (ct.startsWith("image/") && !ct.includes("svg")) return ct;
  return null;
};

const sessionCookie = (c: Context): string => {
  const raw = c.req.header("Cookie") ?? c.req.header("cookie") ?? "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    if (part.slice(0, idx).trim() === "flashtv_session") return part.slice(idx + 1).trim();
  }
  return "";
};

export function createApp(opts: CreateAppOptions): Hono {
  const app = new Hono();
  const sessionSecret = opts.sessionSecret ?? opts.signingSecret ?? "flashtv-dev-secret";
  const signingSecret = opts.signingSecret ?? opts.sessionSecret ?? "flashtv-dev-secret";
  const m3u8Limiter = opts.limiter ?? new TokenBucketLimiter(120, 20);
  const m3u8Cache = opts.cache ?? new LruTtlCache<string>(300, 10 * 60 * 1000);
  const keyCache = new LruTtlCache<Uint8Array>(300, 60 * 60 * 1000);

  app.use("*", async (c, next) => {
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Frame-Options", "DENY");
    c.header(
      "Content-Security-Policy",
      "default-src 'self'; img-src * data: blob:; media-src * blob:; connect-src 'self' *; style-src 'self' 'unsafe-inline'; script-src 'self'; worker-src 'self' blob:",
    );
    await next();
  });

  app.use("/api/*", async (c, next) => {
    const ctx = c as unknown as Context<{ Variables: Vars }>;
    const pwd = c.req.header("X-FlashTV-Password") ?? "";
    const auth = c.req.header("Authorization") ?? "";
    const bearer = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : "";
    if (opts.authPassword && (pwd === opts.authPassword || (!!bearer && bearer === opts.authPassword))) {
      ctx.set("uid", "admin");
      ctx.set("role", "admin");
      return next();
    }
    const candidates = [bearer, sessionCookie(c)].filter((t) => t.length > 0);
    for (const token of candidates) {
      const payload = await verifySessionToken(sessionSecret, token).catch(() => null);
      if (!payload) continue;
      if (payload.role !== "admin" && payload.role !== "vip" && payload.role !== "guest") continue;
      if (payload.uid === "admin" && opts.authPassword) {
        ctx.set("uid", "admin");
        ctx.set("role", "admin");
        return next();
      }
      const user = await opts.storage.getUserById(payload.uid).catch(() => null);
      if (!user || user.disabled || isExpired(user.expiresAt)) continue;
      ctx.set("uid", user.id);
      ctx.set("role", user.role);
      return next();
    }
    // 3. Backward compatible open mode: no password configured and auth not required.
    if (!opts.authPassword && !opts.requireAuth) {
      ctx.set("uid", "admin");
      ctx.set("role", "admin");
      return next();
    }
    if (isPublicPath(c.req.path)) return next();
    return c.json({ error: "unauthorized" }, 401);
  });

  app.get("/api/health", (c) => c.json({ ok: true }));

  registerUsers(app, { storage: opts.storage, sessionSecret, limiter: opts.limiter, authPassword: opts.authPassword });
  registerSite(app, { storage: opts.storage, metrics: opts.metrics, circuit: opts.circuit, cache: opts.cache });
  registerSources(app, opts.storage, { fetcher: opts.fetcher });
  const prewarmM3u8 = (url: string): void => {
    if (!url || !isAllowedUntrustedUrl(url) || m3u8Cache.get(url) !== undefined) return;
    void (async () => {
      try {
        const r = await safeFetchText(url, { maxBytes: MAX_M3U8_BYTES, fetcher: opts.fetcher, timeoutMs: 5000 });
        const siteConfig = await opts.storage.getSiteConfig().catch(() => null);
        const filtered = filterM3u8(r.text, r.finalUrl, {
          adHosts: siteConfig?.m3u8AdRules ?? [],
          rewriteKeyUri: (u) => `/api/m3u8/key?url=${encodeURIComponent(u)}`,
          rewriteVariantUri: (u) => `/api/m3u8?url=${encodeURIComponent(u)}`,
        });
        m3u8Cache.set(url, filtered);
      } catch {
        /* best-effort prewarm */
      }
    })();
  };

  const searchDetailShared = {
    storage: opts.storage,
    emby: opts.emby ?? null,
    maccms: opts.maccms,
    embySourceId: opts.embySourceId,
    metrics: opts.metrics,
    fetcher: opts.fetcher,
    signingSecret,
    prewarmM3u8,
  };
  registerSearch(app, searchDetailShared);
  registerDetail(app, searchDetailShared);
  registerLibrary(app, opts.storage);

  // SSRF-guarded m3u8 proxy with ad filtering.
  app.get("/api/m3u8", async (c) => {
    const ctx = c as unknown as Context<{ Variables: Vars }>;
    const uid = ctx.get("uid");
    if (!m3u8Limiter.allow(uid ? `u:${uid}` : `ip:${clientIp(c)}`)) {
      return c.json({ error: "too many requests" }, 429);
    }
    const url = (c.req.query("url") ?? "").trim();
    if (!url) return c.json({ error: "missing url" }, 400);
    if (!isAllowedUntrustedUrl(url)) return c.json({ error: "blocked url" }, 403);
    if (opts.requireSignedM3u8 && !ctx.get("role")) {
      const exp = Number(c.req.query("exp") ?? "");
      const sig = c.req.query("sig") ?? "";
      const ok = sig
        ? await verifyM3u8Signature(signingSecret, url, exp, sig).catch(() => false)
        : false;
      if (!ok) return c.json({ error: "invalid signature" }, 403);
    }
    const tsRelayCached = c.req.query("ts") === "1";
    const cacheKey = tsRelayCached ? `ts=1 ${url}` : url;
    const cached = m3u8Cache.get(cacheKey);
    if (cached !== undefined) {
      return new Response(cached, { headers: { "Content-Type": "application/vnd.apple.mpegurl" } });
    }
    let text: string;
    let finalUrl = url;
    try {
      const r = await safeFetchText(url, { maxBytes: MAX_M3U8_BYTES, fetcher: opts.fetcher });
      text = r.text;
      finalUrl = r.finalUrl;
    } catch (err) {
      if (err instanceof SafeFetchError) {
        const status = err.status === 403 || err.status === 413 ? err.status : 502;
        return c.json({ error: err.message }, status as 403 | 413 | 502);
      }
      return c.json({ error: "fetch failed" }, 502);
    }
    const tsRelay = c.req.query("ts") === "1";
    const siteConfig = await opts.storage.getSiteConfig().catch(() => null);
    const filtered = filterM3u8(text, finalUrl, {
      adHosts: siteConfig?.m3u8AdRules ?? [],
      rewriteKeyUri: (u) => `/api/m3u8/key?url=${encodeURIComponent(u)}`,
      rewriteVariantUri: (u) =>
        tsRelay ? `/api/m3u8?ts=1&url=${encodeURIComponent(u)}` : `/api/m3u8?url=${encodeURIComponent(u)}`,
      ...(tsRelay ? { rewriteSegmentUri: (u: string) => `/api/m3u8/seg?url=${encodeURIComponent(u)}` } : {}),
    });
    m3u8Cache.set(tsRelay ? `ts=1 ${url}` : url, filtered);
    return new Response(filtered, { headers: { "Content-Type": "application/vnd.apple.mpegurl" } });
  });

  // SSRF-guarded 16-byte AES-128 key proxy (avoids upstream geo/CORS 444 on #EXT-X-KEY while .ts stays direct).
  app.get("/api/m3u8/key", async (c) => {
    const ctx = c as unknown as Context<{ Variables: Vars }>;
    const uid = ctx.get("uid");
    if (!m3u8Limiter.allow(uid ? `u:${uid}` : `ip:${clientIp(c)}`)) {
      return c.json({ error: "too many requests" }, 429);
    }
    const url = (c.req.query("url") ?? "").trim();
    if (!url) return c.json({ error: "missing url" }, 400);
    if (!isAllowedUntrustedUrl(url)) return c.json({ error: "blocked url" }, 403);
    if (opts.requireSignedM3u8 && !ctx.get("role")) {
      const exp = Number(c.req.query("exp") ?? "");
      const sig = c.req.query("sig") ?? "";
      const ok = sig ? await verifyM3u8Signature(signingSecret, url, exp, sig).catch(() => false) : false;
      if (!ok) return c.json({ error: "invalid signature" }, 403);
    }
    const cachedKey = keyCache.get(url);
    if (cachedKey) {
      return new Response(new Uint8Array(cachedKey), {
        headers: { "Content-Type": "application/octet-stream", "Cache-Control": "private, max-age=3600" },
      });
    }
    try {
      const { bytes } = await safeFetchBytes(url, {
        maxBytes: MAX_KEY_BYTES,
        fetcher: opts.fetcher,
        headers: { "User-Agent": "Mozilla/5.0" },
      });
      keyCache.set(url, bytes);
      return new Response(new Uint8Array(bytes), {
        headers: {
          "Content-Type": "application/octet-stream",
          "Cache-Control": "private, max-age=3600",
        },
      });
    } catch (err) {
      if (err instanceof SafeFetchError) {
        const status = err.status === 403 || err.status === 413 ? err.status : 502;
        return c.json({ error: err.message }, status as 403 | 413 | 502);
      }
      return c.json({ error: "fetch failed" }, 502);
    }
  });

  // SSRF-guarded .ts segment relay (12MB cap) for 高速中继 playback.
  app.get("/api/m3u8/seg", async (c) => {
    const ctx = c as unknown as Context<{ Variables: Vars }>;
    const uid = ctx.get("uid");
    if (!m3u8Limiter.allow(uid ? `u:${uid}` : `ip:${clientIp(c)}`)) {
      return c.json({ error: "too many requests" }, 429);
    }
    const url = (c.req.query("url") ?? "").trim();
    if (!url) return c.json({ error: "missing url" }, 400);
    if (!isAllowedUntrustedUrl(url)) return c.json({ error: "blocked url" }, 403);
    if (opts.requireSignedM3u8 && !ctx.get("role")) {
      const exp = Number(c.req.query("exp") ?? "");
      const sig = c.req.query("sig") ?? "";
      const ok = sig ? await verifyM3u8Signature(signingSecret, url, exp, sig).catch(() => false) : false;
      if (!ok) return c.json({ error: "invalid signature" }, 403);
    }
    try {
      const { stream, contentType } = await safeFetchStream(url, {
        maxBytes: MAX_SEG_BYTES,
        fetcher: opts.fetcher,
        headers: { "User-Agent": "Mozilla/5.0" },
      });
      return new Response(stream as unknown as BodyInit, {
        headers: {
          "Content-Type": contentType || "video/mp2t",
          "Cache-Control": "private, max-age=600",
        },
      });
    } catch (err) {
      if (err instanceof SafeFetchError) {
        const status = err.status === 403 || err.status === 413 ? err.status : 502;
        return c.json({ error: err.message }, status as 403 | 413 | 502);
      }
      return c.json({ error: "fetch failed" }, 502);
    }
  });

  // SSRF-guarded poster image proxy (5MB cap, douban hotlink headers, image sniff).
  app.get("/api/img", async (c) => {
    const ctx = c as unknown as Context<{ Variables: Vars }>;
    const uid = ctx.get("uid");
    if (!m3u8Limiter.allow(uid ? `u:${uid}` : `ip:${clientIp(c)}`)) {
      return c.json({ error: "too many requests" }, 429);
    }
    const url = (c.req.query("url") ?? "").trim();
    if (!url) return c.json({ error: "missing url" }, 400);
    if (!isAllowedUntrustedUrl(url)) return c.json({ error: "blocked url" }, 403);
    let host = "";
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      return c.json({ error: "blocked url" }, 403);
    }
    const headers: Record<string, string> = { "User-Agent": "Mozilla/5.0" };
    if (host.endsWith("doubanio.com") || host.endsWith("douban.com")) {
      headers["Referer"] = "https://movie.douban.com/";
    }
    try {
      const { bytes, contentType } = await safeFetchBytes(url, {
        maxBytes: MAX_IMG_BYTES,
        timeoutMs: 8000,
        fetcher: opts.fetcher,
        headers,
      });
      const type = sniffImageContentType(bytes, contentType);
      if (!type) return c.json({ error: "not an image" }, 415);
      return new Response(new Uint8Array(bytes), {
        headers: {
          "Content-Type": type,
          "Cache-Control": "public, max-age=86400, immutable",
        },
      });
    } catch (err) {
      if (err instanceof SafeFetchError) {
        const status = err.status === 403 || err.status === 413 ? err.status : 502;
        return c.json({ error: err.message }, status as 403 | 413 | 502);
      }
      return c.json({ error: "fetch failed" }, 502);
    }
  });

  return app;
}
