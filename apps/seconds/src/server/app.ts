import {
  extractSessionToken,
  isAllowedSuiteOrigin,
  resolveAuthConfig,
  verifySessionToken,
  type SessionJwtConfig,
} from "@suite/auth-core";
import { buildTwoUpScoresheetPdf } from "@suite/print-kit/scoresheet";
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
  dueAt: string | null;
  completedAt: string | null;
  studentEmoji: StudentEmoji | null;
  createdAt: string;
}

export interface CreateSecondsAppOptions {
  authConfig?: SessionJwtConfig;
  repository?: AssignmentRepository;
}

function toAssignedWorkbookDto(record: AssignmentRecord): AssignedWorkbookDto {
  return {
    assignmentId: record.assignmentId,
    studyId: record.studyId,
    title: record.title,
    description: record.description,
    coachHandle: record.coachHandle,
    dueAt: record.dueAt,
    completedAt: record.completedAt,
    studentEmoji: record.studentEmoji,
    createdAt: record.createdAt,
  };
}

export function createSecondsApp(options: CreateSecondsAppOptions = {}) {
  const authConfig = options.authConfig ?? resolveAuthConfig(process.env);
  const repository = options.repository ?? new InMemoryAssignmentRepository();
  const app = new Hono();

  app.use("*", async (c, next) => {
    const origin = c.req.header("origin");
    const allowedOrigin = origin && isAllowedSuiteOrigin(origin, authConfig) ? origin : null;
    if (allowedOrigin) {
      c.header("Access-Control-Allow-Origin", allowedOrigin);
      c.header("Access-Control-Allow-Credentials", "true");
      c.header("Access-Control-Allow-Methods", "GET, OPTIONS");
      c.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
      c.header("Vary", "Origin");
    }
    if (c.req.method === "OPTIONS") {
      return c.body(null, allowedOrigin ? 204 : 403);
    }
    await next();
  });

  app.get("/health", (c) => c.json({ status: "ok", service: "seconds" }));

  app.get("/api/assignments", async (c) => {
    const token = extractSessionToken({
      authorization: c.req.header("authorization"),
      cookie: c.req.header("cookie"),
    });
    if (!token) {
      return c.json({ error: SIGN_IN_REQUIRED_MESSAGE }, 401);
    }
    const verified = await verifySessionToken(token, authConfig);
    if (!verified.valid || !verified.payload) {
      return c.json({ error: SIGN_IN_REQUIRED_MESSAGE }, 401);
    }

    const viewer = verified.payload;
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
