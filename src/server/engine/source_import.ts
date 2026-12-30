import { SafeHttpUrlSchema, SourceConfigSchema, type SourceConfig } from "../../shared/schema.js";

function slug(s: string): string {
  const t = s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return t || "src";
}

function norm(s: string): string {
  return s.trim().toLowerCase().replace(/\/+$/, "");
}

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function add(out: SourceConfig[], seen: Set<string>, name: string, api: string, idHint: string): void {
  const nameT = name.trim().slice(0, 128);
  const apiT = api.trim();
  if (!nameT || !apiT) return;
  if (!SafeHttpUrlSchema.safeParse(apiT).success) return;
  let host = "";
  try {
    host = new URL(apiT).hostname;
  } catch {
    return;
  }
  const id = (idHint.trim() || `${slug(nameT)}-${slug(host)}`).slice(0, 64);
  const kId = `id:${norm(id)}`;
  const kApi = `api:${norm(apiT)}`;
  if (seen.has(kId) || seen.has(kApi)) return;
  const parsed = SourceConfigSchema.safeParse({ id, name: nameT, api: apiT });
  if (!parsed.success) return;
  seen.add(kId);
  seen.add(kApi);
  out.push(parsed.data);
}

function addLibreList(out: SourceConfig[], seen: Set<string>, arr: unknown): void {
  if (!Array.isArray(arr)) return;
  for (const e of arr) {
    if (!isObj(e)) continue;
    add(out, seen, String(e["name"] ?? ""), String(e["url"] ?? e["api"] ?? ""), String(e["id"] ?? ""));
  }
}

/** Parse MoonTV `api_site` object, TVBox `sites`, or LibreTV `sources`/top-level array. */
export function parseUpstreamSources(payload: unknown): SourceConfig[] {
  const out: SourceConfig[] = [];
  const seen = new Set<string>();
  if (Array.isArray(payload)) {
    addLibreList(out, seen, payload);
    return out;
  }
  if (!isObj(payload)) return [];
  const apiSite: unknown = payload["api_site"];
  if (Array.isArray(apiSite)) {
    for (const e of apiSite) {
      if (!isObj(e)) continue;
      add(out, seen, String(e["name"] ?? ""), String(e["api"] ?? ""), String(e["id"] ?? ""));
    }
  } else if (isObj(apiSite)) {
    for (const [key, v] of Object.entries(apiSite)) {
      if (!isObj(v)) continue;
      add(out, seen, String(v["name"] ?? key), String(v["api"] ?? ""), key);
    }
  }
  if (Array.isArray(payload["sites"])) {
    for (const e of payload["sites"]) {
      if (!isObj(e)) continue;
      if (e["type"] !== 0 && e["type"] !== 1) continue;
      add(out, seen, String(e["name"] ?? e["key"] ?? ""), String(e["api"] ?? ""), String(e["key"] ?? e["id"] ?? ""));
    }
  }
  if (Array.isArray(payload["sources"])) addLibreList(out, seen, payload["sources"]);
  return out;
}
