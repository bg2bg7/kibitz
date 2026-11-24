import { randomUUID } from "node:crypto";
import { createTestDatabase, type TestDatabaseHandle } from "@suite/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresStudyRepository } from "./repository.js";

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

describe.skipIf(!adminUrl)("@suite/lecture postgres repository", () => {
  let handle: TestDatabaseHandle;
  let repository: PostgresStudyRepository;

  beforeAll(async () => {
    handle = await createTestDatabase(adminUrl as string);
    repository = new PostgresStudyRepository(handle.db);
  });

  afterAll(async () => {
    await handle?.close();
  });

  it("creates, reads, updates, and deletes studies with the owner join", async () => {
    const coachId = await insertUser(handle, `coach_${randomUUID().slice(0, 8)}`, "coach");
    const created = await repository.createStudy({
      ownerUserId: coachId,
      ownerHandle: "ignored_handle",
      ownerRole: "coach",
      title: "Repository Study",
      description: "desc",
      tags: ["openings"],
      pgnaObjectKey: "studies/x.pgna",
      visibility: "private",
      moderationStatus: "pending",
    });

    const read = await repository.getStudyById(created.id);
    expect(read).toMatchObject({ id: created.id, ownerUserId: coachId, title: "Repository Study" });
    expect(read?.ownerHandle).toMatch(/^coach_/);
    expect(read?.ownerRole).toBe("coach");

    const listed = await repository.listAllStudies();
    expect(listed.some((study) => study.id === created.id)).toBe(true);

    const updated = await repository.updateStudy(created.id, {
      tags: ["tactics"],
      visibility: "public_moderated",
      moderationStatus: "approved",
    });
    expect(updated).toMatchObject({
      tags: ["tactics"],
      visibility: "public_moderated",
      moderationStatus: "approved",
    });

    const deleted = await repository.deleteStudy(created.id);
    expect(deleted?.id).toBe(created.id);
    expect(await repository.getStudyById(created.id)).toBeNull();
  });

  it("limits listAllStudies and scopes viewer access context", async () => {
    const coachId = await insertUser(handle, `coach_${randomUUID().slice(0, 8)}`, "coach");
    const studentId = await insertUser(handle, `student_${randomUUID().slice(0, 8)}`, "student");
    const otherStudentId = await insertUser(
      handle,
      `student_${randomUUID().slice(0, 8)}`,
      "student",
    );
    const programId = randomUUID();
    await handle.pool.query(`insert into programs (id, name, owner_user_id) values ($1, 'P', $2)`, [
      programId,
      coachId,
    ]);
    await handle.pool.query(
      `insert into coach_student_links (coach_user_id, student_user_id) values ($1, $2)`,
      [coachId, studentId],
    );
    await handle.pool.query(
      `insert into program_memberships (program_id, user_id, role) values ($1, $2, 'student')`,
      [programId, studentId],
    );

    for (let index = 0; index < 3; index++) {
      await repository.createStudy({
        ownerUserId: coachId,
        ownerHandle: "coach",
        ownerRole: "coach",
        title: `Study ${index}`,
        description: "",
        tags: [],
        pgnaObjectKey: `studies/${index}.pgna`,
        visibility: "private",
        moderationStatus: "pending",
      });
    }

    expect((await repository.listAllStudies(2)).length).toBe(2);

    const context = await repository.getViewerAccessContext(studentId);
    expect(context.coachLinks).toHaveLength(1);
    expect(context.programMemberships).toHaveLength(1);

    const otherContext = await repository.getViewerAccessContext(otherStudentId);
    expect(otherContext.coachLinks).toHaveLength(0);
    expect(otherContext.programMemberships).toHaveLength(0);
  });

  it("reports program existence for upload scoping", async () => {
    const ownerId = await insertUser(handle, `coach_${randomUUID().slice(0, 8)}`, "coach");
    const programId = randomUUID();
    await handle.pool.query(`insert into programs (id, name, owner_user_id) values ($1, 'P2', $2)`, [
      programId,
      ownerId,
    ]);
    expect(await repository.programExists(programId)).toBe(true);
    expect(await repository.programExists(randomUUID())).toBe(false);
  });
});
