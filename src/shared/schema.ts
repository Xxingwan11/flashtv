import { z } from "zod";

/** Safe http(s) URL: no credentials, no non-http schemes. */
export function parseSafeHttpUrl(raw: string): URL | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username !== "" || u.password !== "") return null;
  if (!u.hostname) return null;
  return u;
}

function ipv4Octets(h: string): [number, number, number, number] | null {
  const p = h.split(".");
  if (p.length !== 4) return null;
  const o: number[] = [];
  for (const s of p) {
    if (!/^\d{1,3}$/.test(s)) return null;
    const n = Number(s);
    if (n > 255) return null;
    o.push(n);
  }
  return o as [number, number, number, number];
}

/** Loopback, RFC1918, link-local, CGNAT (incl. Tailscale 100.64/10), unspecified. */
function isBlockedIpv4(h: string): boolean {
  const o = ipv4Octets(h);
  if (!o) return h === "0.0.0.0";
  const [a, b, c, d] = o;
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 169 && b === 254) return true; // 169.254.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10
  if (a === 0 && b === 0 && c === 0 && d === 0) return true;
  return false;
}

/** Loopback, link-local (fe80::/10), ULA (fc00::/7), IPv4-mapped (checked as IPv4). */
function isBlockedIpv6(h: string): boolean {
  const host = (h.split("%")[0] ?? "").toLowerCase();
  if (host === "::" || host === "::1" || /^(0+:){7}1$/.test(host)) return true;
  const mapped = /^::ffff:(.+)$/.exec(host);
  if (mapped) {
    const tail = mapped[1] ?? "";
    if (tail.includes(".")) return isBlockedIpv4(tail);
    const g = tail.split(":");
    if (g.length === 2 && g.every((x) => /^[0-9a-f]{1,4}$/.test(x))) {
      const n = (parseInt(g[0] as string, 16) << 16) | parseInt(g[1] as string, 16);
      return isBlockedIpv4([String((n >>> 24) & 255), String((n >>> 16) & 255), String((n >>> 8) & 255), String(n & 255)].join("."));
    }
    return false;
  }
  const first = host.split(":")[0] ?? "";
  if (!/^[0-9a-f]{1,4}$/.test(first)) return false;
  const v = parseInt(first, 16);
  if ((v & 0xffc0) === 0xfe80) return true; // fe80::/10
  if ((v & 0xfe00) === 0xfc00) return true; // fc00::/7 (incl. fd00::/8)
  return false;
}

export function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h === "localhost.") return true;
  if (h === "local" || h.endsWith(".local") || h.endsWith(".local.")) return true;
  if (h.includes(":")) return isBlockedIpv6(h);
  return isBlockedIpv4(h);
}

/** Untrusted URL check (e.g. m3u8 proxy target): safe scheme + no creds + no private host. */
export function isAllowedUntrustedUrl(raw: string): boolean {
  const u = parseSafeHttpUrl(raw);
  if (!u) return false;
  if (isPrivateHost(u.hostname)) return false;
  return true;
}

const safeUrl = z
  .string()
  .refine((s) => parseSafeHttpUrl(s) !== null, { message: "must be http(s) URL without credentials" });

export const SafeHttpUrlSchema = safeUrl;

export const SourceConfigSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(128),
  api: safeUrl,
  enabled: z.boolean().default(true),
  type: z.enum(["maccms", "custom_http"]).default("maccms"),
  visibility: z.enum(["public", "vip", "admin"]).default("public"),
});
export type SourceConfig = z.infer<typeof SourceConfigSchema>;

export const SourceHealthSchema = z.object({
  sourceId: z.string().min(1),
  status: z.enum(["ok", "degraded", "down"]),
  latencyMs: z.number().nonnegative(),
  consecutiveFails: z.number().int().nonnegative().default(0),
  lastChecked: z.string().default(""),
});
export type SourceHealth = z.infer<typeof SourceHealthSchema>;

export const VideoItemSchema = z.object({
  source: z.string().min(1),
  id: z.string().min(1),
  title: z.string().min(1),
  cover: z.string().default(""),
  desc: z.string().default(""),
  year: z.string().default(""),
  remarks: z.string().default(""),
});
export type VideoItem = z.infer<typeof VideoItemSchema>;

export const EpisodeSchema = z.object({
  name: z.string().min(1),
  url: z.string().min(1),
  proxyUrl: z.string().optional(),
});
export type Episode = z.infer<typeof EpisodeSchema>;

export const SearchStreamEventSchema = z.object({
  type: z.enum(["result", "done", "error"]),
  source: z.string().default(""),
  items: z.array(VideoItemSchema).default([]),
  message: z.string().default(""),
});
export type SearchStreamEvent = z.infer<typeof SearchStreamEventSchema>;

export const WatchProgressSchema = z.object({
  key: z.string().min(1),
  source: z.string().default(""),
  videoId: z.string().default(""),
  episodeIndex: z.number().int().nonnegative().default(0),
  position: z.number().nonnegative().default(0),
  duration: z.number().nonnegative().default(0),
  updatedAt: z.string().default(""),
});
export type WatchProgress = z.infer<typeof WatchProgressSchema>;

export const FavoriteItemSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  videoId: z.string().min(1),
  title: z.string().min(1),
  cover: z.string().default(""),
  addedAt: z.string().default(""),
});
export type FavoriteItem = z.infer<typeof FavoriteItemSchema>;

export const EmbyConfigSchema = z.object({
  url: safeUrl,
  apiKey: z.string().min(1),
  userId: z.string().default(""),
});
export type EmbyConfig = z.infer<typeof EmbyConfigSchema>;

export const RoleSchema = z.enum(["admin", "vip", "guest"]);
export type Role = z.infer<typeof RoleSchema>;

export const UserSchema = z.object({
  id: z.string().min(1).max(64),
  username: z.string().min(1).max(64),
  role: RoleSchema,
  passwordHash: z.string().min(1),
  subToken: z.string().min(1),
  disabled: z.boolean().default(false),
  expiresAt: z.string().optional(),
  createdAt: z.string().default(""),
});
export type User = z.infer<typeof UserSchema>;

export const InviteCodeSchema = z.object({
  code: z.string().min(1).max(64),
  role: RoleSchema,
  maxUses: z.number().int().positive().default(1),
  usedCount: z.number().int().nonnegative().default(0),
  expiresAt: z.string().optional(),
  disabled: z.boolean().default(false),
  createdAt: z.string().default(""),
});
export type InviteCode = z.infer<typeof InviteCodeSchema>;

export const SiteConfigSchema = z.object({
  siteName: z.string().min(1).max(128),
  logoUrl: z.string().optional(),
  announcement: z.string().max(1024).default(""),
  danmuApiUrl: z.string().optional(),
  openlistUrl: z.string().optional(),
  m3u8AdRules: z.array(z.string()).default([]),
});
export type SiteConfig = z.infer<typeof SiteConfigSchema>;

export const BackupPayloadSchema = z.object({
  version: z.number().int().positive().default(1),
  exportedAt: z.string().default(""),
  siteConfig: SiteConfigSchema.nullable().default(null),
  sources: z.array(SourceConfigSchema).default([]),
  favorites: z.array(FavoriteItemSchema).default([]),
  progress: z.array(WatchProgressSchema).default([]),
});
export type BackupPayload = z.infer<typeof BackupPayloadSchema>;

export const TopSearchSchema = z.object({
  query: z.string().min(1),
  count: z.number().int().nonnegative(),
});
export type TopSearch = z.infer<typeof TopSearchSchema>;

export const DashboardStatsSchema = z.object({
  date: z.string().default(""),
  searchCount: z.number().int().nonnegative().default(0),
  playCount: z.number().int().nonnegative().default(0),
  topSearches: z.array(TopSearchSchema).default([]),
  userCount: z.number().int().nonnegative().default(0),
  sourceCount: z.number().int().nonnegative().default(0),
  favoriteCount: z.number().int().nonnegative().default(0),
});
export type DashboardStats = z.infer<typeof DashboardStatsSchema>;
