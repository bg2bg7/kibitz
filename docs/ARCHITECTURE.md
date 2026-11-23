# Kibitz Chess Suite — Architecture & Self-Hosting Boundaries

This document defines the workspace dependency graph, self-hosting and student-safety invariants, ESLint guardrails, and conventions governing the Kibitz Chess Suite monorepo (`AGPL-3.0-only`).

---

## 1. Non-Negotiable Self-Hosting & Student-Safety Invariants

1. **Self-Hosting & Multi-Tenancy:**
   - The entire suite runs on operator infrastructure — PostgreSQL 16 and RustFS, provisioned via the repository's docker compose stack.
   - One deployment hosts multiple tenants: the `programs` table (`packages/db/src/schema/identity.ts`) models schools, clubs, and programs; `program_memberships` and program-scoped `invites` keep tenant data separated.
   - Resellers and multi-school organizations therefore run a single instance that serves all of their tenants.
2. **Offline-Capable PWAs (`apps/arbiter`, `apps/seconds`):**
   - Offline-first PWAs (`vite-plugin-pwa`, `registerType: "autoUpdate"`).
   - May sync directly with the deployment's service APIs over HTTP, authenticated by the shared cross-subdomain KibitzID session cookie. Read-only `GET` pulls (for example, pulling scheduled tournament data) via `@suite/ui`'s `pullReadOnlyFromService` remain the supported path.
   - **MUST NEVER** import `@suite/auth-core`, `@suite/db`, or any analytics/telemetry library — self-hosted software bundles nothing that phones home.
3. **Invite-Only Identity (`apps/id`):**
   - Public open registration does not exist. All accounts are created via single-use or quota-limited invite codes.
   - The `users` schema is pseudonymous (case-insensitive unique handles only; no real names or student emails), keeping student accounts COPPA-safe.
4. **Double-Blind Coach-Student Linking (`apps/id`, `@suite/auth-core`):**
   - Students may link to multiple coaches simultaneously.
   - `POST /links/intent` accepts a handle and **always** returns an identical HTTP `202` generic body regardless of whether the target handle exists or whether a mutual link activated. Zero notifications are emitted.
   - Effective student library access is the union of all active (non-revoked) coach links, school/program memberships, and public moderated studies.
5. **Student Interaction Restrictions (`apps/lecture`, `apps/hall`, `@suite/ui`):**
   - Student accounts have no free-text chat, no DMs, and no public profiles.
   - Student feedback is restricted to `<EmojiReactionBar />` (backed by the fixed `student_emoji` PostgreSQL enum).
   - Student accounts remain locked down in every configuration (self-hosted or hosted-for-others) to stay outside COPPA scope.
6. **No General Play on `apps/hall`:**
   - Exclusively for scheduled club tournaments paired via `arbiter` or club organizers. No open lobby, no random matchmaking, no chat.

---

## 2. Workspace Dependency Graph

```mermaid
flowchart TD
    subgraph StaticHome["Static Suite Homepage"]
        kibitz["apps/kibitz"]
    end

    subgraph OfflinePWAs["Offline-Capable PWAs (Self-Hosted Sync)"]
        arbiter["apps/arbiter"]
        seconds["apps/seconds"]
    end

    subgraph ClientFirst["Client-First SPA"]
        scribe["apps/scribe"]
        scribePub["apps/scribe/src/publish"]
    end

    subgraph HybridServices["Hybrid Web + API Services"]
        id["apps/id (server + web)"]
        lecture["apps/lecture (server + web)"]
        hall["apps/hall (server + web)"]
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

    subgraph ServerAuthPackages["Auth & Data Packages"]
        authCore["@suite/auth-core"]
        db["@suite/db"]
    end

    kibitz --> ui
    arbiter --> chessCore & boardUi & printKit & ui
    seconds --> chessCore & boardUi & printKit & ui
    scribe --> chessCore & pgna & boardUi & ui
    scribePub --> authCore
    lecture --> chessCore & pgna & boardUi & ui & authCore & db
    hall --> chessCore & boardUi & ui & authCore & db
    id --> ui & authCore & db
    pgna --> chessCore
    boardUi --> chessCore
    printKit --> chessCore
```

---

## 3. Enforced ESLint & Static Boundaries

Boundaries are enforced in `eslint.config.mjs` and verified automatically in CI via `pnpm verify:boundaries` (`scripts/verify-boundaries.mjs`):

| Workspace / Path                                  | Forbidden Imports / Globals                                                                                                                                                                                  |
| :------------------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/kibitz/**`                                  | `@suite/auth-core`, `@suite/db`, analytics/telemetry packages, sibling apps                                                                                                                                  |
| `apps/arbiter/**`, `apps/seconds/**`              | `@suite/auth-core`, `@suite/db`, analytics/telemetry packages, sibling apps                                                                                                                                  |
| `apps/scribe/src/**` (excluding `src/publish/**`) | `@suite/auth-core`, `@suite/db`, sibling apps                                                                                                                                                                |
| `apps/scribe/src/publish/**`                      | `@suite/db`, sibling apps (`@suite/auth-core` is explicitly permitted here)                                                                                                                                  |
| `apps/*/src/web/**`                               | `@suite/db`, sibling apps                                                                                                                                                                                    |
| `apps/*/src/server/**`                            | Sibling apps                                                                                                                                                                                                 |
| `packages/chess-core/**`, `packages/pgna/**`      | `react`, `react-dom`, `@suite/db`, `@suite/auth-core`, `@suite/ui`, `@suite/board-ui`, and browser DOM globals (`window`, `document`, `navigator`, `localStorage`, `sessionStorage`, `HTMLElement`, `Audio`) |

---

## 4. Hybrid App Convention (`id`, `lecture`, `hall`)

Each hybrid app lives in a single workspace package under `apps/<name>/`:

- `src/server/` — Node.js 22 + Hono (+ `ws` in `hall`), checked by `tsconfig.server.json` (`@suite/tsconfig/node-service.json`), compiled to `dist-server/`.
- `src/web/` — Vite + React 19 + Tailwind CSS v4, checked by `tsconfig.web.json` (`@suite/tsconfig/react-app.json`), compiled to `dist-web/`.
- `index.html` at the app root points to `/src/web/main.tsx`.

---

## 5. Subdomain & Local Port Map

| Workspace      | Production Subdomain | Vite Dev Port | Backend API / WS Port | Auth Required?            |
| :------------- | :------------------- | :-----------: | :-------------------: | :------------------------ |
| `apps/kibitz`  | `<domain>`           |    `5170`     |           —           | Optional (top-menu sign-in) |
| `apps/id`      | `id.<domain>`        |    `5171`     |        `4001`         | Core Auth Service           |
| `apps/lecture` | `lecture.<domain>`   |    `5172`     |        `4002`         | Optional (primers public)   |
| `apps/hall`    | `hall.<domain>`      |    `5173`     |        `4003`         | Yes / Seat Token            |
| `apps/scribe`  | `scribe.<domain>`    |    `5174`     |           —           | Optional (publish only)     |
| `apps/arbiter` | `arbiter.<domain>`   |    `5175`     |           —           | Optional (KibitzID sync)    |
| `apps/seconds` | `seconds.<domain>`   |    `5176`     |           —           | Optional (KibitzID sync)    |
