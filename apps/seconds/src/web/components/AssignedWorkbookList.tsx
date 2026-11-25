import { useState } from "react";
import { CURATED_STUDENT_EMOJIS } from "@suite/ui";
import type { AssignedWorkbook } from "../api";

export interface AssignedWorkbookListProps {
  workbooks: AssignedWorkbook[];
  lectureBaseUrl: string;
}

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/**
 * Coach-assigned PGNA workbooks with due/completed state and the student's curated emoji reaction.
 */
export function AssignedWorkbookList({ workbooks, lectureBaseUrl }: AssignedWorkbookListProps) {
  const [hideFormerCoaches, setHideFormerCoaches] = useState(false);
  const hasFormerCoachWorkbooks = workbooks.some((workbook) => workbook.coachActive === false);
  const visibleWorkbooks = hideFormerCoaches
    ? workbooks.filter((workbook) => workbook.coachActive !== false)
    : workbooks;

  return (
    <div>
      {hasFormerCoachWorkbooks ? (
        <div className="mb-3 flex items-center justify-end">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-600">
            <input
              type="checkbox"
              checked={hideFormerCoaches}
              onChange={(event) => setHideFormerCoaches(event.target.checked)}
              className="h-4 w-4 rounded border-stone-300 text-slate-900 focus:ring-slate-500"
            />
            Hide from former coaches
          </label>
        </div>
      ) : null}

      {visibleWorkbooks.length === 0 ? (
        <p className="text-sm text-slate-600">No workbooks from current coaches.</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {visibleWorkbooks.map((workbook) => {
            const emoji = workbook.studentEmoji
              ? CURATED_STUDENT_EMOJIS.find((item) => item.id === workbook.studentEmoji)
              : undefined;
            const status = workbook.completedAt
              ? `Completed ${formatShortDate(workbook.completedAt)}`
              : workbook.dueAt
                ? `Due ${formatShortDate(workbook.dueAt)}`
                : "No due date";
            const coachActive = workbook.coachActive !== false;
            const materialAccessible = workbook.materialAccessible !== false;

            return (
              <li
                key={workbook.assignmentId}
                className="flex flex-col justify-between rounded-2xl border border-stone-200/90 bg-white p-5 shadow-2xs"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-base font-semibold tracking-tight text-slate-900">
                      {workbook.title}
                    </h3>
                    {emoji ? (
                      <span aria-label={emoji.label} title={emoji.label} className="text-lg">
                        {emoji.glyph}
                      </span>
                    ) : null}
                  </div>
                  {materialAccessible && workbook.description ? (
                    <p className="mt-1.5 text-sm text-slate-600">{workbook.description}</p>
                  ) : null}
                  <p className="mt-2 flex items-center gap-2 text-xs font-medium text-slate-500">
                    <span>@{workbook.coachHandle}</span>
                    {!coachActive ? (
                      <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                        Former coach
                      </span>
                    ) : null}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">{status}</p>
                </div>
                <div className="mt-4">
                  {materialAccessible ? (
                    <a
                      href={`${lectureBaseUrl}/studies/${encodeURIComponent(workbook.studyId)}`}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
                    >
                      Open workbook
                    </a>
                  ) : (
                    <span className="inline-flex items-center rounded-lg border border-stone-200 bg-stone-50 px-3 py-1.5 text-xs font-medium text-slate-500">
                      Private material unavailable
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
