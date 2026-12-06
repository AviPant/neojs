import { readFileSync } from "node:fs";
import { Database } from "@relate/relate";
import {
  isKind,
  isRelType,
  type Entity,
  type GraphJson,
  type Neighbour,
  type NeighbourRel,
  type Pair,
  type PathResult,
  type RelType,
} from "@sdr/shared/types";

/** The Cypher the game runs. Exported so the results screen can show it. */
export const CYPHER = {
  neighbours: `MATCH (n:Entity {id: $id})-[r]-(m:Entity)
RETURN m.id AS id, m.name AS name, m.kind AS kind, m.fame AS fame,
       type(r) AS rel, startNode(r) = n AS outgoing`,
  shortestPath: `MATCH p = shortestPath((a:Entity {id: $from})-[*..6]-(b:Entity {id: $to}))
RETURN [n IN nodes(p) | n.id] AS ids, [n IN nodes(p) | n.name] AS names,
       [x IN relationships(p) | type(x)] AS rels, length(p) AS len`,
  isValidMove: `MATCH (a:Entity {id: $from})-[r]-(b:Entity {id: $to})
RETURN count(r) > 0 AS ok`,
  pool: `MATCH (n:Entity)
WITH n, COUNT { (n)--() } AS degree
WHERE degree >= $minDegree
RETURN n.id AS id, n.fame AS fame
ORDER BY fame DESC, id ASC
LIMIT $size`,
} as const;

const BATCH = 2000;
export const MIN_PAR = 3;
export const MAX_PAR = 5;

export interface LoadOptions {
  /** How many top-fame nodes pickPair draws from. Default 500. */
  poolSize?: number;
  /** Minimum degree for a pickPair candidate. Default 3. */
  minDegree?: number;
}

export interface PickOptions {
  /** Pair keys (see pairKey) already used in this game. */
  exclude?: ReadonlySet<string>;
  /** Random number generator in [0, 1). Default Math.random. */
  rng?: () => number;
  maxTries?: number;
  minPar?: number;
  maxPar?: number;
}

/** Order-independent key for a start/target pair. */
export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

type Conn = ReturnType<ReturnType<typeof Database.open>["connect"]>;

export class GameGraph {
  private constructor(
    private readonly conn: Conn,
    private readonly byId: Map<string, Entity>,
    /** pickPair candidates: top nodes by fame with enough neighbours */
    readonly pool: readonly string[],
    readonly stats: { nodes: number; edges: number; ms: number },
  ) {}

  /** Load a graph (path to graph.json, or the parsed object) into an in-memory Relate database. */
  static load(source: string | GraphJson, opts: LoadOptions = {}): GameGraph {
    const t0 = performance.now();
    const data: GraphJson =
      typeof source === "string" ? (JSON.parse(readFileSync(source, "utf8")) as GraphJson) : source;
    validate(data);

    const conn = Database.open(":memory:").connect();
    conn.query("CREATE INDEX entity_id FOR (n:Entity) ON (n.id)");

    for (let i = 0; i < data.nodes.length; i += BATCH) {
      const rows = data.nodes.slice(i, i + BATCH).map((n) => ({
        id: n.id,
        name: n.name,
        kind: n.kind,
        fame: Math.trunc(n.fame),
      }));
      conn.query(
        "UNWIND $rows AS r CREATE (:Entity {id: r.id, name: r.name, kind: r.kind, fame: r.fame})",
        { rows },
      );
    }

    // Relationship types can't be parameters: one statement per type, type from the allow-list only.
    const byType = new Map<RelType, { s: string; t: string }[]>();
    for (const e of data.edges) {
      let list = byType.get(e.type);
      if (!list) byType.set(e.type, (list = []));
      list.push({ s: e.s, t: e.t });
    }
    for (const [type, edges] of byType) {
      if (!isRelType(type)) throw new Error(`Unknown relationship type: ${type}`); // defence in depth
      for (let i = 0; i < edges.length; i += BATCH) {
        conn.query(
          `UNWIND $rows AS r
           MATCH (a:Entity {id: r.s}) MATCH (b:Entity {id: r.t})
           CREATE (a)-[:${type}]->(b)`,
          { rows: edges.slice(i, i + BATCH) },
        );
      }
    }

    const pool = conn
      .query(CYPHER.pool, {
        minDegree: Math.trunc(opts.minDegree ?? 3),
        size: Math.trunc(opts.poolSize ?? 500),
      })
      .rows.map((r) => r.id as string);

    const byId = new Map(data.nodes.map((n) => [n.id, n]));
    const ms = Math.round(performance.now() - t0);
    return new GameGraph(conn, byId, pool, { nodes: data.nodes.length, edges: data.edges.length, ms });
  }

  getNode(id: string): Entity | undefined {
    return this.byId.get(id);
  }

  /**
   * Neighbours of a node, most famous first. With `q`, filters by name over ALL neighbours
   * before the limit is applied. Unknown id → [].
   */
  neighbours(id: string, opts: { q?: string; limit?: number } = {}): Neighbour[] {
    const limit = clampInt(opts.limit ?? 40, 1, 500);
    const q = opts.q?.trim().toLowerCase() ?? "";
    const rows = this.conn.query(CYPHER.neighbours, { id }).rows;

    // Group by neighbour: one entry per entity, with every relationship that links them.
    const grouped = new Map<string, Neighbour>();
    for (const r of rows) {
      const nid = r.id as string;
      const rel: NeighbourRel = { type: r.rel as RelType, outgoing: Boolean(r.outgoing) };
      const existing = grouped.get(nid);
      if (existing) {
        if (!existing.rels.some((x) => x.type === rel.type && x.outgoing === rel.outgoing)) existing.rels.push(rel);
      } else {
        grouped.set(nid, {
          id: nid,
          name: r.name as string,
          kind: r.kind as Entity["kind"],
          fame: Number(r.fame),
          rels: [rel],
        });
      }
    }

    let list = [...grouped.values()];
    if (q) list = list.filter((n) => n.name.toLowerCase().includes(q));
    list.sort((a, b) => b.fame - a.fame || a.name.localeCompare(b.name));
    return list.slice(0, limit);
  }

  /** Shortest undirected path (max 6 hops). null if none or either id is unknown. */
  shortestPath(from: string, to: string): PathResult | null {
    const a = this.byId.get(from);
    if (!a || !this.byId.has(to)) return null;
    if (from === to) return { ids: [from], names: [a.name], rels: [], len: 0 };
    const rows = this.conn.query(CYPHER.shortestPath, { from, to }).rows;
    const r = rows[0];
    if (!r) return null;
    return {
      ids: r.ids as string[],
      names: r.names as string[],
      rels: r.rels as RelType[],
      len: Number(r.len),
    };
  }

  /** True if an edge links the two nodes, in either direction. */
  isValidMove(from: string, to: string): boolean {
    if (from === to || !this.byId.has(from) || !this.byId.has(to)) return false;
    const r = this.conn.query(CYPHER.isValidMove, { from, to }).rows[0];
    return Boolean(r?.ok);
  }

  /** Random start/target from the pool with MIN_PAR ≤ par ≤ MAX_PAR, not in `exclude`. */
  pickPair(opts: PickOptions = {}): Pair {
    const rng = opts.rng ?? Math.random;
    const maxTries = opts.maxTries ?? 50;
    const minPar = opts.minPar ?? MIN_PAR;
    const maxPar = opts.maxPar ?? MAX_PAR;
    const pool = this.pool;
    if (pool.length < 2) throw new Error("pickPair: pool has fewer than 2 nodes");

    for (let i = 0; i < maxTries; i++) {
      const s = pool[Math.floor(rng() * pool.length)]!;
      const t = pool[Math.floor(rng() * pool.length)]!;
      if (s === t || opts.exclude?.has(pairKey(s, t))) continue;
      const path = this.shortestPath(s, t);
      if (!path || path.len < minPar || path.len > maxPar) continue;
      return { start: this.byId.get(s)!, target: this.byId.get(t)!, par: path.len, path };
    }
    throw new Error(`pickPair: no pair with par ${minPar}-${maxPar} found in ${maxTries} tries`);
  }
}

function validate(data: GraphJson): void {
  if (!Array.isArray(data?.nodes) || !Array.isArray(data?.edges)) throw new Error("graph: expected {nodes, edges}");
  const ids = new Set<string>();
  for (const n of data.nodes) {
    if (typeof n.id !== "string" || !n.id) throw new Error(`graph: node without id: ${JSON.stringify(n)}`);
    if (ids.has(n.id)) throw new Error(`graph: duplicate node id ${n.id}`);
    if (!isKind(n.kind)) throw new Error(`graph: unknown kind "${n.kind}" on ${n.id}`);
    if (typeof n.fame !== "number" || !Number.isFinite(n.fame)) throw new Error(`graph: bad fame on ${n.id}`);
    ids.add(n.id);
  }
  for (const e of data.edges) {
    if (!isRelType(e.type)) throw new Error(`Unknown relationship type: ${e.type}`);
    if (!ids.has(e.s) || !ids.has(e.t)) throw new Error(`graph: edge ${e.s}-${e.type}->${e.t} points at a missing node`);
  }
}

function clampInt(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, Math.trunc(Number.isFinite(x) ? x : lo)));
}
