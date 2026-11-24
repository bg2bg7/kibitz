import { randomUUID } from "node:crypto";
import { createTestDatabase, type TestDatabaseHandle } from "@suite/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresIdentityRepository } from "./repository.js";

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

describe.skipIf(!adminUrl)("@suite/id postgres repository", () => {
  let handle: TestDatabaseHandle;
  let repository: PostgresIdentityRepository;

  beforeAll(async () => {
    handle = await createTestDatabase(adminUrl as string);
    repository = new PostgresIdentityRepository(handle.db);
  });

  afterAll(async () => {
    await handle?.close();
  });

  it("redeems a single-use invite exactly once under concurrency", async () => {
    const adminId = await insertUser(handle, `admin_${randomUUID().slice(0, 8)}`, "admin");
    const invite = await repository.createInvite({
      createdByUserId: adminId,
      assignedRole: "student",
      maxUses: 1,
    });

    const [first, second] = await Promise.all([
      repository.redeemInviteAndCreateUser({
        inviteCode: invite.code,
        handle: `student_a_${randomUUID().slice(0, 8)}`,
        passwordHash: "x",
      }),
      repository.redeemInviteAndCreateUser({
        inviteCode: invite.code,
        handle: `student_b_${randomUUID().slice(0, 8)}`,
        passwordHash: "x",
      }),
    ]);

    const outcomes = [first, second];
    expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
    expect(
      outcomes.filter((outcome) => !outcome.ok && outcome.code === "invite_exhausted"),
    ).toHaveLength(1);

    const rows = await handle.pool.query<{ used_count: number }>(
      `select used_count from invites where code = $1`,
      [invite.code],
    );
    expect(rows.rows[0]?.used_count).toBe(1);
  });

  it("materializes one coach-student link on reciprocal intents and clears both intents", async () => {
    const coachId = await insertUser(handle, `coach_${randomUUID().slice(0, 8)}`, "coach");
    const studentId = await insertUser(handle, `student_${randomUUID().slice(0, 8)}`, "student");
    const coachHandle = `coach_x_${randomUUID().slice(0, 6)}`;
    const studentHandle = `student_x_${randomUUID().slice(0, 6)}`;
    await handle.pool.query(`update users set handle = $1 where id = $2`, [coachHandle, coachId]);
    await handle.pool.query(`update users set handle = $1 where id = $2`, [
      studentHandle,
      studentId,
    ]);

    await repository.submitDoubleBlindLinkIntent({
      initiatorUserId: coachId,
      initiatorHandle: coachHandle,
      targetHandle: studentHandle,
    });
    const second = await repository.submitDoubleBlindLinkIntent({
      initiatorUserId: studentId,
      initiatorHandle: studentHandle,
      targetHandle: coachHandle,
    });
    expect(second).toBe("active");

    const links = await handle.pool.query(
      `select 1 from coach_student_links where coach_user_id = $1 and student_user_id = $2`,
      [coachId, studentId],
    );
    expect(links.rowCount).toBe(1);

    const intents = await handle.pool.query(
      `select 1 from link_intents where initiator_user_id = $1 or initiator_user_id = $2`,
      [coachId, studentId],
    );
    expect(intents.rowCount).toBe(0);
  });

  it("revokes active links for both sides and bumps token versions", async () => {
    const coachId = await insertUser(handle, `coach_${randomUUID().slice(0, 8)}`, "coach");
    const studentId = await insertUser(handle, `student_${randomUUID().slice(0, 8)}`, "student");
    await handle.pool.query(
      `insert into coach_student_links (coach_user_id, student_user_id) values ($1, $2)`,
      [coachId, studentId],
    );

    expect(await repository.revokeActiveLink(coachId, studentId)).toBe(true);
    expect(await repository.listActiveLinks(coachId)).toHaveLength(0);
    expect(await repository.listActiveLinks(studentId)).toHaveLength(0);

    expect(await repository.bumpTokenVersion(coachId)).toBe(1);
    expect(await repository.bumpTokenVersion(coachId)).toBe(2);
    const row = await handle.pool.query<{ token_version: number }>(
      `select token_version from users where id = $1`,
      [coachId],
    );
    expect(row.rows[0]?.token_version).toBe(2);
  });

  it("validates program membership and existence", async () => {
    const userId = await insertUser(handle, `student_${randomUUID().slice(0, 8)}`, "student");
    const programId = randomUUID();
    await handle.pool.query(`insert into programs (id, name, owner_user_id) values ($1, 'P', $2)`, [
      programId,
      userId,
    ]);
    await handle.pool.query(
      `insert into program_memberships (program_id, user_id, role) values ($1, $2, 'student')`,
      [programId, userId],
    );

    expect(await repository.programExists(programId)).toBe(true);
    expect(await repository.programExists(randomUUID())).toBe(false);
    expect(await repository.findProgramMembership(userId, programId)).toMatchObject({
      programId,
      userId,
      role: "student",
    });
    expect(await repository.findProgramMembership(userId, randomUUID())).toBeNull();
  });
});
