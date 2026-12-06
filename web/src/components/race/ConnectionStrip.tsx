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
  /** ids already on your route */
  visited: Set<string>;
  disabled: boolean;
  onMove(id: string): void;
  onError(text: string): void;
}

/** Bottom strip: search + horizontally scrolling neighbour cards. Search covers ALL neighbours (REST). */
export function ConnectionStrip({ at, target, top, visited, disabled, onMove, onError }: Props) {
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
    <section aria-label="Connections" className="shrink-0 border-t border-line bg-deep/80 px-4 pb-2 pt-2.5 sm:px-6">
      {/* one line from sm up (the note truncates), so the strip's height never changes */}
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 sm:flex-nowrap">
        <h2 className="shrink-0 font-display text-lg font-bold">Where next?</h2>
        <span className="min-w-0 flex-1 truncate text-sm text-muted">
          {searching
            ? loading && !found
              ? "Searching…"
              : `${list.length} match${list.length === 1 ? "" : "es"} for "${dq}"`
            : `${top.length} best-known connections. Search to see all.`}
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
          placeholder="Search connections…  ( / )"
          autoComplete="off"
          className="w-full rounded-xl border border-line bg-night px-4 py-2 outline-none focus:border-lime sm:w-72 sm:shrink-0"
        />
      </div>

      <div ref={strip} className="scroll-thin flex snap-x gap-3 overflow-x-auto pb-2 pt-1">
        {list.length === 0 && (
          <p className="py-6 text-muted">{searching ? "No connection by that name. Try fewer letters." : "No connections from here."}</p>
        )}
        {list.map((n) => {
          const isTarget = n.id === target.id;
          return (
            <button
              key={n.id}
              type="button"
              disabled={disabled}
              onClick={() => onMove(n.id)}
              className={`group flex w-48 shrink-0 snap-start flex-col gap-1.5 rounded-2xl border p-3 text-left transition-all
                ${isTarget ? "border-pink bg-[#2A1E4A] shadow-[0_0_30px_-8px_#FF6FA8]" : "border-line bg-card2 hover:-translate-y-0.5 hover:border-lime"}
                disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0`}
            >
              <span className="flex items-center justify-between gap-2">
                <KindBadge kind={n.kind} />
                {isTarget ? (
                  <span className="rounded-full bg-pink px-2 py-0.5 text-[11px] font-bold text-night">TARGET</span>
                ) : visited.has(n.id) ? (
                  <span className="text-[11px] text-muted">visited</span>
                ) : null}
              </span>
              <strong className="line-clamp-2 min-h-[2.5em] leading-tight">{n.name}</strong>
              <span className="truncate font-mono text-[11px] uppercase tracking-wide text-sky">{relsPhrase(n.rels)}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
