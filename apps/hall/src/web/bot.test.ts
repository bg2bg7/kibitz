import { ChessPosition, INITIAL_FEN } from "@suite/chess-core";
import { describe, expect, it } from "vitest";
import { botMoveDelayMs, botReplyDelayMs, pickRandomLegalMove, pickRandomPhrase } from "./bot";
import { OPENING_PHRASES } from "./phrases";

const CHECKMATE_FEN = "7k/6Q1/6K1/8/8/8/8/8 b - - 0 1";

describe("hall bot", () => {
  it("picks moves that are legal in the current position at both random extremes", () => {
    for (const random of [() => 0, () => 0.999]) {
      const move = pickRandomLegalMove(INITIAL_FEN, random);
      expect(move).not.toBeNull();
      expect(new ChessPosition(INITIAL_FEN).tryMove(move!)).not.toBeNull();
    }
  });

  it("returns null when the side to move has no legal moves", () => {
    const position = new ChessPosition(CHECKMATE_FEN);
    expect(position.getLegalMoves()).toEqual([]);
    expect(pickRandomLegalMove(CHECKMATE_FEN)).toBeNull();
  });

  it("picks canned phrases from the matching phase, avoiding an exact repeat", () => {
    expect(pickRandomPhrase("opening", null, () => 0)).toBe("Good luck!");
    const alternative = pickRandomPhrase("opening", "Good luck!", () => 0);
    expect(alternative).not.toBe("Good luck!");
    expect(OPENING_PHRASES as readonly string[]).toContain(alternative);
    expect(pickRandomPhrase("postgame", null, () => 0)).toBe("Good game!");
  });

  it("clamps bot latencies to their documented ranges", () => {
    expect(botMoveDelayMs(() => 0)).toBe(400);
    expect(botMoveDelayMs(() => 0.999999)).toBe(900);
    expect(botReplyDelayMs(() => 0)).toBe(600);
    expect(botReplyDelayMs(() => 0.999999)).toBe(999);
  });
});
