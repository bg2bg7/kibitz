# Kibitz Chess Suite — Agent Instructions

## Stack & Monorepo Layout
- **License:** `AGPL-3.0-only`
- **Runtime & Tooling:** Node.js `>= 22.13.0`, `pnpm` (`>= 9`), Turborepo, strict TypeScript, ESLint v9 flat config (`eslint.config.mjs`), Vitest, Drizzle ORM + PostgreSQL 16 + RustFS S3, Vite + React 19 + Hono.
- **Apps:**
  - `apps/kibitz` (`:5170`) — Suite homepage & service directory
  - `apps/id` (`:4001` / `:5171`) — Invite-only auth, cross-subdomain JWT/sessions, double-blind linking
  - `apps/lecture` (`:4002` / `:5172`) — Moderated `.pgna` lecture library, public primers, assignments
  - `apps/hall` (`:4003` / `:5173`) — Private scheduled club tournament WebSocket server + client
  - `apps/scribe` (`:5174`) — Client-first PGNA v1.0 authoring studio
  - `apps/arbiter` (`:4005` / `:5175`) — Server-backed club roster & tournament manager with coach/assistant access; offline-capable PWA
  - `apps/seconds` (`:4004` / `:5176`) — Hybrid assigned-workbook viewer + two-up notation scoresheet PDFs; offline-capable PWA
  - `apps/praxis` (`:4006` / `:5177`) — Hybrid tunable coordinate trainer: coach-assigned drills (time limit, orientation, piece visibility, helper markers) with score/mistake tracking
- **Shared Packages (`packages/*`):**
  - `@suite/tsconfig`, `@suite/chess-core`, `@suite/pgna`, `@suite/board-ui`, `@suite/print-kit`, `@suite/auth-core`, `@suite/server-kit`, `@suite/db`, `@suite/ui`

## Local Development & Environment
- Copy `.env.example` to `.env`; `.env` is gitignored and machine-specific. Never commit secrets or real credentials—the example values are development-only.
- Bootstrap: `pnpm install`, `docker compose up -d` (PostgreSQL 16 + RustFS), `pnpm db:migrate`, then `pnpm dev`.
- `pnpm dev` uses `scripts/dev.mjs`: it clears orphaned suite listeners, refuses to kill unrelated processes on suite ports, and terminates the whole tree on exit. Use `pnpm --filter @suite/<app> dev` for one workspace.
- Servers bind `127.0.0.1` by default. Set `SERVER_HOST=0.0.0.0` only behind a TLS-terminating reverse proxy, and `TRUST_PROXY=true` only when that proxy overwrites `X-Forwarded-For`.
- Postgres-backed repository tests require `TEST_DATABASE_URL` pointing at a role allowed to `CREATE DATABASE`; otherwise they are skipped. Do not assume `pnpm test` exercised repository SQL without it.
- Database changes: run `pnpm db:generate` and commit the generated migration; verify with `pnpm db:migrate`.

## Hard Architectural & Privacy Rules
1. **PGNA v1.0 Contract (`packages/pgna`):** Keep implementations aligned with `docs/PGNA-v1.0.md` and preserve all exported entrypoints in `packages/pgna/package.json` (`.`, `./compiler`, `./validator`, `./player`, `./zip`).
2. **Database Migrations (`packages/db`):** Never edit or rewrite already-committed SQL files in `packages/db/drizzle/`. Add new migrations forward-only and verify with `pnpm db:migrate`.
3. **Hybrid Web/API Boundary (`apps/arbiter`, `apps/praxis`):**
   - `apps/arbiter/src/server/**` may use `@suite/db`, `@suite/auth-core`, and `@suite/server-kit`; `apps/arbiter/src/web/**` and `src/shared/**` must never import `@suite/db` or `@suite/server-kit`.
   - `apps/praxis/src/server/**` may use `@suite/db`, `@suite/auth-core`, and `@suite/server-kit`; `apps/praxis/src/web/**` must never import `@suite/db` or `@suite/server-kit` (enforced by ESLint and the `apps/praxis` boundary probe in `scripts/verify-boundaries.mjs`).
   - `apps/praxis` requires `DATABASE_URL` in production; without it, local dev falls back to an empty in-memory assignment store. If `DATABASE_URL` is set, the server applies suite migrations on boot.
4. **Shared Server Kit:** Hybrid API servers (`id`, `lecture`, `hall`, `seconds`, `arbiter`, `praxis`) use `@suite/server-kit` for `suiteHttp` CORS/security headers, `resolveSessionUser`, `requestBodyLimit`, and the window rate limiters (`createWindowRateLimiter`, `rateLimitMiddleware`, `tooManyRequests`). Do not hand-roll CORS, session parsing, or rate limiting. Web bundles must never import `@suite/server-kit`.
5. **Praxis Authorization Invariants:**
   - Only non-student roles (`coach`, `moderator`, `admin`) may create assignments; the target student must be linked to the coach, and student accounts receive `403` for coach endpoints.
   - Students may read only their own assignments and attempts. An attempt referencing another student's assignment is refused.
   - For assigned attempts, the server treats the assignment config as authoritative and overwrites client-supplied drill settings.
   - Keep zod validation and the write rate limiter on assignment/attempt `POST` routes.

## Adding or Changing a Service
When adding an app or changing its ports/name, update every registration point in the same change:
- `packages/ui/src/services.ts` — `SUITE_SERVICES`, `SuiteApiServiceId`, and API port/env mapping
- `scripts/dev.mjs` — `webPort` / `apiPort` / `apiPortEnv`
- `scripts/verify-boundaries.mjs` — `expectedPorts`, boundary probes, and manifest audits
- `eslint.config.mjs` — `ALL_APP_NAMES`, the hybrid app list, and any app-specific boundary rules
- `.env.example` — server port, `VITE_<APP>_API_URL`, and optional `VITE_<APP>_URL`
- `apps/<app>/vite.config.ts` and `package.json` — `server.port` such that `strictPort: true`, plus `--port <port> --strictPort` in the dev script
- `docs/ARCHITECTURE.md` and `README.md` — workspace overview, port map, dependency graph, and boundary tables

If the service persists data, add a schema module plus a forward-only Drizzle migration.

## Verification Gates
Run targeted workspace checks while iterating (`pnpm --filter <pkg> test` / `typecheck`), and run all relevant gates before finishing:
- `pnpm verify:boundaries` — Audits workspace dependency graphs, deterministic ports, and proves the ESLint boundary guardrails reject violations
- `pnpm typecheck` — Strict TypeScript check across all apps and packages
- `pnpm lint` — ESLint v9 flat config + boundary rules
- `pnpm test` — Vitest unit & integration suite
- `pnpm format:check` — Prettier formatting check
- `pnpm build` — Full Turborepo build (required when changing exports, build configs, or PWAs)
- `TEST_DATABASE_URL=postgresql://<user>:<password>@localhost:5432/postgres pnpm test` — Required when changing repository SQL; the role needs `CREATE DATABASE`

## Execution Protocol
- **Inspect first:** Use `lsp`, `grep`, and `read` to verify exact types, exports, and file paths before editing. Never guess workspace package names or APIs.
- **Minimal diffs:** Make surgical edits only to files required for the task. Do not reformat unrelated files or add new dependencies without explicit approval.
- **No type/lint bypasses:** Fix root causes. Never use `any`, `@ts-ignore`, `@ts-expect-error`, or `eslint-disable` to silence errors.
- **Docs in lockstep:** Changes to services, ports, boundaries, environment variables, or verification commands must update `README.md`, `docs/ARCHITECTURE.md`, and `.env.example` as applicable.
- **Verify before replying:** Do not declare a task done until the relevant verification commands above exit `0`.
- **Concise reporting:** End with a brief summary of files changed and exact verification commands passed—no filler.
