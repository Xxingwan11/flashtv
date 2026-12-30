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

const PRIVATE_IPV4 = [
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^0\.0\.0\.0$/,
];

export function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h === "::1" || h === "::" || h === "0.0.0.0") return true;
  if (h.endsWith(".local")) return true;
  if (h.includes(":")) return h === "::1"; // other IPv6 literals treated as public
  for (const re of PRIVATE_IPV4) if (re.test(h)) return true;
  return false;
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

export const SourceConfigSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(128),
  api: safeUrl,
  enabled: z.boolean().default(true),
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
