// The game's persistent store: data/six-degrees.rl, a single-file Relate database built from data/graph.json.
// The server opens it read-only; `npm run data:build` (scripts/build-store.ts) writes it.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Database } from "@relate/relate";
import type { GraphJson, RelType } from "@sdr/shared/types";
import { writeGraph, type Conn } from "./graph";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const STORE_FILE = join(ROOT, "data", "six-degrees.rl");
export const GRAPH_JSON = join(ROOT, "data", "graph.json");
export const OVERRIDES_JSON = join(ROOT, "data", "overrides.json");

/** What the store says about itself: a (:Meta) node beside the (:Entity) graph (every game query matches :Entity only). */
export interface StoreMeta {
  /** sha256 of the graph it was built from (see sourceHash) */
  sourceHash: string;
  nodes: number;
  edges: number;
  /** @relate/relate version that wrote it */
  relate: string;
}

export const META_QUERY = "MATCH (m:Meta) RETURN m.sourceHash AS sourceHash, m.nodes AS nodes, m.edges AS edges, m.relate AS relate";

export function readGraphJson(path = GRAPH_JSON): GraphJson {
  return JSON.parse(readFileSync(path, "utf8")) as GraphJson;
}

/**
 * Hash of the graph's content, not its bytes: the parsed JSON written out again, so a checkout with CRLF line
 * endings or different whitespace hashes the same.
 */
export function sourceHash(data: GraphJson): string {
  return createHash("sha256").update(JSON.stringify({ nodes: data.nodes, edges: data.edges })).digest("hex");
}

export function relateVersion(): string {
  return (createRequire(import.meta.url)("@relate/relate/package.json") as { version: string }).version;
}

interface Override {
  s: string;
  t: string;
  type: RelType;
  sName?: string;
  tName?: string;
}

/** Hand-checked edges from data/overrides.json (merged into graph.json by `npm run data`) that the graph lacks. */
export function missingOverrides(data: GraphJson, path = OVERRIDES_JSON): string[] {
  const list = (JSON.parse(readFileSync(path, "utf8")) as { edges: Override[] }).edges;
  const have = new Set(data.edges.flatMap((e) => [`${e.s}|${e.type}|${e.t}`, `${e.t}|${e.type}|${e.s}`]));
  return list.filter((o) => !have.has(`${o.s}|${o.type}|${o.t}`)).map((o) => `${o.sName ?? o.s} ${o.type} ${o.tName ?? o.t}`);
}

/**
 * Write a new store at `path` (which must not exist yet): index, graph, then the Meta node, then a checkpoint.
 * The Node client has no close(), so call this in a process that exits afterwards (the build script does).
 */
export function writeStore(path: string, data: GraphJson): StoreMeta {
  const db = Database.open(path);
  const conn = db.connect();
  writeGraph(conn, data);
  const meta: StoreMeta = { sourceHash: sourceHash(data), nodes: data.nodes.length, edges: data.edges.length, relate: relateVersion() };
  conn.query("CREATE (:Meta {sourceHash: $sourceHash, nodes: $nodes, edges: $edges, relate: $relate})", { ...meta });
  db.checkpoint();
  return meta;
}

export function readMeta(conn: Conn): StoreMeta | null {
  const r = conn.query(META_QUERY).rows[0];
  if (!r) return null;
  return { sourceHash: String(r.sourceHash), nodes: Number(r.nodes), edges: Number(r.edges), relate: String(r.relate) };
}
