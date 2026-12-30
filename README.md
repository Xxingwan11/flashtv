# FlashTV

Ultra-lightweight self-hosted video aggregator. Hono + TypeScript + SQLite/D1 core (~45MB RAM), no Next.js, no Redis.

超轻量自托管视频聚合器：Hono + TypeScript + SQLite/D1 核心，无 Next.js、无 Redis。

## 1-Minute Quickstart / 一分钟上手

**Docker 1-liner:**

```bash
docker run -d --name flashtv -p 8090:8090 -v flashtv-data:/app/data -e PASSWORD=secret ghcr.io/<owner>/flashtv:latest
# open http://localhost:8090/api/health
```

**Compose (full stack with danmu + OpenList):**

```bash
PASSWORD=secret docker compose --profile full up -d --build
```

This starts `flashtv` (limited to 256m RAM / 1.0 CPU, with healthcheck) plus the `full`-profile extras:

- `danmu-api` (`ghcr.io/huangxd-/danmu_api:latest`) on `:8081` — point the frontend player at it.
- `openlist` (`openlistteam/openlist:latest`) on `:5244` — mount as a source or add its API via `POST /api/sources`.

**Cloudflare Workers + D1 (1-click deploy):**

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/<owner>/flashtv)

```bash
wrangler d1 create flashtv   # put the id into wrangler.toml
wrangler d1 migrations apply flashtv --file migrations/0001_init.sql
wrangler deploy
```

Tables auto-init on boot too; the migration file is the source of truth (`migrations_dir = "migrations"`).
Static SPA assets in `./dist/public` are served via `[assets]` with SPA fallback.

Env: `PORT` (default `8090`) `SQLITE_PATH` (default `/app/data/flashtv.db` in Docker, `./data.db` locally) `PASSWORD` (optional UI guard) `EMBY_URL` `EMBY_API_KEY` `EMBY_USER_ID`.

Local dev:

```bash
pnpm install
pnpm dev            # PORT=8080 SQLITE_PATH=./data.db
pnpm check          # typecheck + tests
pnpm build
```

## Architecture / 架构

```
src/shared/schema.ts      Zod contracts (sources, videos, progress, favorites, Emby)
src/server/storage/       StorageAdapter → memory / node:sqlite / Cloudflare D1
src/server/engine/        cache (TTL LRU) · circuit (per-domain breaker) ·
                          m3u8 (ad filter) · emby (on-demand client) ·
                          maccms (concurrent search + fast-first stream)
src/server/routes/        search (JSON + SSE) · detail · m3u8 proxy ·
                          library (favorites/progress) · sources (+sync, health)
src/server/app.ts         runtime-agnostic createApp() (dependency-injected)
src/server/index.ts       Node entry (node:sqlite) · worker.ts = Workers entry (D1)
```

Anti-ban / 防封：Emby never crawls the library — only explicit user search/detail queries. MacCMS has per-source timeout + circuit breaker. m3u8 proxy enforces SSRF protection.

### FlashTV vs Next.js + KVRocks

| | FlashTV (this repo) | Typical Next.js + KVRocks stack |
|---|---|---|
| Runtime | Hono on Node 26 / Cloudflare Workers | Next.js server + KVRocks sidecar |
| Storage | SQLite file / D1 (zero ops) | KVRocks / Redis-compatible server |
| Memory | ~45MB, capped at 256m in Compose | 300MB+ (Node server + KV sidecar) |
| Cold start | Instant single binary (`node dist/...`) | `next start` + KV connection warmup |
| Deploy | 1-liner Docker / 1-click Workers | Multi-service Compose / cluster KV |
| Auth | Invite codes + roles + subTokens | Usually hand-rolled per app |
| Media proxy | Built-in SSRF-guarded m3u8 + ad filter | Usually a separate service |

## Screenshots / 截图

> Placeholders — replace with real captures.

![Home](./docs/screenshots/home.png)

![Search](./docs/screenshots/search.png)

![Player](./docs/screenshots/player.png)

## Integrations / 集成

- **Emby**: set `EMBY_URL` + `EMBY_API_KEY`; search hits `/Items?SearchTerm=...&Recursive=true&IncludeItemTypes=Movie,Series` on demand only, playback via direct stream URLs (no proxy). Search stream yields Emby results first.
- **OpenList**: mount as a source or use the `full` compose profile; add its API endpoint via `POST /api/sources`.
- **danmu_api**: use the `full` compose profile (`danmu-api:8081`); point the frontend player at it.

API: `GET /api/search?kw=` · `GET /api/search/stream?kw=` (SSE) · `GET /api/detail?source=&id=` · `GET /api/m3u8?url=` (SSRF-guarded ad filter) · `/api/favorites` · `/api/progress` · `/api/sources` (+`/sync`, `/health`).
