#!/usr/bin/env node
/**
 * probe-playback.mjs — real-network playback reliability probe (zero deps, Node 26).
 *
 * For each SFW candidate source (skipping names containing 🔞):
 *   1) search API latency (ms)            GET /api/search?kw=&source=
 *   2) /api/detail .m3u8 extraction      first episode URL matching /.m3u8/i
 *   3) /api/m3u8 #EXTM3U rewrite check   GET /api/m3u8?ts=1&url= contains #EXTM3U
 *   4) first .ts segment throughput       KB/s + TTFB (ms), relay URL preferred
 *
 * Prints a ranked table. With --apply, keeps ONLY the fastest Top N verified
 * sources enabled via POST /api/sources (everything else disabled). Dry-run
 * changes NO enabled flags.
 *
 * Usage:
 *   node scripts/probe-playback.mjs --base http://127.0.0.1:8090 \
 *     --password <pwd> [--upstream <url>] [--top 18] [--kw 爱] [--apply]
 *   PASSWORD env works instead of --password.
 */

const DEFAULT_UPSTREAM = "https://raw.githubusercontent.com/hafrey1/LunaTV-config/main/jin18.json";

function parseArgs(argv) {
  const out = { base: "", password: process.env.PASSWORD ?? "", upstream: DEFAULT_UPSTREAM, top: 18, kw: "爱", apply: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = (name) => {
      const eq = a.indexOf("=");
      if (a.startsWith(name + "=")) return a.slice(name.length + 1);
      if (a === name) return argv[++i] ?? "";
      return undefined;
    };
    if (a.startsWith("--base")) out.base = val("--base") ?? out.base;
    else if (a.startsWith("--password")) out.password = val("--password") ?? out.password;
    else if (a.startsWith("--upstream")) out.upstream = val("--upstream") ?? out.upstream;
    else if (a.startsWith("--top")) out.top = Number(val("--top") ?? out.top);
    else if (a.startsWith("--kw")) out.kw = val("--kw") ?? out.kw;
    else if (a === "--apply") out.apply = true;
    else if (a === "--help" || a === "-h") out.help = true;
  }
  out.base = out.base.replace(/\/+$/, "");
  return out;
}

function headers(password) {
  const h = {};
  if (password) h["X-FlashTV-Password"] = password;
  return h;
}

async function fetchJson(url, { password, timeoutMs = 15000 } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: headers(password), signal: ctrl.signal });
    const body = await res.text();
    let json = null;
    try { json = JSON.parse(body); } catch { /* non-json */ }
    return { status: res.status, ok: res.ok, json, text: body };
  } finally {
    clearTimeout(t);
  }
}

/** Tolerant LunaTV-style upstream parse -> [{name, api}]. */
function parseUpstream(payload) {
  const raw = payload != null && typeof payload === "object" && !Array.isArray(payload)
    ? (payload.sites ?? payload.list ?? payload.api_site ?? payload.data ?? payload.sources ?? Object.values(payload))
    : payload;
  const arr = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const e of arr) {
    if (!e || typeof e !== "object") continue;
    const name = String(e.name ?? e.title ?? "").trim();
    const api = String(e.api ?? e.url ?? e.resource ?? "").trim();
    if (!name || !/^https?:\/\//i.test(api)) continue;
    out.push({ name, api });
  }
  return out;
}

const isSfw = (name) => !name.includes("🔞");

function normApi(api) {
  return api.trim().replace(/\/+$/, "").toLowerCase();
}

async function probeSource(base, password, kw, src) {
  const r = { id: src.id, name: src.name, searchMs: -1, detailM3u8: false, rewriteOk: false, segTtfbMs: -1, segKBs: 0, verified: false, note: "" };
  // 1) search latency
  try {
    const t0 = performance.now();
    const s = await fetchJson(`${base}/api/search?kw=${encodeURIComponent(kw)}&source=${encodeURIComponent(src.id)}`, { password });
    r.searchMs = Math.round(performance.now() - t0);
    const items = (s.json?.results ?? []).flatMap((g) => g.items ?? []);
    if (!s.ok || items.length === 0) { r.note = s.ok ? "no results" : `search http ${s.status}`; return r; }
    var firstId = items[0].id;
  } catch (e) {
    r.note = `search err: ${e?.message ?? e}`;
    return r;
  }
  // 2) detail .m3u8 extraction
  let epUrl = "";
  try {
    const d = await fetchJson(`${base}/api/detail?source=${encodeURIComponent(src.id)}&id=${encodeURIComponent(firstId)}`, { password });
    const eps = d.json?.episodes ?? d.json?.video?.episodes ?? [];
    const hit = eps.find((e) => /\.m3u8(\?|$)/i.test(e?.url ?? ""));
    if (!hit) { r.note = "no m3u8 episode"; return r; }
    epUrl = hit.url;
    r.detailM3u8 = true;
  } catch (e) {
    r.note = `detail err: ${e?.message ?? e}`;
    return r;
  }
  // 3) /api/m3u8 rewrite check
  const m3u8Url = `${base}/api/m3u8?ts=1&url=${encodeURIComponent(epUrl)}`;
  let playlist = "";
  try {
    const m = await fetchJson(m3u8Url, { password });
    playlist = m.text ?? "";
    if (!m.ok || !playlist.includes("#EXTM3U")) { r.note = `m3u8 http ${m.status}`; return r; }
    if (playlist.includes("#EXT-X-STREAM-INF")) {
      const variant = playlist.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith("#"));
      if (variant) {
        const subUrl = variant.startsWith("http") ? variant : `${base}${variant}`;
        const sub = await fetchJson(subUrl, { password });
        if (sub.ok && (sub.text ?? "").includes("#EXTM3U")) playlist = sub.text ?? playlist;
      }
    }
    r.rewriteOk = playlist.includes("/api/m3u8/seg?url=");
  } catch (e) {
    r.note = `m3u8 err: ${e?.message ?? e}`;
    return r;
  }
  // 4) first .ts segment throughput (relay URL preferred)
  let segUrl = "";
  const relayHit = playlist.split(/\r?\n/).map((l) => l.trim()).find((l) => l.includes("/api/m3u8/seg?url="));
  if (relayHit) segUrl = relayHit.startsWith("http") ? relayHit : `${base}${relayHit}`;
  else {
    const direct = playlist.split(/\r?\n/).map((l) => l.trim()).find((l) => /^https?:\/\/.*\.ts(\?|$)/i.test(l));
    if (!direct) { r.note = "no .ts in playlist"; return r; }
    segUrl = direct;
  }
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 30000);
    const t0 = performance.now();
    const res = await fetch(segUrl, { headers: headers(password), signal: ctrl.signal });
    const ttfb = performance.now() - t0;
    if (!res.ok) { clearTimeout(t); r.note = `seg http ${res.status}`; return r; }
    const buf = await res.arrayBuffer();
    clearTimeout(t);
    const totalMs = performance.now() - t0;
    r.segTtfbMs = Math.round(ttfb);
    r.segKBs = totalMs > 0 ? Math.round((buf.byteLength / 1024) / (totalMs / 1000)) : 0;
    r.verified = r.detailM3u8 && playlist.includes("#EXTM3U");
  } catch (e) {
    r.note = `seg err: ${e?.message ?? e}`;
  }
  return r;
}

function printTable(rows) {
  const head = ["#", "source", "search", "m3u8?", "rewrite?", "segTTFB", "segKB/s", "verdict"];
  const lines = rows.map((r, i) => [
    String(i + 1),
    r.name.slice(0, 24),
    r.searchMs >= 0 ? `${r.searchMs}ms` : "—",
    r.detailM3u8 ? "yes" : "no",
    r.rewriteOk ? "yes" : "no",
    r.segTtfbMs >= 0 ? `${r.segTtfbMs}ms` : "—",
    r.segKBs > 0 ? String(r.segKBs) : "—",
    r.verified ? "OK" : (r.note || "FAIL"),
  ]);
  const widths = head.map((h, i) => Math.max(h.length, ...lines.map((l) => l[i].length)));
  const fmt = (cols) => cols.map((c, i) => c.padEnd(widths[i])).join("  ");
  console.log(fmt(head));
  console.log(widths.map((w) => "-".repeat(w)).join("  "));
  for (const l of lines) console.log(fmt(l));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.base) {
    console.log("Usage: node scripts/probe-playback.mjs --base <url> [--password <pwd> | PASSWORD env] [--upstream <url>] [--top 18] [--kw 爱] [--apply]");
    process.exit(args.help ? 0 : 2);
  }
  if (!Number.isFinite(args.top) || args.top <= 0) {
    console.error("error: --top must be a positive number");
    process.exit(2);
  }

  const got = await fetchJson(`${args.base}/api/sources`, { password: args.password });
  if (!got.ok) {
    console.error(`error: GET /api/sources -> http ${got.status} (check --base / --password)`);
    process.exit(1);
  }
  const installed = got.json?.sources ?? [];

  let upstream = [];
  try {
    const u = await fetchJson(args.upstream, { timeoutMs: 20000 });
    if (u.ok && u.json) upstream = parseUpstream(u.json);
  } catch (e) {
    console.error(`warn: upstream fetch failed (${e?.message ?? e}); probing installed sources only`);
  }
  const sfwApis = new Set(upstream.filter((e) => isSfw(e.name)).map((e) => normApi(e.api)));
  const blockedApis = new Set(upstream.filter((e) => !isSfw(e.name)).map((e) => normApi(e.api)));
  const candidates = installed.filter((s) => {
    const api = normApi(String(s.api ?? ""));
    if (blockedApis.has(api)) return false; // 🔞 upstream entry wins on conflict
    if (upstream.length > 0 && sfwApis.size > 0) return sfwApis.has(api);
    return isSfw(String(s.name ?? ""));
  });
  if (candidates.length === 0) {
    console.error("error: no SFW candidates to probe (empty sources list or all filtered)");
    process.exit(1);
  }
  console.log(`probing ${candidates.length} sources (kw=${args.kw}) against ${args.base} ...`);

  const CONC = 5;
  const results = new Array(candidates.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(CONC, candidates.length) }, async () => {
    while (next < candidates.length) {
      const i = next++;
      results[i] = await probeSource(args.base, args.password, args.kw, candidates[i]);
      const r = results[i];
      console.log(`[${i + 1}/${candidates.length}] ${r.name}: search=${r.searchMs}ms m3u8=${r.detailM3u8 ? "yes" : "no"} seg=${r.segKBs}KB/s ${r.verified ? "OK" : r.note}`);
    }
  }));

  const ranked = [...results].sort((a, b) =>
    (b.verified - a.verified) || (b.segKBs - a.segKBs) || (a.searchMs - b.searchMs));
  console.log("");
  printTable(ranked);
  const okCount = ranked.filter((r) => r.verified).length;
  console.log(`\nverified ${okCount}/${ranked.length}`);

  if (!args.apply) {
    console.log("dry-run: no changes made. Re-run with --apply to keep ONLY the fastest Top N enabled.");
    return;
  }
  if (okCount < 3) {
    console.error(`refusing --apply: only ${okCount} verified source(s) (< 3 minimum)`);
    process.exit(1);
  }
  const keep = new Set(ranked.filter((r) => r.verified).slice(0, args.top).map((r) => r.id));
  console.log(`apply: enabling ${keep.size} source(s), disabling the rest ...`);
  for (const s of installed) {
    const want = keep.has(s.id);
    if ((s.enabled ?? true) === want) continue;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 15000);
    try {
      const res = await fetch(`${args.base}/api/sources`, {
        method: "POST",
        headers: { ...headers(args.password), "Content-Type": "application/json" },
        body: JSON.stringify({ ...s, enabled: want }),
        signal: ctrl.signal,
      });
      console.log(`  ${want ? "enable " : "disable"} ${s.id}: http ${res.status}`);
    } catch (e) {
      console.log(`  ${want ? "enable " : "disable"} ${s.id}: ERROR ${e?.message ?? e}`);
    } finally {
      clearTimeout(t);
    }
  }
  console.log("done.");
}

main().catch((e) => {
  console.error(`fatal: ${e?.stack ?? e?.message ?? e}`);
  process.exit(1);
});
