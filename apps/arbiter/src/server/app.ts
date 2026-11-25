import { resolveAuthConfig, type SessionJwtConfig } from "@suite/auth-core";
import {
  clientIp,
  createWindowRateLimiter,
  rateLimitMiddleware,
  requestBodyLimit,
  resolveSessionUser,
  suiteHttp,
  tooManyRequests,
} from "@suite/server-kit";
import { Hono, type Context } from "hono";
import { z } from "zod";
import {
  PLAYER_GROUPS,
  type Club,
  type ClubAccess,
  type PlayerGroup,
  type Viewer,
} from "../shared/arbiter.js";
import {
  DEFAULT_INITIAL_RATING,
  DEFAULT_K_FACTOR,
  RATING_GAME_RESULTS,
  isRatingGameResult,
  mapHallGame,
  summarizeHallTournament,
  type HallGameRecord,
  type RatingGameResult,
} from "../shared/ratings.js";
import {
  InMemoryArbiterRepository,
  type ArbiterRepository,
  type ClubData,
  type RatingGameDraft,
} from "./repository.js";

const SIGN_IN_REQUIRED = "Sign in with Kibitz ID to use Arbiter.";
const STUDENT_FORBIDDEN = "Arbiter is not available to student accounts.";
const ADMIN_ONLY = "Only admins can manage clubs.";
const NO_CLUB_ACCESS = "You do not have access to this club.";
const ROSTER_READ_ONLY = "Only the head coach or an admin can change this roster.";
const UNKNOWN_HANDLE = "No account with that handle.";
const CLUB_NOT_FOUND = "Club not found.";
const PLAYER_NOT_FOUND = "Player not found.";
const ASSISTANT_NOT_FOUND = "Assistant not found.";
const COACH_ROLE_REQUIRED = "The assigned coach must have the coach role.";
const ASSISTANT_ROLE_REQUIRED = "Assistants must be non-student accounts.";
const ASSISTANT_IS_COACH = "The head coach cannot also be an assistant.";
const ASSISTANT_DUPLICATE = "That account is already an assistant for this club.";
const RATING_WRITE_FORBIDDEN = "Only the head coach or an admin can rate games.";
const INVALID_RATING_BATCH = "Invalid rating batch payload.";
const UNKNOWN_RATING_PLAYER = "The batch references a player who is not in this club.";
const DUPLICATE_RATING_REF = "One or more games in this batch were already rated.";
const HALL_TOURNAMENT_NOT_FOUND = "Hall tournament not found.";
const HALL_TOURNAMENT_NOT_FINISHED = "Only finished Hall tournaments can be rated.";
const HALL_TOURNAMENT_NO_GAMES =
  "This Hall tournament has no completed games with two known players.";
const HALL_UNMAPPED_PLAYERS = "Add or correct these KibitzIDs on the roster before rating: ";
const HALL_ALREADY_RATED =
  "All completed games from this Hall tournament are already rated for this club.";
const SELF_PAIRING = "A player cannot be paired against themselves.";

const ClubCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  coachHandle: z.string().trim().min(2).max(64),
});

const ClubUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    coachHandle: z.string().trim().min(2).max(64).optional(),
  })
  .refine((value) => value.name !== undefined || value.coachHandle !== undefined);

const StaffSchema = z.object({ handle: z.string().trim().min(2).max(64) });

const PlayerInputSchema = z.object({
  fullName: z.string().trim().min(1).max(120),
  kibitzId: z.string().trim().max(64),
  rating: z.number().int().min(0).max(4000).nullable(),
  group: z.enum(PLAYER_GROUPS),
});

const RatingGameSchema = z
  .object({
    whitePlayerId: z.string().uuid(),
    blackPlayerId: z.string().uuid(),
    result: z.enum(RATING_GAME_RESULTS),
  })
  .refine((value) => value.whitePlayerId !== value.blackPlayerId, {
    message: SELF_PAIRING,
  });

const FreePlayBatchSchema = z.object({
  games: z.array(RatingGameSchema).min(1).max(500),
});

const HallImportSchema = z.object({
  tournamentId: z.string().uuid(),
});

export interface CreateArbiterAppOptions {
  repository?: ArbiterRepository;
  authConfig?: SessionJwtConfig;
  rateLimits?: { enabled?: boolean; now?: () => number };
  trustProxy?: boolean;
}

const WRITE_METHODS: Record<string, true> = {
  POST: true,
  PATCH: true,
  DELETE: true,
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

/** Per-club capability of the signed-in viewer, or `null` when they may not read the club. */
function resolveAccess(viewer: Viewer, club: ClubData): ClubAccess | null {
  if (viewer.role === "student") return null;
  if (viewer.role === "admin") return "admin";
  if (club.coachUserId === viewer.sub) return "coach";
  if (club.assistants.some((assistant) => assistant.userId === viewer.sub)) return "assistant";
  return null;
}

function withAccess(club: ClubData, access: ClubAccess): Club {
  return { ...club, access };
}

type ClubAuthorization =
  | { ok: true; club: ClubData; access: ClubAccess }
  | { ok: false; status: 400 | 403 | 404; error: string };

export function createArbiterApp(options: CreateArbiterAppOptions = {}) {
  const repository = options.repository ?? new InMemoryArbiterRepository();
  const authConfig = options.authConfig ?? resolveAuthConfig(process.env);
  const trustProxy = options.trustProxy ?? process.env["TRUST_PROXY"] === "true";
  const rateLimitsEnabled = options.rateLimits?.enabled ?? true;
  const app = new Hono();

  const globalLimiter = createWindowRateLimiter({
    windowMs: 60_000,
    max: 300,
    now: options.rateLimits?.now,
  });
  const writeLimiter = createWindowRateLimiter({
    windowMs: 60_000,
    max: 60,
    now: options.rateLimits?.now,
  });

  app.use(
    "*",
    suiteHttp({
      authConfig,
      methods: "GET, POST, PATCH, DELETE, OPTIONS",
      secure: process.env.NODE_ENV === "production",
    }),
  );
  if (rateLimitsEnabled) {
    app.use(
      "*",
      rateLimitMiddleware(globalLimiter, (c) => clientIp(c, { trustProxy })),
    );
  }

  app.use("/api/*", async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });

  async function authenticateRequest(c: Context): Promise<Viewer | null> {
    const session = await resolveSessionUser(
      {
        authorization: c.req.header("authorization"),
        cookie: c.req.header("cookie"),
      },
      authConfig,
      (userId) => repository.findUserById(userId),
    );
    if (!session) return null;
    return { sub: session.sub, handle: session.handle, role: session.role };
  }

  if (rateLimitsEnabled) {
    app.use("/api/*", async (c, next) => {
      if (WRITE_METHODS[c.req.method] === true) {
        const viewer = await authenticateRequest(c);
        if (viewer) {
          const decision = writeLimiter.consume(viewer.sub);
          if (!decision.allowed) {
            return tooManyRequests(c, decision.retryAfterSeconds);
          }
        }
      }
      await next();
    });
  }

  async function authorizeClub(viewer: Viewer, clubId: string): Promise<ClubAuthorization> {
    if (viewer.role === "student") return { ok: false, status: 403, error: STUDENT_FORBIDDEN };
    if (!isUuid(clubId)) return { ok: false, status: 400, error: "Invalid club ID." };
    const club = await repository.getClub(clubId);
    if (!club) return { ok: false, status: 404, error: CLUB_NOT_FOUND };
    const access = resolveAccess(viewer, club);
    if (!access) return { ok: false, status: 403, error: NO_CLUB_ACCESS };
    return { ok: true, club, access };
  }

  async function resolveCoach(coachHandle: string) {
    const user = await repository.findUserByHandle(coachHandle);
    if (!user) return { ok: false as const, status: 404 as const, error: UNKNOWN_HANDLE };
    if (user.role !== "coach") {
      return { ok: false as const, status: 400 as const, error: COACH_ROLE_REQUIRED };
    }
    return { ok: true as const, user };
  }

  app.get("/health", (c) => c.json({ status: "ok", service: "arbiter" }));

  app.get("/api/clubs", async (c) => {
    const viewer = await authenticateRequest(c);
    if (!viewer) return c.json({ error: SIGN_IN_REQUIRED }, 401);
    if (viewer.role === "student") return c.json({ error: STUDENT_FORBIDDEN }, 403);

    const clubData =
      viewer.role === "admin"
        ? await repository.listAllClubs()
        : await repository.listClubsForUser(viewer.sub);

    const clubs: Club[] = [];
    for (const club of clubData) {
      const access = resolveAccess(viewer, club);
      if (access) clubs.push(withAccess(club, access));
    }

    return c.json({ viewer, clubs });
  });

  app.post("/api/clubs", requestBodyLimit(), async (c) => {
    const viewer = await authenticateRequest(c);
    if (!viewer) return c.json({ error: SIGN_IN_REQUIRED }, 401);
    if (viewer.role !== "admin") return c.json({ error: ADMIN_ONLY }, 403);

    const parsed = ClubCreateSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Invalid club payload." }, 400);

    const coach = await resolveCoach(parsed.data.coachHandle);
    if (!coach.ok) return c.json({ error: coach.error }, coach.status);

    const club = await repository.createClub({
      name: parsed.data.name,
      coachUserId: coach.user.id,
      createdByUserId: viewer.sub,
    });

    return c.json({ club: withAccess(club, "admin") }, 201);
  });

  app.patch("/api/clubs/:clubId", requestBodyLimit(), async (c) => {
    const viewer = await authenticateRequest(c);
    if (!viewer) return c.json({ error: SIGN_IN_REQUIRED }, 401);
    if (viewer.role !== "admin") return c.json({ error: ADMIN_ONLY }, 403);

    const parsed = ClubUpdateSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Invalid club payload." }, 400);

    let coachUserId: string | undefined;
    if (parsed.data.coachHandle !== undefined) {
      const coach = await resolveCoach(parsed.data.coachHandle);
      if (!coach.ok) return c.json({ error: coach.error }, coach.status);
      coachUserId = coach.user.id;
    }

    const clubId = c.req.param("clubId");
    if (!isUuid(clubId)) return c.json({ error: "Invalid club ID." }, 400);
    const club = await repository.updateClub({
      clubId,
      name: parsed.data.name,
      coachUserId,
    });
    if (!club) return c.json({ error: CLUB_NOT_FOUND }, 404);

    return c.json({ club: withAccess(club, "admin") });
  });

  app.delete("/api/clubs/:clubId", async (c) => {
    const viewer = await authenticateRequest(c);
    if (!viewer) return c.json({ error: SIGN_IN_REQUIRED }, 401);
    if (viewer.role !== "admin") return c.json({ error: ADMIN_ONLY }, 403);

    const clubId = c.req.param("clubId");
    if (!isUuid(clubId)) return c.json({ error: "Invalid club ID." }, 400);
    const deleted = await repository.deleteClub(clubId);
    if (!deleted) return c.json({ error: CLUB_NOT_FOUND }, 404);
    return c.json({ ok: true });
  });

  app.post("/api/clubs/:clubId/assistants", requestBodyLimit(), async (c) => {
    const viewer = await authenticateRequest(c);
    if (!viewer) return c.json({ error: SIGN_IN_REQUIRED }, 401);
    if (viewer.role !== "admin") return c.json({ error: ADMIN_ONLY }, 403);

    const parsed = StaffSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Invalid staff payload." }, 400);

    const clubId = c.req.param("clubId");
    if (!isUuid(clubId)) return c.json({ error: "Invalid club ID." }, 400);
    const club = await repository.getClub(clubId);
    if (!club) return c.json({ error: CLUB_NOT_FOUND }, 404);

    const user = await repository.findUserByHandle(parsed.data.handle);
    if (!user) return c.json({ error: UNKNOWN_HANDLE }, 404);
    if (user.role === "student") return c.json({ error: ASSISTANT_ROLE_REQUIRED }, 400);
    if (user.id === club.coachUserId) return c.json({ error: ASSISTANT_IS_COACH }, 400);

    const result = await repository.addAssistant(clubId, user.id);
    if (result === "club_not_found") return c.json({ error: CLUB_NOT_FOUND }, 404);
    if (result === "head_coach") return c.json({ error: ASSISTANT_IS_COACH }, 400);
    if (result === "already_assistant") return c.json({ error: ASSISTANT_DUPLICATE }, 409);

    const updated = await repository.getClub(clubId);
    if (!updated) return c.json({ error: CLUB_NOT_FOUND }, 404);
    return c.json({ club: withAccess(updated, "admin") });
  });

  app.delete("/api/clubs/:clubId/assistants/:userId", async (c) => {
    const viewer = await authenticateRequest(c);
    if (!viewer) return c.json({ error: SIGN_IN_REQUIRED }, 401);
    if (viewer.role !== "admin") return c.json({ error: ADMIN_ONLY }, 403);

    const clubId = c.req.param("clubId");
    const userId = c.req.param("userId");
    if (!isUuid(clubId) || !isUuid(userId)) {
      return c.json({ error: "Invalid identifier." }, 400);
    }
    const removed = await repository.removeAssistant(clubId, userId);
    if (removed === "not_found") {
      const club = await repository.getClub(clubId);
      if (!club) return c.json({ error: CLUB_NOT_FOUND }, 404);
      return c.json({ error: ASSISTANT_NOT_FOUND }, 404);
    }

    const updated = await repository.getClub(clubId);
    if (!updated) return c.json({ error: CLUB_NOT_FOUND }, 404);
    return c.json({ club: withAccess(updated, "admin") });
  });

  app.post("/api/clubs/:clubId/players", requestBodyLimit(), async (c) => {
    const viewer = await authenticateRequest(c);
    if (!viewer) return c.json({ error: SIGN_IN_REQUIRED }, 401);

    const authorization = await authorizeClub(viewer, c.req.param("clubId"));
    if (!authorization.ok) return c.json({ error: authorization.error }, authorization.status);
    if (authorization.access === "assistant") return c.json({ error: ROSTER_READ_ONLY }, 403);

    const parsed = PlayerInputSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Invalid player payload." }, 400);

    const player = await repository.createPlayer({
      clubId: authorization.club.id,
      fullName: parsed.data.fullName,
      kibitzId: parsed.data.kibitzId,
      rating: parsed.data.rating,
      group: parsed.data.group as PlayerGroup,
    });
    return c.json({ player }, 201);
  });

  app.patch("/api/clubs/:clubId/players/:playerId", requestBodyLimit(), async (c) => {
    const viewer = await authenticateRequest(c);
    if (!viewer) return c.json({ error: SIGN_IN_REQUIRED }, 401);

    const authorization = await authorizeClub(viewer, c.req.param("clubId"));
    if (!authorization.ok) return c.json({ error: authorization.error }, authorization.status);
    if (authorization.access === "assistant") return c.json({ error: ROSTER_READ_ONLY }, 403);

    const parsed = PlayerInputSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Invalid player payload." }, 400);

    const playerId = c.req.param("playerId");
    if (!isUuid(playerId)) return c.json({ error: "Invalid player ID." }, 400);

    const player = await repository.updatePlayer({
      clubId: authorization.club.id,
      playerId,
      fullName: parsed.data.fullName,
      kibitzId: parsed.data.kibitzId,
      rating: parsed.data.rating,
      group: parsed.data.group as PlayerGroup,
    });
    if (!player) return c.json({ error: PLAYER_NOT_FOUND }, 404);
    return c.json({ player });
  });

  app.delete("/api/clubs/:clubId/players/:playerId", async (c) => {
    const viewer = await authenticateRequest(c);
    if (!viewer) return c.json({ error: SIGN_IN_REQUIRED }, 401);

    const authorization = await authorizeClub(viewer, c.req.param("clubId"));
    if (!authorization.ok) return c.json({ error: authorization.error }, authorization.status);
    if (authorization.access === "assistant") return c.json({ error: ROSTER_READ_ONLY }, 403);

    const playerId = c.req.param("playerId");
    if (!isUuid(playerId)) return c.json({ error: "Invalid player ID." }, 400);
    const deleted = await repository.deletePlayer(authorization.club.id, playerId);
    if (!deleted) return c.json({ error: PLAYER_NOT_FOUND }, 404);
    return c.json({ ok: true });
  });

  app.get("/api/clubs/:clubId/rating-games", async (c) => {
    const viewer = await authenticateRequest(c);
    if (!viewer) return c.json({ error: SIGN_IN_REQUIRED }, 401);

    const authorization = await authorizeClub(viewer, c.req.param("clubId"));
    if (!authorization.ok) return c.json({ error: authorization.error }, authorization.status);

    return c.json({ games: await repository.listRatingGames(authorization.club.id) });
  });

  app.get("/api/clubs/:clubId/hall-tournaments", async (c) => {
    const viewer = await authenticateRequest(c);
    if (!viewer) return c.json({ error: SIGN_IN_REQUIRED }, 401);

    const authorization = await authorizeClub(viewer, c.req.param("clubId"));
    if (!authorization.ok) return c.json({ error: authorization.error }, authorization.status);

    const clubId = authorization.club.id;
    const isAdmin = viewer.role === "admin";
    const [found, games] = await Promise.all([
      repository.listHallTournamentsForClub(clubId, isAdmin),
      repository.listRatingGames(clubId),
    ]);
    const ratedRefs = new Set(
      games
        .filter((game) => game.source === "hall" && game.sourceRef !== null)
        .map((game) => game.sourceRef as string),
    );

    const tournaments = found
      .map((tournament) => summarizeHallTournament(tournament, authorization.club.players, ratedRefs))
      .sort((left, right) => left.title.localeCompare(right.title));

    return c.json({ tournaments });
  });

  app.post("/api/clubs/:clubId/rating-batches/free-play", requestBodyLimit(), async (c) => {
    const viewer = await authenticateRequest(c);
    if (!viewer) return c.json({ error: SIGN_IN_REQUIRED }, 401);

    const authorization = await authorizeClub(viewer, c.req.param("clubId"));
    if (!authorization.ok) return c.json({ error: authorization.error }, authorization.status);
    if (authorization.access === "assistant") {
      return c.json({ error: RATING_WRITE_FORBIDDEN }, 403);
    }

    const parsed = FreePlayBatchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: INVALID_RATING_BATCH }, 400);

    const result = await repository.rateGames({
      clubId: authorization.club.id,
      source: "free_play",
      initialRating: DEFAULT_INITIAL_RATING,
      kFactor: DEFAULT_K_FACTOR,
      games: parsed.data.games,
    });
    if (!result.ok) {
      if (result.error === "unknown_players") {
        return c.json({ error: UNKNOWN_RATING_PLAYER }, 400);
      }
      if (result.error === "duplicate_source_refs") {
        return c.json({ error: DUPLICATE_RATING_REF }, 409);
      }
      return c.json({ error: CLUB_NOT_FOUND }, 404);
    }

    return c.json(
      { games: result.games, players: result.players, skipped: result.skipped },
      201,
    );
  });

  app.post("/api/clubs/:clubId/rating-batches/hall", requestBodyLimit(), async (c) => {
    const viewer = await authenticateRequest(c);
    if (!viewer) return c.json({ error: SIGN_IN_REQUIRED }, 401);

    const authorization = await authorizeClub(viewer, c.req.param("clubId"));
    if (!authorization.ok) return c.json({ error: authorization.error }, authorization.status);
    if (authorization.access === "assistant") {
      return c.json({ error: RATING_WRITE_FORBIDDEN }, 403);
    }

    const parsed = HallImportSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Invalid Hall tournament payload." }, 400);

    const tournament = await repository.getHallTournamentForClub(
      authorization.club.id,
      parsed.data.tournamentId,
      viewer.role === "admin",
    );
    if (!tournament) return c.json({ error: HALL_TOURNAMENT_NOT_FOUND }, 404);
    if (tournament.status !== "finished") {
      return c.json({ error: HALL_TOURNAMENT_NOT_FINISHED }, 400);
    }

    const ratable = tournament.games.filter(
      (game): game is HallGameRecord & { result: RatingGameResult } =>
        game.whiteHandle !== null &&
        game.blackHandle !== null &&
        isRatingGameResult(game.result),
    );
    if (ratable.length === 0) return c.json({ error: HALL_TOURNAMENT_NO_GAMES }, 400);

    const clubId = authorization.club.id;
    const existing = await repository.listRatingGames(clubId);
    const ratedRefs = new Set(
      existing
        .filter((game) => game.source === "hall" && game.sourceRef !== null)
        .map((game) => game.sourceRef as string),
    );
    const pending = ratable.filter((game) => !ratedRefs.has(game.id));
    if (pending.length === 0) return c.json({ error: HALL_ALREADY_RATED }, 409);

    const drafts: RatingGameDraft[] = [];
    const unmapped = new Set<string>();
    for (const game of pending) {
      const mapping = mapHallGame(authorization.club.players, game);
      if (mapping.kind === "unmapped") {
        for (const handle of mapping.handles) unmapped.add(handle);
        continue;
      }
      if (mapping.kind !== "mapped") continue;
      drafts.push({
        whitePlayerId: mapping.whitePlayerId,
        blackPlayerId: mapping.blackPlayerId,
        result: game.result,
        sourceRef: game.id,
      });
    }
    if (unmapped.size > 0) {
      const handles = [...unmapped]
        .sort()
        .map((handle) => `@${handle}`)
        .join(", ");
      return c.json({ error: `${HALL_UNMAPPED_PLAYERS}${handles}` }, 400);
    }
    if (drafts.some((draft) => draft.whitePlayerId === draft.blackPlayerId)) {
      return c.json({ error: SELF_PAIRING }, 400);
    }
    if (drafts.length === 0) return c.json({ error: HALL_TOURNAMENT_NO_GAMES }, 400);

    const result = await repository.rateGames({
      clubId,
      source: "hall",
      initialRating: DEFAULT_INITIAL_RATING,
      kFactor: DEFAULT_K_FACTOR,
      games: drafts,
    });
    if (!result.ok) {
      if (result.error === "unknown_players") {
        return c.json({ error: UNKNOWN_RATING_PLAYER }, 400);
      }
      if (result.error === "duplicate_source_refs") {
        return c.json({ error: DUPLICATE_RATING_REF }, 409);
      }
      return c.json({ error: CLUB_NOT_FOUND }, 404);
    }
    if (result.games.length === 0) return c.json({ error: HALL_ALREADY_RATED }, 409);

    return c.json(
      {
        games: result.games,
        players: result.players,
        skipped: result.skipped,
        tournamentTitle: tournament.title,
      },
      201,
    );
  });

  return app;
}
