import type { PraxisAttempt } from "../api";
import { accuracyPercent, formatConfigSummary } from "../format";

export interface AttemptHistoryProps {
  items: PraxisAttempt[];
}

export function AttemptHistory({ items }: AttemptHistoryProps) {
  return (
    <section aria-labelledby="recent-scores-heading">
      <h2
        id="recent-scores-heading"
        className="text-lg font-semibold tracking-tight text-slate-900"
      >
        Your Recent Scores
      </h2>

      {items.length === 0 ? (
        <p className="mt-2 text-sm text-slate-600">No scores yet. Finish a drill to record one.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm text-slate-700 shadow-2xs"
            >
              <div>
                <p className="font-medium text-slate-900">
                  {new Date(item.createdAt).toLocaleString()}
                </p>
                <p className="mt-0.5 text-xs text-slate-600">{formatConfigSummary(item)}</p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-semibold text-emerald-800">Score {item.score}</span>
                <span className="text-rose-800">M {item.mistakes}</span>
                <span>{accuracyPercent(item.score, item.mistakes)} accuracy</span>
                {item.assignmentId ? (
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                    Assigned
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
