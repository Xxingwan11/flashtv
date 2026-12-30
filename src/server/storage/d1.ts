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

/** Minimal structural D1 type — no cloudflare workers runtime dep needed. */
export interface D1Result<T> {
  results: T[];
}
export interface D1Statement {
  bind(...params: unknown[]): {
    all<T>(): Promise<D1Result<T>>;
    first<T>(): Promise<T | null>;
    run(): Promise<unknown>;
  };
}
export interface D1DatabaseLike {
  prepare(query: string): D1Statement;
  exec?(query: string): Promise<unknown>;
  batch?(stmts: unknown[]): Promise<unknown[]>;
}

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

export class D1Storage implements StorageAdapter {
  constructor(private db: D1DatabaseLike) {}

  async init(): Promise<void> {
    if (this.db.exec) {
      await this.db.exec(SCHEMA.join("; "));
      return;
    }
    if (this.db.batch) {
      await this.db.batch(SCHEMA.map((sql) => this.db.prepare(sql)));
      return;
    }
    for (const sql of SCHEMA) await this.db.prepare(sql).bind().run();
  }

  private async all<T>(table: string): Promise<T[]> {
    const res = await this.db.prepare(`SELECT data as data FROM ${table}`).bind().all<{ data: string }>();
    return res.results.map((r) => JSON.parse(r.data) as T);
  }

  async listSources(): Promise<SourceConfig[]> {
    return this.all<SourceConfig>("sources");
  }
  async upsertSource(s: SourceConfig): Promise<void> {
    await this.db
      .prepare(`INSERT INTO sources (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data`)
      .bind(s.id, JSON.stringify(s))
      .run();
  }
  async deleteSource(id: string): Promise<void> {
    await this.db.prepare(`DELETE FROM sources WHERE id = ?`).bind(id).run();
  }
  async getHealth(sourceId: string): Promise<SourceHealth | null> {
    const row = await this.db.prepare(`SELECT data as data FROM health WHERE source_id = ?`).bind(sourceId).first<{
      data: string;
    }>();
    return row ? (JSON.parse(row.data) as SourceHealth) : null;
  }
  async setHealth(h: SourceHealth): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO health (source_id, data) VALUES (?, ?) ON CONFLICT(source_id) DO UPDATE SET data = excluded.data`,
      )
      .bind(h.sourceId, JSON.stringify(h))
      .run();
  }
  async listHealth(): Promise<SourceHealth[]> {
    return this.all<SourceHealth>("health");
  }
  async listFavorites(): Promise<FavoriteItem[]> {
    return this.all<FavoriteItem>("favorites");
  }
  async addFavorite(f: FavoriteItem): Promise<void> {
    await this.db
      .prepare(`INSERT INTO favorites (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data`)
      .bind(f.id, JSON.stringify(f))
      .run();
  }
  async removeFavorite(id: string): Promise<void> {
    await this.db.prepare(`DELETE FROM favorites WHERE id = ?`).bind(id).run();
  }
  async getProgress(key: string): Promise<WatchProgress | null> {
    const row = await this.db.prepare(`SELECT data as data FROM progress WHERE key = ?`).bind(key).first<{
      data: string;
    }>();
    return row ? (JSON.parse(row.data) as WatchProgress) : null;
  }
  async setProgress(p: WatchProgress): Promise<void> {
    await this.db
      .prepare(`INSERT INTO progress (key, data) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data`)
      .bind(p.key, JSON.stringify(p))
      .run();
  }
  async listProgress(): Promise<WatchProgress[]> {
    return this.all<WatchProgress>("progress");
  }
  async listUsers(): Promise<User[]> {
    return this.all<User>("users");
  }
  async getUserById(id: string): Promise<User | null> {
    const row = await this.db.prepare(`SELECT data as data FROM users WHERE id = ?`).bind(id).first<{
      data: string;
    }>();
    return row ? (JSON.parse(row.data) as User) : null;
  }
  async getUserByUsername(username: string): Promise<User | null> {
    for (const u of await this.listUsers()) if (u.username === username) return u;
    return null;
  }
  async getUserBySubToken(token: string): Promise<User | null> {
    for (const u of await this.listUsers()) if (u.subToken === token) return u;
    return null;
  }
  async upsertUser(u: User): Promise<void> {
    await this.db
      .prepare(`INSERT INTO users (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data`)
      .bind(u.id, JSON.stringify(u))
      .run();
  }
  async deleteUser(id: string): Promise<void> {
    await this.db.prepare(`DELETE FROM users WHERE id = ?`).bind(id).run();
  }
  async listInvites(): Promise<InviteCode[]> {
    return this.all<InviteCode>("invites");
  }
  async getInvite(code: string): Promise<InviteCode | null> {
    const row = await this.db.prepare(`SELECT data as data FROM invites WHERE code = ?`).bind(code).first<{
      data: string;
    }>();
    return row ? (JSON.parse(row.data) as InviteCode) : null;
  }
  async upsertInvite(invite: InviteCode): Promise<void> {
    await this.db
      .prepare(`INSERT INTO invites (code, data) VALUES (?, ?) ON CONFLICT(code) DO UPDATE SET data = excluded.data`)
      .bind(invite.code, JSON.stringify(invite))
      .run();
  }
  async deleteInvite(code: string): Promise<void> {
    await this.db.prepare(`DELETE FROM invites WHERE code = ?`).bind(code).run();
  }
  async getSiteConfig(): Promise<SiteConfig | null> {
    const row = await this.db.prepare(`SELECT data as data FROM kv WHERE key = ?`).bind(SITE_CONFIG_KEY).first<{
      data: string;
    }>();
    return row ? (JSON.parse(row.data) as SiteConfig) : null;
  }
  async setSiteConfig(config: SiteConfig): Promise<void> {
    await this.db
      .prepare(`INSERT INTO kv (key, data) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data`)
      .bind(SITE_CONFIG_KEY, JSON.stringify(config))
      .run();
  }
}
