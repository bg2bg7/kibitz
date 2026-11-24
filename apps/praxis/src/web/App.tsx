import { useEffect, useState } from "react";
import {
  AppShell,
  KibitzAuthMenu,
  fetchKibitzSession,
  resolveServiceUrl,
  type KibitzSessionUser,
} from "@suite/ui";
import {
  fetchAssignments,
  fetchAttempts,
  saveAttempt,
  type AssignmentsResponse,
  type AssignedDrill,
  type PraxisAttempt,
} from "./api";
import { AttemptHistory } from "./components/AttemptHistory";
import { CoachAssignments } from "./components/CoachAssignments";
import { CoordinateTrainer, type TrainerResult } from "./components/CoordinateTrainer";
import { StudentAssignments } from "./components/StudentAssignments";

const VITE_ENV = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;

export interface PraxisAppProps {
  /** Optional pre-resolved session for deterministic SSR tests. */
  initialSessionUser?: KibitzSessionUser | null;
  /** Optional pre-resolved assignment payload for deterministic SSR tests. */
  initialAssignments?: AssignmentsResponse;
  /** Optional pre-resolved attempt history for deterministic SSR tests. */
  initialAttempts?: PraxisAttempt[];
}

interface LoadedAssignments {
  sub: string;
  data: AssignmentsResponse;
}

interface LoadedAttempts {
  sub: string;
  items: PraxisAttempt[];
}

interface LoadFailure {
  sub: string;
  message: string;
}

interface SaveNotice {
  tone: "status" | "alert";
  message: string;
}

export function App({ initialSessionUser, initialAssignments, initialAttempts }: PraxisAppProps) {
  const homeUrl = resolveServiceUrl("kibitz", { env: VITE_ENV });
  const idUrl = resolveServiceUrl("id", { env: VITE_ENV });

  const [sessionUser, setSessionUser] = useState<KibitzSessionUser | null>(
    initialSessionUser ?? null,
  );
  const [loadedAssignments, setLoadedAssignments] = useState<LoadedAssignments | null>(
    initialSessionUser && initialAssignments !== undefined
      ? { sub: initialSessionUser.sub, data: initialAssignments }
      : null,
  );
  const [loadedAttempts, setLoadedAttempts] = useState<LoadedAttempts | null>(
    initialSessionUser && initialAttempts !== undefined
      ? { sub: initialSessionUser.sub, items: initialAttempts }
      : null,
  );
  const [assignmentsFailure, setAssignmentsFailure] = useState<LoadFailure | null>(null);
  const [attemptsFailure, setAttemptsFailure] = useState<LoadFailure | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [selected, setSelected] = useState<{ sub: string; item: AssignedDrill } | null>(null);
  const [saveNotice, setSaveNotice] = useState<SaveNotice | null>(null);

  const sessionSub = sessionUser?.sub ?? null;
  const selectedAssignment =
    selected !== null && sessionSub !== null && selected.sub === sessionSub
      ? selected.item
      : null;

  const assignments =
    loadedAssignments !== null && sessionSub !== null && loadedAssignments.sub === sessionSub
      ? loadedAssignments.data
      : null;
  const attempts =
    loadedAttempts !== null && sessionSub !== null && loadedAttempts.sub === sessionSub
      ? loadedAttempts.items
      : null;
  const assignmentsError =
    assignmentsFailure !== null && sessionSub !== null && assignmentsFailure.sub === sessionSub
      ? assignmentsFailure.message
      : null;
  const attemptsError =
    attemptsFailure !== null && sessionSub !== null && attemptsFailure.sub === sessionSub
      ? attemptsFailure.message
      : null;

  useEffect(() => {
    if (initialSessionUser !== undefined) return;
    let mounted = true;
    void fetchKibitzSession({ env: VITE_ENV }).then((session) => {
      if (mounted) {
        setSessionUser(session.authenticated ? session.user : null);
      }
    });
    return () => {
      mounted = false;
    };
  }, [initialSessionUser]);

  useEffect(() => {
    if (initialAssignments !== undefined || sessionSub === null) return;
    let mounted = true;
    void fetchAssignments()
      .then((data) => {
        if (!mounted) return;
        setLoadedAssignments({ sub: sessionSub, data });
        setAssignmentsFailure(null);
      })
      .catch((cause: unknown) => {
        if (!mounted) return;
        setAssignmentsFailure({
          sub: sessionSub,
          message: cause instanceof Error ? cause.message : "Failed to load assigned drills.",
        });
      });
    return () => {
      mounted = false;
    };
  }, [initialAssignments, sessionSub, reloadKey]);

  useEffect(() => {
    if (initialAttempts !== undefined || sessionSub === null) return;
    let mounted = true;
    void fetchAttempts()
      .then((response) => {
        if (!mounted) return;
        setLoadedAttempts({ sub: sessionSub, items: response.items });
        setAttemptsFailure(null);
      })
      .catch((cause: unknown) => {
        if (!mounted) return;
        setAttemptsFailure({
          sub: sessionSub,
          message: cause instanceof Error ? cause.message : "Failed to load scores.",
        });
      });
    return () => {
      mounted = false;
    };
  }, [initialAttempts, sessionSub, reloadKey]);

  async function handleComplete(result: TrainerResult) {
    if (!sessionUser) {
      setSaveNotice({ tone: "alert", message: "Sign in to save this score." });
      return;
    }
    setSaveNotice({ tone: "status", message: "Saving score…" });
    try {
      await saveAttempt({
        assignmentId: result.assignmentId,
        score: result.score,
        mistakes: result.mistakes,
        ...result.config,
      });
      setSaveNotice({ tone: "status", message: "Score saved." });
      setReloadKey((key) => key + 1);
    } catch (cause) {
      setSaveNotice({
        tone: "alert",
        message: cause instanceof Error ? cause.message : "Failed to save score.",
      });
    }
  }

  function retryAssignments() {
    setAssignmentsFailure(null);
    setReloadKey((key) => key + 1);
  }

  function retryAttempts() {
    setAttemptsFailure(null);
    setReloadKey((key) => key + 1);
  }

  return (
    <AppShell
      appName="Praxis"
      subdomain="praxis.kibitz.local"
      badge="Coordinate Trainer"
      homeHref={homeUrl}
      headerRight={
        <KibitzAuthMenu
          env={VITE_ENV}
          user={sessionUser}
          onSessionChange={setSessionUser}
          accountHref={idUrl}
          compact
        />
      }
    >
      <div className="space-y-8">
        <CoordinateTrainer
          key={selectedAssignment?.id ?? "practice"}
          sessionUser={sessionUser}
          assignment={selectedAssignment}
          onComplete={handleComplete}
          onExitAssignment={() => setSelected(null)}
        />

        {saveNotice ? (
          <p
            role={saveNotice.tone}
            className={`text-sm font-medium ${
              saveNotice.tone === "alert" ? "text-rose-700" : "text-slate-700"
            }`}
          >
            {saveNotice.message}
          </p>
        ) : null}

        {sessionUser ? (
          <>
            {assignmentsError ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
                <p role="alert">{assignmentsError}</p>
                <button
                  type="button"
                  onClick={retryAssignments}
                  className="mt-3 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 transition hover:bg-rose-100"
                >
                  Retry
                </button>
              </div>
            ) : assignments === null ? (
              <p className="text-sm text-slate-600" role="status">
                {sessionUser.role === "student"
                  ? "Loading assigned drills…"
                  : "Loading your drills…"}
              </p>
            ) : sessionUser.role === "student" ? (
              <StudentAssignments
                items={assignments.assignedToMe}
                onStart={(item) => {
                  if (sessionSub !== null) {
                    setSelected({ sub: sessionSub, item });
                  }
                }}
              />
            ) : (
              <CoachAssignments
                items={assignments.assignedByMe}
                onCreated={() => setReloadKey((key) => key + 1)}
              />
            )}

            {attemptsError ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
                <p role="alert">{attemptsError}</p>
                <button
                  type="button"
                  onClick={retryAttempts}
                  className="mt-3 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 transition hover:bg-rose-100"
                >
                  Retry
                </button>
              </div>
            ) : attempts === null ? (
              <p className="text-sm text-slate-600" role="status">
                Loading scores…
              </p>
            ) : (
              <AttemptHistory items={attempts} />
            )}
          </>
        ) : null}
      </div>
    </AppShell>
  );
}
