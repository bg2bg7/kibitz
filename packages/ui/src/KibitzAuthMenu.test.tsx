import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KibitzAuthMenu } from "./KibitzAuthMenu.js";
import type { KibitzSessionUser } from "./session.js";

const USER: KibitzSessionUser = {
  sub: "11111111-1111-4111-8111-111111111111",
  handle: "coach_alice",
  role: "coach",
  programIds: [],
  ver: 0,
  iat: 100,
  exp: 9999999999,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("KibitzAuthMenu", () => {
  it("opens the sign-in dialog and submits entered credentials", async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ user: USER }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const onSessionChange = vi.fn();

    render(<KibitzAuthMenu user={null} onSessionChange={onSessionChange} />);

    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Handle"), "coach_alice");
    await userEvent.type(screen.getByLabelText("Password"), "secret-passphrase");
    await userEvent.click(screen.getByRole("button", { name: "Sign In" }));

    await waitFor(() => expect(onSessionChange).toHaveBeenCalledWith(USER));
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      handle: "coach_alice",
      password: "secret-passphrase",
    });
  });

  it("renders the server login error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ error: "Invalid handle or password." }), {
          status: 401,
          headers: { "content-type": "application/json" },
        }),
      ),
    );

    render(<KibitzAuthMenu user={null} />);
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await userEvent.type(screen.getByLabelText("Handle"), "coach_alice");
    await userEvent.type(screen.getByLabelText("Password"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Sign In" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid handle or password.");
  });

  it("closes the dialog on Escape", async () => {
    render(<KibitzAuthMenu user={null} />);
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("signs out through /auth/logout and clears the session", async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const onSessionChange = vi.fn();

    render(<KibitzAuthMenu user={USER} onSessionChange={onSessionChange} />);
    expect(screen.getByText("@coach_alice")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() => expect(onSessionChange).toHaveBeenCalledWith(null));
    const call = fetchMock.mock.calls[0];
    expect(String(call?.[0])).toContain("/auth/logout");
    expect(call?.[1]?.method).toBe("POST");
  });
});
