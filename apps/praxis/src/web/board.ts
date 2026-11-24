export const ALL_SQUARES: readonly string[] = [
  "a1",
  "b1",
  "c1",
  "d1",
  "e1",
  "f1",
  "g1",
  "h1",
  "a2",
  "b2",
  "c2",
  "d2",
  "e2",
  "f2",
  "g2",
  "h2",
  "a3",
  "b3",
  "c3",
  "d3",
  "e3",
  "f3",
  "g3",
  "h3",
  "a4",
  "b4",
  "c4",
  "d4",
  "e4",
  "f4",
  "g4",
  "h4",
  "a5",
  "b5",
  "c5",
  "d5",
  "e5",
  "f5",
  "g5",
  "h5",
  "a6",
  "b6",
  "c6",
  "d6",
  "e6",
  "f6",
  "g6",
  "h6",
  "a7",
  "b7",
  "c7",
  "d7",
  "e7",
  "f7",
  "g7",
  "h7",
  "a8",
  "b8",
  "c8",
  "d8",
  "e8",
  "f8",
  "g8",
  "h8",
];

const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;
const RANKS = ["1", "2", "3", "4", "5", "6", "7", "8"] as const;

/** Squares in visual reading order for the requested board orientation. */
export function getDisplaySquares(orientation: "white" | "black"): string[] {
  const ranks = orientation === "white" ? [...RANKS].reverse() : [...RANKS];
  const files = orientation === "white" ? [...FILES] : [...FILES].reverse();
  return ranks.flatMap((rank) => files.map((file) => `${file}${rank}`));
}

/** True when the square is dark-shaded, with a1 dark in the standard chess layout. */
export function isDarkSquare(square: string): boolean {
  const fileIndex = square.charCodeAt(0) - "a".charCodeAt(0);
  const rankIndex = square.charCodeAt(1) - "1".charCodeAt(0);
  return (fileIndex + rankIndex) % 2 === 0;
}

/** Picks a target square, never repeating the immediately preceding target. */
export function pickTargetSquare(previous: string | null, random: () => number): string {
  const index = Math.min(63, Math.floor(random() * 64));
  const candidate = ALL_SQUARES[index]!;
  if (candidate === previous) {
    return ALL_SQUARES[(index + 1) % 64]!;
  }
  return candidate;
}
