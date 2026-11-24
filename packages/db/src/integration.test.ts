import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabaseHandle } from "./testing.js";

const adminUrl = process.env["TEST_DATABASE_URL"];

async function insertUser(
  handle: TestDatabaseHandle,
  handleName: string,
  role: "admin" | "moderator" | "coach" | "student",
): Promise<string> {
  const id = randomUUID();
  await handle.pool.query(
    `insert into users (id, handle, password_hash, role) values ($1, $2, 'x', $3)`,
    [id, handleName, role],
  );
  return id;
}

describe.skipIf(!adminUrl)("@suite/db postgres integration", () => {
  let handle: TestDatabaseHandle;

  beforeAll(async () => {
    handle = await createTestDatabase(adminUrl as string);
  });

  afterAll(async () => {
    await handle?.close();
  });

  it("applies migrations creating the core tables", async () => {
    const result = await handle.pool.query<{ table_name: string }>(
      `select table_name from information_schema.tables where table_schema = 'public'`,
    );
    const names = result.rows.map((row) => row.table_name);
    for (const expected of ["users", "studies", "tournaments", "clubs", "assignments"]) {
      expect(names).toContain(expected);
    }
  });

  it("enforces case-insensitive unique handles", async () => {
    const id = randomUUID();
    await handle.pool.query(
      `insert into users (id, handle, password_hash, role) values ($1, 'Alice', 'x', 'student')`,
      [id],
    );
    await expect(
      handle.pool.query(
        `insert into users (id, handle, password_hash, role) values ($1, 'alice', 'x', 'student')`,
        [randomUUID()],
      ),
    ).rejects.toMatchObject({ code: "23505" });
  });

  it("cascades club assistants and players when a club is deleted", async () => {
    const coachId = await insertUser(handle, `coach_${randomUUID().slice(0, 8)}`, "coach");
    const adminId = await insertUser(handle, `admin_${randomUUID().slice(0, 8)}`, "admin");
    const clubId = randomUUID();
    await handle.pool.query(
      `insert into clubs (id, name, coach_user_id, created_by_user_id) values ($1, 'Cascade Club', $2, $3)`,
      [clubId, coachId, adminId],
    );
    await handle.pool.query(
      `insert into club_assistants (club_id, user_id) values ($1, $2)`,
      [clubId, adminId],
    );
    await handle.pool.query(
      `insert into club_players (club_id, full_name) values ($1, 'Player One')`,
      [clubId],
    );

    await handle.pool.query(`delete from clubs where id = $1`, [clubId]);

    const assistants = await handle.pool.query(
      `select 1 from club_assistants where club_id = $1`,
      [clubId],
    );
    const players = await handle.pool.query(`select 1 from club_players where club_id = $1`, [
      clubId,
    ]);
    expect(assistants.rowCount).toBe(0);
    expect(players.rowCount).toBe(0);
  });

  it("restricts deleting a user who is a club head coach", async () => {
    const coachId = await insertUser(handle, `coach_${randomUUID().slice(0, 8)}`, "coach");
    const adminId = await insertUser(handle, `admin_${randomUUID().slice(0, 8)}`, "admin");
    await handle.pool.query(
      `insert into clubs (id, name, coach_user_id, created_by_user_id) values ($1, 'Restrict Club', $2, $3)`,
      [randomUUID(), coachId, adminId],
    );

    await expect(handle.pool.query(`delete from users where id = $1`, [coachId])).rejects.toMatchObject(
      { code: "23503" },
    );
  });

  it("cascades assignments when a study is deleted", async () => {
    const coachId = await insertUser(handle, `coach_${randomUUID().slice(0, 8)}`, "coach");
    const studentId = await insertUser(handle, `student_${randomUUID().slice(0, 8)}`, "student");
    const studyId = randomUUID();
    await handle.pool.query(
      `insert into studies (id, owner_user_id, title, pgna_object_key) values ($1, $2, 'Cascade Study', 'studies/x.pgna')`,
      [studyId, coachId],
    );
    await handle.pool.query(
      `insert into assignments (coach_user_id, student_user_id, study_id) values ($1, $2, $3)`,
      [coachId, studentId, studyId],
    );

    await handle.pool.query(`delete from studies where id = $1`, [studyId]);

    const remaining = await handle.pool.query(`select 1 from assignments where study_id = $1`, [
      studyId,
    ]);
    expect(remaining.rowCount).toBe(0);
  });
});
