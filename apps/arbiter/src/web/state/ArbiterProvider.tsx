import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { fetchKibitzSession, type KibitzSessionUser } from "@suite/ui";
import type { Club, ClubCreateInput, ClubUpdateInput, PlayerDraft } from "../../shared/arbiter.js";
import type { RatedPlayer } from "../../shared/ratings.js";
import {
  ArbiterApiError,
  addAssistant as addAssistantRequest,
  createClub as createClubRequest,
  createPlayer as createPlayerRequest,
  deleteClub as deleteClubRequest,
  deletePlayer as deletePlayerRequest,
  fetchClubs,
  removeAssistant as removeAssistantRequest,
  updateClub as updateClubRequest,
  updatePlayer as updatePlayerRequest,
} from "../api.js";
import { clearClubCache, loadClubCache, saveClubCache } from "../local/clubCache.js";
import {
  ArbiterContext,
  type ArbiterContextValue,
  type ArbiterSource,
  type ArbiterStatus,
} from "./arbiterContext.js";

const VITE_ENV = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;

const OFFLINE_NOTICE = "Offline: showing the last saved club data. Reconnect to make changes.";
const LOAD_ERROR = "Could not load club data.";
const READ_ONLY_ERROR = "Reconnect to make changes.";
const EMPTY_CLUBS: Club[] = [];

/** Club data together with the viewer it was loaded for; `sub: null` means signed out. */
interface ClubLoad {
  sub: string | null;
  clubs: Club[];
  source: ArbiterSource;
  notice: string | null;
  error: string | null;
  cacheable: boolean;
}

function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function pickActiveId(clubs: Club[], preferred: string | null): string | null {
  if (preferred !== null && clubs.some((club) => club.id === preferred)) return preferred;
  return clubs[0]?.id ?? null;
}

function replaceClub(clubs: Club[], updated: Club): Club[] {
  return clubs.map((club) => (club.id === updated.id ? updated : club));
}

function withPlayer(clubs: Club[], clubId: string, players: Club["players"]): Club[] {
  return clubs.map((club) => (club.id === clubId ? { ...club, players } : club));
}

function signedOutLoad(): ClubLoad {
  return { sub: null, clubs: [], source: "live", notice: null, error: null, cacheable: false };
}

function initialLoad(
  initialClubs: Club[] | undefined,
  initialSessionUser: KibitzSessionUser | null | undefined,
): ClubLoad | null {
  if (initialClubs !== undefined) {
    return {
      sub: initialSessionUser?.sub ?? null,
      clubs: initialClubs,
      source: "live",
      notice: null,
      error: null,
      cacheable: true,
    };
  }
  if (initialSessionUser === null) return signedOutLoad();
  return null;
}

export interface ArbiterProviderProps {
  children: ReactNode;
  /** Optional pre-resolved session for deterministic SSR tests. */
  initialSessionUser?: KibitzSessionUser | null;
  /** Optional pre-resolved club list for deterministic SSR tests. */
  initialClubs?: Club[];
}

export function ArbiterProvider({
  children,
  initialSessionUser,
  initialClubs,
}: ArbiterProviderProps) {
  const [sessionUser, setSessionUserState] = useState<KibitzSessionUser | null>(
    initialSessionUser ?? null,
  );
  const [load, setLoad] = useState<ClubLoad | null>(() =>
    initialLoad(initialClubs, initialSessionUser),
  );
  const [activeClubId, setActiveClubId] = useState<string | null>(initialClubs?.[0]?.id ?? null);
  const [reloadKey, setReloadKey] = useState(0);

  const viewerSub = sessionUser?.sub ?? null;
  const sessionRole = sessionUser?.role ?? null;
  const isStudent = sessionRole === "student";
  const matchesViewer = load !== null && load.sub === viewerSub;

  const status: ArbiterStatus = isStudent
    ? "ready"
    : matchesViewer
      ? load.error !== null
        ? "error"
        : "ready"
      : "loading";
  const clubs = useMemo(
    () => (!isStudent && matchesViewer ? load.clubs : EMPTY_CLUBS),
    [isStudent, load, matchesViewer],
  );
  const source: ArbiterSource = matchesViewer ? load.source : "live";
  const notice = matchesViewer ? load.notice : null;
  const error = matchesViewer ? load.error : null;

  // Cross-service session bootstrap. Skipped when a test pre-resolves the session.
  useEffect(() => {
    if (initialSessionUser !== undefined) return;
    let cancelled = false;

    void fetchKibitzSession({ env: VITE_ENV }).then(async (session) => {
      if (cancelled) return;
      if (session.authenticated && session.user) {
        setSessionUserState(session.user);
        return;
      }

      if (isOffline()) {
        const cached = await loadClubCache().catch(() => null);
        if (cancelled) return;
        if (cached) {
          setLoad({
            sub: null,
            clubs: cached.clubs,
            source: "cache",
            notice: OFFLINE_NOTICE,
            error: null,
            cacheable: false,
          });
          setActiveClubId(cached.clubs[0]?.id ?? null);
          return;
        }
      }

      setSessionUserState(null);
      setLoad(signedOutLoad());
      void clearClubCache().catch(() => undefined);
    });

    return () => {
      cancelled = true;
    };
  }, [initialSessionUser]);

  // Live club load. Students never call the roster API.
  useEffect(() => {
    if (initialClubs !== undefined) return;
    if (viewerSub === null || sessionRole === null || sessionRole === "student") return;

    let cancelled = false;

    void fetchClubs()
      .then((response) => {
        if (cancelled) return;
        setLoad({
          sub: viewerSub,
          clubs: response.clubs,
          source: "live",
          notice: null,
          error: null,
          cacheable: true,
        });
        setActiveClubId((previous) => pickActiveId(response.clubs, previous));
      })
      .catch(async (cause: unknown) => {
        if (cancelled) return;

        if (cause instanceof ArbiterApiError && cause.status === 401) {
          setSessionUserState(null);
          setLoad(signedOutLoad());
          void clearClubCache().catch(() => undefined);
          return;
        }

        if (cause instanceof ArbiterApiError && cause.status === 403) {
          setLoad({
            sub: viewerSub,
            clubs: [],
            source: "live",
            notice: null,
            error: cause.message,
            cacheable: false,
          });
          return;
        }

        const cached = await loadClubCache().catch(() => null);
        if (cancelled) return;
        if (cached && cached.viewerSub === viewerSub) {
          setLoad({
            sub: viewerSub,
            clubs: cached.clubs,
            source: "cache",
            notice: OFFLINE_NOTICE,
            error: null,
            cacheable: false,
          });
          setActiveClubId(cached.clubs[0]?.id ?? null);
          return;
        }

        setLoad({
          sub: viewerSub,
          clubs: [],
          source: "live",
          notice: null,
          error: LOAD_ERROR,
          cacheable: false,
        });
      });

    return () => {
      cancelled = true;
    };
  }, [initialClubs, viewerSub, sessionRole, reloadKey]);

  // Snapshot the last successful live read so an offline reload still shows the roster.
  useEffect(() => {
    if (load === null || !load.cacheable || load.source !== "live" || load.sub === null) return;
    void saveClubCache(load.sub, load.clubs).catch(() => undefined);
  }, [load]);

  const setSessionUser = useCallback((user: KibitzSessionUser | null) => {
    setSessionUserState(user);
    if (user !== null) return;
    setLoad(signedOutLoad());
    setActiveClubId(null);
    if (!isOffline()) void clearClubCache().catch(() => undefined);
  }, []);

  const selectClub = useCallback(
    (clubId: string) => {
      if (!clubs.some((club) => club.id === clubId)) return;
      setActiveClubId(clubId);
    },
    [clubs],
  );

  const reload = useCallback(() => {
    setLoad(null);
    setReloadKey((previous) => previous + 1);
  }, []);

  const updateLoadedClubs = useCallback((transform: (clubs: Club[]) => Club[]) => {
    setLoad((previous) =>
      previous === null ? null : { ...previous, clubs: transform(previous.clubs) },
    );
  }, []);

  const assertWritable = useCallback(() => {
    if (source === "cache") throw new Error(READ_ONLY_ERROR);
  }, [source]);

  const createClub = useCallback(
    async (input: ClubCreateInput) => {
      assertWritable();
      const club = await createClubRequest(input);
      updateLoadedClubs((previous) => [...previous, club]);
      setActiveClubId(club.id);
    },
    [assertWritable, updateLoadedClubs],
  );

  const updateClub = useCallback(
    async (clubId: string, input: ClubUpdateInput) => {
      assertWritable();
      const club = await updateClubRequest(clubId, input);
      updateLoadedClubs((previous) => replaceClub(previous, club));
    },
    [assertWritable, updateLoadedClubs],
  );

  const deleteClub = useCallback(
    async (clubId: string) => {
      assertWritable();
      await deleteClubRequest(clubId);
      updateLoadedClubs((previous) => previous.filter((club) => club.id !== clubId));
      setActiveClubId((previous) => (previous === clubId ? null : previous));
    },
    [assertWritable, updateLoadedClubs],
  );

  const addAssistant = useCallback(
    async (clubId: string, handle: string) => {
      assertWritable();
      const club = await addAssistantRequest(clubId, handle);
      updateLoadedClubs((previous) => replaceClub(previous, club));
    },
    [assertWritable, updateLoadedClubs],
  );

  const removeAssistant = useCallback(
    async (clubId: string, userId: string) => {
      assertWritable();
      const club = await removeAssistantRequest(clubId, userId);
      updateLoadedClubs((previous) => replaceClub(previous, club));
    },
    [assertWritable, updateLoadedClubs],
  );

  const createPlayer = useCallback(
    async (clubId: string, draft: PlayerDraft) => {
      assertWritable();
      const player = await createPlayerRequest(clubId, draft);
      updateLoadedClubs((previous) => {
        const club = previous.find((entry) => entry.id === clubId);
        if (!club) return previous;
        return withPlayer(previous, clubId, [...club.players, player]);
      });
    },
    [assertWritable, updateLoadedClubs],
  );

  const updatePlayer = useCallback(
    async (clubId: string, playerId: string, draft: PlayerDraft) => {
      assertWritable();
      const player = await updatePlayerRequest(clubId, playerId, draft);
      updateLoadedClubs((previous) => {
        const club = previous.find((entry) => entry.id === clubId);
        if (!club) return previous;
        return withPlayer(
          previous,
          clubId,
          club.players.map((entry) => (entry.id === playerId ? player : entry)),
        );
      });
    },
    [assertWritable, updateLoadedClubs],
  );

  const deletePlayer = useCallback(
    async (clubId: string, playerId: string) => {
      assertWritable();
      await deletePlayerRequest(clubId, playerId);
      updateLoadedClubs((previous) => {
        const club = previous.find((entry) => entry.id === clubId);
        if (!club) return previous;
        return withPlayer(
          previous,
          clubId,
          club.players.filter((entry) => entry.id !== playerId),
        );
      });
    },
    [assertWritable, updateLoadedClubs],
  );

  const activeClub = useMemo(
    () => clubs.find((club) => club.id === activeClubId) ?? clubs[0] ?? null,
    [activeClubId, clubs],
  );

  const applyPlayerRatings = useCallback(
    (clubId: string, rated: readonly RatedPlayer[]) => {
      if (rated.length === 0) return;
      const ratings = new Map(rated.map((player) => [player.playerId, player.ratingAfter]));
      updateLoadedClubs((previous) => {
        const club = previous.find((entry) => entry.id === clubId);
        if (!club) return previous;
        return withPlayer(
          previous,
          clubId,
          club.players.map((player) => {
            const rating = ratings.get(player.id);
            return rating === undefined ? player : { ...player, rating };
          }),
        );
      });
    },
    [updateLoadedClubs],
  );

  const value = useMemo<ArbiterContextValue>(
    () => ({
      sessionUser,
      setSessionUser,
      clubs,
      activeClub,
      activeClubId: activeClub?.id ?? null,
      selectClub,
      status,
      source,
      notice,
      error,
      reload,
      createClub,
      updateClub,
      deleteClub,
      addAssistant,
      removeAssistant,
      createPlayer,
      updatePlayer,
      deletePlayer,
      applyPlayerRatings,
    }),
    [
      activeClub,
      addAssistant,
      applyPlayerRatings,
      clubs,
      createClub,
      createPlayer,
      deleteClub,
      deletePlayer,
      error,
      notice,
      reload,
      removeAssistant,
      selectClub,
      sessionUser,
      setSessionUser,
      source,
      status,
      updateClub,
      updatePlayer,
    ],
  );

  return <ArbiterContext.Provider value={value}>{children}</ArbiterContext.Provider>;
}
