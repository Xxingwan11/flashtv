import { describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.js";
import { LruTtlCache } from "../src/server/engine/cache.js";
import { MaccmsClient } from "../src/server/engine/maccms.js";
import { MemoryStorage } from "../src/server/storage/memory.js";

const MACCMS_LIST = {
  list: [{ vod_id: "v1", vod_name: "Test Movie", vod_pic: "https://img.test/c.jpg", vod_year: "2024", vod_remarks: "HD" }],
};
const MACCMS_DETAIL = {
  list: [{ vod_id: "v1", vod_name: "Test Movie", vod_play_url: "ep1$https://cdn.test/e1.m3u8#ep2$https://cdn.test/e2.m3u8" }],
};

function stubMaccms() {
  return new MaccmsClient({
    fetcher: (async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("ids=")) return new Response(JSON.stringify(MACCMS_DETAIL), { status: 200 });
      return new Response(JSON.stringify(MACCMS_LIST), { status: 200 });
    }) as typeof fetch,
  });
}

const M3U8_SRC = "#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:8.0,\nseg1.ts\n#EXT-X-ENDLIST";

function testApp() {
  const storage = new MemoryStorage();
  const app = createApp({
    storage,
    maccms: stubMaccms(),
    cache: new LruTtlCache<string>(50, 60_000),
    fetcher: (async () => new Response(M3U8_SRC, { status: 200 })) as typeof fetch,
  });
  return { storage, app };
}

describe("app", () => {
  it("health is public even with password set", async () => {
    const app = createApp({ storage: new MemoryStorage(), authPassword: "secret" });
    const res = await app.request("/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("auth guard blocks unauthenticated api calls", async () => {
    const app = createApp({ storage: new MemoryStorage(), authPassword: "secret", maccms: stubMaccms() });
    expect((await app.request("/api/search?kw=q")).status).toBe(401);
    const ok1 = await app.request("/api/search?kw=q", { headers: { "X-FlashTV-Password": "secret" } });
    expect(ok1.status).toBe(200);
    const ok2 = await app.request("/api/search?kw=q", { headers: { Authorization: "Bearer secret" } });
    expect(ok2.status).toBe(200);
  });

  it("search requires kw and returns hits", async () => {
    const { storage, app } = testApp();
    await storage.upsertSource({ id: "s1", name: "S1", api: "https://s1.test/api", enabled: true, type: "maccms", visibility: "public" });
    expect((await app.request("/api/search")).status).toBe(400);
    const res = await app.request("/api/search?kw=movie");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { results: { source: string; items: { title: string }[] }[] };
    expect(body.results[0]?.items[0]?.title).toBe("Test Movie");
  });

  it("search stream emits SSE ending with done", async () => {
    const { storage, app } = testApp();
    await storage.upsertSource({ id: "s1", name: "S1", api: "https://s1.test/api", enabled: true, type: "maccms", visibility: "public" });
    const res = await app.request("/api/search/stream?kw=movie");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/event-stream");
    const text = await res.text();
    expect(text).toContain('"type":"result"');
    expect(text).toContain('"type":"done"');
  });

  it("detail validates params and resolves episodes", async () => {
    const { storage, app } = testApp();
    await storage.upsertSource({ id: "s1", name: "S1", api: "https://s1.test/api", enabled: true, type: "maccms", visibility: "public" });
    expect((await app.request("/api/detail")).status).toBe(400);
    expect((await app.request("/api/detail?source=nope&id=v1")).status).toBe(404);
    const res = await app.request("/api/detail?source=s1&id=v1");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { episodes: { name: string }[] };
    expect(body.episodes.map((e) => e.name)).toEqual(["ep1", "ep2"]);
  });

  it("m3u8 blocks SSRF and filters playlist", async () => {
    const { app } = testApp();
    expect((await app.request("/api/m3u8")).status).toBe(400);
    expect((await app.request("/api/m3u8?url=http://127.0.0.1/x.m3u8")).status).toBe(403);
    const res = await app.request("/api/m3u8?url=https://cdn.test/index.m3u8");
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("https://cdn.test/seg1.ts");
  });

  it("detail returns signed proxyUrl that streams #EXTM3U from /api/m3u8", async () => {
    const secret = "detail-proxy-test-secret";
    const m3u8Fetch = (async () => new Response(M3U8_SRC, { status: 200 })) as typeof fetch;
    const storage = new MemoryStorage();
    await storage.upsertSource({ id: "s1", name: "S1", api: "https://s1.test/api", enabled: true, type: "maccms", visibility: "public" });
    const app = createApp({
      storage,
      maccms: stubMaccms(),
      cache: new LruTtlCache<string>(50, 60_000),
      fetcher: m3u8Fetch,
      requireSignedM3u8: true,
      signingSecret: secret,
    });
    const res = await app.request("/api/detail?source=s1&id=v1");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { episodes: { name: string; url: string; proxyUrl?: string }[] };
    expect(body.episodes.length).toBeGreaterThan(0);
    for (const ep of body.episodes) {
      expect(ep.proxyUrl).toMatch(/^\/api\/m3u8\?url=.*&exp=\d+&sig=[0-9a-f]+$/);
    }
    const first = body.episodes[0]!;
    // HMAC path: locked-down app with requireAuth has no session role, so only a valid sig passes.
    const lockedStorage = new MemoryStorage();
    const locked = createApp({
      storage: lockedStorage,
      maccms: stubMaccms(),
      fetcher: m3u8Fetch,
      requireSignedM3u8: true,
      signingSecret: secret,
      requireAuth: true,
    });
    const proxied = await locked.request(first.proxyUrl!);
    expect(proxied.status).toBe(200);
    expect(await proxied.text()).toContain("#EXTM3U");
    const tampered = await locked.request("/api/m3u8?url=https://cdn.test/e1.m3u8&exp=9999999999&sig=deadbeef");
    expect(tampered.status).toBe(403);
  });

  it("favorites round-trip with validation", async () => {
    const { app } = testApp();
    expect((await app.request("/api/favorites", { method: "POST", body: "{}" })).status).toBe(400);
    const fav = { id: "f1", source: "s1", videoId: "v1", title: "T" };
    expect((await app.request("/api/favorites", { method: "POST", body: JSON.stringify(fav) })).status).toBe(200);
    const list = (await (await app.request("/api/favorites")).json()) as { favorites: { id: string }[] };
    expect(list.favorites.map((f) => f.id)).toEqual(["f1"]);
    expect((await app.request("/api/favorites?id=f1", { method: "DELETE" })).status).toBe(200);
  });

  it("progress round-trip", async () => {
    const { app } = testApp();
    const p = { key: "k1", source: "s1", videoId: "v1", episodeIndex: 1, position: 42, duration: 100 };
    expect((await app.request("/api/progress", { method: "PUT", body: JSON.stringify(p) })).status).toBe(200);
    const one = (await (await app.request("/api/progress?key=k1")).json()) as { progress: { position: number } };
    expect(one.progress.position).toBe(42);
  });

  it("sources sync imports api_site style body", async () => {
    const { app } = testApp();
    const bad = await app.request("/api/sources/sync", { method: "POST", body: JSON.stringify({}) });
    expect(bad.status).toBe(400);
    const res = await app.request("/api/sources/sync", {
      method: "POST",
      body: JSON.stringify({ api_site: [{ name: "Luna", api: "https://luna.test/api" }] }),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { added: number }).added).toBe(1);
    const all = (await (await app.request("/api/sources")).json()) as { sources: { name: string }[] };
    expect(all.sources.map((s) => s.name)).toContain("Luna");
  });
});
