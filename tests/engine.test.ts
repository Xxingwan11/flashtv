import { describe, expect, it, vi } from "vitest";
import { LruTtlCache } from "../src/server/engine/cache.js";
import { CircuitBreaker } from "../src/server/engine/circuit.js";
import { EmbyClient } from "../src/server/engine/emby.js";
import { filterM3u8 } from "../src/server/engine/m3u8.js";
import { parsePlayUrl } from "../src/server/engine/maccms.js";

describe("LruTtlCache", () => {
  it("hits cached values and tracks stats", () => {
    const c = new LruTtlCache<string>(10, 60_000);
    c.set("a", "va", 0);
    expect(c.get("a", 1000)).toBe("va");
    expect(c.get("missing", 1000)).toBeUndefined();
    expect(c.stats()).toMatchObject({ hits: 1, misses: 1, size: 1 });
  });

  it("expires entries after ttl", () => {
    const c = new LruTtlCache<string>(10, 1000);
    c.set("a", "va", 0);
    expect(c.get("a", 1001)).toBeUndefined();
    expect(c.stats().size).toBe(0);
  });

  it("evicts oldest-inserted beyond capacity", () => {
    const c = new LruTtlCache<string>(2, 60_000);
    c.set("a", "va", 0);
    c.set("b", "vb", 0);
    c.set("c", "vc", 0);
    expect(c.get("a", 1)).toBeUndefined();
    expect(c.get("b", 1)).toBe("vb");
    expect(c.get("c", 1)).toBe("vc");
  });
});

describe("CircuitBreaker", () => {
  it("opens after threshold and half-opens after backoff", () => {
    const cb = new CircuitBreaker(3, [1000, 2000, 3000]);
    const d = "example.com";
    expect(cb.canRequest(d, 0)).toBe(true);
    cb.onFailure(d, 0);
    cb.onFailure(d, 0);
    expect(cb.state(d, 0)).toBe("CLOSED");
    cb.onFailure(d, 0);
    expect(cb.state(d, 0)).toBe("OPEN");
    expect(cb.canRequest(d, 500)).toBe(false);
    expect(cb.canRequest(d, 3000)).toBe(true);
    expect(cb.state(d, 3000)).toBe("HALF_OPEN");
  });

  it("resets to closed on success", () => {
    const cb = new CircuitBreaker(2, [1000]);
    cb.onFailure("h.test", 0);
    cb.onFailure("h.test", 0);
    expect(cb.state("h.test", 0)).toBe("OPEN");
    cb.onSuccess("h.test", 50);
    expect(cb.state("h.test", 0)).toBe("CLOSED");
    expect(cb.canRequest("h.test", 0)).toBe(true);
  });
});

describe("filterM3u8", () => {
  it("resolves relative segment urls", () => {
    const src = "#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:8.0,\nseg1.ts\n#EXT-X-ENDLIST";
    const out = filterM3u8(src, "https://cdn.test/hls/index.m3u8");
    expect(out).toContain("https://cdn.test/hls/seg1.ts");
  });

  it("drops ad-host segments", () => {
    const src = [
      "#EXTM3U",
      "#EXTINF:8.0,",
      "https://cdn.test/a.ts",
      "#EXTINF:8.0,",
      "https://ads.test/b.ts",
      "#EXT-X-ENDLIST",
    ].join("\n");
    const out = filterM3u8(src, "https://cdn.test/index.m3u8", { adHosts: ["ads.test"] });
    expect(out).toContain("https://cdn.test/a.ts");
    expect(out).not.toContain("ads.test");
  });

  it("passes master playlists through untouched", () => {
    const src = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\nlow.m3u8";
    expect(filterM3u8(src, "https://cdn.test/master.m3u8")).toBe(src);
  });
});

describe("parsePlayUrl", () => {
  it("returns ONLY .m3u8 episodes when mixed with an HTML player group", () => {
    const htmlGroup = "第1集$https://play.site/share/abc123#第2集$https://play.site/share/def456";
    const m3u8Group = "第1集$https://cdn.test/a.m3u8#第2集$https://cdn.test/b.m3u8";
    const out = parsePlayUrl(`${htmlGroup}$$$${m3u8Group}`);
    expect(out.map((e) => e.url)).toEqual(["https://cdn.test/a.m3u8", "https://cdn.test/b.m3u8"]);
    expect(out.every((e) => /\.m3u8(\?|$)/i.test(e.url))).toBe(true);
  });

  it("dedupes episode URLs within the selected group", () => {
    const out = parsePlayUrl("第1集$https://cdn.test/a.m3u8#第1集重播$https://cdn.test/a.m3u8");
    expect(out.map((e) => e.url)).toEqual(["https://cdn.test/a.m3u8"]);
  });

  it("filters stray HTML URLs inside an .m3u8 group and picks the largest .m3u8 group", () => {
    const small = "第1集$https://cdn.test/a.m3u8";
    const big = "第1集$https://cdn.test/a.m3u8#第2集$https://cdn.test/b.m3u8#广告$https://play.site/share/xyz";
    const out = parsePlayUrl(`${small}$$$${big}`);
    expect(out.map((e) => e.url)).toEqual(["https://cdn.test/a.m3u8", "https://cdn.test/b.m3u8"]);
  });

  it("falls back to the largest .mp4 group when no .m3u8 exists", () => {
    const htmlGroup = "第1集$https://play.site/share/abc123";
    const mp4Group = "第1集$https://cdn.test/a.mp4#第2集$https://cdn.test/b.mp4";
    const out = parsePlayUrl(`${htmlGroup}$$$${mp4Group}`);
    expect(out.map((e) => e.url)).toEqual(["https://cdn.test/a.mp4", "https://cdn.test/b.mp4"]);
  });

  it("returns [] when only HTML player links exist", () => {
    expect(parsePlayUrl("第1集$https://play.site/share/abc123#第2集$https://play.site/share/def456")).toEqual([]);
    expect(parsePlayUrl("")).toEqual([]);
  });
});

describe("EmbyClient", () => {
  const cfg = { url: "https://emby.test", apiKey: "k123", userId: "u1" };

  it("searches on demand with auth header", async () => {
    const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toContain("/Items?SearchTerm=");
      expect((init?.headers as Record<string, string>)["X-Emby-Authorization"]).toContain('Token="k123"');
      return new Response(JSON.stringify({ Items: [{ Id: "1", Name: "Movie", Overview: "d" }] }), { status: 200 });
    });
    const client = new EmbyClient(cfg, "emby", fetcher as typeof fetch);
    const items = await client.search("movie");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ source: "emby", id: "1", title: "Movie" });
  });

  it("returns [] on http error or fetch throw", async () => {
    const bad = new EmbyClient(cfg, "emby", (async () => new Response("x", { status: 500 })) as typeof fetch);
    expect(await bad.search("q")).toEqual([]);
    const throwing = new EmbyClient(cfg, "emby", (async () => { throw new Error("down"); }) as typeof fetch);
    expect(await throwing.search("q")).toEqual([]);
    expect(await throwing.detail("1")).toBeNull();
  });

  it("detail returns play url", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ Id: "9", Name: "Ep1" }), { status: 200 }));
    const client = new EmbyClient(cfg, "emby", fetcher as typeof fetch);
    const d = await client.detail("9");
    expect(d?.playUrl).toContain("/Videos/9/stream");
    expect(d?.episodes).toHaveLength(1);
  });
});
