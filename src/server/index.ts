import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { EmbyClient } from "./engine/emby.js";
import { SqliteStorage } from "./storage/sqlite.js";

const port = Number(process.env["PORT"] ?? 8080);
const storage = new SqliteStorage(process.env["SQLITE_PATH"] ?? "./data.db");

const embyUrl = process.env["EMBY_URL"] ?? "";
const embyKey = process.env["EMBY_API_KEY"] ?? "";
const emby = embyUrl && embyKey
  ? new EmbyClient({ url: embyUrl, apiKey: embyKey, userId: process.env["EMBY_USER_ID"] ?? "" })
  : null;

const app = createApp({ storage, emby, authPassword: process.env["PASSWORD"] || undefined });

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`FlashTV listening on http://localhost:${info.port}`);
});
