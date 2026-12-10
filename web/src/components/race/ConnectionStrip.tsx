import { useEffect, useRef, useState } from "react";
import type { Entity, Neighbour } from "@sdr/shared/types";
import { useDebounced } from "../../hooks";
import { relsPhrase } from "../../rels";
import { KindBadge } from "../ui";

interface Props {
  at: Entity;
  target: Entity;
  /** top neighbours from round:you */
  top: Neighbour[];
  /** true if there are more connections than `top` holds */
  more: boolean;
  /** ids already on your route */
  visited: Set<string>;
  disabled: boolean;
  onMove(id: string): void;
  onError(text: string): void;
}

/** Bottom strip: search + horizontally scrolling neighbour cards. Search covers ALL neighbours (REST). */
export function ConnectionStrip({ at, target, top, more, visited, disabled, onMove, onError }: Props) {
  const [q, setQ] = useState("");
  const dq = useDebounced(q.trim(), 200);
  const [found, setFound] = useState<Neighbour[] | null>(null);
  const [loading, setLoading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const strip = useRef<HTMLDivElement>(null);

  // New position: clear the search and scroll back to the start.
  useEffect(() => {
    setQ("");
    setFound(null);
    strip.current?.scrollTo({ left: 0 });
  }, [at.id]);

  useEffect(() => {
    if (!dq) {
      setFound(null);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    fetch(`/api/node/${encodeURIComponent(at.id)}/neighbours?q=${encodeURIComponent(dq)}&limit=60`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((body: { neighbours: Neighbour[] }) => setFound(body.neighbours))
      .catch((e: Error) => {
        if (e.name !== "AbortError") onError("Search isn't working right now.");
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [dq, at.id, onError]);

  // "/" jumps to the search box (unless you're already typing somewhere).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key === "/" && t?.tagName !== "INPUT" && t?.tagName !== "TEXTAREA") {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const list = dq && found ? found : top;
  const searching = dq !== "";

  return (
    <section aria-label="Connections" className="shrink-0 border-t-2 border-rule bg-paper-2 px-4 pb-1 pt-2.5 sm:px-6">
      {/* one line from sm up (the note truncates), so the strip's height never changes */}
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 sm:flex-nowrap">
        <h2 className="shrink-0 text-lg">Where next?</h2>
        <span className="min-w-0 flex-1 truncate text-sm text-ink-2" role="status">
          {searching
            ? loading && !found
              ? "Searching…"
              : `${list.length} match${list.length === 1 ? "" : "es"} for “${dq}”`
            : more
              ? <>The {top.length} best-known connections.<span className="hidden sm:inline"> Search to see all.</span></>
              : top.length === 1
                ? "Its only connection."
                : `All ${top.length} connections.`}
        </span>
        <label htmlFor="conn-search" className="sr-only">
          Search all connections of {at.name}
        </label>
        <input
          id="conn-search"
          ref={input}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && list[0] && !disabled) onMove(list[0].id);
            if (e.key === "Escape") setQ("");
          }}
          placeholder="Search connections (press /)"
          autoComplete="off"
          className="field w-full sm:w-72 sm:shrink-0"
        />
      </div>

      {/* room above and beside each tile for the hover lift and its offset shadow */}
      <div ref={strip} className="scroll-thin flex snap-x gap-3 overflow-x-auto px-1 pb-3 pt-1.5">
        {list.length === 0 && (
          <p className="py-6 text-ink-2">{searching ? "No connection by that name. Try fewer letters." : "No connections from here."}</p>
        )}
        {list.map((n) => {
          const isTarget = n.id === target.id;
          return (
            <button
              key={n.id}
              type="button"
              disabled={disabled}
              onClick={() => onMove(n.id)}
              className={`tile flex w-48 shrink-0 snap-start flex-col gap-1.5 p-3 text-left ${isTarget ? "tile--lit" : ""}`}
            >
              <span className="flex items-center justify-between gap-2">
                {isTarget ? <span className="tag border-accent-ink text-accent-ink">{n.kind}</span> : <KindBadge kind={n.kind} />}
                {isTarget ? (
                  <strong className="text-sm">Target</strong>
                ) : visited.has(n.id) ? (
                  <span className="text-xs text-muted">visited</span>
                ) : null}
              </span>
              <strong className="line-clamp-2 leading-tight font-black">{n.name}</strong>
              <span className={`truncate text-xs font-bold ${isTarget ? "text-accent-ink" : "text-ink-2"}`}>{relsPhrase(n.rels)}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
