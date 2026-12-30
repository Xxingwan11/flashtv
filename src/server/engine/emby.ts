import type { EmbyConfig, Episode, VideoItem } from "../../shared/schema.js";

export type FetchFn = typeof fetch;

export interface EmbyDetail {
  video: VideoItem;
  episodes: Episode[];
  playUrl: string;
}

function authHeader(apiKey: string): string {
  return `MediaBrowser Client="FlashTV", Device="FlashTV", DeviceId="flashtv-1", Version="0.1.0", Token="${apiKey}"`;
}

function base(cfg: EmbyConfig): string {
  return cfg.url.replace(/\/+$/, "");
}

export function embyStreamUrl(cfg: EmbyConfig, itemId: string): string {
  return `${base(cfg)}/Videos/${encodeURIComponent(itemId)}/stream?api_key=${encodeURIComponent(cfg.apiKey)}&Static=true`;
}

function toVideo(sourceId: string, cfg: EmbyConfig, it: Record<string, unknown>): VideoItem {
  const id = String(it["Id"] ?? "");
  const name = String(it["Name"] ?? "");
  const img = typeof it["PrimaryImageTag"] === "string" && it["PrimaryImageTag"]
    ? `${base(cfg)}/Items/${encodeURIComponent(id)}/Images/Primary?api_key=${encodeURIComponent(cfg.apiKey)}`
    : "";
  return {
    source: sourceId,
    id,
    title: name,
    cover: img,
    desc: typeof it["Overview"] === "string" ? it["Overview"] : "",
    year: it["ProductionYear"] != null ? String(it["ProductionYear"]) : "",
    remarks: typeof it["Type"] === "string" ? it["Type"] : "",
  };
}

/** On-demand Emby client. Search-only: never crawls the library. */
export class EmbyClient {
  constructor(
    private cfg: EmbyConfig,
    private sourceId = "emby",
    private fetcher: FetchFn = fetch,
  ) {}

  private headers(): Record<string, string> {
    return { "X-Emby-Authorization": authHeader(this.cfg.apiKey) };
  }

  /** Search movies + series by keyword. Returns [] on any failure. */
  async search(keyword: string, limit = 24): Promise<VideoItem[]> {
    const kw = keyword.trim();
    if (!kw) return [];
    const url = `${base(this.cfg)}/Items?SearchTerm=${encodeURIComponent(kw)}` +
      `&Recursive=true&IncludeItemTypes=Movie,Series&Limit=${limit}&Fields=Overview,ProductionYear,PrimaryImageTag`;
    let res: Response;
    try {
      res = await this.fetcher(url, { headers: this.headers() });
    } catch {
      return [];
    }
    if (!res.ok) return [];
    try {
      const body = (await res.json()) as { Items?: Record<string, unknown>[] };
      const items = Array.isArray(body.Items) ? body.Items : [];
      return items
        .filter((it) => it["Id"] != null && it["Name"] != null)
        .map((it) => toVideo(this.sourceId, this.cfg, it));
    } catch {
      return [];
    }
  }

  /** Single item + direct stream URL. Null when missing/failing. */
  async detail(itemId: string): Promise<EmbyDetail | null> {
    if (!itemId) return null;
    const url = `${base(this.cfg)}/Users/${encodeURIComponent(this.cfg.userId || "me")}/Items/${encodeURIComponent(itemId)}`;
    let res: Response;
    try {
      res = await this.fetcher(url, { headers: this.headers() });
    } catch {
      return null;
    }
    if (!res.ok) return null;
    try {
      const it = (await res.json()) as Record<string, unknown>;
      if (!it["Id"]) return null;
      const video = toVideo(this.sourceId, this.cfg, it);
      const playUrl = embyStreamUrl(this.cfg, video.id);
      return { video, episodes: [{ name: video.title || "Play", url: playUrl }], playUrl };
    } catch {
      return null;
    }
  }
}
