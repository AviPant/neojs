import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { MOVE_COOLDOWN_MS, type Entity, type Heat, type NeighbourRel, type PlayerInfo, type RoundYou } from "@sdr/shared/types";
import { useGame, type Result } from "../../game";
import { formatClock, useNow } from "../../hooks";
import { relsPhrase } from "../../rels";
import { secondsLeft, showTip } from "../../state";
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

  // After every step the board locks for the cooldown while the feedback plays (the server enforces it too).
  const [cooling, setCooling] = useState(false);
  // the step count runs across the game and this screen remounts every round: only a step taken here locks
  const stepAtMount = useRef(state.step);
  useEffect(() => {
    if (state.step === stepAtMount.current) return;
    setCooling(true);
    const t = setTimeout(() => setCooling(false), MOVE_COOLDOWN_MS);
    return () => clearTimeout(t);
  }, [state.step]);

  const [hinting, setHinting] = useState(false);
  const hint = async () => {
    setHinting(true);
    const r = await actions.hint();
    setHinting(false);
    actions.toastError(r);
  };

  const canMove = round.playing && !!you && !you.finished && left > 0 && state.connection === "online";
  const canStep = canMove && !pending && !cooling;
  const visited = useMemo(() => new Set(you?.path.map((p) => p.id) ?? []), [you]);
  const tip = showTip(state);

  return (
    // lg+: exactly one screen tall (only the stage shrinks); smaller screens scroll as a normal page.
    <div className="flex min-h-full w-full flex-col lg:h-dvh lg:min-h-[540px]">
      <TopBar code={room.code} round={round.round} total={round.totalRounds} left={left} />
      <p className="sr-only" aria-live="polite">
        {state.step > 0 ? heatAnnouncement(you) : ""}
      </p>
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
            <div className="flex min-w-0 flex-1 flex-col items-center">
              {!round.playing ? (
                <Spectating target={round.target} />
              ) : !you ? (
                <p className="text-ink-2" role="status">
                  Getting your position…
                </p>
              ) : (
                <>
                  {/* re-keyed on every step, so the hotter/colder animation plays once per hop */}
                  <CurrentCard
                    key={state.step}
                    you={you}
                    par={round.par}
                    target={round.target}
                    timeUp={left === 0}
                    canUndo={canStep && you.path.length > 1}
                    canHint={canMove && you.hops > 0 && !you.hint && !hinting}
                    onUndo={() => void act(actions.undo)}
                    onHint={() => void hint()}
                  />
                  {tip && !you.finished && (
                    <p className="mt-3 w-full text-sm text-ink-2 short:mt-1">Hotter = closer to the target. Every hop counts, even going back.</p>
                  )}
                </>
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
              more={you.more}
              visited={visited}
              disabled={!canStep}
              onMove={(id) => void act(() => actions.move(id))}
              onError={actions.toast}
            />
          )}
        </div>

        <aside className="scroll-thin flex w-full min-w-0 flex-col gap-4 border-rule p-4 lg:w-72 lg:shrink-0 lg:overflow-y-auto lg:border-l-2 xl:w-80">
          {/* alone, the panel would repeat the route bar's hops: only the feed */}
          {room.players.length > 1 && <PlayersPanel players={room.players} meId={meId} />}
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
    <header className="sticky top-0 z-30 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 border-b-2 border-rule bg-paper px-4 py-2.5 short:py-1.5 sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <span className="hidden lg:inline">
          <Brand />
        </span>
        <span className="lg:hidden">
          <Logo />
        </span>
        <span className="tag hidden sm:inline-flex">Room {code}</span>
      </div>
      {/* a fixed-height box, so the digits always sit fully inside the bar whatever the font metrics */}
      <div
        role="timer"
        aria-label={`${left} seconds left`}
        className={`figure flex h-14 items-center rounded-card px-3 text-5xl short:h-11 short:text-4xl ${tone}`}
      >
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

type Compact = { kind: "stop"; stop: Entity; i: number } | { kind: "gap"; count: number };
/** The route for a phone: start, "+N stops", the stop before where you are, where you are. */
function compact(stops: Entity[]): Compact[] {
  const at = (i: number): Compact => ({ kind: "stop", stop: stops[i]!, i });
  if (stops.length <= 3) return stops.map((_, i) => at(i));
  return [at(0), { kind: "gap", count: stops.length - 3 }, at(stops.length - 2), at(stops.length - 1)];
}

/** The signature: your route as a score line. From, each hop with how it connects, to; your hops against par. */
function ScoreLine({ start, target, par, path, links, hops, finished }: ScoreLineProps) {
  const trail = useRef<HTMLOListElement>(null);
  const stops = path ?? [start];
  // the chip for stop i: the target lit ember, where you are lit acid, the start outlined acid, the rest quiet
  const chip = (i: number) => {
    const here = i === stops.length - 1;
    if (finished && here) return "border-ink bg-accent text-accent-ink";
    if (here && path) return "border-accent-2 bg-accent-2 text-accent-ink";
    return i === 0 ? "border-accent-2" : "border-rule bg-paper-3";
  };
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
      <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto sm:flex-nowrap">
        <span className="shrink-0 text-xs font-bold text-muted">from</span>
        {/* phones: the start, how many stops between, and where you are, wrapping instead of scrolling */}
        <ol className="contents sm:hidden">
          {compact(stops).map((c, i) =>
            c.kind === "gap" ? (
              <li key="gap" className="text-xs font-bold text-ink-2 sm:hidden">
                +{c.count} {c.count === 1 ? "stop" : "stops"}
              </li>
            ) : (
              <li key={`${c.stop.id}-${c.i}`} className="flex min-w-0 items-center gap-2 py-1 sm:hidden">
                {c.i > 0 && i > 0 && compact(stops)[i - 1]!.kind !== "gap" && (
                  <span className="text-xs font-bold text-ink-2">{relsPhrase(links?.[c.i - 1])}</span>
                )}
                <span
                  className={`max-w-[13rem] truncate rounded-card border-2 px-2.5 py-1 text-sm font-black whitespace-nowrap ${chip(c.i)}`}
                  aria-current={c.i === stops.length - 1 ? "step" : undefined}
                >
                  {c.stop.name}
                </span>
              </li>
            ),
          )}
        </ol>
        <ol ref={trail} className="scroll-thin hidden min-w-0 items-center gap-2 overflow-x-auto py-1 sm:flex">
          {stops.map((p, i) => {
            const here = i === stops.length - 1;
            const cls = chip(i);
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
            <dt className="pb-0.5 text-sm leading-tight font-bold">
              hops taken
              {hops > par && <span className="block text-xs text-accent">{hops - par} over par</span>}
            </dt>
            <dd className={`text-figure leading-none font-black tabular-nums ${hops > par ? "text-accent" : "text-accent-2"}`}>{hops}</dd>
          </div>
        )}
        <div className="flex flex-row-reverse items-end gap-2">
          <dt className="pb-0.5 text-sm font-bold">par</dt>
          <dd className="text-figure leading-none font-black tabular-nums text-accent">{par}</dd>
        </div>
      </dl>
    </section>
  );
}

/** The feedback word (Bungee, the screen's one display line), its ink and the card's animation, per heat. */
const HEAT: Record<Heat, { word: string; tone: string; fx: string }> = {
  hotter: { word: "Hotter", tone: "text-accent", fx: "fx--hotter" },
  same: { word: "Same", tone: "text-ink-2", fx: "" },
  colder: { word: "Colder", tone: "text-cold", fx: "fx--colder" },
  arrived: { word: "Made it", tone: "text-accent-ink", fx: "fx--win" },
};

/** What a screen reader hears after a step (the card itself is re-keyed, so it can't hold the live region). */
function heatAnnouncement(you: RoundYou | null): string {
  if (!you?.heat) return "";
  return you.heat === "arrived" ? `Made it to ${you.at.name}!` : `${HEAT[you.heat].word}. You’re at ${you.at.name}.`;
}

interface CardProps {
  you: RoundYou;
  par: number;
  target: Entity;
  timeUp: boolean;
  canUndo: boolean;
  canHint: boolean;
  onUndo(): void;
  onHint(): void;
}

function CurrentCard({ you, par, target, timeUp, canUndo, canHint, onUndo, onHint }: CardProps) {
  const { at, hops, heat } = you;
  if (you.finished) {
    const over = hops - par;
    return (
      <div className="fx fx--win relative w-full rounded-card border-2 border-ink bg-accent px-6 py-5 text-accent-ink short:py-3 tall:py-8">
        <Confetti />
        <p aria-hidden="true" className="display fx-word text-2xl sm:text-3xl">
          Made it
        </p>
        <h2 className="mt-2 text-3xl short:text-2xl tall:text-4xl">You reached {target.name}</h2>
        <p className="mt-3 text-lg font-bold short:mt-1">
          {hops} hops taken, {over === 0 ? "matching par." : `${over} over par.`}
        </p>
        <p className="mt-2 text-sm">Waiting for the others. The round ends when everyone’s done or time runs out.</p>
      </div>
    );
  }
  const feedback = heat ? HEAT[heat] : null;
  const atStart = you.path.length === 1;
  return (
    <div className={`fx ${feedback?.fx ?? ""} w-full rounded-card border-2 border-accent-2 bg-paper-2 px-6 py-5 short:py-3 tall:py-8`}>
      <div className="flex items-start justify-between gap-4">
        <h2 className="max-w-none min-w-0 text-2xl sm:text-4xl lg:text-5xl short:text-2xl short:sm:text-2xl short:lg:text-3xl">{at.name}</h2>
        {feedback && (
          <p aria-hidden="true" className={`display fx-word shrink-0 pt-1 text-xl sm:text-2xl lg:text-3xl short:lg:text-2xl ${feedback.tone}`}>
            {feedback.word}
          </p>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-3 short:mt-2">
        <KindBadge kind={at.kind} />
        <span className="text-sm text-ink-2">
          {atStart ? "Your start." : <>Arrived by <strong className="text-ink">{relsPhrase(you.links.at(-1))}</strong>.</>}{" "}
          {you.hint ? (
            <>
              <strong className="text-ink">
                {you.hint.away === null ? "More than 6 hops" : `${you.hint.away} hop${you.hint.away === 1 ? "" : "s"}`}
              </strong>{" "}
              from <strong className="text-accent">{target.name}</strong>.
            </>
          ) : (
            <>
              Heading for <strong className="text-accent">{target.name}</strong>.
            </>
          )}
        </span>
        <span className="ml-auto flex flex-wrap gap-3">
          {timeUp ? (
            <strong className="text-lg text-accent">Time’s up.</strong>
          ) : (
            <>
              {/* not offered before your first hop (you're exactly par away) or with nothing to undo: say so instead */}
              {you.hops === 0 && <span className="text-sm text-muted">Hint and undo open after your first hop.</span>}
              {you.hops > 0 && (
                <Button size="sm" onClick={onHint} disabled={!canHint} title="Shows how many hops you are from the target. Costs 20 points.">
                  {you.hint ? "Hint used" : "Hint (−20)"}
                </Button>
              )}
              {you.path.length > 1 && (
                <Button size="sm" onClick={onUndo} disabled={!canUndo} title="Goes back one hop. It counts as a hop.">
                  Undo last hop
                </Button>
              )}
            </>
          )}
        </span>
      </div>
    </div>
  );
}

/** Twelve squares thrown out from the card's middle when you arrive. */
function Confetti() {
  return (
    <span aria-hidden="true" className="confetti">
      {Array.from({ length: 12 }, (_, i) => {
        const a = (i / 12) * Math.PI * 2;
        const r = 120 + (i % 3) * 40;
        const style = { "--dx": `${Math.round(Math.cos(a) * r * 1.6)}px`, "--dy": `${Math.round(Math.sin(a) * r)}px` } as CSSProperties;
        return <i key={i} style={style} />;
      })}
    </span>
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

const HEAT_LABEL = ["cold", "cool", "cool", "warm", "hot", "finished"];

/** Same as the server's heatLevel(): before a player's first step they stand `par` hops away. */
const startHeat = (par: number) => Math.max(0, Math.min(4, 5 - par));

/** Five cells, cold to ember, lit up to the level (0 to 5). Never a number. */
function HeatBar({ level }: { level: number }) {
  return (
    <span role="img" aria-label={`Heat: ${HEAT_LABEL[level] ?? "cold"}`} className="heat mt-1.5">
      {[0, 1, 2, 3, 4].map((i) => (
        <i key={i} className={i < level ? "on" : undefined} />
      ))}
    </span>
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
                {/* how close the others are, as a bar only. Not on your own row: it would give away your distance. */}
                {!me && <HeatBar level={state.positions[p.id]?.heat ?? startHeat(round.par)} />}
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
      {players.length > 1 && (
        <p className="mt-3 border-t border-rule pt-2 text-xs text-muted">Everyone sees where the others are, never their route.</p>
      )}
    </Well>
  );
}
