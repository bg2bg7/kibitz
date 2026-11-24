import { describe, expect, it } from "vitest";
import type { Player } from "./arbiter.js";
import {
  DEFAULT_INITIAL_RATING,
  DEFAULT_K_FACTOR,
  RATING_GAME_RESULTS,
  RATING_SOURCE_LABELS,
  RATING_SOURCES,
  computeRatingBatch,
  isRatingGameResult,
  mapHallGame,
  matchKibitzId,
  normalizeKibitzId,
  summarizeHallTournament,
  type HallTournamentRecord,
  type RatingGameInput,
  type RatingPlayerInput,
} from "./ratings.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";

function roster(
  id: string,
  fullName: string,
  rating: number | null,
): RatingPlayerInput {
  return { id, fullName, rating };
}

function game(
  whitePlayerId: string,
  blackPlayerId: string,
  result: RatingGameInput["result"],
): RatingGameInput {
  return { whitePlayerId, blackPlayerId, result };
}

function player(id: string, kibitzId: string): Pick<Player, "id" | "kibitzId"> {
  return { id, kibitzId };
}

describe("arbiter rating domain", () => {
  it("exposes the rating sources and labels", () => {
    expect([...RATING_SOURCES]).toEqual(["hall", "free_play"]);
    expect(RATING_SOURCE_LABELS.hall).toBe("Hall");
    expect(RATING_SOURCE_LABELS.free_play).toBe("Free play");
    expect([...RATING_GAME_RESULTS]).toEqual(["1-0", "0-1", "1/2-1/2"]);
    expect(isRatingGameResult("1-0")).toBe(true);
    expect(isRatingGameResult("1/2-1/2")).toBe(true);
    expect(isRatingGameResult("*")).toBe(false);
    expect(isRatingGameResult(null)).toBe(false);
    expect(DEFAULT_INITIAL_RATING).toBe(1200);
    expect(DEFAULT_K_FACTOR).toBe(20);
  });

  it("carries ratings forward game by game", () => {
    const result = computeRatingBatch(
      [roster(A, "Ada", 1500), roster(B, "Bob", 1500), roster(C, "Cara", 1500)],
      [game(A, B, "1-0"), game(A, C, "1-0")],
    );

    expect(result.games.map((entry) => entry.sequence)).toEqual([1, 2]);
    expect(result.games[0]).toMatchObject({
      whitePlayerId: A,
      blackPlayerId: B,
      whiteName: "Ada",
      blackName: "Bob",
      whiteRatingBefore: 1500,
      blackRatingBefore: 1500,
      whiteRatingAfter: 1510,
      blackRatingAfter: 1490,
      result: "1-0",
    });
    expect(result.games[1]).toMatchObject({
      whiteRatingBefore: 1510,
      blackRatingBefore: 1500,
      whiteRatingAfter: 1520,
      blackRatingAfter: 1490,
    });
    expect(result.players.map((entry) => entry.playerId)).toEqual([A, B, C]);
    expect(result.players.map((entry) => entry.ratingAfter)).toEqual([1520, 1490, 1490]);
  });

  it("seeds an unrated player at 1200 and rates the game", () => {
    const result = computeRatingBatch(
      [roster(A, "Unrated", null), roster(B, "Rated", 1200)],
      [game(A, B, "1-0")],
    );

    expect(result.players).toEqual([
      { playerId: A, ratingBefore: null, ratingAfter: 1210 },
      { playerId: B, ratingBefore: 1200, ratingAfter: 1190 },
    ]);
  });

  it("honours explicit batch options", () => {
    const result = computeRatingBatch([roster(A, "Ada", null), roster(B, "Bob", 2000)], [
      game(A, B, "0-1"),
    ], { initialRating: 2000, kFactor: 40 });

    expect(result.games[0]).toMatchObject({
      whiteRatingBefore: 2000,
      whiteRatingAfter: 1980,
      blackRatingAfter: 2020,
    });
  });

  it("rejects self-pairings, unknown players, and duplicate rosters", () => {
    expect(() => computeRatingBatch([roster(A, "Ada", 1500)], [game(A, A, "0-1")])).toThrow(
      "A player cannot be paired against themselves.",
    );
    expect(() => computeRatingBatch([roster(A, "Ada", 1500)], [game(A, B, "1-0")])).toThrow(
      `Unknown player in rating batch: ${B}`,
    );
    expect(() =>
      computeRatingBatch([roster(A, "Ada", 1500), roster(A, "Ada again", 1500)], []),
    ).toThrow("Duplicate player in rating batch.");
  });

  it("normalizes KibitzIDs and refuses ambiguous matches", () => {
    expect(normalizeKibitzId("  Ada \n")).toBe("ada");
    const players = [player(A, " ada "), player(B, "bob"), player(C, "Bob")];

    expect(matchKibitzId(players, "ADA")).toBe(A);
    expect(matchKibitzId(players, null)).toBeNull();
    expect(matchKibitzId(players, "   ")).toBeNull();
    expect(matchKibitzId(players, "carol")).toBeNull();
    expect(matchKibitzId(players, "bob")).toBeNull();
  });

  it("maps Hall games onto the roster", () => {
    const players = [player(A, "ada"), player(B, "bob")];

    expect(mapHallGame(players, { whiteHandle: null, blackHandle: "bob" })).toEqual({
      kind: "skip",
    });
    expect(mapHallGame(players, { whiteHandle: "carol", blackHandle: "dave" })).toEqual({
      kind: "skip",
    });
    expect(mapHallGame(players, { whiteHandle: "ada", blackHandle: "carol" })).toEqual({
      kind: "unmapped",
      handles: ["carol"],
    });
    expect(mapHallGame(players, { whiteHandle: "ada", blackHandle: "BOB" })).toEqual({
      kind: "mapped",
      whitePlayerId: A,
      blackPlayerId: B,
    });
  });

  it("summarizes what a Hall import would rate", () => {
    const players = [player(A, "ada"), player(B, "bob")];
    const tournament: HallTournamentRecord = {
      id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      title: "Spring Open",
      status: "finished",
      games: [
        { id: "g1", round: 1, whiteHandle: "ada", blackHandle: "bob", result: "1-0" },
        { id: "g2", round: 2, whiteHandle: "carol", blackHandle: "dave", result: "0-1" },
        { id: "g3", round: 3, whiteHandle: null, blackHandle: "bob", result: "0-1" },
        { id: "g4", round: 4, whiteHandle: "ada", blackHandle: "carol", result: "*" },
        { id: "g5", round: 5, whiteHandle: "zed", blackHandle: "yan", result: "1/2-1/2" },
      ],
    };

    const summary = summarizeHallTournament(tournament, players, new Set(["g1"]));

    expect(summary).toEqual({
      id: tournament.id,
      title: "Spring Open",
      gameCount: 5,
      ratableGameCount: 3,
      mappedGameCount: 1,
      importedGameCount: 1,
      unmappedHandles: [],
    });

    const pending = summarizeHallTournament(tournament, [player(A, "ada")], new Set());
    expect(pending.mappedGameCount).toBe(0);
    expect(pending.importedGameCount).toBe(0);
    expect(pending.unmappedHandles).toEqual(["bob"]);
  });
});
