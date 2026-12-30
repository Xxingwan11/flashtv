import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createApp } from "./app.js";
import { EmbyClient } from "./engine/emby.js";
import { hashPassword } from "./engine/security.js";
import { SqliteStorage } from "./storage/sqlite.js";

const port = Number(process.env["PORT"] ?? 8080);
const storage = new SqliteStorage(process.env["SQLITE_PATH"] ?? "./data.db");

const embyUrl = process.env["EMBY_URL"] ?? "";
const embyKey = process.env["EMBY_API_KEY"] ?? "";
const emby = embyUrl && embyKey
  ? new EmbyClient({ url: embyUrl, apiKey: embyKey, userId: process.env["EMBY_USER_ID"] ?? "" })
  : null;

const authPassword = process.env["PASSWORD"] || undefined;
if (authPassword && !(await storage.getUserByUsername("admin"))) {
  await storage.upsertUser({
    id: "admin",
    username: "admin",
    role: "admin",
    passwordHash: await hashPassword(authPassword),
    subToken: randomBytes(16).toString("hex"),
    disabled: false,
    createdAt: new Date().toISOString(),
  });
}

const app = createApp({
  storage,
  emby,
  authPassword,
  sessionSecret: process.env["SESSION_SECRET"] || undefined,
  signingSecret: process.env["SIGNING_SECRET"] || undefined,
});

// Serve the Vite SPA build when present; skip silently in dev/test checkouts.
const webRoot = resolve(process.cwd(), "dist/web");
const webIndex = join(webRoot, "index.html");
if (existsSync(webIndex)) {
  app.use("*", async (c, next) => {
    if (c.req.path.startsWith("/api/")) return next();
    return serveStatic({ root: "./dist/web" })(c, next);
  });
  app.get("*", (c) => {
    if (c.req.path.startsWith("/api/")) return c.json({ error: "not found" }, 404);
    try {
      const html = readFileSync(webIndex, "utf8");
      return c.html(html);
    } catch {
      return c.notFound();
    }
  });
}

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`FlashTV listening on http://localhost:${info.port}`);
});
