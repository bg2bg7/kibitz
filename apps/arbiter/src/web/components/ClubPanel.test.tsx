import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Club } from "../../shared/arbiter.js";
import { ArbiterContext, type ArbiterContextValue } from "../state/arbiterContext.js";
import { ClubPanel } from "./ClubPanel.js";

const baseClub: Club = {
  id: "club-1",
  name: "Riverside Chess Club",
  coachUserId: "coach-sub",
  coachHandle: "coach_alice",
  access: "admin",
  assistants: [{ userId: "assistant-sub", handle: "assistant_bob" }],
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

function makeContext(overrides: Partial<ArbiterContextValue> = {}): ArbiterContextValue {
  return {
    sessionUser: {
      sub: "coach-sub",
      handle: "coach_alice",
      role: "coach",
      programIds: [],
      ver: 0,
      iat: 1,
      exp: 2,
    },
    setSessionUser: vi.fn(),
    clubs: [baseClub],
    activeClub: baseClub,
    activeClubId: baseClub.id,
    selectClub: vi.fn(),
    status: "ready",
    source: "live",
    notice: null,
    error: null,
    reload: vi.fn(),
    createClub: vi.fn(async () => undefined),
    updateClub: vi.fn(async () => undefined),
    deleteClub: vi.fn(async () => undefined),
    addAssistant: vi.fn(async () => undefined),
    removeAssistant: vi.fn(async () => undefined),
    createPlayer: vi.fn(async () => undefined),
    updatePlayer: vi.fn(async () => undefined),
    deletePlayer: vi.fn(async () => undefined),
    applyPlayerRatings: vi.fn(),
    ...overrides,
  };
}

function renderPanel(club: Club, context: ArbiterContextValue) {
  return render(
    <ArbiterContext.Provider value={context}>
      <ClubPanel club={club} />
    </ArbiterContext.Provider>,
  );
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const body = url.endsWith("/rating-games")
        ? { games: [] }
        : url.endsWith("/hall-tournaments")
          ? { tournaments: [] }
          : null;
      if (body === null) throw new Error(`Unexpected request: ${url}`);
      return { ok: true, status: 200, json: async () => body } as unknown as Response;
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ClubPanel", () => {
  it("hides all write controls from an assistant", async () => {
    const assistantClub: Club = { ...baseClub, access: "assistant" };
    renderPanel(assistantClub, makeContext());

    await screen.findByText("No rated games yet.");

    expect(screen.queryByRole("button", { name: "Add player" })).not.toBeInTheDocument();
    expect(screen.queryByText("Club settings")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
  });

  it("does not delete the club when confirmation is declined", async () => {
    const context = makeContext();
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const user = userEvent.setup();
    renderPanel(baseClub, context);

    await user.click(screen.getByRole("button", { name: "Delete club" }));

    expect(window.confirm).toHaveBeenCalled();
    expect(context.deleteClub).not.toHaveBeenCalled();
  });

  it("deletes the club after confirmation", async () => {
    const context = makeContext();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    renderPanel(baseClub, context);

    await user.click(screen.getByRole("button", { name: "Delete club" }));

    await waitFor(() => expect(context.deleteClub).toHaveBeenCalledWith("club-1"));
  });

  it("renders an API error banner when a delete is rejected", async () => {
    const context = makeContext({
      deleteClub: vi.fn(async () => {
        throw new Error("Only admins can delete this club.");
      }),
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    renderPanel(baseClub, context);

    await user.click(screen.getByRole("button", { name: "Delete club" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Only admins can delete this club.",
    );
  });
});
