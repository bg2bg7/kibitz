import { resolveAuthConfig, signSessionToken } from "@suite/auth-core";
import { describe, expect, it } from "vitest";
import { createSecondsApp } from "./app.js";
import {
  InMemoryAssignmentRepository,
  type AssignmentRecord,
} from "./repository.js";

const TEST_AUTH_CONFIG = resolveAuthConfig({
  AUTH_JWT_SECRET: "shared-cross-service-test-secret-over-32-bytes",
});

const STUDENT_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_STUDENT_ID = "44444444-4444-4444-8444-444444444444";

function assignment(overrides: Partial<AssignmentRecord>): AssignmentRecord {
  return {
    assignmentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    studentUserId: STUDENT_ID,
    studyId: "00000000-0000-4000-8000-00000000a001",
    title: "Sicilian Najdorf Intro",
    description: "Sharp opening ideas for Black.",
    coachHandle: "coach_alice",
    dueAt: "2026-01-09T00:00:00.000Z",
    completedAt: null,
    studentEmoji: "star",
    createdAt: "2026-01-02T00:00:00.000Z",
    ...overrides,
  };
}

describe("@suite/seconds server", () => {
  it("exposes /health", async () => {
    const app = createSecondsApp({ authConfig: TEST_AUTH_CONFIG, rateLimits: { enabled: false } });
    const health = await app.request("/health");
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: "ok", service: "seconds" });
  });

  it("rejects unauthenticated workbook requests with a sign-in prompt", async () => {
    const app = createSecondsApp({ authConfig: TEST_AUTH_CONFIG, rateLimits: { enabled: false } });
    const response = await app.request("/api/assignments");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: "Sign in with Kibitz ID to view assigned workbooks.",
    });
  });

  it("rejects invalid and revoked sessions", async () => {
    const repository = new InMemoryAssignmentRepository();
    repository.seedUser({
      id: STUDENT_ID,
      handle: "student_sam",
      role: "student",
      tokenVersion: 1,
    });
    const app = createSecondsApp({
      authConfig: TEST_AUTH_CONFIG,
      repository,
      rateLimits: { enabled: false },
    });

    const invalid = await app.request("/api/assignments", {
      headers: { cookie: "kibitz_session=not-a-jwt" },
    });
    expect(invalid.status).toBe(401);

    const stale = await signSessionToken(
      { sub: STUDENT_ID, handle: "student_sam", role: "student", programIds: [], ver: 0 },
      TEST_AUTH_CONFIG,
    );
    const staleRes = await app.request("/api/assignments", {
      headers: { cookie: `kibitz_session=${stale.token}` },
    });
    expect(staleRes.status).toBe(401);
  });

  it("returns only the viewer's assigned workbooks with CORS credentials for the Seconds origin", async () => {
    const repository = new InMemoryAssignmentRepository();
    repository.seedUser({ id: STUDENT_ID, handle: "student_sam", role: "student" });
    repository.seedUser({ id: OTHER_STUDENT_ID, handle: "student_kai", role: "student" });
    repository.addAssignment(assignment({}));
    repository.addAssignment(
      assignment({
        assignmentId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        studyId: "00000000-0000-4000-8000-00000000a002",
        title: "Endgame Technique",
        dueAt: null,
        studentEmoji: null,
        createdAt: "2026-01-05T00:00:00.000Z",
      }),
    );
    repository.addAssignment(
      assignment({
        assignmentId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        studentUserId: OTHER_STUDENT_ID,
        studyId: "00000000-0000-4000-8000-00000000a003",
        title: "Someone Else's Workbook",
        coachHandle: "coach_bob",
      }),
    );

    const app = createSecondsApp({
      authConfig: TEST_AUTH_CONFIG,
      repository,
      rateLimits: { enabled: false },
    });
    const { token } = await signSessionToken(
      { sub: STUDENT_ID, handle: "student_sam", role: "student", programIds: [] },
      TEST_AUTH_CONFIG,
    );

    const response = await app.request("/api/assignments", {
      headers: {
        cookie: `kibitz_session=${token}`,
        origin: "http://localhost:5176",
      },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("http://localhost:5176");
    expect(response.headers.get("access-control-allow-credentials")).toBe("true");
    expect(response.headers.get("cache-control")).toBe("no-store");

    const body = (await response.json()) as {
      viewer: { sub: string; handle: string; role: string };
      items: Array<{ title: string; coachHandle: string; studentEmoji: string | null }>;
    };
    expect(body.viewer).toEqual({
      sub: STUDENT_ID,
      handle: "student_sam",
      role: "student",
    });
    expect(body.items.map((item) => item.title)).toEqual([
      "Endgame Technique",
      "Sicilian Najdorf Intro",
    ]);
    expect(body.items[1]?.coachHandle).toBe("coach_alice");
    expect(body.items[1]?.studentEmoji).toBe("star");
    expect(JSON.stringify(body)).not.toContain("Someone Else's Workbook");
    expect(body.items.some((item) => "studentUserId" in item)).toBe(false);
  });

  it("serves a public two-up scoresheet PDF", async () => {
    const app = createSecondsApp({ authConfig: TEST_AUTH_CONFIG, rateLimits: { enabled: false } });
    const response = await app.request("/api/scoresheets.pdf");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/pdf");
    expect(response.headers.get("content-disposition")).toContain(
      'filename="kibitz-scoresheets-letter.pdf"',
    );

    const text = new TextDecoder().decode(new Uint8Array(await response.arrayBuffer()));
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain("KIBITZ SCORE SHEET");
  });
});
