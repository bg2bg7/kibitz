import { createContext, useContext } from "react";
import type { Dispatch } from "react";
import type { Club } from "../domain/club";
import type { ArbiterAction } from "./clubReducer";

export interface ArbiterContextValue {
  clubs: readonly Club[];
  activeClub: Club | null;
  activeClubId: string | null;
  hydrated: boolean;
  storageError: string | null;
  dispatch: Dispatch<ArbiterAction>;
}

export const ArbiterContext = createContext<ArbiterContextValue | null>(null);

export function useArbiter(): ArbiterContextValue {
  const value = useContext(ArbiterContext);
  if (value === null) {
    throw new Error("useArbiter must be used within ArbiterProvider.");
  }
  return value;
}
