# FlashTV

Ultra-lightweight self-hosted video aggregator. Hono + TypeScript + SQLite/D1 core (~45MB RAM), no Next.js, no Redis.

超轻量自托管视频聚合器：Hono + TypeScript + SQLite/D1 核心，无 Next.js、无 Redis。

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

## Quickstart

Node / Bun VPS:

```bash
pnpm install
pnpm dev            # PORT=8080 SQLITE_PATH=./data.db
pnpm check          # typecheck + tests
docker compose up -d --build
```

Cloudflare Workers + D1:

```bash
wrangler d1 create flashtv   # put id into wrangler.toml
wrangler d1 execute flashtv --file schema.sql  # tables auto-init on boot too
wrangler deploy
```

Env: `PORT` `SQLITE_PATH` `PASSWORD` (optional UI guard) `EMBY_URL` `EMBY_API_KEY` `EMBY_USER_ID`.

## Integrations / 集成

- **Emby**: set `EMBY_URL` + `EMBY_API_KEY`; search hits `/Items?SearchTerm=...&Recursive=true&IncludeItemTypes=Movie,Series` on demand only, playback via direct stream URLs (no proxy). Search stream yields Emby results first.
- **OpenList**: mount as a source or use the `openlist` compose profile; add its API endpoint via `POST /api/sources`.
- **danmu_api**: use the `danmu` compose profile (`danmu-api:8081`); point the frontend player at it.

API: `GET /api/search?q=` · `GET /api/search/stream?q=` (SSE) · `GET /api/detail?source=&id=` · `GET /api/m3u8?url=` (SSRF-guarded ad filter) · `/api/favorites` · `/api/progress` · `/api/sources` (+`/sync`, `/health`).
