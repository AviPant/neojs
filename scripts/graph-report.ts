/**
 * Prints a summary of data/graph.json so it can be checked by hand before committing.
 *   npm run data:report [-- --seed 123]
 */
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { GameGraph } from "../server/src/graph";
import type { GraphJson } from "../shared/types";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FILE = join(ROOT, "data", "graph.json");
const seedArg = process.argv.indexOf("--seed");
const seed = seedArg > 0 ? Number(process.argv[seedArg + 1]) : Date.now() % 100000;

function mulberry32(a: number): () => number {
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const data = JSON.parse(readFileSync(FILE, "utf8")) as GraphJson;
const g = GameGraph.load(data);
console.log(`Loaded ${g.stats.nodes} nodes, ${g.stats.edges} edges into Relate in ${g.stats.ms} ms\n`);

const count = <T,>(xs: T[], key: (x: T) => string) => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(key(x), (m.get(key(x)) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]);
};
console.log("Nodes by kind:");
for (const [k, n] of count(data.nodes, (n) => n.kind)) console.log(`  ${k.padEnd(14)} ${n}`);
console.log("Edges by type:");
for (const [k, n] of count(data.edges, (e) => e.type)) console.log(`  ${k.padEnd(14)} ${n}`);

const deg = new Map<string, number>();
for (const e of data.edges) {
  deg.set(e.s, (deg.get(e.s) ?? 0) + 1);
  deg.set(e.t, (deg.get(e.t) ?? 0) + 1);
}
console.log("\nTop 10 by degree:");
for (const [id, d] of [...deg].sort((a, b) => b[1] - a[1]).slice(0, 10)) {
  const n = g.getNode(id)!;
  console.log(`  ${String(d).padStart(4)}  ${n.name} (${n.kind}, ${id}, fame ${n.fame})`);
}

console.log(`\nPickPair pool: ${g.pool.length} nodes`);
for (const [k, n] of count([...g.pool], (id) => g.category(id)!)) console.log(`  ${k.padEnd(14)} ${n}`);
console.log(`\nSample paths (seed ${seed}):`);
const rng = mulberry32(seed);
const used = new Set<string>();
for (let i = 0; i < 3; i++) {
  const p = g.pickPair({ rng, exclude: used });
  used.add(`${p.start.id}|${p.target.id}`);
  const cats = `${g.category(p.start.id)} -> ${g.category(p.target.id)}`;
  console.log(`\n  ${p.start.name} -> ${p.target.name}  (par ${p.par}, ${cats})`);
  p.path.ids.forEach((id, j) => {
    const n = g.getNode(id)!;
    const rel = j < p.path.rels.length ? `  --${p.path.rels[j]}--` : "";
    console.log(`    ${n.name} [${n.kind}, ${id}]${rel}`);
  });
}
