import { ChessPosition, type MoveInput } from "@suite/chess-core";
import { OPENING_PHRASES, POSTGAME_PHRASES, type OpeningPhrase, type PostgamePhrase } from "./phrases";

/**
 * Uniformly samples a legal move in the given position. Runs entirely in the browser.
 * Returns null when the position has no legal moves (already game over).
 */
export function pickRandomLegalMove(
  fen: string,
  random: () => number = Math.random,
): MoveInput | null {
  const moves = new ChessPosition(fen).getLegalMoves();
  if (moves.length === 0) return null;
  const index = Math.min(moves.length - 1, Math.floor(random() * moves.length));
  const chosen = moves[index];
  if (!chosen) return null;
  return chosen.promotion
    ? { from: chosen.from, to: chosen.to, promotion: chosen.promotion }
    : { from: chosen.from, to: chosen.to };
}

/**
 * Picks a canned phrase from the current chat phase, avoiding repeating the player's exact phrase
 * whenever an alternative exists.
 */
export function pickRandomPhrase(
  phase: "opening" | "postgame",
  exclude: string | null,
  random: () => number = Math.random,
): string {
  const all: readonly (OpeningPhrase | PostgamePhrase)[] =
    phase === "opening" ? OPENING_PHRASES : POSTGAME_PHRASES;
  const alternatives = exclude === null ? [...all] : all.filter((phrase) => phrase !== exclude);
  const pool = alternatives.length > 0 ? alternatives : [...all];
  const index = Math.min(pool.length - 1, Math.floor(random() * pool.length));
  const chosen = pool[index];
  if (chosen === undefined) {
    throw new Error(`No canned phrase available for phase "${phase}".`);
  }
  return chosen;
}

/** Bot move latency: 400–900 ms inclusive. */
export function botMoveDelayMs(random: () => number = Math.random): number {
  return Math.min(900, 400 + Math.floor(random() * 501));
}

/** Bot canned-reply latency: 600–999 ms inclusive. */
export function botReplyDelayMs(random: () => number = Math.random): number {
  return Math.min(999, 600 + Math.floor(random() * 400));
}
