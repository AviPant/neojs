import { useEffect } from "react";
import { useGame } from "./game";
import { screenOf } from "./state";
import { Landing } from "./components/Landing";
import { Lobby } from "./components/Lobby";
import { Race } from "./components/race/Race";
import { Brand, Card } from "./components/ui";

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
        <div role="status" className="fixed inset-x-0 top-0 z-50 bg-amber px-4 py-2 text-center text-sm font-semibold text-night">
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

/** Placeholder until the race, results and game-end screens are built. */
function ComingNext({ screen }: { screen: string }) {
  const { state } = useGame();
  return (
    <div className="flex min-h-full flex-col">
      <header className="border-b border-line px-6 py-4">
        <Brand />
      </header>
      <main className="flex flex-1 items-center justify-center p-6">
        <Card className="max-w-md p-8 text-center">
          <p className="font-display text-2xl font-bold">
            Round {state.round?.round ?? state.room?.round} of {state.room?.totalRounds}
          </p>
          <p className="mt-2 text-muted">
            {state.round ? `${state.round.start.name} → ${state.round.target.name} (par ${state.round.par})` : ""}
          </p>
          <p className="mt-4 text-sm text-muted">The {screen} screen is next on the build list.</p>
        </Card>
      </main>
    </div>
  );
}
