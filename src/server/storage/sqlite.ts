import { DatabaseSync } from "node:sqlite";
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

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS sources (id TEXT PRIMARY KEY, data TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS health (source_id TEXT PRIMARY KEY, data TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS favorites (id TEXT PRIMARY KEY, data TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS progress (key TEXT PRIMARY KEY, data TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, data TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS invites (code TEXT PRIMARY KEY, data TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, data TEXT NOT NULL)`,
];

const SITE_CONFIG_KEY = "site_config";

export class SqliteStorage implements StorageAdapter {
  private db: DatabaseSync;

  constructor(path: string = ":memory:") {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode = WAL;`);
    for (const ddl of SCHEMA) this.db.exec(ddl);
  }

  private all<T>(table: string, col: string): T[] {
    const rows = this.db.prepare(`SELECT data FROM ${table}`).all() as { data: string }[];
    void col;
    return rows.map((r) => JSON.parse(r.data) as T);
  }

  async listSources(): Promise<SourceConfig[]> {
    return this.all<SourceConfig>("sources", "id");
  }
  async upsertSource(s: SourceConfig): Promise<void> {
    this.db
      .prepare(`INSERT INTO sources (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data`)
      .run(s.id, JSON.stringify(s));
  }
  async deleteSource(id: string): Promise<void> {
    this.db.prepare(`DELETE FROM sources WHERE id = ?`).run(id);
  }
  async getHealth(sourceId: string): Promise<SourceHealth | null> {
    const row = this.db.prepare(`SELECT data FROM health WHERE source_id = ?`).get(sourceId) as
      | { data: string }
      | undefined;
    return row ? (JSON.parse(row.data) as SourceHealth) : null;
  }
  async setHealth(h: SourceHealth): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO health (source_id, data) VALUES (?, ?) ON CONFLICT(source_id) DO UPDATE SET data = excluded.data`,
      )
      .run(h.sourceId, JSON.stringify(h));
  }
  async listHealth(): Promise<SourceHealth[]> {
    return this.all<SourceHealth>("health", "source_id");
  }
  async listFavorites(): Promise<FavoriteItem[]> {
    return this.all<FavoriteItem>("favorites", "id");
  }
  async addFavorite(f: FavoriteItem): Promise<void> {
    this.db
      .prepare(`INSERT INTO favorites (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data`)
      .run(f.id, JSON.stringify(f));
  }
  async removeFavorite(id: string): Promise<void> {
    this.db.prepare(`DELETE FROM favorites WHERE id = ?`).run(id);
  }
  async getProgress(key: string): Promise<WatchProgress | null> {
    const row = this.db.prepare(`SELECT data FROM progress WHERE key = ?`).get(key) as
      | { data: string }
      | undefined;
    return row ? (JSON.parse(row.data) as WatchProgress) : null;
  }
  async setProgress(p: WatchProgress): Promise<void> {
    this.db
      .prepare(`INSERT INTO progress (key, data) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data`)
      .run(p.key, JSON.stringify(p));
  }
  async listProgress(): Promise<WatchProgress[]> {
    return this.all<WatchProgress>("progress", "key");
  }
  async listUsers(): Promise<User[]> {
    return this.all<User>("users", "id");
  }
  async getUserById(id: string): Promise<User | null> {
    const row = this.db.prepare(`SELECT data FROM users WHERE id = ?`).get(id) as
      | { data: string }
      | undefined;
    return row ? (JSON.parse(row.data) as User) : null;
  }
  async getUserByUsername(username: string): Promise<User | null> {
    for (const u of this.all<User>("users", "id")) if (u.username === username) return u;
    return null;
  }
  async getUserBySubToken(token: string): Promise<User | null> {
    for (const u of this.all<User>("users", "id")) if (u.subToken === token) return u;
    return null;
  }
  async upsertUser(u: User): Promise<void> {
    this.db
      .prepare(`INSERT INTO users (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data`)
      .run(u.id, JSON.stringify(u));
  }
  async deleteUser(id: string): Promise<void> {
    this.db.prepare(`DELETE FROM users WHERE id = ?`).run(id);
  }
  async listInvites(): Promise<InviteCode[]> {
    return this.all<InviteCode>("invites", "code");
  }
  async getInvite(code: string): Promise<InviteCode | null> {
    const row = this.db.prepare(`SELECT data FROM invites WHERE code = ?`).get(code) as
      | { data: string }
      | undefined;
    return row ? (JSON.parse(row.data) as InviteCode) : null;
  }
  async upsertInvite(invite: InviteCode): Promise<void> {
    this.db
      .prepare(`INSERT INTO invites (code, data) VALUES (?, ?) ON CONFLICT(code) DO UPDATE SET data = excluded.data`)
      .run(invite.code, JSON.stringify(invite));
  }
  async deleteInvite(code: string): Promise<void> {
    this.db.prepare(`DELETE FROM invites WHERE code = ?`).run(code);
  }
  async getSiteConfig(): Promise<SiteConfig | null> {
    const row = this.db.prepare(`SELECT data FROM kv WHERE key = ?`).get(SITE_CONFIG_KEY) as
      | { data: string }
      | undefined;
    return row ? (JSON.parse(row.data) as SiteConfig) : null;
  }
  async setSiteConfig(config: SiteConfig): Promise<void> {
    this.db
      .prepare(`INSERT INTO kv (key, data) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data`)
      .run(SITE_CONFIG_KEY, JSON.stringify(config));
  }

  close(): void {
    this.db.close();
  }
}
