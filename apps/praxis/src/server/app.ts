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
import { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";
import {
  InMemoryPraxisRepository,
  type AttemptRecord,
  type CoachAssignmentRecord,
  type PraxisConfig,
  type PraxisRepository,
  type StudentAssignmentRecord,
} from "./repository.js";

const MIN_TIME_LIMIT_SECONDS = 15;
const MAX_TIME_LIMIT_SECONDS = 600;
const DEFAULT_RECENT_ATTEMPTS = 10;
const MAX_RECENT_ATTEMPTS = 50;

const SIGN_IN_ASSIGNMENTS_MESSAGE = "Sign in with Kibitz ID to view Praxis exercises.";
const SIGN_IN_ATTEMPTS_MESSAGE = "Sign in with Kibitz ID to save Praxis scores.";
const COACH_ONLY_MESSAGE = "Only coach accounts can assign Praxis drills.";

const PraxisConfigSchema = z.object({
  timeLimitSeconds: z.number().int().min(MIN_TIME_LIMIT_SECONDS).max(MAX_TIME_LIMIT_SECONDS),
  orientation: z.enum(["white", "black"]),
  piecesVisible: z.boolean(),
  helperMarkers: z.boolean(),
});

const CreateAssignmentSchema = PraxisConfigSchema.extend({
  studentUserId: z.string().uuid(),
});

const CreateAttemptSchema = PraxisConfigSchema.extend({
  assignmentId: z.string().uuid().nullable().optional(),
  score: z.number().int().min(0).max(10_000),
  mistakes: z.number().int().min(0).max(10_000),
});

export interface PraxisConfigDto {
  timeLimitSeconds: number;
  orientation: "white" | "black";
  piecesVisible: boolean;
  helperMarkers: boolean;
}

export interface StudentAssignmentDto extends PraxisConfigDto {
  id: string;
  coachHandle: string;
  coachActive: boolean;
  completedAt: string | null;
  bestScore: number | null;
  createdAt: string;
}

export interface CoachAssignmentDto extends PraxisConfigDto {
  id: string;
  studentHandle: string;
  completedAt: string | null;
  bestScore: number | null;
  createdAt: string;
}

export interface AttemptDto extends PraxisConfigDto {
  id: string;
  assignmentId: string | null;
  score: number;
  mistakes: number;
  createdAt: string;
}

export interface CreatePraxisAppOptions {
  authConfig?: SessionJwtConfig;
  repository?: PraxisRepository;
  rateLimits?: { enabled?: boolean; now?: () => number };
  trustProxy?: boolean;
}

function configOf(record: PraxisConfig): PraxisConfigDto {
  return {
    timeLimitSeconds: record.timeLimitSeconds,
    orientation: record.orientation,
    piecesVisible: record.piecesVisible,
    helperMarkers: record.helperMarkers,
  };
}

function toStudentAssignmentDto(record: StudentAssignmentRecord): StudentAssignmentDto {
  return {
    id: record.id,
    coachHandle: record.coachHandle,
    coachActive: record.coachActive,
    ...configOf(record),
    completedAt: record.completedAt,
    bestScore: record.bestScore,
    createdAt: record.createdAt,
  };
}

function toCoachAssignmentDto(record: CoachAssignmentRecord): CoachAssignmentDto {
  return {
    id: record.id,
    studentHandle: record.studentHandle,
    ...configOf(record),
    completedAt: record.completedAt,
    bestScore: record.bestScore,
    createdAt: record.createdAt,
  };
}

function toAttemptDto(record: AttemptRecord): AttemptDto {
  return {
    id: record.id,
    assignmentId: record.assignmentId,
    ...configOf(record),
    score: record.score,
    mistakes: record.mistakes,
    createdAt: record.createdAt,
  };
}

export function createPraxisApp(options: CreatePraxisAppOptions = {}) {
  const authConfig = options.authConfig ?? resolveAuthConfig(process.env);
  const repository = options.repository ?? new InMemoryPraxisRepository();
  const trustProxy = options.trustProxy ?? process.env["TRUST_PROXY"] === "true";
  const rateLimitsEnabled = options.rateLimits?.enabled ?? true;
  const app = new Hono();

  const globalLimiter = createWindowRateLimiter({
    windowMs: 60_000,
    max: 120,
    now: options.rateLimits?.now,
  });
  const writeLimiter = createWindowRateLimiter({
    windowMs: 60_000,
    max: 30,
    now: options.rateLimits?.now,
  });

  app.use(
    "*",
    suiteHttp({
      authConfig,
      methods: "GET, POST, OPTIONS",
      secure: process.env.NODE_ENV === "production",
    }),
  );
  if (rateLimitsEnabled) {
    app.use(
      "*",
      rateLimitMiddleware(globalLimiter, (c) => clientIp(c, { trustProxy })),
    );
  }

  async function authenticate(c: Context) {
    return resolveSessionUser(
      {
        authorization: c.req.header("authorization"),
        cookie: c.req.header("cookie"),
      },
      authConfig,
      (userId) => repository.findUserById(userId),
    );
  }

  app.get("/health", (c) => c.json({ status: "ok", service: "praxis" }));

  app.get("/api/assignments", async (c) => {
    const viewer = await authenticate(c);
    if (!viewer) {
      return c.json({ error: SIGN_IN_ASSIGNMENTS_MESSAGE }, 401);
    }

    try {
      const assignedToMe = await repository.listAssignmentsForStudent(viewer.sub);
      const assignedByMe =
        viewer.role !== "student" ? await repository.listAssignmentsForCoach(viewer.sub) : [];
      c.header("Cache-Control", "no-store");
      return c.json({
        viewer: { sub: viewer.sub, handle: viewer.handle, role: viewer.role },
        assignedToMe: assignedToMe.map(toStudentAssignmentDto),
        assignedByMe: assignedByMe.map(toCoachAssignmentDto),
      });
    } catch (error) {
      console.error("[praxis] failed to load assignments", error);
      return c.json({ error: "Failed to load assignments." }, 500);
    }
  });

  app.get("/api/students", async (c) => {
    const viewer = await authenticate(c);
    if (!viewer) {
      return c.json({ error: SIGN_IN_ASSIGNMENTS_MESSAGE }, 401);
    }
    if (viewer.role === "student") {
      return c.json({ error: COACH_ONLY_MESSAGE }, 403);
    }

    try {
      const items = await repository.listLinkedStudents(viewer.sub);
      c.header("Cache-Control", "no-store");
      return c.json({ items });
    } catch (error) {
      console.error("[praxis] failed to load linked students", error);
      return c.json({ error: "Failed to load linked students." }, 500);
    }
  });

  app.post("/api/assignments", requestBodyLimit(), async (c) => {
    const viewer = await authenticate(c);
    if (!viewer) {
      return c.json({ error: SIGN_IN_ASSIGNMENTS_MESSAGE }, 401);
    }
    if (viewer.role === "student") {
      return c.json({ error: COACH_ONLY_MESSAGE }, 403);
    }

    const body = (await c.req.json().catch(() => null)) as unknown;
    const parsed = CreateAssignmentSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid drill settings." }, 400);
    }

    if (rateLimitsEnabled) {
      const decision = writeLimiter.consume(viewer.sub);
      if (!decision.allowed) {
        return tooManyRequests(c, decision.retryAfterSeconds);
      }
    }

    try {
      const student = await repository.findLinkedStudent(viewer.sub, parsed.data.studentUserId);
      if (!student) {
        return c.json({ error: "That student is not linked to your account." }, 403);
      }

      const assignment = await repository.createAssignment({
        coachUserId: viewer.sub,
        coachHandle: viewer.handle,
        studentUserId: student.id,
        studentHandle: student.handle,
        config: {
          timeLimitSeconds: parsed.data.timeLimitSeconds,
          orientation: parsed.data.orientation,
          piecesVisible: parsed.data.piecesVisible,
          helperMarkers: parsed.data.helperMarkers,
        },
      });
      return c.json({ assignment: toCoachAssignmentDto(assignment) }, 201);
    } catch (error) {
      console.error("[praxis] failed to create assignment", error);
      return c.json({ error: "Failed to create assignment." }, 500);
    }
  });

  app.post("/api/attempts", requestBodyLimit(), async (c) => {
    const viewer = await authenticate(c);
    if (!viewer) {
      return c.json({ error: SIGN_IN_ATTEMPTS_MESSAGE }, 401);
    }

    const body = (await c.req.json().catch(() => null)) as unknown;
    const parsed = CreateAttemptSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid attempt payload." }, 400);
    }

    if (rateLimitsEnabled) {
      const decision = writeLimiter.consume(viewer.sub);
      if (!decision.allowed) {
        return tooManyRequests(c, decision.retryAfterSeconds);
      }
    }

    let config: PraxisConfig = {
      timeLimitSeconds: parsed.data.timeLimitSeconds,
      orientation: parsed.data.orientation,
      piecesVisible: parsed.data.piecesVisible,
      helperMarkers: parsed.data.helperMarkers,
    };

    try {
      const assignmentId = parsed.data.assignmentId ?? null;
      if (assignmentId) {
        const assignment = await repository.findAssignmentForStudent(assignmentId, viewer.sub);
        if (!assignment) {
          return c.json({ error: "That exercise is not assigned to you." }, 403);
        }
        config = {
          timeLimitSeconds: assignment.timeLimitSeconds,
          orientation: assignment.orientation,
          piecesVisible: assignment.piecesVisible,
          helperMarkers: assignment.helperMarkers,
        };
      }

      const attempt = await repository.recordAttempt({
        userId: viewer.sub,
        assignmentId,
        score: parsed.data.score,
        mistakes: parsed.data.mistakes,
        config,
      });
      return c.json({ attempt: toAttemptDto(attempt) }, 201);
    } catch (error) {
      console.error("[praxis] failed to record attempt", error);
      return c.json({ error: "Failed to record attempt." }, 500);
    }
  });

  app.get("/api/attempts", async (c) => {
    const viewer = await authenticate(c);
    if (!viewer) {
      return c.json({ error: SIGN_IN_ATTEMPTS_MESSAGE }, 401);
    }

    const rawLimit = c.req.query("limit");
    let limit = DEFAULT_RECENT_ATTEMPTS;
    if (rawLimit !== undefined) {
      if (!/^\d+$/.test(rawLimit)) {
        return c.json({ error: "limit must be an integer between 1 and 50." }, 400);
      }
      limit = Number(rawLimit);
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_RECENT_ATTEMPTS) {
        return c.json({ error: "limit must be an integer between 1 and 50." }, 400);
      }
    }

    try {
      const items = await repository.listAttemptsForUser(viewer.sub, limit);
      c.header("Cache-Control", "no-store");
      return c.json({ items: items.map(toAttemptDto) });
    } catch (error) {
      console.error("[praxis] failed to load attempts", error);
      return c.json({ error: "Failed to load attempts." }, 500);
    }
  });

  return app;
}
