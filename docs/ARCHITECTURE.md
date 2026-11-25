# Kibitz Chess Suite — Architecture & Self-Hosting Boundaries

This document defines the workspace dependency graph, self-hosting and student-safety invariants, ESLint guardrails, and conventions governing the Kibitz Chess Suite monorepo (`AGPL-3.0-only`).

---

## 1. Non-Negotiable Self-Hosting & Student-Safety Invariants

1. **Self-Hosting & Multi-Tenancy:**
   - The entire suite runs on operator infrastructure — PostgreSQL 16 and RustFS, provisioned via the repository's docker compose stack.
   - One deployment hosts multiple tenants: the `programs` table (`packages/db/src/schema/identity.ts`) models schools, clubs, and programs; `program_memberships` and program-scoped `invites` keep tenant data separated.
   - Resellers and multi-school organizations therefore run a single instance that serves all of their tenants.
2. **Offline-Capable PWAs (`apps/arbiter`, `apps/seconds`):**
   - Offline-first PWAs (`vite-plugin-pwa`, `registerType: "autoUpdate"`) that follow the same architectural rules as every other workspace app — no special dependency ban applies.
   - The Arbiter PWA remains installable; only reads for an authenticated session may be served from its local snapshot cache while offline (unauthenticated offline cache fallback is disabled and sign-out always clears IndexedDB to protect shared school computers). Every write requires the Postgres-backed API.
   - Arbiter club rosters (`club_players.full_name` and optional `kibitz_id`) are school/club-managed roster records accessible only to admins, the club's head coach, and assigned assistants (never to student accounts), whereas `users` in KibitzID remains strictly pseudonymous.
   - Neither app bundles analytics/telemetry — self-hosted software phones nothing home. Read-only `GET` pulls (for example, `@suite/ui`'s `pullReadOnlyFromService`) remain the supported path for client-side sync.
3. **Invite-Only Identity (`apps/id`):**
   - Public open registration does not exist. All accounts are created via single-use or quota-limited invite codes.
   - The `users` schema is pseudonymous (case-insensitive unique handles only; no real names or student emails), keeping student accounts COPPA-safe.
4. **Double-Blind Coach-Student Linking (`apps/id`, `@suite/auth-core`):**
   - Students may link to multiple coaches simultaneously.
   - `POST /links/intent` accepts a handle and **always** returns an identical HTTP `202` generic body regardless of whether the target handle exists or whether a mutual link activated. Zero notifications are emitted.
   - Effective student library access is the union of all active (non-revoked) coach links, school/program memberships, and public moderated studies. When a coach-student link is revoked, the student loses access to that coach's private/coach-only material, while historical assignment records remain visible in `seconds` and `praxis` with a toggle to hide items from former coaches.
5. **Student Interaction Restrictions (`apps/lecture`, `apps/hall`, `@suite/ui`):**
   - Student accounts have no free-text chat, no DMs, and no public profiles.
   - Student feedback is restricted to `<EmojiReactionBar />` (backed by the fixed `student_emoji` PostgreSQL enum).
   - Student accounts remain locked down in every configuration (self-hosted or hosted-for-others) to stay outside COPPA scope.
6. **No General Play on `apps/hall`:**
   - Exclusively for scheduled club tournaments paired via `arbiter` or club organizers. No open lobby, no random matchmaking, no chat.
7. **Hybrid Web/API Boundary (`id`, `lecture`, `hall`, `arbiter`, `seconds`, `praxis`):**
   - `src/server/**` may import `@suite/auth-core`, `@suite/db`, and `@suite/server-kit`.
   - `src/web/**` must **NEVER** import `@suite/db` or `@suite/server-kit`; `apps/arbiter/src/shared/**` is also isomorphic and must never import either.
   - `apps/praxis` requires `DATABASE_URL` in production. Without it, local development falls back to an empty in-memory assignment store; with it, the server applies suite migrations on boot.
   - Praxis drills are coach-assigned: only non-student roles (`coach`, `moderator`, `admin`) may create assignments, the target student must be linked, and students may read only their own assignments and attempts. The server treats the assignment config as authoritative for assigned attempts.

---

## 2. Workspace Dependency Graph

```mermaid
flowchart TD
    subgraph StaticHome["Static Suite Homepage"]
        kibitz["apps/kibitz"]
    end

    subgraph ClientFirst["Client-First SPA"]
        scribe["apps/scribe"]
        scribePub["apps/scribe/src/publish"]
    end

    subgraph HybridServices["Hybrid Web + API Services"]
        id["apps/id (server + web)"]
        lecture["apps/lecture (server + web)"]
        hall["apps/hall (server + web)"]
        arbiter["apps/arbiter (server + web)"]
        seconds["apps/seconds (server + web)"]
        praxis["apps/praxis (server + web)"]
    end

    subgraph PurePackages["Pure Isomorphic Packages (Zero DOM / Auth / DB)"]
        chessCore["@suite/chess-core"]
        pgna["@suite/pgna"]
    end

    subgraph ClientPackages["Client UI & Print Packages"]
        boardUi["@suite/board-ui"]
        printKit["@suite/print-kit"]
        ui["@suite/ui"]
    end

    subgraph ServerAuthPackages["Auth, Data & HTTP Packages"]
        authCore["@suite/auth-core"]
        db["@suite/db"]
        serverKit["@suite/server-kit"]
    end

    kibitz --> ui
    arbiter --> chessCore & boardUi & printKit & ui & authCore & db & serverKit
    seconds --> chessCore & boardUi & printKit & ui & authCore & db & serverKit
    scribe --> chessCore & pgna & boardUi & ui
    scribePub --> authCore
    lecture --> chessCore & pgna & boardUi & ui & authCore & db & serverKit
    hall --> chessCore & boardUi & ui & authCore & db & serverKit
    praxis --> chessCore & ui & authCore & db & serverKit
    id --> ui & authCore & db & serverKit
    pgna --> chessCore
    boardUi --> chessCore
    printKit --> chessCore
    serverKit --> authCore
```

---

## 3. Enforced ESLint & Static Boundaries

Boundaries are enforced in `eslint.config.mjs` and verified automatically in CI via `pnpm verify:boundaries` (`scripts/verify-boundaries.mjs`):

| Workspace / Path                                  | Forbidden Imports / Globals                                                                                                                                                                                  |
| :------------------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/kibitz/**`                                  | `@suite/auth-core`, `@suite/db`, `@suite/server-kit`, analytics/telemetry packages, sibling apps                                                                                                             |
| `apps/arbiter/src/server/**`                      | Sibling apps (`@suite/auth-core`, `@suite/db`, and `@suite/server-kit` are explicitly permitted)                                                                                                             |
| `apps/arbiter/src/web/**`, `src/shared/**`        | `@suite/db`, `@suite/server-kit`, sibling apps (`@suite/auth-core` is explicitly permitted)                                                                                                                  |
| `apps/seconds/src/server/**`                      | Sibling apps (`@suite/auth-core`, `@suite/db`, and `@suite/server-kit` are explicitly permitted)                                                                                                             |
| `apps/seconds/src/web/**`                         | `@suite/db`, `@suite/server-kit`, sibling apps (`@suite/auth-core` is explicitly permitted)                                                                                                                  |
| `apps/scribe/src/**` (excluding `src/publish/**`) | `@suite/auth-core`, `@suite/db`, `@suite/server-kit`, sibling apps                                                                                                                                           |
| `apps/scribe/src/publish/**`                      | `@suite/db`, `@suite/server-kit`, sibling apps (`@suite/auth-core` is explicitly permitted here)                                                                                                             |
| `apps/{id,lecture,hall,praxis}/src/server/**`     | Sibling apps (`@suite/auth-core`, `@suite/db`, and `@suite/server-kit` are explicitly permitted)                                                                                                             |
| `apps/{id,lecture,hall,praxis}/src/web/**`        | `@suite/db`, `@suite/server-kit`, sibling apps (`@suite/auth-core` is explicitly permitted)                                                                                                                  |
| `packages/ui/**`, `packages/board-ui/**`          | `@suite/server-kit`                                                                                                                                                                                          |
| `packages/chess-core/**`, `packages/pgna/**`      | `react`, `react-dom`, `@suite/db`, `@suite/auth-core`, `@suite/ui`, `@suite/board-ui`, and browser DOM globals (`window`, `document`, `navigator`, `localStorage`, `sessionStorage`, `HTMLElement`, `Audio`) |

---

## 4. Hybrid App Convention (`id`, `lecture`, `hall`, `arbiter`, `seconds`, `praxis`)

Each hybrid app lives in a single workspace package under `apps/<name>/`:

- `src/server/` — Node.js 22 + Hono (+ `ws` in `hall`), checked by `tsconfig.server.json` (`@suite/tsconfig/node-service.json`), compiled to `dist-server/`.
- `src/web/` — Vite + React 19 + Tailwind CSS v4, checked by `tsconfig.web.json` (`@suite/tsconfig/react-app.json`), compiled to `dist-web/`.
- `src/shared/` — isomorphic DTOs and pure helpers usable by both layers (no React, no DOM, no `@suite/db`, no `@suite/server-kit`), checked by `tsconfig.server.json`.
- `index.html` at the app root points to `/src/web/main.tsx`.

---

## 5. Shared Server Kit Convention

All hybrid API servers build on `@suite/server-kit` rather than reimplementing HTTP plumbing:

- `suiteHttp` for CORS/security headers; `resolveSessionUser` for session and authorization lookups.
- `requestBodyLimit` on JSON `POST` routes and `createWindowRateLimiter` / `rateLimitMiddleware` / `tooManyRequests` for throttling.
- `clientIp` with the `TRUST_PROXY` setting for rate-limit keys.
- `@suite/db` and `@suite/server-kit` remain server-only. `apps/praxis` requires `DATABASE_URL` in production; with it the server runs suite migrations on boot, and without it local dev uses an empty in-memory repository.

---

## 6. Subdomain & Local Port Map

| Workspace      | Production Subdomain | Vite Dev Port | Backend API / WS Port | Auth Required?                        |
| :------------- | :------------------- | :-----------: | :-------------------: | :------------------------------------ |
| `apps/kibitz`  | `<domain>`           |    `5170`     |           —           | Optional (top-menu sign-in)           |
| `apps/id`      | `id.<domain>`        |    `5171`     |        `4001`         | Core Auth Service                     |
| `apps/lecture` | `lecture.<domain>`   |    `5172`     |        `4002`         | Optional (primers public)             |
| `apps/hall`    | `hall.<domain>`      |    `5173`     |        `4003`         | Yes (KibitzID session)                |
| `apps/scribe`  | `scribe.<domain>`    |    `5174`     |           —           | Optional (publish only)               |
| `apps/arbiter` | `arbiter.<domain>`   |    `5175`     |        `4005`         | Yes (admin / head coach / assistant)  |
| `apps/seconds` | `seconds.<domain>`   |    `5176`     |        `4004`         | Optional (sign-in for assignments)    |
| `apps/praxis`  | `praxis.<domain>`    |    `5177`     |        `4006`         | Yes (coach assigns; students sign in) |
