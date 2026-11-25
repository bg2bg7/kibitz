import { useState } from "react";
import type { AssignedDrill } from "../api";
import { formatBestScore, formatCompleted, formatConfigSummary } from "../format";

export interface StudentAssignmentsProps {
  items: AssignedDrill[];
  onStart: (item: AssignedDrill) => void;
}

export function StudentAssignments({ items, onStart }: StudentAssignmentsProps) {
  const [hideFormerCoaches, setHideFormerCoaches] = useState(false);
  const hasFormerCoachDrills = items.some((item) => item.coachActive === false);
  const visibleItems = hideFormerCoaches
    ? items.filter((item) => item.coachActive !== false)
    : items;

  return (
    <section aria-labelledby="assigned-to-you-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="assigned-to-you-heading"
          className="text-lg font-semibold tracking-tight text-slate-900"
        >
          Assigned to You
        </h2>
        {hasFormerCoachDrills ? (
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-600">
            <input
              type="checkbox"
              checked={hideFormerCoaches}
              onChange={(event) => setHideFormerCoaches(event.target.checked)}
              className="h-4 w-4 rounded border-stone-300 text-slate-900 focus:ring-slate-500"
            />
            Hide from former coaches
          </label>
        ) : null}
      </div>

      {items.length === 0 ? (
        <p className="mt-2 text-sm text-slate-600">
          No drills assigned yet. Your coach can assign a coordinate drill here.
        </p>
      ) : visibleItems.length === 0 ? (
        <p className="mt-2 text-sm text-slate-600">No drills from current coaches.</p>
      ) : (
        <ul className="mt-3 grid gap-3 sm:grid-cols-2">
          {visibleItems.map((item) => (
            <li
              key={item.id}
              className="rounded-xl border border-stone-200 bg-white p-4 text-sm text-slate-700 shadow-2xs"
            >
              <p className="flex items-center gap-2 font-semibold text-slate-900">
                <span>@{item.coachHandle}</span>
                {item.coachActive === false ? (
                  <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                    Former coach
                  </span>
                ) : null}
              </p>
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
