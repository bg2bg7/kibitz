import { useId, useMemo, useState, type KeyboardEvent } from "react";
import type { Club, Player } from "../../shared/arbiter.js";
import {
  computeRatingBatch,
  isRatingGameResult,
  normalizeKibitzId,
  type RatedPlayer,
  type RatingGameInput,
  type RatingGameResult,
} from "../../shared/ratings.js";
import { rateFreePlayBatch } from "../api.js";

const MAX_SUGGESTIONS = 6;
const RESULT_ERROR = "Use a result token: 1, 0, or = (1-0, 0-1, 1/2-1/2).";
const SAME_PLAYER_ERROR = "White and black are the same player.";
const REFRESH_ERROR = "Rated the batch, but could not refresh the record list.";
const SUBMIT_ERROR = "Could not rate this batch.";
const KEYBOARD_HINT =
  "Type a name or KibitzID · Enter accept · ↑↓ choose · Esc clears · Backspace on empty undoes · Ctrl+Enter rates";

/** Client-side aliases for the canonical result tokens; the API still validates tokens. */
function parseResultToken(raw: string): RatingGameResult | null {
  const token = raw.trim().toLowerCase();
  switch (token) {
    case "":
      return null;
    case "1":
      return "1-0";
    case "0":
      return "0-1";
    case "=":
    case "d":
      return "1/2-1/2";
    default:
      return isRatingGameResult(token) ? token : null;
  }
}

function matchingPlayers(
  players: readonly Player[],
  rawQuery: string,
  excludeId: string | null,
): Player[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return [];
  return players.filter(
    (player) =>
      player.id !== excludeId &&
      (player.fullName.toLowerCase().includes(query) ||
        normalizeKibitzId(player.kibitzId).includes(query)),
  );
}

function optionLabel(player: Player): string {
  return player.kibitzId.trim() ? `${player.fullName} (@${player.kibitzId})` : player.fullName;
}

export interface FreePlayBatchPanelProps {
  club: Club;
  canRate: boolean;
  /** Persists ratings to the roster and refreshes the recorded-games table. */
  onRated: (players: readonly RatedPlayer[]) => Promise<void>;
}

/** Keyboard-only entry of in-person club games, rated in one batch on submit. */
export function FreePlayBatchPanel({ club, canRate, onRated }: FreePlayBatchPanelProps) {
  const [whiteId, setWhiteId] = useState<string | null>(null);
  const [blackId, setBlackId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  const [staged, setStaged] = useState<RatingGameInput[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const listId = useId();

  const phase: "white" | "black" | "result" =
    whiteId === null ? "white" : blackId === null ? "black" : "result";

  const suggestions = useMemo(() => {
    if (phase === "result") return [];
    const excludeId = phase === "black" ? whiteId : null;
    return matchingPlayers(club.players, input, excludeId).slice(0, MAX_SUGGESTIONS);
  }, [club.players, input, phase, whiteId]);

  const computation = useMemo(() => computeRatingBatch(club.players, staged), [club.players, staged]);

  const white = whiteId === null ? null : searchName(club.players, whiteId);
  const black = blackId === null ? null : searchName(club.players, blackId);

  function resetSelection() {
    setWhiteId(null);
    setBlackId(null);
    setInput("");
    setActiveSuggestion(-1);
    setError(null);
  }

  function acceptPlayer(player: Player) {
    if (phase === "white") {
      setWhiteId(player.id);
      setInput("");
      setActiveSuggestion(-1);
      setError(null);
      return;
    }
    if (phase !== "black") return;
    if (player.id === whiteId) {
      setError(SAME_PLAYER_ERROR);
      return;
    }
    setBlackId(player.id);
    setInput("");
    setActiveSuggestion(-1);
    setError(null);
  }

  function stageResult(raw: string) {
    const result = parseResultToken(raw);
    if (result === null) {
      setError(RESULT_ERROR);
      return;
    }
    if (whiteId === null || blackId === null) return;
    setStaged((previous) => [...previous, { whitePlayerId: whiteId, blackPlayerId: blackId, result }]);
    resetSelection();
  }

  function resolveTypedQuery() {
    const query = input.trim();
    if (!query) return;
    const matches = matchingPlayers(club.players, query, null);
    const only = matches.length === 1 ? matches[0] : undefined;
    if (only !== undefined) {
      acceptPlayer(only);
      return;
    }
    setError(
      matches.length === 0
        ? `No roster player matches "${query}".`
        : `Several players match "${query}"; choose from the list.`,
    );
  }

  async function submit() {
    if (busy || staged.length === 0) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await rateFreePlayBatch(
        club.id,
        staged.map((game) => ({
          whitePlayerId: game.whitePlayerId,
          blackPlayerId: game.blackPlayerId,
          result: game.result,
        })),
      );
      setStaged([]);
      resetSelection();
      setNotice(`Rated ${result.games.length} game(s) from free play.`);
      try {
        await onRated(result.players);
      } catch {
        setError(REFRESH_ERROR);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : SUBMIT_ERROR);
    } finally {
      setBusy(false);
    }
  }

  function handleChange(value: string) {
    setInput(value);
    setError(null);
    const excludeId = phase === "black" ? whiteId : null;
    const next = phase === "result" ? [] : matchingPlayers(club.players, value, excludeId);
    setActiveSuggestion(next.length > 0 ? 0 : -1);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void submit();
      return;
    }

    if (
      (event.key === "ArrowDown" || event.key === "ArrowUp") &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey
    ) {
      if (suggestions.length === 0) return;
      event.preventDefault();
      setActiveSuggestion((previous) => {
        const next = event.key === "ArrowDown" ? previous + 1 : previous - 1;
        return Math.min(Math.max(next, 0), suggestions.length - 1);
      });
      return;
    }

    if (event.key === "Tab") {
      if (suggestions.length === 0 || activeSuggestion < 0) return;
      const chosen = suggestions[activeSuggestion];
      if (chosen === undefined) return;
      event.preventDefault();
      acceptPlayer(chosen);
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      if (phase === "result") {
        stageResult(input);
        return;
      }
      const chosen = activeSuggestion >= 0 ? suggestions[activeSuggestion] : undefined;
      if (chosen !== undefined) {
        acceptPlayer(chosen);
        return;
      }
      resolveTypedQuery();
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      setInput("");
      setActiveSuggestion(-1);
      setError(null);
      return;
    }

    if (event.key === "Backspace" && input === "") {
      event.preventDefault();
      if (phase === "white") {
        if (staged.length > 0) setStaged((previous) => previous.slice(0, -1));
        return;
      }
      if (phase === "black") {
        setWhiteId(null);
        return;
      }
      setBlackId(null);
    }
  }

  const placeholder =
    phase === "white"
      ? "White · name or KibitzID"
      : phase === "black"
        ? "Black · name or KibitzID"
        : "Result · 1, 0, or =";

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
      <h3 className="text-sm font-semibold text-slate-900">Free-play batch entry</h3>
      {canRate ? (
        <div className="space-y-3">
          <form
            className="space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={input}
                disabled={busy}
                role="combobox"
                aria-label="Free-play game entry"
                aria-expanded={suggestions.length > 0}
                aria-controls={listId}
                aria-activedescendant={
                  activeSuggestion >= 0 ? `${listId}-opt-${activeSuggestion}` : undefined
                }
                aria-autocomplete="list"
                placeholder={placeholder}
                autoComplete="off"
                onChange={(event) => handleChange(event.target.value)}
                onKeyDown={handleKeyDown}
                className="min-w-[16rem] flex-1 rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-slate-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
              />
              {white !== null ? (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                  White: {white}
                </span>
              ) : null}
              {black !== null ? (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                  Black: {black}
                </span>
              ) : null}
              <button
                type="submit"
                disabled={staged.length === 0 || busy}
                className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Rate {staged.length} game(s)
              </button>
            </div>

            {suggestions.length > 0 ? (
              <ul
                id={listId}
                role="listbox"
                aria-label="Roster players"
                className="max-w-md overflow-hidden rounded-md border border-slate-200 bg-white text-sm text-slate-900 shadow-2xs"
              >
                {suggestions.map((player, index) => (
                  <li
                    key={player.id}
                    id={`${listId}-opt-${index}`}
                    role="option"
                    aria-selected={index === activeSuggestion}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => acceptPlayer(player)}
                    className={
                      index === activeSuggestion
                        ? "cursor-pointer bg-slate-100 px-3 py-1.5"
                        : "cursor-pointer px-3 py-1.5"
                    }
                  >
                    {optionLabel(player)}
                  </li>
                ))}
              </ul>
            ) : null}
          </form>

          <p className="text-xs text-slate-500">{KEYBOARD_HINT}</p>

          {error !== null ? (
            <p role="alert" className="text-xs font-medium text-red-700">
              {error}
            </p>
          ) : null}
          {notice !== null ? (
            <p className="text-xs font-medium text-emerald-700">{notice}</p>
          ) : null}

          {staged.length > 0 ? (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-slate-600">
                {staged.length} game(s) staged
              </p>
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full min-w-[32rem] border-collapse text-left text-sm">
                  <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <tr>
                      <th scope="col" className="px-3 py-2">
                        #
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
                      <th scope="col" className="px-3 py-2">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {computation.games.map((game) => (
                      <tr key={game.sequence} className="border-t border-slate-100 text-slate-900">
                        <td className="px-3 py-2 text-xs tabular-nums text-slate-600">
                          {game.sequence}
                        </td>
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
                        <td className="px-3 py-2">
                          <button
                            type="button"
                            disabled={busy}
                            aria-label={`Remove game ${game.sequence}`}
                            onClick={() =>
                              setStaged((previous) =>
                                previous.filter((_game, index) => index !== game.sequence - 1),
                              )
                            }
                            className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <p className="text-xs font-medium text-slate-500">
          Only the head coach or an admin can rate games.
        </p>
      )}
    </div>
  );
}

function searchName(players: readonly Player[], playerId: string): string | null {
  return players.find((player) => player.id === playerId)?.fullName ?? null;
}
