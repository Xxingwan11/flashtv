import type {
  FavoriteItem,
  InviteCode,
  SiteConfig,
  SourceConfig,
  SourceHealth,
  User,
  WatchProgress,
} from "../../shared/schema.js";

/** Runtime-agnostic persistence contract. Implemented by memory / sqlite / D1. */
export interface StorageAdapter {
  listSources(): Promise<SourceConfig[]>;
  upsertSource(source: SourceConfig): Promise<void>;
  deleteSource(id: string): Promise<void>;

  getHealth(sourceId: string): Promise<SourceHealth | null>;
  setHealth(health: SourceHealth): Promise<void>;
  listHealth(): Promise<SourceHealth[]>;

  listFavorites(): Promise<FavoriteItem[]>;
  addFavorite(fav: FavoriteItem): Promise<void>;
  removeFavorite(id: string): Promise<void>;

  getProgress(key: string): Promise<WatchProgress | null>;
  setProgress(progress: WatchProgress): Promise<void>;
  listProgress(): Promise<WatchProgress[]>;

  listUsers(): Promise<User[]>;
  getUserById(id: string): Promise<User | null>;
  getUserByUsername(username: string): Promise<User | null>;
  getUserBySubToken(token: string): Promise<User | null>;
  upsertUser(user: User): Promise<void>;
  deleteUser(id: string): Promise<void>;

  listInvites(): Promise<InviteCode[]>;
  getInvite(code: string): Promise<InviteCode | null>;
  upsertInvite(invite: InviteCode): Promise<void>;
  deleteInvite(code: string): Promise<void>;

  getSiteConfig(): Promise<SiteConfig | null>;
  setSiteConfig(config: SiteConfig): Promise<void>;
}
