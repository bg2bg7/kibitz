import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDbClient } from "@suite/db";
import { seedArbiterDemoClub } from "../src/server/seed.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
for (const envPath of [
  path.resolve(__dirname, "../../../.env"),
  path.resolve(__dirname, "../.env"),
]) {
  if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envPath);
  }
}

const databaseUrl = process.env["DATABASE_URL"]?.trim();
if (!databaseUrl) {
  throw new Error("DATABASE_URL is required for apps/arbiter db:seed.");
}

const { pool } = createDbClient(databaseUrl);
try {
  await seedArbiterDemoClub({ pool });
  console.log("[arbiter-seed] demo club seeded (1 club, 32 players)");
} catch (error) {
  console.error("[arbiter-seed] failed:", error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
