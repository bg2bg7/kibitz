import { resolveAuthConfig, signSessionToken, type UserRole } from "@suite/auth-core";
import { describe, expect, it } from "vitest";
import { createPraxisApp } from "./app.js";
import { InMemoryPraxisRepository } from "./repository.js";

const TEST_AUTH_CONFIG = resolveAuthConfig({
  AUTH_JWT_SECRET: "shared-cross-service-test-secret-over-32-bytes",
});

const COACH_ID = "11111111-1111-4111-8111-111111111111";
const STUDENT_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_STUDENT_ID = "44444444-4444-4444-8444-444444444444";
const PRAXIS_ORIGIN = "http://localhost:5177";

const COACH = { sub: COACH_ID, handle: "coach_alice", role: "coach" as UserRole };
const STUDENT = { sub: STUDENT_ID, handle: "student_sam", role: "student" as UserRole };
const OTHER = { sub: OTHER_STUDENT_ID, handle: "student_kai", role: "student" as UserRole };

const VALID_CONFIG = {
  timeLimitSeconds: 30,
  orientation: "black",
  piecesVisible: false,
  helperMarkers: false,
};

function buildRepository(): InMemoryPraxisRepository {
  const repository = new InMemoryPraxisRepository();
  repository.seedUser({ id: COACH_ID, handle: COACH.handle, role: COACH.role });
  repository.seedUser({ id: STUDENT_ID, handle: STUDENT.handle, role: STUDENT.role });
  repository.seedUser({ id: OTHER_STUDENT_ID, handle: OTHER.handle, role: OTHER.role });
  repository.linkStudent(COACH_ID, STUDENT_ID);
  return repository;
}

async function tokenFor(user: { sub: string; handle: string; role: UserRole }): Promise<string> {
  const { token } = await signSessionToken(
    { sub: user.sub, handle: user.handle, role: user.role, programIds: [], ver: 0 },
    TEST_AUTH_CONFIG,
  );
  return token;
}

interface RequestOptions {
  method?: string;
  token?: string;
  body?: unknown;
  origin?: string;
}

async function call(
  app: ReturnType<typeof createPraxisApp>,
  path: string,
  options: RequestOptions = {},
) {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers["cookie"] = `kibitz_session=${options.token}`;
  }
  if (options.origin) {
    headers["origin"] = options.origin;
  }
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
  }
  return app.request(path, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

describe("@suite/praxis server", () => {
  it("exposes /health", async () => {
    const app = createPraxisApp({ authConfig: TEST_AUTH_CONFIG, rateLimits: { enabled: false } });
    const health = await app.request("/health");
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: "ok", service: "praxis" });
  });

  it("rejects unauthenticated assignment requests with a sign-in prompt", async () => {
    const app = createPraxisApp({ authConfig: TEST_AUTH_CONFIG, rateLimits: { enabled: false } });
    const response = await app.request("/api/assignments");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: "Sign in with Kibitz ID to view Praxis exercises.",
    });
  });

  it("lets a coach assign a drill to a linked student and scopes visibility", async () => {
    const repository = buildRepository();
    const app = createPraxisApp({
      authConfig: TEST_AUTH_CONFIG,
      repository,
      rateLimits: { enabled: false },
    });
    const coachToken = await tokenFor(COACH);
    const studentToken = await tokenFor(STUDENT);
    const otherToken = await tokenFor(OTHER);

    const created = await call(app, "/api/assignments", {
      method: "POST",
      token: coachToken,
      origin: PRAXIS_ORIGIN,
      body: { ...VALID_CONFIG, studentUserId: STUDENT_ID },
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as {
      assignment: Record<string, unknown>;
    };
    expect(createdBody.assignment).toMatchObject({
      studentHandle: STUDENT.handle,
      ...VALID_CONFIG,
      completedAt: null,
      bestScore: null,
    });
    expect(createdBody.assignment).not.toHaveProperty("studentUserId");
    expect(createdBody.assignment).not.toHaveProperty("coachUserId");

    const studentView = await call(app, "/api/assignments", { token: studentToken });
    expect(studentView.status).toBe(200);
    const studentBody = (await studentView.json()) as {
      viewer: { sub: string; handle: string; role: string };
      assignedToMe: Array<Record<string, unknown>>;
      assignedByMe: unknown[];
    };
    expect(studentBody.viewer).toEqual({
      sub: STUDENT_ID,
      handle: STUDENT.handle,
      role: "student",
    });
    expect(studentBody.assignedToMe).toHaveLength(1);
    expect(studentBody.assignedToMe[0]).toMatchObject({
      coachHandle: COACH.handle,
      ...VALID_CONFIG,
    });
    expect(studentBody.assignedToMe[0]).not.toHaveProperty("studentUserId");
    expect(studentBody.assignedByMe).toEqual([]);

    const otherView = await call(app, "/api/assignments", { token: otherToken });
    expect(((await otherView.json()) as { assignedToMe: unknown[] }).assignedToMe).toEqual([]);

    const coachView = await call(app, "/api/assignments", { token: coachToken });
    const coachBody = (await coachView.json()) as {
      assignedToMe: unknown[];
      assignedByMe: Array<Record<string, unknown>>;
    };
    expect(coachBody.assignedToMe).toEqual([]);
    expect(coachBody.assignedByMe).toHaveLength(1);
    expect(coachBody.assignedByMe[0]).toMatchObject({ studentHandle: STUDENT.handle });
  });

  it("refuses to assign a drill to an unlinked student", async () => {
    const repository = buildRepository();
    const app = createPraxisApp({
      authConfig: TEST_AUTH_CONFIG,
      repository,
      rateLimits: { enabled: false },
    });
    const coachToken = await tokenFor(COACH);

    const response = await call(app, "/api/assignments", {
      method: "POST",
      token: coachToken,
      origin: PRAXIS_ORIGIN,
      body: { ...VALID_CONFIG, studentUserId: OTHER_STUDENT_ID },
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "That student is not linked to your account.",
    });
  });

  it("forbids students from listing links or creating assignments", async () => {
    const repository = buildRepository();
    const app = createPraxisApp({
      authConfig: TEST_AUTH_CONFIG,
      repository,
      rateLimits: { enabled: false },
    });
    const studentToken = await tokenFor(STUDENT);

    const students = await call(app, "/api/students", { token: studentToken });
    expect(students.status).toBe(403);
    expect(await students.json()).toEqual({
      error: "Only coach accounts can assign Praxis drills.",
    });

    const created = await call(app, "/api/assignments", {
      method: "POST",
      token: studentToken,
      origin: PRAXIS_ORIGIN,
      body: { ...VALID_CONFIG, studentUserId: OTHER_STUDENT_ID },
    });
    expect(created.status).toBe(403);
  });

  it("rejects invalid drill settings", async () => {
    const repository = buildRepository();
    const app = createPraxisApp({
      authConfig: TEST_AUTH_CONFIG,
      repository,
      rateLimits: { enabled: false },
    });
    const coachToken = await tokenFor(COACH);

    const response = await call(app, "/api/assignments", {
      method: "POST",
      token: coachToken,
      origin: PRAXIS_ORIGIN,
      body: { ...VALID_CONFIG, timeLimitSeconds: 5, studentUserId: STUDENT_ID },
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid drill settings." });
  });

  it("stores assigned attempts with the assignment config and tracks completion and best score", async () => {
    const repository = buildRepository();
    const app = createPraxisApp({
      authConfig: TEST_AUTH_CONFIG,
      repository,
      rateLimits: { enabled: false },
    });
    const coachToken = await tokenFor(COACH);
    const studentToken = await tokenFor(STUDENT);

    const created = await call(app, "/api/assignments", {
      method: "POST",
      token: coachToken,
      origin: PRAXIS_ORIGIN,
      body: { ...VALID_CONFIG, studentUserId: STUDENT_ID },
    });
    const assignmentId = ((await created.json()) as { assignment: { id: string } }).assignment.id;

    const submitted = await call(app, "/api/attempts", {
      method: "POST",
      token: studentToken,
      origin: PRAXIS_ORIGIN,
      body: {
        assignmentId,
        score: 5,
        mistakes: 2,
        timeLimitSeconds: 600,
        orientation: "white",
        piecesVisible: true,
        helperMarkers: true,
      },
    });
    expect(submitted.status).toBe(201);
    const submittedBody = (await submitted.json()) as { attempt: Record<string, unknown> };
    expect(submittedBody.attempt).toMatchObject({
      assignmentId,
      score: 5,
      mistakes: 2,
      ...VALID_CONFIG,
    });

    const studentView = await call(app, "/api/assignments", { token: studentToken });
    const studentBody = (await studentView.json()) as {
      assignedToMe: Array<{ completedAt: string | null; bestScore: number | null }>;
    };
    expect(studentBody.assignedToMe[0]?.completedAt).toEqual(expect.any(String));
    expect(studentBody.assignedToMe[0]?.bestScore).toBe(5);

    await call(app, "/api/attempts", {
      method: "POST",
      token: studentToken,
      origin: PRAXIS_ORIGIN,
      body: {
        assignmentId,
        score: 9,
        mistakes: 1,
        ...VALID_CONFIG,
      },
    });
    const afterHigher = await call(app, "/api/assignments", { token: studentToken });
    const afterBody = (await afterHigher.json()) as {
      assignedToMe: Array<{ bestScore: number | null }>;
    };
    expect(afterBody.assignedToMe[0]?.bestScore).toBe(9);
  });

  it("refuses an attempt for another student's assignment", async () => {
    const repository = buildRepository();
    const app = createPraxisApp({
      authConfig: TEST_AUTH_CONFIG,
      repository,
      rateLimits: { enabled: false },
    });
    const coachToken = await tokenFor(COACH);
    const otherToken = await tokenFor(OTHER);

    const created = await call(app, "/api/assignments", {
      method: "POST",
      token: coachToken,
      origin: PRAXIS_ORIGIN,
      body: { ...VALID_CONFIG, studentUserId: STUDENT_ID },
    });
    const assignmentId = ((await created.json()) as { assignment: { id: string } }).assignment.id;

    const submitted = await call(app, "/api/attempts", {
      method: "POST",
      token: otherToken,
      origin: PRAXIS_ORIGIN,
      body: { assignmentId, score: 1, mistakes: 0, ...VALID_CONFIG },
    });
    expect(submitted.status).toBe(403);
    expect(await submitted.json()).toEqual({
      error: "That exercise is not assigned to you.",
    });
  });

  it("lists only the viewer's attempts and validates the limit", async () => {
    const repository = buildRepository();
    const app = createPraxisApp({
      authConfig: TEST_AUTH_CONFIG,
      repository,
      rateLimits: { enabled: false },
    });
    const studentToken = await tokenFor(STUDENT);
    const otherToken = await tokenFor(OTHER);

    for (const score of [3, 7]) {
      const response = await call(app, "/api/attempts", {
        method: "POST",
        token: studentToken,
        origin: PRAXIS_ORIGIN,
        body: { assignmentId: null, score, mistakes: 1, ...VALID_CONFIG },
      });
      expect(response.status).toBe(201);
    }
    await call(app, "/api/attempts", {
      method: "POST",
      token: otherToken,
      origin: PRAXIS_ORIGIN,
      body: { assignmentId: null, score: 99, mistakes: 0, ...VALID_CONFIG },
    });

    const list = await call(app, "/api/attempts", { token: studentToken });
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as { items: Array<{ score: number }> };
    expect(listBody.items.map((item) => item.score)).toEqual([7, 3]);

    const limited = await call(app, "/api/attempts?limit=1", { token: studentToken });
    const limitedBody = (await limited.json()) as { items: unknown[] };
    expect(limitedBody.items).toHaveLength(1);

    const invalid = await call(app, "/api/attempts?limit=0", { token: studentToken });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({
      error: "limit must be an integer between 1 and 50.",
    });
  });

  it("returns credentials CORS headers for the Praxis origin on writes", async () => {
    const repository = buildRepository();
    const app = createPraxisApp({
      authConfig: TEST_AUTH_CONFIG,
      repository,
      rateLimits: { enabled: false },
    });
    const coachToken = await tokenFor(COACH);

    const response = await call(app, "/api/assignments", {
      method: "POST",
      token: coachToken,
      origin: PRAXIS_ORIGIN,
      body: { ...VALID_CONFIG, studentUserId: STUDENT_ID },
    });

    expect(response.status).toBe(201);
    expect(response.headers.get("access-control-allow-origin")).toBe(PRAXIS_ORIGIN);
    expect(response.headers.get("access-control-allow-credentials")).toBe("true");
  });
});
