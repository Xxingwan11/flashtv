import type { Hono } from "hono";
import { SourceConfigSchema, parseSafeHttpUrl, type SourceConfig } from "../../shared/schema.js";
import type { StorageAdapter } from "../storage/types.js";

function slug(s: string): string {
  const t = s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return t || "src";
}

/** Accept LunaTV-style `api_site` JSON: array | {sites|list|api_site|data}. */
export function normalizeSyncBody(body: unknown): SourceConfig[] {
  const raw: unknown = body != null && typeof body === "object" && !Array.isArray(body)
    ? ((body as Record<string, unknown>)["sites"] ??
      (body as Record<string, unknown>)["list"] ??
      (body as Record<string, unknown>)["api_site"] ??
      (body as Record<string, unknown>)["data"] ??
      (body as Record<string, unknown>)["sites_list"])
    : body;
  const arr = Array.isArray(raw) ? raw : raw != null && typeof raw === "object" ? Object.values(raw) : [];
  const out: SourceConfig[] = [];
  for (const e of arr) {
    if (!e || typeof e !== "object") continue;
    const r = e as Record<string, unknown>;
    const name = String(r["name"] ?? r["title"] ?? "").trim();
    const api = String(r["api"] ?? r["url"] ?? r["resource"] ?? "").trim();
    if (!name || !api || !parseSafeHttpUrl(api)) continue;
    const id = String(r["id"] ?? "").trim() || `${slug(name)}-${slug(new URL(api).hostname)}`;
    const parsed = SourceConfigSchema.safeParse({ id, name, api, enabled: r["enabled"] ?? true });
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

export function registerSources(app: Hono, storage: StorageAdapter): void {
  app.get("/api/sources", async (c) => {
    const [sources, health] = await Promise.all([storage.listSources(), storage.listHealth()]);
    return c.json({ sources, health });
  });

  app.post("/api/sources", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = SourceConfigSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: "invalid source" }, 400);
    await storage.upsertSource(parsed.data);
    return c.json({ ok: true, source: parsed.data });
  });

  app.delete("/api/sources", async (c) => {
    const id = c.req.query("id") ?? "";
    if (!id) return c.json({ error: "missing id" }, 400);
    await storage.deleteSource(id);
    return c.json({ ok: true });
  });

  app.post("/api/sources/sync", async (c) => {
    const body = await c.req.json().catch(() => null);
    const sources = normalizeSyncBody(body);
    if (sources.length === 0) return c.json({ error: "no valid sources" }, 400);
    for (const s of sources) await storage.upsertSource(s);
    return c.json({ ok: true, added: sources.length, sources });
  });
}
