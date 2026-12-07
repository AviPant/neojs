import { useState } from "react";
import { MAX_PLAYERS } from "@sdr/shared/types";
import { useGame } from "../game";
import { Brand, Button, Crown, Swatch, Well, playerColor } from "./ui";

/** The scoring rules as a menu: what you do, what it's worth. */
const POINTS = [
  { what: "Reach the target", figure: "100", unit: null },
  { what: "Match par", figure: "+100", unit: null },
  { what: "Speed, by time left", figure: "+100", unit: "at most" },
  { what: "Each hop over par", figure: "−20", unit: null },
  { what: "Each hint", figure: "−20", unit: null },
  { what: "Time’s up, 1 hop away", figure: "+40", unit: "2 hops: +20" },
] as const;

export function Lobby() {
  const { state, actions } = useGame();
  const room = state.room!;
  const meId = state.me!.playerId;
  const isHost = room.hostId === meId;
  const host = room.players.find((p) => p.id === room.hostId);
  const [copied, setCopied] = useState(false);
  const [starting, setStarting] = useState(false);
  const link = `${window.location.origin}/room/${room.code}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      actions.toast(`Share this link: ${link}`);
    }
  };

  const start = async () => {
    setStarting(true);
    const r = await actions.start();
    setStarting(false);
    actions.toastError(r);
  };

  return (
    <div className="flex min-h-full flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-rule px-4 py-3 sm:px-8">
        <Brand />
        <Button size="sm" onClick={() => void actions.leave()}>
          Leave room
        </Button>
      </header>
      <h1 className="sr-only">Room {room.code}</h1>

      <main className="mx-auto grid w-full max-w-6xl flex-1 content-center gap-8 px-4 py-10 sm:px-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="flex min-w-0 flex-col gap-8">
          <div className="well crt flex flex-col gap-4 p-6 sm:p-8">
            <p className="text-sm font-bold text-ink-2">Room code</p>
            <p className="figure text-accent-2 text-[4.3rem] leading-none sm:text-[5.16rem]" aria-label={`Room code ${room.code.split("").join(" ")}`}>
              {room.code}
            </p>
            <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3">
              <Button variant="quiet" onClick={copy}>
                {copied ? "Link copied" : "Copy invite link"}
              </Button>
              <span className="min-w-0 truncate text-sm text-muted">{link}</span>
            </div>
          </div>

          <section aria-labelledby="points-head" className="flex flex-col gap-3">
            <h2 id="points-head" className="text-2xl">
              How points work
            </h2>
            <p className="text-ink-2">
              {room.totalRounds} {room.totalRounds === 1 ? "round" : "rounds"}, {room.roundSeconds} seconds each. After every hop you’ll see hotter or colder. Every hop counts, even
              going back.
            </p>
            <dl className="mt-1">
              {POINTS.map((p) => (
                <div key={p.what} className="flex items-end justify-between gap-4 border-t border-rule py-2 last:border-b">
                  <dt className="pb-1 font-black">{p.what}</dt>
                  <dd className="flex items-end gap-2">
                    {p.unit && <span className="pb-1 text-sm font-bold text-ink-2">{p.unit}</span>}
                    <span className={`figure text-figure ${p.figure.startsWith("−") ? "text-accent" : "text-accent-2"}`}>{p.figure}</span>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        </div>

        <Well label="Players" className="flex min-w-0 flex-col gap-4 self-start p-6 sm:p-8">
          <div className="flex items-baseline justify-between">
            <h2 className="text-2xl">Players</h2>
            <span className="text-sm font-bold text-ink-2">
              {room.players.length} of {MAX_PLAYERS}
            </span>
          </div>
          <ul>
            {room.players.map((p) => (
              <li key={p.id} className="flex items-center gap-3 border-t border-rule py-3 last:border-b">
                <Swatch name={p.name} color={playerColor(p.color, p.id === meId)} />
                <span className="min-w-0 flex-1">
                  <strong className="block truncate font-black">
                    {p.name}
                    {p.id === meId && <span className="ml-1.5 font-normal text-ink-2">(you)</span>}
                  </strong>
                  <span className={`text-sm ${p.connected ? "text-muted" : "font-bold text-accent"}`}>
                    {p.connected ? (p.isHost ? "Host" : "Ready") : "Reconnecting…"}
                  </span>
                </span>
                {p.isHost && <Crown />}
              </li>
            ))}
          </ul>

          <div className="pt-2">
            {isHost ? (
              <Button variant="primary" className="min-h-12 w-full text-lg" onClick={start} disabled={starting} aria-busy={starting}>
                {starting ? "Starting…" : room.players.length === 1 ? "Start solo game" : "Start game"}
              </Button>
            ) : (
              <p className="text-ink-2" role="status">
                Waiting for <strong className="text-ink">{host?.name ?? "the host"}</strong> to start the game…
              </p>
            )}
          </div>
        </Well>
      </main>
    </div>
  );
}
