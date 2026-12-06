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

/** Corner map of the route so far; expands with labels on hover or keyboard focus. */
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

  const label = `Route so far: ${path.map((p) => p.name).join(" → ")}${finished ? "" : `, then on to ${target.name}`}`;

  return (
    <div
      tabIndex={0}
      role="img"
      aria-label={label}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      className="overflow-hidden rounded-2xl border border-line bg-deep/95 shadow-xl shadow-black/40 backdrop-blur transition-[width,height] duration-200"
      style={{ width: size.w, height: size.h + 28 }}
    >
      <p className="px-3 pt-2 text-[11px] tracking-widest text-muted">ROUTE SO FAR{open ? "" : " · hover to expand"}</p>
      <svg width={size.w} height={size.h} aria-hidden="true">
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
                stroke={toTarget ? "#4A5596" : "#C6F432"}
                strokeWidth={open ? 2.5 : 2}
                strokeDasharray={toTarget ? "5 5" : undefined}
              />
              {open && !toTarget && (
                <text
                  x={(a.x + p.x) / 2}
                  y={(a.y + p.y) / 2 - 8}
                  textAnchor="middle"
                  fill="#C6F432"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {relsPhrase(links[i]).toUpperCase().slice(0, 22)}
                </text>
              )}
            </g>
          );
        })}
        {pts.map((p, i) => {
          const isTarget = !finished && i === n - 1;
          const isHere = i === path.length - 1;
          const fill = isHere ? "#C6F432" : "#0D1330";
          const stroke = isTarget ? "#FF6FA8" : "#C6F432";
          return (
            <g key={`n${i}`}>
              <circle cx={p.x} cy={p.y} r={open ? 9 : 6} fill={fill} stroke={stroke} strokeWidth="2.5" />
              {open && (
                <text
                  x={p.x}
                  y={p.y + (i % 2 === 0 ? -16 : 26)}
                  textAnchor="middle"
                  fill={isTarget ? "#FF6FA8" : "#EEF0FA"}
                  fontSize="12"
                  fontWeight={isHere || isTarget ? 700 : 500}
                  fontFamily="Inter, sans-serif"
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
