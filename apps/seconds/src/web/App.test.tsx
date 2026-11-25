import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as SuiteUi from "@suite/ui";

const sessions = vi.hoisted(() => ({
  a: {
    sub: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    handle: "student_a",
    role: "student" as const,
    programIds: [],
    ver: 0,
    iat: 1,
    exp: 2,
  },
  b: {
    sub: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    handle: "student_b",
    role: "student" as const,
    programIds: [],
    ver: 0,
    iat: 1,
    exp: 2,
  },
}));

vi.mock("@suite/ui", async (importOriginal) => {
  const actual = await importOriginal<typeof SuiteUi>();
  const MockMenu = ({
    onSessionChange,
  }: {
    onSessionChange: (user: (typeof sessions)["a"] | null) => void;
  }) => (
    <div>
      <button type="button" onClick={() => onSessionChange(sessions.a)}>
        sign in as A
      </button>
      <button type="button" onClick={() => onSessionChange(sessions.b)}>
        sign in as B
      </button>
    </div>
  );
  return { ...actual, KibitzAuthMenu: MockMenu as unknown as typeof actual.KibitzAuthMenu };
});

import { App } from "./App.js";

function workbook(id: string, title: string) {
  return {
    assignmentId: `assignment-${id}`,
    studyId: `00000000-0000-4000-8000-00000000000${id}`,
    title,
    description: "",
    coachHandle: "coach_alice",
    dueAt: null,
    completedAt: null,
    studentEmoji: null,
    createdAt: "2026-01-02T00:00:00.000Z",
  };
}

function json(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("@suite/seconds web", () => {
  it("renders the signed-out workbook prompt plus the public scoresheet link", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ authenticated: false, user: null })),
    );
    render(<App initialSessionUser={null} initialWorkbooks={[]} />);

    expect(screen.getByRole("heading", { name: "Assigned Workbooks" })).toBeInTheDocument();
    expect(screen.getByText(/Sign in with Kibitz ID/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /scoresheet PDF/ })).toHaveAttribute(
      "href",
      expect.stringContaining("/api/scoresheets.pdf"),
    );
  });

  it("shows a fetch error and reloads on retry", async () => {
    let assignmentAttempts = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/auth/session")) {
          return json({ authenticated: true, user: sessions.a });
        }
        if (url.endsWith("/api/assignments")) {
          assignmentAttempts += 1;
          if (assignmentAttempts === 1) {
            throw new Error("network down");
          }
          return json({
            viewer: { sub: sessions.a.sub, handle: sessions.a.handle, role: "student" },
            items: [workbook("1", "Recovered Workbook")],
          });
        }
        return json({});
      }),
    );

    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByRole("alert")).toHaveTextContent("network down");
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("Recovered Workbook")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("clears one student's workbooks when the session changes", async () => {
    let assignmentAttempts = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/auth/session")) {
          return json({ authenticated: false, user: null });
        }
        if (url.endsWith("/api/assignments")) {
          assignmentAttempts += 1;
          const viewer = assignmentAttempts === 1 ? sessions.a : sessions.b;
          return json({
            viewer: { sub: viewer.sub, handle: viewer.handle, role: "student" },
            items: [
              workbook(
                assignmentAttempts === 1 ? "1" : "2",
                assignmentAttempts === 1 ? "Workbook for A" : "Workbook for B",
              ),
            ],
          });
        }
        return json({});
      }),
    );

    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(screen.getByText(/Sign in with Kibitz ID/)).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "sign in as A" }));
    expect(await screen.findByText("Workbook for A")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "sign in as B" }));
    expect(await screen.findByText("Workbook for B")).toBeInTheDocument();
    expect(screen.queryByText("Workbook for A")).not.toBeInTheDocument();
  });

  it("keeps former-coach records visible without private material and supports hiding them", async () => {
    const user = userEvent.setup();
    render(
      <App
        initialSessionUser={sessions.a}
        initialWorkbooks={[
          {
            ...workbook("1", "Current Coach Workbook"),
            coachActive: true,
            materialAccessible: true,
          },
          {
            ...workbook("2", "Former Coach Private Workbook"),
            coachHandle: "coach_former",
            coachActive: false,
            materialAccessible: false,
          },
        ]}
      />,
    );

    expect(screen.getByText("Current Coach Workbook")).toBeInTheDocument();
    expect(screen.getByText("Former Coach Private Workbook")).toBeInTheDocument();
    expect(screen.getByText("Former coach")).toBeInTheDocument();
    expect(screen.getByText("Private material unavailable")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Open workbook" })).toHaveLength(1);

    await user.click(screen.getByRole("checkbox", { name: "Hide from former coaches" }));
    expect(screen.getByText("Current Coach Workbook")).toBeInTheDocument();
    expect(screen.queryByText("Former Coach Private Workbook")).not.toBeInTheDocument();
  });
});
