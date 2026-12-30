import { describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.js";
import { LruTtlCache } from "../src/server/engine/cache.js";
import { CircuitBreaker } from "../src/server/engine/circuit.js";
import { EmbyClient } from "../src/server/engine/emby.js";
import { MaccmsClient } from "../src/server/engine/maccms.js";
import { MetricsTracker } from "../src/server/engine/metrics.js";
import { hashPassword, signM3u8Url, TokenBucketLimiter } from "../src/server/engine/security.js";
import { MemoryStorage } from "../src/server/storage/memory.js";
import type { Role } from "../src/shared/schema.js";

/* ---------- shared stubs ---------- */

const MACCMS_LIST = {
  list: [{ vod_id: "v1", vod_name: "Test Movie", vod_pic: "https://img.test/c.jpg", vod_year: "2024", vod_remarks: "HD" }],
};
const MACCMS_DETAIL = {
  list: [{ vod_id: "v1", vod_name: "Test Movie", vod_play_url: "ep1$https://cdn.test/e1.m3u8#ep2$https://cdn.test/e2.m3u8" }],
};

function maccmsStub() {
  return new MaccmsClient({
    fetcher: (async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("ids=")) return new Response(JSON.stringify(MACCMS_DETAIL), { status: 200 });
      return new Response(JSON.stringify(MACCMS_LIST), { status: 200 });
    }) as typeof fetch,
  });
}

function embyStub() {
  return new EmbyClient(
    { url: "https://emby.test", apiKey: "k", userId: "u" },
    "emby",
    (async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("/Items/")) {
        return new Response(JSON.stringify({ Id: "e1", Name: "Emby Movie" }), { status: 200 });
      }
      return new Response(JSON.stringify({ Items: [{ Id: "e1", Name: "Emby Movie" }] }), { status: 200 });
    }) as typeof fetch,
  );
}

const M3U8_SRC = "#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:8.0,\nseg1.ts\n#EXT-X-ENDLIST";
function m3u8Fetch() {
  return (async () => new Response(M3U8_SRC, { status: 200 })) as typeof fetch;
}

const bigLimiter = () => new TokenBucketLimiter(100_000, 100_000, 100_000);

async function seedUser(
  storage: MemoryStorage,
  username: string,
  password: string,
  role: Role,
  subToken?: string,
  disabled = false,
) {
  await storage.upsertUser({
    id: `u-${username}`,
    username,
    role,
    passwordHash: await hashPassword(password),
    subToken: subToken ?? `sub-${username}`,
    disabled,
    createdAt: new Date().toISOString(),
  });
}

async function loginCookie(app: ReturnType<typeof createApp>, username: string, password: string): Promise<string> {
  const res = await app.request("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
  expect(res.status).toBe(200);
  const raw = res.headers.get("set-cookie") ?? "";
  return (raw.split(";")[0] ?? "").trim();
}

const cookieHeader = (cookie: string) => ({ Cookie: cookie });

async function seedRoleSources(storage: MemoryStorage) {
  await storage.upsertSource({ id: "pub", name: "Pub", api: "https://pub.test/api", enabled: true, type: "maccms", visibility: "public" });
  await storage.upsertSource({ id: "vip", name: "Vip", api: "https://vip.test/api", enabled: true, type: "maccms", visibility: "vip" });
  await storage.upsertSource({ id: "adm", name: "Adm", api: "https://adm.test/api", enabled: true, type: "maccms", visibility: "admin" });
}

function roleApp() {
  const storage = new MemoryStorage();
  const app = createApp({
    storage,
    maccms: maccmsStub(),
    emby: embyStub(),
    limiter: bigLimiter(),
    requireAuth: true,
  });
  return { storage, app };
}

async function roleCookies(storage: MemoryStorage, app: ReturnType<typeof createApp>) {
  await seedRoleSources(storage);
  await seedUser(storage, "guest1", "guestpw", "guest");
  await seedUser(storage, "vip1", "vippw", "vip");
  await seedUser(storage, "admin1", "adminpw", "admin");
  const guest = await loginCookie(app, "guest1", "guestpw");
  const vip = await loginCookie(app, "vip1", "vippw");
  const admin = await loginCookie(app, "admin1", "adminpw");
  return { guest, vip, admin };
}

/* ---------- Auth & Roles ---------- */

describe("auth & roles", () => {
  it("one-time invite registration works once, second fails", async () => {
    const storage = new MemoryStorage();
    const app = createApp({ storage, limiter: bigLimiter() });
    await storage.upsertInvite({
      code: "ONCE",
      role: "guest",
      maxUses: 1,
      usedCount: 0,
      disabled: false,
      createdAt: new Date().toISOString(),
    });
    const first = await app.request("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ username: "g1", password: "pw123456", inviteCode: "ONCE" }),
    });
    expect(first.status).toBe(200);
    const second = await app.request("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ username: "g2", password: "pw123456", inviteCode: "ONCE" }),
    });
    expect(second.status).toBe(400);
  });

  it("scrypt login sets HttpOnly SameSite=Lax cookie", async () => {
    const storage = new MemoryStorage();
    const app = createApp({ storage, limiter: bigLimiter() });
    await storage.upsertInvite({
      code: "INV1",
      role: "vip",
      maxUses: 5,
      usedCount: 0,
      disabled: false,
      createdAt: new Date().toISOString(),
    });
    const reg = await app.request("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ username: "v1", password: "secretpw", inviteCode: "INV1" }),
    });
    expect(reg.status).toBe(200);
    const stored = await storage.getUserByUsername("v1");
    expect(stored?.passwordHash.startsWith("scrypt$")).toBe(true);
    const login = await app.request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username: "v1", password: "secretpw" }),
    });
    expect(login.status).toBe(200);
    const setCookie = login.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
  });

  it("brute-force login hits 429", async () => {
    const app = createApp({ storage: new MemoryStorage() });
    let last = 0;
    for (let i = 0; i < 11; i++) {
      const r = await app.request("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username: "nobody", password: "wrong" }),
      });
      last = r.status;
    }
    expect(last).toBe(429);
  });

  it("disabled user login is rejected", async () => {
    const storage = new MemoryStorage();
    const app = createApp({ storage, limiter: bigLimiter() });
    await seedUser(storage, "off1", "offpw", "guest", "sub-off1", true);
    const res = await app.request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username: "off1", password: "offpw" }),
    });
    expect(res.status).toBe(403);
  });
});

/* ---------- Role Isolation ---------- */

describe("role isolation", () => {
  it("guest sees only public sources, vip sees public+vip", async () => {
    const { storage, app } = roleApp();
    const { guest, vip } = await roleCookies(storage, app);
    const gRes = await app.request("/api/sources", { headers: cookieHeader(guest) });
    expect(gRes.status).toBe(200);
    const gIds = (((await gRes.json()) as { sources: { id: string }[] }).sources.map((s) => s.id)).sort();
    expect(gIds).toEqual(["pub"]);
    const vRes = await app.request("/api/sources", { headers: cookieHeader(vip) });
    const vIds = (((await vRes.json()) as { sources: { id: string }[] }).sources.map((s) => s.id)).sort();
    expect(vIds).toEqual(["pub", "vip"]);
  });

  it("guest search excludes vip/admin sources and Emby, vip includes Emby", async () => {
    const { storage, app } = roleApp();
    const { guest, vip } = await roleCookies(storage, app);
    const gRes = await app.request("/api/search?kw=movie", { headers: cookieHeader(guest) });
    expect(gRes.status).toBe(200);
    const gHits = (await gRes.json()) as { results: { source: string }[] };
    const gSources = new Set(gHits.results.map((r) => r.source));
    expect(gSources.has("vip") || gSources.has("adm")).toBe(false);
    const gStream = await app.request("/api/search/stream?kw=movie", { headers: cookieHeader(guest) });
    const gText = await gStream.text();
    expect(gText).not.toContain('"source":"emby"');
    expect(gText).not.toContain('"source":"vip"');
    expect(gText).not.toContain('"source":"adm"');
    const vStream = await app.request("/api/search/stream?kw=movie", { headers: cookieHeader(vip) });
    const vText = await vStream.text();
    expect(vText).toContain('"source":"emby"');
    expect(vText).toContain('"source":"vip"');
    expect(vText).not.toContain('"source":"adm"');
  });

  it("guest detail is forbidden on vip source and Emby, vip can use Emby", async () => {
    const { storage, app } = roleApp();
    const { guest, vip } = await roleCookies(storage, app);
    expect((await app.request("/api/detail?source=vip&id=v1", { headers: cookieHeader(guest) })).status).toBe(403);
    expect((await app.request("/api/detail?source=emby&id=e1", { headers: cookieHeader(guest) })).status).toBe(403);
    const vEmby = await app.request("/api/detail?source=emby&id=e1", { headers: cookieHeader(vip) });
    expect(vEmby.status).toBe(200);
    const vVip = await app.request("/api/detail?source=vip&id=v1", { headers: cookieHeader(vip) });
    expect(vVip.status).toBe(200);
  });
});

/* ---------- Token Isolation ---------- */

describe("token isolation", () => {
  async function tokenApp() {
    const storage = new MemoryStorage();
    const circuit = new CircuitBreaker();
    const app = createApp({ storage, maccms: maccmsStub(), circuit, limiter: bigLimiter(), requireAuth: true });
    await storage.upsertSource({ id: "pub", name: "Pub", api: "https://pub.test/api", enabled: true, type: "maccms", visibility: "public" });
    await storage.upsertSource({ id: "viponly", name: "VipOnly", api: "https://viponly.test/api", enabled: true, type: "maccms", visibility: "vip" });
    await storage.upsertSource({ id: "dead", name: "Dead", api: "https://dead.test/api", enabled: true, type: "maccms", visibility: "public" });
    circuit.onFailure("dead.test");
    circuit.onFailure("dead.test");
    circuit.onFailure("dead.test");
    expect(circuit.state("dead.test")).toBe("OPEN");
    await seedUser(storage, "tokvip", "tokpw", "vip", "sub-vip-1");
    await seedUser(storage, "tokguest", "tokgpw", "guest", "sub-guest-1");
    return { storage, app };
  }

  it("subToken works on tvbox/vod, filtering OPEN-circuit dead sources and by role", async () => {
    const { app } = await tokenApp();
    const tvbox = await app.request("/api/provide/tvbox?token=sub-vip-1");
    expect(tvbox.status).toBe(200);
    const keys = ((await tvbox.json()) as { sites: { key: string }[] }).sites.map((s) => s.key);
    expect(keys).toContain("pub");
    expect(keys).toContain("viponly");
    expect(keys).not.toContain("dead");
    const guestVod = await app.request("/api/provide/vod?token=sub-guest-1");
    expect(guestVod.status).toBe(200);
    const vod = (await guestVod.json()) as { list: { vod_id: string }[] };
    const ids = vod.list.map((v) => v.vod_id);
    expect(ids).toContain("pub");
    expect(ids).not.toContain("viponly");
    expect(ids).not.toContain("dead");
  });

  it("subToken returns 401 on admin dashboard", async () => {
    const { app } = await tokenApp();
    expect((await app.request("/api/admin/dashboard?token=sub-vip-1")).status).toBe(401);
    expect((await app.request("/api/admin/dashboard")).status).toBe(401);
  });
});

/* ---------- SSRF & caps on /api/m3u8 ---------- */

describe("m3u8 SSRF and caps", () => {
  it("blocks private IPs and IPv6 loopback/link-local", async () => {
    const app = createApp({ storage: new MemoryStorage(), fetcher: m3u8Fetch() });
    const blocked = [
      "http://127.0.0.1/x.m3u8",
      "http://10.0.0.1/x.m3u8",
      "http://169.254.169.254/x.m3u8",
      "http://100.64.0.1/x.m3u8",
      "http://100.100.10.20/x.m3u8",
      "http://[::1]/x.m3u8",
      "http://[fe80::1]/x.m3u8",
    ];
    for (const u of blocked) {
      const r = await app.request(`/api/m3u8?url=${encodeURIComponent(u)}`);
      expect(r.status).toBe(403);
    }
  });

  it("blocks 302 redirect to private IP with 403", async () => {
    const fetcher = (async (url: string | URL | Request) => {
      if (String(url).includes("public.test")) {
        return new Response(null, { status: 302, headers: { location: "http://100.64.0.1/secret" } });
      }
      return new Response(M3U8_SRC, { status: 200 });
    }) as typeof fetch;
    const app = createApp({ storage: new MemoryStorage(), fetcher });
    const r = await app.request("/api/m3u8?url=https://public.test/a.m3u8");
    expect(r.status).toBe(403);
  });

  it("rejects >1MB m3u8 with 413", async () => {
    const big = `#EXTM3U\n${"a".repeat(1024 * 1024 + 8)}\n`;
    const fetcher = (async () => new Response(big, { status: 200 })) as typeof fetch;
    const app = createApp({ storage: new MemoryStorage(), fetcher });
    const r = await app.request("/api/m3u8?url=https://cdn.test/big.m3u8");
    expect(r.status).toBe(413);
  });

  it("enforces HMAC exp+sig when signing is required", async () => {
    const secret = "test-secret-123";
    const app = createApp({
      storage: new MemoryStorage(),
      fetcher: m3u8Fetch(),
      requireSignedM3u8: true,
      signingSecret: secret,
      requireAuth: true,
    });
    const url = "https://cdn.test/index.m3u8";
    expect((await app.request(`/api/m3u8?url=${encodeURIComponent(url)}`)).status).toBe(403);
    const { exp, sig } = await signM3u8Url(secret, url);
    const ok = await app.request(`/api/m3u8?url=${encodeURIComponent(url)}&exp=${exp}&sig=${sig}`);
    expect(ok.status).toBe(200);
    const expired = await signM3u8Url(secret, url, -10);
    const bad = await app.request(
      `/api/m3u8?url=${encodeURIComponent(url)}&exp=${expired.exp}&sig=${expired.sig}`,
    );
    expect(bad.status).toBe(403);
  });

  it("authenticated session bypasses m3u8 signature requirement", async () => {
    const storage = new MemoryStorage();
    const app = createApp({
      storage,
      fetcher: m3u8Fetch(),
      requireSignedM3u8: true,
      signingSecret: "session-bypass-secret",
      limiter: bigLimiter(),
      requireAuth: true,
    });
    await seedUser(storage, "sess1", "sesspw", "guest");
    const cookie = await loginCookie(app, "sess1", "sesspw");
    const url = `/api/m3u8?url=${encodeURIComponent("https://cdn.test/index.m3u8")}`;
    const authed = await app.request(url, { headers: cookieHeader(cookie) });
    expect(authed.status).toBe(200);
    expect(await authed.text()).toContain("#EXTM3U");
    expect((await app.request(url)).status).toBe(403);
  });

  it("returns 429 on m3u8 rate limit", async () => {
    const app = createApp({
      storage: new MemoryStorage(),
      fetcher: m3u8Fetch(),
      limiter: new TokenBucketLimiter(100, 1, 0),
    });
    const url = `/api/m3u8?url=${encodeURIComponent("https://cdn.test/index.m3u8")}`;
    expect((await app.request(url)).status).toBe(200);
    expect((await app.request(url)).status).toBe(429);
  });
});

/* ---------- /api/sources/sync 3 formats + custom_http ---------- */

describe("sources sync formats", () => {
  function syncApp() {
    const storage = new MemoryStorage();
    const app = createApp({ storage, authPassword: "pw" });
    return { storage, app };
  }
  const H = { "X-FlashTV-Password": "pw" };

  it("imports MoonTV api_site", async () => {
    const { app, storage } = syncApp();
    const res = await app.request("/api/sources/sync", {
      method: "POST",
      headers: H,
      body: JSON.stringify({ api_site: [{ name: "Luna", api: "https://luna.test/api" }] }),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { added: number }).added).toBe(1);
    expect((await storage.listSources()).map((s) => s.name)).toContain("Luna");
  });

  it("imports TVBox sites type 0/1 and ignores type 3", async () => {
    const { app, storage } = syncApp();
    const res = await app.request("/api/sources/sync", {
      method: "POST",
      headers: H,
      body: JSON.stringify({
        sites: [
          { key: "t0", name: "T0", api: "https://t0.test/api", type: 0 },
          { key: "t1", name: "T1", api: "https://t1.test/api", type: 1 },
          { key: "t3", name: "T3", api: "https://t3.test/api", type: 3 },
        ],
      }),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { added: number }).added).toBe(2);
    const names = (await storage.listSources()).map((s) => s.name);
    expect(names).toContain("T0");
    expect(names).toContain("T1");
    expect(names).not.toContain("T3");
  });

  it("imports LibreTV sources[]", async () => {
    const { app, storage } = syncApp();
    const res = await app.request("/api/sources/sync", {
      method: "POST",
      headers: H,
      body: JSON.stringify({ sources: [{ name: "Libre", url: "https://libre.test/api" }] }),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { added: number }).added).toBe(1);
    expect((await storage.listSources()).map((s) => s.name)).toContain("Libre");
  });

  it("custom_http source supports search and detail", async () => {
    const storage = new MemoryStorage();
    const customFetch = (async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("kw=")) {
        return new Response(JSON.stringify({ list: [{ id: "c1", title: "Custom Vid" }] }), { status: 200 });
      }
      if (u.includes("id=")) {
        return new Response(
          JSON.stringify({
            list: [{ id: "c1", title: "Custom Vid", episodes: [{ name: "E1", url: "https://cdn.test/e1.m3u8" }] }],
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;
    const app = createApp({ storage, maccms: new MaccmsClient({ fetcher: customFetch }) });
    await storage.upsertSource({
      id: "ch",
      name: "CH",
      api: "https://ch.test/api",
      enabled: true,
      type: "custom_http",
      visibility: "public",
    });
    const sRes = await app.request("/api/search?kw=vid");
    expect(sRes.status).toBe(200);
    const hits = (await sRes.json()) as { results: { source: string; items: { title: string }[] }[] };
    const ch = hits.results.find((r) => r.source === "ch");
    expect(ch?.items.map((i) => i.title)).toContain("Custom Vid");
    const dRes = await app.request("/api/detail?source=ch&id=c1");
    expect(dRes.status).toBe(200);
    expect(((await dRes.json()) as { episodes: { name: string }[] }).episodes.map((e) => e.name)).toEqual(["E1"]);
  });
});

/* ---------- Site config / backup / dashboard / headers ---------- */

describe("site config, backup, dashboard, headers", () => {
  async function siteApp() {
    const storage = new MemoryStorage();
    const cache = new LruTtlCache<string>(50, 60_000);
    const metrics = new MetricsTracker();
    const app = createApp({ storage, maccms: maccmsStub(), cache, metrics, limiter: bigLimiter(), requireAuth: true });
    await storage.upsertSource({ id: "pub", name: "Pub", api: "https://pub.test/api", enabled: true, type: "maccms", visibility: "public" });
    await seedUser(storage, "siteadmin", "sitepw", "admin");
    await seedUser(storage, "siteguest", "sitegpw", "guest");
    const admin = await loginCookie(app, "siteadmin", "sitepw");
    const guest = await loginCookie(app, "siteguest", "sitegpw");
    return { storage, cache, app, admin, guest };
  }

  it("stores announcement and m3u8AdRules without exposing Emby credentials", async () => {
    const { app, admin, guest } = await siteApp();
    const put = await app.request("/api/site/config", {
      method: "PUT",
      headers: cookieHeader(admin),
      body: JSON.stringify({ siteName: "T", announcement: "hello-world", m3u8AdRules: ["ads\\.test"] }),
    });
    expect(put.status).toBe(200);
    const gRes = await app.request("/api/site/config", { headers: cookieHeader(guest) });
    expect(gRes.status).toBe(200);
    const gBody = (await gRes.json()) as Record<string, unknown>;
    expect(gBody["announcement"]).toBe("hello-world");
    const flat = JSON.stringify(gBody).toLowerCase();
    expect(flat).not.toContain("apikey");
    expect(flat).not.toContain("api_key");
    expect(flat).not.toContain("emby");
    const aBody = (await (await app.request("/api/site/config", { headers: cookieHeader(admin) })).json()) as Record<
      string,
      unknown
    >;
    expect(aBody["m3u8AdRules"]).toEqual(["ads\\.test"]);
  });

  it("backup export/import round-trips", async () => {
    const { app, admin } = await siteApp();
    await app.request("/api/favorites", {
      method: "POST",
      headers: cookieHeader(admin),
      body: JSON.stringify({ id: "f1", source: "pub", videoId: "v1", title: "T" }),
    });
    const exp = await app.request("/api/admin/backup", { headers: cookieHeader(admin) });
    expect(exp.status).toBe(200);
    const payload = await exp.json();
    const imp = await app.request("/api/admin/backup", {
      method: "POST",
      headers: cookieHeader(admin),
      body: JSON.stringify(payload),
    });
    expect(imp.status).toBe(200);
    expect(((await imp.json()) as { sources: number }).sources).toBeGreaterThanOrEqual(1);
  });

  it("dashboard returns online rate, cache stats, and hot searches", async () => {
    const { storage, cache, app, admin } = await siteApp();
    await storage.setHealth({ sourceId: "pub", status: "ok", latencyMs: 50, consecutiveFails: 0, lastChecked: "" });
    cache.set("k", "v");
    cache.get("k");
    await app.request("/api/search?kw=movie", { headers: cookieHeader(admin) });
    const res = await app.request("/api/admin/dashboard", { headers: cookieHeader(admin) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      onlineRate: number;
      cache: { hits: number; misses: number };
      searchCount: number;
      topSearches: { query: string; count: number }[];
    };
    expect(body.onlineRate).toBeGreaterThan(0);
    expect(body.cache.hits).toBeGreaterThanOrEqual(1);
    expect(body.searchCount).toBeGreaterThanOrEqual(1);
    expect(body.topSearches.map((t) => t.query)).toContain("movie");
  });

  it("security headers are present", async () => {
    const { app } = await siteApp();
    const res = await app.request("/api/health");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res.headers.get("Content-Security-Policy") ?? "").toContain("default-src");
  });
});

/* ---------- Admin env-password login + /api/discover ---------- */

describe("admin env-password login and discover wall", () => {
  const DISCOVER_BODY = {
    list: [
      { vod_id: "d1", vod_name: "Discover One", vod_pic: "https://img.test/d1.jpg", vod_year: "2024", vod_remarks: "HD" },
      { vod_id: "d2", vod_name: "Discover Two", vod_pic: "", vod_year: "2023", vod_remarks: "SD" },
      { vod_id: "", vod_name: "Broken Item" },
      { vod_id: "d3", vod_name: "Discover Three", vod_pic: "https://img.test/d3.jpg", vod_year: "2025", vod_remarks: "4K" },
    ],
  };

  function discoverApp() {
    const storage = new MemoryStorage();
    let fetchCount = 0;
    const fetcher = (async () => {
      fetchCount += 1;
      return new Response(JSON.stringify(DISCOVER_BODY), { status: 200 });
    }) as typeof fetch;
    const app = createApp({ storage, authPassword: "env-secret", fetcher, limiter: bigLimiter(), requireAuth: true });
    return { storage, app, calls: () => fetchCount };
  }

  async function adminCookie(app: ReturnType<typeof createApp>, username: string): Promise<string> {
    const res = await app.request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password: "env-secret" }),
    });
    expect(res.status).toBe(200);
    const raw = res.headers.get("set-cookie") ?? "";
    expect(raw).toContain("HttpOnly");
    expect(raw).toContain("SameSite=Lax");
    return (raw.split(";")[0] ?? "").trim();
  }

  it("admin + authPassword login issues a session cookie that unlocks /api/auth/me and /api/discover", async () => {
    const { storage, app } = discoverApp();
    await storage.upsertSource({ id: "pub", name: "Pub", api: "https://pub.test/api", enabled: true, type: "maccms", visibility: "public" });
    for (const username of ["admin", ""]) {
      const cookie = await adminCookie(app, username);
      const me = await app.request("/api/auth/me", { headers: cookieHeader(cookie) });
      expect(me.status).toBe(200);
      expect(await me.json()).toMatchObject({ uid: "admin", role: "admin" });
      const disc = await app.request("/api/discover", { headers: cookieHeader(cookie) });
      expect(disc.status).toBe(200);
      const body = (await disc.json()) as { source: string; items: { title: string }[] };
      expect(body.source).toBe("pub");
      expect(body.items.length).toBeGreaterThan(0);
    }
    const wrong = await app.request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username: "admin", password: "nope" }),
    });
    expect(wrong.status).toBe(401);
  });

  it("unauthenticated /api/discover returns 401", async () => {
    const { app } = discoverApp();
    expect((await app.request("/api/discover")).status).toBe(401);
  });

  it("discover caches trending items and enforces role visibility", async () => {
    const { storage, app, calls } = discoverApp();
    await storage.upsertSource({ id: "pub", name: "Pub", api: "https://pub.test/api", enabled: true, type: "maccms", visibility: "public" });
    await storage.upsertSource({ id: "viponly", name: "VipOnly", api: "https://viponly.test/api", enabled: true, type: "maccms", visibility: "vip" });
    await seedUser(storage, "g1", "gpw", "guest");
    const admin = await adminCookie(app, "admin");
    const guestLogin = await app.request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username: "g1", password: "gpw" }),
    });
    expect(guestLogin.status).toBe(200);
    const guest = ((guestLogin.headers.get("set-cookie") ?? "").split(";")[0] ?? "").trim();

    const first = await app.request("/api/discover", { headers: cookieHeader(admin) });
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as { source: string; items: { source: string; title: string; cover: string }[] };
    expect(firstBody.items.length).toBeGreaterThan(0);
    // cover-first ordering: every coverless item comes after every item with a cover
    const firstCoverless = firstBody.items.findIndex((i) => !i.cover);
    expect(firstCoverless).toBeGreaterThan(0);
    expect(firstBody.items.slice(0, firstCoverless).every((i) => !!i.cover)).toBe(true);
    expect(firstBody.items.slice(firstCoverless).every((i) => !i.cover)).toBe(true);
    // admin sees both sources
    expect(new Set(firstBody.items.map((i) => i.source))).toEqual(new Set(["pub", "viponly"]));
    const afterFirst = calls();
    expect(afterFirst).toBeGreaterThan(0);

    // second call is served from cache: no additional upstream fetches
    const second = await app.request("/api/discover", { headers: cookieHeader(admin) });
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual(firstBody);
    expect(calls()).toBe(afterFirst);

    // guest sees only the public source
    const gRes = await app.request("/api/discover", { headers: cookieHeader(guest) });
    expect(gRes.status).toBe(200);
    const gBody = (await gRes.json()) as { source: string; items: { source: string }[] };
    expect(gBody.items.length).toBeGreaterThan(0);
    expect(new Set(gBody.items.map((i) => i.source))).toEqual(new Set(["pub"]));
  });

  it("discover falls back to empty when no sources exist", async () => {
    const { app } = discoverApp();
    const admin = await adminCookie(app, "admin");
    const res = await app.request("/api/discover", { headers: cookieHeader(admin) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ source: "", items: [] });
  });
});

/* ---------- /api/img poster proxy ---------- */

describe("img proxy", () => {
  const PNG: Uint8Array<ArrayBuffer> = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const JPEG: Uint8Array<ArrayBuffer> = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

  function imgApp(body: Uint8Array<ArrayBuffer>, contentType: string) {
    const fetcher = (async () =>
      new Response(new Blob([body], { type: contentType }), {
        status: 200,
        headers: { "content-type": contentType },
      })) as typeof fetch;
    return createApp({ storage: new MemoryStorage(), fetcher });
  }

  it("proxies valid PNG/JPEG bytes with immutable cache-control", async () => {
    const png = await imgApp(PNG, "image/png").request(
      `/api/img?url=${encodeURIComponent("https://cdn.test/a.png")}`,
    );
    expect(png.status).toBe(200);
    expect(png.headers.get("content-type")).toBe("image/png");
    expect(png.headers.get("cache-control")).toBe("public, max-age=86400, immutable");
    expect(new Uint8Array(await png.arrayBuffer())).toEqual(PNG);

    const jpg = await imgApp(JPEG, "image/jpeg").request(
      `/api/img?url=${encodeURIComponent("https://cdn.test/b.jpg")}`,
    );
    expect(jpg.status).toBe(200);
    expect(jpg.headers.get("content-type")).toBe("image/jpeg");
    expect(jpg.headers.get("cache-control")).toBe("public, max-age=86400, immutable");
    expect(new Uint8Array(await jpg.arrayBuffer())).toEqual(JPEG);
  });

  it("rejects SSRF targets with 403", async () => {
    const app = createApp({ storage: new MemoryStorage(), fetcher: m3u8Fetch() });
    for (const u of ["http://127.0.0.1/x.png", "http://100.64.0.1/x.png"]) {
      const r = await app.request(`/api/img?url=${encodeURIComponent(u)}`);
      expect(r.status).toBe(403);
    }
  });

  it("rejects non-image HTML payload with 415", async () => {
    const html = new TextEncoder().encode("<html><body><script>alert(1)</script></body></html>");
    const r = await imgApp(html, "text/html").request(
      `/api/img?url=${encodeURIComponent("https://cdn.test/evil")}`,
    );
    expect(r.status).toBe(415);
  });
});
