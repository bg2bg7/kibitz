import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Club } from "../../shared/arbiter.js";
import type {
  HallTournamentSummary,
  RatingBatchResponse,
  RatingGameRecord,
} from "../../shared/ratings.js";
import { ArbiterContext, type ArbiterContextValue } from "../state/arbiterContext.js";
import { RatingPanel } from "./RatingPanel.js";

const club: Club = {
  id: "club-1",
  name: "Riverside Chess Club",
  coachUserId: "coach-sub",
  coachHandle: "coach_alice",
  access: "admin",
  assistants: [],
  players: [
    {
      id: "player-1",
      clubId: "club-1",
      fullName: "Ada Lovelace",
      kibitzId: "ada",
      rating: 1510,
      group: "KNIGHTS",
    },
    {
      id: "player-2",
      clubId: "club-1",
      fullName: "Bob Brass",
      kibitzId: "bob",
      rating: 1490,
      group: "PAWNS",
    },
  ],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const games: RatingGameRecord[] = [
  {
    id: "game-1",
    clubId: "club-1",
    source: "hall",
    sourceRef: "hall-game-1",
    sequence: 1,
    whitePlayerId: "player-1",
    blackPlayerId: "player-2",
    whiteName: "Ada Lovelace",
    blackName: "Bob Brass",
    whiteRatingBefore: 1500,
    blackRatingBefore: 1500,
    whiteRatingAfter: 1510,
    blackRatingAfter: 1490,
    result: "1-0",
    createdAt: "2026-03-04T10:00:00.000Z",
  },
];

const tournaments: HallTournamentSummary[] = [
  {
    id: "tournament-1",
    title: "Spring Open",
    gameCount: 3,
    ratableGameCount: 2,
    mappedGameCount: 2,
    importedGameCount: 0,
    unmappedHandles: [],
  },
  {
    id: "tournament-2",
    title: "Blocked Cup",
    gameCount: 2,
    ratableGameCount: 1,
    mappedGameCount: 0,
    importedGameCount: 0,
    unmappedHandles: ["cara"],
  },
];

const batch: RatingBatchResponse = {
  games,
  players: [
    { playerId: "player-1", ratingBefore: 1500, ratingAfter: 1510 },
    { playerId: "player-2", ratingBefore: 1500, ratingAfter: 1490 },
  ],
  skipped: 0,
  tournamentTitle: "Spring Open",
};

function okResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as unknown as Response;
}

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
    clubs: [club],
    activeClub: club,
    activeClubId: club.id,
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

function renderPanel(context: ArbiterContextValue) {
  return render(
    <ArbiterContext.Provider value={context}>
      <RatingPanel club={club} />
    </ArbiterContext.Provider>,
  );
}

const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
  const url = String(input);
  if (url.endsWith("/rating-games")) return okResponse({ games });
  if (url.endsWith("/hall-tournaments")) return okResponse({ tournaments });
  if (url.endsWith("/rating-batches/hall")) return okResponse(batch);
  throw new Error(`Unexpected request: ${url}`);
});

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("RatingPanel", () => {
  it("renders recorded games and Hall tournament details", async () => {
    renderPanel(makeContext());

    const row = await screen.findByRole("row", { name: /Ada Lovelace/ });
    expect(row).toHaveTextContent("2026-03-04");
    expect(row).toHaveTextContent("Hall");
    expect(row).toHaveTextContent("Ada Lovelace");
    expect(row).toHaveTextContent("1500 → 1510");
    expect(row).toHaveTextContent("Bob Brass");
    expect(row).toHaveTextContent("1500 → 1490");
    expect(row).toHaveTextContent("1-0");

    expect(
      await screen.findByText(
        "3 games · 2 of 2 involve two rostered players · 0 already rated",
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Finished Hall tournament")).toHaveValue("tournament-1");
    expect(screen.getByText("Free-play batch entry")).toBeInTheDocument();
  });

  it("blocks the import while a participant is unmatched", async () => {
    const user = userEvent.setup();
    renderPanel(makeContext());

    await screen.findByRole("row", { name: /Ada Lovelace/ });
    await user.selectOptions(screen.getByLabelText("Finished Hall tournament"), "tournament-2");

    expect(screen.getByText("Unmatched players: @cara")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import Hall results" })).toBeDisabled();
  });

  it("imports a Hall selection and applies the returned ratings", async () => {
    const context = makeContext();
    const user = userEvent.setup();
    renderPanel(context);

    await screen.findByRole("row", { name: /Ada Lovelace/ });
    await user.click(screen.getByRole("button", { name: "Import Hall results" }));

    await waitFor(() =>
      expect(context.applyPlayerRatings).toHaveBeenCalledWith("club-1", batch.players),
    );
    expect(await screen.findByText("Rated 1 game(s) from Spring Open.")).toBeInTheDocument();

    const postCall = fetchMock.mock.calls.find(([input]) =>
      String(input).endsWith("/rating-batches/hall"),
    );
    expect(postCall).toBeDefined();
    expect(String(postCall?.[0])).toContain("/api/clubs/club-1/rating-batches/hall");
    expect(JSON.parse(String(postCall?.[1]?.body))).toEqual({ tournamentId: "tournament-1" });
  });

  it("hides Hall imports from a read-only viewer", async () => {
    renderPanel(makeContext({ source: "cache" }));

    expect(
      await screen.findByText(
        "Reconnect to view rating records or import a Hall tournament.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Import Hall results" })).not.toBeInTheDocument();
    expect(
      screen.getByText("Only the head coach or an admin can rate games."),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
