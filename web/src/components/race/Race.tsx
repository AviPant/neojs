import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Entity, NeighbourRel, PlayerInfo } from "@sdr/shared/types";
import { useGame, type Result } from "../../game";
import { formatClock, useNow } from "../../hooks";
import { relsPhrase } from "../../rels";
import { secondsLeft } from "../../state";
import { Brand, Button, KindBadge, Logo, Swatch, Well, playerColor } from "../ui";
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
      <TopBar code={room.code} round={round.round} total={round.totalRounds} left={left} />
      <ScoreLine
        start={round.start}
        target={round.target}
        par={round.par}
        path={you?.path}
        links={you?.links}
        hops={you?.hops}
        finished={you?.finished ?? false}
      />

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* the stage: where you are and the route map, grouped and centred (the map docks to the card's right) */}
          <div className="flex min-h-0 flex-1 items-center justify-center px-4 py-4 short:py-2 sm:px-6 tall:py-6">
            <div className="flex w-full min-w-0 max-w-4xl items-end justify-center gap-4">
            <div className="flex min-w-0 flex-1 justify-center">
              {!round.playing ? (
                <Spectating target={round.target} />
              ) : !you ? (
                <p className="text-ink-2" role="status">
                  Getting your position…
                </p>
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

        <aside className="scroll-thin flex w-full flex-col gap-4 border-rule p-4 lg:w-80 lg:overflow-y-auto lg:border-l-2">
          <PlayersPanel players={room.players} meId={meId} />
          <Feed players={room.players} meId={meId} />
        </aside>
      </div>
    </div>
  );
}

function TopBar({ code, round, total, left }: { code: string; round: number; total: number; left: number }) {
  // the clock: acid while there's time, ember from 20 s, a lit ember block for the last 10 (a state change, not a loop)
  const tone = left <= 10 ? "bg-accent text-accent-ink" : left <= 20 ? "text-accent" : "text-accent-2";
  return (
    <header className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 border-b-2 border-rule px-4 py-2 short:py-1 sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <span className="hidden lg:inline">
          <Brand />
        </span>
        <span className="lg:hidden">
          <Logo />
        </span>
        <span className="tag hidden sm:inline-flex">Room {code}</span>
      </div>
      <div role="timer" aria-label={`${left} seconds left`} className={`figure rounded-card px-3 py-1 text-5xl short:text-4xl ${tone}`}>
        {formatClock(left)}
      </div>
      <p className="text-right text-sm font-bold whitespace-nowrap text-ink-2">
        Round {round} of {total}
      </p>
    </header>
  );
}

interface ScoreLineProps {
  start: Entity;
  target: Entity;
  par: number;
  path?: Entity[];
  links?: NeighbourRel[][];
  hops?: number;
  finished: boolean;
}

/** The signature: your route as a score line. From, each hop with how it connects, to; your hops against par. */
function ScoreLine({ start, target, par, path, links, hops, finished }: ScoreLineProps) {
  const trail = useRef<HTMLOListElement>(null);
  const stops = path ?? [start];
  // keep the newest hop in view when the route is longer than the band
  useEffect(() => {
    const el = trail.current;
    if (!el) return;
    // instant, not smooth: the newest stop must be in view at once, and again whenever the band
    // changes size (rotating a phone, resizing the window)
    const toEnd = () => (el.scrollLeft = el.scrollWidth);
    toEnd();
    const ro = new ResizeObserver(toEnd);
    ro.observe(el);
    return () => ro.disconnect();
  }, [stops.length, finished]);

  return (
    <section aria-label="Your route" className="crt flex flex-wrap items-center gap-x-5 gap-y-2 border-b-2 border-rule bg-paper-2 px-4 py-2 sm:flex-nowrap sm:px-6">
      {/* one line: the route, then (after a bar rule) your hops against par. Full width on phones, figures below. */}
      <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
        <span className="shrink-0 text-xs font-bold text-muted">from</span>
        <ol ref={trail} className="scroll-thin flex min-w-0 items-center gap-2 overflow-x-auto py-1">
          {stops.map((p, i) => {
            const here = i === stops.length - 1;
            const atTarget = finished && here;
            const cls = atTarget
              ? "border-ink bg-accent text-accent-ink"
              : here && path
                ? "border-accent-2 bg-accent-2 text-accent-ink"
                : i === 0
                  ? "border-accent-2"
                  : "border-rule bg-paper-3";
            return (
              <li key={`${p.id}-${i}`} className="flex shrink-0 items-center gap-2">
                {i > 0 && <span className="text-xs font-bold text-ink-2">{relsPhrase(links?.[i - 1])}</span>}
                <span className={`rounded-card border-2 px-2.5 py-1 text-sm font-black whitespace-nowrap ${cls}`} aria-current={here ? "step" : undefined}>
                  {p.name}
                </span>
              </li>
            );
          })}
        </ol>
        {!finished && (
          <>
            {/* the distance still to bridge */}
            <span aria-hidden="true" className="w-6 shrink-0 border-t-2 border-dashed border-muted" />
            <span className="shrink-0 text-xs font-bold text-muted">to</span>
            <span className="shrink-0 rounded-card border-2 border-ink bg-accent px-2.5 py-1 text-sm font-black whitespace-nowrap text-accent-ink">
              {target.name}
            </span>
          </>
        )}
      </div>

      <dl className="flex shrink-0 items-end gap-5 sm:border-l-2 sm:border-rule sm:pl-5">
        {hops !== undefined && (
          <div className="flex flex-row-reverse items-end gap-2">
            <dt className="pb-0.5 text-sm font-bold">hops</dt>
            <dd className="figure text-figure text-accent-2">{hops}</dd>
          </div>
        )}
        <div className="flex flex-row-reverse items-end gap-2">
          <dt className="pb-0.5 text-sm font-bold">par</dt>
          <dd className="figure text-figure text-accent">{par}</dd>
        </div>
      </dl>
    </section>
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
      <div className="w-full rounded-card border-2 border-accent bg-paper-2 px-6 py-5 short:py-3 tall:py-8">
        <h2 className="text-3xl short:text-2xl tall:text-4xl">You reached {target.name}</h2>
        <p className="mt-3 text-lg font-bold short:mt-1">
          {hops} hops, {over === 0 ? <span className="text-accent-2">matching par.</span> : <span className="text-accent">{over} over par.</span>}
        </p>
        <p className="mt-2 text-sm text-ink-2">Waiting for the others. The round ends when everyone’s done or time runs out.</p>
      </div>
    );
  }
  return (
    <div className="w-full rounded-card border-2 border-accent-2 bg-paper-2 px-6 py-5 short:py-3 tall:py-8">
      <h2 className="max-w-none text-2xl sm:text-4xl lg:text-5xl short:text-2xl short:sm:text-2xl short:lg:text-3xl">{at.name}</h2>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-3 short:mt-2">
        <KindBadge kind={at.kind} />
        <span className="text-sm text-ink-2">
          {hops === 0 ? "Your start." : <>Arrived by <strong className="text-ink">{relsPhrase(arrivedBy)}</strong>.</>} Heading for{" "}
          <strong className="text-accent">{target.name}</strong>.
        </span>
        <span className="ml-auto">
          {timeUp ? (
            <strong className="text-lg text-accent">Time’s up.</strong>
          ) : (
            <Button size="sm" onClick={onUndo} disabled={!canUndo}>
              Undo last hop
            </Button>
          )}
        </span>
      </div>
    </div>
  );
}

function Spectating({ target }: { target: Entity }) {
  return (
    <div className="max-w-md rounded-card border-2 border-rule bg-paper-2 p-6">
      <h2 className="text-2xl">You joined mid-round</h2>
      <p className="mt-3 text-ink-2">
        Watch the others race to <strong className="text-ink">{target.name}</strong>. You’ll play from the next round.
      </p>
    </div>
  );
}

function PlayersPanel({ players, meId }: { players: PlayerInfo[]; meId: string }) {
  const { state } = useGame();
  const round = state.round!;
  return (
    <Well label="The race" className="p-4">
      <h2 className="mb-2 text-lg">The race</h2>
      <ul>
        {players.map((p) => {
          const me = p.id === meId;
          const pos = me && state.you ? state.you : state.positions[p.id];
          const at = pos?.at ?? round.start;
          return (
            <li key={p.id} className="flex items-center gap-3 border-t border-rule py-2.5">
              <Swatch name={p.name} color={playerColor(p.color, me)} size={28} />
              <span className="min-w-0 flex-1">
                <strong className="block truncate font-black">
                  {me ? "You" : p.name}
                  {!p.connected && <span className="ml-1.5 text-xs font-bold text-accent">offline</span>}
                </strong>
                <span className="block truncate text-xs text-ink-2">
                  {pos?.finished ? <strong className="text-accent-2">Finished</strong> : `at ${at.name}`}
                </span>
              </span>
              <span className="text-right">
                <strong className="block text-xl leading-none font-black tabular-nums">{pos?.hops ?? 0}</strong>
                <span className="text-xs text-muted">hops</span>
              </span>
            </li>
          );
        })}
      </ul>
    </Well>
  );
}

function Feed({ players, meId }: { players: PlayerInfo[]; meId: string }) {
  const { state } = useGame();
  const items = state.feed.slice(-12).reverse();
  return (
    <Well label="Just now" className="p-4">
      <h2 className="mb-2 text-lg">Just now</h2>
      {items.length === 0 ? (
        <p className="text-sm text-ink-2">Moves show up here as they happen.</p>
      ) : (
        <ul aria-live="polite" className="flex flex-col gap-1.5 text-sm">
          {items.map((f) => {
            const p = f.playerId ? players.find((x) => x.id === f.playerId) : undefined;
            if (p && f.text.startsWith(p.name))
              return (
                <li key={f.id} className={f.kind === "finish" ? "font-bold" : ""}>
                  <strong style={{ color: playerColor(p.color, p.id === meId) }}>{p.id === meId ? "You" : p.name}</strong>
                  {f.text.slice(p.name.length)}
                </li>
              );
            return (
              <li key={f.id} className="text-ink-2">
                {f.text}
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-3 border-t border-rule pt-2 text-xs text-muted">Everyone sees where the others are, never their route.</p>
    </Well>
  );
}
