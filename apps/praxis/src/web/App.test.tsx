import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { KibitzSessionUser } from "@suite/ui";
import { App } from "./App";
import type { AssignmentsResponse } from "./api";

const STUDENT: KibitzSessionUser = {
  sub: "33333333-3333-4333-8333-333333333333",
  handle: "student_sam",
  role: "student",
  programIds: [],
  ver: 0,
  iat: 1,
  exp: 2,
};

const COACH: KibitzSessionUser = {
  ...STUDENT,
  sub: "22222222-2222-4222-8222-222222222222",
  handle: "coach_alice",
  role: "coach",
};

describe("Praxis App", () => {
  it("renders the trainer and sign-in prompt for signed-out visitors", () => {
    const html = renderToStaticMarkup(createElement(App, { initialSessionUser: null }));

    expect(html).toContain("Praxis");
    expect(html).toContain("Coordinate Trainer");
    expect(html).toContain("Start drill");
    expect(html).toContain("Sign in to save scores and receive coach assignments.");
  });

  it("shows assigned drills and best scores to a student", () => {
    const assignments: AssignmentsResponse = {
      viewer: { sub: STUDENT.sub, handle: STUDENT.handle, role: STUDENT.role },
      assignedToMe: [
        {
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          coachHandle: "coach_alice",
          timeLimitSeconds: 60,
          orientation: "white",
          piecesVisible: true,
          helperMarkers: true,
          completedAt: "2026-01-05T00:00:00.000Z",
          bestScore: 12,
          createdAt: "2026-01-02T00:00:00.000Z",
        },
      ],
      assignedByMe: [],
    };

    const html = renderToStaticMarkup(
      createElement(App, {
        initialSessionUser: STUDENT,
        initialAssignments: assignments,
        initialAttempts: [],
      }),
    );

    expect(html).toContain("@coach_alice");
    expect(html).toContain("Best score: 12");
    expect(html).toContain("Start drill");
  });

  it("shows the assignment form to a coach", () => {
    const assignments: AssignmentsResponse = {
      viewer: { sub: COACH.sub, handle: COACH.handle, role: COACH.role },
      assignedToMe: [],
      assignedByMe: [
        {
          id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          studentHandle: "student_sam",
          timeLimitSeconds: 30,
          orientation: "black",
          piecesVisible: false,
          helperMarkers: true,
          completedAt: null,
          bestScore: null,
          createdAt: "2026-01-02T00:00:00.000Z",
        },
      ],
    };

    const html = renderToStaticMarkup(
      createElement(App, {
        initialSessionUser: COACH,
        initialAssignments: assignments,
        initialAttempts: [],
      }),
    );

    expect(html).toContain("Assign a Drill");
    expect(html).toContain("@student_sam");
    expect(html).toContain("Assign drill");
  });
});
