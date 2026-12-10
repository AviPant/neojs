// The round's routes on one graph (react-force-graph-2d): the shortest route as a straight ember spine from the
// start (left) to the target (right), every player's route in their colour around it. Drawn on a canvas, so the
// colours are read from the CSS tokens at runtime; the same routes are written out as text beside it.
import { useEffect, useMemo, useRef, useState } from "react";
import ForceGraph2D, { type ForceGraphMethods, type LinkObject, type NodeObject } from "react-force-graph-2d";
import type { Entity } from "@sdr/shared/types";

export interface DrawnRoute {
  key: string;
  ids: string[];
  /** a CSS colour, usually var(--color-…) */
  color: string;
  /** the shortest route: thicker, drawn first, pinned in a straight line */
  shortest?: boolean;
  /** the whole walk, wrong turns and undos included; its hops that aren't on `ids` are drawn dashed */
  walk?: string[];
}

interface GNode {
  id: string;
  name: string;
  role: "start" | "target" | "spine" | "visited";
  /** label above the square (every other stop on the shortest route, so neighbouring names never collide) */
  up: boolean;
  /** room for the label, in graph units: the distance to the next label on the same side of the same row */
  room: number;
}
interface GLink {
  source: string;
  target: string;
  color: string;
  width: number;
  curve: number;
  /** the DrawnRoute this hop belongs to */
  route: string;
  /** a wrong turn, or the undo back from one */
  dash: boolean;
}

/** Turn any CSS colour (oklch tokens included) into rgb() the canvas surely understands, by painting one pixel. */
function resolveColors(values: string[]): Record<string, string> {
  const c = document.createElement("canvas");
  c.width = c.height = 1;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  const out: Record<string, string> = {};
  for (const v of values) {
    // a fresh probe each time, transitions off: the base styles ease colour changes, so a reused probe
    // would still report the previous colour
    const probe = document.createElement("span");
    probe.style.transition = "none";
    probe.style.color = v;
    document.body.appendChild(probe);
    const css = getComputedStyle(probe).color;
    probe.remove();
    if (!ctx) {
      out[v] = css;
      continue;
    }
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = "#000";
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    out[v] = `rgb(${r}, ${g}, ${b})`;
  }
  return out;
}

const TOKENS = [
  "var(--color-ink)",
  "var(--color-ink-2)",
  "var(--color-muted)",
  "var(--color-paper)",
  "var(--color-accent)",
  "var(--color-accent-2)",
  "var(--color-rule)",
];

/** "rgb(r, g, b)" (what resolveColors returns) with an alpha */
const fade = (rgb: string, a: number) => (rgb.startsWith("rgb(") ? `rgba(${rgb.slice(4, -1)}, ${a})` : rgb);
/** dashes for wrong turns, in graph units (the map is fitted at roughly one unit per pixel) */
const DASH = [10, 7];
/** how strongly the routes that aren't highlighted still show */
const DIM = 0.14;

/** Small rectangle with 2px corners (screen pixels), or a plain one where roundRect is missing. */
function boxPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

export function RouteGraph({
  routes,
  nodes,
  startId,
  targetId,
  label,
  highlight = null,
}: {
  routes: DrawnRoute[];
  nodes: Record<string, Entity>;
  startId: string;
  targetId: string;
  label: string;
  /** key of one route to pick out: the others dim (null: all at full strength) */
  highlight?: string | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const fg = useRef<ForceGraphMethods<NodeObject<GNode>, LinkObject<GNode, GLink>>>(undefined);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const r = e!.contentRect;
      setSize((s) => (s && Math.abs(s.w - r.width) < 1 && Math.abs(s.h - r.height) < 1 ? s : { w: Math.floor(r.width), h: Math.floor(r.height) }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const colors = useMemo(() => resolveColors([...TOKENS, ...routes.map((r) => r.color)]), [routes]);

  const data = useMemo(() => {
    // A fixed "metro map" layout, no simulation: the shortest route is a straight line from left to right; each
    // player's detours sit on that player's own lane above or below it, between the stops where they left and rejoined.
    const W = 300; // half the line's length in graph units; zoomToFit scales it to the box
    const LANE = 70;
    const spine = routes.find((r) => r.shortest)?.ids ?? [startId, targetId];
    const gap = (2 * W) / Math.max(1, spine.length - 1);
    const ns = new Map<string, NodeObject<GNode>>();
    const place = (id: string, x: number, y: number, up: boolean) => {
      const i = spine.indexOf(id);
      const role: GNode["role"] = id === startId ? "start" : id === targetId ? "target" : i >= 0 ? "spine" : "visited";
      ns.set(id, { id, name: nodes[id]?.name ?? id, role, up, room: Infinity, x, y, fx: x, fy: y });
    };
    spine.forEach((id, i) => place(id, -W + gap * i, 0, i % 2 === 1));

    let lane = 0;
    for (const r of routes) {
      if (r.shortest) continue;
      lane++;
      const y = (lane % 2 ? -1 : 1) * LANE * Math.ceil(lane / 2);
      let prev: NodeObject<GNode> | undefined;
      let pending: string[] = [];
      const flush = (next: NodeObject<GNode> | undefined) => {
        const x0 = prev?.fx ?? -W;
        const m = pending.length;
        pending.forEach((id, j) => {
          let x: number;
          if (next && Math.abs(next.fx! - x0) >= gap * 0.5) x = x0 + ((next.fx! - x0) * (j + 1)) / (m + 1);
          else if (next)
            x = x0 + (j - (m - 1) / 2) * gap * 0.6; // out and back to the same stop
          else x = x0 + gap * 0.6 * (j + 1); // the route ended off the line: carry on to the right
          place(id, x, y, y < 0);
        });
        pending = [];
      };
      // place every stop of the walk, wrong turns included (an undo returns to a stop already placed)
      for (const id of r.walk ?? r.ids) {
        const known = ns.get(id);
        if (known) {
          flush(known);
          prev = known;
        } else if (!pending.includes(id)) pending.push(id);
      }
      flush(undefined);
    }

    // each route's hops; a hop several routes share is drawn once per route, curved apart so none hides another
    const seen = new Map<string, number>();
    const links: LinkObject<GNode, GLink>[] = [];
    const pairOf = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
    for (const r of routes) {
      const hop = (a: string, b: string, dash: boolean) => {
        const pair = pairOf(a, b);
        const k = seen.get(pair) ?? 0;
        seen.set(pair, k + 1);
        // 0, +0.2, −0.2, +0.4…; the sign follows the drawing direction so "+" is always the same side
        const step = k === 0 ? 0 : Math.ceil(k / 2) * 0.2 * (k % 2 ? 1 : -1);
        links.push({ source: a, target: b, color: r.color, width: r.shortest ? 6 : dash ? 2 : 3, curve: a < b ? step : -step, route: r.key, dash });
      };
      // the route as it ended, solid
      const kept = new Set<string>();
      for (let i = 1; i < r.ids.length; i++) {
        const a = r.ids[i - 1]!;
        const b = r.ids[i]!;
        if (a === b || kept.has(pairOf(a, b))) continue;
        kept.add(pairOf(a, b));
        hop(a, b, false);
      }
      // the rest of the walk, dashed: a wrong turn and the undo back along it are one line
      const w = r.walk ?? [];
      for (let i = 1; i < w.length; i++) {
        const a = w[i - 1]!;
        const b = w[i]!;
        if (a === b || kept.has(pairOf(a, b))) continue;
        kept.add(pairOf(a, b));
        hop(a, b, true);
      }
    }
    // labels on the same row and the same side must not run into each other
    const all = [...ns.values()];
    for (const n of all) {
      for (const o of all) {
        if (o === n || o.fy !== n.fy || o.up !== n.up) continue;
        n.room = Math.min(n.room, Math.abs(o.fx! - n.fx!));
      }
      // the end names run inward from their square, so they get a little more
      if (n.role === "start" || n.role === "target") n.room *= 1.4;
    }
    return { nodes: all, links };
  }, [routes, nodes, startId, targetId]);

  // the stops of the highlighted route (everything else dims)
  const lit = useMemo(() => {
    const r = highlight ? routes.find((x) => x.key === highlight) : undefined;
    return r ? new Set([...r.ids, ...(r.walk ?? [])]) : null;
  }, [routes, highlight]);
  const isLit = (id: string) => !lit || lit.has(id);

  // fit whenever the box changes size or the routes change (after the canvas has taken its new size)
  useEffect(() => {
    const t = setTimeout(() => fg.current?.zoomToFit(0, 36), 120);
    return () => clearTimeout(t);
  }, [size, data]);

  return (
    <div ref={box} role="img" aria-label={label} className="relative h-full min-h-64 w-full">
      {size && (
        <ForceGraph2D<GNode, GLink>
          ref={fg}
          width={size.w}
          height={size.h}
          graphData={data}
          backgroundColor="rgba(0,0,0,0)"
          enablePointerInteraction={false}
          enableZoomInteraction={false}
          enablePanInteraction={false}
          // every node is pinned: nothing moves, so there is nothing to reduce for reduced motion
          cooldownTicks={0}
          onEngineStop={() => fg.current?.zoomToFit(0, 36)}
          linkColor={(l) => {
            const c = colors[l.color] ?? l.color;
            return highlight && l.route !== highlight ? fade(c, DIM) : c;
          }}
          linkWidth={(l) => (highlight && l.route === highlight ? Math.max(l.width, 5) : l.width)}
          linkCurvature={(l) => l.curve}
          linkLineDash={(l) => (l.dash ? DASH : null)}
          nodeCanvasObject={(n, ctx, scale) => {
            const x = n.x ?? 0;
            const y = n.y ?? 0;
            // sizes in screen pixels, whatever the zoom
            const s = (n.role === "start" || n.role === "target" ? 16 : 11) / scale;
            // square stops, like the score line: the target filled ember, the start outlined acid
            ctx.globalAlpha = isLit(n.id) ? 1 : DIM + 0.1;
            ctx.lineWidth = 2.5 / scale;
            ctx.fillStyle = n.role === "target" ? colors["var(--color-accent)"]! : colors["var(--color-paper)"]!;
            ctx.strokeStyle =
              n.role === "target"
                ? colors["var(--color-accent)"]!
                : n.role === "start"
                  ? colors["var(--color-accent-2)"]!
                  : n.role === "spine"
                    ? colors["var(--color-accent)"]!
                    : colors["var(--color-ink-2)"]!;
            ctx.fillRect(x - s / 2, y - s / 2, s, s);
            ctx.strokeRect(x - s / 2, y - s / 2, s, s);
            ctx.globalAlpha = 1;
          }}
          // the names go on last, each on its own small ground-coloured box, so no line ever runs through the text;
          // the highlighted route's names are drawn after the dimmed ones, so they win any overlap
          onRenderFramePost={(ctx, scale) => {
            const order = lit ? [...data.nodes].sort((a, b) => Number(isLit(a.id)) - Number(isLit(b.id))) : data.nodes;
            for (const n of order) drawLabel(ctx, scale, n);
          }}
        />
      )}
    </div>
  );

  function drawLabel(ctx: CanvasRenderingContext2D, scale: number, n: NodeObject<GNode>) {
    const x = n.x ?? 0;
    const y = n.y ?? 0;
    const s = (n.role === "start" || n.role === "target" ? 16 : 11) / scale;

    const end = n.role === "start" || n.role === "target";
    const fontPx = (end ? 14 : 12) / scale;
    ctx.font = `${end ? 900 : 700} ${fontPx}px Chivo, sans-serif`;
    // the end names run inward, so they never fall off the edge
    ctx.textAlign = n.role === "start" ? "left" : n.role === "target" ? "right" : "center";
    const tx = n.role === "start" ? x - s / 2 : n.role === "target" ? x + s / 2 : x;
    ctx.textBaseline = n.up ? "bottom" : "top";
    // shorten the name to the room before the next label on its side (in screen pixels; the box needs some too)
    const padX = 4 / scale;
    const padY = 2 / scale;
    const maxPx = Math.min(220, n.room * scale - 18) / scale;
    let text = n.name;
    if (ctx.measureText(text).width > maxPx) {
      while (text.length > 3 && ctx.measureText(`${text}…`).width > maxPx) text = text.slice(0, -1);
      text = `${text.trimEnd()}…`;
    }
    const ty = n.up ? y - s / 2 - 6 / scale : y + s / 2 + 6 / scale;
    const w = ctx.measureText(text).width;
    const h = fontPx * 1.2;
    const left = ctx.textAlign === "left" ? tx : ctx.textAlign === "right" ? tx - w : tx - w / 2;
    const top = n.up ? ty - h : ty;
    // the box is always solid (a see-through box would let the lines back in); only its edge and the name dim
    boxPath(ctx, left - padX, top - padY, w + 2 * padX, h + 2 * padY, 2 / scale);
    ctx.fillStyle = colors["var(--color-paper)"]!;
    ctx.fill();
    ctx.globalAlpha = isLit(n.id) ? 1 : DIM + 0.16;
    ctx.lineWidth = 1 / scale;
    ctx.strokeStyle = colors["var(--color-rule)"]!;
    ctx.stroke();
    ctx.fillStyle = end ? colors["var(--color-ink)"]! : colors["var(--color-ink-2)"]!;
    ctx.fillText(text, tx, n.up ? ty - h * 0.08 : ty + h * 0.08);
    ctx.globalAlpha = 1;
  }
}
