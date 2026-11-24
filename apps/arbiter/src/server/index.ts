import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { resolveAuthConfig } from "@suite/auth-core";
import { createDbClient, runSuiteMigrations } from "@suite/db";
import { createArbiterApp } from "./app.js";
import { PostgresArbiterRepository } from "./repository.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
for (const envPath of [
  path.resolve(__dirname, "../../.env"),
  path.resolve(__dirname, "../../../../.env"),
]) {
  if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envPath);
  }
}

const databaseUrl = process.env["DATABASE_URL"]?.trim();
if (!databaseUrl) {
  throw new Error("DATABASE_URL is required for apps/arbiter.");
}

const { db, pool } = createDbClient(databaseUrl);
await runSuiteMigrations(pool);
console.log("[arbiter] connected to PostgreSQL via DATABASE_URL (migrations up to date)");

const repository = new PostgresArbiterRepository(db);
const authConfig = resolveAuthConfig(process.env);
const app = createArbiterApp({ repository, authConfig });

const port = Number(process.env["ARBITER_SERVER_PORT"] ?? 4005);
const hostname = process.env["SERVER_HOST"]?.trim() || "127.0.0.1";
serve({ fetch: app.fetch, port, hostname }, (info) => {
  console.log(`[arbiter] listening on http://${hostname}:${info.port}`);
});
