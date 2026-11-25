import { describe, expect, it } from "vitest";
import {
  ChessPosition,
  INITIAL_FEN,
  calculateEloDelta,
  calculateSolkoff,
  estimatePerformanceRating,
  generatePairings,
  isLegalMove,
  parsePgnGames,
  serializePgnGames,
} from "./index.js";

describe("@suite/chess-core", () => {
  it("validates legal and illegal chess moves from initial FEN", () => {
    const pos = new ChessPosition();
    expect(pos.fen).toBe(INITIAL_FEN);
    expect(pos.getLegalMoves()).toHaveLength(20);

    const applied = pos.tryMove({ from: "e2", to: "e4" });
    expect(applied?.san).toBe("e4");
    expect(pos.turn).toBe("b");

    expect(isLegalMove(INITIAL_FEN, "e4")).toBe(true);
    expect(isLegalMove(INITIAL_FEN, { from: "e2", to: "e5" })).toBe(false);
  });

  it("extracts headers in PGN stub and generates deterministic pairings", () => {
    const games = parsePgnGames('[Event "Club Round 1"]\n[Result "1-0"]\n\n1. e4 e5 1-0');
    expect(games).toHaveLength(1);
    expect(games[0]?.headers["Event"]).toBe("Club Round 1");

    const pairings = generatePairings(
      [
        { id: "p1", rating: 1400, score: 1, opponentsPlayed: [], colorHistory: [], active: true },
        { id: "p2", rating: 1200, score: 1, opponentsPlayed: [], colorHistory: [], active: true },
        { id: "p3", rating: 1100, score: 0, opponentsPlayed: [], colorHistory: [], active: true },
      ],
      "swiss",
    );
    expect(pairings).toHaveLength(2);
    expect(pairings[0]).toEqual({ board: 1, whitePlayerId: "p1", blackPlayerId: "p2" });
    expect(pairings[1]).toEqual({ board: 2, whitePlayerId: "p3", blackPlayerId: null });
    expect(calculateSolkoff(["p1", "p2"], { p1: 3, p2: 2.5 })).toBe(5.5);
  });

  it("calculates Elo rating deltas symmetrically", () => {
    expect(
      calculateEloDelta({ playerRating: 1500, opponentRating: 1500, score: 1, kFactor: 20 }),
    ).toBe(10);
    expect(
      calculateEloDelta({ playerRating: 1500, opponentRating: 1500, score: 0.5, kFactor: 20 }),
    ).toBe(0);
  });

  it("rewards upsets and penalizes losses without symmetric score leakage", () => {
    const win = calculateEloDelta({
      playerRating: 1200,
      opponentRating: 1600,
      score: 1,
      kFactor: 20,
    });
    const loss = calculateEloDelta({
      playerRating: 1600,
      opponentRating: 1200,
      score: 0,
      kFactor: 20,
    });
    const expectedLoss = calculateEloDelta({
      playerRating: 1600,
      opponentRating: 1200,
      score: 0,
      kFactor: 20,
    });
    const favoriteWin = calculateEloDelta({
      playerRating: 1600,
      opponentRating: 1200,
      score: 1,
      kFactor: 20,
    });

    expect(win).toBeGreaterThan(favoriteWin);
    expect(loss).toBeLessThan(0);
    expect(loss).toBe(expectedLoss);
    expect(win).toBeGreaterThan(0);
  });

  it("estimates performance rating monotonically with score", () => {
    const opponents = [1400, 1500, 1600];
    const low = estimatePerformanceRating(opponents, 1);
    const mid = estimatePerformanceRating(opponents, 2);
    const high = estimatePerformanceRating(opponents, 3);

    expect(low).toBeLessThan(mid);
    expect(mid).toBeLessThan(high);
    expect(estimatePerformanceRating([], 0)).toBe(0);
  });

  it("pairings exclude inactive players, assign a bye, and order deterministically", () => {
    const players = [
      { id: "zeta", rating: 1500, score: 2, opponentsPlayed: [], colorHistory: [], active: true },
      { id: "alpha", rating: 1600, score: 2, opponentsPlayed: [], colorHistory: [], active: true },
      { id: "beta", rating: 1200, score: 1, opponentsPlayed: [], colorHistory: [], active: true },
      { id: "inactive", rating: 2000, score: 0, opponentsPlayed: [], colorHistory: [], active: false },
    ];

    const pairings = generatePairings(players, "swiss");

    expect(pairings).toEqual([
      { board: 1, whitePlayerId: "alpha", blackPlayerId: "zeta" },
      { board: 2, whitePlayerId: "beta", blackPlayerId: null },
    ]);
    expect(pairings.some((pairing) => pairing.whitePlayerId === "inactive")).toBe(false);
    expect(generatePairings(players, "swiss")).toEqual(pairings);
  });

  it("parses multi-game PGNs with nested RAVs, root/variation comments, NAGs, and [FEN]", () => {
    const pgn = [
      '[Event "Game 1 \\"Finals\\""]',
      '[White "Alice"]',
      '[Black "Bob"]',
      '[Result "1-0"]',
      "",
      "{ Study intro [%at #1] } 1. e4! { Control center [%cal Ge2e4] } 1... e5 ( { Sicilian } 1... c5 $5 2. Nf3 ( 2. Nc3 Nc6 ) ) ( 1... e6 ) 2. Nf3 1-0",
      "",
      '[Event "Endgame Puzzle"]',
      '[FEN "4k3/4P3/4K3/8/8/8/8/8 w - - 0 40"]',
      '[Result "*"]',
      "",
      "40. Kd6 Kf7 *",
    ].join("\n");

    const games = parsePgnGames(pgn);
    expect(games).toHaveLength(2);

    const g0 = games[0]!;
    expect(g0.headers["Event"]).toBe('Game 1 "Finals"');
    expect(g0.rootComments).toEqual(["Study intro [%at #1]"]);
    expect(g0.result).toBe("1-0");
    expect(g0.rootMoves).toHaveLength(1);

    const e4 = g0.rootMoves[0]!;
    expect(e4.san).toBe("e4");
    expect(e4.nags).toEqual(["$1"]);
    expect(e4.comments).toEqual(["Control center [%cal Ge2e4]"]);
    expect(e4.children.map((c) => c.san)).toEqual(["e5", "c5", "e6"]);

    const c5 = e4.children[1]!;
    expect(c5.comments).toEqual(["Sicilian"]);
    expect(c5.nags).toEqual(["$5"]);
    expect(c5.children.map((c) => c.san)).toEqual(["Nf3", "Nc3"]);
    expect(c5.children[1]?.children[0]?.san).toBe("Nc6");

    const e5 = e4.children[0]!;
    expect(e5.children[0]?.san).toBe("Nf3");

    const g1 = games[1]!;
    expect(g1.headers["Event"]).toBe("Endgame Puzzle");
    expect(g1.rootMoves[0]?.san).toBe("Kd6");
    expect(g1.rootMoves[0]?.children[0]?.san).toBe("Kf7");

    // Round-trip serialization
    const serialized = serializePgnGames(games);
    expect(serialized).toContain('[Event "Game 1 \\"Finals\\""]');
    expect(serialized).toContain("40. Kd6 Kf7 *");
    const reparsed = parsePgnGames(serialized);
    expect(reparsed).toEqual(games);
  });

  it("ignores malformed leading RAVs before any move in a sequence", () => {
    const games = parsePgnGames("(1. d4) 1. e4 e5 *");
    expect(games).toHaveLength(1);
    expect(games[0]?.rootMoves.map((m) => m.san)).toEqual(["e4"]);
  });

  it("tokenizes numeric NAGs attached directly to SAN moves and leading ellipsis without move number", () => {
    const games = parsePgnGames("1. e4$1 ...e5$6 ( ...c5$5 ) 2. Nf3$3 *");
    expect(games).toHaveLength(1);
    const e4 = games[0]!.rootMoves[0]!;
    expect(e4.san).toBe("e4");
    expect(e4.nags).toEqual(["$1"]);
    expect(e4.children.map((c) => c.san)).toEqual(["e5", "c5"]);
    expect(e4.children[0]?.nags).toEqual(["$6"]);
    expect(e4.children[1]?.nags).toEqual(["$5"]);
    expect(e4.children[0]?.children[0]?.san).toBe("Nf3");
    expect(e4.children[0]?.children[0]?.nags).toEqual(["$3"]);
  });

  it("sanitizes brace characters in comments and strips newlines from header values on serialization", () => {
    const serialized = serializePgnGames([
      {
        headers: {
          Event: "Line 1\nLine 2\r\nLine 3\rEnd",
          Result: "*",
        },
        rootComments: ["Intro {nested} } breakout"],
        rootMoves: [
          {
            san: "e4",
            nags: [],
            comments: ["Move } 1. d4 { injected"],
            children: [],
          },
        ],
        result: "*",
      },
    ]);

    expect(serialized).toContain('[Event "Line 1 Line 2 Line 3 End"]');
    // No line breaks inside header tag lines
    for (const line of serialized.split("\n")) {
      if (line.startsWith("[")) {
        expect(line.endsWith("]")).toBe(true);
      }
    }

    const reparsed = parsePgnGames(serialized);
    expect(reparsed).toHaveLength(1);
    expect(reparsed[0]?.headers["Event"]).toBe("Line 1 Line 2 Line 3 End");
    expect(reparsed[0]?.rootComments).toEqual(["Intro nested  breakout"]);
    expect(reparsed[0]?.rootMoves).toHaveLength(1);
    expect(reparsed[0]?.rootMoves[0]?.san).toBe("e4");
    expect(reparsed[0]?.rootMoves[0]?.comments).toEqual(["Move  1. d4  injected"]);
    expect(reparsed[0]?.rootMoves[0]?.children).toEqual([]);
  });

  it("handles deeply nested RAVs and very long mainlines without overflowing the call stack", () => {
    const deepRav = `1. e4 ${"(1. d4 ".repeat(200)}${")".repeat(200)} *`;
    const parsedRav = parsePgnGames(deepRav);
    expect(parsedRav).toHaveLength(1);
    expect(parsedRav[0]?.rootMoves[0]?.san).toBe("e4");

    // 1000-move (2000-ply) legal knight-shuffle mainline
    const moves: string[] = [];
    for (let i = 0; i < 500; i++) {
      moves.push("Nf3", "Nf6", "Ng1", "Ng8");
    }
    const longPgn = `${moves.map((san, idx) => (idx % 2 === 0 ? `${idx / 2 + 1}. ${san}` : san)).join(" ")} *`;
    const parsedLong = parsePgnGames(longPgn);
    expect(parsedLong).toHaveLength(1);
    const serialized = serializePgnGames(parsedLong);
    expect(serialized).toContain("1000. Ng1 Ng8");
  });
});

