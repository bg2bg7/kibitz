import { resolveAuthConfig, signSessionToken } from "@suite/auth-core";
import type { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { Club, Player, Viewer } from "../shared/arbiter.js";
import type { RatingBatchResponse } from "../shared/ratings.js";
import { createArbiterApp } from "./app.js";
import { InMemoryArbiterRepository, type UserRecord } from "./repository.js";

const TEST_AUTH_CONFIG = resolveAuthConfig({
  AUTH_JWT_SECRET: "shared-cross-service-test-secret-over-32-bytes",
});

const PLAYER_INPUT = {
  fullName: "Ada Lovelace",
  kibitzId: "ada",
  rating: 2100,
  group: "KNIGHTS",
};

interface ClubsBody {
  viewer: Viewer;
  clubs: Club[];
}

interface ClubBody {
  club: Club;
}

interface PlayerBody {
  player: Player;
}

interface ErrorBody {
  error: string;
}

interface RequestOptions {
  user?: UserRecord;
  body?: unknown;
  origin?: string;
}

function setup() {
  const repository = new InMemoryArbiterRepository();
  const admin = repository.seedUser({ handle: "admin", role: "admin" });
  const coachAlice = repository.seedUser({ handle: "coach_alice", role: "coach" });
  const coachBob = repository.seedUser({ handle: "coach_bob", role: "coach" });
  const coachAmy = repository.seedUser({ handle: "coach_amy", role: "coach" });
  const modMary = repository.seedUser({ handle: "mod_mary", role: "moderator" });
  const studentSam = repository.seedUser({ handle: "student_sam", role: "student" });
  const app = createArbiterApp({
    repository,
    authConfig: TEST_AUTH_CONFIG,
    rateLimits: { enabled: false },
  });
  return { app, repository, admin, coachAlice, coachBob, coachAmy, modMary, studentSam };
}

async function cookieFor(user: UserRecord): Promise<string> {
  const { token } = await signSessionToken(
    { sub: user.id, handle: user.handle, role: user.role, programIds: [] },
    TEST_AUTH_CONFIG,
  );
  return `kibitz_session=${token}`;
}

async function call(
  app: Hono,
  method: string,
  path: string,
  options: RequestOptions = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.user) headers["cookie"] = await cookieFor(options.user);
  if (options.body !== undefined) headers["content-type"] = "application/json";
  headers["origin"] = options.origin ?? "http://localhost:5175";

  return app.request(path, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

async function createAlpha(app: Hono, admin: UserRecord): Promise<Club> {
  return createClub(app, admin, "Alpha", "coach_alice");
}

async function createClub(
  app: Hono,
  admin: UserRecord,
  name: string,
  coachHandle: string,
): Promise<Club> {
  const response = await call(app, "POST", "/api/clubs", {
    user: admin,
    body: { name, coachHandle },
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as ClubBody).club;
}

async function listClubs(app: Hono, user: UserRecord): Promise<Club[]> {
  const response = await call(app, "GET", "/api/clubs", { user });
  expect(response.status).toBe(200);
  return ((await response.json()) as ClubsBody).clubs;
}

describe("@suite/arbiter server", () => {
  it("exposes /health", async () => {
    const { app } = setup();
    const response = await app.request("/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok", service: "arbiter" });
  });

  it("requires a Kibitz ID session and refuses student accounts", async () => {
    const { app, studentSam } = setup();

    const anonymous = await call(app, "GET", "/api/clubs");
    expect(anonymous.status).toBe(401);
    expect(((await anonymous.json()) as ErrorBody).error).toBe(
      "Sign in with Kibitz ID to use Arbiter.",
    );

    const student = await call(app, "GET", "/api/clubs", { user: studentSam });
    expect(student.status).toBe(403);
    expect(((await student.json()) as ErrorBody).error).toBe(
      "Arbiter is not available to student accounts.",
    );
  });

  it("lets only admins create clubs and validates the assigned coach", async () => {
    const { app, admin, coachAlice, studentSam } = setup();

    const coachAttempt = await call(app, "POST", "/api/clubs", {
      user: coachAlice,
      body: { name: "Alpha", coachHandle: "coach_alice" },
    });
    expect(coachAttempt.status).toBe(403);
    expect(((await coachAttempt.json()) as ErrorBody).error).toBe("Only admins can manage clubs.");

    const unknownHandle = await call(app, "POST", "/api/clubs", {
      user: admin,
      body: { name: "Alpha", coachHandle: "coach_nobody" },
    });
    expect(unknownHandle.status).toBe(404);
    expect(((await unknownHandle.json()) as ErrorBody).error).toBe("No account with that handle.");

    const studentCoach = await call(app, "POST", "/api/clubs", {
      user: admin,
      body: { name: "Alpha", coachHandle: studentSam.handle },
    });
    expect(studentCoach.status).toBe(400);
    expect(((await studentCoach.json()) as ErrorBody).error).toBe(
      "The assigned coach must have the coach role.",
    );

    const created = await call(app, "POST", "/api/clubs", {
      user: admin,
      body: { name: "Alpha", coachHandle: "coach_alice" },
    });
    expect(created.status).toBe(201);
    const club = ((await created.json()) as ClubBody).club;
    expect(club.name).toBe("Alpha");
    expect(club.coachHandle).toBe("coach_alice");
    expect(club.access).toBe("admin");
    expect(club.coachUserId).toBe(coachAlice.id);
    expect(club.players).toEqual([]);
  });

  it("scopes club lists to the head coach and hides clubs from other coaches", async () => {
    const { app, admin, coachAlice, coachBob } = setup();
    await createAlpha(app, admin);

    const aliceView = await call(app, "GET", "/api/clubs", { user: coachAlice });
    expect(aliceView.status).toBe(200);
    const aliceBody = (await aliceView.json()) as ClubsBody;
    expect(aliceBody.viewer.handle).toBe("coach_alice");
    expect(aliceBody.clubs.map((club) => club.name)).toEqual(["Alpha"]);
    expect(aliceBody.clubs[0]?.access).toBe("coach");

    expect(await listClubs(app, coachBob)).toEqual([]);
  });

  it("adds read-only assistants with non-student roles", async () => {
    const { app, admin, coachAlice, coachAmy, modMary, studentSam } = setup();
    const club = await createAlpha(app, admin);

    const added = await call(app, "POST", `/api/clubs/${club.id}/assistants`, {
      user: admin,
      body: { handle: "coach_amy" },
    });
    expect(added.status).toBe(200);
    const addedClub = ((await added.json()) as ClubBody).club;
    expect(addedClub.assistants).toEqual([{ userId: coachAmy.id, handle: "coach_amy" }]);

    const amyView = await call(app, "GET", "/api/clubs", { user: coachAmy });
    const amyBody = (await amyView.json()) as ClubsBody;
    expect(amyBody.clubs[0]?.access).toBe("assistant");

    const duplicate = await call(app, "POST", `/api/clubs/${club.id}/assistants`, {
      user: admin,
      body: { handle: "coach_amy" },
    });
    expect(duplicate.status).toBe(409);
    expect(((await duplicate.json()) as ErrorBody).error).toBe(
      "That account is already an assistant for this club.",
    );

    const headCoach = await call(app, "POST", `/api/clubs/${club.id}/assistants`, {
      user: admin,
      body: { handle: coachAlice.handle },
    });
    expect(headCoach.status).toBe(400);
    expect(((await headCoach.json()) as ErrorBody).error).toBe(
      "The head coach cannot also be an assistant.",
    );

    const student = await call(app, "POST", `/api/clubs/${club.id}/assistants`, {
      user: admin,
      body: { handle: studentSam.handle },
    });
    expect(student.status).toBe(400);
    expect(((await student.json()) as ErrorBody).error).toBe(
      "Assistants must be non-student accounts.",
    );

    const moderator = await call(app, "POST", `/api/clubs/${club.id}/assistants`, {
      user: admin,
      body: { handle: "mod_mary" },
    });
    expect(moderator.status).toBe(200);
    const moderatorClub = ((await moderator.json()) as ClubBody).club;
    expect(moderatorClub.assistants.map((entry) => entry.userId)).toContain(modMary.id);

    const modView = await call(app, "GET", "/api/clubs", { user: modMary });
    expect(((await modView.json()) as ClubsBody).clubs[0]?.access).toBe("assistant");
  });

  it("gates roster writes to the head coach and admins", async () => {
    const { app, admin, coachAlice, coachAmy } = setup();
    const club = await createAlpha(app, admin);
    await call(app, "POST", `/api/clubs/${club.id}/assistants`, {
      user: admin,
      body: { handle: "coach_amy" },
    });

    const assistantCreate = await call(app, "POST", `/api/clubs/${club.id}/players`, {
      user: coachAmy,
      body: PLAYER_INPUT,
    });
    expect(assistantCreate.status).toBe(403);
    expect(((await assistantCreate.json()) as ErrorBody).error).toBe(
      "Only the head coach or an admin can change this roster.",
    );

    const created = await call(app, "POST", `/api/clubs/${club.id}/players`, {
      user: coachAlice,
      body: PLAYER_INPUT,
    });
    expect(created.status).toBe(201);
    const player = ((await created.json()) as PlayerBody).player;
    expect(Object.keys(player).sort()).toEqual([
      "clubId",
      "fullName",
      "group",
      "id",
      "kibitzId",
      "rating",
    ]);
    expect(player).toMatchObject({
      clubId: club.id,
      fullName: "Ada Lovelace",
      kibitzId: "ada",
      rating: 2100,
      group: "KNIGHTS",
    });

    const assistantUpdate = await call(app, "PATCH", `/api/clubs/${club.id}/players/${player.id}`, {
      user: coachAmy,
      body: { ...PLAYER_INPUT, fullName: "Ada L." },
    });
    expect(assistantUpdate.status).toBe(403);

    const assistantDelete = await call(
      app,
      "DELETE",
      `/api/clubs/${club.id}/players/${player.id}`,
      {
        user: coachAmy,
      },
    );
    expect(assistantDelete.status).toBe(403);

    const updated = await call(app, "PATCH", `/api/clubs/${club.id}/players/${player.id}`, {
      user: admin,
      body: { ...PLAYER_INPUT, fullName: "Ada L.", rating: null, group: "ROOKS" },
    });
    expect(updated.status).toBe(200);
    const updatedPlayer = ((await updated.json()) as PlayerBody).player;
    expect(updatedPlayer).toMatchObject({ fullName: "Ada L.", rating: null, group: "ROOKS" });

    const deleted = await call(app, "DELETE", `/api/clubs/${club.id}/players/${player.id}`, {
      user: coachAlice,
    });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ ok: true });

    const missing = await call(app, "DELETE", `/api/clubs/${club.id}/players/${player.id}`, {
      user: coachAlice,
    });
    expect(missing.status).toBe(404);
    expect(((await missing.json()) as ErrorBody).error).toBe("Player not found.");
  });

  it("reassigns the single head coach and drops their assistant row", async () => {
    const { app, admin, coachAlice, coachBob } = setup();
    const club = await createAlpha(app, admin);

    await call(app, "POST", `/api/clubs/${club.id}/assistants`, {
      user: admin,
      body: { handle: "coach_bob" },
    });

    const reassigned = await call(app, "PATCH", `/api/clubs/${club.id}`, {
      user: admin,
      body: { coachHandle: "coach_bob" },
    });
    expect(reassigned.status).toBe(200);
    const updated = ((await reassigned.json()) as ClubBody).club;
    expect(updated.coachHandle).toBe("coach_bob");
    expect(updated.coachUserId).toBe(coachBob.id);
    expect(updated.assistants).toEqual([]);

    expect(await listClubs(app, coachAlice)).toEqual([]);
    const bobClubs = await listClubs(app, coachBob);
    expect(bobClubs.map((entry) => entry.access)).toEqual(["coach"]);
  });

  it("deletes a club and omits it from every listing", async () => {
    const { app, admin, coachAlice } = setup();
    const club = await createAlpha(app, admin);

    const deleted = await call(app, "DELETE", `/api/clubs/${club.id}`, { user: admin });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ ok: true });

    expect(await listClubs(app, admin)).toEqual([]);
    expect(await listClubs(app, coachAlice)).toEqual([]);

    const again = await call(app, "DELETE", `/api/clubs/${club.id}`, { user: admin });
    expect(again.status).toBe(404);
    expect(((await again.json()) as ErrorBody).error).toBe("Club not found.");
  });

  it("echoes trusted suite origins with credentials and rejects others on writes", async () => {
    const { app, admin } = setup();

    const allowed = await call(app, "GET", "/api/clubs", {
      user: admin,
      origin: "http://localhost:5175",
    });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("access-control-allow-origin")).toBe("http://localhost:5175");
    expect(allowed.headers.get("access-control-allow-credentials")).toBe("true");
    expect(allowed.headers.get("cache-control")).toBe("no-store");

    const rejected = await call(app, "POST", "/api/clubs", {
      user: admin,
      origin: "https://evil.example.com",
      body: { name: "Alpha", coachHandle: "coach_alice" },
    });
    expect(rejected.status).toBe(403);
    expect(((await rejected.json()) as ErrorBody).error).toBe("Origin not allowed.");
  });

  it("rejects stale tokenVersion sessions", async () => {
    const { app, coachAlice } = setup();
    coachAlice.tokenVersion = 1;

    const response = await call(app, "GET", "/api/clubs", { user: coachAlice });
    expect(response.status).toBe(401);
  });

  it("blocks a coach from writing to another coach's club", async () => {
    const { app, admin, coachBob } = setup();
    const club = await createAlpha(app, admin);

    const created = await call(app, "POST", `/api/clubs/${club.id}/players`, {
      user: coachBob,
      body: PLAYER_INPUT,
    });
    expect(created.status).toBe(403);
    expect(((await created.json()) as ErrorBody).error).toBe("You do not have access to this club.");

    const player = (await (
      await call(app, "POST", `/api/clubs/${club.id}/players`, {
        user: admin,
        body: PLAYER_INPUT,
      })
    ).json()) as PlayerBody;

    const patched = await call(app, "PATCH", `/api/clubs/${club.id}/players/${player.player.id}`, {
      user: coachBob,
      body: PLAYER_INPUT,
    });
    expect(patched.status).toBe(403);

    const deleted = await call(app, "DELETE", `/api/clubs/${club.id}/players/${player.player.id}`, {
      user: coachBob,
    });
    expect(deleted.status).toBe(403);
  });

  it("rejects oversized JSON write bodies with 413", async () => {
    const { app, admin } = setup();
    const response = await call(app, "POST", "/api/clubs", {
      user: admin,
      body: { name: "x".repeat(20 * 1024), coachHandle: "coach_alice" },
    });
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "Request body too large." });
  });
});

interface RatingGamesBody {
  games: RatingBatchResponse["games"];
}

interface HallTournamentsBody {
  tournaments: Array<{
    id: string;
    title: string;
    gameCount: number;
    ratableGameCount: number;
    mappedGameCount: number;
    importedGameCount: number;
    unmappedHandles: string[];
  }>;
}

async function createRosterPlayer(
  app: Hono,
  user: UserRecord,
  clubId: string,
  input: { fullName: string; kibitzId: string; rating: number | null },
): Promise<Player> {
  const response = await call(app, "POST", `/api/clubs/${clubId}/players`, {
    user,
    body: { ...input, group: "KNIGHTS" },
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as PlayerBody).player;
}

async function ratingHistory(app: Hono, user: UserRecord, clubId: string) {
  const response = await call(app, "GET", `/api/clubs/${clubId}/rating-games`, { user });
  expect(response.status).toBe(200);
  return ((await response.json()) as RatingGamesBody).games;
}

async function hallTournaments(app: Hono, user: UserRecord, clubId: string) {
  const response = await call(app, "GET", `/api/clubs/${clubId}/hall-tournaments`, { user });
  expect(response.status).toBe(200);
  return ((await response.json()) as HallTournamentsBody).tournaments;
}

describe("@suite/arbiter rating batches", () => {
  it("rates a free-play batch, persists it, and exposes the new ratings", async () => {
    const { app, admin, coachAlice } = setup();
    const club = await createAlpha(app, admin);
    const ada = await createRosterPlayer(app, coachAlice, club.id, {
      fullName: "Ada Lovelace",
      kibitzId: "ada",
      rating: 1500,
    });
    const bob = await createRosterPlayer(app, coachAlice, club.id, {
      fullName: "Bob Brass",
      kibitzId: "bob",
      rating: 1500,
    });

    const response = await call(app, "POST", `/api/clubs/${club.id}/rating-batches/free-play`, {
      user: coachAlice,
      body: {
        games: [{ whitePlayerId: ada.id, blackPlayerId: bob.id, result: "1-0" }],
      },
    });
    expect(response.status).toBe(201);
    const body = (await response.json()) as RatingBatchResponse;

    expect(body.skipped).toBe(0);
    expect(body.games).toHaveLength(1);
    expect(body.games[0]).toMatchObject({
      clubId: club.id,
      source: "free_play",
      sourceRef: null,
      sequence: 1,
      whitePlayerId: ada.id,
      blackPlayerId: bob.id,
      whiteName: "Ada Lovelace",
      blackName: "Bob Brass",
      whiteRatingBefore: 1500,
      blackRatingBefore: 1500,
      whiteRatingAfter: 1510,
      blackRatingAfter: 1490,
      result: "1-0",
    });
    expect(body.players).toEqual([
      { playerId: ada.id, ratingBefore: 1500, ratingAfter: 1510 },
      { playerId: bob.id, ratingBefore: 1500, ratingAfter: 1490 },
    ]);

    const clubs = await listClubs(app, coachAlice);
    const ratings = new Map(clubs[0]?.players.map((player) => [player.id, player.rating]));
    expect(ratings.get(ada.id)).toBe(1510);
    expect(ratings.get(bob.id)).toBe(1490);

    const history = await ratingHistory(app, coachAlice, club.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      id: body.games[0]?.id,
      source: "free_play",
      sourceRef: null,
      sequence: 1,
      whiteRatingAfter: 1510,
      blackRatingAfter: 1490,
    });
  });

  it("keeps free-play writes to the head coach and admins", async () => {
    const { app, admin, coachAlice, coachAmy } = setup();
    const club = await createAlpha(app, admin);
    await call(app, "POST", `/api/clubs/${club.id}/assistants`, {
      user: admin,
      body: { handle: coachAmy.handle },
    });
    const ada = await createRosterPlayer(app, coachAlice, club.id, {
      fullName: "Ada Lovelace",
      kibitzId: "ada",
      rating: 1500,
    });
    const bob = await createRosterPlayer(app, coachAlice, club.id, {
      fullName: "Bob Brass",
      kibitzId: "bob",
      rating: 1500,
    });

    const assistantAttempt = await call(
      app,
      "POST",
      `/api/clubs/${club.id}/rating-batches/free-play`,
      {
        user: coachAmy,
        body: { games: [{ whitePlayerId: ada.id, blackPlayerId: bob.id, result: "1-0" }] },
      },
    );
    expect(assistantAttempt.status).toBe(403);
    expect(((await assistantAttempt.json()) as ErrorBody).error).toBe(
      "Only the head coach or an admin can rate games.",
    );
    expect(await ratingHistory(app, coachAmy, club.id)).toEqual([]);
  });

  it("rejects batches that reference outside players or malformed games", async () => {
    const { app, admin, coachAlice, coachBob } = setup();
    const club = await createAlpha(app, admin);
    const otherClub = await createClub(app, admin, "Beta", "coach_bob");
    const ada = await createRosterPlayer(app, coachAlice, club.id, {
      fullName: "Ada Lovelace",
      kibitzId: "ada",
      rating: 1500,
    });
    const bob = await createRosterPlayer(app, coachAlice, club.id, {
      fullName: "Bob Brass",
      kibitzId: "bob",
      rating: 1500,
    });
    const outsider = await createRosterPlayer(app, coachBob, otherClub.id, {
      fullName: "Zed Zinc",
      kibitzId: "zed",
      rating: 1500,
    });

    const crossClub = await call(app, "POST", `/api/clubs/${club.id}/rating-batches/free-play`, {
      user: coachAlice,
      body: { games: [{ whitePlayerId: ada.id, blackPlayerId: outsider.id, result: "1-0" }] },
    });
    expect(crossClub.status).toBe(400);
    expect(((await crossClub.json()) as ErrorBody).error).toBe(
      "The batch references a player who is not in this club.",
    );

    const selfPair = await call(app, "POST", `/api/clubs/${club.id}/rating-batches/free-play`, {
      user: coachAlice,
      body: { games: [{ whitePlayerId: ada.id, blackPlayerId: ada.id, result: "1-0" }] },
    });
    expect(selfPair.status).toBe(400);
    expect(((await selfPair.json()) as ErrorBody).error).toBe("Invalid rating batch payload.");

    const badResult = await call(app, "POST", `/api/clubs/${club.id}/rating-batches/free-play`, {
      user: coachAlice,
      body: { games: [{ whitePlayerId: ada.id, blackPlayerId: bob.id, result: "*" }] },
    });
    expect(badResult.status).toBe(400);
    expect(((await badResult.json()) as ErrorBody).error).toBe("Invalid rating batch payload.");

    const empty = await call(app, "POST", `/api/clubs/${club.id}/rating-batches/free-play`, {
      user: coachAlice,
      body: { games: [] },
    });
    expect(empty.status).toBe(400);

    expect(await ratingHistory(app, coachAlice, club.id)).toEqual([]);
  });

  it("imports a finished Hall tournament exactly once", async () => {
    const { app, admin, coachAlice, repository } = setup();
    const club = await createAlpha(app, admin);
    const ada = await createRosterPlayer(app, coachAlice, club.id, {
      fullName: "Ada Lovelace",
      kibitzId: "ada",
      rating: 1500,
    });
    const bob = await createRosterPlayer(app, coachAlice, club.id, {
      fullName: "Bob Brass",
      kibitzId: "bob",
      rating: 1500,
    });
    const tournament = repository.seedHallTournament({
      title: "Spring Open",
      organizerUserId: coachAlice.id,
      games: [{ whiteHandle: "ada", blackHandle: "BOB", result: "1-0" }],
    });

    const imported = await call(app, "POST", `/api/clubs/${club.id}/rating-batches/hall`, {
      user: coachAlice,
      body: { tournamentId: tournament.id },
    });
    expect(imported.status).toBe(201);
    const body = (await imported.json()) as RatingBatchResponse;
    expect(body.tournamentTitle).toBe("Spring Open");
    expect(body.games).toHaveLength(1);
    expect(body.games[0]).toMatchObject({
      source: "hall",
      sourceRef: tournament.games[0]?.id,
      sequence: 1,
      whitePlayerId: ada.id,
      blackPlayerId: bob.id,
      whiteRatingAfter: 1510,
      blackRatingAfter: 1490,
    });

    const again = await call(app, "POST", `/api/clubs/${club.id}/rating-batches/hall`, {
      user: coachAlice,
      body: { tournamentId: tournament.id },
    });
    expect(again.status).toBe(409);
    expect(((await again.json()) as ErrorBody).error).toBe(
      "All completed games from this Hall tournament are already rated for this club.",
    );
    expect(await ratingHistory(app, coachAlice, club.id)).toHaveLength(1);

    const clubs = await listClubs(app, coachAlice);
    const ratings = new Map(clubs[0]?.players.map((player) => [player.id, player.rating]));
    expect(ratings.get(ada.id)).toBe(1510);
    expect(ratings.get(bob.id)).toBe(1490);

    const summaries = await hallTournaments(app, coachAlice, club.id);
    expect(summaries).toEqual([
      {
        id: tournament.id,
        title: "Spring Open",
        gameCount: 1,
        ratableGameCount: 1,
        mappedGameCount: 1,
        importedGameCount: 1,
        unmappedHandles: [],
      },
    ]);
  });

  it("refuses Hall tournaments that are not finished", async () => {
    const { app, admin, coachAlice, repository } = setup();
    const club = await createAlpha(app, admin);
    await createRosterPlayer(app, coachAlice, club.id, {
      fullName: "Ada Lovelace",
      kibitzId: "ada",
      rating: 1500,
    });
    const tournament = repository.seedHallTournament({
      title: "Live Open",
      organizerUserId: coachAlice.id,
      status: "active",
      games: [{ whiteHandle: "ada", blackHandle: "ada", result: "1-0" }],
    });

    const response = await call(app, "POST", `/api/clubs/${club.id}/rating-batches/hall`, {
      user: coachAlice,
      body: { tournamentId: tournament.id },
    });
    expect(response.status).toBe(400);
    expect(((await response.json()) as ErrorBody).error).toBe(
      "Only finished Hall tournaments can be rated.",
    );

    const missing = await call(app, "POST", `/api/clubs/${club.id}/rating-batches/hall`, {
      user: coachAlice,
      body: { tournamentId: "99999999-9999-4999-8999-999999999999" },
    });
    expect(missing.status).toBe(404);
    expect(((await missing.json()) as ErrorBody).error).toBe("Hall tournament not found.");
  });

  it("blocks the import until every rostered participant has a KibitzID", async () => {
    const { app, admin, coachAlice, repository } = setup();
    const club = await createAlpha(app, admin);
    const ada = await createRosterPlayer(app, coachAlice, club.id, {
      fullName: "Ada Lovelace",
      kibitzId: "ada",
      rating: 1500,
    });
    const carol = await createRosterPlayer(app, coachAlice, club.id, {
      fullName: "Carol Cole",
      kibitzId: "",
      rating: 1500,
    });
    const tournament = repository.seedHallTournament({
      title: "Autumn Open",
      organizerUserId: coachAlice.id,
      games: [{ whiteHandle: "ada", blackHandle: "carol", result: "0-1" }],
    });

    const summariesBefore = await hallTournaments(app, coachAlice, club.id);
    expect(summariesBefore).toEqual([
      {
        id: tournament.id,
        title: "Autumn Open",
        gameCount: 1,
        ratableGameCount: 1,
        mappedGameCount: 0,
        importedGameCount: 0,
        unmappedHandles: ["carol"],
      },
    ]);

    const blocked = await call(app, "POST", `/api/clubs/${club.id}/rating-batches/hall`, {
      user: coachAlice,
      body: { tournamentId: tournament.id },
    });
    expect(blocked.status).toBe(400);
    expect(((await blocked.json()) as ErrorBody).error).toBe(
      "Add or correct these KibitzIDs on the roster before rating: @carol",
    );
    expect(await ratingHistory(app, coachAlice, club.id)).toEqual([]);
    const untouched = await listClubs(app, coachAlice);
    expect(untouched[0]?.players.map((player) => player.rating)).toEqual([1500, 1500]);

    const fixed = await call(app, "PATCH", `/api/clubs/${club.id}/players/${carol.id}`, {
      user: coachAlice,
      body: { fullName: "Carol Cole", kibitzId: "carol", rating: 1500, group: "KNIGHTS" },
    });
    expect(fixed.status).toBe(200);

    const imported = await call(app, "POST", `/api/clubs/${club.id}/rating-batches/hall`, {
      user: coachAlice,
      body: { tournamentId: tournament.id },
    });
    expect(imported.status).toBe(201);
    const body = (await imported.json()) as RatingBatchResponse;
    expect(body.players).toEqual([
      { playerId: ada.id, ratingBefore: 1500, ratingAfter: 1490 },
      { playerId: carol.id, ratingBefore: 1500, ratingAfter: 1510 },
    ]);
  });

  it("skips guest games when at least one Hall game involves the roster", async () => {
    const { app, admin, coachAlice, repository } = setup();
    const club = await createAlpha(app, admin);
    const ada = await createRosterPlayer(app, coachAlice, club.id, {
      fullName: "Ada Lovelace",
      kibitzId: "ada",
      rating: 1500,
    });
    const bob = await createRosterPlayer(app, coachAlice, club.id, {
      fullName: "Bob Brass",
      kibitzId: "bob",
      rating: 1500,
    });
    const tournament = repository.seedHallTournament({
      title: "Club Night",
      organizerUserId: coachAlice.id,
      games: [
        { round: 1, whiteHandle: "ada", blackHandle: "bob", result: "1/2-1/2" },
        { round: 2, whiteHandle: null, blackHandle: null, result: "1-0" },
        { round: 3, whiteHandle: "carol", blackHandle: "dave", result: "1-0" },
        { round: 4, whiteHandle: "ada", blackHandle: "bob", result: "*" },
      ],
    });

    const imported = await call(app, "POST", `/api/clubs/${club.id}/rating-batches/hall`, {
      user: coachAlice,
      body: { tournamentId: tournament.id },
    });
    expect(imported.status).toBe(201);
    const body = (await imported.json()) as RatingBatchResponse;
    expect(body.games).toHaveLength(1);
    expect(body.games[0]).toMatchObject({
      sequence: 1,
      whiteRatingBefore: 1500,
      blackRatingBefore: 1500,
      result: "1/2-1/2",
    });
    expect(body.players).toEqual([
      { playerId: ada.id, ratingBefore: 1500, ratingAfter: 1500 },
      { playerId: bob.id, ratingBefore: 1500, ratingAfter: 1500 },
    ]);

    const summaries = await hallTournaments(app, coachAlice, club.id);
    expect(summaries[0]).toMatchObject({
      gameCount: 4,
      ratableGameCount: 2,
      mappedGameCount: 1,
      importedGameCount: 1,
      unmappedHandles: [],
    });
  });

  it("keeps Hall imports closed to assistants", async () => {
    const { app, admin, coachAlice, coachAmy, repository } = setup();
    const club = await createAlpha(app, admin);
    await call(app, "POST", `/api/clubs/${club.id}/assistants`, {
      user: admin,
      body: { handle: coachAmy.handle },
    });
    await createRosterPlayer(app, coachAlice, club.id, {
      fullName: "Ada Lovelace",
      kibitzId: "ada",
      rating: 1500,
    });
    await createRosterPlayer(app, coachAlice, club.id, {
      fullName: "Bob Brass",
      kibitzId: "bob",
      rating: 1500,
    });
    const tournament = repository.seedHallTournament({
      title: "Winter Open",
      organizerUserId: coachAlice.id,
      games: [{ whiteHandle: "ada", blackHandle: "bob", result: "1-0" }],
    });

    const attempt = await call(app, "POST", `/api/clubs/${club.id}/rating-batches/hall`, {
      user: coachAmy,
      body: { tournamentId: tournament.id },
    });
    expect(attempt.status).toBe(403);
    expect(((await attempt.json()) as ErrorBody).error).toBe(
      "Only the head coach or an admin can rate games.",
    );

    const assistantHistory = await call(app, "GET", `/api/clubs/${club.id}/rating-games`, {
      user: coachAmy,
    });
    expect(assistantHistory.status).toBe(200);
    expect(await assistantHistory.json()).toEqual({ games: [] });
  });

  it("blocks cross-tenant Hall tournament discovery and rating import", async () => {
    const { app, admin, coachAlice, coachAmy, repository } = setup();
    const club = await createAlpha(app, admin);
    await createRosterPlayer(app, coachAlice, club.id, {
      fullName: "Ada Lovelace",
      kibitzId: "ada",
      rating: 1500,
    });
    const otherSchoolTournament = repository.seedHallTournament({
      title: "Other School Championship",
      organizerUserId: coachAmy.id,
      games: [{ whiteHandle: "ada", blackHandle: "secret_opponent", result: "1-0" }],
    });

    expect(await hallTournaments(app, coachAlice, club.id)).toEqual([]);

    const importAttempt = await call(app, "POST", `/api/clubs/${club.id}/rating-batches/hall`, {
      user: coachAlice,
      body: { tournamentId: otherSchoolTournament.id },
    });
    expect(importAttempt.status).toBe(404);
  });

  it("rejects invalid UUID club IDs with 400", async () => {
    const { app, coachAlice } = setup();
    const res = await call(app, "GET", "/api/clubs/not-a-uuid/rating-games", { user: coachAlice });
    expect(res.status).toBe(400);
  });
});
