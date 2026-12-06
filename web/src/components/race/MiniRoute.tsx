import { useState } from "react";
import type { Entity, NeighbourRel } from "@sdr/shared/types";
import { relsPhrase } from "../../rels";

interface Props {
  path: Entity[];
  links: NeighbourRel[][];
  target: Entity;
  finished: boolean;
}

const SMALL = { w: 220, h: 132 };
const BIG = { w: 520, h: 260 };

/** A diagram of your route so far (a real route, drawn as data); opens with labels on hover or keyboard focus. */
export function MiniRoute({ path, links, target, finished }: Props) {
  const [open, setOpen] = useState(false);
  const size = open ? BIG : SMALL;

  // Path nodes left → right on a gentle zigzag; the target sits at the far right.
  const stops = finished ? path : [...path, target];
  const n = stops.length;
  const pad = open ? 60 : 18;
  const pts = stops.map((_, i) => ({
    x: n === 1 ? size.w / 2 : pad + (i * (size.w - 2 * pad)) / (n - 1),
    y: size.h / 2 + (i % 2 === 0 ? -1 : 1) * (open ? 40 : 18) * (i === 0 || i === n - 1 ? 0.3 : 1),
  }));

  const label = `Route so far: ${path.map((p) => p.name).join(" to ")}${finished ? "" : `, then on to ${target.name}`}`;

  return (
    <div
      tabIndex={0}
      role="img"
      aria-label={label}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      className="well overflow-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      style={{ width: size.w, height: size.h + 30 }}
    >
      <p className="px-3 pt-2 text-xs font-bold text-ink-2">Route so far{open ? "" : ", hover to open"}</p>
      <svg width={size.w} height={size.h} aria-hidden="true" className="font-body">
        {pts.slice(1).map((p, i) => {
          const a = pts[i]!;
          const toTarget = !finished && i === n - 2;
          return (
            <g key={`e${i}`}>
              <line
                x1={a.x}
                y1={a.y}
                x2={p.x}
                y2={p.y}
                className={toTarget ? "stroke-rule" : "stroke-accent-2"}
                strokeWidth={open ? 2.5 : 2}
                strokeDasharray={toTarget ? "5 5" : undefined}
              />
              {open && !toTarget && (
                <text x={(a.x + p.x) / 2} y={(a.y + p.y) / 2 - 8} textAnchor="middle" fontSize="11" fontWeight={700} className="fill-ink-2">
                  {relsPhrase(links[i]).slice(0, 24)}
                </text>
              )}
            </g>
          );
        })}
        {pts.map((p, i) => {
          const isTarget = !finished && i === n - 1;
          const isHere = i === path.length - 1;
          const r = open ? 7 : 5;
          return (
            <g key={`n${i}`}>
              <rect
                x={p.x - r}
                y={p.y - r}
                width={r * 2}
                height={r * 2}
                strokeWidth="2.5"
                className={isTarget ? "fill-accent stroke-accent" : isHere ? "fill-accent-2 stroke-accent-2" : "fill-paper stroke-accent-2"}
              />
              {open && (
                <text
                  x={p.x}
                  y={p.y + (i % 2 === 0 ? -16 : 26)}
                  textAnchor="middle"
                  fontSize="12"
                  fontWeight={isHere || isTarget ? 900 : 700}
                  className={isTarget ? "fill-accent" : "fill-ink"}
                >
                  {short(stops[i]!.name)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function short(s: string): string {
  return s.length > 18 ? `${s.slice(0, 17)}…` : s;
}
