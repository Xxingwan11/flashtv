import type { Context, Hono } from "hono";
import {
  BackupPayloadSchema,
  SiteConfigSchema,
  type Role,
  type SiteConfig,
  type SourceConfig,
  type User,
} from "../../shared/schema.js";
import type { LruTtlCache } from "../engine/cache.js";
import type { CircuitBreaker } from "../engine/circuit.js";
import { canRoleAccessSource } from "../engine/maccms.js";
import type { MetricsTracker } from "../engine/metrics.js";
import type { StorageAdapter } from "../storage/types.js";

export interface SiteDeps {
  storage: StorageAdapter;
  metrics?: MetricsTracker;
  circuit?: CircuitBreaker;
  cache?: LruTtlCache<string>;
}

type Vars = { uid?: string; role?: string };
const roleOf = (c: Context): Role => {
  const r = (c as Context<{ Variables: Vars }>).get("role");
  return r === "admin" || r === "vip" || r === "guest" ? r : "guest";
};
const isExpired = (iso?: string): boolean => !!iso && Date.parse(iso) <= Date.now();
const hostOf = (api: string): string => {
  try { return new URL(api).hostname; } catch { return ""; }
};

function circuitBreakdown(circuit: CircuitBreaker | undefined, sources: SourceConfig[]) {
  const domains: Record<string, string> = {};
  if (circuit) {
    const internal = (circuit as unknown as { domains?: Map<string, { state: string }> }).domains;
    if (internal) for (const [d, r] of internal) domains[d] = r.state;
    for (const s of sources) {
      const h = hostOf(s.api);
      if (h && !(h in domains)) {
        try {
          domains[h] = circuit.state(h);
        } catch {
          /* ignore */
        }
      }
    }
  }
  const counts = { CLOSED: 0, OPEN: 0, HALF_OPEN: 0 };
  for (const st of Object.values(domains)) {
    if (st === "CLOSED" || st === "OPEN" || st === "HALF_OPEN") counts[st] += 1;
  }
  return { ...counts, domains };
}

export function registerSite(app: Hono, deps: SiteDeps): void {
  const { storage } = deps;
  const adminOnly = (c: Context) => (roleOf(c) === "admin" ? null : c.json({ error: "forbidden" }, 403));

  app.get("/api/site/config", async (c) => {
    const cfg = await storage.getSiteConfig().catch(() => null);
    const base = {
      siteName: cfg?.siteName || "FlashTV",
      logoUrl: cfg?.logoUrl ?? "",
      announcement: cfg?.announcement ?? "",
      danmuApiUrl: cfg?.danmuApiUrl ?? "",
      openlistUrl: cfg?.openlistUrl ?? "",
    };
    if (roleOf(c) === "admin") return c.json({ ...base, m3u8AdRules: cfg?.m3u8AdRules ?? [] });
    return c.json(base);
  });

  app.put("/api/site/config", async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const parsed = SiteConfigSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: "invalid site config" }, 400);
    const existing = await storage.getSiteConfig().catch(() => null);
    const config: SiteConfig = {
      siteName: parsed.data.siteName,
      logoUrl: parsed.data.logoUrl ?? existing?.logoUrl,
      announcement: parsed.data.announcement,
      danmuApiUrl: parsed.data.danmuApiUrl ?? existing?.danmuApiUrl,
      openlistUrl: parsed.data.openlistUrl ?? existing?.openlistUrl,
      m3u8AdRules:
        body && "m3u8AdRules" in body ? parsed.data.m3u8AdRules : (existing?.m3u8AdRules ?? []),
    };
    await storage.setSiteConfig(config);
    return c.json({ ok: true, config });
  });

  app.get("/api/admin/backup", async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const payload = BackupPayloadSchema.parse({
      version: 1,
      exportedAt: new Date().toISOString(),
      siteConfig: await storage.getSiteConfig().catch(() => null),
      sources: await storage.listSources().catch(() => []),
      favorites: await storage.listFavorites().catch(() => []),
      progress: await storage.listProgress().catch(() => []),
    });
    return c.json(payload);
  });

  app.post("/api/admin/backup", async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const body = await c.req.json().catch(() => null);
    const parsed = BackupPayloadSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: "invalid backup" }, 400);
    const data = parsed.data;
    if (data.siteConfig) await storage.setSiteConfig(data.siteConfig);
    for (const s of data.sources) await storage.upsertSource(s);
    for (const f of data.favorites) await storage.addFavorite(f);
    for (const p of data.progress) await storage.setProgress(p);
    return c.json({ ok: true, sources: data.sources.length, favorites: data.favorites.length, progress: data.progress.length });
  });

  app.get("/api/admin/dashboard", async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const sources = await storage.listSources().catch(() => []);
    const health = await storage.listHealth().catch(() => []);
    const online = health.filter((h) => h.status === "ok").length;
    const onlineRate = sources.length ? online / sources.length : 0;
    const avgLatencyMs = health.length ? health.reduce((a, h) => a + h.latencyMs, 0) / health.length : 0;
    const circuit = circuitBreakdown(deps.circuit, sources);
    const stats = deps.cache?.stats() ?? { hits: 0, misses: 0, size: 0 };
    const hitRate = stats.hits + stats.misses ? stats.hits / (stats.hits + stats.misses) : 0;
    const metrics = deps.metrics?.snapshot() ?? { date: new Date().toISOString().slice(0, 10), searchCount: 0, playCount: 0, topSearches: [] };
    return c.json({
      onlineRate,
      avgLatencyMs,
      sources: { total: sources.length, online, onlineRate, avgLatencyMs },
      circuit,
      circuitBreakdown: circuit,
      cache: { ...stats, hitRate },
      metrics,
      date: metrics.date,
      searchCount: metrics.searchCount,
      playCount: metrics.playCount,
      topSearches: metrics.topSearches,
    });
  });
  // Tokenized subscriptions: subToken never sets session role, so it cannot reach /api/admin/*.
  const subUser = async (c: Context): Promise<User | null> => {
    const token = (c.req.query("token") ?? "").trim();
    if (!token) return null;
    const user = await storage.getUserBySubToken(token).catch(() => null);
    return user && !user.disabled && !isExpired(user.expiresAt) ? user : null;
  };
  const visibleSources = async (user: User): Promise<SourceConfig[]> => {
    const all = await storage.listSources().catch(() => []);
    return all.filter((s) => {
      if (s.enabled === false) return false;
      if (!canRoleAccessSource(user.role, s.visibility ?? "public")) return false;
      if (deps.circuit) {
        const h = hostOf(s.api);
        if (h) {
          try {
            if (deps.circuit.state(h) === "OPEN") return false;
          } catch {
            /* ignore */
          }
        }
      }
      return true;
    });
  };

  app.get("/api/provide/tvbox", async (c) => {
    const user = await subUser(c);
    if (!user) return c.json({ error: "unauthorized" }, 401);
    const list = await visibleSources(user);
    return c.json({
      sites: list.map((s) => ({ key: s.id, name: s.name, type: s.type === "custom_http" ? 0 : 1, api: s.api })),
    });
  });

  app.get("/api/provide/vod", async (c) => {
    const user = await subUser(c);
    if (!user) return c.json({ error: "unauthorized" }, 401);
    const list = await visibleSources(user);
    const items = list.map((s) => ({ vod_id: s.id, vod_name: s.name, vod_pic: "", vod_year: "", type_name: "" }));
    return c.json({ code: 1, msg: "ok", page: 1, pagecount: 1, limit: items.length, total: items.length, list: items });
  });
}
