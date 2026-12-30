import type { Context, Hono } from "hono";
import { SourceConfigSchema, parseSafeHttpUrl, type Role, type SourceConfig } from "../../shared/schema.js";
import { canRoleAccessSource } from "../engine/maccms.js";
import { MAX_JSON_BYTES, SafeFetchError, safeFetchText, type FetchFn } from "../engine/safe_fetch.js";
import { parseUpstreamSources } from "../engine/source_import.js";
import type { StorageAdapter } from "../storage/types.js";

export interface SourcesDeps {
  fetcher?: FetchFn;
}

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

type Vars = { uid?: string; role?: string };
const roleOf = (c: Context): Role => {
  const r = (c as Context<{ Variables: Vars }>).get("role");
  return r === "admin" || r === "vip" || r === "guest" ? r : "guest";
};

export function registerSources(app: Hono, storage: StorageAdapter, opts?: SourcesDeps | FetchFn): void {
  const fetcher: FetchFn | undefined =
    typeof opts === "function" ? opts : opts?.fetcher;
  const adminOnly = (c: Context) => (roleOf(c) === "admin" ? null : c.json({ error: "forbidden" }, 403));

  app.get("/api/sources", async (c) => {
    const role = roleOf(c);
    const [all, health] = await Promise.all([storage.listSources(), storage.listHealth()]);
    const sources = all.filter((s) => canRoleAccessSource(role, s.visibility ?? "public"));
    const ids = new Set(sources.map((s) => s.id));
    return c.json({ sources, health: health.filter((h) => ids.has(h.sourceId)) });
  });

  app.post("/api/sources", async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const body = await c.req.json().catch(() => null);
    const parsed = SourceConfigSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: "invalid source" }, 400);
    await storage.upsertSource(parsed.data);
    return c.json({ ok: true, source: parsed.data });
  });

  const remove = async (c: Context, id: string) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    if (!id) return c.json({ error: "missing id" }, 400);
    await storage.deleteSource(id);
    return c.json({ ok: true });
  };
  app.delete("/api/sources", (c) => remove(c, c.req.query("id") ?? ""));
  app.delete("/api/sources/:id", (c) => remove(c, c.req.param("id") ?? ""));

  app.post("/api/sources/sync", async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const body: unknown = await c.req.json().catch(() => null);
    let payload: unknown = body;
    const url =
      body != null && typeof body === "object" && !Array.isArray(body)
        ? String((body as Record<string, unknown>)["url"] ?? "").trim()
        : "";
    if (url) {
      try {
        const { text } = await safeFetchText(url, { maxBytes: MAX_JSON_BYTES, fetcher });
        payload = JSON.parse(text) as unknown;
      } catch (err) {
        if (err instanceof SafeFetchError) return c.json({ error: err.message }, err.status as 403);
        if (err instanceof SyntaxError) return c.json({ error: "invalid json" }, 400);
        return c.json({ error: "fetch failed" }, 502);
      }
    }
    let sources = parseUpstreamSources(payload);
    if (sources.length === 0) {
      const modern =
        Array.isArray(payload) ||
        (payload != null &&
          typeof payload === "object" &&
          ("sites" in (payload as Record<string, unknown>) ||
            "api_site" in (payload as Record<string, unknown>) ||
            "sources" in (payload as Record<string, unknown>)));
      if (!modern) sources = normalizeSyncBody(payload);
    }
    if (sources.length === 0) return c.json({ error: "no valid sources" }, 400);
    for (const s of sources) await storage.upsertSource(s);
    return c.json({ ok: true, added: sources.length, sources });
  });
}
