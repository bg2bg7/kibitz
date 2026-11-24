import { useState, type FormEvent } from "react";
import {
  DEFAULT_PLAYER_GROUP,
  PLAYER_GROUP_LABELS,
  PLAYER_GROUPS,
  isPlayerGroup,
  parseRatingInput,
  playerDraftFromPlayer,
  type Player,
  type PlayerDraft,
} from "../../shared/arbiter.js";

export interface PlayerFormProps {
  initialPlayer?: Player;
  onSubmit: (draft: PlayerDraft) => Promise<void>;
  onCancel: () => void;
}

export function PlayerForm({ initialPlayer, onSubmit, onCancel }: PlayerFormProps) {
  const initial = initialPlayer ? playerDraftFromPlayer(initialPlayer) : null;
  const [fullName, setFullName] = useState(initial?.fullName ?? "");
  const [kibitzId, setKibitzId] = useState(initial?.kibitzId ?? "");
  const [group, setGroup] = useState(initial?.group ?? DEFAULT_PLAYER_GROUP);
  const [rating, setRating] = useState(
    initial?.rating === null || initial?.rating === undefined ? "" : String(initial.rating),
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmedName = fullName.trim();

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!trimmedName || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit({
        fullName: trimmedName,
        kibitzId: kibitzId.trim(),
        group,
        rating: parseRatingInput(rating),
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this player.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
          Full name
          <input
            type="text"
            required
            value={fullName}
            onChange={(event) => setFullName(event.target.value)}
            className="rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-slate-500 focus:outline-none"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
          KibitzID
          <input
            type="text"
            value={kibitzId}
            onChange={(event) => setKibitzId(event.target.value)}
            className="rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-slate-500 focus:outline-none"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
          Group
          <select
            value={group}
            onChange={(event) => {
              const next = event.target.value;
              if (isPlayerGroup(next)) setGroup(next);
            }}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-slate-500 focus:outline-none"
          >
            {PLAYER_GROUPS.map((key) => (
              <option key={key} value={key}>
                {PLAYER_GROUP_LABELS[key]}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
          Rating
          <input
            type="number"
            placeholder="Unrated"
            value={rating}
            onChange={(event) => setRating(event.target.value)}
            className="rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-slate-500 focus:outline-none"
          />
        </label>
      </div>

      {error !== null ? (
        <p role="alert" className="mt-3 text-xs font-medium text-red-700">
          {error}
        </p>
      ) : null}

      <div className="mt-3 flex items-center gap-2">
        <button
          type="submit"
          disabled={!trimmedName || submitting}
          className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {initialPlayer ? "Save changes" : "Save player"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
