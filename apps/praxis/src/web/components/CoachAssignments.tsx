import { useEffect, useState, type FormEvent } from "react";
import { createAssignment, fetchLinkedStudents, type CoachDrill } from "../api";
import {
  DEFAULT_DRILL_CONFIG,
  formatBestScore,
  formatCompleted,
  formatConfigSummary,
  type DrillConfig,
} from "../format";
import { DrillConfigControls } from "./DrillConfigControls";

export interface CoachAssignmentsProps {
  items: CoachDrill[];
  onCreated: () => void;
}

export function CoachAssignments({ items, onCreated }: CoachAssignmentsProps) {
  const [loadedStudents, setLoadedStudents] = useState<{
    key: number;
    items: Array<{ id: string; handle: string }>;
  } | null>(null);
  const [studentsFailure, setStudentsFailure] = useState<{ key: number; message: string } | null>(
    null,
  );
  const [selectedId, setSelectedId] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [config, setConfig] = useState<DrillConfig>(DEFAULT_DRILL_CONFIG);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const students = loadedStudents?.key === reloadKey ? loadedStudents.items : null;
  const studentsError = studentsFailure?.key === reloadKey ? studentsFailure.message : null;
  const loading = students === null && studentsError === null;

  useEffect(() => {
    let mounted = true;
    void fetchLinkedStudents()
      .then((response) => {
        if (!mounted) return;
        setLoadedStudents({ key: reloadKey, items: response.items });
        setStudentsFailure(null);
        setSelectedId(response.items[0]?.id ?? "");
      })
      .catch((cause: unknown) => {
        if (!mounted) return;
        setStudentsFailure({
          key: reloadKey,
          message: cause instanceof Error ? cause.message : "Failed to load linked students.",
        });
      });
    return () => {
      mounted = false;
    };
  }, [reloadKey]);

  const noStudents = students !== null && students.length === 0;
  const formDisabled = loading || studentsError !== null || noStudents || submitting;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!selectedId) {
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    setSuccess(null);
    try {
      await createAssignment({ studentUserId: selectedId, ...config });
      setConfig(DEFAULT_DRILL_CONFIG);
      setSuccess("Drill assigned.");
      onCreated();
    } catch (cause) {
      setSubmitError(cause instanceof Error ? cause.message : "Failed to assign drill.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section aria-labelledby="assign-drill-heading">
      <h2 id="assign-drill-heading" className="text-lg font-semibold tracking-tight text-slate-900">
        Assign a Drill
      </h2>

      {loading ? (
        <p className="mt-2 text-sm text-slate-600" role="status">
          Loading linked students…
        </p>
      ) : null}

      {studentsError ? (
        <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <p role="alert">{studentsError}</p>
          <button
            type="button"
            onClick={() => setReloadKey((key) => key + 1)}
            className="mt-3 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 transition hover:bg-rose-100"
          >
            Retry
          </button>
        </div>
      ) : null}

      {noStudents ? (
        <p className="mt-2 text-sm text-slate-600">
          No linked students yet. Link with a student through Kibitz ID first.
        </p>
      ) : null}

      <form
        onSubmit={handleSubmit}
        className="mt-3 space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-2xs"
      >
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
          Student
          <select
            value={selectedId}
            onChange={(event) => setSelectedId(event.target.value)}
            disabled={formDisabled}
            className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-stone-100 disabled:text-slate-500"
          >
            {students === null ? <option value="">Loading linked students…</option> : null}
            {students?.map((student) => (
              <option key={student.id} value={student.id}>
                @{student.handle}
              </option>
            ))}
          </select>
        </label>

        <DrillConfigControls
          config={config}
          onChange={setConfig}
          disabled={formDisabled}
          idPrefix="coach"
        />

        <button
          type="submit"
          disabled={formDisabled}
          className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-700 disabled:bg-slate-400"
        >
          Assign drill
        </button>

        {success ? (
          <p className="text-sm font-medium text-emerald-700" role="status">
            {success}
          </p>
        ) : null}
        {submitError ? (
          <p className="text-sm font-medium text-rose-700" role="alert">
            {submitError}
          </p>
        ) : null}
      </form>

      <h3 className="mt-6 text-sm font-semibold uppercase tracking-wide text-slate-500">
        Drills You Assigned
      </h3>
      {items.length === 0 ? (
        <p className="mt-2 text-sm text-slate-600">No drills assigned yet.</p>
      ) : (
        <ul className="mt-3 grid gap-3 sm:grid-cols-2">
          {items.map((item) => (
            <li
              key={item.id}
              className="rounded-xl border border-stone-200 bg-white p-4 text-sm text-slate-700 shadow-2xs"
            >
              <p className="font-semibold text-slate-900">@{item.studentHandle}</p>
              <p className="mt-1">{formatConfigSummary(item)}</p>
              <p className="mt-1">{formatCompleted(item.completedAt)}</p>
              <p className="mt-1">{formatBestScore(item.bestScore)}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
