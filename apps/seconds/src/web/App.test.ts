import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { App } from "./App";

const STUDENT_SESSION = {
  sub: "33333333-3333-4333-8333-333333333333",
  handle: "student_sam",
  role: "student" as const,
  programIds: [],
  iat: 100,
  exp: 9999999999,
};

describe("@suite/seconds web", () => {
  it("renders the signed-out workbook prompt plus the public scoresheet link", () => {
    const html = renderToStaticMarkup(
      createElement(App, { initialSessionUser: null, initialWorkbooks: [] }),
    );

    expect(html).toContain("Assigned Workbooks");
    expect(html).toContain("Sign in with Kibitz ID");
    expect(html).toContain("Printable Scoresheets");
    expect(html).toContain("http://localhost:4004/api/scoresheets.pdf");
    expect(html).toContain('href="http://localhost:5170"');
  });

  it("renders assigned workbooks with coach handle and Lecture viewer link for a signed-in student", () => {
    const studyId = "00000000-0000-4000-8000-00000000a001";
    const html = renderToStaticMarkup(
      createElement(App, {
        initialSessionUser: STUDENT_SESSION,
        initialWorkbooks: [
          {
            assignmentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            studyId,
            title: "Sicilian Najdorf Intro",
            description: "Sharp opening ideas for Black.",
            coachHandle: "coach_alice",
            dueAt: "2026-01-09T00:00:00.000Z",
            completedAt: null,
            studentEmoji: "star",
            createdAt: "2026-01-02T00:00:00.000Z",
          },
        ],
      }),
    );

    expect(html).toContain("Sicilian Najdorf Intro");
    expect(html).toContain("@coach_alice");
    expect(html).toContain(`http://localhost:5172/studies/${studyId}`);
  });

  it("renders the empty state when the signed-in student has no assignments", () => {
    const html = renderToStaticMarkup(
      createElement(App, { initialSessionUser: STUDENT_SESSION, initialWorkbooks: [] }),
    );

    expect(html).toContain("No workbooks assigned yet.");
  });
});
