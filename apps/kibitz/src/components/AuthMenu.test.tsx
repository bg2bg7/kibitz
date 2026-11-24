import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthMenu } from "./AuthMenu";
import type { KibitzSessionUser } from "@suite/ui";

const USER: KibitzSessionUser = {
  sub: "11111111-1111-4111-8111-111111111111",
  handle: "coach_alice",
  role: "coach",
  programIds: [],
  ver: 0,
  iat: 100,
  exp: 9999999999,
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Kibitz homepage AuthMenu", () => {
  it("opens the portal dialog, signs in, and renders the signed-in handle", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/auth/session")) {
        return json({ authenticated: false, user: null });
      }
      if (url.endsWith("/auth/login")) {
        return json({ user: USER });
      }
      return json({ error: "unexpected" }, 500);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<AuthMenu />);
    await userEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Handle"), "coach_alice");
    await userEvent.type(screen.getByLabelText("Password"), "secret-passphrase");
    await userEvent.click(screen.getByRole("button", { name: "Sign In" }));

    expect(await screen.findByText("@coach_alice")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("renders the server error and closes on Escape", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/auth/session")) {
        return json({ authenticated: false, user: null });
      }
      return json({ error: "Invalid handle or password." }, 401);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<AuthMenu />);
    await userEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    await userEvent.type(screen.getByLabelText("Handle"), "coach_alice");
    await userEvent.type(screen.getByLabelText("Password"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Sign In" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid handle or password.");

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});
