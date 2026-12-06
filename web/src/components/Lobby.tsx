import { useState } from "react";
import { MAX_PLAYERS } from "@sdr/shared/types";
import { useGame } from "../game";
import { Avatar, Brand, Button, Card, Crown } from "./ui";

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
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-4">
        <Brand />
        <Button variant="danger" onClick={() => void actions.leave()}>
          Leave room
        </Button>
      </header>

      <main className="mx-auto grid w-full max-w-5xl flex-1 content-center gap-6 px-4 py-10 md:grid-cols-[1.1fr_1fr]">
        <Card className="flex flex-col gap-6 p-6 sm:p-8">
          <div>
            <p className="text-xs tracking-widest text-muted">ROOM CODE</p>
            <p className="mt-2 font-mono text-6xl font-bold tracking-[0.25em] text-lime" aria-label={`Room code ${room.code.split("").join(" ")}`}>
              {room.code}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button onClick={copy}>{copied ? "Link copied" : "Copy invite link"}</Button>
              <span className="truncate font-mono text-xs text-muted">{link}</span>
            </div>
          </div>

          <div className="rounded-xl bg-night p-4 text-sm text-soft">
            <h2 className="mb-2 font-display text-base font-bold text-ink">How it works</h2>
            <ul className="flex list-disc flex-col gap-1.5 pl-5">
              <li>{room.totalRounds} rounds of 90 seconds. Everyone gets the same start and target.</li>
              <li>Hop to anything directly connected to where you are. Undo is allowed, but the clock keeps running.</li>
              <li>Finish: 100 · match par: +100 · each hop over par: −20 · up to +100 for speed.</li>
              <li>Others see where you are, never the route you're planning.</li>
            </ul>
          </div>
        </Card>

        <Card className="flex flex-col gap-4 p-6 sm:p-8">
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-xl font-bold">Players</h2>
            <span className="text-sm text-muted">
              {room.players.length} / {MAX_PLAYERS}
            </span>
          </div>
          <ul className="flex flex-col gap-2.5">
            {room.players.map((p) => (
              <li
                key={p.id}
                className={`flex items-center gap-3 rounded-xl border p-3 ${p.id === meId ? "border-lime bg-[#1F2A2A]" : "border-line bg-card2"}`}
              >
                <Avatar name={p.name} color={p.color} />
                <span className="min-w-0 flex-1">
                  <strong className="block truncate">
                    {p.name}
                    {p.id === meId && <span className="ml-1.5 font-normal text-muted">(you)</span>}
                  </strong>
                  <span className={`text-xs ${p.connected ? "text-muted" : "text-amber"}`}>
                    {p.connected ? (p.isHost ? "Host" : "Ready") : "Reconnecting…"}
                  </span>
                </span>
                {p.isHost && <Crown />}
              </li>
            ))}
          </ul>

          <div className="mt-auto pt-2">
            {isHost ? (
              <Button variant="primary" className="w-full text-lg" onClick={start} disabled={starting}>
                {starting ? "Starting…" : room.players.length === 1 ? "Start solo game" : "Start game"}
              </Button>
            ) : (
              <p className="rounded-xl border border-dashed border-line2 p-4 text-center text-muted">
                Waiting for <strong className="text-ink">{host?.name ?? "the host"}</strong> to start the game…
              </p>
            )}
          </div>
        </Card>
      </main>
    </div>
  );
}
