import { calculateEloDelta } from "@suite/chess-core";
import type { Player } from "./arbiter.js";

/** Where a batch of rated games came from. */
export const RATING_SOURCES = ["hall", "free_play"] as const;
export type RatingSource = (typeof RATING_SOURCES)[number];

export const RATING_SOURCE_LABELS: Record<RatingSource, string> = {
  hall: "Hall",
  free_play: "Free play",
};

export const RATING_GAME_RESULTS = ["1-0", "0-1", "1/2-1/2"] as const;
export type RatingGameResult = (typeof RATING_GAME_RESULTS)[number];

export function isRatingGameResult(value: unknown): value is RatingGameResult {
  return typeof value === "string" && (RATING_GAME_RESULTS as readonly string[]).includes(value);
}

/** Unrated roster players start from this rating when they first play. */
export const DEFAULT_INITIAL_RATING = 1200;
/** Fixed K-factor for club club-level Elo batches. */
export const DEFAULT_K_FACTOR = 20;

export interface RatingPlayerInput {
  id: string;
  fullName: string;
  rating: number | null;
}

export interface RatingGameInput {
  whitePlayerId: string;
  blackPlayerId: string;
  result: RatingGameResult;
}

export interface RatedPlayer {
  playerId: string;
  ratingBefore: number | null;
  ratingAfter: number;
}

export interface RatedGame {
  sequence: number;
  whitePlayerId: string;
  blackPlayerId: string;
  whiteName: string;
  blackName: string;
  whiteRatingBefore: number;
  blackRatingBefore: number;
  whiteRatingAfter: number;
  blackRatingAfter: number;
  result: RatingGameResult;
}

export interface RatingBatchComputation {
  games: RatedGame[];
  players: RatedPlayer[];
}

export interface RatingBatchOptions {
  initialRating?: number;
  kFactor?: number;
}

function whiteScoreFor(result: RatingGameResult): 0 | 0.5 | 1 {
  if (result === "1-0") return 1;
  if (result === "0-1") return 0;
  return 0.5;
}

function blackScoreFor(result: RatingGameResult): 0 | 0.5 | 1 {
  if (result === "1-0") return 0;
  if (result === "0-1") return 1;
  return 0.5;
}

/**
 * Applies a list of games in order, carrying each player's rating forward game by game.
 * Unrated players are seeded at `initialRating` and rated from their first game.
 */
export function computeRatingBatch(
  players: readonly RatingPlayerInput[],
  games: readonly RatingGameInput[],
  options: RatingBatchOptions = {},
): RatingBatchComputation {
  const initialRating = options.initialRating ?? DEFAULT_INITIAL_RATING;
  const kFactor = options.kFactor ?? DEFAULT_K_FACTOR;

  const byId = new Map<string, RatingPlayerInput>();
  for (const player of players) {
    if (byId.has(player.id)) throw new Error("Duplicate player in rating batch.");
    byId.set(player.id, player);
  }

  const running = new Map<string, number>();
  for (const player of players) running.set(player.id, player.rating ?? initialRating);
  const appearance: string[] = [];
  const seen = new Set<string>();

  const rated: RatedGame[] = [];
  games.forEach((game, index) => {
    const white = byId.get(game.whitePlayerId);
    if (!white) throw new Error(`Unknown player in rating batch: ${game.whitePlayerId}`);
    const black = byId.get(game.blackPlayerId);
    if (!black) throw new Error(`Unknown player in rating batch: ${game.blackPlayerId}`);
    if (game.whitePlayerId === game.blackPlayerId) {
      throw new Error("A player cannot be paired against themselves.");
    }

    const whiteRatingBefore = running.get(game.whitePlayerId) as number;
    const blackRatingBefore = running.get(game.blackPlayerId) as number;
    const whiteRatingAfter =
      whiteRatingBefore +
      calculateEloDelta({
        playerRating: whiteRatingBefore,
        opponentRating: blackRatingBefore,
        score: whiteScoreFor(game.result),
        kFactor,
      });
    const blackRatingAfter =
      blackRatingBefore +
      calculateEloDelta({
        playerRating: blackRatingBefore,
        opponentRating: whiteRatingBefore,
        score: blackScoreFor(game.result),
        kFactor,
      });

    running.set(game.whitePlayerId, whiteRatingAfter);
    running.set(game.blackPlayerId, blackRatingAfter);

    for (const id of [game.whitePlayerId, game.blackPlayerId]) {
      if (seen.has(id)) continue;
      seen.add(id);
      appearance.push(id);
    }

    rated.push({
      sequence: index + 1,
      whitePlayerId: game.whitePlayerId,
      blackPlayerId: game.blackPlayerId,
      whiteName: white.fullName,
      blackName: black.fullName,
      whiteRatingBefore,
      blackRatingBefore,
      whiteRatingAfter,
      blackRatingAfter,
      result: game.result,
    });
  });

  return {
    games: rated,
    players: appearance.map((playerId) => ({
      playerId,
      ratingBefore: byId.get(playerId)?.rating ?? null,
      ratingAfter: running.get(playerId) as number,
    })),
  };
}

export interface HallGameRecord {
  id: string;
  round: number;
  whiteHandle: string | null;
  blackHandle: string | null;
  result: string;
}

export interface HallTournamentRecord {
  id: string;
  title: string;
  status: "scheduled" | "active" | "finished";
  games: HallGameRecord[];
}

export interface HallTournamentSummary {
  id: string;
  title: string;
  gameCount: number;
  ratableGameCount: number;
  mappedGameCount: number;
  importedGameCount: number;
  unmappedHandles: string[];
}

export type HallGameMapping =
  | { kind: "skip" }
  | { kind: "unmapped"; handles: string[] }
  | { kind: "mapped"; whitePlayerId: string; blackPlayerId: string };

export function normalizeKibitzId(value: string): string {
  return value.trim().toLowerCase();
}

/** Resolves a Hall handle against the roster; duplicated or unknown KibitzIDs never match. */
export function matchKibitzId(
  players: readonly Pick<Player, "id" | "kibitzId">[],
  handle: string | null,
): string | null {
  const normalized = handle === null ? "" : normalizeKibitzId(handle);
  if (!normalized) return null;
  const matches = players.filter((player) => normalizeKibitzId(player.kibitzId) === normalized);
  return matches.length === 1 ? (matches[0]?.id ?? null) : null;
}

export function mapHallGame(
  players: readonly Pick<Player, "id" | "kibitzId">[],
  game: Pick<HallGameRecord, "whiteHandle" | "blackHandle">,
): HallGameMapping {
  const whiteHandle = game.whiteHandle?.trim() ?? "";
  const blackHandle = game.blackHandle?.trim() ?? "";
  if (!whiteHandle || !blackHandle) return { kind: "skip" };

  const whitePlayerId = matchKibitzId(players, whiteHandle);
  const blackPlayerId = matchKibitzId(players, blackHandle);
  if (whitePlayerId === null && blackPlayerId === null) return { kind: "skip" };
  if (whitePlayerId === null || blackPlayerId === null) {
    return {
      kind: "unmapped",
      handles: whitePlayerId === null ? [whiteHandle] : [blackHandle],
    };
  }
  return { kind: "mapped", whitePlayerId, blackPlayerId };
}

/** Counts what a Hall import would do for one club without touching stored state. */
export function summarizeHallTournament(
  tournament: HallTournamentRecord,
  players: readonly Pick<Player, "id" | "kibitzId">[],
  ratedSourceRefs: ReadonlySet<string>,
): HallTournamentSummary {
  let ratableGameCount = 0;
  let mappedGameCount = 0;
  let importedGameCount = 0;
  const unmapped = new Set<string>();

  for (const game of tournament.games) {
    if (game.whiteHandle === null || game.blackHandle === null) continue;
    if (!isRatingGameResult(game.result)) continue;
    ratableGameCount += 1;

    const mapping = mapHallGame(players, game);
    if (mapping.kind === "unmapped") {
      for (const handle of mapping.handles) unmapped.add(handle);
      continue;
    }
    if (mapping.kind !== "mapped") continue;

    mappedGameCount += 1;
    if (ratedSourceRefs.has(game.id)) importedGameCount += 1;
  }

  return {
    id: tournament.id,
    title: tournament.title,
    gameCount: tournament.games.length,
    ratableGameCount,
    mappedGameCount,
    importedGameCount,
    unmappedHandles: [...unmapped].sort(),
  };
}

export interface RatingGameRecord {
  id: string;
  clubId: string;
  source: RatingSource;
  sourceRef: string | null;
  sequence: number;
  whitePlayerId: string | null;
  blackPlayerId: string | null;
  whiteName: string;
  blackName: string;
  whiteRatingBefore: number;
  blackRatingBefore: number;
  whiteRatingAfter: number;
  blackRatingAfter: number;
  result: RatingGameResult;
  createdAt: string;
}

export interface RatingBatchResponse {
  games: RatingGameRecord[];
  players: RatedPlayer[];
  skipped: number;
  tournamentTitle?: string;
}
