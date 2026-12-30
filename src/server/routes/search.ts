import type { Context, Hono } from "hono";
import type { Role, VideoItem } from "../../shared/schema.js";
import { LruTtlCache } from "../engine/cache.js";
import type { EmbyClient, FetchFn } from "../engine/emby.js";
import { MAX_JSON_BYTES, safeFetchText } from "../engine/safe_fetch.js";
import { MaccmsClient, canRoleAccessSource, streamSearch, type MaccmsSource } from "../engine/maccms.js";
import type { MetricsTracker } from "../engine/metrics.js";
import type { StorageAdapter } from "../storage/types.js";

export interface SearchDeps {
  storage: StorageAdapter;
  emby?: EmbyClient | null;
  maccms?: MaccmsClient;
  embySourceId?: string;
  metrics?: MetricsTracker;
  cache?: LruTtlCache<unknown>;
  fetcher?: FetchFn;
}

const DISCOVER_TTL_MS = 30 * 60 * 1000;

interface RawDiscoverVod {
  vod_id?: unknown;
  vod_name?: unknown;
  vod_pic?: unknown;
  vod_year?: unknown;
  vod_remarks?: unknown;
}

function toDiscoverVideo(source: string, v: RawDiscoverVod): VideoItem | null {
  const id = String(v.vod_id ?? "").trim();
  const title = String(v.vod_name ?? "").trim();
  if (!id || !title) return null;
  return {
    source,
    id,
    title,
    cover: typeof v.vod_pic === "string" ? v.vod_pic : "",
    desc: "",
    year: v.vod_year != null ? String(v.vod_year) : "",
    remarks: typeof v.vod_remarks === "string" ? v.vod_remarks : "",
  };
}

function discoverList(payload: unknown): RawDiscoverVod[] {
  if (Array.isArray(payload)) return payload as RawDiscoverVod[];
  if (payload && typeof payload === "object") {
    const o = payload as Record<string, unknown>;
    for (const k of ["list", "results", "items", "data"]) {
      if (Array.isArray(o[k])) return o[k] as RawDiscoverVod[];
    }
  }
  return [];
}

type Vars = { uid?: string; role?: string };
const roleOf = (c: Context): Role => {
  const r = (c as Context<{ Variables: Vars }>).get("role");
  if (r === undefined || r === null || r === "") return "admin";
  return r === "admin" || r === "vip" || r === "guest" ? r : "admin";
};

async function activeSources(storage: StorageAdapter): Promise<MaccmsSource[]> {
  const all = await storage.listSources().catch(() => []);
  return all
    .filter((s) => s.enabled !== false)
    .map((s) => ({ id: s.id, name: s.name, api: s.api, type: s.type, visibility: s.visibility }));
}

export function registerSearch(app: Hono, deps: SearchDeps): void {
  const client = () => deps.maccms ?? new MaccmsClient();
  const discoverCache = new LruTtlCache<{ source: string; items: VideoItem[] }>(50, DISCOVER_TTL_MS);

  app.get("/api/discover", async (c) => {
    const role = roleOf(c);
    const key = `discover:${role}`;
    const cached = discoverCache.get(key);
    if (cached) return c.json(cached);
    const empty = { source: "", items: [] as VideoItem[] };
    const all = await activeSources(deps.storage);
    const visible = all.filter(
      (s) => (s.type ?? "maccms") === "maccms" && canRoleAccessSource(role, s.visibility ?? "public"),
    );
    if (visible.length === 0) return c.json(empty);
    const health = await deps.storage.listHealth().catch(() => []);
    const down = new Set(health.filter((h) => h.status === "down").map((h) => h.sourceId));
    const picked = visible.filter((s) => !down.has(s.id)).slice(0, 3);
    if (picked.length === 0) return c.json(empty);
    const collected: VideoItem[] = [];
    let firstSource = "";
    for (const s of picked) {
      if (collected.length >= 24) break;
      const sep = s.api.includes("?") ? "&" : "?";
      try {
        const { text } = await safeFetchText(`${s.api}${sep}ac=detail&pg=1`, {
          maxBytes: MAX_JSON_BYTES,
          fetcher: deps.fetcher,
          timeoutMs: 3000,
        });
        const videos = discoverList(JSON.parse(text) as unknown)
          .map((v) => toDiscoverVideo(s.id, v))
          .filter((v) => v !== null);
        if (videos.length > 0 && !firstSource) firstSource = s.id;
        collected.push(...videos);
      } catch {
        /* unhealthy source: skip */
      }
    }
    collected.sort((a, b) => (b.cover ? 1 : 0) - (a.cover ? 1 : 0));
    const result = { source: firstSource, items: collected.slice(0, 24) };
    discoverCache.set(key, result);
    return c.json(result);
  });

  app.get("/api/search", async (c) => {
    const kw = (c.req.query("kw") ?? "").trim();
    if (!kw) return c.json({ error: "missing kw" }, 400);
    const role = roleOf(c);
    const only = c.req.query("source") ?? "";
    let sources = (await activeSources(deps.storage)).filter((s) =>
      canRoleAccessSource(role, s.visibility ?? "public"),
    );
    if (only) sources = sources.filter((s) => s.id === only);
    const hits = await client().searchAll(sources, kw);
    deps.metrics?.recordSearch(kw);
    return c.json({ keyword: kw, results: hits });
  });

  app.get("/api/search/stream", async (c) => {
    const kw = (c.req.query("kw") ?? "").trim();
    if (!kw) return c.json({ error: "missing kw" }, 400);
    const role = roleOf(c);
    const only = c.req.query("source") ?? "";
    let sources = (await activeSources(deps.storage)).filter((s) =>
      canRoleAccessSource(role, s.visibility ?? "public"),
    );
    if (only) sources = sources.filter((s) => s.id === only);
    deps.metrics?.recordSearch(kw);
    const emby = deps.emby ?? undefined;
    const gen = streamSearch({ keyword: kw, sources, client: client(), emby, embySourceId: deps.embySourceId, role });
    const stream = new ReadableStream({
      async start(ctrl) {
        const enc = new TextEncoder();
        const send = (obj: unknown) => ctrl.enqueue(enc.encode(`data: ${JSON.stringify(obj)}\n\n`));
        try {
          for await (const hit of gen) send({ type: "result", ...hit });
          send({ type: "done", source: "", items: [], message: "" });
        } catch (err) {
          send({ type: "error", source: "", items: [], message: String(err) });
        }
        ctrl.close();
      },
    });
    return new Response(stream, {
      headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" },
    });
  });
}
