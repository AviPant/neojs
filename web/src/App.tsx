import { Suspense, lazy, useEffect } from "react";
import { useGame } from "./game";
import { screenOf } from "./state";
import { isExplorePath, usePath } from "./nav";
import { Landing } from "./components/Landing";
import { Lobby } from "./components/Lobby";
import { Race } from "./components/race/Race";
import { Brand } from "./components/ui";

// the results screens (and the graph library they draw with) load only when a round ends
const Results = lazy(() => import("./components/results/Results"));
const Final = lazy(() => import("./components/results/Final"));
// Explore mode (any two entities, no game) is its own page at /explore, loaded only when opened
const Explore = lazy(() => import("./components/explore/Explore"));

export function App() {
  const { state } = useGame();
  const screen = screenOf(state);
  const exploring = isExplorePath(usePath());

  // Keep the address bar in step: /room/CODE while in a room (shareable, survives refresh), / otherwise.
  useEffect(() => {
    if (exploring) return;
    const want = state.me ? `/room/${state.me.code}` : null;
    if (want && window.location.pathname !== want) window.history.replaceState(null, "", want);
    if (!want && screen === "landing" && state.connection === "online" && !window.location.pathname.startsWith("/room/"))
      window.history.replaceState(null, "", "/");
  }, [state.me, screen, state.connection, exploring]);

  if (exploring)
    return (
      <Suspense fallback={<Loading what="Explore" />}>
        <Explore />
      </Suspense>
    );

  return (
    <>
      {state.connection === "offline" && (
        // at the bottom, so it never covers the clock or the room code
        <div role="status" className="fixed inset-x-0 bottom-0 z-50 border-t-2 border-ink bg-accent px-4 py-2 text-center text-sm font-bold text-accent-ink">
          Connection lost. Reconnecting…
        </div>
      )}
      {screen === "landing" && <Landing />}
      {screen === "lobby" && <Lobby />}
      {screen === "race" && <Race />}
      {(screen === "results" || screen === "final") && (
        <Suspense fallback={<Loading what="results" />}>{screen === "results" ? <Results /> : <Final />}</Suspense>
      )}
    </>
  );
}

function Loading({ what }: { what: string }) {
  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <span className="flex items-center gap-3 text-ink-2">
        <Brand />
        Loading {what}…
      </span>
    </div>
  );
}
