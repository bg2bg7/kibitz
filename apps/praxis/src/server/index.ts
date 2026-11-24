import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { resolveAuthConfig } from "@suite/auth-core";
import { createDbClient, runSuiteMigrations } from "@suite/db";
import { createPraxisApp } from "./app.js";
import {
  InMemoryPraxisRepository,
  PostgresPraxisRepository,
  type PraxisRepository,
} from "./repository.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
for (const envPath of [
  path.resolve(__dirname, "../../.env"),
  path.resolve(__dirname, "../../../../.env"),
]) {
  if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envPath);
  }
}

async function bootstrapRepository(): Promise<PraxisRepository> {
  const databaseUrl = process.env["DATABASE_URL"]?.trim();
  if (databaseUrl) {
    const { db, pool } = createDbClient(databaseUrl);
    await runSuiteMigrations(pool);
    console.log("[praxis] connected to PostgreSQL via DATABASE_URL (migrations up to date)");
    return new PostgresPraxisRepository(db);
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("DATABASE_URL is required in production for apps/praxis.");
  }

  console.warn(
    "[praxis] DATABASE_URL not set; running with in-memory assignment store (empty drill list).",
  );
  return new InMemoryPraxisRepository();
}

const port = Number(process.env["PRAXIS_SERVER_PORT"] ?? 4006);
const authConfig = resolveAuthConfig(process.env);
const repository = await bootstrapRepository();
const app = createPraxisApp({ authConfig, repository });
const hostname = process.env["SERVER_HOST"]?.trim() || "127.0.0.1";

serve({ fetch: app.fetch, port, hostname }, (info) => {
  console.log(`[praxis] listening on http://${hostname}:${info.port}`);
});
