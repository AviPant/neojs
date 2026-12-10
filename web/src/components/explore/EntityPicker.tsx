// A search box with suggestions (an ARIA combobox): type two letters, pick an entity with the mouse or the arrow keys.
import { useEffect, useId, useRef, useState } from "react";
import type { Entity } from "@sdr/shared/types";
import { useDebounced } from "../../hooks";

interface Props {
  label: string;
  value: Entity | null;
  onChange: (e: Entity | null) => void;
  placeholder: string;
  autoFocus?: boolean;
}

export function EntityPicker({ label, value, onChange, placeholder, autoFocus }: Props) {
  const id = useId();
  const listId = `${id}-list`;
  const [text, setText] = useState(value?.name ?? "");
  const [open, setOpen] = useState(false);
  const [hits, setHits] = useState<Entity[]>([]);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const typed = useRef(false);
  // set while typing clears the chosen value: that change came from here, so keep what was typed
  const clearedByTyping = useRef(false);
  const q = useDebounced(text.trim(), 150);

  // the parent changed the value (swap, surprise me, a shared link): show its name
  useEffect(() => {
    if (clearedByTyping.current) {
      clearedByTyping.current = false;
      return;
    }
    typed.current = false;
    setText(value?.name ?? "");
  }, [value]);

  useEffect(() => {
    if (!typed.current || q.length < 2) {
      setHits([]);
      return;
    }
    const ctl = new AbortController();
    setLoading(true);
    fetch(`/api/search?q=${encodeURIComponent(q)}&limit=8`, { signal: ctl.signal })
      .then((r) => (r.ok ? r.json() : { results: [] }))
      .then((b: { results: Entity[] }) => {
        setHits(b.results);
        setActive(0);
        setLoading(false);
      })
      .catch(() => {});
    return () => ctl.abort();
  }, [q]);

  const pick = (e: Entity) => {
    onChange(e);
    setOpen(false);
  };

  const showList = open && typed.current && q.length >= 2;

  return (
    <div className="relative flex min-w-0 flex-col gap-2">
      <label htmlFor={id} className="text-sm font-bold">
        {label}
      </label>
      <input
        id={id}
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && hits[active] ? `${id}-opt-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        value={text}
        placeholder={placeholder}
        className="field min-h-11 w-full text-lg"
        onChange={(e) => {
          typed.current = true;
          setText(e.target.value);
          setOpen(true);
          if (value) {
            clearedByTyping.current = true;
            onChange(null);
          }
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && hits.length) {
            e.preventDefault();
            setOpen(true);
            setActive((a) => (a + 1) % hits.length);
          } else if (e.key === "ArrowUp" && hits.length) {
            e.preventDefault();
            setActive((a) => (a - 1 + hits.length) % hits.length);
          } else if (e.key === "Enter" && showList && hits[active]) {
            e.preventDefault();
            pick(hits[active]!);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
      />
      {showList && (
        <ul
          id={listId}
          role="listbox"
          aria-label={`${label} suggestions`}
          className="scroll-thin absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-card border-2 border-ink bg-paper-3 shadow-card"
        >
          {hits.length === 0 ? (
            <li className="px-3 py-2 text-sm text-muted">{loading ? "Searching…" : "No matches in the graph."}</li>
          ) : (
            hits.map((h, i) => (
              <li
                key={h.id}
                id={`${id}-opt-${i}`}
                role="option"
                aria-selected={i === active}
                // mousedown, not click: it fires before the input's blur closes the list
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(h);
                }}
                onMouseEnter={() => setActive(i)}
                className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2 ${i === active ? "bg-accent-2 text-accent-ink" : ""}`}
              >
                <span className="min-w-0 truncate font-bold">{h.name}</span>
                {/* the year tells apart films with the same title (Don 1978, Don 2006) */}
                <span className="tag shrink-0">
                  {h.kind}
                  {h.year ? ` ${h.year}` : ""}
                </span>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
