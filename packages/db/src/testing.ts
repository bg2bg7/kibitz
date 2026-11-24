import { randomBytes } from "node:crypto";
import { Pool } from "pg";
import { createDbClient, runSuiteMigrations, type SuiteDatabase } from "./client.js";

export interface TestDatabaseHandle {
  /** Connection string for the throwaway database. */
  url: string;
  pool: Pool;
  db: SuiteDatabase;
  /** Ends the pool and drops the throwaway database. */
  close(): Promise<void>;
}

/**
 * Creates an isolated, migrated PostgreSQL database for integration tests.
 *
 * `adminUrl` must point at a server where the configured role may `CREATE DATABASE`
 * (the compose/CI `kibitz` role is a superuser). The database is named
 * `kibitz_test_<12 hex>` and dropped `WITH (FORCE)` on `close()`.
 */
export async function createTestDatabase(adminUrl: string): Promise<TestDatabaseHandle> {
  const databaseName = `kibitz_test_${randomBytes(6).toString("hex")}`;
  const adminPool = new Pool({ connectionString: adminUrl });
  try {
    await adminPool.query(`CREATE DATABASE "${databaseName}"`);
  } finally {
    await adminPool.end();
  }

  const targetUrl = new URL(adminUrl);
  targetUrl.pathname = `/${databaseName}`;

  const { db, pool } = createDbClient(targetUrl.toString());
  try {
    await runSuiteMigrations(pool);
  } catch (error) {
    await pool.end();
    await dropDatabase(adminUrl, databaseName);
    throw error;
  }

  return {
    url: targetUrl.toString(),
    pool,
    db,
    close: async () => {
      await pool.end();
      await dropDatabase(adminUrl, databaseName);
    },
  };
}

async function dropDatabase(adminUrl: string, databaseName: string): Promise<void> {
  const adminPool = new Pool({ connectionString: adminUrl });
  try {
    await adminPool.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
  } finally {
    await adminPool.end();
  }
}
