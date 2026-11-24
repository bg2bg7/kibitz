import { randomUUID } from "node:crypto";
import { createTestDatabase, type TestDatabaseHandle } from "@suite/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresHallRepository } from "./repository.js";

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

describe.skipIf(!adminUrl)("@suite/hall postgres repository", () => {
  let handle: TestDatabaseHandle;
  let repository: PostgresHallRepository;

  beforeAll(async () => {
    handle = await createTestDatabase(adminUrl as string);
    repository = new PostgresHallRepository(handle.db);
  });

  afterAll(async () => {
    await handle?.close();
  });

  it("authorizes games only for their players and lists games with handles", async () => {
    const organizerId = await insertUser(handle, `coach_${randomUUID().slice(0, 8)}`, "coach");
    const whiteId = await insertUser(handle, `white_${randomUUID().slice(0, 8)}`, "student");
    const blackId = await insertUser(handle, `black_${randomUUID().slice(0, 8)}`, "student");
    const outsiderId = await insertUser(handle, `outsider_${randomUUID().slice(0, 8)}`, "student");

    const tournamentId = randomUUID();
    await handle.pool.query(
      `insert into tournaments (id, organizer_user_id, title, time_control, status)
       values ($1, $2, 'Integration Open', '{"initialMs":300000,"incrementMs":2000}'::jsonb, 'active')`,
      [tournamentId, organizerId],
    );
    const gameId = randomUUID();
    await handle.pool.query(
      `insert into tournament_games (id, tournament_id, round, white_user_id, black_user_id, result)
       values ($1, $2, 1, $3, $4, '*')`,
      [gameId, tournamentId, whiteId, blackId],
    );

    expect(await repository.getGameForPlayer(gameId, whiteId)).toMatchObject({
      id: gameId,
      tournamentId,
      tournamentStatus: "active",
    });
    expect(await repository.getGameForPlayer(gameId, blackId)).not.toBeNull();
    expect(await repository.getGameForPlayer(gameId, outsiderId)).toBeNull();
    expect(await repository.getGameForPlayer(randomUUID(), whiteId)).toBeNull();

    const whiteGames = await repository.listGamesForUser(whiteId);
    expect(whiteGames).toHaveLength(1);
    expect(whiteGames[0]).toMatchObject({
      gameId,
      tournamentId,
      tournamentTitle: "Integration Open",
      round: 1,
      result: "*",
      status: "active",
    });
    expect(whiteGames[0]?.whiteHandle).toBeTruthy();
    expect(whiteGames[0]?.blackHandle).toBeTruthy();

    expect(await repository.listGamesForUser(outsiderId)).toHaveLength(0);
  });

  it("exposes tokenVersion for session checks", async () => {
    const userId = await insertUser(handle, `coach_${randomUUID().slice(0, 8)}`, "coach");
    expect(await repository.findUserById(userId)).toMatchObject({
      id: userId,
      role: "coach",
      tokenVersion: 0,
    });
  });
});
