# Kibitz Chess Suite

Self-hosted, open-source chess education, coaching, and club-management monorepo built around the **PGNA v1.0** (`.pgna`) narrated-workbook format. One deployment can host multiple programs (schools/clubs) — for resellers and multi-school organizations.

Licensed under the **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)**. See [`LICENSE`](./LICENSE).

---

## Quickstart

### Prerequisites

- Node.js `>= 22`
- `pnpm` (`>= 9`, pinned via `packageManager` in root `package.json`)
- Docker & Docker Compose (for local PostgreSQL 16 + RustFS S3-compatible storage)

### 1. Environment & Local Infrastructure

```bash
cp .env.example .env
docker compose up -d
```

This starts:

- **PostgreSQL 16** on `localhost:5432` (`kibitz_suite`) — on first startup (empty volume), [`docker/postgres/init-db-and-admin.sh`](./docker/postgres/init-db-and-admin.sh) automatically applies all Drizzle migrations in `packages/db/drizzle/` and seeds the default `admin` account from `INITIAL_ADMIN_HANDLE` and `INITIAL_ADMIN_PASSWORD`.
- **RustFS (S3-compatible `.pgna` storage)** on `localhost:9000`, auto-creating the `kibitz-pgna` bucket. The RustFS admin console is disabled.

**Network exposure:** API servers bind `127.0.0.1` by default (`SERVER_HOST`), and Docker Compose publishes PostgreSQL and S3 only on loopback (`POSTGRES_BIND`, `S3_BIND`). The S3 console is disabled. Production requires explicit secrets (`POSTGRES_PASSWORD`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, a strong `AUTH_JWT_SECRET`) and `SERVER_HOST=0.0.0.0` only behind a TLS-terminating reverse proxy.

### 2. Install Dependencies & Sync Database Migrations

```bash
pnpm install
pnpm db:migrate # Applies any newer Drizzle migrations added after initial volume creation
```

### 3. Run the Suite Locally

```bash
pnpm dev
```

`pnpm dev` uses a small wrapper (`scripts/dev.mjs`) that clears orphaned suite listeners left by an
earlier Turbo run, refuses to kill unrelated processes on those ports, and terminates the whole dev
process tree on exit. If a port is held by an unrelated process, the wrapper reports the PID and
command instead of starting a partially broken suite.

Or run a single workspace (for example, offline `arbiter` or `kibitz`):

```bash
pnpm --filter @suite/arbiter dev
pnpm --filter @suite/kibitz dev
```

---

## Verification & Quality Gates

Run the full verification suite from the repository root:

```bash
pnpm verify:boundaries   # Audits package.json graphs, deterministic ports, and ESLint boundary probes
pnpm typecheck           # Strict TypeScript checks across all packages & apps
pnpm lint                # ESLint v9 flat config + boundary rules
pnpm format:check        # Prettier formatting check
pnpm test                # Vitest unit & integration tests
pnpm build               # Full Turborepo build (packages -> servers -> Vite web/PWA bundles)
```

Postgres-backed repository tests run only when `TEST_DATABASE_URL` points at a server where the
configured role may `CREATE DATABASE`:

```bash
TEST_DATABASE_URL=postgresql://kibitz:<password>@localhost:5432/postgres pnpm test
```

---

## Dropping in the PGNA v1.0 Reference Implementation

The canonical specification is tracked at [`docs/PGNA-v1.0.md`](./docs/PGNA-v1.0.md).

Drop your TypeScript PGNA v1.0 reference implementation directly into:

```text
packages/pgna/src/
```

Keeping the exported entrypoints aligned with `packages/pgna/package.json`:

- `packages/pgna/src/index.ts` (`.`)
- `packages/pgna/src/compiler.ts` (`./compiler`)
- `packages/pgna/src/validator.ts` (`./validator`)
- `packages/pgna/src/player.ts` (`./player`)
- `packages/pgna/src/zip.ts` (`./zip`)

---

## Workspace Overview

- `apps/kibitz` — Kibitz suite homepage & service directory (`:5170`)
- `apps/id` — Invite-only identity, cross-subdomain JWT/sessions, double-blind linking (`:4001` / `:5171`)
- `apps/lecture` — Moderated `.pgna` lecture library, public primers, assignments (`:4002` / `:5172`)
- `apps/hall` — Private scheduled club tournament WS server + minimal client (`:4003` / `:5173`)
- `apps/scribe` — Client-first PGNA v1.0 authoring studio (`:5174`)
- `apps/arbiter` — Server-backed club roster & tournament manager with coach/assistant access (`:4005` / `:5175`)
- `apps/seconds` — Assigned PGNA workbook viewer, two-up notation scoresheet PDFs, offline-capable PWA (`:4004` / `:5176`)
- `apps/praxis` — Hybrid tunable coordinate trainer with coach-assigned drills and score tracking (`:4006` / `:5177`)
- `packages/*` — `@suite/tsconfig`, `@suite/chess-core`, `@suite/pgna`, `@suite/board-ui`, `@suite/print-kit`, `@suite/auth-core`, `@suite/server-kit`, `@suite/db`, `@suite/ui`

See [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) for the full dependency graph, self-hosting boundaries, and hybrid app conventions.
