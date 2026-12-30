import type { FavoriteItem, SourceConfig, SourceHealth, WatchProgress } from "../../shared/schema.js";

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
}
