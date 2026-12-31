# FlashTV — Agent Governance

Self-hosted media aggregator & player. No built-in sources; user-configured only.

## Architecture
- Runtime: Node >= 26, Hono API (`src/server/`), SQLite local / D1 remote.
- DB: `migrations/` + `wrangler.toml` (`flashtv` D1 binding, `./dist/public` assets).
- Web: React 19 + Vite + Tailwind v4 + ArtPlayer + hls.js (`src/web/`).
- Entry: `src/server/index.ts` (Node) / `src/server/worker.ts` (Workers).
- Search: SSE streaming + circuit-breaker; roles `admin` / `vip` / `guest`.

## Verification gates
- `pnpm check` = `tsc --noEmit` (root + `src/web/tsconfig.json`) + Vitest (66 tests). Must exit 0.
- `pnpm build` = `build:server` (`tsc -p tsconfig.json`) + `build:web` (Vite).
- Budget: entry JS chunk < 90 kB gzip; ArtPlayer/danmuku/heavy plugins lazy-loaded.
- Quick health: `/api/health`; web entry `src/web/main.tsx`.

## Red lines
- Every upstream URL goes through `isAllowedUntrustedUrl` (`shared/schema.ts`).
- Every upstream fetch uses `safeFetch*` (`server/engine/safe_fetch.ts`) with byte/redirect caps.
- Zero `dangerouslySetInnerHTML` anywhere in `src/web/`.
- Keep `!src/web/lib/**` unignored in `.gitignore` (global `lib/` ignores would hide client modules).
- Secrets via env (`PASSWORD`, `PORT`, `EMBY_URL`/`EMBY_API_KEY`) — never commit `.env*`.

## Workflow
- Smallest diff; no push/deploy without approval. `pnpm check` before commit.
