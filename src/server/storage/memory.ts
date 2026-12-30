import type { FavoriteItem, SourceConfig, SourceHealth, WatchProgress } from "../../shared/schema.js";
import type { StorageAdapter } from "./types.js";

export class MemoryStorage implements StorageAdapter {
  private sources = new Map<string, SourceConfig>();
  private health = new Map<string, SourceHealth>();
  private favorites = new Map<string, FavoriteItem>();
  private progress = new Map<string, WatchProgress>();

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
}
