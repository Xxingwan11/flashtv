import { createApp } from "./app.js";
import { EmbyClient } from "./engine/emby.js";
import { D1Storage, type D1DatabaseLike } from "./storage/d1.js";

export interface Env {
  DB: D1DatabaseLike;
  PASSWORD?: string;
  EMBY_URL?: string;
  EMBY_API_KEY?: string;
  EMBY_USER_ID?: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const storage = new D1Storage(env.DB);
    await storage.init().catch(() => undefined);
    const emby = env.EMBY_URL && env.EMBY_API_KEY
      ? new EmbyClient({ url: env.EMBY_URL, apiKey: env.EMBY_API_KEY, userId: env.EMBY_USER_ID ?? "" })
      : null;
    const app = createApp({ storage, emby, authPassword: env.PASSWORD || undefined });
    return app.fetch(request);
  },
};
