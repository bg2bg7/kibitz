import { resolveAuthConfig, signSessionToken } from "@suite/auth-core";
import type { ChessPosition } from "@suite/chess-core";
import { describe, expect, it } from "vitest";
import { createHallApp, handleTournamentMoveMessage } from "./app.js";
import { InMemoryHallRepository } from "./repository.js";

const TEST_AUTH_CONFIG = resolveAuthConfig({
  AUTH_JWT_SECRET: "shared-cross-service-test-secret-over-32-bytes",
});

const COACH_ID = "22222222-2222-4222-8222-222222222222";
const WHITE_ID = "33333333-3333-4333-8333-333333333333";

function makeRepository(): InMemoryHallRepository {
  const repository = new InMemoryHallRepository();
  repository.seedUser({ id: COACH_ID, handle: "coach_alice", role: "coach" });
  repository.seedUser({ id: WHITE_ID, handle: "player_white", role: "student" });
  repository.seedGame({
    id: "round1-board1",
    tournamentId: "tournament-1",
    tournamentTitle: "Spring Club Open",
    round: 1,
    whiteUserId: WHITE_ID,
    blackUserId: null,
    tournamentStatus: "active",
  });
  return repository;
}

describe("@suite/hall server", () => {
  it("exposes /health confirming no open lobby and no chat", async () => {
    const app = createHallApp({
      authConfig: TEST_AUTH_CONFIG,
      repository: makeRepository(),
      rateLimits: { enabled: false },
    });
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: "ok",
      service: "hall",
      mode: "scheduled-club-tournaments-only",
      openLobby: false,
      chatEnabled: false,
    });
  });

  it("allows authenticated read-only tournament pulls via shared KibitzID cookie from offline Arbiter origin", async () => {
    const repository = makeRepository();
    const app = createHallApp({
      authConfig: TEST_AUTH_CONFIG,
      repository,
      rateLimits: { enabled: false },
    });

    const unauth = await app.request("/api/tournaments");
    expect(unauth.status).toBe(401);

    const { token } = await signSessionToken(
      {
        sub: COACH_ID,
        handle: "coach_alice",
        role: "coach",
        programIds: [],
      },
      TEST_AUTH_CONFIG,
    );

    const pullRes = await app.request("/api/tournaments", {
      headers: {
        cookie: `kibitz_session=${token}`,
        origin: "http://localhost:5175",
      },
    });
    expect(pullRes.status).toBe(200);
    expect(pullRes.headers.get("access-control-allow-origin")).toBe("http://localhost:5175");
    expect(pullRes.headers.get("access-control-allow-credentials")).toBe("true");
    const body = (await pullRes.json()) as {
      mode: string;
      viewer: { handle: string; role: string };
      items: unknown[];
    };
    expect(body.mode).toBe("read_only_pull");
    expect(body.viewer.handle).toBe("coach_alice");
    expect(body.items).toEqual([]);
  });

  it("returns only the viewer's games with handles and tournament status", async () => {
    const repository = makeRepository();
    repository.seedUser({ id: WHITE_ID, handle: "player_white", role: "student" });
    const app = createHallApp({
      authConfig: TEST_AUTH_CONFIG,
      repository,
      rateLimits: { enabled: false },
    });
    const { token } = await signSessionToken(
      { sub: WHITE_ID, handle: "player_white", role: "student", programIds: [] },
      TEST_AUTH_CONFIG,
    );

    const res = await app.request("/api/tournaments", {
      headers: { cookie: `kibitz_session=${token}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: Array<{
        gameId: string;
        tournamentTitle: string;
        whiteHandle: string | null;
        blackHandle: string | null;
        status: string;
      }>;
    };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      gameId: "round1-board1",
      tournamentTitle: "Spring Club Open",
      whiteHandle: "player_white",
      blackHandle: null,
      status: "active",
    });
  });

  it("rejects invalid and revoked (stale tokenVersion) tokens", async () => {
    const repository = makeRepository();
    const app = createHallApp({
      authConfig: TEST_AUTH_CONFIG,
      repository,
      rateLimits: { enabled: false },
    });

    const invalid = await app.request("/api/tournaments", {
      headers: { cookie: "kibitz_session=not-a-jwt" },
    });
    expect(invalid.status).toBe(401);

    repository.seedUser({
      id: WHITE_ID,
      handle: "player_white",
      role: "student",
      tokenVersion: 1,
    });
    const staleToken = await signSessionToken(
      { sub: WHITE_ID, handle: "player_white", role: "student", programIds: [], ver: 0 },
      TEST_AUTH_CONFIG,
    );
    const staleRes = await app.request("/api/tournaments", {
      headers: { cookie: `kibitz_session=${staleToken.token}` },
    });
    expect(staleRes.status).toBe(401);
  });

  it("validates tournament moves via @suite/chess-core and rejects illegal moves", () => {
    const games = new Map<string, ChessPosition>();

    const legal = handleTournamentMoveMessage(
      JSON.stringify({ type: "move", gameId: "round1-board1", from: "e2", to: "e4" }),
      games,
    );
    expect(legal.type).toBe("move_accepted");
    expect(legal.san).toBe("e4");

    const illegal = handleTournamentMoveMessage(
      JSON.stringify({ type: "move", gameId: "round1-board1", from: "e7", to: "e2" }),
      games,
    );
    expect(illegal.type).toBe("move_rejected");
    expect(illegal.reason).toContain("Illegal move");
  });

  it("caps the active game map at maxActiveGames", () => {
    const games = new Map<string, ChessPosition>();
    expect(
      handleTournamentMoveMessage(
        JSON.stringify({ type: "move", gameId: "game-1", from: "e2", to: "e4" }),
        games,
        1,
      ).type,
    ).toBe("move_accepted");

    const second = handleTournamentMoveMessage(
      JSON.stringify({ type: "move", gameId: "game-2", from: "e2", to: "e4" }),
      games,
      1,
    );
    expect(second.type).toBe("move_rejected");
    expect(second.reason).toBe("Too many active games.");
    expect(games.size).toBe(1);
  });
});
