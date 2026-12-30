import type { Episode, Role, VideoItem } from "../../shared/schema.js";
import { VideoItemSchema } from "../../shared/schema.js";
import { CircuitBreaker } from "./circuit.js";
import type { FetchFn } from "./emby.js";
import { MAX_JSON_BYTES, safeFetchText } from "./safe_fetch.js";

export interface MaccmsSource {
  id: string;
  name: string;
  api: string;
  type?: "maccms" | "custom_http";
  visibility?: "public" | "vip" | "admin";
}

/** `admin` sees all; `vip` sees `public`+`vip`; `guest` sees `public` only. */
export function canRoleAccessSource(role: Role, visibility: "public" | "vip" | "admin"): boolean {
  if (role === "admin") return true;
  if (role === "vip") return visibility === "public" || visibility === "vip";
  return visibility === "public";
}

function visibleSources(sources: MaccmsSource[], role: Role): MaccmsSource[] {
  return sources.filter((s) => canRoleAccessSource(role, s.visibility ?? "public"));
}

export interface MaccmsDetail {
  video: VideoItem;
  episodes: Episode[];
}

export interface MaccmsOptions {
  timeoutMs?: number;
  maxConcurrency?: number;
  circuit?: CircuitBreaker;
  fetcher?: FetchFn;
}

export interface StreamHit {
  source: string;
  items: VideoItem[];
}

interface RawVod {
  vod_id?: unknown;
  vod_name?: unknown;
  vod_pic?: unknown;
  vod_content?: unknown;
  vod_year?: unknown;
  vod_remarks?: unknown;
  vod_play_url?: unknown;
}

function domainOf(api: string): string {
  try {
    return new URL(api).hostname;
  } catch {
    return api;
  }
}

function stripHtml(s: string): string {
  return s.replace(/<[^>]*>/g, "").trim();
}

function toVideo(source: string, v: RawVod): VideoItem | null {
  const id = String(v.vod_id ?? "").trim();
  const title = String(v.vod_name ?? "").trim();
  if (!id || !title) return null;
  return {
    source,
    id,
    title,
    cover: typeof v.vod_pic === "string" ? v.vod_pic : "",
    desc: typeof v.vod_content === "string" ? stripHtml(v.vod_content).slice(0, 500) : "",
    year: v.vod_year != null ? String(v.vod_year) : "",
    remarks: typeof v.vod_remarks === "string" ? v.vod_remarks : "",
  };
}

const M3U8_RE = /\.m3u8(\?|$)/i;
const MP4_RE = /\.mp4(\?|$)/i;
const HTTP_RE = /^https?:\/\//i;

function parseGroupEpisodes(group: string): Episode[] {
  const out: Episode[] = [];
  for (const part of group.split("#")) {
    const idx = part.indexOf("$");
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const url = part.slice(idx + 1).trim();
    if (!name || !url) continue;
    if (!HTTP_RE.test(url)) continue;
    out.push({ name, url });
  }
  return out;
}

function dedupByUrl(eps: Episode[]): Episode[] {
  const seen = new Set<string>();
  const out: Episode[] = [];
  for (const ep of eps) {
    if (seen.has(ep.url)) continue;
    seen.add(ep.url);
    out.push(ep);
  }
  return out;
}

/**
 * "ep1$url#ep2$url$$$group..." -> episode list from the best line group.
 * Priority: largest .m3u8 group (stray non-video HTML URLs filtered out),
 * then largest .mp4 group. Pure HTML player links never leak into episodes[].
 */
export function parsePlayUrl(playUrl: string): Episode[] {
  const groups = playUrl
    .split("$$$")
    .map((g) => parseGroupEpisodes(g))
    .filter((g) => g.length > 0);
  if (groups.length === 0) return [];
  const isVideoUrl = (u: string): boolean => M3U8_RE.test(u) || MP4_RE.test(u);
  const m3u8Candidates = groups
    .map((eps) => ({ eps, m3u8: eps.filter((e) => M3U8_RE.test(e.url)) }))
    .filter((c) => c.m3u8.length > 0);
  if (m3u8Candidates.length > 0) {
    m3u8Candidates.sort((a, b) => b.m3u8.length - a.m3u8.length);
    const best = m3u8Candidates[0]!.eps.filter((e) => isVideoUrl(e.url));
    const m3u8Only = best.filter((e) => M3U8_RE.test(e.url));
    return dedupByUrl(m3u8Only.length > 0 ? m3u8Only : best);
  }
  const mp4Candidates = groups
    .map((eps) => ({ eps, mp4: eps.filter((e) => MP4_RE.test(e.url)) }))
    .filter((c) => c.mp4.length > 0);
  if (mp4Candidates.length > 0) {
    mp4Candidates.sort((a, b) => b.mp4.length - a.mp4.length);
    const best = mp4Candidates[0]!.eps.filter((e) => isVideoUrl(e.url));
    const mp4Only = best.filter((e) => MP4_RE.test(e.url));
    return dedupByUrl(mp4Only.length > 0 ? mp4Only : best);
  }
  return [];
}

/** Title dedup: first occurrence wins (case-insensitive). */
export function dedupVideos(items: VideoItem[]): VideoItem[] {
  const seen = new Set<string>();
  return items.filter((v) => {
    const k = v.title.trim().toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

async function fetchJson(fetcher: FetchFn, url: string, timeoutMs: number): Promise<unknown> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetcher(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`http ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

/** Validate raw items, forcing `source` to the owning source id. */
function toCustomVideos(sourceId: string, raw: unknown): VideoItem[] {
  if (!Array.isArray(raw)) return [];
  const out: VideoItem[] = [];
  for (const e of raw) {
    if (!e || typeof e !== "object") continue;
    const parsed = VideoItemSchema.safeParse({ ...(e as Record<string, unknown>), source: sourceId });
    if (parsed.success) out.push(parsed.data);
  }
  return dedupVideos(out);
}

async function fetchCustomJson(fetcher: FetchFn, url: string, timeoutMs: number): Promise<unknown> {
  const { text } = await safeFetchText(url, { maxBytes: MAX_JSON_BYTES, fetcher, timeoutMs });
  return JSON.parse(text) as unknown;
}

function rawList(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === "object") {
    const o = payload as Record<string, unknown>;
    for (const k of ["list", "results", "items", "data"]) {
      if (Array.isArray(o[k])) return o[k] as unknown[];
    }
  }
  return [];
}

function toCustomOrVod(sourceId: string, raw: unknown[]): VideoItem[] {
  const custom = toCustomVideos(sourceId, raw);
  if (custom.length) return custom;
  const out: VideoItem[] = [];
  for (const e of raw) {
    if (!e || typeof e !== "object") continue;
    const v = toVideo(sourceId, e as RawVod);
    if (v) out.push(v);
  }
  return dedupVideos(out);
}

function toEpisodes(raw: Record<string, unknown>, video: VideoItem): Episode[] {
  if (typeof raw["vod_play_url"] === "string") return parsePlayUrl(raw["vod_play_url"]);
  if (Array.isArray(raw["episodes"])) {
    const out: Episode[] = [];
    for (const e of raw["episodes"] as unknown[]) {
      if (!e || typeof e !== "object") continue;
      const name = String((e as Record<string, unknown>)["name"] ?? "").trim();
      const url = String((e as Record<string, unknown>)["url"] ?? "").trim();
      if (name && url) out.push({ name, url });
    }
    if (out.length) return out;
  }
  const url = String(raw["playUrl"] ?? raw["url"] ?? "").trim();
  return url ? [{ name: video.title || "Play", url }] : [];
}

export class MaccmsClient {
  private timeoutMs: number;
  private maxConcurrency: number;
  private circuit: CircuitBreaker;
  private fetcher: FetchFn;

  constructor(opts: MaccmsOptions = {}) {
    this.timeoutMs = opts.timeoutMs ?? 2500;
    this.maxConcurrency = Math.max(1, opts.maxConcurrency ?? 4);
    this.circuit = opts.circuit ?? new CircuitBreaker();
    this.fetcher = opts.fetcher ?? fetch;
  }

  getCircuit(): CircuitBreaker {
    return this.circuit;
  }

  async searchOne(source: MaccmsSource, keyword: string): Promise<VideoItem[]> {
    const kw = keyword.trim();
    if (!kw) return [];
    const domain = domainOf(source.api);
    if (!this.circuit.canRequest(domain)) return [];
    if (source.type === "custom_http") {
      const sep = source.api.includes("?") ? "&" : "?";
      const t0 = Date.now();
      try {
        const payload = await fetchCustomJson(this.fetcher, `${source.api}${sep}kw=${encodeURIComponent(kw)}`, this.timeoutMs);
        this.circuit.onSuccess(domain, Date.now() - t0);
        return toCustomOrVod(source.id, rawList(payload));
      } catch {
        this.circuit.onFailure(domain);
        return [];
      }
    }
    const sep = source.api.includes("?") ? "&" : "?";
    const url = `${source.api}${sep}ac=detail&wd=${encodeURIComponent(kw)}`;
    const t0 = Date.now();
    try {
      const body = (await fetchJson(this.fetcher, url, this.timeoutMs)) as { list?: RawVod[] };
      this.circuit.onSuccess(domain, Date.now() - t0);
      const list = Array.isArray(body.list) ? body.list : [];
      return dedupVideos(list.map((v) => toVideo(source.id, v)).filter((v) => v !== null));
    } catch {
      this.circuit.onFailure(domain);
      return [];
    }
  }

  async detailOne(source: MaccmsSource, videoId: string): Promise<MaccmsDetail | null> {
    const domain = domainOf(source.api);
    if (!this.circuit.canRequest(domain)) return null;
    if (source.type === "custom_http") {
      const sep = source.api.includes("?") ? "&" : "?";
      const t0 = Date.now();
      try {
        const payload = await fetchCustomJson(this.fetcher, `${source.api}${sep}id=${encodeURIComponent(videoId)}`, this.timeoutMs);
        this.circuit.onSuccess(domain, Date.now() - t0);
        const candidates = rawList(payload).length
          ? rawList(payload)
          : payload && typeof payload === "object" ? [payload] : [];
        const found = candidates.find((e) => {
          if (!e || typeof e !== "object") return false;
          const o = e as Record<string, unknown>;
          return String(o["id"] ?? o["vod_id"] ?? "") === videoId;
        }) ?? candidates[0];
        if (!found || typeof found !== "object") return null;
        const raw = found as Record<string, unknown>;
        const vod = toVideo(source.id, raw as RawVod);
        const parsed = vod ? null : VideoItemSchema.safeParse({ ...raw, source: source.id });
        const video = vod ?? (parsed?.success ? parsed.data : null);
        if (!video) return null;
        return { video, episodes: toEpisodes(raw, video) };
      } catch {
        this.circuit.onFailure(domain);
        return null;
      }
    }
    const sep = source.api.includes("?") ? "&" : "?";
    const url = `${source.api}${sep}ac=detail&ids=${encodeURIComponent(videoId)}`;
    const t0 = Date.now();
    try {
      const body = (await fetchJson(this.fetcher, url, this.timeoutMs)) as { list?: RawVod[] };
      this.circuit.onSuccess(domain, Date.now() - t0);
      const raw = Array.isArray(body.list) ? body.list[0] : undefined;
      const video = raw ? toVideo(source.id, raw) : null;
      if (!video) return null;
      const episodes = typeof raw?.vod_play_url === "string" ? parsePlayUrl(raw.vod_play_url) : [];
      return { video, episodes };
    } catch {
      this.circuit.onFailure(domain);
      return null;
    }
  }

  /** Bounded-concurrency fan-out; slow/failed sources resolve to []. */
  async searchAll(sources: MaccmsSource[], keyword: string): Promise<StreamHit[]> {
    const out: StreamHit[] = new Array(sources.length);
    let next = 0;
    const workers = Array.from({ length: Math.min(this.maxConcurrency, sources.length) }, async () => {
      while (next < sources.length) {
        const i = next++;
        const s = sources[i]!;
        out[i] = { source: s.id, items: await this.searchOne(s, keyword) };
      }
    });
    await Promise.all(workers);
    return out;
  }
}

export interface StreamSearchArgs {
  keyword: string;
  sources: MaccmsSource[];
  client: MaccmsClient;
  emby?: { search(kw: string): Promise<VideoItem[]> };
  embySourceId?: string;
  role?: Role;
}

/** Yield Emby results first (when configured), then MacCMS hits as they resolve. */
export async function* streamSearch(args: StreamSearchArgs): AsyncGenerator<StreamHit> {
  const role = args.role;
  const embyAllowed = !role || role === "admin" || role === "vip";
  const sources = role ? args.sources.filter((s) => canRoleAccessSource(role, s.visibility ?? "public")) : args.sources;
  if (args.emby && embyAllowed) {
    const items = await args.emby.search(args.keyword).catch(() => []);
    yield { source: args.embySourceId ?? "emby", items };
  }
  if (sources.length === 0) return;
  let pending = sources.map((s) => ({ s, p: args.client.searchOne(s, args.keyword) }));
  while (pending.length > 0) {
    const winner = await Promise.race(
      pending.map((e) => e.p.then((items) => ({ id: e.s.id, items }))),
    );
    yield { source: winner.id, items: winner.items };
    pending = pending.filter((e) => e.s.id !== winner.id);
  }
}
