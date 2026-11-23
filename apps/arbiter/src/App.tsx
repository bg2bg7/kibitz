import { AppShell, resolveServiceUrl } from "@suite/ui";
import { ArbiterWorkspace } from "./components/ArbiterWorkspace";
import { ClubSwitcher } from "./components/ClubSwitcher";
import { ArbiterProvider } from "./state/ArbiterProvider";

const VITE_ENV = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;

function ArbiterFrame() {
  const homeUrl = resolveServiceUrl("kibitz", { env: VITE_ENV });

  return (
    <AppShell
      appName="Arbiter"
      subdomain="arbiter.kibitz.local"
      badge="Offline-Capable PWA · Self-Hosted"
      homeHref={homeUrl}
      headerRight={<ClubSwitcher />}
    >
      <ArbiterWorkspace />
    </AppShell>
  );
}

export function App() {
  return (
    <ArbiterProvider>
      <ArbiterFrame />
    </ArbiterProvider>
  );
}
