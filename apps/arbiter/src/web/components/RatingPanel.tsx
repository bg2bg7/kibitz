import { useCallback, useEffect, useState } from "react";
import type { Club } from "../../shared/arbiter.js";
import {
  RATING_SOURCE_LABELS,
  type HallTournamentSummary,
  type RatedPlayer,
  type RatingGameRecord,
} from "../../shared/ratings.js";
import { fetchHallTournaments, fetchRatingGames, rateHallTournament } from "../api.js";
import { useArbiter } from "../state/arbiterContext.js";
import { FreePlayBatchPanel } from "./FreePlayBatchPanel.js";

const LOAD_ERROR = "Could not load rating records.";
const IMPORT_ERROR = "That import could not be saved.";
const OFFLINE_NOTICE = "Reconnect to view rating records or import a Hall tournament.";

type LoadStatus = "loading" | "ready" | "error";

interface RatingData {
  games: RatingGameRecord[];
  tournaments: HallTournamentSummary[];
}

interface RatingLoad extends RatingData {
  /** The club + source this data was fetched for. */
  key: string;
}

interface LoadFailure {
  key: string;
  message: string;
}

const NO_DATA: RatingData = { games: [], tournaments: [] };

function pickTournamentId(
  tournaments: readonly HallTournamentSummary[],
  previous: string | null,
): string | null {
  if (previous !== null && tournaments.some((tournament) => tournament.id === previous)) {
    return previous;
  }
  const importable = tournaments.find(
    (tournament) =>
      tournament.mappedGameCount > tournament.importedGameCount &&
      tournament.unmappedHandles.length === 0,
  );
  return importable?.id ?? null;
}

export interface RatingPanelProps {
  club: Club;
}

export function RatingPanel({ club }: RatingPanelProps) {
  const { source, applyPlayerRatings } = useArbiter();
  const canRate = source === "live" && (club.access === "admin" || club.access === "coach");

  const clubId = club.id;
  const isLive = source === "live";
  const loadKey = `${clubId}:${source}`;

  const [loaded, setLoaded] = useState<RatingLoad | null>(null);
  const [failure, setFailure] = useState<LoadFailure | null>(null);
  const [selectedTournamentId, setSelectedTournamentId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fetchData = useCallback(
    async (): Promise<RatingData> => {
      const [games, tournaments] = await Promise.all([
        fetchRatingGames(clubId),
        fetchHallTournaments(clubId),
      ]);
      return { games, tournaments };
    },
    [clubId],
  );

  useEffect(() => {
    if (!isLive) return;
    let cancelled = false;

    void fetchData().then(
      (data) => {
        if (cancelled) return;
        setLoaded({ key: loadKey, ...data });
        setFailure(null);
        setSelectedTournamentId((previous) => pickTournamentId(data.tournaments, previous));
      },
      (cause: unknown) => {
        if (cancelled) return;
        setFailure({
          key: loadKey,
          message: cause instanceof Error ? cause.message : LOAD_ERROR,
        });
      },
    );

    return () => {
      cancelled = true;
    };
  }, [fetchData, isLive, loadKey]);

  const data = loaded !== null && loaded.key === loadKey ? loaded : NO_DATA;
  const status: LoadStatus = !isLive
    ? "ready"
    : failure !== null && failure.key === loadKey
      ? "error"
      : loaded !== null && loaded.key === loadKey
        ? "ready"
        : "loading";
  const loadMessage = failure?.message ?? LOAD_ERROR;

  const selected =
    data.tournaments.find((tournament) => tournament.id === selectedTournamentId) ?? null;
  const importDisabled =
    !canRate ||
    busy ||
    selected === null ||
    selected.mappedGameCount === 0 ||
    selected.unmappedHandles.length > 0 ||
    selected.importedGameCount >= selected.mappedGameCount;

  async function refreshAfterBatch(rated: readonly RatedPlayer[]) {
    applyPlayerRatings(clubId, rated);
    const refreshed = await fetchData();
    setLoaded({ key: loadKey, ...refreshed });
    setFailure(null);
    setSelectedTournamentId((previous) => pickTournamentId(refreshed.tournaments, previous));
  }

  async function handleImport() {
    if (importDisabled || selected === null) return;
    const tournamentId = selected.id;
    const title = selected.title;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await rateHallTournament(clubId, tournamentId);
      await refreshAfterBatch(result.players);
      const label = result.tournamentTitle ?? title;
      setNotice(`Rated ${result.games.length} game(s) from ${label}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : IMPORT_ERROR);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
      <h2 className="text-sm font-semibold text-slate-900">Ratings &amp; game records</h2>

      {!isLive ? (
        <p className="text-xs text-slate-600">{OFFLINE_NOTICE}</p>
      ) : (
        <>
          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Hall tournaments
            </h3>

            {status === "error" ? (
              <p role="alert" className="text-xs font-medium text-red-700">
                {LOAD_ERROR} {loadMessage}
              </p>
            ) : status === "loading" ? null : data.tournaments.length === 0 ? (
              <p className="text-xs text-slate-500">
                No finished Hall tournaments involve this roster yet.
              </p>
            ) : (
              <div className="space-y-1.5">
                <select
                  aria-label="Finished Hall tournament"
                  value={selected?.id ?? ""}
                  onChange={(event) => setSelectedTournamentId(event.target.value || null)}
                  className="max-w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-slate-500 focus:outline-none"
                >
                  {data.tournaments.map((tournament) => (
                    <option key={tournament.id} value={tournament.id}>
                      {tournament.title}
                    </option>
                  ))}
                </select>

                {selected !== null ? (
                  <div className="space-y-0.5 text-xs text-slate-600">
                    <p>
                      {selected.gameCount} games · {selected.mappedGameCount} of{" "}
                      {selected.ratableGameCount} involve two rostered players ·{" "}
                      {selected.importedGameCount} already rated
                    </p>
                    {selected.unmappedHandles.length > 0 ? (
                      <p>
                        Unmatched players:{" "}
                        {selected.unmappedHandles
                          .map((handle) => `@${handle}`)
                          .join(", ")}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                <button
                  type="button"
                  onClick={() => void handleImport()}
                  disabled={importDisabled}
                  className="rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Import Hall results
                </button>

                {notice !== null ? (
                  <p className="text-xs font-medium text-emerald-700">{notice}</p>
                ) : null}
                {error !== null ? (
                  <p role="alert" className="text-xs font-medium text-red-700">
                    {error}
                  </p>
                ) : null}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Recorded games
            </h3>

            {status === "error" ? (
              <p role="alert" className="text-xs font-medium text-red-700">
                {LOAD_ERROR} {loadMessage}
              </p>
            ) : status === "loading" ? (
              <p className="text-xs text-slate-500">Loading rating records…</p>
            ) : data.games.length === 0 ? (
              <p className="text-xs text-slate-500">No rated games yet.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full min-w-[36rem] border-collapse text-left text-sm">
                  <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <tr>
                      <th scope="col" className="px-3 py-2">
                        Date
                      </th>
                      <th scope="col" className="px-3 py-2">
                        Source
                      </th>
                      <th scope="col" className="px-3 py-2">
                        White
                      </th>
                      <th scope="col" className="px-3 py-2">
                        Black
                      </th>
                      <th scope="col" className="px-3 py-2">
                        Result
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.games.map((game) => (
                      <tr key={game.id} className="border-t border-slate-100 text-slate-900">
                        <td className="px-3 py-2 text-xs text-slate-600">
                          {game.createdAt.slice(0, 10)}
                        </td>
                        <td className="px-3 py-2">{RATING_SOURCE_LABELS[game.source]}</td>
                        <td className="px-3 py-2">
                          {game.whiteName}{" "}
                          <span className="text-xs text-slate-500">
                            {game.whiteRatingBefore} → {game.whiteRatingAfter}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          {game.blackName}{" "}
                          <span className="text-xs text-slate-500">
                            {game.blackRatingBefore} → {game.blackRatingAfter}
                          </span>
                        </td>
                        <td className="px-3 py-2 tabular-nums">{game.result}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      <FreePlayBatchPanel club={club} canRate={canRate} onRated={refreshAfterBatch} />
    </section>
  );
}
