import { Hono } from "hono";
import { isAllowedUntrustedUrl } from "../shared/schema.js";
import { LruTtlCache } from "./engine/cache.js";
import { EmbyClient, type FetchFn } from "./engine/emby.js";
import { filterM3u8 } from "./engine/m3u8.js";
import { MaccmsClient } from "./engine/maccms.js";
import { registerDetail } from "./routes/detail.js";
import { registerLibrary } from "./routes/library.js";
import { registerSearch } from "./routes/search.js";
import { registerSources } from "./routes/sources.js";
import type { StorageAdapter } from "./storage/types.js";

export interface CreateAppOptions {
  storage: StorageAdapter;
  emby?: EmbyClient | null;
  authPassword?: string;
  cache?: LruTtlCache<string>;
  fetcher?: FetchFn;
  maccms?: MaccmsClient;
  embySourceId?: string;
}

export function createApp(opts: CreateAppOptions): Hono {
  const app = new Hono();

  app.use("/api/*", async (c, next) => {
    if (!opts.authPassword || c.req.path === "/api/health") return next();
    const pwd = c.req.header("X-FlashTV-Password") ?? "";
    const auth = c.req.header("Authorization") ?? "";
    const bearer = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length) : "";
    if (pwd === opts.authPassword || bearer === opts.authPassword) return next();
    return c.json({ error: "unauthorized" }, 401);
  });

  app.get("/api/health", (c) => c.json({ ok: true }));

  const shared = { storage: opts.storage, emby: opts.emby ?? null, maccms: opts.maccms, embySourceId: opts.embySourceId };
  registerSearch(app, shared);
  registerDetail(app, shared);
  registerLibrary(app, opts.storage);
  registerSources(app, opts.storage);

  // SSRF-guarded m3u8 proxy with ad filtering. No dedicated route file exists.
  app.get("/api/m3u8", async (c) => {
    const url = (c.req.query("url") ?? "").trim();
    if (!url) return c.json({ error: "missing url" }, 400);
    if (!isAllowedUntrustedUrl(url)) return c.json({ error: "blocked url" }, 403);
    const cached = opts.cache?.get(url);
    if (cached !== undefined) {
      return new Response(cached, { headers: { "Content-Type": "application/vnd.apple.mpegurl" } });
    }
    const fetcher: FetchFn = opts.fetcher ?? fetch;
    let res: Response;
    try {
      res = await fetcher(url);
    } catch {
      return c.json({ error: "fetch failed" }, 502);
    }
    if (!res.ok) return c.json({ error: `upstream ${res.status}` }, 502);
    const filtered = filterM3u8(await res.text(), url);
    opts.cache?.set(url, filtered);
    return new Response(filtered, { headers: { "Content-Type": "application/vnd.apple.mpegurl" } });
  });

  return app;
}
