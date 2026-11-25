import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { resolveAuthConfig, signSessionToken } from "@suite/auth-core";
import { ChessPosition } from "@suite/chess-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket, { type WebSocketServer } from "ws";
import { attachHallWebSocketServer, createHallApp, handleTournamentMoveMessage } from "./app.js";
import { InMemoryHallRepository } from "./repository.js";

const TEST_AUTH_CONFIG = resolveAuthConfig({
  AUTH_JWT_SECRET: "shared-cross-service-test-secret-over-32-bytes",
});

const WHITE_ID = "33333333-3333-4333-8333-333333333333";
const BLACK_ID = "44444444-4444-4444-8444-444444444444";
const OUTSIDER_ID = "55555555-5555-4555-8555-555555555555";

function onceEvent<T>(emitter: WebSocket, event: string, timeoutMs = 2000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for ws "${event}"`));
    }, timeoutMs);
    emitter.once(event, (...args: unknown[]) => {
      clearTimeout(timer);
      resolve(args[0] as T);
    });
  });
}

interface MessageQueue {
  messages: Array<Record<string, unknown>>;
  waiting: ((message: Record<string, unknown>) => void) | null;
}

const messageQueues = new WeakMap<WebSocket, MessageQueue>();

function attachMessageQueue(socket: WebSocket): void {
  if (messageQueues.has(socket)) return;
  const queue: MessageQueue = { messages: [], waiting: null };
  messageQueues.set(socket, queue);
  socket.on("message", (data: Buffer) => {
    const parsed = JSON.parse(data.toString()) as Record<string, unknown>;
    if (queue.waiting) {
      const resolve = queue.waiting;
      queue.waiting = null;
      resolve(parsed);
    } else {
      queue.messages.push(parsed);
    }
  });
}

function onceMessage(socket: WebSocket): Promise<Record<string, unknown>> {
  const queue = messageQueues.get(socket);
  if (!queue) {
    throw new Error("attachMessageQueue must run before reading messages");
  }
  const queued = queue.messages.shift();
  if (queued) {
    return Promise.resolve(queued);
  }
  return new Promise((resolve, reject) => {
    const waiter = (message: Record<string, unknown>) => {
      clearTimeout(timer);
      resolve(message);
    };
    const timer = setTimeout(() => {
      if (queue.waiting === waiter) {
        queue.waiting = null;
      }
      reject(new Error("Timed out waiting for ws message"));
    }, 2000);
    queue.waiting = waiter;
  });
}

interface CloseEventData {
  code: number;
  reason: string;
}

function onceClose(socket: WebSocket): Promise<CloseEventData> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for ws close")), 2000);
    socket.once("close", (code: number, reason: Buffer) => {
      clearTimeout(timer);
      resolve({ code, reason: reason.toString() });
    });
  });
}

describe("@suite/hall websocket", () => {
  let server: HttpServer;
  let wss: WebSocketServer;
  let port: number;
  let repository: InMemoryHallRepository;
  let whiteToken: string;
  let blackToken: string;
  let outsiderToken: string;
  let staleToken: string;

  beforeAll(async () => {
    repository = new InMemoryHallRepository();
    repository.seedUser({ id: WHITE_ID, handle: "player_white", role: "student" });
    repository.seedUser({ id: BLACK_ID, handle: "player_black", role: "student" });
    repository.seedUser({ id: OUTSIDER_ID, handle: "outsider", role: "student" });
    repository.seedUser({
      id: "66666666-6666-4666-8666-666666666666",
      handle: "stale_player",
      role: "student",
      tokenVersion: 1,
    });

    repository.seedGame({
      id: "active-game",
      tournamentId: "tournament-1",
      round: 1,
      whiteUserId: WHITE_ID,
      blackUserId: BLACK_ID,
      tournamentStatus: "active",
    });
    repository.seedGame({
      id: "scheduled-game",
      tournamentId: "tournament-1",
      round: 2,
      whiteUserId: WHITE_ID,
      blackUserId: BLACK_ID,
      tournamentStatus: "scheduled",
    });
    repository.seedGame({
      id: "finished-game",
      tournamentId: "tournament-1",
      round: 0,
      whiteUserId: WHITE_ID,
      blackUserId: BLACK_ID,
      tournamentStatus: "finished",
    });
    repository.seedGame({
      id: "decided-game",
      tournamentId: "tournament-1",
      round: 3,
      whiteUserId: WHITE_ID,
      blackUserId: BLACK_ID,
      result: "1-0",
      tournamentStatus: "active",
    });

    whiteToken = (
      await signSessionToken(
        { sub: WHITE_ID, handle: "player_white", role: "student", programIds: [] },
        TEST_AUTH_CONFIG,
      )
    ).token;
    blackToken = (
      await signSessionToken(
        { sub: BLACK_ID, handle: "player_black", role: "student", programIds: [] },
        TEST_AUTH_CONFIG,
      )
    ).token;
    outsiderToken = (
      await signSessionToken(
        { sub: OUTSIDER_ID, handle: "outsider", role: "student", programIds: [] },
        TEST_AUTH_CONFIG,
      )
    ).token;
    staleToken = (
      await signSessionToken(
        {
          sub: "66666666-6666-4666-8666-666666666666",
          handle: "stale_player",
          role: "student",
          programIds: [],
          ver: 0,
        },
        TEST_AUTH_CONFIG,
      )
    ).token;

    server = createServer();
    wss = attachHallWebSocketServer(server, {
      authConfig: TEST_AUTH_CONFIG,
      repository,
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    for (const client of wss.clients) {
      client.terminate();
    }
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function connectWith(headers: Record<string, string>): Promise<WebSocket> {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
    attachMessageQueue(socket);
    await onceEvent(socket, "open");
    return socket;
  }

  it("closes unauthenticated connections with 4401", async () => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    attachMessageQueue(socket);
    const closed = await onceClose(socket);
    expect(closed.code).toBe(4401);
    expect(closed.reason).toBe("Authentication required");
  });

  it("closes connections from untrusted origins with 4403", async () => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
      headers: {
        cookie: `kibitz_session=${whiteToken}`,
        origin: "https://evil.example.com",
      },
    });
    attachMessageQueue(socket);
    const closed = await onceClose(socket);
    expect(closed.code).toBe(4403);
  });

  it("accepts a move from a player in an active game", async () => {
    const socket = await connectWith({
      cookie: `kibitz_session=${whiteToken}`,
      origin: "http://localhost:5173",
    });
    socket.send(
      JSON.stringify({ type: "move", gameId: "active-game", from: "e2", to: "e4" }),
    );
    const response = await onceMessage(socket);
    expect(response.type).toBe("move_accepted");
    expect(response.san).toBe("e4");
    socket.close();
  });

  it("rejects moves from non-players without leaking existence or creating state", async () => {
    const socket = await connectWith({
      cookie: `kibitz_session=${outsiderToken}`,
      origin: "http://localhost:5173",
    });

    socket.send(
      JSON.stringify({ type: "move", gameId: "active-game", from: "e2", to: "e4" }),
    );
    const rejected = await onceMessage(socket);
    expect(rejected.type).toBe("move_rejected");
    expect(String(rejected.reason)).toContain("not a player");

    socket.send(
      JSON.stringify({ type: "move", gameId: "does-not-exist", from: "e2", to: "e4" }),
    );
    const unknown = await onceMessage(socket);
    expect(unknown.type).toBe("move_rejected");
    expect(String(unknown.reason)).toContain("not a player");

    // The rejected move never touched the board: White cannot move on Black's turn,
    // and Black can reply e7e5 next.
    socket.close();

    const whiteTurnViolation = await connectWith({
      cookie: `kibitz_session=${whiteToken}`,
      origin: "http://localhost:5173",
    });
    whiteTurnViolation.send(
      JSON.stringify({ type: "move", gameId: "active-game", from: "e7", to: "e5" }),
    );
    const wrongTurn = await onceMessage(whiteTurnViolation);
    expect(wrongTurn.type).toBe("move_rejected");
    expect(wrongTurn.reason).toBe("It is not your turn.");
    whiteTurnViolation.close();

    const blackSocket = await connectWith({
      cookie: `kibitz_session=${blackToken}`,
      origin: "http://localhost:5173",
    });
    blackSocket.send(
      JSON.stringify({ type: "move", gameId: "active-game", from: "e7", to: "e5" }),
    );
    const accepted = await onceMessage(blackSocket);
    expect(accepted.type).toBe("move_accepted");
    expect(accepted.san).toBe("e5");
    blackSocket.close();
  });

  it("closes cookie-authenticated connections without Origin with 4403", async () => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
      headers: {
        cookie: `kibitz_session=${whiteToken}`,
      },
    });
    attachMessageQueue(socket);
    const closed = await onceClose(socket);
    expect(closed.code).toBe(4403);
  });

  it("rejects scheduled, finished, and decided games with distinct reasons", async () => {
    const socket = await connectWith({
      cookie: `kibitz_session=${whiteToken}`,
      origin: "http://localhost:5173",
    });

    socket.send(
      JSON.stringify({ type: "move", gameId: "scheduled-game", from: "e2", to: "e4" }),
    );
    const scheduled = await onceMessage(socket);
    expect(scheduled.reason).toBe("Game has not started.");

    socket.send(
      JSON.stringify({ type: "move", gameId: "finished-game", from: "e2", to: "e4" }),
    );
    const finished = await onceMessage(socket);
    expect(finished.reason).toBe("Game is finished.");

    socket.send(
      JSON.stringify({ type: "move", gameId: "decided-game", from: "e2", to: "e4" }),
    );
    const decided = await onceMessage(socket);
    expect(decided.reason).toBe("Game is finished.");
    socket.close();
  });

  it("rejects malformed messages without closing the socket", async () => {
    const socket = await connectWith({
      cookie: `kibitz_session=${whiteToken}`,
      origin: "http://localhost:5173",
    });
    socket.send("{");
    const response = await onceMessage(socket);
    expect(response.type).toBe("move_rejected");
    expect(response.reason).toBe("Invalid JSON message.");
    socket.close();
  });

  it("closes a socket that exceeds the message rate limit with 4429", async () => {
    const socket = await connectWith({
      cookie: `kibitz_session=${whiteToken}`,
      origin: "http://localhost:5173",
    });

    // First message waits for authentication to attach the listener, then 60 more exhaust the
    // 60-per-minute per-socket budget.
    socket.send(
      JSON.stringify({ type: "move", gameId: "scheduled-game", from: "e2", to: "e4" }),
    );
    await onceMessage(socket);

    for (let index = 0; index < 60; index++) {
      socket.send(
        JSON.stringify({ type: "move", gameId: "scheduled-game", from: "e2", to: "e4" }),
      );
    }

    const closed = await onceClose(socket);
    expect(closed.code).toBe(4429);
  });

  it("closes revoked (stale tokenVersion) sessions and rejects their HTTP pulls", async () => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
      headers: { cookie: `kibitz_session=${staleToken}`, origin: "http://localhost:5173" },
    });
    attachMessageQueue(socket);
    expect((await onceClose(socket)).code).toBe(4401);

    const app = createHallApp({
      authConfig: TEST_AUTH_CONFIG,
      repository,
      rateLimits: { enabled: false },
    });
    const pull = await app.request("/api/tournaments", {
      headers: { cookie: `kibitz_session=${staleToken}` },
    });
    expect(pull.status).toBe(401);
  });

  it("caps the active game map at maxActiveGames on a dedicated server", async () => {
    const limitedRepository = new InMemoryHallRepository();
    limitedRepository.seedUser({ id: WHITE_ID, handle: "player_white", role: "student" });
    limitedRepository.seedGame({
      id: "game-one",
      tournamentId: "t1",
      round: 1,
      whiteUserId: WHITE_ID,
      blackUserId: null,
      tournamentStatus: "active",
    });
    limitedRepository.seedGame({
      id: "game-two",
      tournamentId: "t1",
      round: 2,
      whiteUserId: WHITE_ID,
      blackUserId: null,
      tournamentStatus: "active",
    });

    const limitedServer = createServer();
    attachHallWebSocketServer(limitedServer, {
      authConfig: TEST_AUTH_CONFIG,
      repository: limitedRepository,
      maxActiveGames: 1,
    });
    await new Promise<void>((resolve) => limitedServer.listen(0, "127.0.0.1", resolve));
    const limitedPort = (limitedServer.address() as AddressInfo).port;

    const socket = new WebSocket(`ws://127.0.0.1:${limitedPort}/ws`, {
      headers: { cookie: `kibitz_session=${whiteToken}`, origin: "http://localhost:5173" },
    });
    attachMessageQueue(socket);
    await onceEvent(socket, "open");

    socket.send(JSON.stringify({ type: "move", gameId: "game-one", from: "e2", to: "e4" }));
    expect((await onceMessage(socket)).type).toBe("move_accepted");

    socket.send(JSON.stringify({ type: "move", gameId: "game-two", from: "e2", to: "e4" }));
    const rejected = await onceMessage(socket);
    expect(rejected.type).toBe("move_rejected");
    expect(rejected.reason).toBe("Too many active games.");

    socket.close();
    await new Promise<void>((resolve) => limitedServer.close(() => resolve()));
  });

  it("accepts promotion in the pure move validator", () => {
    const promotionFen = "8/4P3/7k/8/8/8/8/4K3 w - - 0 1";
    const games = new Map([["promo", new ChessPosition(promotionFen)]]);
    const result = handleTournamentMoveMessage(
      JSON.stringify({ type: "move", gameId: "promo", from: "e7", to: "e8", promotion: "q" }),
      games,
    );
    expect(result.type).toBe("move_accepted");
    expect(result.san).toBe("e8=Q");
  });
});
