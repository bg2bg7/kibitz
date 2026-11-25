import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Club } from "../../shared/arbiter.js";
import type {
  RatedPlayer,
  RatingBatchResponse,
  RatingGameRecord,
} from "../../shared/ratings.js";
import { FreePlayBatchPanel } from "./FreePlayBatchPanel.js";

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
    {
      id: "player-3",
      clubId: "club-1",
      fullName: "Cara Nilsson",
      kibitzId: "cara",
      rating: null,
      group: "PAWNS",
    },
  ],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const clubWithAdaClarke: Club = {
  ...club,
  players: [
    ...club.players,
    {
      id: "player-4",
      clubId: "club-1",
      fullName: "Ada Clarke",
      kibitzId: "adac",
      rating: 1600,
      group: "BISHOPS",
    },
  ],
};

const batch: RatingBatchResponse = {
  games: [
    {
      id: "game-1",
      clubId: "club-1",
      source: "free_play",
      sourceRef: null,
      sequence: 1,
      whitePlayerId: "player-1",
      blackPlayerId: "player-2",
      whiteName: "Ada Lovelace",
      blackName: "Bob Brass",
      whiteRatingBefore: 1510,
      blackRatingBefore: 1490,
      whiteRatingAfter: 1519,
      blackRatingAfter: 1481,
      result: "1-0",
      createdAt: "2026-04-01T10:00:00.000Z",
    } satisfies RatingGameRecord,
  ],
  players: [
    { playerId: "player-1", ratingBefore: 1510, ratingAfter: 1519 },
    { playerId: "player-2", ratingBefore: 1490, ratingAfter: 1481 },
  ],
  skipped: 0,
};

function createdResponse(body: unknown): Response {
  return { ok: true, status: 201, json: async () => body } as unknown as Response;
}

function renderPanel(
  props: {
    canRate?: boolean;
    club?: Club;
    onRated?: (players: readonly RatedPlayer[]) => Promise<void>;
  } = {},
) {
  const onRated = props.onRated ?? vi.fn(async () => undefined);
  render(
    <FreePlayBatchPanel
      club={props.club ?? club}
      canRate={props.canRate ?? true}
      onRated={onRated}
    />,
  );
  return { onRated, entry: screen.getByRole("combobox", { name: "Free-play game entry" }) };
}

const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
  const url = String(input);
  if (url.endsWith("/rating-batches/free-play")) return createdResponse(batch);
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

describe("FreePlayBatchPanel", () => {
  it("stages a keyboard-entered game with live Elo deltas", async () => {
    const user = userEvent.setup();
    const { entry } = renderPanel();

    await user.type(entry, "ada{Enter}bob{Enter}1{Enter}");

    expect(screen.getByText("1 game(s) staged")).toBeInTheDocument();
    const row = screen.getByRole("row", { name: /Ada Lovelace/ });
    expect(row).toHaveTextContent("Ada Lovelace 1510 → 1519");
    expect(row).toHaveTextContent("Bob Brass 1490 → 1481");
    expect(row).toHaveTextContent("1-0");
    expect(entry).toHaveValue("");
    expect(screen.getByText("Rate 1 game(s)")).toBeInTheDocument();
  });

  it("carries running ratings through chained games and seeds unrated players", async () => {
    const user = userEvent.setup();
    const { entry } = renderPanel();

    await user.type(entry, "ada{Enter}bob{Enter}1{Enter}");
    await user.type(entry, "cara{Enter}ada{Enter}1{Enter}");

    expect(screen.getByText("2 game(s) staged")).toBeInTheDocument();
    const second = screen.getByRole("row", { name: /Cara Nilsson/ });
    expect(second).toHaveTextContent("Cara Nilsson 1200 → 1217");
    expect(second).toHaveTextContent("Ada Lovelace 1519 → 1502");
  });

  it("accepts result aliases for draws and black wins", async () => {
    const user = userEvent.setup();
    const { entry } = renderPanel();

    await user.type(entry, "ada{Enter}bob{Enter}={Enter}");
    await user.type(entry, "ada{Enter}bob{Enter}0{Enter}");

    const rows = screen.getAllByRole("row").filter((row) => row.textContent?.includes("→"));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("1/2-1/2");
    expect(rows[1]).toHaveTextContent("0-1");
  });

  it("drops the last staged game with Backspace on an empty input", async () => {
    const user = userEvent.setup();
    const { entry } = renderPanel();

    await user.type(entry, "ada{Enter}bob{Enter}1{Enter}");
    expect(screen.getByText("1 game(s) staged")).toBeInTheDocument();

    await user.keyboard("{Backspace}");

    expect(screen.queryByText("1 game(s) staged")).not.toBeInTheDocument();
    expect(screen.queryByRole("row", { name: /Ada Lovelace/ })).not.toBeInTheDocument();
  });

  it("rejects an unknown result token", async () => {
    const user = userEvent.setup();
    const { entry } = renderPanel();

    await user.type(entry, "ada{Enter}bob{Enter}xyz{Enter}");

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Use a result token: 1, 0, or = (1-0, 0-1, 1/2-1/2).",
    );
    expect(screen.queryByText(/game\(s\) staged/)).not.toBeInTheDocument();
    expect(entry).toHaveValue("xyz");
  });

  it("reports an unknown roster player", async () => {
    const user = userEvent.setup();
    const { entry } = renderPanel();

    await user.type(entry, "zed{Enter}");

    expect(screen.getByRole("alert")).toHaveTextContent('No roster player matches "zed".');
  });

  it("refuses to pair a player against themselves", async () => {
    const user = userEvent.setup();
    const { entry } = renderPanel();

    await user.type(entry, "ada{Enter}ada{Enter}");

    expect(screen.getByRole("alert")).toHaveTextContent(
      "White and black are the same player.",
    );
    expect(screen.getByText("White: Ada Lovelace")).toBeInTheDocument();
  });

  it("moves the highlighted suggestion with the arrow keys", async () => {
    const user = userEvent.setup();
    const { entry } = renderPanel({ club: clubWithAdaClarke });

    await user.type(entry, "ada");
    expect(screen.getByRole("option", { selected: true })).toHaveTextContent(
      "Ada Lovelace (@ada)",
    );

    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("option", { selected: true })).toHaveTextContent(
      "Ada Clarke (@adac)",
    );

    await user.keyboard("{Enter}");
    expect(screen.getByText("White: Ada Clarke")).toBeInTheDocument();
    expect(entry).toHaveValue("");
  });

  it("posts the staged batch and refreshes through onRated", async () => {
    const user = userEvent.setup();
    const { entry, onRated } = renderPanel();

    await user.type(entry, "ada{Enter}bob{Enter}1{Enter}");
    await user.keyboard("{Control>}{Enter}{/Control}");

    await waitFor(() =>
      expect(screen.getByText("Rated 1 game(s) from free play.")).toBeInTheDocument(),
    );

    const postCall = fetchMock.mock.calls.find(([input]) =>
      String(input).endsWith("/rating-batches/free-play"),
    );
    expect(postCall).toBeDefined();
    expect(String(postCall?.[0])).toContain("/api/clubs/club-1/rating-batches/free-play");
    expect(JSON.parse(String(postCall?.[1]?.body))).toEqual({
      games: [{ whitePlayerId: "player-1", blackPlayerId: "player-2", result: "1-0" }],
    });
    expect(onRated).toHaveBeenCalledWith(batch.players);
    expect(screen.queryByText(/game\(s\) staged/)).not.toBeInTheDocument();
  });

  it("hides the form from a read-only viewer", () => {
    render(
      <FreePlayBatchPanel club={club} canRate={false} onRated={vi.fn(async () => undefined)} />,
    );

    expect(
      screen.getByText("Only the head coach or an admin can rate games."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
