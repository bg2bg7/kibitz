import type { AssignedDrill } from "../api";
import { formatBestScore, formatCompleted, formatConfigSummary } from "../format";

export interface StudentAssignmentsProps {
  items: AssignedDrill[];
  onStart: (item: AssignedDrill) => void;
}

export function StudentAssignments({ items, onStart }: StudentAssignmentsProps) {
  return (
    <section aria-labelledby="assigned-to-you-heading">
      <h2
        id="assigned-to-you-heading"
        className="text-lg font-semibold tracking-tight text-slate-900"
      >
        Assigned to You
      </h2>

      {items.length === 0 ? (
        <p className="mt-2 text-sm text-slate-600">
          No drills assigned yet. Your coach can assign a coordinate drill here.
        </p>
      ) : (
        <ul className="mt-3 grid gap-3 sm:grid-cols-2">
          {items.map((item) => (
            <li
              key={item.id}
              className="rounded-xl border border-stone-200 bg-white p-4 text-sm text-slate-700 shadow-2xs"
            >
              <p className="font-semibold text-slate-900">@{item.coachHandle}</p>
              <p className="mt-1">{formatConfigSummary(item)}</p>
              <p className="mt-1">{formatCompleted(item.completedAt)}</p>
              <p className="mt-1">{formatBestScore(item.bestScore)}</p>
              <button
                type="button"
                onClick={() => onStart(item)}
                className="mt-3 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-slate-700"
              >
                Start drill
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
