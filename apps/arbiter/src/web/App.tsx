import { AppShell, KibitzAuthMenu, resolveServiceUrl, type KibitzSessionUser } from "@suite/ui";
import type { Club } from "../shared/arbiter.js";
import { ArbiterWorkspace } from "./components/ArbiterWorkspace.js";
import { ClubSwitcher } from "./components/ClubSwitcher.js";
import { ArbiterProvider } from "./state/ArbiterProvider.js";
import { useArbiter } from "./state/arbiterContext.js";

const VITE_ENV = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;

function ArbiterFrame() {
  const { sessionUser, setSessionUser } = useArbiter();
  const homeUrl = resolveServiceUrl("kibitz", { env: VITE_ENV });
  const idUrl = resolveServiceUrl("id", { env: VITE_ENV });

  return (
    <AppShell
      appName="Arbiter"
      subdomain="arbiter.kibitz.local"
      badge="Self-Hosted · Coach & Assistant Access"
      homeHref={homeUrl}
      headerRight={
        <div className="flex flex-wrap items-center gap-2">
          <ClubSwitcher />
          <KibitzAuthMenu
            env={VITE_ENV}
            user={sessionUser}
            onSessionChange={setSessionUser}
            accountHref={idUrl}
            compact
          />
        </div>
      }
    >
      <ArbiterWorkspace />
    </AppShell>
  );
}

export interface AppProps {
  /** Optional pre-resolved session for deterministic SSR tests. */
  initialSessionUser?: KibitzSessionUser | null;
  /** Optional pre-resolved club list for deterministic SSR tests. */
  initialClubs?: Club[];
}

export function App({ initialSessionUser, initialClubs }: AppProps) {
  return (
    <ArbiterProvider initialSessionUser={initialSessionUser} initialClubs={initialClubs}>
      <ArbiterFrame />
    </ArbiterProvider>
  );
}
