import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Entity, NeighbourRel, PlayerInfo } from "@sdr/shared/types";
import { useGame, type Result } from "../../game";
import { formatClock, useNow } from "../../hooks";
import { relsPhrase } from "../../rels";
import { secondsLeft } from "../../state";
import { Avatar, Button, KindBadge, Logo, YOU_COLOR } from "../ui";
import { ConnectionStrip } from "./ConnectionStrip";
import { MiniRoute } from "./MiniRoute";

export function Race() {
  const { state, actions } = useGame();
  const round = state.round!;
  const room = state.room!;
  const you = state.you;
  const meId = state.me!.playerId;
  const now = useNow(250);
  const left = secondsLeft(round, now);
  const [pending, setPending] = useState(false);

  const act = useCallback(
    async (fn: () => Promise<Result>) => {
      if (pending) return;
      setPending(true);
      const r = await fn();
      setPending(false);
      actions.toastError(r);
    },
    [pending, actions],
  );

  const canMove = round.playing && !!you && !you.finished && left > 0 && state.connection === "online";
  const visited = useMemo(() => new Set(you?.path.map((p) => p.id) ?? []), [you]);

  return (
    // lg+: exactly one screen tall (only the stage shrinks); smaller screens scroll as a normal page.
    <div className="flex min-h-full w-full flex-col lg:h-dvh lg:min-h-[540px]">
      <TopHud code={room.code} round={round.round} total={round.totalRounds} left={left} />
      <RouteBar start={round.start} target={round.target} par={round.par} />
      {you && <PathTrail path={you.path} links={you.links} target={round.target} finished={you.finished} />}

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* the stage: the card centred, the mini-map in its own corner slot so they never overlap */}
          <div className="relative flex min-h-0 flex-1 items-center gap-4 px-4 py-4 short:py-2 tall:py-6">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 opacity-40"
              style={{ backgroundImage: "radial-gradient(#2A3470 1px, transparent 1px)", backgroundSize: "28px 28px" }}
            />
            <div className="flex min-w-0 flex-1 justify-center">
              {!round.playing ? (
                <Spectating target={round.target} />
              ) : !you ? (
                <p className="text-muted">Getting your position…</p>
              ) : (
                <CurrentCard
                  at={you.at}
                  arrivedBy={you.links.at(-1)}
                  hops={you.hops}
                  par={round.par}
                  target={round.target}
                  finished={you.finished}
                  timeUp={left === 0}
                  canUndo={canMove && you.hops > 0 && !pending}
                  onUndo={() => void act(actions.undo)}
                />
              )}
            </div>
            {you && round.playing && (
              <div className="relative hidden h-[160px] w-[220px] shrink-0 self-end md:block short:hidden">
                <div className="absolute bottom-0 right-0 z-10">
                  <MiniRoute path={you.path} links={you.links} target={round.target} finished={you.finished} />
                </div>
              </div>
            )}
          </div>

          {you && round.playing && !you.finished && (
            <ConnectionStrip
              at={you.at}
              target={round.target}
              top={you.neighbours}
              visited={visited}
              disabled={!canMove || pending}
              onMove={(id) => void act(() => actions.move(id))}
              onError={actions.toast}
            />
          )}
        </div>

        <aside className="scroll-thin flex w-full flex-col gap-4 border-line p-4 lg:w-80 lg:overflow-y-auto lg:border-l">
          <PlayersPanel players={room.players} meId={meId} />
          <Feed players={room.players} meId={meId} />
        </aside>
      </div>
    </div>
  );
}

function TopHud({ code, round, total, left }: { code: string; round: number; total: number; left: number }) {
  const urgent = left <= 10;
  const warn = left <= 20;
  return (
    <header className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 border-b border-line px-4 py-2 short:py-1.5 sm:px-6 tall:py-3">
      <div className="flex min-w-0 items-center gap-3">
        <Logo />
        <span className="hidden font-display text-lg font-bold lg:inline">Six Degrees Race</span>
        <span className="hidden rounded-full border border-line px-2.5 py-1 font-mono text-xs text-sky sm:inline">Room {code}</span>
      </div>
      <div
        role="timer"
        aria-label={`${left} seconds left`}
        className={`rounded-xl border px-4 py-0.5 font-mono text-2xl font-bold tabular-nums sm:text-3xl tall:text-4xl
          ${urgent ? "animate-pulse border-pink text-pink" : warn ? "border-amber text-amber" : "border-line text-lime"}`}
      >
        {formatClock(left)}
      </div>
      <div className="text-right text-sm text-muted">
        Round <strong className="text-ink">{round}</strong> of {total}
      </div>
    </header>
  );
}

function RouteBar({ start, target, par }: { start: Entity; target: Entity; par: number }) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 border-b border-line bg-card px-4 py-2 short:py-1.5 tall:py-3">
      <span className="text-[11px] tracking-widest text-muted">FROM</span>
      <span className="rounded-xl border-2 border-lime bg-night px-3 py-1 font-display text-base font-bold tall:text-lg">{start.name}</span>
      <svg aria-hidden="true" width="56" height="14" viewBox="0 0 56 14">
        <line x1="2" y1="7" x2="46" y2="7" stroke="#4A5596" strokeWidth="2" strokeDasharray="5 5" />
        <path d="M44 2 L52 7 L44 12" fill="none" stroke="#4A5596" strokeWidth="2" />
      </svg>
      <span className="text-[11px] tracking-widest text-muted">TO</span>
      <span className="rounded-xl border-2 border-pink bg-night px-3 py-1 font-display text-base font-bold tall:text-lg">{target.name}</span>
      <span className="font-display text-base">
        Par <strong className="text-lime">{par} hops</strong>
      </span>
    </div>
  );
}

function PathTrail({ path, links, target, finished }: { path: Entity[]; links: NeighbourRel[][]; target: Entity; finished: boolean }) {
  // Keep the newest hop in view when the path is longer than the screen.
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = nav.current;
    if (el) el.scrollTo({ left: el.scrollWidth, behavior: "smooth" });
  }, [path.length, finished]);
  return (
    <nav ref={nav} aria-label="Your path" className="scroll-thin flex items-center gap-2 overflow-x-auto border-b border-line px-4 py-2 sm:px-6">
      <span className="shrink-0 text-[11px] tracking-widest text-muted">
        YOUR PATH · {path.length - 1} HOP{path.length === 2 ? "" : "S"}
      </span>
      {path.map((p, i) => {
        const here = i === path.length - 1;
        return (
          <span key={`${p.id}-${i}`} className="flex shrink-0 items-center gap-2">
            {i > 0 && <span className="font-mono text-[10px] uppercase text-lime">— {relsPhrase(links[i - 1])} →</span>}
            <span
              className={`rounded-lg px-2.5 py-1 text-sm font-semibold ${here && !finished ? "bg-lime text-night" : here ? "bg-pink text-night" : "border border-lime/60"}`}
            >
              {p.name}
            </span>
          </span>
        );
      })}
      {!finished && (
        <span className="flex shrink-0 items-center gap-2">
          <span className="font-mono text-[10px] text-muted">→ ? →</span>
          <span className="rounded-lg border border-pink px-2.5 py-1 text-sm font-semibold">{target.name}</span>
        </span>
      )}
    </nav>
  );
}

interface CardProps {
  at: Entity;
  arrivedBy?: NeighbourRel[];
  hops: number;
  par: number;
  target: Entity;
  finished: boolean;
  timeUp: boolean;
  canUndo: boolean;
  onUndo(): void;
}

function CurrentCard({ at, arrivedBy, hops, par, target, finished, timeUp, canUndo, onUndo }: CardProps) {
  if (finished) {
    const over = hops - par;
    return (
      <div className="relative w-full max-w-xl rounded-3xl border-2 border-pink bg-card px-6 py-5 text-center short:py-3 shadow-[0_0_80px_-20px_#FF6FA8] tall:py-8">
        <p className="text-xs tracking-widest text-pink">YOU MADE IT</p>
        <h2 className="mt-1 font-display text-3xl font-bold leading-tight sm:text-4xl short:text-2xl tall:text-5xl">{target.name}</h2>
        <p className="mt-3 text-lg short:mt-1">
          {hops} hops ·{" "}
          {over === 0 ? <strong className="text-lime">matched par!</strong> : <span className="text-amber">{over} over par</span>}
        </p>
        <p className="mt-3 text-sm text-muted">Waiting for the others. The round ends when everyone's done or time runs out.</p>
      </div>
    );
  }
  return (
    <div className="relative w-full max-w-xl rounded-3xl border-2 border-lime bg-card px-6 py-5 text-center short:py-3 shadow-[0_0_80px_-24px_#C6F432] tall:py-8">
      <p className="text-xs tracking-widest text-muted">{hops === 0 ? "YOU START AT" : "YOU'RE AT"}</p>
      <h2 className="mt-1 font-display text-3xl font-bold leading-tight sm:text-4xl short:text-2xl tall:text-5xl">{at.name}</h2>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
        <KindBadge kind={at.kind} />
        {arrivedBy && <span className="font-mono text-[11px] uppercase text-lime">via {relsPhrase(arrivedBy)}</span>}
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 short:mt-2 tall:mt-6">
        <p className="text-soft">
          {hops} hop{hops === 1 ? "" : "s"} · par {par} · heading for <strong className="text-pink">{target.name}</strong>
        </p>
        {timeUp ? (
          <p className="font-display text-lg font-bold text-pink">Time's up!</p>
        ) : (
          <Button size="sm" onClick={onUndo} disabled={!canUndo}>
            ↶ Undo
          </Button>
        )}
      </div>
    </div>
  );
}

function Spectating({ target }: { target: Entity }) {
  return (
    <div className="relative max-w-md rounded-3xl border border-line bg-card p-8 text-center">
      <p className="text-xs tracking-widest text-muted">WATCHING</p>
      <h2 className="mt-2 font-display text-3xl font-bold">You joined mid-round</h2>
      <p className="mt-3 text-soft">
        Watch the others race to <strong className="text-pink">{target.name}</strong>. You'll play from the next round.
      </p>
    </div>
  );
}

function PlayersPanel({ players, meId }: { players: PlayerInfo[]; meId: string }) {
  const { state } = useGame();
  const round = state.round!;
  return (
    <section className="rounded-2xl border border-line bg-card p-4">
      <h2 className="mb-3 font-display text-lg font-bold">The race</h2>
      <ul className="flex flex-col gap-2.5">
        {players.map((p) => {
          const me = p.id === meId;
          const pos = me && state.you ? state.you : state.positions[p.id];
          const at = pos?.at ?? round.start;
          const color = me ? YOU_COLOR : p.color;
          return (
            <li key={p.id} className={`flex items-center gap-3 rounded-xl border p-2.5 ${me ? "border-lime bg-[#1F2A2A]" : "border-line bg-card2"}`}>
              <Avatar name={p.name} color={color} size={34} />
              <span className="min-w-0 flex-1">
                <strong className="block truncate">
                  {me ? "You" : p.name}
                  {!p.connected && <span className="ml-1.5 text-xs font-normal text-amber">offline</span>}
                </strong>
                <span className="block truncate text-xs text-muted">
                  {pos?.finished ? <span className="text-lime">Finished ✓</span> : `at ${at.name}`}
                </span>
              </span>
              <span className="text-right">
                <strong className="block font-mono text-lg leading-none">{pos?.hops ?? 0}</strong>
                <span className="text-[11px] text-muted">hops</span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Feed({ players, meId }: { players: PlayerInfo[]; meId: string }) {
  const { state } = useGame();
  const items = state.feed.slice(-12).reverse();
  return (
    <section className="rounded-2xl border border-line bg-card p-4">
      <h2 className="mb-3 font-display text-base font-bold">Just now</h2>
      {items.length === 0 ? (
        <p className="text-sm text-muted">Moves will show up here.</p>
      ) : (
        <ul aria-live="polite" className="flex flex-col gap-2 text-sm">
          {items.map((f) => {
            const p = f.playerId ? players.find((x) => x.id === f.playerId) : undefined;
            const color = p ? (p.id === meId ? YOU_COLOR : p.color) : undefined;
            if (p && f.text.startsWith(p.name))
              return (
                <li key={f.id} className={f.kind === "finish" ? "font-semibold" : ""}>
                  <strong style={{ color }}>{p.id === meId ? "You" : p.name}</strong>
                  {f.text.slice(p.name.length)}
                </li>
              );
            return (
              <li key={f.id} className="text-muted">
                {f.text}
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-3 text-xs text-muted">Everyone sees where others are, not which way they're heading.</p>
    </section>
  );
}
