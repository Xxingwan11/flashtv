import type {
  FavoriteItem,
  InviteCode,
  SiteConfig,
  SourceConfig,
  SourceHealth,
  User,
  WatchProgress,
} from "../../shared/schema.js";
import type { StorageAdapter } from "./types.js";

export class MemoryStorage implements StorageAdapter {
  private sources = new Map<string, SourceConfig>();
  private health = new Map<string, SourceHealth>();
  private favorites = new Map<string, FavoriteItem>();
  private progress = new Map<string, WatchProgress>();
  private users = new Map<string, User>();
  private invites = new Map<string, InviteCode>();
  private siteConfig: SiteConfig | null = null;

  async listSources(): Promise<SourceConfig[]> {
    return [...this.sources.values()];
  }
  async upsertSource(source: SourceConfig): Promise<void> {
    this.sources.set(source.id, source);
  }
  async deleteSource(id: string): Promise<void> {
    this.sources.delete(id);
  }
  async getHealth(sourceId: string): Promise<SourceHealth | null> {
    return this.health.get(sourceId) ?? null;
  }
  async setHealth(h: SourceHealth): Promise<void> {
    this.health.set(h.sourceId, h);
  }
  async listHealth(): Promise<SourceHealth[]> {
    return [...this.health.values()];
  }
  async listFavorites(): Promise<FavoriteItem[]> {
    return [...this.favorites.values()];
  }
  async addFavorite(fav: FavoriteItem): Promise<void> {
    this.favorites.set(fav.id, fav);
  }
  async removeFavorite(id: string): Promise<void> {
    this.favorites.delete(id);
  }
  async getProgress(key: string): Promise<WatchProgress | null> {
    return this.progress.get(key) ?? null;
  }
  async setProgress(p: WatchProgress): Promise<void> {
    this.progress.set(p.key, p);
  }
  async listProgress(): Promise<WatchProgress[]> {
    return [...this.progress.values()];
  }
  async listUsers(): Promise<User[]> {
    return [...this.users.values()];
  }
  async getUserById(id: string): Promise<User | null> {
    return this.users.get(id) ?? null;
  }
  async getUserByUsername(username: string): Promise<User | null> {
    for (const u of this.users.values()) if (u.username === username) return u;
    return null;
  }
  async getUserBySubToken(token: string): Promise<User | null> {
    for (const u of this.users.values()) if (u.subToken === token) return u;
    return null;
  }
  async upsertUser(user: User): Promise<void> {
    this.users.set(user.id, user);
  }
  async deleteUser(id: string): Promise<void> {
    this.users.delete(id);
  }
  async listInvites(): Promise<InviteCode[]> {
    return [...this.invites.values()];
  }
  async getInvite(code: string): Promise<InviteCode | null> {
    return this.invites.get(code) ?? null;
  }
  async upsertInvite(invite: InviteCode): Promise<void> {
    this.invites.set(invite.code, invite);
  }
  async deleteInvite(code: string): Promise<void> {
    this.invites.delete(code);
  }
  async getSiteConfig(): Promise<SiteConfig | null> {
    return this.siteConfig;
  }
  async setSiteConfig(config: SiteConfig): Promise<void> {
    this.siteConfig = config;
  }
}
