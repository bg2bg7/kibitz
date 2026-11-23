import { useState, type FormEvent } from "react";
import { createPlayer, type Club, type Player, type PlayerDraft } from "../domain/club";
import { useArbiter } from "../state/arbiterContext";
import { PlayerForm } from "./PlayerForm";
import { RosterView } from "./RosterView";

type EditorState = { mode: "new" } | { mode: "edit"; player: Player } | null;

interface ClubPanelProps {
  club: Club;
  clubCount: number;
}

function ClubPanel({ club, clubCount }: ClubPanelProps) {
  const { dispatch } = useArbiter();
  const [editor, setEditor] = useState<EditorState>(null);
  const [renameValue, setRenameValue] = useState<string | null>(null);

  const playerCount = club.players.length;

  function handleRename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (renameValue === null || !renameValue.trim()) return;
    dispatch({ type: "renameClub", clubId: club.id, name: renameValue });
    setRenameValue(null);
  }

  function handleDeleteClub() {
    const confirmed = window.confirm(
      `Delete club "${club.name}" and all its players? This cannot be undone.`,
    );
    if (!confirmed) return;
    dispatch({ type: "deleteClub", clubId: club.id });
  }

  function handleSubmit(draft: PlayerDraft) {
    if (editor === null) return;
    if (editor.mode === "new") {
      dispatch({ type: "addPlayer", clubId: club.id, player: createPlayer(draft) });
    } else {
      dispatch({
        type: "updatePlayer",
        clubId: club.id,
        playerId: editor.player.id,
        draft,
      });
    }
    setEditor(null);
  }

  function handleDeletePlayer(player: Player) {
    const confirmed = window.confirm(`Delete "${player.fullName}" from this club?`);
    if (!confirmed) return;
    dispatch({ type: "deletePlayer", clubId: club.id, playerId: player.id });
  }

  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">{club.name}</h1>
            <p className="mt-1 text-xs text-slate-500">
              {playerCount} player{playerCount === 1 ? "" : "s"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setRenameValue(club.name)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
            >
              Rename club
            </button>
            <button
              type="button"
              onClick={handleDeleteClub}
              disabled={clubCount === 1}
              title={clubCount === 1 ? "At least one club must remain." : undefined}
              className="rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Delete club
            </button>
            <button
              type="button"
              onClick={() => setEditor({ mode: "new" })}
              className="rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Add player
            </button>
          </div>
        </div>

        {renameValue !== null ? (
          <form onSubmit={handleRename} className="mt-3 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={renameValue}
              onChange={(event) => setRenameValue(event.target.value)}
              aria-label="Club name"
              className="w-56 rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-slate-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!renameValue.trim()}
              className="rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Save name
            </button>
            <button
              type="button"
              onClick={() => setRenameValue(null)}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
          </form>
        ) : null}
      </div>

      {editor !== null ? (
        <PlayerForm
          key={editor.mode === "new" ? "new" : editor.player.id}
          initialPlayer={editor.mode === "edit" ? editor.player : undefined}
          onSubmit={handleSubmit}
          onCancel={() => setEditor(null)}
        />
      ) : null}

      <RosterView
        players={club.players}
        onEdit={(player) => setEditor({ mode: "edit", player })}
        onDelete={handleDeletePlayer}
      />
    </section>
  );
}

export function ArbiterWorkspace() {
  const { clubs, activeClub, hydrated, storageError } = useArbiter();

  return (
    <div className="space-y-4">
      {storageError ? (
        <p
          role="alert"
          className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900"
        >
          {storageError}
        </p>
      ) : null}

      {!hydrated ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center shadow-2xs">
          <p className="text-sm text-slate-600">Loading local club data…</p>
        </div>
      ) : activeClub === null ? (
        <p className="rounded-xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          No clubs yet. Use “New club” to create one.
        </p>
      ) : (
        <ClubPanel key={activeClub.id} club={activeClub} clubCount={clubs.length} />
      )}
    </div>
  );
}
