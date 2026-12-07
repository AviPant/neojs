import { useEffect } from "react";
import { useGame } from "./game";
import { screenOf } from "./state";
import { Landing } from "./components/Landing";
import { Lobby } from "./components/Lobby";
import { Race } from "./components/race/Race";
import { Brand, Well } from "./components/ui";

export function App() {
  const { state } = useGame();
  const screen = screenOf(state);

  // Keep the address bar in step: /room/CODE while in a room (shareable, survives refresh), / otherwise.
  useEffect(() => {
    const want = state.me ? `/room/${state.me.code}` : null;
    if (want && window.location.pathname !== want) window.history.replaceState(null, "", want);
    if (!want && screen === "landing" && state.connection === "online" && !window.location.pathname.startsWith("/room/"))
      window.history.replaceState(null, "", "/");
  }, [state.me, screen, state.connection]);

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
      {(screen === "results" || screen === "final") && <ComingNext screen={screen} />}
    </>
  );
}

/** Placeholder until the results and game-end screens are built. */
function ComingNext({ screen }: { screen: string }) {
  const { state } = useGame();
  return (
    <div className="flex min-h-full flex-col">
      <header className="border-b-2 border-rule px-4 py-3 sm:px-8">
        <Brand />
      </header>
      <main className="flex flex-1 items-center justify-center p-6">
        <Well className="max-w-md p-8">
          <h1 className="text-2xl font-black">
            Round {state.round?.round ?? state.room?.round} of {state.room?.totalRounds}
          </h1>
          {state.round && (
            <p className="mt-2 text-ink-2">
              {state.round.start.name} to {state.round.target.name}, par {state.round.par}.
            </p>
          )}
          <p className="mt-4 text-sm text-muted">The {screen} screen is next on the build list.</p>
        </Well>
      </main>
    </div>
  );
}
