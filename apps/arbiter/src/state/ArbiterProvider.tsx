import { useEffect, useMemo, useReducer, useState, type ReactNode } from "react";
import { createClub } from "../domain/club";
import {
  isLocalPersistenceAvailable,
  loadArbiterState,
  saveArbiterState,
} from "../local/clubStorage";
import { ArbiterContext, type ArbiterContextValue } from "./arbiterContext";
import { EMPTY_ARBITER_STATE, clubReducer, findActiveClub } from "./clubReducer";

const UNAVAILABLE_WARNING =
  "IndexedDB is unavailable in this browser; club data will be lost when this tab closes.";
const READ_ERROR = "Could not read local club data. Changes may not be saved.";
const WRITE_ERROR = "Could not save local club data. Changes may be lost when this tab closes.";

export interface ArbiterProviderProps {
  children: ReactNode;
}

export function ArbiterProvider({ children }: ArbiterProviderProps) {
  const [state, dispatch] = useReducer(clubReducer, EMPTY_ARBITER_STATE);
  const [hydrated, setHydrated] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function hydrate() {
      if (!isLocalPersistenceAvailable()) {
        setStorageError(UNAVAILABLE_WARNING);
      }

      try {
        const stored = await loadArbiterState();
        if (cancelled) return;
        if (stored && stored.clubs.length > 0) {
          dispatch({ type: "hydrate", clubs: stored.clubs, activeClubId: stored.activeClubId });
        } else {
          const club = createClub("My Club");
          dispatch({ type: "hydrate", clubs: [club], activeClubId: club.id });
        }
      } catch {
        if (cancelled) return;
        setStorageError(READ_ERROR);
        const club = createClub("My Club");
        dispatch({ type: "hydrate", clubs: [club], activeClubId: club.id });
      }

      if (!cancelled) setHydrated(true);
    }

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    let cancelled = false;

    saveArbiterState({ clubs: state.clubs, activeClubId: state.activeClubId }).then(
      () => {
        if (!cancelled) {
          setStorageError((previous) => (previous === UNAVAILABLE_WARNING ? previous : null));
        }
      },
      () => {
        if (!cancelled) setStorageError(WRITE_ERROR);
      },
    );

    return () => {
      cancelled = true;
    };
  }, [state.clubs, state.activeClubId, hydrated]);

  const value = useMemo<ArbiterContextValue>(
    () => ({
      clubs: state.clubs,
      activeClub: findActiveClub(state),
      activeClubId: state.activeClubId,
      hydrated,
      storageError,
      dispatch,
    }),
    [state, hydrated, storageError],
  );

  return <ArbiterContext.Provider value={value}>{children}</ArbiterContext.Provider>;
}
