import type {
  BackupPayload,
  DashboardData,
  DetailResult,
  DiscoverResult,
  FavoriteItem,
  InviteCode,
  PublicUser,
  SearchStreamEvent,
  SiteConfig,
  SourceConfig,
  SourceHealth,
  VideoItem,
  WatchProgress,
} from "./types.js";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

type UnauthorizedHandler = (msg?: string) => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;

/** Register a global 401 handler (e.g. open the login modal). Invoked on any 401. */
export function setUnauthorizedHandler(fn: UnauthorizedHandler | null): void {
  unauthorizedHandler = fn;
}

function notifyUnauthorized(msg?: string): void {
  try {
    unauthorizedHandler?.(msg);
  } catch {
    /* handler must never break the request path */
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (res.status === 401) notifyUnauthorized();
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) throw new ApiError(res.status, body?.error ?? `request failed: ${res.status}`);
  return body as T;
}

const get = <T>(path: string): Promise<T> => req<T>(path);
const post = <T>(path: string, data?: unknown): Promise<T> =>
  req<T>(path, { method: "POST", body: data === undefined ? undefined : JSON.stringify(data) });
const put = <T>(path: string, data: unknown): Promise<T> =>
  req<T>(path, { method: "PUT", body: JSON.stringify(data) });
const patch = <T>(path: string, data: unknown): Promise<T> =>
  req<T>(path, { method: "PATCH", body: JSON.stringify(data) });
const del = <T>(path: string): Promise<T> => req<T>(path, { method: "DELETE" });

export const api = {
  siteConfig: () => get<SiteConfig>("/api/site/config"),
  updateSiteConfig: (cfg: SiteConfig) => put<{ ok: true }>("/api/site/config", cfg),

  me: () => get<{ uid: string; role: string }>("/api/auth/me"),
  login: (username: string, password: string) =>
    post<{ token: string; user: PublicUser }>("/api/auth/login", { username, password }),
  register: (username: string, password: string, inviteCode: string) =>
    post<{ token: string; user: PublicUser }>("/api/auth/register", { username, password, inviteCode }),
  logout: () => post<{ ok: true }>("/api/auth/logout"),

  search: (kw: string, source?: string) =>
    get<{ keyword: string; results: { source: string; items: VideoItem[] }[] }>(
      `/api/search?kw=${encodeURIComponent(kw)}${source ? `&source=${encodeURIComponent(source)}` : ""}`,
    ),
  discover: () =>
    get<{ source: string; items: VideoItem[] } & Partial<DiscoverResult>>("/api/discover"),
  detail: (source: string, id: string) =>
    get<DetailResult>(`/api/detail?source=${encodeURIComponent(source)}&id=${encodeURIComponent(id)}`),

  favorites: () => get<{ favorites: FavoriteItem[] }>("/api/favorites"),
  addFavorite: (fav: Omit<FavoriteItem, "addedAt"> & { addedAt?: string }) =>
    post("/api/favorites", fav),
  removeFavorite: (id: string) => del(`/api/favorites?id=${encodeURIComponent(id)}`),

  progressList: () => get<{ progress: WatchProgress[] }>("/api/progress"),
  saveProgress: (p: WatchProgress) => put("/api/progress", p),

  sources: () => get<{ sources: SourceConfig[]; health: SourceHealth[] }>("/api/sources"),
  addSource: (s: SourceConfig) => post("/api/sources", s),
  deleteSource: (id: string) => del(`/api/sources/${encodeURIComponent(id)}`),
  syncSources: (url: string) => post<{ ok: true; added: number }>("/api/sources/sync", { url }),

  dashboard: () => get<DashboardData>("/api/admin/dashboard"),
  users: () => get<{ users: PublicUser[] }>("/api/admin/users"),
  updateUser: (id: string, data: Partial<PublicUser>) => patch(`/api/admin/users/${id}`, data),
  deleteUser: (id: string) => del(`/api/admin/users/${encodeURIComponent(id)}`),
  invites: () => get<{ invites: InviteCode[] }>("/api/admin/invites"),
  createInvite: (role: string, maxUses: number) =>
    post<{ invite: InviteCode }>("/api/admin/invites", { role, maxUses }),
  deleteInvite: (code: string) => del(`/api/admin/invites/${encodeURIComponent(code)}`),
  backupExport: () => get<BackupPayload>("/api/admin/backup"),
  backupImport: (payload: BackupPayload) => post("/api/admin/backup", payload),
};

export interface StreamHandlers {
  onEvent: (ev: SearchStreamEvent) => void;
  onDone: () => void;
  onError: (message: string) => void;
}

/** Incremental SSE reader for /api/search/stream. Aborts via the returned controller. */
export function streamSearch(kw: string, h: StreamHandlers): AbortController {
  const ctrl = new AbortController();
  const run = async (): Promise<void> => {
    let res: Response;
    try {
      res = await fetch(`/api/search/stream?kw=${encodeURIComponent(kw)}`, {
        credentials: "same-origin",
        signal: ctrl.signal,
      });
    } catch (err) {
      if (!ctrl.signal.aborted) h.onError(err instanceof Error ? err.message : "network error");
      return;
    }
    if (!res.ok || !res.body) {
      if (res.status === 401) notifyUnauthorized();
      h.onError(`search failed: ${res.status}`);
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    const dispatch = (chunk: string): void => {
      buf += chunk;
      let idx = buf.indexOf("\n\n");
      while (idx >= 0) {
        const frame = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 2);
        const line = frame.split("\n").find((l) => l.startsWith("data:"));
        if (line) {
          try {
            const ev = JSON.parse(line.slice(5).trim()) as SearchStreamEvent;
            if (ev.type === "done") h.onDone();
            else if (ev.type === "error") h.onError(ev.message || "stream error");
            else h.onEvent(ev);
          } catch {
            /* skip malformed frame */
          }
        }
        idx = buf.indexOf("\n\n");
      }
    };
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        dispatch(decoder.decode(value, { stream: true }));
      }
      dispatch(decoder.decode());
      h.onDone();
    } catch (err) {
      if (!ctrl.signal.aborted) h.onError(err instanceof Error ? err.message : "stream error");
    }
  };
  void run();
  return ctrl;
}

/** Direct or ad-filtered playback URL for an episode. `ts` relays .ts segments via /api/m3u8/seg. */
export function playbackUrl(raw: string, opts: { proxy: boolean; ts?: boolean }): string {
  if (!opts.proxy) return raw;
  if (!/^https?:\/\//i.test(raw)) return raw;
  return opts.ts
    ? `/api/m3u8?ts=1&url=${encodeURIComponent(raw)}`
    : `/api/m3u8?url=${encodeURIComponent(raw)}`;
}
