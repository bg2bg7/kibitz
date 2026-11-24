import { randomUUID } from "node:crypto";
import { createTestDatabase, type TestDatabaseHandle } from "@suite/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresPraxisRepository } from "./repository.js";

const adminUrl = process.env["TEST_DATABASE_URL"];
const CONFIG = {
  timeLimitSeconds: 45,
  orientation: "black" as const,
  piecesVisible: false,
  helperMarkers: true,
};

async function insertUser(
  handle: TestDatabaseHandle,
  role: "admin" | "moderator" | "coach" | "student",
): Promise<{ id: string; handle: string }> {
  const id = randomUUID();
  const handleName = `${role}_${randomUUID().slice(0, 8)}`;
  await handle.pool.query(
    `insert into users (id, handle, password_hash, role) values ($1, $2, 'x', $3)`,
    [id, handleName, role],
  );
  return { id, handle: handleName };
}

describe.skipIf(!adminUrl)("@suite/praxis postgres repository", () => {
  let handle: TestDatabaseHandle;
  let repository: PostgresPraxisRepository;

  beforeAll(async () => {
    handle = await createTestDatabase(adminUrl as string);
    repository = new PostgresPraxisRepository(handle.db);
  });

  afterAll(async () => {
    await handle?.close();
  });

  async function seedPair() {
    const coach = await insertUser(handle, "coach");
    const student = await insertUser(handle, "student");
    await handle.pool.query(
      `insert into coach_student_links (coach_user_id, student_user_id) values ($1, $2)`,
      [coach.id, student.id],
    );
    return { coach, student };
  }

  it("finds only active linked students", async () => {
    const { coach, student } = await seedPair();
    const unlinked = await insertUser(handle, "student");

    expect(await repository.findLinkedStudent(coach.id, student.id)).toEqual({
      id: student.id,
      handle: student.handle,
    });
    expect(await repository.findLinkedStudent(coach.id, unlinked.id)).toBeNull();

    const linked = await repository.listLinkedStudents(coach.id);
    expect(linked.map((row) => row.id)).toEqual([student.id]);

    await handle.pool.query(
      `update coach_student_links set revoked_at = now() where coach_user_id = $1 and student_user_id = $2`,
      [coach.id, student.id],
    );
    expect(await repository.findLinkedStudent(coach.id, student.id)).toBeNull();
  });

  it("creates assignments and lists them for the student with the coach handle", async () => {
    const { coach, student } = await seedPair();

    const created = await repository.createAssignment({
      coachUserId: coach.id,
      coachHandle: coach.handle,
      studentUserId: student.id,
      studentHandle: student.handle,
      config: CONFIG,
    });

    const records = await repository.listAssignmentsForStudent(student.id);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      id: created.id,
      ...CONFIG,
      coachHandle: coach.handle,
      studentUserId: student.id,
      completedAt: null,
      bestScore: null,
    });

    const coachRecords = await repository.listAssignmentsForCoach(coach.id);
    expect(coachRecords[0]).toMatchObject({
      id: created.id,
      studentHandle: student.handle,
      ...CONFIG,
    });
  });

  it("completes the assignment and reports the best score from attempts", async () => {
    const { coach, student } = await seedPair();
    const assignment = await repository.createAssignment({
      coachUserId: coach.id,
      coachHandle: coach.handle,
      studentUserId: student.id,
      studentHandle: student.handle,
      config: CONFIG,
    });

    const first = await repository.recordAttempt({
      userId: student.id,
      assignmentId: assignment.id,
      score: 4,
      mistakes: 2,
      config: CONFIG,
    });
    expect(first.createdAt).toEqual(expect.any(String));

    let records = await repository.listAssignmentsForStudent(student.id);
    expect(records[0]?.completedAt).toEqual(expect.any(String));
    expect(records[0]?.bestScore).toBe(4);
    const completedAt = records[0]?.completedAt;

    await repository.recordAttempt({
      userId: student.id,
      assignmentId: assignment.id,
      score: 8,
      mistakes: 1,
      config: CONFIG,
    });

    records = await repository.listAssignmentsForStudent(student.id);
    expect(records[0]?.bestScore).toBe(8);
    expect(records[0]?.completedAt).toBe(completedAt);
  });

  it("lists user attempts newest first and detaches them when the assignment is deleted", async () => {
    const { coach, student } = await seedPair();
    const assignment = await repository.createAssignment({
      coachUserId: coach.id,
      coachHandle: coach.handle,
      studentUserId: student.id,
      studentHandle: student.handle,
      config: CONFIG,
    });

    const attempt = await repository.recordAttempt({
      userId: student.id,
      assignmentId: assignment.id,
      score: 6,
      mistakes: 0,
      config: CONFIG,
    });

    const attempts = await repository.listAttemptsForUser(student.id, 10);
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({
      id: attempt.id,
      assignmentId: assignment.id,
      score: 6,
      mistakes: 0,
      ...CONFIG,
    });

    await handle.pool.query(`delete from praxis_assignments where id = $1`, [assignment.id]);

    const afterDelete = await repository.listAttemptsForUser(student.id, 10);
    expect(afterDelete).toHaveLength(1);
    expect(afterDelete[0]?.assignmentId).toBeNull();
  });
});
