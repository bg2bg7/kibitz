import { ClubPanel } from "./ClubPanel.js";
import { useArbiter } from "../state/arbiterContext.js";

export function ArbiterWorkspace() {
  const { status, notice, error, reload, activeClub, sessionUser, source } = useArbiter();

  if (status === "loading") {
    return (
      <div
        role="status"
        className="rounded-xl border border-slate-200 bg-white p-8 text-center shadow-2xs"
      >
        <p className="text-sm text-slate-600">Loading Arbiter…</p>
      </div>
    );
  }

  const showingCache = source === "cache" && activeClub !== null;

  return (
    <div className="space-y-4">
      {notice !== null ? (
        <p
          role="alert"
          className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900"
        >
          {notice}
        </p>
      ) : null}

      {error !== null ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-900"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={reload}
            className="rounded-md border border-rose-300 bg-white px-2.5 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-100"
          >
            Retry
          </button>
        </div>
      ) : null}

      {showingCache ? (
        <ClubPanel key={activeClub.id} club={activeClub} />
      ) : sessionUser === null ? (
        <p className="rounded-xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Sign in with Kibitz ID to manage club rosters.
        </p>
      ) : sessionUser.role === "student" ? (
        <p className="rounded-xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Arbiter is not available to student accounts.
        </p>
      ) : activeClub === null ? (
        <p className="rounded-xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          {sessionUser.role === "admin"
            ? "No clubs yet. Create one from the club switcher."
            : "No club is assigned to you yet. Ask an administrator."}
        </p>
      ) : (
        <ClubPanel key={activeClub.id} club={activeClub} />
      )}
    </div>
  );
}
