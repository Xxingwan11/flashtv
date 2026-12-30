import type { Episode, VideoItem } from "../../shared/schema.js";
import { CircuitBreaker } from "./circuit.js";
import type { FetchFn } from "./emby.js";

export interface MaccmsSource {
  id: string;
  name: string;
  api: string;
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

/** "ep1$url#ep2$url$$$group..." -> flat episode list. */
export function parsePlayUrl(playUrl: string): Episode[] {
  const out: Episode[] = [];
  for (const group of playUrl.split("$$$")) {
    for (const part of group.split("#")) {
      const idx = part.indexOf("$");
      if (idx <= 0) continue;
      const name = part.slice(0, idx).trim();
      const url = part.slice(idx + 1).trim();
      if (name && url) out.push({ name, url });
    }
  }
  return out;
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

  async searchOne(source: MaccmsSource, keyword: string): Promise<VideoItem[]> {
    const kw = keyword.trim();
    if (!kw) return [];
    const domain = domainOf(source.api);
    if (!this.circuit.canRequest(domain)) return [];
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
}

/** Yield Emby results first (when configured), then MacCMS hits as they resolve. */
export async function* streamSearch(args: StreamSearchArgs): AsyncGenerator<StreamHit> {
  if (args.emby) {
    const items = await args.emby.search(args.keyword).catch(() => []);
    yield { source: args.embySourceId ?? "emby", items };
  }
  if (args.sources.length === 0) return;
  let pending = args.sources.map((s) => ({ s, p: args.client.searchOne(s, args.keyword) }));
  while (pending.length > 0) {
    const winner = await Promise.race(
      pending.map((e) => e.p.then((items) => ({ id: e.s.id, items }))),
    );
    yield { source: winner.id, items: winner.items };
    pending = pending.filter((e) => e.s.id !== winner.id);
  }
}
