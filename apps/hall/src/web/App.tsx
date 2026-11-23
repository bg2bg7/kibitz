import { useEffect, useState } from "react";
import {
  AppShell,
  KibitzAuthMenu,
  fetchKibitzSession,
  resolveServiceUrl,
  type KibitzSessionUser,
} from "@suite/ui";
import { HallGame } from "./components/HallGame";

const VITE_ENV = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;

export interface HallAppProps {
  /** Optional initial session for deterministic SSR tests. `undefined` triggers a real session fetch. */
  initialSessionUser?: KibitzSessionUser | null;
}

export function App({ initialSessionUser }: HallAppProps) {
  const homeUrl = resolveServiceUrl("kibitz", { env: VITE_ENV });
  const idUrl = resolveServiceUrl("id", { env: VITE_ENV });

  const [user, setUser] = useState<KibitzSessionUser | null>(initialSessionUser ?? null);
  const [loading, setLoading] = useState(initialSessionUser === undefined);

  useEffect(() => {
    if (initialSessionUser !== undefined) return;
    let active = true;
    void fetchKibitzSession({ env: VITE_ENV }).then((session) => {
      if (!active) return;
      setUser(session.authenticated ? session.user : null);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [initialSessionUser]);

  return (
    <AppShell
      appName="Hall"
      subdomain="hall.kibitz.local"
      badge="Kibitz ID required · Canned phrases only"
      homeHref={homeUrl}
      headerRight={
        loading ? null : (
          <KibitzAuthMenu
            env={VITE_ENV}
            user={user}
            onSessionChange={setUser}
            accountHref={idUrl}
            compact
          />
        )
      }
    >
      {loading ? (
        <section className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600 shadow-2xs">
          Checking your Kibitz ID session…
        </section>
      ) : user ? (
        <HallGame key={user.sub} user={user} />
      ) : (
        <section className="rounded-xl border border-slate-200 bg-white p-8 shadow-2xs">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Sign in to enter Hall
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Hall requires a valid Kibitz ID session. Use Sign in in the top bar.
          </p>
          <p className="mt-4 text-sm">
            <a href={`${idUrl}/?mode=register`} className="font-medium text-slate-800 underline">
              Need an account? Redeem an invite at Kibitz ID.
            </a>
          </p>
        </section>
      )}
    </AppShell>
  );
}
