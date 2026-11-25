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

async function insertTournament(
  handle: TestDatabaseHandle,
  organizerUserId: string,
  title: string,
  status: "scheduled" | "active" | "finished",
): Promise<string> {
  const id = randomUUID();
  await handle.pool.query(
    `insert into tournaments (id, organizer_user_id, title, time_control, status)
     values ($1, $2, $3, $4::jsonb, $5)`,
    [id, organizerUserId, title, JSON.stringify({ initialMs: 300000, incrementMs: 0 }), status],
  );
  return id;
}

async function insertTournamentGame(
  handle: TestDatabaseHandle,
  tournamentId: string,
  round: number,
  whiteUserId: string | null,
  blackUserId: string | null,
  result: string,
): Promise<string> {
  const id = randomUUID();
  await handle.pool.query(
    `insert into tournament_games (id, tournament_id, round, white_user_id, black_user_id, result, started_at)
     values ($1, $2, $3, $4, $5, $6, now())`,
    [id, tournamentId, round, whiteUserId, blackUserId, result],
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

  it("persists a free-play batch and the new ratings together", async () => {
    const adminId = await insertUser(handle, `admin_${randomUUID().slice(0, 8)}`, "admin");
    const coachId = await insertUser(handle, `coach_${randomUUID().slice(0, 8)}`, "coach");
    const club = await repository.createClub({
      name: "Rating Club",
      coachUserId: coachId,
      createdByUserId: adminId,
    });
    const ada = await repository.createPlayer({
      clubId: club.id,
      fullName: "Ada Lovelace",
      kibitzId: "ada",
      rating: 1500,
      group: "KNIGHTS",
    });
    const bob = await repository.createPlayer({
      clubId: club.id,
      fullName: "Bob Brass",
      kibitzId: "bob",
      rating: null,
      group: "PAWNS",
    });

    const rated = await repository.rateGames({
      clubId: club.id,
      source: "free_play",
      initialRating: 1200,
      kFactor: 20,
      games: [{ whitePlayerId: ada.id, blackPlayerId: bob.id, result: "1-0" }],
    });
    expect(rated.ok).toBe(true);
    if (!rated.ok) return;
    expect(rated.players).toEqual([
      { playerId: ada.id, ratingBefore: 1500, ratingAfter: 1503 },
      { playerId: bob.id, ratingBefore: null, ratingAfter: 1197 },
    ]);

    const reloaded = await repository.getClub(club.id);
    expect(reloaded?.players.find((player) => player.id === ada.id)?.rating).toBe(1503);
    expect(reloaded?.players.find((player) => player.id === bob.id)?.rating).toBe(1197);

    const stored = await repository.listRatingGames(club.id);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      id: rated.games[0]?.id,
      clubId: club.id,
      source: "free_play",
      sourceRef: null,
      sequence: 1,
      whiteName: "Ada Lovelace",
      blackName: "Bob Brass",
      whiteRatingAfter: 1503,
      blackRatingAfter: 1197,
      result: "1-0",
    });
    expect(typeof stored[0]?.createdAt).toBe("string");

    const outsider = await repository.rateGames({
      clubId: club.id,
      source: "free_play",
      initialRating: 1200,
      kFactor: 20,
      games: [{ whitePlayerId: ada.id, blackPlayerId: randomUUID(), result: "1-0" }],
    });
    expect(outsider).toEqual({
      ok: false,
      error: "unknown_players",
      playerIds: expect.any(Array),
    });
  });

  it("skips Hall source refs that were already rated", async () => {
    const adminId = await insertUser(handle, `admin_${randomUUID().slice(0, 8)}`, "admin");
    const coachId = await insertUser(handle, `coach_${randomUUID().slice(0, 8)}`, "coach");
    const club = await repository.createClub({
      name: "Hall Rating Club",
      coachUserId: coachId,
      createdByUserId: adminId,
    });
    const ada = await repository.createPlayer({
      clubId: club.id,
      fullName: "Ada Lovelace",
      kibitzId: "ada",
      rating: 1500,
      group: "KNIGHTS",
    });
    const bob = await repository.createPlayer({
      clubId: club.id,
      fullName: "Bob Brass",
      kibitzId: "bob",
      rating: 1500,
      group: "PAWNS",
    });
    const games = [
      {
        whitePlayerId: ada.id,
        blackPlayerId: bob.id,
        result: "1-0" as const,
        sourceRef: randomUUID(),
      },
    ];

    const first = await repository.rateGames({
      clubId: club.id,
      source: "hall",
      initialRating: 1200,
      kFactor: 20,
      games,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.skipped).toBe(0);

    const second = await repository.rateGames({
      clubId: club.id,
      source: "hall",
      initialRating: 1200,
      kFactor: 20,
      games,
    });
    expect(second).toEqual({ ok: true, games: [], players: [], skipped: 1 });
    expect(await repository.listRatingGames(club.id)).toHaveLength(1);
  });

  it("reads Hall tournaments and scopes them to tournaments the roster played", async () => {
    const adminId = await insertUser(handle, `admin_${randomUUID().slice(0, 8)}`, "admin");
    const coachId = await insertUser(handle, `coach_${randomUUID().slice(0, 8)}`, "coach");
    const suffix = randomUUID().slice(0, 8);
    const club = await repository.createClub({
      name: "Hall Reader Club",
      coachUserId: coachId,
      createdByUserId: adminId,
    });
    const adaUser = await insertUser(handle, `ada_${suffix}`, "student");
    const outsiderUser = await insertUser(handle, `outsider_${suffix}`, "student");
    await repository.createPlayer({
      clubId: club.id,
      fullName: "Ada Lovelace",
      kibitzId: ` ADA_${suffix} `,
      rating: 1500,
      group: "KNIGHTS",
    });

    const played = await insertTournament(handle, coachId, `Played ${suffix}`, "finished");
    await insertTournamentGame(handle, played, 1, adaUser, outsiderUser, "1-0");
    const unrelated = await insertTournament(handle, coachId, `Unrelated ${suffix}`, "finished");
    await insertTournamentGame(handle, unrelated, 1, outsiderUser, outsiderUser, "0-1");
    const scheduled = await insertTournament(handle, coachId, `Scheduled ${suffix}`, "scheduled");
    await insertTournamentGame(handle, scheduled, 1, adaUser, outsiderUser, "1-0");

    const tournament = await repository.getHallTournamentForClub(club.id, played);
    expect(tournament).toMatchObject({ id: played, title: `Played ${suffix}`, status: "finished" });
    expect(tournament?.games).toHaveLength(1);
    expect(tournament?.games[0]).toMatchObject({
      round: 1,
      whiteHandle: `ada_${suffix}`,
      blackHandle: `outsider_${suffix}`,
      result: "1-0",
    });
    expect(await repository.getHallTournamentForClub(club.id, randomUUID())).toBeNull();

    const scoped = await repository.listHallTournamentsForClub(club.id);
    expect(scoped.map((entry) => entry.id)).toEqual([played]);
  });
});
