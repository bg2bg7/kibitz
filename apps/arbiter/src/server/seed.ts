import type { PlayerGroup } from "../shared/arbiter.js";

/**
 * The slice of a `pg` pool and its checked-out client this module needs.
 * Declared structurally so the server bundle never imports `pg` directly.
 */
export interface SeedQueryable {
  query<Row extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[],
  ): Promise<{ rows: Row[] }>;
  release(): void;
}

export interface SeedPool {
  connect(): Promise<SeedQueryable>;
  query<Row extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[],
  ): Promise<{ rows: Row[] }>;
}

type SeedClient = SeedQueryable;

export interface DemoPlayer {
  fullName: string;
  kibitzId: string;
  rating: number;
  group: PlayerGroup;
}

/** The demo roster: 32 graded players, eight per group, ratings strictly ascending. */
export const DEMO_ROSTER: readonly DemoPlayer[] = [
  { fullName: "Petra Nilsson", kibitzId: "pawn1", rating: 1206, group: "PAWNS" },
  { fullName: "Paolo Bianchi", kibitzId: "pawn2", rating: 1231, group: "PAWNS" },
  { fullName: "Pia Lindgren", kibitzId: "pawn3", rating: 1258, group: "PAWNS" },
  { fullName: "Piotr Nowak", kibitzId: "pawn4", rating: 1276, group: "PAWNS" },
  { fullName: "Paula Costa", kibitzId: "pawn5", rating: 1294, group: "PAWNS" },
  { fullName: "Pedro Alvarez", kibitzId: "pawn6", rating: 1319, group: "PAWNS" },
  { fullName: "Pernille Dahl", kibitzId: "pawn7", rating: 1341, group: "PAWNS" },
  { fullName: "Prakash Rao", kibitzId: "pawn8", rating: 1398, group: "PAWNS" },
  { fullName: "Nina Kowalski", kibitzId: "knight1", rating: 1452, group: "KNIGHTS" },
  { fullName: "Nikolai Federov", kibitzId: "knight2", rating: 1478, group: "KNIGHTS" },
  { fullName: "Nadia Haddad", kibitzId: "knight3", rating: 1503, group: "KNIGHTS" },
  { fullName: "Nils Bergstrom", kibitzId: "knight4", rating: 1527, group: "KNIGHTS" },
  { fullName: "Naomi Tanaka", kibitzId: "knight5", rating: 1556, group: "KNIGHTS" },
  { fullName: "Nestor Silva", kibitzId: "knight6", rating: 1581, group: "KNIGHTS" },
  { fullName: "Noor Karim", kibitzId: "knight7", rating: 1612, group: "KNIGHTS" },
  { fullName: "Nuno Ferreira", kibitzId: "knight8", rating: 1638, group: "KNIGHTS" },
  { fullName: "Beatrix Holm", kibitzId: "bishop1", rating: 1704, group: "BISHOPS" },
  { fullName: "Bela Varga", kibitzId: "bishop2", rating: 1729, group: "BISHOPS" },
  { fullName: "Bianca Rossi", kibitzId: "bishop3", rating: 1751, group: "BISHOPS" },
  { fullName: "Bjorn Haugen", kibitzId: "bishop4", rating: 1776, group: "BISHOPS" },
  { fullName: "Bozena Novak", kibitzId: "bishop5", rating: 1802, group: "BISHOPS" },
  { fullName: "Bruno Marchetti", kibitzId: "bishop6", rating: 1841, group: "BISHOPS" },
  { fullName: "Basil Okafor", kibitzId: "bishop7", rating: 1869, group: "BISHOPS" },
  { fullName: "Birgit Schuster", kibitzId: "bishop8", rating: 1896, group: "BISHOPS" },
  { fullName: "Roald Engstrom", kibitzId: "rook1", rating: 2100, group: "ROOKS" },
  { fullName: "Rosa Delgado", kibitzId: "rook2", rating: 2158, group: "ROOKS" },
  { fullName: "Rustam Aliyev", kibitzId: "rook3", rating: 2213, group: "ROOKS" },
  { fullName: "Renata Fischer", kibitzId: "rook4", rating: 2262, group: "ROOKS" },
  { fullName: "Ravi Iyer", kibitzId: "rook5", rating: 2318, group: "ROOKS" },
  { fullName: "Regina Petrova", kibitzId: "rook6", rating: 2391, group: "ROOKS" },
  { fullName: "Rudolf Steiner", kibitzId: "rook7", rating: 2446, group: "ROOKS" },
  { fullName: "Roksana Zielinska", kibitzId: "rook8", rating: 2512, group: "ROOKS" },
];

/** Handles the seed owns; only these rows are wiped from `users`, never anyone else's. */
export const SEED_HANDLES = ["admin", "coach_alice", "mod_mary"] as const;

export const SEED_CLUB_NAME = "Kibitz Demo Chess Club";
export const SEED_PASSWORD = "kibitz-demo-password";

/** bcrypt cost-12 hash of {@link SEED_PASSWORD}, precomputed so seeding stays synchronous. */
export const SEED_PASSWORD_HASH = "$2b$12$PZky8/wkKGmv7trNuV.ujecVToqfm/qsLM5scM2tPEEm98ttobsNq";

export type SeedUserRole = "admin" | "coach" | "moderator";

export const USER_UPSERT_SQL =
  "insert into users (handle, password_hash, role) values ($1, $2, $3) " +
  "on conflict (lower(handle)) do nothing";

export interface SeedPlanInput {
  clubs: ReadonlyArray<{ id: string; name: string }>;
  clubPlayers: ReadonlyArray<{ id: string; clubId: string; fullName: string }>;
  users: ReadonlyArray<{ id: string; handle: string }>;
}

export interface SeedClubInsert {
  name: string;
  coachHandle: string;
  createdByHandle: string;
}

export interface SeedPlan {
  /** Parameterized SQL, executed in order: rating games → players → assistants → clubs → colliding users. */
  deleteStatements: readonly string[];
  userDeleteHandles: readonly string[];
  userInserts: ReadonlyArray<{ handle: string; role: SeedUserRole; passwordHash: string }>;
  clubInsert: SeedClubInsert | null;
  playerRows: readonly DemoPlayer[];
}

const DELETE_STATEMENTS: readonly string[] = [
  "delete from rating_games",
  "delete from club_players",
  "delete from club_assistants",
  "delete from clubs",
  "delete from users where lower(handle) = any($1::text[])",
];

const EMPTY_SEED_INPUT: SeedPlanInput = { clubs: [], clubPlayers: [], users: [] };

/**
 * Pure mapping from a database snapshot to the statements the seed would run.
 * The demo club is only planned when no club exists yet; a wipe-and-fill seed re-plans
 * against the emptied tables before inserting.
 */
export function buildSeedPlan(input: SeedPlanInput): SeedPlan {
  return {
    deleteStatements: DELETE_STATEMENTS,
    userDeleteHandles: [...SEED_HANDLES],
    userInserts: [
      { handle: "admin", role: "admin", passwordHash: SEED_PASSWORD_HASH },
      { handle: "coach_alice", role: "coach", passwordHash: SEED_PASSWORD_HASH },
      { handle: "mod_mary", role: "moderator", passwordHash: SEED_PASSWORD_HASH },
    ],
    clubInsert:
      input.clubs.length === 0
        ? { name: SEED_CLUB_NAME, coachHandle: "coach_alice", createdByHandle: "admin" }
        : null,
    playerRows: DEMO_ROSTER,
  };
}

async function readSnapshot(client: SeedClient): Promise<SeedPlanInput> {
  const clubs = await client.query<{ id: string; name: string }>("select id, name from clubs");
  const clubPlayers = await client.query<{ id: string; club_id: string; full_name: string }>(
    "select id, club_id, full_name from club_players",
  );
  const users = await client.query<{ id: string; handle: string }>("select id, handle from users");
  return {
    clubs: clubs.rows.map((row) => ({ id: row.id, name: row.name })),
    clubPlayers: clubPlayers.rows.map((row) => ({
      id: row.id,
      clubId: row.club_id,
      fullName: row.full_name,
    })),
    users: users.rows.map((row) => ({ id: row.id, handle: row.handle })),
  };
}

async function inTransaction<T>(
  pool: SeedPool,
  work: (client: SeedClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    try {
      const result = await work(client);
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    }
  } finally {
    client.release();
  }
}

async function insertDemoRows(
  client: SeedClient,
  plan: SeedPlan,
  passwordHash?: string,
): Promise<void> {
  const club = plan.clubInsert;
  if (!club) {
    throw new Error("seed plan has no demo club to insert");
  }
  for (const user of plan.userInserts) {
    await client.query(USER_UPSERT_SQL, [user.handle, passwordHash ?? user.passwordHash, user.role]);
  }
  const inserted = await client.query<{ id: string }>(
    `insert into clubs (name, coach_user_id, created_by_user_id)
     values (
       $1,
       (select id from users where lower(handle) = lower($2)),
       (select id from users where lower(handle) = lower($3))
     )
     returning id`,
    [club.name, club.coachHandle, club.createdByHandle],
  );
  const clubId = inserted.rows[0]?.id;
  if (!clubId) {
    throw new Error("demo club insert returned no id");
  }
  for (const player of plan.playerRows) {
    await client.query(
      `insert into club_players (club_id, full_name, kibitz_id, rating, player_group)
       values ($1, $2, $3, $4, $5::player_group)`,
      [clubId, player.fullName, player.kibitzId, player.rating, player.group],
    );
  }
}

/**
 * Wipes arbiter-owned rows and refills one demo club: 3 seed users, 32 players,
 * ratings from PAWNS to ROOKS. Users outside {@link SEED_HANDLES} are left alone.
 */
export async function seedArbiterDemoClub(args: {
  pool: SeedPool;
  passwordHash?: string;
}): Promise<void> {
  await inTransaction(args.pool, async (client) => {
    const plan = buildSeedPlan(await readSnapshot(client));
    for (const statement of plan.deleteStatements) {
      const params = statement.includes("$1") ? [[...plan.userDeleteHandles]] : [];
      await client.query(statement, params);
    }
    await insertDemoRows(client, buildSeedPlan(EMPTY_SEED_INPUT), args.passwordHash);
  });
}

/**
 * Seeds the demo club only when the database has no clubs at all.
 * Used by the integration test suite against a fresh throwaway database.
 * @returns whether the demo club was created.
 */
export async function seedIfNoClubs(pool: SeedPool): Promise<boolean> {
  return inTransaction(pool, async (client) => {
    const existing = await client.query<{ count: string }>("select count(*) from clubs");
    if (Number(existing.rows[0]?.count ?? "0") > 0) {
      return false;
    }
    await insertDemoRows(client, buildSeedPlan(EMPTY_SEED_INPUT));
    return true;
  });
}
