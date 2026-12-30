import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SqliteStorage } from "../src/server/storage/sqlite.js";

describe("SqliteStorage", () => {
  it("CRUDs sources in :memory:", async () => {
    const s = new SqliteStorage(":memory:");
    expect(await s.listSources()).toEqual([]);
    await s.upsertSource({ id: "a", name: "A", api: "https://a.test/api", enabled: true, type: "maccms", visibility: "public" });
    await s.upsertSource({ id: "a", name: "A2", api: "https://a.test/api", enabled: true, type: "maccms", visibility: "public" });
    expect(await s.listSources()).toHaveLength(1);
    await s.deleteSource("a");
    expect(await s.listSources()).toEqual([]);
    s.close();
  });

  it("CRUDs health, favorites, progress", async () => {
    const s = new SqliteStorage(":memory:");
    await s.setHealth({ sourceId: "a", status: "ok", latencyMs: 12, consecutiveFails: 0, lastChecked: "t" });
    expect((await s.getHealth("a"))?.status).toBe("ok");
    expect(await s.listHealth()).toHaveLength(1);
    expect(await s.getHealth("missing")).toBeNull();

    await s.addFavorite({ id: "f1", source: "a", videoId: "v1", title: "T", cover: "", addedAt: "t" });
    expect(await s.listFavorites()).toHaveLength(1);
    await s.removeFavorite("f1");
    expect(await s.listFavorites()).toEqual([]);

    await s.setProgress({ key: "k1", source: "a", videoId: "v1", episodeIndex: 2, position: 30, duration: 100, updatedAt: "t" });
    expect((await s.getProgress("k1"))?.position).toBe(30);
    expect(await s.listProgress()).toHaveLength(1);
    s.close();
  });

  it("persists across reopen on a temp file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "flashtv-"));
    const path = join(dir, "data.db");
    const s1 = new SqliteStorage(path);
    await s1.upsertSource({ id: "p", name: "P", api: "https://p.test/api", enabled: true, type: "maccms", visibility: "public" });
    await s1.addFavorite({ id: "f9", source: "p", videoId: "v9", title: "Persist", cover: "", addedAt: "t" });
    s1.close();

    const s2 = new SqliteStorage(path);
    expect((await s2.listSources()).map((x) => x.id)).toEqual(["p"]);
    expect((await s2.listFavorites()).map((x) => x.id)).toEqual(["f9"]);
    s2.close();
  });
});
