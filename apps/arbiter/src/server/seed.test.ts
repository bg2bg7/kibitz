import { describe, expect, it } from "vitest";
import {
  DEMO_ROSTER,
  SEED_HANDLES,
  USER_UPSERT_SQL,
  buildSeedPlan,
  type SeedPlanInput,
} from "./seed.js";

const LIVE_DB_SNAPSHOT: SeedPlanInput = {
  clubs: [{ id: "club-alpha", name: "Alpha" }],
  clubPlayers: [
    { id: "player-ada", clubId: "club-alpha", fullName: "Ada Lovelace" },
    { id: "player-grace", clubId: "club-alpha", fullName: "Grace Hopper" },
  ],
  users: [
    { id: "user-admin", handle: "admin" },
    { id: "user-coach-alice", handle: "coach_alice" },
    { id: "user-coach-bob", handle: "coach_bob" },
    { id: "user-coach-amy", handle: "coach_amy" },
    { id: "user-student-sam", handle: "student_sam" },
  ],
};

const EMPTY_DB_SNAPSHOT: SeedPlanInput = { clubs: [], clubPlayers: [], users: [] };

function normalize(statement: string): string {
  return statement.replace(/\s+/g, " ").trim().toLowerCase();
}

describe("arbiter demo seed plan", () => {
  it("demo roster has 32 players starting from pawns and ending with rooks", () => {
    expect(DEMO_ROSTER).toHaveLength(32);
    expect(DEMO_ROSTER[0]?.group).toBe("PAWNS");
    expect(DEMO_ROSTER[DEMO_ROSTER.length - 1]?.group).toBe("ROOKS");

    const ratings = DEMO_ROSTER.map((player) => player.rating);
    for (let index = 1; index < ratings.length; index += 1) {
      expect(ratings[index]!).toBeGreaterThan(ratings[index - 1]!);
    }
    expect(Math.max(...ratings)).toBeGreaterThanOrEqual(2000);

    for (const group of ["PAWNS", "KNIGHTS", "BISHOPS", "ROOKS"] as const) {
      expect(DEMO_ROSTER.filter((player) => player.group === group)).toHaveLength(8);
    }
  });

  it("buildSeedPlan deletes the existing club and keeps unrelated rows", () => {
    const plan = buildSeedPlan(LIVE_DB_SNAPSHOT);
    const deletes = plan.deleteStatements.map(normalize);

    expect(deletes).toEqual(
      expect.arrayContaining([
        "delete from rating_games",
        "delete from club_players",
        "delete from club_assistants",
        "delete from clubs",
      ]),
    );

    const tableOrder = ["rating_games", "club_players", "club_assistants", "clubs"].map((table) =>
      deletes.indexOf(`delete from ${table}`),
    );
    expect(tableOrder).toEqual([...tableOrder].sort((left, right) => left - right));

    const userDeletes = deletes.filter((statement) => statement.includes("users"));
    expect(userDeletes).toHaveLength(1);
    expect(userDeletes[0]).toContain("where");
    expect(userDeletes[0]).toContain("lower(handle) = any($1::text[])");
    expect(plan.userDeleteHandles).toEqual([...SEED_HANDLES]);

    const joined = deletes.join("\n");
    for (const untouched of ["student_sam", "coach_bob", "coach_amy"]) {
      expect(joined).not.toContain(untouched);
    }
  });

  it("buildSeedPlan emits duplicate-safe user inserts and the demo club", () => {
    const plan = buildSeedPlan(EMPTY_DB_SNAPSHOT);

    expect(USER_UPSERT_SQL).toContain("$1");
    expect(USER_UPSERT_SQL).toContain("$2");
    expect(USER_UPSERT_SQL).toContain("$3");
    expect(normalize(USER_UPSERT_SQL)).toContain("on conflict (lower(handle)) do nothing");
    for (const insert of plan.userInserts) {
      expect(insert.passwordHash).toMatch(/^\$2[aby]\$12\$/);
    }
    expect(plan.userInserts.map((insert) => [insert.handle, insert.role])).toEqual([
      ["admin", "admin"],
      ["coach_alice", "coach"],
      ["mod_mary", "moderator"],
    ]);

    expect(plan.clubInsert).toEqual({
      name: "Kibitz Demo Chess Club",
      coachHandle: "coach_alice",
      createdByHandle: "admin",
    });
    expect(buildSeedPlan(LIVE_DB_SNAPSHOT).clubInsert).toBeNull();
  });

  it("buildSeedPlan emits 32 player inserts across all four groups", () => {
    const plan = buildSeedPlan(EMPTY_DB_SNAPSHOT);

    expect(plan.playerRows).toHaveLength(32);
    for (const group of ["PAWNS", "KNIGHTS", "BISHOPS", "ROOKS"] as const) {
      expect(plan.playerRows.filter((row) => row.group === group)).toHaveLength(8);
    }
    expect(new Set(plan.playerRows.map((row) => row.kibitzId)).size).toBe(32);
    for (const row of plan.playerRows) {
      expect(row.kibitzId).toBe(row.kibitzId.toLowerCase());
      expect(row.kibitzId.length).toBeGreaterThan(0);
      expect(row.rating).not.toBeNull();
    }
  });

  it("buildSeedPlan is deterministic", () => {
    expect(buildSeedPlan(LIVE_DB_SNAPSHOT)).toEqual(buildSeedPlan(LIVE_DB_SNAPSHOT));
  });
});
