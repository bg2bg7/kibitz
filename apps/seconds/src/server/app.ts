import { resolveAuthConfig, type SessionJwtConfig } from "@suite/auth-core";
import { buildTwoUpScoresheetPdf } from "@suite/print-kit/scoresheet";
import {
  clientIp,
  createWindowRateLimiter,
  rateLimitMiddleware,
  resolveSessionUser,
  suiteHttp,
} from "@suite/server-kit";
import { Hono } from "hono";
import {
  InMemoryAssignmentRepository,
  type AssignmentRecord,
  type AssignmentRepository,
  type StudentEmoji,
} from "./repository.js";

const SIGN_IN_REQUIRED_MESSAGE = "Sign in with Kibitz ID to view assigned workbooks.";
const SCORESHEET_FILENAME = "kibitz-scoresheets-letter.pdf";

export interface AssignedWorkbookDto {
  assignmentId: string;
  studyId: string;
  title: string;
  description: string;
  coachHandle: string;
  coachActive: boolean;
  materialAccessible: boolean;
  dueAt: string | null;
  completedAt: string | null;
  studentEmoji: StudentEmoji | null;
  createdAt: string;
}

export interface CreateSecondsAppOptions {
  authConfig?: SessionJwtConfig;
  repository?: AssignmentRepository;
  rateLimits?: { enabled?: boolean; now?: () => number };
  trustProxy?: boolean;
}

function toAssignedWorkbookDto(record: AssignmentRecord): AssignedWorkbookDto {
  return {
    assignmentId: record.assignmentId,
    studyId: record.studyId,
    title: record.title,
    description: record.materialAccessible ? record.description : "",
    coachHandle: record.coachHandle,
    coachActive: record.coachActive,
    materialAccessible: record.materialAccessible,
    dueAt: record.dueAt,
    completedAt: record.completedAt,
    studentEmoji: record.studentEmoji,
    createdAt: record.createdAt,
  };
}

export function createSecondsApp(options: CreateSecondsAppOptions = {}) {
  const authConfig = options.authConfig ?? resolveAuthConfig(process.env);
  const repository = options.repository ?? new InMemoryAssignmentRepository();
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

  app.get("/health", (c) => c.json({ status: "ok", service: "seconds" }));

  app.get("/api/assignments", async (c) => {
    const viewer = await resolveSessionUser(
      {
        authorization: c.req.header("authorization"),
        cookie: c.req.header("cookie"),
      },
      authConfig,
      (userId) => repository.findUserById(userId),
    );
    if (!viewer) {
      return c.json({ error: SIGN_IN_REQUIRED_MESSAGE }, 401);
    }

    try {
      const records = await repository.listAssignmentsForStudent(viewer.sub);
      c.header("Cache-Control", "no-store");
      return c.json({
        viewer: { sub: viewer.sub, handle: viewer.handle, role: viewer.role },
        items: records.map(toAssignedWorkbookDto),
      });
    } catch (error) {
      console.error("[seconds] failed to load assigned workbooks", error);
      return c.json({ error: "Failed to load assigned workbooks." }, 500);
    }
  });

  app.get("/api/scoresheets.pdf", (c) => {
    const pdf = new Uint8Array(buildTwoUpScoresheetPdf());
    return c.body(pdf, 200, {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${SCORESHEET_FILENAME}"`,
      "Content-Length": String(pdf.byteLength),
      "Cache-Control": "public, max-age=3600",
    });
  });

  return app;
}
