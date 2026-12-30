import type { Context, Hono } from "hono";
import { FavoriteItemSchema, WatchProgressSchema } from "../../shared/schema.js";
import type { StorageAdapter } from "../storage/types.js";

export function registerLibrary(app: Hono, storage: StorageAdapter): void {
  app.get("/api/favorites", async (c) => {
    return c.json({ favorites: await storage.listFavorites() });
  });

  app.post("/api/favorites", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = FavoriteItemSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: "invalid favorite" }, 400);
    const fav = { ...parsed.data, addedAt: parsed.data.addedAt || new Date().toISOString() };
    await storage.addFavorite(fav);
    return c.json({ ok: true, favorite: fav });
  });

  app.delete("/api/favorites", async (c) => {
    const id = c.req.query("id") ?? "";
    if (!id) return c.json({ error: "missing id" }, 400);
    await storage.removeFavorite(id);
    return c.json({ ok: true });
  });

  app.get("/api/progress", async (c) => {
    const key = c.req.query("key") ?? "";
    if (key) return c.json({ progress: await storage.getProgress(key) });
    return c.json({ progress: await storage.listProgress() });
  });

  const saveProgress = async (c: Context) => {
    const body = await c.req.json().catch(() => null);
    const parsed = WatchProgressSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: "invalid progress" }, 400);
    const p = { ...parsed.data, updatedAt: new Date().toISOString() };
    await storage.setProgress(p);
    return c.json({ ok: true, progress: p });
  };
  app.put("/api/progress", (c) => saveProgress(c));
  app.post("/api/progress", (c) => saveProgress(c));
}
