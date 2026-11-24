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
import { InMemoryArbiterRepository, type ArbiterRepository, type ClubData } from "./repository.js";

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

/** Per-club capability of the signed-in viewer, or `null` when they may not read the club. */
function resolveAccess(viewer: Viewer, club: ClubData): ClubAccess | null {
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
  | { ok: false; status: 403 | 404; error: string };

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

    const club = await repository.updateClub({
      clubId: c.req.param("clubId"),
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

    const deleted = await repository.deleteClub(c.req.param("clubId"));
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
    const removed = await repository.removeAssistant(clubId, c.req.param("userId"));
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

    const player = await repository.updatePlayer({
      clubId: authorization.club.id,
      playerId: c.req.param("playerId"),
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

    const deleted = await repository.deletePlayer(authorization.club.id, c.req.param("playerId"));
    if (!deleted) return c.json({ error: PLAYER_NOT_FOUND }, 404);
    return c.json({ ok: true });
  });

  return app;
}
