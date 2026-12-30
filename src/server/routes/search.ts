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

const DISCOVER_TTL_MS = 6 * 60 * 60 * 1000;
const DISCOVER_MAX_ITEMS = 48;

export interface DiscoverVideo extends VideoItem {
  typeName?: string;
  blurb?: string;
}

export interface DiscoverResult {
  source: string;
  hero: DiscoverVideo | null;
  movies: DiscoverVideo[];
  series: DiscoverVideo[];
  anime: DiscoverVideo[];
  items: DiscoverVideo[];
}

interface RawDiscoverVod {
  vod_id?: unknown;
  vod_name?: unknown;
  vod_pic?: unknown;
  vod_year?: unknown;
  vod_remarks?: unknown;
  vod_class?: unknown;
  type_name?: unknown;
  vod_blurb?: unknown;
  vod_content?: unknown;
}

function stripHtml(raw: unknown): string {
  if (typeof raw !== "string" || raw.length === 0) return "";
  const noTags = raw.replace(/<[^>]*>/g, " ").replace(/&nbsp;|&#160;/gi, " ");
  return noTags.replace(/\s+/g, " ").trim().slice(0, 160);
}

function toDiscoverVideo(source: string, v: RawDiscoverVod): DiscoverVideo | null {
  const id = String(v.vod_id ?? "").trim();
  const title = String(v.vod_name ?? "").trim();
  if (!id || !title) return null;
  const typeName =
    typeof v.vod_class === "string" && v.vod_class.trim()
      ? v.vod_class.trim()
      : typeof v.type_name === "string"
        ? v.type_name.trim()
        : "";
  const blurb = stripHtml(v.vod_blurb ?? v.vod_content ?? "");
  return {
    source,
    id,
    title,
    cover: typeof v.vod_pic === "string" ? v.vod_pic : "",
    desc: blurb,
    year: v.vod_year != null ? String(v.vod_year) : "",
    remarks: typeof v.vod_remarks === "string" ? v.vod_remarks : "",
    typeName,
    blurb,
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

const MOVIE_RE = /电影|动作|科幻|喜剧|爱情|剧情|恐怖|战争|纪录/;
const SERIES_RE = /剧|连续剧|国产|美剧|韩剧|日剧|港台|综艺/;
const ANIME_RE = /动漫|番剧|动画/;

function matchCategory(typeName: string, re: RegExp): boolean {
  return typeName.length > 0 && re.test(typeName);
}

function categorize(items: DiscoverVideo[]): Pick<DiscoverResult, "hero" | "movies" | "series" | "anime"> {
  const movies = items.filter((v) => matchCategory(v.typeName ?? "", MOVIE_RE));
  const series = items.filter((v) => matchCategory(v.typeName ?? "", SERIES_RE));
  const anime = items.filter((v) => matchCategory(v.typeName ?? "", ANIME_RE));
  const hero = items.find((v) => typeof v.cover === "string" && /^https?:\/\//i.test(v.cover)) ?? null;
  const fill = (list: DiscoverVideo[], start: number, n = 12): DiscoverVideo[] => {
    if (list.length > 0 || items.length === 0) return list.slice(0, 24);
    return items.slice(start, start + n);
  };
  return {
    hero,
    movies: fill(movies, 0),
    series: fill(series, 12),
    anime: fill(anime, 24),
  };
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
  const discoverCache = new LruTtlCache<DiscoverResult | { source: string; items: VideoItem[] }>(
    50,
    DISCOVER_TTL_MS,
  );

  app.get("/api/discover", async (c) => {
    const role = roleOf(c);
    const key = `discover:v2:${role}`;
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
    const seen = new Set<string>();
    const collected: DiscoverVideo[] = [];
    let firstSource = "";
    for (const s of picked) {
      if (collected.length >= DISCOVER_MAX_ITEMS) break;
      const sep = s.api.includes("?") ? "&" : "?";
      for (const pg of [1, 2]) {
        if (collected.length >= DISCOVER_MAX_ITEMS) break;
        try {
          const { text } = await safeFetchText(`${s.api}${sep}ac=detail&pg=${pg}`, {
            maxBytes: MAX_JSON_BYTES,
            fetcher: deps.fetcher,
            timeoutMs: 3000,
          });
          const videos = discoverList(JSON.parse(text) as unknown)
            .map((v) => toDiscoverVideo(s.id, v))
            .filter((v) => v !== null);
          if (videos.length > 0 && !firstSource) firstSource = s.id;
          for (const v of videos) {
            const k = `${v.source}:${v.id}`;
            if (seen.has(k)) continue;
            seen.add(k);
            collected.push(v);
            if (collected.length >= DISCOVER_MAX_ITEMS) break;
          }
        } catch {
          /* unhealthy source page: skip */
        }
      }
    }
    if (collected.length === 0) return c.json(empty);
    collected.sort((a, b) => (b.cover ? 1 : 0) - (a.cover ? 1 : 0));
    const { hero, movies, series, anime } = categorize(collected);
    const result: DiscoverResult = { source: firstSource, hero, movies, series, anime, items: collected };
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
