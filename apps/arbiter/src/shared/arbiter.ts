import type { UserRole } from "@suite/auth-core";

export const PLAYER_GROUPS = ["PAWNS", "KNIGHTS", "BISHOPS", "ROOKS"] as const;
export type PlayerGroup = (typeof PLAYER_GROUPS)[number];

export const PLAYER_GROUP_LABELS: Record<PlayerGroup, string> = {
  PAWNS: "Pawns",
  KNIGHTS: "Knights",
  BISHOPS: "Bishops",
  ROOKS: "Rooks",
};

export const DEFAULT_PLAYER_GROUP: PlayerGroup = "PAWNS";

export function isPlayerGroup(value: unknown): value is PlayerGroup {
  return typeof value === "string" && (PLAYER_GROUPS as readonly string[]).includes(value);
}

/** How the signed-in user may act on a single club. */
export type ClubAccess = "admin" | "coach" | "assistant";

/** A non-student account allowed to read one club's roster without changing it. */
export interface Assistant {
  userId: string;
  handle: string;
}

/** A club player. Records contain exactly name, KibitzID, rating, and group. */
export interface Player {
  id: string;
  clubId: string;
  fullName: string;
  kibitzId: string;
  rating: number | null;
  group: PlayerGroup;
}

export type PlayerDraft = Omit<Player, "id" | "clubId">;

export interface Club {
  id: string;
  name: string;
  coachUserId: string;
  coachHandle: string;
  access: ClubAccess;
  assistants: Assistant[];
  players: Player[];
  createdAt: string;
  updatedAt: string;
}

export interface Viewer {
  sub: string;
  handle: string;
  role: UserRole;
}

export interface ClubsResponse {
  viewer: Viewer;
  clubs: Club[];
}

export interface ClubCreateInput {
  name: string;
  coachHandle: string;
}

export interface ClubUpdateInput {
  name?: string;
  coachHandle?: string;
}

export interface StaffInput {
  handle: string;
}

export function playerDraftFromPlayer(player: Player): PlayerDraft {
  return {
    fullName: player.fullName,
    kibitzId: player.kibitzId,
    group: player.group,
    rating: player.rating,
  };
}

export function parseRatingInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return null;
  return Math.round(parsed);
}
