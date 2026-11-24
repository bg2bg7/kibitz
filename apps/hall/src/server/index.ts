import { existsSync } from "node:fs";
import type { Server as HttpServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { resolveAuthConfig } from "@suite/auth-core";
import { createDbClient, runSuiteMigrations } from "@suite/db";
import { attachHallWebSocketServer, createHallApp } from "./app.js";
import { PostgresHallRepository } from "./repository.js";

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
  throw new Error("DATABASE_URL is required for apps/hall.");
}

const { db, pool } = createDbClient(databaseUrl);
await runSuiteMigrations(pool);
console.log("[hall] connected to PostgreSQL via DATABASE_URL (migrations up to date)");

const repository = new PostgresHallRepository(db);
const authConfig = resolveAuthConfig(process.env);
const app = createHallApp({ authConfig, repository });

const port = Number(process.env["HALL_SERVER_PORT"] ?? 4003);
const hostname = process.env["SERVER_HOST"]?.trim() || "127.0.0.1";
const server = serve({ fetch: app.fetch, port, hostname }, (info) => {
  console.log(`[hall] HTTP + WS listening on http://${hostname}:${info.port}`);
});

attachHallWebSocketServer(server as unknown as HttpServer, { authConfig, repository });
