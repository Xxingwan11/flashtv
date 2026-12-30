import { DatabaseSync } from "node:sqlite";
import type { FavoriteItem, SourceConfig, SourceHealth, WatchProgress } from "../../shared/schema.js";
import type { StorageAdapter } from "./types.js";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS sources (id TEXT PRIMARY KEY, data TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS health (source_id TEXT PRIMARY KEY, data TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS favorites (id TEXT PRIMARY KEY, data TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS progress (key TEXT PRIMARY KEY, data TEXT NOT NULL)`,
];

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

  close(): void {
    this.db.close();
  }
}
