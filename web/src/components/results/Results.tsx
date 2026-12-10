// Round results, on screen for the 10 s between rounds: every route on one graph against the shortest one,
// the points per player, and the Cypher query Relate ran to find the shortest route.
import { useMemo } from "react";
import { useGame } from "../../game";
import { useNow } from "../../hooks";
import { secondsUntil } from "../../state";
import { relsPhrase } from "../../rels";
import { Swatch } from "../ui";
import { RouteGraph, type DrawnRoute } from "./RouteGraph";
import { RouteText, ScoreBar, ScoreWords, ScreenBar, whoIs } from "./parts";

export default function Results() {
  const { state } = useGame();
  const end = state.lastEnd!;
  const room = state.room!;
  const meId = state.me!.playerId;
  const now = useNow(250);
  const left = secondsUntil(end.nextAt, state.endOffset, now);
  const last = end.round >= end.totalRounds;

  const ids = end.shortest.ids;
  const startId = ids[0]!;
  const targetId = ids[ids.length - 1]!;
  const names = useMemo(() => Object.fromEntries(Object.values(end.nodes).map((n) => [n.id, n.name])), [end.nodes]);
  const link = (a: string, b: string) => end.links?.[`${a}|${b}`];

  // players this round, best first (points, then fewer hops); the game total comes from the room
  const rows = Object.entries(end.scores)
    .map(([id, s]) => ({ who: whoIs(id, room.players, meId), s, route: end.routes[id] ?? [], walk: end.walks?.[id] ?? end.routes[id] ?? [], game: room.players.find((p) => p.id === id)?.score }))
    .sort((a, b) => b.s.total - a.s.total || Number(b.s.finished) - Number(a.s.finished) || a.s.hops - b.s.hops);

  const drawn: DrawnRoute[] = useMemo(
    () => [
      { key: "shortest", ids, color: "var(--color-accent)", shortest: true },
      // others first, you last, so your line sits on top
      ...rows
        .filter((r) => r.walk.length > 1)
        .sort((a, b) => Number(a.who.me) - Number(b.who.me))
        .map((r) => ({ key: r.who.id, ids: r.route, walk: r.walk, color: r.who.color })),
    ],
    // the routes only change with the round
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [end],
  );

  const top = rows[0];
  // alone: about your run, not about winning
  const solo = room.players.length <= 1 && rows.length === 1;
  const headline = !top
    ? `Round ${end.round}`
    : solo
      ? top.s.finished
        ? top.s.hops === top.s.par
          ? "Matched par"
          : `Made it in ${top.s.hops} hops`
        : "Out of time"
      : !rows.some((r) => r.s.finished)
      ? "Nobody made it"
      : top.who.me
        ? `You take round ${end.round}`
        : `${top.who.name} takes round ${end.round}`;
  const watched = !end.scores[meId];
  // hops taken that aren't on the route as it ended: wrong turns and the undos back (dashed in the graph)
  const offRoute = (r: { s: { hops: number }; route: string[] }) => Math.max(0, r.s.hops - Math.max(0, r.route.length - 1));
  const anyOff = rows.some((r) => offRoute(r) > 0);

  return (
    <div className="flex min-h-full flex-col">
      <ScreenBar
        code={room.code}
        right={
          <>
            Round {end.round} of {end.totalRounds}
            <span role="timer" className="block font-normal text-muted">
              {last ? "Final standings in" : "Next round in"} <strong className="text-accent-2 tabular-nums">{left}</strong> s
            </span>
          </>
        }
      />

      {/* the shortest route as a score line: the answer to the round */}
      <section aria-label="Shortest route" className="crt flex flex-wrap items-center gap-x-5 gap-y-2 border-b-2 border-rule bg-paper-2 px-4 py-2 sm:px-6">
        <span className="w-full shrink-0 text-xs font-bold text-muted sm:w-auto">shortest route</span>
        {/* full width on phones (the stops wrap), par after it */}
        <ol className="flex min-w-0 flex-1 basis-full flex-wrap items-center gap-2 py-1 sm:basis-0">
          {ids.map((id, i) => (
            <li key={id} className="flex items-center gap-2">
              {i > 0 && <span className="text-xs font-bold text-ink-2">{relsPhrase(link(ids[i - 1]!, id))}</span>}
              <span
                className={`rounded-card border-2 px-2.5 py-1 text-sm font-black whitespace-nowrap ${
                  i === ids.length - 1 ? "border-ink bg-accent text-accent-ink" : i === 0 ? "border-accent-2" : "border-accent"
                }`}
              >
                {names[id] ?? id}
              </span>
            </li>
          ))}
        </ol>
        <div className="flex shrink-0 items-end gap-2 sm:border-l-2 sm:border-rule sm:pl-5">
          <span className="text-figure leading-none font-black tabular-nums text-accent">{end.shortest.len}</span>
          <span className="pb-0.5 text-sm font-bold">par</span>
        </div>
      </section>

      <main className="mx-auto grid w-full max-w-[1440px] flex-1 grid-cols-[minmax(0,1fr)] gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        {/* below lg this wrapper dissolves (contents), so "This round" can sit right under the headline */}
        <div className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-6">
          <h1 className="display split order-1 text-display lg:order-none">{headline}</h1>

          <section aria-labelledby="graph-head" className="well order-3 flex flex-col lg:order-none">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b-2 border-rule px-4 py-3">
              <h2 id="graph-head" className="text-lg">
                Every route this round
              </h2>
              <ul aria-label="Key" className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-2">
                <li className="flex items-center gap-2">
                  <span aria-hidden="true" className="h-1.5 w-6 bg-accent" />
                  Shortest
                </li>
                {anyOff && (
                  <li className="flex items-center gap-2">
                    <span aria-hidden="true" className="w-6 border-t-2 border-dashed border-ink-2" />
                    Wrong turns and undos
                  </li>
                )}
                {drawn.slice(1).map((r) => {
                  const w = rows.find((x) => x.who.id === r.key)!.who;
                  return (
                    <li key={r.key} className="flex items-center gap-2">
                      <span aria-hidden="true" className="h-1 w-6" style={{ background: r.color }} />
                      {w.name}
                    </li>
                  );
                })}
              </ul>
            </div>
            <div className="h-72 sm:h-96 lg:h-[26rem]">
              <RouteGraph
                routes={drawn}
                nodes={end.nodes}
                startId={startId}
                targetId={targetId}
                label={`Route graph from ${names[startId]} to ${names[targetId]}. The routes are written out under each player.`}
              />
            </div>
          </section>

          <section aria-labelledby="cypher-head" className="well order-4 flex flex-col gap-3 p-4 sm:p-5 lg:order-none">
            <h2 id="cypher-head" className="text-lg">
              How Relate found the shortest route
            </h2>
            <pre className="scroll-thin overflow-x-auto rounded-card border-2 border-rule bg-paper p-3 font-code text-sm leading-relaxed text-ink">
              <code>{end.cypher}</code>
            </pre>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 font-code text-sm">
              <dt className="text-accent-2">$from</dt>
              <dd className="min-w-0">
                "{startId}" <span className="text-muted">{names[startId]}</span>
              </dd>
              <dt className="text-accent-2">$to</dt>
              <dd className="min-w-0">
                "{targetId}" <span className="text-muted">{names[targetId]}</span>
              </dd>
            </dl>
            <p className="text-sm text-ink-2">
              It returned a route of {end.shortest.len} hops: that’s par. The same query, run after every hop, tells you hotter or
              colder. The graph comes from Wikidata and lives in one Relate file, data/six-degrees.rl, which the game server opens read-only.
            </p>
          </section>
        </div>

        <section aria-labelledby="round-head" className="well order-2 flex min-w-0 flex-col self-start lg:order-none">
          <div className="border-b-2 border-rule px-4 py-3">
            <h2 id="round-head" className="text-lg">
              This round
            </h2>
          </div>
          {watched && <p className="border-b border-rule px-4 py-3 text-sm text-ink-2">You watched this round. You play from the next one.</p>}
          {rows.length === 0 ? (
            <p className="px-4 py-6 text-ink-2">Nobody played this round.</p>
          ) : (
            <ol>
              {rows.map(({ who, s, route, game }, i) => (
                <li key={who.id} className={`flex flex-col gap-2 border-b border-rule px-4 py-4 last:border-b-0 ${who.me ? "bg-paper-3" : ""}`}>
                  <div className="flex items-center gap-3">
                    {!solo && <span className="w-5 shrink-0 text-sm font-black text-muted tabular-nums">{i + 1}</span>}
                    <Swatch name={who.initial} color={who.color} size={28} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-black">{who.name}</p>
                      <p className="text-sm text-ink-2">
                        {s.finished ? "Made it" : "Didn’t make it"}, {s.hops} {s.hops === 1 ? "hop" : "hops"} taken
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-3xl leading-none font-black tabular-nums" style={{ color: who.color }}>
                        {s.total}
                      </p>
                      {game !== undefined && <p className="text-xs text-muted">{game} this game</p>}
                    </div>
                  </div>
                  <ScoreBar s={s} />
                  <ScoreWords s={s} />
                  {route.length > 1 ? (
                    <details className="group text-sm">
                      <summary className="link cursor-pointer font-bold">Route</summary>
                      <RouteText ids={route} names={names} link={link} className="mt-2" />
                      {offRoute({ s, route }) > 0 && (
                        <p className="mt-1 text-muted">
                          Plus {offRoute({ s, route })} {offRoute({ s, route }) === 1 ? "hop" : "hops"} on wrong turns and undos, dashed in the graph.
                        </p>
                      )}
                    </details>
                  ) : (
                    <p className="text-sm text-muted">{s.hops > 0 ? `Ended back at the start after ${s.hops} hops.` : "Didn’t leave the start."}</p>
                  )}
                </li>
              ))}
            </ol>
          )}
          <p className="border-t-2 border-rule px-4 py-3 text-xs text-muted">
            Points out of 300: finish, par and speed. Hints and hops over par are cut off the end, in orange.
          </p>
        </section>
      </main>
    </div>
  );
}
