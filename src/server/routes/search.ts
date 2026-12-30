import type { Hono } from "hono";
import type { EmbyClient } from "../engine/emby.js";
import { MaccmsClient, streamSearch, type MaccmsSource } from "../engine/maccms.js";
import type { StorageAdapter } from "../storage/types.js";

export interface SearchDeps {
  storage: StorageAdapter;
  emby?: EmbyClient | null;
  maccms?: MaccmsClient;
  embySourceId?: string;
}

async function activeSources(storage: StorageAdapter): Promise<MaccmsSource[]> {
  const all = await storage.listSources().catch(() => []);
  return all.filter((s) => s.enabled !== false).map((s) => ({ id: s.id, name: s.name, api: s.api }));
}

export function registerSearch(app: Hono, deps: SearchDeps): void {
  const client = () => deps.maccms ?? new MaccmsClient();

  app.get("/api/search", async (c) => {
    const kw = (c.req.query("kw") ?? "").trim();
    if (!kw) return c.json({ error: "missing kw" }, 400);
    const only = c.req.query("source") ?? "";
    let sources = await activeSources(deps.storage);
    if (only) sources = sources.filter((s) => s.id === only);
    const hits = await client().searchAll(sources, kw);
    return c.json({ keyword: kw, results: hits });
  });

  app.get("/api/search/stream", async (c) => {
    const kw = (c.req.query("kw") ?? "").trim();
    if (!kw) return c.json({ error: "missing kw" }, 400);
    const only = c.req.query("source") ?? "";
    let sources = await activeSources(deps.storage);
    if (only) sources = sources.filter((s) => s.id === only);
    const emby = deps.emby ?? undefined;
    const gen = streamSearch({ keyword: kw, sources, client: client(), emby, embySourceId: deps.embySourceId });
    const stream = new ReadableStream({
      async start(ctrl) {
        const enc = new TextEncoder();
        const send = (obj: unknown) => ctrl.enqueue(enc.encode(`data: ${JSON.stringify(obj)}\n\n`));
        try {
          for await (const hit of gen) send({ type: "result", ...hit });
          send({ type: "done", source: "", items: [], message: "" });
        } catch (err) {
          send({ type: "error", source: "", items: [], message: String(err) });
        }
        ctrl.close();
      },
    });
    return new Response(stream, {
      headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" },
    });
  });
}
