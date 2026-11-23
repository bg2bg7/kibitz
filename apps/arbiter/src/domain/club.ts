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

export interface Player {
  id: string;
  fullName: string;
  kibitzId: string;
  group: PlayerGroup;
  rating: number | null;
  notes: string;
}

export interface PlayerDraft {
  fullName: string;
  kibitzId: string;
  group: PlayerGroup;
  rating: number | null;
  notes: string;
}

export interface Club {
  id: string;
  name: string;
  players: Player[];
}

export function createId(prefix: "club" | "player"): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return `${prefix}-${uuid}`;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createClub(name: string): Club {
  return {
    id: createId("club"),
    name: name.trim() || "Untitled Club",
    players: [],
  };
}

export function createPlayer(draft: PlayerDraft): Player {
  return {
    id: createId("player"),
    fullName: draft.fullName.trim(),
    kibitzId: draft.kibitzId.trim(),
    group: draft.group,
    rating: draft.rating,
    notes: draft.notes.trim(),
  };
}

export function playerDraftFromPlayer(player: Player): PlayerDraft {
  return {
    fullName: player.fullName,
    kibitzId: player.kibitzId,
    group: player.group,
    rating: player.rating,
    notes: player.notes,
  };
}

export function parseRatingInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return null;
  return Math.round(parsed);
}
