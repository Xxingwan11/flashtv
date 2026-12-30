import type { Hono } from "hono";
import type { EmbyClient } from "../engine/emby.js";
import { MaccmsClient } from "../engine/maccms.js";
import type { StorageAdapter } from "../storage/types.js";

export interface DetailDeps {
  storage: StorageAdapter;
  emby?: EmbyClient | null;
  maccms?: MaccmsClient;
  embySourceId?: string;
}

export function registerDetail(app: Hono, deps: DetailDeps): void {
  const client = () => deps.maccms ?? new MaccmsClient();

  app.get("/api/detail", async (c) => {
    const source = (c.req.query("source") ?? "").trim();
    const id = (c.req.query("id") ?? "").trim();
    if (!source || !id) return c.json({ error: "missing source or id" }, 400);

    if (deps.emby && source === (deps.embySourceId ?? "emby")) {
      const d = await deps.emby.detail(id);
      if (!d) return c.json({ error: "not found" }, 404);
      return c.json(d);
    }
    const cfg = (await deps.storage.listSources().catch(() => [])).find((s) => s.id === source);
    if (!cfg) return c.json({ error: "unknown source" }, 404);
    const d = await client().detailOne({ id: cfg.id, name: cfg.name, api: cfg.api }, id);
    if (!d) return c.json({ error: "not found" }, 404);
    return c.json(d);
  });
}
