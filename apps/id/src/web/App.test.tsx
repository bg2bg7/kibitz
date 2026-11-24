import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App.js";

const signedOut = { authenticated: false, user: null };

const adminUser = {
  sub: "11111111-1111-4111-8111-111111111111",
  handle: "admin",
  role: "admin",
  programIds: [],
  ver: 0,
  iat: 1,
  exp: 2,
};

const studentUser = {
  sub: "22222222-2222-4222-8222-222222222222",
  handle: "student_one",
  role: "student",
  programIds: [],
  ver: 0,
  iat: 1,
  exp: 2,
};

function json(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

interface FetchOptions {
  session?: unknown;
  login?: { status: number; body: unknown };
  register?: { status: number; body: unknown };
  intent?: { status: number; body: unknown };
}

function installFetch(options: FetchOptions = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.endsWith("/auth/session")) {
      return json(options.session ?? signedOut);
    }
    if (url.endsWith("/auth/login") && method === "POST") {
      return json(options.login?.body ?? { user: studentUser }, options.login?.status ?? 200);
    }
    if (url.endsWith("/auth/register") && method === "POST") {
      return json(
        options.register?.body ?? { user: studentUser },
        options.register?.status ?? 201,
      );
    }
    if (url.endsWith("/links/intent") && method === "POST") {
      return json(
        options.intent?.body ?? { message: "Intent recorded." },
        options.intent?.status ?? 200,
      );
    }
    if (url.endsWith("/links") && method === "GET") {
      return json({ links: [] });
    }
    if (url.endsWith("/invites") && method === "GET") {
      return json({ invites: [] });
    }
    return json({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function waitForSessionCheck() {
  await waitFor(() => {
    expect(screen.queryByText(/Checking existing session/)).not.toBeInTheDocument();
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("@suite/id web", () => {
  it("submits login credentials with the session cookie and renders the signed-in handle", async () => {
    const fetchMock = installFetch();
    const user = userEvent.setup();
    render(<App />);
    await waitForSessionCheck();

    await user.type(screen.getByLabelText("Handle"), "student_one");
    await user.type(screen.getByLabelText("Password"), "correct horse");
    await user.click(screen.getByRole("button", { name: "Sign In" }));

    expect(await screen.findByRole("heading", { name: "@student_one" })).toBeInTheDocument();
    const call = fetchMock.mock.calls.find(([input]) => String(input).endsWith("/auth/login"));
    expect(call).toBeDefined();
    expect(call?.[1]?.method).toBe("POST");
    expect(call?.[1]?.credentials).toBe("include");
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      handle: "student_one",
      password: "correct horse",
    });
  });

  it("renders the server login error as text", async () => {
    installFetch({
      login: { status: 401, body: { error: "Invalid handle or password." } },
    });
    const user = userEvent.setup();
    render(<App />);
    await waitForSessionCheck();

    await user.type(screen.getByLabelText("Handle"), "nobody");
    await user.type(screen.getByLabelText("Password"), "wrong password");
    await user.click(screen.getByRole("button", { name: "Sign In" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid handle or password.");
  });

  it("requires an invite code in register mode and shows the server error", async () => {
    const fetchMock = installFetch({
      register: { status: 400, body: { error: "This invite code has expired." } },
    });
    const user = userEvent.setup();
    render(<App />);
    await waitForSessionCheck();

    await user.click(screen.getByRole("tab", { name: "Redeem Invite" }));
    await user.type(screen.getByLabelText("Invite Code"), "KBZ-EXPIRED");
    await user.type(screen.getByLabelText("Pseudonymous Handle"), "new_student");
    await user.type(screen.getByLabelText("Password (min 10 characters)"), "longpassword");
    await user.click(screen.getByRole("button", { name: "Create Account with Invite" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("This invite code has expired.");
    const call = fetchMock.mock.calls.find(([input]) => String(input).endsWith("/auth/register"));
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      inviteCode: "KBZ-EXPIRED",
      handle: "new_student",
      password: "longpassword",
    });
  });

  it("shows the invite form for an admin session", async () => {
    installFetch({ session: { authenticated: true, user: adminUser } });
    render(<App />);

    expect(await screen.findByRole("heading", { name: "@admin" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Invite Codes" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generate Invite" })).toBeInTheDocument();
  });

  it("posts a link intent and renders the opaque response message", async () => {
    const fetchMock = installFetch({ session: { authenticated: true, user: studentUser } });
    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByRole("heading", { name: "@student_one" })).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText("Enter handle (e.g. coach_alice)"), "coach_alice");
    await user.click(screen.getByRole("button", { name: "Submit" }));

    expect(await screen.findByText("Intent recorded.")).toBeInTheDocument();
    const call = fetchMock.mock.calls.find(([input]) => String(input).endsWith("/links/intent"));
    expect(call?.[1]?.method).toBe("POST");
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ targetHandle: "coach_alice" });
  });
});
