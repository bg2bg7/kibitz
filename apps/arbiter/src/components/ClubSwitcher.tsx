import { useState, type FormEvent } from "react";
import { createClub } from "../domain/club";
import { useArbiter } from "../state/arbiterContext";

export function ClubSwitcher() {
  const { clubs, activeClubId, hydrated, dispatch } = useArbiter();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");

  if (!hydrated) {
    return <span className="text-xs text-slate-500">Loading clubs…</span>;
  }

  const trimmedName = name.trim();

  function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!trimmedName) return;
    const club = createClub(trimmedName);
    dispatch({ type: "addClub", club });
    setName("");
    setCreating(false);
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor="club-switcher" className="text-xs font-medium text-slate-600">
        Club
      </label>
      <select
        id="club-switcher"
        value={activeClubId ?? ""}
        onChange={(event) => dispatch({ type: "selectClub", clubId: event.target.value })}
        className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-slate-500 focus:outline-none"
      >
        {clubs.map((club) => (
          <option key={club.id} value={club.id}>
            {club.name}
          </option>
        ))}
      </select>

      {creating ? (
        <form onSubmit={handleCreate} className="flex flex-wrap items-center gap-1.5">
          <input
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Club name"
            aria-label="New club name"
            className="w-40 rounded-md border border-slate-300 px-2 py-1 text-xs text-slate-900 focus:border-slate-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!trimmedName}
            className="rounded-md bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Create club
          </button>
          <button
            type="button"
            onClick={() => {
              setName("");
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
      )}
    </div>
  );
}
