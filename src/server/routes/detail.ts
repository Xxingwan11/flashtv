import type { Context, Hono } from "hono";
import { type Episode, type Role, isAllowedUntrustedUrl } from "../../shared/schema.js";
import type { EmbyClient } from "../engine/emby.js";
import { MaccmsClient, canRoleAccessSource } from "../engine/maccms.js";
import type { MetricsTracker } from "../engine/metrics.js";
import { signM3u8Url } from "../engine/security.js";
import type { StorageAdapter } from "../storage/types.js";

export interface DetailDeps {
  storage: StorageAdapter;
  emby?: EmbyClient | null;
  maccms?: MaccmsClient;
  embySourceId?: string;
  metrics?: MetricsTracker;
  signingSecret?: string;
  prewarmM3u8?: (url: string) => void;
}

const M3U8_RE = /\.m3u8(\?|$)/i;

async function attachProxyUrls(episodes: Episode[], signingSecret?: string): Promise<Episode[]> {
  if (!signingSecret) return episodes;
  return Promise.all(
    episodes.map(async (ep) => {
      if (!M3U8_RE.test(ep.url)) return ep;
      if (!isAllowedUntrustedUrl(ep.url)) return ep;
      const { exp, sig } = await signM3u8Url(signingSecret, ep.url, 3600);
      const proxyUrl = `/api/m3u8?url=${encodeURIComponent(ep.url)}&exp=${exp}&sig=${sig}`;
      return { ...ep, proxyUrl };
    }),
  );
}

type Vars = { uid?: string; role?: string };
const roleOf = (c: Context): Role => {
  const r = (c as Context<{ Variables: Vars }>).get("role");
  if (r === undefined || r === null || r === "") return "admin";
  return r === "admin" || r === "vip" || r === "guest" ? r : "admin";
};

export function registerDetail(app: Hono, deps: DetailDeps): void {
  const client = () => deps.maccms ?? new MaccmsClient();
  const embySourceId = deps.embySourceId ?? "emby";

  app.get("/api/detail", async (c) => {
    const source = (c.req.query("source") ?? "").trim();
    const id = (c.req.query("id") ?? "").trim();
    if (!source || !id) return c.json({ error: "missing source or id" }, 400);
    const role = roleOf(c);

    if (deps.emby && source === embySourceId) {
      if (role === "guest") return c.json({ error: "forbidden" }, 403);
      const d = await deps.emby.detail(id);
      if (!d) return c.json({ error: "not found" }, 404);
      deps.metrics?.recordPlay();
      return c.json({ ...d, episodes: await attachProxyUrls(d.episodes, deps.signingSecret) });
    }
    const cfg = (await deps.storage.listSources().catch(() => [])).find((s) => s.id === source);
    if (!cfg) return c.json({ error: "unknown source" }, 404);
    if (!canRoleAccessSource(role, cfg.visibility ?? "public")) {
      return c.json({ error: "forbidden" }, 403);
    }
    const d = await client().detailOne(
      { id: cfg.id, name: cfg.name, api: cfg.api, type: cfg.type, visibility: cfg.visibility },
      id,
    );
    if (!d) return c.json({ error: "not found" }, 404);
    deps.metrics?.recordPlay();
    const episodes = await attachProxyUrls(d.episodes, deps.signingSecret);
    if (episodes[0]?.url && M3U8_RE.test(episodes[0].url)) deps.prewarmM3u8?.(episodes[0].url);
    return c.json({ ...d, episodes });
  });
}
