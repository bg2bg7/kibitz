import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { KibitzSessionUser } from "@suite/ui";
import { describe, expect, it } from "vitest";
import type { Club } from "../shared/arbiter.js";
import { App } from "./App.js";

function sessionUser(role: KibitzSessionUser["role"], handle: string): KibitzSessionUser {
  return {
    sub: "11111111-1111-4111-8111-111111111111",
    handle,
    role,
    programIds: [],
    ver: 0,
    iat: 100,
    exp: 9999999999,
  };
}

const alpha: Club = {
  id: "club-alpha",
  name: "Alpha",
  coachUserId: "22222222-2222-4222-8222-222222222222",
  coachHandle: "coach_alice",
  access: "admin",
  assistants: [],
  players: [],
  createdAt: "2026-02-01T00:00:00.000Z",
  updatedAt: "2026-02-01T00:00:00.000Z",
};

describe("@suite/arbiter shell", () => {
  it("prompts a signed-out viewer to sign in with Kibitz ID", () => {
    const html = renderToStaticMarkup(createElement(App, { initialSessionUser: null }));
    expect(html).toContain("Arbiter");
    expect(html).toContain("Coach &amp; Assistant Access");
    expect(html).toContain('href="http://localhost:5170"');
    expect(html).toContain("Sign in with Kibitz ID to manage club rosters.");
  });

  it("renders the admin club panel with coach assignment and roster actions", () => {
    const html = renderToStaticMarkup(
      createElement(App, {
        initialSessionUser: sessionUser("admin", "admin"),
        initialClubs: [alpha],
      }),
    );
    expect(html).toContain("Alpha");
    expect(html).toContain("Head coach: @coach_alice");
    expect(html).toContain("Admin");
    expect(html).toContain("Add player");
    expect(html).toContain("Club settings");
    expect(html).toContain("Ratings &amp; game records");
    expect(html).toContain("Loading rating records…");
    expect(html).toContain("Free-play batch entry");
  });

  it("renders an assistant roster read-only", () => {
    const html = renderToStaticMarkup(
      createElement(App, {
        initialSessionUser: sessionUser("coach", "coach_amy"),
        initialClubs: [{ ...alpha, access: "assistant" }],
      }),
    );
    expect(html).toContain("Alpha");
    expect(html).toContain("Assistant · read-only");
    expect(html).not.toContain("Add player");
    expect(html).not.toContain("Club settings");
  });

  it("blocks student accounts", () => {
    const html = renderToStaticMarkup(
      createElement(App, { initialSessionUser: sessionUser("student", "student_sam") }),
    );
    expect(html).toContain("Arbiter is not available to student accounts.");
  });
});
