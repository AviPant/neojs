// Explore mode: pick any two entities and see how the graph connects them: the shortest route as a chain, every
// other shortest route (allShortestPaths), the route graph and the Cypher that found them. No game, no second player.
// The URL carries the pair (/explore?from=Q…&to=Q…), so a result can be shared.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import type { Entity, ExploreResult, NeighbourRel } from "@sdr/shared/types";
import { navigate } from "../../nav";
import { relsPhrase } from "../../rels";
import { RouteGraph, type DrawnRoute } from "../results/RouteGraph";
import { RouteText } from "../results/parts";
import { Brand, Button } from "../ui";
import { EntityPicker } from "./EntityPicker";

/** Real routes from the graph, checked when they were added (see README). */
const EXAMPLES = [
  {
    from: { id: "Q843949", name: "Lagaan" },
    to: { id: "Q2508461", name: "Zaheer Khan" },
  },
  {
    from: { id: "Q8873", name: "Satyajit Ray" },
    to: { id: "Q983454", name: "Mansoor Ali Khan Pataudi" },
  },
  {
    from: { id: "Q9557", name: "Aamir Khan" },
    to: { id: "Q213854", name: "Virat Kohli" },
  },
];

/** Alternative routes beyond the first get a lane each in the graph, up to this many (all of them are listed). */
const GRAPH_LANES = 6;

type Status = { kind: "idle" } | { kind: "loading" } | { kind: "error"; text: string } | { kind: "done"; result: ExploreResult };

const fromUrl = () => {
  const p = new URLSearchParams(window.location.search);
  return { from: p.get("from"), to: p.get("to") };
};

export default function Explore() {
  const [from, setFrom] = useState<Entity | null>(null);
  const [to, setTo] = useState<Entity | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [surprising, setSurprising] = useState(false);

  const run = useCallback(async (a: string, b: string, push: boolean) => {
    if (a === b) {
      setStatus({ kind: "error", text: "Pick two different names." });
      return;
    }
    const url = `/explore?from=${encodeURIComponent(a)}&to=${encodeURIComponent(b)}`;
    if (push) window.history.pushState(null, "", url);
    setStatus({ kind: "loading" });
    try {
      const res = await fetch(`/api/path?from=${encodeURIComponent(a)}&to=${encodeURIComponent(b)}`);
      if (res.status === 404)
        return setStatus({
          kind: "error",
          text: "One of those isn’t in the graph.",
        });
      if (!res.ok)
        return setStatus({
          kind: "error",
          text: "Something went wrong. Try again.",
        });
      const result = (await res.json()) as ExploreResult;
      setFrom(result.from);
      setTo(result.to);
      setStatus({ kind: "done", result });
    } catch {
      setStatus({
        kind: "error",
        text: "Can’t reach the server. Is it running?",
      });
    }
  }, []);

  // a shared link (or Back/Forward) opens straight to its pair
  useEffect(() => {
    const load = () => {
      const { from: a, to: b } = fromUrl();
      if (a && b) void run(a, b, false);
      else setStatus({ kind: "idle" });
    };
    load();
    window.addEventListener("popstate", load);
    return () => window.removeEventListener("popstate", load);
  }, [run]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (from && to) void run(from.id, to.id, true);
  };

  const surprise = async () => {
    setSurprising(true);
    try {
      const r = await fetch("/api/random-pair");
      if (r.ok) {
        const p = (await r.json()) as { from: Entity; to: Entity };
        setFrom(p.from);
        setTo(p.to);
        await run(p.from.id, p.to.id, true);
      } else
        setStatus({
          kind: "error",
          text: "No pair found this time. Try again.",
        });
    } finally {
      setSurprising(false);
    }
  };

  return (
    <div className="flex min-h-full flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-rule px-4 py-3 sm:px-8">
        <a
          href="/"
          className="rounded-card"
          onClick={(e) => {
            e.preventDefault();
            navigate("/");
          }}
        >
          <Brand />
        </a>
        <a
          href="/"
          className="link text-sm font-bold"
          onClick={(e) => {
            e.preventDefault();
            navigate("/");
          }}
        >
          Play the game
        </a>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-4 py-8 sm:px-8">
        <div className="flex flex-col gap-3">
          <h1 className="display split text-4xl">How are they connected?</h1>
          <p className="max-w-[60ch] text-lg text-ink-2">
            Pick any two names from the graph. Relate finds the shortest route between them, and every other route just as short.
          </p>
        </div>

        <div className="flex flex-col gap-3">
          <form onSubmit={submit} className="well flex flex-col gap-5 p-5 sm:p-6">
            <div className="grid items-end gap-4 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
              <EntityPicker label="From" value={from} onChange={setFrom} placeholder="Shah Rukh Khan" autoFocus={!fromUrl().from} />
              <Button
                size="sm"
                className="min-h-11 justify-self-start md:mb-0"
                aria-label="Swap from and to"
                title="Swap"
                onClick={() => {
                  setFrom(to);
                  setTo(from);
                }}
                disabled={!from && !to}
              >
                Swap
              </Button>
              <EntityPicker label="To" value={to} onChange={setTo} placeholder="Satyajit Ray" />
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <Button type="submit" variant="primary" className="min-h-11" disabled={!from || !to || status.kind === "loading"}>
                {status.kind === "loading" ? "Finding…" : "Show the route"}
              </Button>
              <Button className="min-h-11" onClick={() => void surprise()} disabled={surprising || status.kind === "loading"}>
                {surprising ? "Picking…" : "Surprise me"}
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-rule pt-4 text-sm">
              <span className="font-bold text-ink-2">Try</span>
              {EXAMPLES.map((x) => (
                <a
                  key={x.from.id + x.to.id}
                  href={`/explore?from=${x.from.id}&to=${x.to.id}`}
                  className="link"
                  onClick={(e) => {
                    e.preventDefault();
                    void run(x.from.id, x.to.id, true);
                  }}
                >
                  {x.from.name} to {x.to.name}
                </a>
              ))}
            </div>
          </form>

          <div aria-live="polite">
            {status.kind === "error" && <p className="font-bold text-error">{status.text}</p>}
            {status.kind === "loading" && <p className="text-ink-2">Asking Relate…</p>}
          </div>
        </div>
        {status.kind === "done" && <Answer key={`${status.result.from.id}|${status.result.to.id}`} result={status.result} />}
      </main>

      <footer className="border-t-2 border-rule px-4 py-4 text-sm text-muted sm:px-8">Data from Wikidata (CC0). Graph queries by Relate.</footer>
    </div>
  );
}

function Answer({ result: r }: { result: ExploreResult }) {
  const names = useMemo(() => Object.fromEntries(Object.values(r.nodes).map((n) => [n.id, n.name])), [r.nodes]);
  const link = (a: string, b: string) => r.links[`${a}|${b}`];
  const first = r.paths[0];
  // a route picked out in the graph: hover or keyboard focus previews it, a click pins it, a second click clears it
  const [pinned, setPinned] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const active = hover ?? pinned;
  const pick = (key: string) => ({
    type: "button" as const,
    "aria-pressed": pinned === key,
    onMouseEnter: () => setHover(key),
    onMouseLeave: () => setHover(null),
    onFocus: () => setHover(key),
    onBlur: () => setHover(null),
    onClick: () => {
      setPinned((p) => (p === key ? null : key));
      setHover(null); // the pointer or focus is still on it: let the click speak for itself
    },
  });

  const drawn: DrawnRoute[] = useMemo(
    () =>
      r.paths.slice(0, GRAPH_LANES + 1).map((ids, i) =>
        i === 0
          ? {
              key: "route-1",
              ids,
              color: "var(--color-accent)",
              shortest: true,
            }
          : { key: `route-${i + 1}`, ids, color: `var(--color-p${i})` },
      ),
    [r.paths],
  );

  if (r.len === null || !first) {
    return (
      <section className="well p-6">
        <h2 className="text-xl">No route within 6 hops</h2>
        <p className="mt-2 text-ink-2">
          {r.from.name} and {r.to.name} aren’t connected in this graph, or only by a route longer than 6 hops.
        </p>
      </section>
    );
  }

  const count = r.more ? `${r.paths.length}+` : String(r.paths.length);
  return (
    <div className="flex flex-col gap-6">
      {/* the answer as a score line: the shortest route */}
      <section aria-label="Shortest route" className="well crt flex flex-col gap-4 p-5">
        <ol className="flex flex-wrap items-center gap-x-2 gap-y-3">
          {first.map((id, i) => (
            <li key={id} className="flex items-center gap-2">
              {i > 0 && <span className="text-sm font-bold text-ink-2">{relsPhrase(link(first[i - 1]!, id))}</span>}
              <span
                className={`rounded-card border-2 px-2.5 py-1 font-bold whitespace-nowrap ${
                  i === 0 ? "border-accent-2" : i === first.length - 1 ? "border-ink bg-accent text-accent-ink" : "border-accent"
                }`}
              >
                {names[id] ?? id}
              </span>
            </li>
          ))}
        </ol>
        <p className="flex flex-wrap items-end gap-x-3 gap-y-1">
          <span className="text-figure leading-none font-black tabular-nums text-accent">{r.len}</span>
          <span className="pb-0.5 font-bold">{r.len === 1 ? "hop" : "hops"}</span>
          <span className="pb-0.5 text-ink-2">
            {r.paths.length === 1 ? "and this is the only shortest route." : `and ${count} shortest routes in all.`}
          </span>
        </p>
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <section aria-labelledby="ex-graph" className="well flex min-w-0 flex-col">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b-2 border-rule px-4 py-3">
            <h2 id="ex-graph" className="text-lg">
              {r.paths.length === 1 ? "The route" : "Every shortest route"}
            </h2>
            {drawn.length > 1 && (
              <ul aria-label="Key: pick a route to highlight it" className="flex flex-wrap gap-x-1 gap-y-1 text-sm">
                {drawn.map((d, i) => (
                  <li key={d.key}>
                    <button
                      {...pick(d.key)}
                      className={`route-pick flex items-center gap-2 rounded-card px-1.5 py-0.5 ${active === d.key ? "is-on" : active ? "is-off" : ""}`}
                    >
                      <span aria-hidden="true" className={i === 0 ? "h-1.5 w-6" : "h-1 w-6"} style={{ background: d.color }} />
                      Route {i + 1}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="h-72 sm:h-96">
            <RouteGraph
              routes={drawn}
              nodes={r.nodes}
              startId={r.from.id}
              targetId={r.to.id}
              highlight={active}
              label={`Route graph from ${r.from.name} to ${r.to.name}. Every route is written out in the list beside it.`}
            />
          </div>
          {r.paths.length > drawn.length && (
            <p className="border-t border-rule px-4 py-2 text-xs text-muted">
              The graph shows the first {drawn.length} routes; the list has all {count}.
            </p>
          )}
        </section>

        <section aria-labelledby="ex-list" className="well flex min-w-0 flex-col">
          <div className="border-b-2 border-rule px-4 py-3">
            <h2 id="ex-list" className="text-lg">
              {r.paths.length === 1 ? "Written out" : `${count} routes of ${r.len} hops`}
            </h2>
            {drawn.length > 1 && <p className="mt-1 text-sm text-ink-2">Point at a route, or select it, to pick it out in the graph.</p>}
          </div>
          <ol className="scroll-thin max-h-[26rem] overflow-y-auto">
            {r.paths.map((ids, i) => {
              const d = drawn.length > 1 ? drawn[i] : undefined;
              const number = <span className="w-5 shrink-0 text-sm font-black text-muted tabular-nums">{i + 1}</span>;
              return (
                <li key={ids.join("|")} className="border-b border-rule last:border-b-0">
                  {d ? (
                    // a route that is drawn in the graph: pick it out there
                    <button
                      {...pick(d.key)}
                      className={`route-pick flex w-full gap-3 px-4 py-3 text-left ${active === d.key ? "is-on" : active ? "is-off" : ""}`}
                    >
                      {number}
                      <span aria-hidden="true" className="mt-2 h-1 w-4 shrink-0" style={{ background: d.color }} />
                      <RouteInline ids={ids} names={names} link={link} />
                    </button>
                  ) : (
                    <div className="flex gap-3 px-4 py-3">
                      {number}
                      <RouteText ids={ids} names={names} link={link} />
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          {r.more && <p className="border-t border-rule px-4 py-2 text-xs text-muted">There are more; the first 25 are shown.</p>}
        </section>
      </div>

      <section aria-labelledby="ex-cypher" className="well flex flex-col gap-3 p-4 sm:p-5">
        <h2 id="ex-cypher" className="text-lg">
          The Cypher that found them
        </h2>
        <pre className="scroll-thin overflow-x-auto rounded-card border-2 border-rule bg-paper p-3 font-code text-sm leading-relaxed text-ink">
          <code>{r.cypher.shortest}</code>
        </pre>
        {r.paths.length > 1 && (
          <pre className="scroll-thin overflow-x-auto rounded-card border-2 border-rule bg-paper p-3 font-code text-sm leading-relaxed text-ink">
            <code>{r.cypher.all}</code>
          </pre>
        )}
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 font-code text-sm">
          <dt className="text-accent-2">$from</dt>
          <dd className="min-w-0">
            "{r.from.id}" <span className="text-muted">{r.from.name}</span>
          </dd>
          <dt className="text-accent-2">$to</dt>
          <dd className="min-w-0">
            "{r.to.id}" <span className="text-muted">{r.to.name}</span>
          </dd>
          {r.paths.length > 1 && (
            <>
              <dt className="text-accent-2">$limit</dt>
              <dd>26</dd>
            </>
          )}
        </dl>
        <p className="text-sm text-ink-2">
          Relate answered in {r.ms.shortest} ms
          {r.paths.length > 1 ? ` and ${r.ms.all} ms` : ""}, from data/six-degrees.rl, opened read-only.
        </p>
      </section>
    </div>
  );
}

/** A route as one line of text, made of spans so it can sit inside a button (RouteText is a list). */
function RouteInline({
  ids,
  names,
  link,
}: {
  ids: string[];
  names: Record<string, string>;
  link: (a: string, b: string) => NeighbourRel[] | undefined;
}) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-sm">
      {ids.map((id, i) => (
        <span key={`${id}-${i}`} className="flex items-center gap-1.5">
          {i > 0 && <span className="text-xs font-bold text-muted">{relsPhrase(link(ids[i - 1]!, id))}</span>}
          <span className="font-bold text-ink">{names[id] ?? id}</span>
        </span>
      ))}
    </span>
  );
}
