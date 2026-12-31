export interface VideoItem {
  source: string;
  id: string;
  title: string;
  cover: string;
  desc: string;
  year: string;
  remarks: string;
  typeName?: string;
  blurb?: string;
}

export interface DiscoverResult {
  source: string;
  hero: VideoItem | null;
  movies: VideoItem[];
  series: VideoItem[];
  anime: VideoItem[];
  items: VideoItem[];
}

export interface Episode {
  name: string;
  url: string;
  proxyUrl?: string;
}

export interface DetailResult {
  source: string;
  id: string;
  title: string;
  cover: string;
  desc: string;
  year: string;
  remarks: string;
  episodes: Episode[];
  playFrom?: string[];
}

export interface SourceConfig {
  id: string;
  name: string;
  api: string;
  enabled: boolean;
  type: "maccms" | "custom_http";
  visibility: "public" | "vip" | "admin";
}

export interface SourceHealth {
  sourceId: string;
  status: "ok" | "degraded" | "down";
  latencyMs: number;
  consecutiveFails: number;
  lastChecked: string;
}

export interface WatchProgress {
  key: string;
  source: string;
  videoId: string;
  episodeIndex: number;
  position: number;
  duration: number;
  updatedAt: string;
}

export interface FavoriteItem {
  id: string;
  source: string;
  videoId: string;
  title: string;
  cover: string;
  addedAt: string;
}

export interface SiteConfig {
  siteName: string;
  logoUrl?: string;
  announcement: string;
  danmuApiUrl?: string;
  openlistUrl?: string;
  m3u8AdRules?: string[];
}

export interface Role {
  role: "admin" | "vip" | "guest";
}

export interface PublicUser {
  id: string;
  username: string;
  role: "admin" | "vip" | "guest";
  subToken: string;
  disabled: boolean;
  expiresAt?: string;
  createdAt: string;
}

export interface InviteCode {
  code: string;
  role: "admin" | "vip" | "guest";
  maxUses: number;
  usedCount: number;
  expiresAt?: string;
  disabled: boolean;
  createdAt: string;
}

export interface SearchStreamEvent {
  type: "result" | "done" | "error";
  source: string;
  items: VideoItem[];
  message: string;
}

export interface DashboardData {
  sources: { total: number; online: number; onlineRate: number; avgLatencyMs: number };
  circuit: { CLOSED: number; OPEN: number; HALF_OPEN: number; domains: Record<string, string> };
  cache: { hits: number; misses: number; size: number; hitRate: number };
  metrics: { searchCount: number; playCount: number; topSearches: { query: string; count: number }[] };
}

export interface BackupPayload {
  version: number;
  exportedAt: string;
  siteConfig: SiteConfig | null;
  sources: SourceConfig[];
  favorites: FavoriteItem[];
  progress: WatchProgress[];
}
