import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Club, PlayerDraft } from "../../shared/arbiter.js";
import { clearClubCache, loadClubCache, saveClubCache } from "../local/clubCache.js";
import { useArbiter } from "./arbiterContext.js";
import { ArbiterProvider } from "./ArbiterProvider.js";

const coach = {
  sub: "coach-sub",
  handle: "coach_alice",
  role: "coach" as const,
  programIds: [],
  ver: 0,
  iat: 1,
  exp: 2,
};

const club: Club = {
  id: "club-1",
  name: "Riverside Chess Club",
  coachUserId: coach.sub,
  coachHandle: coach.handle,
  access: "coach",
  assistants: [],
  players: [
    {
      id: "player-1",
      clubId: "club-1",
      fullName: "Ada Lovelace",
      kibitzId: "ada",
      rating: 2100,
      group: "KNIGHTS",
    },
  ],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const draft: PlayerDraft = {
  fullName: "Grace Hopper",
  kibitzId: "grace",
  rating: 1900,
  group: "ROOKS",
};

function json(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

function Consumer() {
  const arbiter = useArbiter();
  const [writeError, setWriteError] = useState("");
  return (
    <div>
      <span data-testid="status">{arbiter.status}</span>
      <span data-testid="source">{arbiter.source}</span>
      <span data-testid="notice">{arbiter.notice ?? ""}</span>
      <span data-testid="error">{arbiter.error ?? ""}</span>
      <span data-testid="user">{arbiter.sessionUser?.handle ?? "signed-out"}</span>
      <span data-testid="clubs">{arbiter.clubs.map((entry) => entry.name).join(",")}</span>
      <span data-testid="write-error">{writeError}</span>
      <button
        type="button"
        onClick={() => {
          void arbiter
            .createPlayer("club-1", draft)
            .catch((cause: unknown) =>
              setWriteError(cause instanceof Error ? cause.message : String(cause)),
            );
        }}
      >
        add player
      </button>
    </div>
  );
}

function renderProvider() {
  return render(
    <ArbiterProvider initialSessionUser={coach}>
      <Consumer />
    </ArbiterProvider>,
  );
}

beforeEach(async () => {
  await clearClubCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ArbiterProvider", () => {
  it("clears the session and cache on a 401 club read", async () => {
    await saveClubCache(coach.sub, [club]);
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "Authentication required." }, 401)));

    renderProvider();

    await waitFor(() => expect(screen.getByTestId("user")).toHaveTextContent("signed-out"));
    expect(screen.getByTestId("clubs")).toHaveTextContent("");
    expect(await loadClubCache()).toBeNull();
  });

  it("falls back to a matching cached snapshot and blocks writes offline", async () => {
    await saveClubCache(coach.sub, [club]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ error: "Service unavailable." }, 503)),
    );

    renderProvider();

    await waitFor(() => expect(screen.getByTestId("source")).toHaveTextContent("cache"));
    expect(screen.getByTestId("notice")).toHaveTextContent("Offline");
    expect(screen.getByTestId("clubs")).toHaveTextContent("Riverside Chess Club");

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "add player" }));
    expect(await screen.findByTestId("write-error")).toHaveTextContent("Reconnect to make changes.");
  });

  it("exposes a 403 message as an error state", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ error: "You do not have access to this club." }, 403)),
    );

    renderProvider();

    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("error"));
    expect(screen.getByTestId("error")).toHaveTextContent(
      "You do not have access to this club.",
    );
  });

  it("does not expose cached rosters when unauthenticated and offline", async () => {
    await saveClubCache(coach.sub, [club]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ authenticated: false, user: null }, 200)),
    );
    const onlineGetter = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);

    render(
      <ArbiterProvider>
        <Consumer />
      </ArbiterProvider>,
    );

    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("ready"));
    expect(screen.getByTestId("user")).toHaveTextContent("signed-out");
    expect(screen.getByTestId("clubs")).toHaveTextContent("");
    await waitFor(async () => expect(await loadClubCache()).toBeNull());
    onlineGetter.mockRestore();
  });
});
