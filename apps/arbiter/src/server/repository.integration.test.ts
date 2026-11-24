import { randomUUID } from "node:crypto";
import { createTestDatabase, type TestDatabaseHandle } from "@suite/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresArbiterRepository } from "./repository.js";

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

describe.skipIf(!adminUrl)("@suite/arbiter postgres repository", () => {
  let handle: TestDatabaseHandle;
  let repository: PostgresArbiterRepository;

  beforeAll(async () => {
    handle = await createTestDatabase(adminUrl as string);
    repository = new PostgresArbiterRepository(handle.db);
  });

  afterAll(async () => {
    await handle?.close();
  });

  it("scopes club listings to the coach and assistants", async () => {
    const adminId = await insertUser(handle, `admin_${randomUUID().slice(0, 8)}`, "admin");
    const coachA = await insertUser(handle, `coach_a_${randomUUID().slice(0, 8)}`, "coach");
    const coachB = await insertUser(handle, `coach_b_${randomUUID().slice(0, 8)}`, "coach");

    const club = await repository.createClub({
      name: "Scoped Club",
      coachUserId: coachA,
      createdByUserId: adminId,
    });

    const forCoachA = await repository.listClubsForUser(coachA);
    expect(forCoachA.map((item) => item.id)).toContain(club.id);
    expect((await repository.listClubsForUser(coachB)).map((item) => item.id)).not.toContain(
      club.id,
    );
  });

  it("rejects cross-club player updates and deletes", async () => {
    const adminId = await insertUser(handle, `admin_${randomUUID().slice(0, 8)}`, "admin");
    const coachA = await insertUser(handle, `coach_a_${randomUUID().slice(0, 8)}`, "coach");
    const coachB = await insertUser(handle, `coach_b_${randomUUID().slice(0, 8)}`, "coach");

    const clubA = await repository.createClub({
      name: "Club A",
      coachUserId: coachA,
      createdByUserId: adminId,
    });
    const clubB = await repository.createClub({
      name: "Club B",
      coachUserId: coachB,
      createdByUserId: adminId,
    });

    const player = await repository.createPlayer({
      clubId: clubA.id,
      fullName: "Player One",
      kibitzId: "p1",
      rating: 1200,
      group: "PAWNS",
    });

    expect(
      await repository.updatePlayer({
        clubId: clubB.id,
        playerId: player.id,
        fullName: "Hijacked",
        kibitzId: "p1",
        rating: 1200,
        group: "PAWNS",
      }),
    ).toBeNull();
    expect(await repository.deletePlayer(clubB.id, player.id)).toBe(false);
    expect(await repository.deletePlayer(clubA.id, player.id)).toBe(true);
  });

  it("deduplicates assistants and clears the assistant row when they become head coach", async () => {
    const adminId = await insertUser(handle, `admin_${randomUUID().slice(0, 8)}`, "admin");
    const coachA = await insertUser(handle, `coach_a_${randomUUID().slice(0, 8)}`, "coach");
    const coachB = await insertUser(handle, `coach_b_${randomUUID().slice(0, 8)}`, "coach");

    const club = await repository.createClub({
      name: "Assistant Club",
      coachUserId: coachA,
      createdByUserId: adminId,
    });

    expect(await repository.addAssistant(club.id, coachB)).toBe("added");
    expect(await repository.addAssistant(club.id, coachB)).toBe("already_assistant");

    const reassigned = await repository.updateClub({ clubId: club.id, coachUserId: coachB });
    expect(reassigned?.coachUserId).toBe(coachB);
    expect(reassigned?.assistants.some((assistant) => assistant.userId === coachB)).toBe(false);
  });

  it("exposes tokenVersion for session checks", async () => {
    const userId = await insertUser(handle, `coach_${randomUUID().slice(0, 8)}`, "coach");
    const record = await repository.findUserById(userId);
    expect(record).toMatchObject({ id: userId, role: "coach", tokenVersion: 0 });
  });
});
