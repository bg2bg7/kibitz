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
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {workbooks.map((workbook) => {
        const emoji = workbook.studentEmoji
          ? CURATED_STUDENT_EMOJIS.find((item) => item.id === workbook.studentEmoji)
          : undefined;
        const status = workbook.completedAt
          ? `Completed ${formatShortDate(workbook.completedAt)}`
          : workbook.dueAt
            ? `Due ${formatShortDate(workbook.dueAt)}`
            : "No due date";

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
              {workbook.description ? (
                <p className="mt-1.5 text-sm text-slate-600">{workbook.description}</p>
              ) : null}
              <p className="mt-2 text-xs font-medium text-slate-500">@{workbook.coachHandle}</p>
              <p className="mt-1 text-xs text-slate-500">{status}</p>
            </div>
            <div className="mt-4">
              <a
                href={`${lectureBaseUrl}/studies/${encodeURIComponent(workbook.studyId)}`}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
              >
                Open workbook
              </a>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
