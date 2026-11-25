import { randomUUID } from "node:crypto";
import { createTestDatabase, type TestDatabaseHandle } from "@suite/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SEED_CLUB_NAME, SEED_HANDLES, seedArbiterDemoClub, seedIfNoClubs } from "./seed.js";

const adminUrl = process.env["TEST_DATABASE_URL"];

async function clubCount(handle: TestDatabaseHandle): Promise<number> {
  const result = await handle.pool.query<{ count: string }>("select count(*) from clubs");
  return Number(result.rows[0]?.count ?? "0");
}

async function playerCount(handle: TestDatabaseHandle): Promise<number> {
  const result = await handle.pool.query<{ count: string }>("select count(*) from club_players");
  return Number(result.rows[0]?.count ?? "0");
}

describe.skipIf(!adminUrl)("arbiter demo seed against postgres", () => {
  let handle: TestDatabaseHandle;

  beforeAll(async () => {
    handle = await createTestDatabase(adminUrl as string);
    await seedIfNoClubs(handle.pool);
  });

  afterAll(async () => {
    await handle?.close();
  });

  it("auto-seeds a database with no clubs", async () => {
    const clubs = await handle.pool.query<{ name: string }>("select name from clubs");
    expect(clubs.rows).toEqual([{ name: SEED_CLUB_NAME }]);

    expect(await playerCount(handle)).toBe(32);

    const groups = await handle.pool.query<{ player_group: string; count: string; max: number }>(
      `select player_group, count(*)::text as count, max(rating) as max
         from club_players group by player_group`,
    );
    expect(groups.rows.map((row) => row.player_group).sort()).toEqual([
      "BISHOPS",
      "KNIGHTS",
      "PAWNS",
      "ROOKS",
    ]);
    for (const row of groups.rows) {
      expect(Number(row.count)).toBe(8);
    }
    expect(Math.max(...groups.rows.map((row) => Number(row.max)))).toBeGreaterThanOrEqual(2000);

    const users = await handle.pool.query<{ handle: string; role: string }>(
      "select handle, role from users where lower(handle) = any($1::text[]) order by handle",
      [[...SEED_HANDLES]],
    );
    expect(users.rows).toEqual([
      { handle: "admin", role: "admin" },
      { handle: "coach_alice", role: "coach" },
      { handle: "mod_mary", role: "moderator" },
    ]);
  });

  it("wipes existing arbiter rows and refills when seeding directly", async () => {
    const legacyUserId = randomUUID();
    await handle.pool.query(
      `insert into users (id, handle, password_hash, role) values ($1, $2, 'x', 'coach')`,
      [legacyUserId, "legacy_coach"],
    );
    const legacyClubId = randomUUID();
    await handle.pool.query(
      `insert into clubs (id, name, coach_user_id, created_by_user_id)
       values ($1, 'Alpha', $2, $2)`,
      [legacyClubId, legacyUserId],
    );
    await handle.pool.query(
      `insert into club_players (club_id, full_name, rating, player_group)
       values ($1, 'Ada Lovelace', 2056, 'KNIGHTS'), ($1, 'Grace Hopper', 1944, 'BISHOPS')`,
      [legacyClubId],
    );

    await seedArbiterDemoClub({ pool: handle.pool });

    expect(await clubCount(handle)).toBe(1);
    const clubs = await handle.pool.query<{ name: string }>("select name from clubs");
    expect(clubs.rows).toEqual([{ name: SEED_CLUB_NAME }]);
    expect(await playerCount(handle)).toBe(32);

    const legacyPlayers = await handle.pool.query<{ count: string }>(
      `select count(*) from club_players where full_name in ('Ada Lovelace', 'Grace Hopper')`,
    );
    expect(Number(legacyPlayers.rows[0]?.count)).toBe(0);

    const legacyUser = await handle.pool.query<{ handle: string }>(
      "select handle from users where id = $1",
      [legacyUserId],
    );
    expect(legacyUser.rows).toEqual([{ handle: "legacy_coach" }]);
  });

  it("is idempotent across repeated runs", async () => {
    await seedArbiterDemoClub({ pool: handle.pool });
    await seedArbiterDemoClub({ pool: handle.pool });

    expect(await clubCount(handle)).toBe(1);
    expect(await playerCount(handle)).toBe(32);

    const seedUsers = await handle.pool.query<{ count: string }>(
      "select count(*) from users where lower(handle) = any($1::text[])",
      [[...SEED_HANDLES]],
    );
    expect(Number(seedUsers.rows[0]?.count)).toBe(3);
  });
});
