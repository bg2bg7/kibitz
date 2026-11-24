import { createContext, useContext } from "react";
import type { KibitzSessionUser } from "@suite/ui";
import type { Club, ClubCreateInput, ClubUpdateInput, PlayerDraft } from "../../shared/arbiter.js";
import type { RatedPlayer } from "../../shared/ratings.js";

export type ArbiterStatus = "loading" | "ready" | "error";
export type ArbiterSource = "live" | "cache";

export interface ArbiterContextValue {
  sessionUser: KibitzSessionUser | null;
  setSessionUser: (user: KibitzSessionUser | null) => void;
  clubs: Club[];
  activeClub: Club | null;
  activeClubId: string | null;
  selectClub: (clubId: string) => void;
  status: ArbiterStatus;
  source: ArbiterSource;
  notice: string | null;
  error: string | null;
  reload: () => void;
  createClub: (input: ClubCreateInput) => Promise<void>;
  updateClub: (clubId: string, input: ClubUpdateInput) => Promise<void>;
  deleteClub: (clubId: string) => Promise<void>;
  addAssistant: (clubId: string, handle: string) => Promise<void>;
  removeAssistant: (clubId: string, userId: string) => Promise<void>;
  createPlayer: (clubId: string, draft: PlayerDraft) => Promise<void>;
  updatePlayer: (clubId: string, playerId: string, draft: PlayerDraft) => Promise<void>;
  deletePlayer: (clubId: string, playerId: string) => Promise<void>;
  applyPlayerRatings: (clubId: string, players: readonly RatedPlayer[]) => void;
}

export const ArbiterContext = createContext<ArbiterContextValue | null>(null);

export function useArbiter(): ArbiterContextValue {
  const value = useContext(ArbiterContext);
  if (value === null) {
    throw new Error("useArbiter must be used within ArbiterProvider.");
  }
  return value;
}
