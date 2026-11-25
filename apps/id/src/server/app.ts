import {
  BCRYPT_COST,
  OPAQUE_LINK_INTENT_RESPONSE,
  buildClearSessionCookieHeader,
  buildSessionCookieHeader,
  hashPassword,
  normalizeHandle,
  resolveAuthConfig,
  signSessionToken,
  verifyPassword,
  type SessionJwtConfig,
  type SessionPayload,
} from "@suite/auth-core";
import {
  clientIp,
  createWindowRateLimiter,
  rateLimitMiddleware,
  requestBodyLimit,
  resolveSessionUser,
  suiteHttp,
  tooManyRequests,
  type WindowRateLimiter,
} from "@suite/server-kit";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { InMemoryIdentityRepository, type IdentityRepository } from "./repository.js";

const HANDLE_REGEX = /^[a-zA-Z0-9_-]{2,32}$/;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const FIFTEEN_MINUTES_MS = 15 * MINUTE_MS;

/**
 * Fixed bcrypt cost-12 hash of a throwaway password. Login always runs one bcrypt verification so
 * response timing never reveals whether a handle exists.
 */
export const DUMMY_PASSWORD_HASH =
  "$2b$12$YfGyPFNYTAbsQ2IjsMhetOrUeTiMLNV0VzCtU9g4RMqRAiT3wIQhW";

const LoginBodySchema = z.object({
  handle: z.string().trim().min(2).max(64),
  password: z.string().min(1).max(256),
});

const RegisterBodySchema = z.object({
  inviteCode: z.string().trim().min(4).max(64),
  handle: z
    .string()
    .trim()
    .regex(
      HANDLE_REGEX,
      "Handle must be 2–32 characters using only letters, numbers, underscores, or hyphens (no email addresses).",
    ),
  password: z.string().min(10, "Password must be at least 10 characters.").max(256),
});

const InviteCreateBodySchema = z.object({
  assignedRole: z.enum(["admin", "moderator", "coach", "student"]),
  maxUses: z.number().int().min(1).max(500).default(1),
  programId: z.string().uuid().nullable().optional(),
  expiresInHours: z.number().int().min(1).max(720).nullable().optional(),
});

const LinkIntentBodySchema = z.object({
  targetHandle: z.string().trim().min(2).max(64),
});

export interface CreateIdAppOptions {
  repository?: IdentityRepository;
  authConfig?: SessionJwtConfig;
  bcryptCost?: number;
  rateLimits?: { enabled?: boolean; now?: () => number };
  trustProxy?: boolean;
  passwordVerifier?: typeof verifyPassword;
}

export function createIdApp(options: CreateIdAppOptions = {}) {
  const repository = options.repository ?? new InMemoryIdentityRepository();
  const authConfig = options.authConfig ?? resolveAuthConfig(process.env);
  const bcryptCost = options.bcryptCost ?? BCRYPT_COST;
  const passwordVerifier = options.passwordVerifier ?? verifyPassword;
  const trustProxy = options.trustProxy ?? process.env["TRUST_PROXY"] === "true";
  const rateLimitsEnabled = options.rateLimits?.enabled ?? true;
  const now = options.rateLimits?.now;
  const app = new Hono();

  const globalLimiter = createWindowRateLimiter({ windowMs: MINUTE_MS, max: 300, now });
  const loginIpLimiter = createWindowRateLimiter({
    windowMs: FIFTEEN_MINUTES_MS,
    max: 20,
    now,
  });
  const loginAccountLimiter = createWindowRateLimiter({
    windowMs: FIFTEEN_MINUTES_MS,
    max: 10,
    now,
  });
  const registerLimiter = createWindowRateLimiter({ windowMs: HOUR_MS, max: 20, now });
  const inviteLimiter = createWindowRateLimiter({ windowMs: HOUR_MS, max: 60, now });
  const linkIntentLimiter = createWindowRateLimiter({ windowMs: HOUR_MS, max: 60, now });

  app.use(
    "*",
    suiteHttp({
      authConfig,
      methods: "GET, POST, DELETE, OPTIONS",
      secure: process.env.NODE_ENV === "production",
    }),
  );
  if (rateLimitsEnabled) {
    app.use(
      "*",
      rateLimitMiddleware(globalLimiter, (c) => clientIp(c, { trustProxy })),
    );
  }

  function enforce(
    limiter: WindowRateLimiter,
    key: string,
    c: Context,
  ): Response | null {
    if (!rateLimitsEnabled) {
      return null;
    }
    const decision = limiter.consume(key);
    return decision.allowed ? null : tooManyRequests(c, decision.retryAfterSeconds);
  }

  function requestIp(c: Context): string {
    return clientIp(c, { trustProxy });
  }

  async function authenticateRequest(c: Context): Promise<SessionPayload | null> {
    const cookieHeader = c.req.header("cookie");
    const session = await resolveSessionUser(
      {
        authorization: c.req.header("authorization"),
        cookie: cookieHeader,
      },
      authConfig,
      (userId) => repository.findUserById(userId),
    );
    if (!session) {
      if (cookieHeader) {
        c.header("Set-Cookie", buildClearSessionCookieHeader(authConfig));
      }
      return null;
    }

    return {
      ...session,
      programIds: await repository.getUserProgramIds(session.sub),
    };
  }

  app.get("/health", (c) =>
    c.json({
      status: "ok",
      service: "id",
      registrationMode: "invite-only",
    }),
  );

  app.get("/auth/session", async (c) => {
    c.header("Cache-Control", "no-store");
    const user = await authenticateRequest(c);
    if (!user) {
      return c.json({ authenticated: false, user: null });
    }
    return c.json({ authenticated: true, user });
  });

  app.post("/auth/login", requestBodyLimit(), async (c) => {
    c.header("Cache-Control", "no-store");
    const parsed = LoginBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "Handle and password are required." }, 400);
    }

    const ipKey = requestIp(c);
    const ipLimited = enforce(loginIpLimiter, ipKey, c);
    if (ipLimited) return ipLimited;
    const accountLimited = enforce(
      loginAccountLimiter,
      `${ipKey}:${normalizeHandle(parsed.data.handle)}`,
      c,
    );
    if (accountLimited) return accountLimited;

    const user = await repository.findUserByHandle(parsed.data.handle);
    const passwordOk = await passwordVerifier(
      parsed.data.password,
      user?.passwordHash ?? DUMMY_PASSWORD_HASH,
    );
    if (!user || !passwordOk) {
      return c.json({ error: "Invalid handle or password." }, 401);
    }

    const programIds = await repository.getUserProgramIds(user.id);
    const { token, payload } = await signSessionToken(
      {
        sub: user.id,
        handle: user.handle,
        role: user.role,
        programIds,
        ver: user.tokenVersion,
      },
      authConfig,
    );

    c.header("Set-Cookie", buildSessionCookieHeader(token, authConfig));
    return c.json({ user: payload });
  });

  app.post("/auth/register", requestBodyLimit(), async (c) => {
    c.header("Cache-Control", "no-store");
    const limited = enforce(registerLimiter, requestIp(c), c);
    if (limited) return limited;

    const parsed = RegisterBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? "Invalid registration payload.";
      return c.json({ error: firstIssue }, 400);
    }

    const inviteStatus = await repository.checkInviteCode(parsed.data.inviteCode);
    if (inviteStatus === "invite_expired") {
      return c.json({ error: "This invite code has expired." }, 400);
    }
    if (inviteStatus === "invite_exhausted") {
      return c.json({ error: "This invite code has reached its maximum uses." }, 400);
    }
    if (inviteStatus === "invalid_invite") {
      return c.json({ error: "Invalid invite code." }, 400);
    }

    const passwordHash = await hashPassword(parsed.data.password, bcryptCost);
    const result = await repository.redeemInviteAndCreateUser({
      inviteCode: parsed.data.inviteCode,
      handle: parsed.data.handle,
      passwordHash,
    });

    if (!result.ok) {
      if (result.code === "handle_taken") {
        return c.json({ error: "That handle is already taken." }, 409);
      }
      if (result.code === "invite_expired") {
        return c.json({ error: "This invite code has expired." }, 400);
      }
      if (result.code === "invite_exhausted") {
        return c.json({ error: "This invite code has reached its maximum uses." }, 400);
      }
      return c.json({ error: "Invalid invite code." }, 400);
    }

    const { token, payload } = await signSessionToken(
      {
        sub: result.user.id,
        handle: result.user.handle,
        role: result.user.role,
        programIds: result.programIds,
        ver: result.user.tokenVersion,
      },
      authConfig,
    );

    c.header("Set-Cookie", buildSessionCookieHeader(token, authConfig));
    return c.json({ user: payload }, 201);
  });

  app.post("/auth/logout", async (c) => {
    c.header("Cache-Control", "no-store");
    const session = await authenticateRequest(c);
    if (session) {
      await repository.bumpTokenVersion(session.sub);
    }
    c.header("Set-Cookie", buildClearSessionCookieHeader(authConfig));
    return c.json({ ok: true });
  });

  app.post("/invites", requestBodyLimit(), async (c) => {
    const session = await authenticateRequest(c);
    if (!session) {
      return c.json({ error: "Authentication required." }, 401);
    }
    if (session.role !== "admin" && session.role !== "coach") {
      return c.json({ error: "Only admins and coaches can issue invite codes." }, 403);
    }

    const limited = enforce(inviteLimiter, session.sub, c);
    if (limited) return limited;

    const parsed = InviteCreateBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "Invalid invite payload." }, 400);
    }

    if (session.role === "coach" && parsed.data.assignedRole !== "student") {
      return c.json({ error: "Coaches can only issue student invite codes." }, 403);
    }

    const programId = parsed.data.programId ?? null;
    if (programId) {
      if (session.role !== "admin") {
        const membership = await repository.findProgramMembership(session.sub, programId);
        if (!membership || (membership.role !== "director" && membership.role !== "coach")) {
          return c.json(
            { error: "Only admins can issue invites for programs they do not belong to." },
            403,
          );
        }
      }
      if (!(await repository.programExists(programId))) {
        return c.json({ error: "Unknown program." }, 400);
      }
    }

    const expiresAt = parsed.data.expiresInHours
      ? new Date(Date.now() + parsed.data.expiresInHours * 60 * 60 * 1000)
      : null;

    const invite = await repository.createInvite({
      createdByUserId: session.sub,
      assignedRole: parsed.data.assignedRole,
      programId,
      maxUses: parsed.data.maxUses,
      expiresAt,
    });

    return c.json({ invite }, 201);
  });

  app.get("/invites", async (c) => {
    const session = await authenticateRequest(c);
    if (!session) {
      return c.json({ error: "Authentication required." }, 401);
    }
    if (session.role !== "admin" && session.role !== "coach") {
      return c.json({ error: "Only admins and coaches can view invite codes." }, 403);
    }

    const invitesList = await repository.listInvites(
      session.role === "admin" ? undefined : { createdByUserId: session.sub },
    );
    return c.json({ invites: invitesList });
  });

  /**
   * Double-blind linking endpoint.
   * INVARIANT: Always returns HTTP 202 with an identical generic body regardless of whether
   * `targetHandle` exists or whether a mutual link just materialized. Zero notifications emitted.
   */
  app.post("/links/intent", requestBodyLimit(), async (c) => {
    const session = await authenticateRequest(c);
    if (!session) {
      return c.json({ error: "Authentication required." }, 401);
    }

    const limited = enforce(linkIntentLimiter, session.sub, c);
    if (limited) return limited;

    const parsed = LinkIntentBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "Invalid handle format." }, 400);
    }

    await repository.submitDoubleBlindLinkIntent({
      initiatorUserId: session.sub,
      initiatorHandle: session.handle,
      targetHandle: parsed.data.targetHandle,
    });

    return c.json(OPAQUE_LINK_INTENT_RESPONSE, 202);
  });

  app.get("/links", async (c) => {
    const session = await authenticateRequest(c);
    if (!session) {
      return c.json({ error: "Authentication required." }, 401);
    }
    const links = await repository.listActiveLinks(session.sub);
    return c.json({ links });
  });

  app.delete("/links/:peerUserId", async (c) => {
    const session = await authenticateRequest(c);
    if (!session) {
      return c.json({ error: "Authentication required." }, 401);
    }
    const peerUserId = c.req.param("peerUserId");
    if (!z.string().uuid().safeParse(peerUserId).success) {
      return c.json({ error: "Invalid peer user ID." }, 400);
    }
    const revoked = await repository.revokeActiveLink(session.sub, peerUserId);
    if (!revoked) {
      return c.json({ error: "Active link not found." }, 404);
    }
    return c.json({ revoked: true });
  });

  return app;
}
