import type { Entity, GraphJson } from "@sdr/shared/types";

/** Small deterministic PRNG so pickPair tests are repeatable. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * n×n grid: shortest path between (r1,c1) and (r2,c2) = |r1-r2| + |c1-c2|.
 * With `mixed`, even columns are Cities and odd columns Films (two categories).
 */
export function gridGraph(n: number, mixed = false): GraphJson {
  const id = (r: number, c: number) => `G${r}_${c}`;
  const nodes: Entity[] = [];
  const edges: GraphJson["edges"] = [];
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      const kind = mixed && c % 2 ? "Film" : "City";
      nodes.push({ id: id(r, c), name: `Cell ${r},${c}`, kind, fame: 10 });
      if (r + 1 < n) edges.push({ s: id(r, c), t: id(r + 1, c), type: "LOCATED_IN" });
      if (c + 1 < n) edges.push({ s: id(r, c), t: id(r, c + 1), type: "LOCATED_IN" });
    }
  return { nodes, edges };
}

/** Complete graph: every distance is 1. */
export function cliqueGraph(n: number): GraphJson {
  const nodes: Entity[] = Array.from({ length: n }, (_, i) => ({ id: `K${i}`, name: `K${i}`, kind: "Person", fame: 10 }));
  const edges: GraphJson["edges"] = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) edges.push({ s: `K${i}`, t: `K${j}`, type: "SPOUSE_OF" });
  return { nodes, edges };
}

/** Undirected adjacency lists built straight from the JSON. */
export function adjacency(g: GraphJson): Map<string, string[]> {
  const adj = new Map<string, string[]>();
  const add = (a: string, b: string) => {
    let l = adj.get(a);
    if (!l) adj.set(a, (l = []));
    l.push(b);
  };
  for (const e of g.edges) {
    add(e.s, e.t);
    add(e.t, e.s);
  }
  return adj;
}

/** Hop distance from `from` to every reachable node (plain BFS). */
export function bfsAll(adj: Map<string, string[]>, from: string): Map<string, number> {
  const dist = new Map<string, number>([[from, 0]]);
  const queue = [from];
  for (let i = 0; i < queue.length; i++)
    for (const nb of adj.get(queue[i]!) ?? [])
      if (!dist.has(nb)) (dist.set(nb, dist.get(queue[i]!)! + 1), queue.push(nb));
  return dist;
}

/** True if `via` (not an endpoint) lies on at least one shortest path from → to. Independent of Relate. */
export function onSomeShortestPath(adj: Map<string, string[]>, from: string, to: string, via: string): boolean {
  if (via === from || via === to) return false;
  const a = bfsAll(adj, from);
  const b = bfsAll(adj, to);
  const d = a.get(to);
  return d !== undefined && a.has(via) && b.has(via) && a.get(via)! + b.get(via)! === d;
}

/** Plain BFS, independent of Relate. Returns hop count or null. */
export function bfsDistance(adj: Map<string, string[]>, from: string, to: string): number | null {
  const dist = new Map<string, number>([[from, 0]]);
  const queue = [from];
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i]!;
    if (cur === to) return dist.get(cur)!;
    for (const nb of adj.get(cur) ?? []) {
      if (!dist.has(nb)) {
        dist.set(nb, dist.get(cur)! + 1);
        queue.push(nb);
      }
    }
  }
  return null;
}
