import { useState, type FormEvent } from "react";
import type { Club, ClubAccess, Player, PlayerDraft } from "../../shared/arbiter.js";
import { useArbiter } from "../state/arbiterContext.js";
import { PlayerForm } from "./PlayerForm.js";
import { RatingPanel } from "./RatingPanel.js";
import { RosterView } from "./RosterView.js";

const ACCESS_BADGES: Record<ClubAccess, string> = {
  admin: "Admin",
  coach: "Head coach",
  assistant: "Assistant · read-only",
};

type EditorState = { mode: "new" } | { mode: "edit"; player: Player } | null;

export interface ClubPanelProps {
  club: Club;
}

export function ClubPanel({ club }: ClubPanelProps) {
  const {
    source,
    updateClub,
    deleteClub,
    addAssistant,
    removeAssistant,
    createPlayer,
    updatePlayer,
    deletePlayer,
  } = useArbiter();

  const [editor, setEditor] = useState<EditorState>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [coachValue, setCoachValue] = useState("");
  const [assistantValue, setAssistantValue] = useState("");

  const isLive = source === "live";
  const canEditRoster = isLive && (club.access === "admin" || club.access === "coach");
  const canManageStaff = isLive && club.access === "admin";
  const playerCount = club.players.length;

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That change could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  function handleRename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = renameValue.trim();
    if (!name) return;
    void run(async () => {
      await updateClub(club.id, { name });
      setRenameValue("");
    });
  }

  function handleReassignCoach(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const coachHandle = coachValue.trim();
    if (!coachHandle) return;
    void run(async () => {
      await updateClub(club.id, { coachHandle });
      setCoachValue("");
    });
  }

  function handleAddAssistant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const handle = assistantValue.trim();
    if (!handle) return;
    void run(async () => {
      await addAssistant(club.id, handle);
      setAssistantValue("");
    });
  }

  function handleDeleteClub() {
    const confirmed = window.confirm(
      `Delete club "${club.name}" and all its players? This cannot be undone.`,
    );
    if (!confirmed) return;
    void run(() => deleteClub(club.id));
  }

  async function submitPlayer(draft: PlayerDraft) {
    if (editor === null) return;
    if (editor.mode === "new") {
      await createPlayer(club.id, draft);
    } else {
      await updatePlayer(club.id, editor.player.id, draft);
    }
    setEditor(null);
  }

  function handleDeletePlayer(player: Player) {
    const confirmed = window.confirm(`Delete "${player.fullName}" from this club?`);
    if (!confirmed) return;
    void run(() => deletePlayer(club.id, player.id));
  }

  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">{club.name}</h1>
            <p className="mt-1 text-xs text-slate-500">Head coach: @{club.coachHandle}</p>
            <p className="mt-0.5 text-xs text-slate-500">
              {playerCount} player{playerCount === 1 ? "" : "s"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700">
              {ACCESS_BADGES[club.access]}
            </span>
            {canEditRoster ? (
              <button
                type="button"
                onClick={() => setEditor({ mode: "new" })}
                className="rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Add player
              </button>
            ) : null}
          </div>
        </div>

        {error !== null ? (
          <p role="alert" className="mt-3 text-xs font-medium text-red-700">
            {error}
          </p>
        ) : null}
      </div>

      {canManageStaff ? (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
          <h2 className="text-sm font-semibold text-slate-900">Club settings</h2>

          <form onSubmit={handleRename} className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={renameValue}
              onChange={(event) => setRenameValue(event.target.value)}
              placeholder={club.name}
              aria-label="Club name"
              className="w-56 rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-slate-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy || !renameValue.trim()}
              className="rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Rename club
            </button>
          </form>

          <form onSubmit={handleReassignCoach} className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={coachValue}
              onChange={(event) => setCoachValue(event.target.value)}
              placeholder="New coach handle"
              aria-label="Coach handle"
              className="w-56 rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-slate-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy || !coachValue.trim()}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Reassign coach
            </button>
          </form>

          <form onSubmit={handleAddAssistant} className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={assistantValue}
              onChange={(event) => setAssistantValue(event.target.value)}
              placeholder="Assistant handle"
              aria-label="Assistant handle"
              className="w-56 rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-slate-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy || !assistantValue.trim()}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Add assistant
            </button>
          </form>

          {club.assistants.length > 0 ? (
            <ul className="space-y-1.5">
              {club.assistants.map((assistant) => (
                <li
                  key={assistant.userId}
                  className="flex items-center justify-between gap-2 rounded-md border border-slate-100 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
                >
                  <span>@{assistant.handle}</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void run(() => removeAssistant(club.id, assistant.userId))}
                    className="rounded px-2 py-1 font-medium text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-slate-500">No assistants yet.</p>
          )}

          <button
            type="button"
            onClick={handleDeleteClub}
            disabled={busy}
            className="rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Delete club
          </button>
        </div>
      ) : null}

      {editor !== null ? (
        <PlayerForm
          key={editor.mode === "new" ? "new" : editor.player.id}
          initialPlayer={editor.mode === "edit" ? editor.player : undefined}
          onSubmit={submitPlayer}
          onCancel={() => setEditor(null)}
        />
      ) : null}

      <RosterView
        players={club.players}
        onEdit={canEditRoster ? (player) => setEditor({ mode: "edit", player }) : undefined}
        onDelete={canEditRoster ? handleDeletePlayer : undefined}
      />

      <RatingPanel club={club} />
    </section>
  );
}
