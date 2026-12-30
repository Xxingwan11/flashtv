import type { Context, Hono } from "hono";
import type { Role } from "../../shared/schema.js";
import type { EmbyClient } from "../engine/emby.js";
import { MaccmsClient, canRoleAccessSource, streamSearch, type MaccmsSource } from "../engine/maccms.js";
import type { MetricsTracker } from "../engine/metrics.js";
import type { StorageAdapter } from "../storage/types.js";

export interface SearchDeps {
  storage: StorageAdapter;
  emby?: EmbyClient | null;
  maccms?: MaccmsClient;
  embySourceId?: string;
  metrics?: MetricsTracker;
}

type Vars = { uid?: string; role?: string };
const roleOf = (c: Context): Role => {
  const r = (c as Context<{ Variables: Vars }>).get("role");
  if (r === undefined || r === null || r === "") return "admin";
  return r === "admin" || r === "vip" || r === "guest" ? r : "admin";
};

async function activeSources(storage: StorageAdapter): Promise<MaccmsSource[]> {
  const all = await storage.listSources().catch(() => []);
  return all
    .filter((s) => s.enabled !== false)
    .map((s) => ({ id: s.id, name: s.name, api: s.api, type: s.type, visibility: s.visibility }));
}

export function registerSearch(app: Hono, deps: SearchDeps): void {
  const client = () => deps.maccms ?? new MaccmsClient();

  app.get("/api/search", async (c) => {
    const kw = (c.req.query("kw") ?? "").trim();
    if (!kw) return c.json({ error: "missing kw" }, 400);
    const role = roleOf(c);
    const only = c.req.query("source") ?? "";
    let sources = (await activeSources(deps.storage)).filter((s) =>
      canRoleAccessSource(role, s.visibility ?? "public"),
    );
    if (only) sources = sources.filter((s) => s.id === only);
    const hits = await client().searchAll(sources, kw);
    deps.metrics?.recordSearch(kw);
    return c.json({ keyword: kw, results: hits });
  });

  app.get("/api/search/stream", async (c) => {
    const kw = (c.req.query("kw") ?? "").trim();
    if (!kw) return c.json({ error: "missing kw" }, 400);
    const role = roleOf(c);
    const only = c.req.query("source") ?? "";
    let sources = (await activeSources(deps.storage)).filter((s) =>
      canRoleAccessSource(role, s.visibility ?? "public"),
    );
    if (only) sources = sources.filter((s) => s.id === only);
    deps.metrics?.recordSearch(kw);
    const emby = deps.emby ?? undefined;
    const gen = streamSearch({ keyword: kw, sources, client: client(), emby, embySourceId: deps.embySourceId, role });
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
