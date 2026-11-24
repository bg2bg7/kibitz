import { useState, type FormEvent } from "react";
import { useArbiter } from "../state/arbiterContext.js";

export function ClubSwitcher() {
  const { clubs, activeClubId, selectClub, sessionUser, source, status, createClub } = useArbiter();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [coachHandle, setCoachHandle] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (sessionUser?.role === "student") return null;
  if (status === "loading") {
    return <span className="text-xs text-slate-500">Loading clubs…</span>;
  }

  // Signed-out viewers only ever see a cached snapshot; they cannot create anything.
  const signedOutWithCache = sessionUser === null && source === "cache" && clubs.length > 0;
  if (sessionUser === null && !signedOutWithCache) return null;

  const canCreate = sessionUser?.role === "admin" && source === "live";
  const trimmedName = name.trim();
  const trimmedHandle = coachHandle.trim();

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!trimmedName || !trimmedHandle || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await createClub({ name: trimmedName, coachHandle: trimmedHandle });
      setName("");
      setCoachHandle("");
      setCreating(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create this club.");
    } finally {
      setSubmitting(false);
    }
  }

  if (clubs.length === 0 && !canCreate) return null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {clubs.length > 0 ? (
        <>
          <label htmlFor="club-switcher" className="text-xs font-medium text-slate-600">
            Club
          </label>
          <select
            id="club-switcher"
            value={activeClubId ?? ""}
            onChange={(event) => selectClub(event.target.value)}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-slate-500 focus:outline-none"
          >
            {clubs.map((club) => (
              <option key={club.id} value={club.id}>
                {club.name}
              </option>
            ))}
          </select>
        </>
      ) : null}

      {error !== null ? (
        <p role="alert" className="text-xs font-medium text-red-700">
          {error}
        </p>
      ) : null}

      {canCreate ? (
        creating ? (
          <form onSubmit={handleCreate} className="flex flex-wrap items-center gap-1.5">
            <input
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Club name"
              aria-label="Club name"
              className="w-40 rounded-md border border-slate-300 px-2 py-1 text-xs text-slate-900 focus:border-slate-500 focus:outline-none"
            />
            <input
              type="text"
              value={coachHandle}
              onChange={(event) => setCoachHandle(event.target.value)}
              placeholder="Coach handle"
              aria-label="Coach handle"
              className="w-36 rounded-md border border-slate-300 px-2 py-1 text-xs text-slate-900 focus:border-slate-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!trimmedName || !trimmedHandle || submitting}
              className="rounded-md bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Create club
            </button>
            <button
              type="button"
              onClick={() => {
                setName("");
                setCoachHandle("");
                setCreating(false);
              }}
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
          >
            + New club
          </button>
        )
      ) : null}
    </div>
  );
}
