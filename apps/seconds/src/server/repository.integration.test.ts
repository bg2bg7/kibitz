import { randomUUID } from "node:crypto";
import { createTestDatabase, type TestDatabaseHandle } from "@suite/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresAssignmentRepository } from "./repository.js";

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

describe.skipIf(!adminUrl)("@suite/seconds postgres repository", () => {
  let handle: TestDatabaseHandle;
  let repository: PostgresAssignmentRepository;

  beforeAll(async () => {
    handle = await createTestDatabase(adminUrl as string);
    repository = new PostgresAssignmentRepository(handle.db);
  });

  afterAll(async () => {
    await handle?.close();
  });

  it("lists only the student's assignments with coach handle and study title", async () => {
    const coachId = await insertUser(handle, `coach_${randomUUID().slice(0, 8)}`, "coach");
    const studentId = await insertUser(handle, `student_${randomUUID().slice(0, 8)}`, "student");
    const otherId = await insertUser(handle, `student_${randomUUID().slice(0, 8)}`, "student");
    const studyId = randomUUID();
    const otherStudyId = randomUUID();

    await handle.pool.query(
      `insert into studies (id, owner_user_id, title, pgna_object_key) values ($1, $2, 'Workbook A', 'a.pgna'), ($3, $2, 'Workbook B', 'b.pgna')`,
      [studyId, coachId, otherStudyId],
    );
    await handle.pool.query(
      `insert into assignments (coach_user_id, student_user_id, study_id) values ($1, $2, $3), ($1, $4, $5)`,
      [coachId, studentId, studyId, otherId, otherStudyId],
    );

    const records = await repository.listAssignmentsForStudent(studentId);
    expect(records.map((record) => record.title)).toEqual(["Workbook A"]);
    expect(records[0]?.coachHandle).toMatch(/^coach_/);
    expect(records[0]?.studentUserId).toBe(studentId);

    const user = await repository.findUserById(studentId);
    expect(user).toMatchObject({ id: studentId, role: "student", tokenVersion: 0 });
  });

  it("cascades assignments when the study is deleted", async () => {
    const coachId = await insertUser(handle, `coach_${randomUUID().slice(0, 8)}`, "coach");
    const studentId = await insertUser(handle, `student_${randomUUID().slice(0, 8)}`, "student");
    const studyId = randomUUID();
    await handle.pool.query(
      `insert into studies (id, owner_user_id, title, pgna_object_key) values ($1, $2, 'Cascade Workbook', 'c.pgna')`,
      [studyId, coachId],
    );
    await handle.pool.query(
      `insert into assignments (coach_user_id, student_user_id, study_id) values ($1, $2, $3)`,
      [coachId, studentId, studyId],
    );

    await handle.pool.query(`delete from studies where id = $1`, [studyId]);
    expect(await repository.listAssignmentsForStudent(studentId)).toHaveLength(0);
  });
});
