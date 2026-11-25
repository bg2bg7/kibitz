import {
  isAllowedSuiteOrigin,
  resolveAuthConfig,
  type SessionJwtConfig,
} from "@suite/auth-core";
import { ChessPosition, INITIAL_FEN } from "@suite/chess-core";
import {
  clientIp,
  createWindowRateLimiter,
  rateLimitMiddleware,
  resolveSessionUser,
  suiteHttp,
  type WindowRateLimiter,
} from "@suite/server-kit";
import { Hono } from "hono";
import { WebSocketServer, type WebSocket } from "ws";
import { z } from "zod";
import type { IncomingMessage, Server as HttpServer } from "node:http";
import { InMemoryHallRepository, type HallRepository } from "./repository.js";

const MoveMessageSchema = z.object({
  type: z.literal("move"),
  gameId: z.string().min(1).max(64),
  from: z.string().regex(/^[a-h][1-8]$/),
  to: z.string().regex(/^[a-h][1-8]$/),
  promotion: z.enum(["q", "r", "b", "n"]).optional(),
});

export const DEFAULT_MAX_ACTIVE_GAMES = 500;
export const DEFAULT_MAX_WS_PAYLOAD_BYTES = 4096;
const DEFAULT_MAX_SOCKETS_PER_USER = 8;
const DEFAULT_MAX_SOCKETS_PER_IP = 32;

export interface MoveValidationResponse {
  type: "move_accepted" | "move_rejected";
  gameId: string;
  fen: string;
  san?: string;
  reason?: string;
}

function rejectMessage(gameId: string, reason: string, fen: string = INITIAL_FEN): MoveValidationResponse {
  return { type: "move_rejected", gameId, fen, reason };
}

/**
 * Pure WebSocket move validator using @suite/chess-core.
 * Strictly scheduled club tournament games only — no open lobby, no matchmaking, no chat.
 *
 * Authorization (is the sender a player in this game? has the game started?) happens in the socket
 * handler before this function is called; the map cap and game-over guard live here so no move can
 * grow `positionByGameId` past `maxActiveGames`.
 */
export function handleTournamentMoveMessage(
  rawPayload: string,
  positionByGameId: Map<string, ChessPosition>,
  maxActiveGames = DEFAULT_MAX_ACTIVE_GAMES,
  expectedSide?: "w" | "b",
): MoveValidationResponse {
  let json: unknown;
  try {
    json = JSON.parse(rawPayload);
  } catch {
    return rejectMessage("", "Invalid JSON message.");
  }

  const parsed = MoveMessageSchema.safeParse(json);
  if (!parsed.success) {
    return rejectMessage(
      "",
      "Unsupported message schema (only scheduled tournament moves are accepted).",
    );
  }

  const { gameId, from, to, promotion } = parsed.data;
  let position = positionByGameId.get(gameId);
  if (!position) {
    if (positionByGameId.size >= maxActiveGames) {
      for (const [existingId, existingPosition] of positionByGameId) {
        if (existingPosition.isGameOver) {
          positionByGameId.delete(existingId);
        }
      }
    }
    if (positionByGameId.size >= maxActiveGames) {
      return rejectMessage(gameId, "Too many active games.");
    }
    position = new ChessPosition(INITIAL_FEN);
    positionByGameId.set(gameId, position);
  }

  if (position.isGameOver) {
    return rejectMessage(gameId, "Game is finished.", position.fen);
  }

  if (expectedSide && position.turn !== expectedSide) {
    return rejectMessage(gameId, "It is not your turn.", position.fen);
  }

  const applied = position.tryMove(promotion ? { from, to, promotion } : { from, to });
  if (!applied) {
    return rejectMessage(gameId, `Illegal move: ${from}${to}`, position.fen);
  }

  return {
    type: "move_accepted",
    gameId,
    fen: applied.fen,
    san: applied.san,
  };
}

export interface CreateHallAppOptions {
  authConfig?: SessionJwtConfig;
  repository?: HallRepository;
  rateLimits?: { enabled?: boolean; now?: () => number };
  trustProxy?: boolean;
}

export function createHallApp(options: CreateHallAppOptions = {}) {
  const authConfig = options.authConfig ?? resolveAuthConfig(process.env);
  const repository = options.repository ?? new InMemoryHallRepository();
  const trustProxy = options.trustProxy ?? process.env["TRUST_PROXY"] === "true";
  const rateLimitsEnabled = options.rateLimits?.enabled ?? true;
  const app = new Hono();

  const globalLimiter = createWindowRateLimiter({
    windowMs: 60_000,
    max: 120,
    now: options.rateLimits?.now,
  });

  app.use(
    "*",
    suiteHttp({
      authConfig,
      methods: "GET, OPTIONS",
      secure: process.env.NODE_ENV === "production",
    }),
  );
  if (rateLimitsEnabled) {
    app.use(
      "*",
      rateLimitMiddleware(globalLimiter, (c) => clientIp(c, { trustProxy })),
    );
  }

  app.get("/health", (c) =>
    c.json({
      status: "ok",
      service: "hall",
      mode: "scheduled-club-tournaments-only",
      openLobby: false,
      chatEnabled: false,
    }),
  );

  /**
   * Read-only tournament feed pullable via shared KibitzID session cookie (including by
   * offline-capable PWAs such as Arbiter).
   */
  app.get("/api/tournaments", async (c) => {
    const session = await resolveSessionUser(
      {
        authorization: c.req.header("authorization"),
        cookie: c.req.header("cookie"),
      },
      authConfig,
      (userId) => repository.findUserById(userId),
    );
    if (!session) {
      return c.json({ error: "Kibitz ID sign-in required to pull scheduled tournaments." }, 401);
    }

    return c.json({
      mode: "read_only_pull",
      viewer: {
        sub: session.sub,
        handle: session.handle,
        role: session.role,
      },
      items: await repository.listGamesForUser(session.sub),
    });
  });

  return app;
}

export interface HallWebSocketOptions {
  authConfig: SessionJwtConfig;
  repository: HallRepository;
  maxActiveGames?: number;
  maxPayloadBytes?: number;
  maxSocketsPerUser?: number;
  maxSocketsPerIp?: number;
  connectionRateLimit?: { windowMs: number; max: number };
  messageRateLimit?: { windowMs: number; max: number };
  trustProxy?: boolean;
  now?: () => number;
}

function wsRequestIp(request: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const forwarded = request.headers["x-forwarded-for"];
    const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    const first = raw?.split(",")[0]?.trim();
    if (first) {
      return first;
    }
  }
  return request.socket.remoteAddress ?? "unknown";
}

/**
 * Attaches the scheduled-tournament WebSocket endpoint.
 *
 * Every connection is authenticated from the shared KibitzID cookie (or Bearer token) against the
 * database, origin-checked, connection- & per-socket-rate-limited, payload-capped, and every move
 * is authorized per game and turn.
 */
export function attachHallWebSocketServer(
  httpServer: HttpServer,
  options: HallWebSocketOptions,
): WebSocketServer {
  const maxPayload = options.maxPayloadBytes ?? DEFAULT_MAX_WS_PAYLOAD_BYTES;
  const wss = new WebSocketServer({ server: httpServer, path: "/ws", maxPayload });
  const positionByGameId = new Map<string, ChessPosition>();
  const maxActiveGames = options.maxActiveGames ?? DEFAULT_MAX_ACTIVE_GAMES;
  const maxSocketsPerUser = options.maxSocketsPerUser ?? DEFAULT_MAX_SOCKETS_PER_USER;
  const maxSocketsPerIp = options.maxSocketsPerIp ?? DEFAULT_MAX_SOCKETS_PER_IP;
  const trustProxy = options.trustProxy ?? process.env["TRUST_PROXY"] === "true";
  const messageRateLimit = options.messageRateLimit ?? { windowMs: 60_000, max: 60 };
  const connectionLimiter = createWindowRateLimiter({
    windowMs: options.connectionRateLimit?.windowMs ?? 60_000,
    max: options.connectionRateLimit?.max ?? 60,
    now: options.now,
  });
  const activeSocketsByIp = new Map<string, number>();
  const activeSocketsByUser = new Map<string, number>();

  wss.on("connection", (socket: WebSocket, request: IncomingMessage) => {
    const ip = wsRequestIp(request, trustProxy);
    const ipLimit = connectionLimiter.consume(ip);
    if (!ipLimit.allowed) {
      socket.close(4429, "Too many connections");
      return;
    }

    const currentIpCount = activeSocketsByIp.get(ip) ?? 0;
    if (currentIpCount >= maxSocketsPerIp) {
      socket.close(4429, "Too many concurrent connections");
      return;
    }
    activeSocketsByIp.set(ip, currentIpCount + 1);

    let trackedUserId: string | null = null;
    let released = false;
    let closed = false;
    const pendingMessages: string[] = [];
    let processMessage: ((raw: string) => Promise<void>) | null = null;
    let messageQueue: Promise<void> = Promise.resolve();

    const enqueueMessage = (raw: string) => {
      if (closed) return;
      if (!processMessage) {
        if (pendingMessages.length < 16) {
          pendingMessages.push(raw);
        }
        return;
      }
      const handler = processMessage;
      messageQueue = messageQueue.then(() => (closed ? undefined : handler(raw)));
    };

    socket.on("message", (data) => {
      enqueueMessage(data.toString());
    });

    const releaseTracking = () => {
      if (released) return;
      released = true;
      closed = true;
      pendingMessages.length = 0;
      const nextIp = (activeSocketsByIp.get(ip) ?? 1) - 1;
      if (nextIp <= 0) {
        activeSocketsByIp.delete(ip);
      } else {
        activeSocketsByIp.set(ip, nextIp);
      }
      if (trackedUserId) {
        const nextUser = (activeSocketsByUser.get(trackedUserId) ?? 1) - 1;
        if (nextUser <= 0) {
          activeSocketsByUser.delete(trackedUserId);
        } else {
          activeSocketsByUser.set(trackedUserId, nextUser);
        }
      }
    };
    socket.once("close", releaseTracking);

    void (async () => {
      try {
        const origin = request.headers.origin;
        if (origin && !isAllowedSuiteOrigin(origin, options.authConfig)) {
          socket.close(4403, "Origin not allowed");
          return;
        }
        const authorization = request.headers.authorization ?? "";
        const hasBearer = authorization.toLowerCase().startsWith("bearer ");
        if (!origin && !hasBearer && request.headers.cookie) {
          socket.close(4403, "Origin required for cookie-authenticated connections");
          return;
        }

        const user = await resolveSessionUser(
          {
            authorization: request.headers.authorization ?? null,
            cookie: request.headers.cookie ?? null,
          },
          options.authConfig,
          (userId) => options.repository.findUserById(userId),
        );
        if (!user || closed) {
          if (!closed) socket.close(4401, "Authentication required");
          return;
        }

        const currentUserCount = activeSocketsByUser.get(user.sub) ?? 0;
        if (currentUserCount >= maxSocketsPerUser) {
          socket.close(4429, "Too many concurrent sessions");
          return;
        }
        trackedUserId = user.sub;
        activeSocketsByUser.set(user.sub, currentUserCount + 1);

        const messageLimiter: WindowRateLimiter = createWindowRateLimiter({
          ...messageRateLimit,
          now: options.now,
        });

        processMessage = async (raw: string) => {
          try {
            const limit = messageLimiter.consume("socket");
            if (!limit.allowed) {
              socket.close(4429, "Too many messages");
              return;
            }

            let parsedJson: unknown;
            try {
              parsedJson = JSON.parse(raw);
            } catch {
              socket.send(
                JSON.stringify(
                  handleTournamentMoveMessage(raw, positionByGameId, maxActiveGames),
                ),
              );
              return;
            }

            const schemaCheck = MoveMessageSchema.safeParse(parsedJson);
            if (!schemaCheck.success) {
              socket.send(
                JSON.stringify(
                  handleTournamentMoveMessage(raw, positionByGameId, maxActiveGames),
                ),
              );
              return;
            }

            const { gameId } = schemaCheck.data;
            const game = await options.repository.getGameForPlayer(gameId, user.sub);
            if (!game) {
              socket.send(
                JSON.stringify(rejectMessage(gameId, "You are not a player in this game.")),
              );
              return;
            }
            if (game.tournamentStatus === "scheduled") {
              socket.send(JSON.stringify(rejectMessage(gameId, "Game has not started.")));
              return;
            }
            if (game.tournamentStatus === "finished" || game.result !== "*") {
              socket.send(JSON.stringify(rejectMessage(gameId, "Game is finished.")));
              return;
            }

            const expectedSide: "w" | "b" | undefined =
              game.whiteUserId === user.sub && game.blackUserId !== user.sub
                ? "w"
                : game.blackUserId === user.sub && game.whiteUserId !== user.sub
                  ? "b"
                  : undefined;

            socket.send(
              JSON.stringify(
                handleTournamentMoveMessage(
                  raw,
                  positionByGameId,
                  maxActiveGames,
                  expectedSide,
                ),
              ),
            );
          } catch (error) {
            console.error("[hall] websocket message failed:", error);
            socket.send(JSON.stringify(rejectMessage("", "Internal error.")));
          }
        };

        const buffered = pendingMessages.splice(0, pendingMessages.length);
        for (const raw of buffered) {
          enqueueMessage(raw);
        }
      } catch (error) {
        console.error("[hall] websocket connection failed:", error);
        socket.close(1011, "Internal error");
      }
    })();
  });

  return wss;
}
