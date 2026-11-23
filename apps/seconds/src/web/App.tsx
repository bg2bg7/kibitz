import { useEffect, useState } from "react";
import {
  AppShell,
  KibitzAuthMenu,
  fetchKibitzSession,
  resolveServiceUrl,
  type KibitzSessionUser,
} from "@suite/ui";
import { buildScoresheetsPdfUrl, fetchAssignedWorkbooks, type AssignedWorkbook } from "./api";
import { AssignedWorkbookList } from "./components/AssignedWorkbookList";

const VITE_ENV = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;

export interface SecondsAppProps {
  /** Optional pre-resolved session for deterministic SSR tests. */
  initialSessionUser?: KibitzSessionUser | null;
  /** Optional pre-resolved workbook list for deterministic SSR tests. */
  initialWorkbooks?: AssignedWorkbook[];
}

interface LoadedWorkbooks {
  sub: string;
  items: AssignedWorkbook[];
}

interface WorkbookLoadError {
  sub: string;
  message: string;
}

export function App({ initialSessionUser, initialWorkbooks }: SecondsAppProps) {
  const homeUrl = resolveServiceUrl("kibitz", { env: VITE_ENV });
  const lectureBaseUrl = resolveServiceUrl("lecture", { env: VITE_ENV });
  const idUrl = resolveServiceUrl("id", { env: VITE_ENV });
  const scoresheetsUrl = buildScoresheetsPdfUrl();

  const [sessionUser, setSessionUser] = useState<KibitzSessionUser | null>(
    initialSessionUser ?? null,
  );
  const [loaded, setLoaded] = useState<LoadedWorkbooks | null>(
    initialSessionUser && initialWorkbooks !== undefined
      ? { sub: initialSessionUser.sub, items: initialWorkbooks }
      : null,
  );
  const [failed, setFailed] = useState<WorkbookLoadError | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const sessionSub = sessionUser?.sub ?? null;
  // Cache entries are keyed by viewer so a session change never shows another student's workbooks.
  const workbooks =
    loaded !== null && sessionSub !== null && loaded.sub === sessionSub ? loaded.items : null;
  const error =
    failed !== null && sessionSub !== null && failed.sub === sessionSub ? failed.message : null;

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
    if (initialWorkbooks !== undefined || sessionSub === null) return;
    let mounted = true;
    void fetchAssignedWorkbooks()
      .then((response) => {
        if (!mounted) return;
        setLoaded({ sub: sessionSub, items: response.items });
        setFailed(null);
      })
      .catch((cause: unknown) => {
        if (!mounted) return;
        setFailed({
          sub: sessionSub,
          message: cause instanceof Error ? cause.message : "Failed to load assigned workbooks.",
        });
      });
    return () => {
      mounted = false;
    };
  }, [initialWorkbooks, sessionSub, reloadKey]);

  return (
    <AppShell
      appName="Seconds"
      subdomain="seconds.kibitz.local"
      badge="Self-Hosted · Offline-Capable"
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
        <section aria-labelledby="assigned-workbooks-heading">
          <h1
            id="assigned-workbooks-heading"
            className="text-2xl font-bold tracking-tight text-slate-900"
          >
            Assigned Workbooks
          </h1>

          {!sessionUser ? (
            <p className="mt-2 text-sm text-slate-600">
              Sign in with Kibitz ID to view workbooks assigned by your coaches.
            </p>
          ) : error ? (
            <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
              <p role="alert">{error}</p>
              <button
                type="button"
                onClick={() => setReloadKey((key) => key + 1)}
                className="mt-3 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 transition hover:bg-rose-100"
              >
                Retry
              </button>
            </div>
          ) : workbooks === null ? (
            <p className="mt-2 text-sm text-slate-600" role="status">
              Loading assigned workbooks…
            </p>
          ) : workbooks.length === 0 ? (
            <p className="mt-2 text-sm text-slate-600">
              No workbooks assigned yet. Check back after your coach assigns a lesson.
            </p>
          ) : (
            <div className="mt-3">
              <AssignedWorkbookList workbooks={workbooks} lectureBaseUrl={lectureBaseUrl} />
            </div>
          )}
        </section>

        <section
          aria-labelledby="printable-scoresheets-heading"
          className="rounded-2xl border border-stone-200/90 bg-white p-6 shadow-2xs"
        >
          <h2
            id="printable-scoresheets-heading"
            className="text-lg font-semibold tracking-tight text-slate-900"
          >
            Printable Scoresheets
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            Two blank chess notation scoresheets fit on one US Letter sheet: print it, cut along the
            dashed line, and hand one to each player.
          </p>
          <div className="mt-4">
            <a
              href={scoresheetsUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 transition hover:bg-stone-50"
            >
              Open printable two-up notation scoresheet PDF
            </a>
          </div>
        </section>
      </div>
    </AppShell>
  );
}
