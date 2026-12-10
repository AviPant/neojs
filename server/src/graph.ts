import { existsSync, readFileSync } from "node:fs";
import { Database } from "@relate/relate";
import {
  isKind,
  isRelType,
  type Category,
  type Entity,
  type ExploreResult,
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
  relsBetween: `MATCH (a:Entity {id: $from})-[r]-(b:Entity {id: $to})
RETURN type(r) AS rel, startNode(r) = a AS outgoing`,
  /**
   * Names and aliases, any part: n.search is "|shah rukh khan|srk|shahrukh khan|…|shahrukhkhan|srk|…|" (lower case, then
   * again with spaces and punctuation squeezed out), so "SRK", "shahrukh" and "Bombay" all find what people mean.
   * Ranks: an exact name or alias; then the text as a whole word ("khan" → Shah Rukh Khan); then a word that starts
   * with it ("khan" → Khanbaliq, an old name of Beijing); then anything containing it. Fame breaks ties.
   */
  search: `MATCH (n:Entity)
WHERE n.search CONTAINS $q OR ($squashed <> '' AND n.search CONTAINS $squashed)
WITH n, CASE
  WHEN n.search CONTAINS $exact OR n.search CONTAINS $exactSquashed THEN 0
  WHEN n.search CONTAINS $wordFirst OR n.search CONTAINS $wordMiddle OR n.search CONTAINS $wordLast THEN 1
  WHEN n.search CONTAINS $formStart OR n.search CONTAINS $wordStart THEN 2
  ELSE 3 END AS rank
RETURN n.id AS id, n.name AS name, n.kind AS kind, n.fame AS fame, rank
ORDER BY rank ASC, fame DESC, name ASC
LIMIT $limit`,
  allEntities: `MATCH (n:Entity)
RETURN n.id AS id, n.name AS name, n.kind AS kind, n.fame AS fame, n.country AS country, n.year AS year, n.search AS search`,
  edgeCount: `MATCH (:Entity)-[r]->(:Entity) RETURN count(r) AS n`,
  hubs: `MATCH (n:Entity)
WITH n, COUNT { (n)--() } AS degree
WHERE degree > $hubDegree
RETURN n.id AS id`,
  /** Explore mode: every shortest route (capped by $limit: a pair joined through a hub can have hundreds). */
  allShortestPaths: `MATCH p = allShortestPaths((a:Entity {id: $from})-[*..6]-(b:Entity {id: $to}))
RETURN [n IN nodes(p) | n.id] AS ids
LIMIT $limit`,
  /** Does ANY shortest route pass through a hub (as a middle stop)? */
  viaHub: `MATCH p = allShortestPaths((a:Entity {id: $from})-[*..6]-(b:Entity {id: $to}))
WITH p, any(n IN nodes(p) WHERE n.id IN $hubs AND n.id <> $from AND n.id <> $to) AS via
RETURN count(p) AS paths, sum(CASE WHEN via THEN 1 ELSE 0 END) AS viaHub`,
} as const;

const CRICKET = "COUNT { (n)-[:PLAYS_FOR]->() } + COUNT { (n)-[:CAPTAIN_OF]->() }";
const CINEMA = "COUNT { (n)-[:ACTED_IN]->() } + COUNT { (n)-[:DIRECTED]->() }";

/** Pool query for one rule. `where` comes only from code (PoolRule), never from users. */
export function poolQuery(where: string): string {
  return `MATCH (n:Entity)
WHERE ${where}
WITH n, COUNT { (n)--() } AS degree
WHERE degree >= $minDegree
RETURN n.id AS id, n.kind AS kind, n.fame AS fame,
       ${CRICKET} AS cricket,
       ${CINEMA} AS cinema
ORDER BY fame DESC, id ASC
LIMIT $limit`;
}

/** One slice of the pickPair pool: the top `limit` nodes by fame matching `where`. */
export interface PoolRule {
  label: string;
  where: string;
  limit: number;
}

const INDIA_NATIONAL_CRICKET_TEAM = "Q1143793";

/** Fame isn't comparable across kinds (London has 300+ sitelinks, an IPL team ~25), so use quotas. */
export const DEFAULT_POOL: readonly PoolRule[] = [
  // People are split, or actors (more sitelinks) would crowd out cricketers. Matches categoryOf().
  // Starts and targets are Indian (people with Indian citizenship, Indian-language films, Indian cities, IPL and India
  // teams); anyone may appear along a route.
  { label: "film people", where: `n.kind = 'Person' AND n.country = 'IN' AND ${CINEMA} > ${CRICKET}`, limit: 180 },
  { label: "cricketers", where: `n.kind = 'Person' AND n.country = 'IN' AND ${CRICKET} > 0 AND ${CRICKET} >= ${CINEMA}`, limit: 120 },
  { label: "films", where: "n.kind = 'Film' AND n.country = 'IN'", limit: 120 },
  {
    label: "teams", // IPL teams (linked to the league) + the India national team
    where: `n.kind = 'Team' AND (n.id = '${INDIA_NATIONAL_CRICKET_TEAM}' OR COUNT { (n)-[:PLAYS_IN]->() } > 0)`,
    limit: 50,
  },
  { label: "cities", where: "n.kind = 'City' AND n.country = 'IN'", limit: 30 },
];

const BATCH = 2000;
export const MIN_PAR = 3;
export const MAX_PAR = 5;

export interface LoadOptions {
  /** Which nodes pickPair draws from. Default DEFAULT_POOL. */
  pool?: readonly PoolRule[];
  /** Minimum degree for a pickPair candidate. Default 3. */
  minDegree?: number;
  /**
   * Nodes with more links than this are hubs (e.g. Mumbai, India national cricket team).
   * pickPair rejects a pair if any shortest route passes through a hub. Default 150; Infinity = off.
   */
  hubDegree?: number;
}

export interface PickOptions {
  /** Pair keys (see pairKey) already used in this game. */
  exclude?: ReadonlySet<string>;
  /** Random number generator in [0, 1). Default Math.random. */
  rng?: () => number;
  /**
   * true: start and target in different categories (e.g. cricketer → film).
   * false: same category. Default: a coin flip, so about half the rounds cross.
   */
  cross?: boolean;
  maxTries?: number;
  minPar?: number;
  maxPar?: number;
}

function categoryOf(kind: string, cricket: number, cinema: number): Category {
  switch (kind) {
    case "Film":
    case "Team":
    case "City":
      return kind;
    case "Person":
      if (cricket === 0 && cinema === 0) return "Person";
      return cricket >= cinema ? "Cricketer" : "FilmPerson";
    default:
      return "Other";
  }
}

/** Order-independent key for a start/target pair. */
export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export type Conn = ReturnType<ReturnType<typeof Database.open>["connect"]>;

export class GameGraph {
  private constructor(
    private readonly conn: Conn,
    private readonly byId: Map<string, Entity>,
    /** id → search key (names and aliases, see CYPHER.search) */
    private readonly searchKeys: ReadonlyMap<string, string>,
    /** pickPair candidates (ids) with their category */
    private readonly poolCategory: ReadonlyMap<string, Category>,
    /** ids of hub nodes that no picked pair's shortest routes may pass through */
    readonly hubs: readonly string[],
    /** `ms`: time to open (file) or load (memory); `store`: where the graph lives */
    readonly stats: { nodes: number; edges: number; ms: number; store: "file" | "memory" },
  ) {
    this.pool = [...poolCategory.keys()];
  }

  /** pickPair candidates: top nodes by fame per pool rule, each with enough neighbours */
  readonly pool: readonly string[];

  category(id: string): Category | undefined {
    return this.poolCategory.get(id);
  }

  /**
   * Open the game's persistent store (a single-file Relate database, built by `npm run data:build`) read-only.
   * The index and the whole graph are already in the file, so this takes milliseconds; any number of read-only
   * openers may share it (the game server, test workers, the `relate` CLI).
   */
  static open(path: string, opts: LoadOptions = {}): GameGraph {
    const t0 = performance.now();
    if (!existsSync(path)) throw new Error(`Graph store not found: ${path}\nBuild it from data/graph.json with: npm run data:build`);
    const conn = Database.open(path, { readOnly: true }).connect();
    return GameGraph.fromConn(conn, opts, t0, "file");
  }

  /** Load a graph (path to graph.json, or the parsed object) into an in-memory Relate database (test fixtures). */
  static load(source: string | GraphJson, opts: LoadOptions = {}): GameGraph {
    const t0 = performance.now();
    const data: GraphJson =
      typeof source === "string" ? (JSON.parse(readFileSync(source, "utf8")) as GraphJson) : source;
    const conn = Database.open(":memory:").connect();
    writeGraph(conn, data);
    return GameGraph.fromConn(conn, opts, t0, "memory");
  }

  private static fromConn(conn: Conn, opts: LoadOptions, t0: number, store: "file" | "memory"): GameGraph {
    // Relate is the source of truth: every entity is read back from the database
    const byId = new Map<string, Entity>();
    const searchKeys = new Map<string, string>();
    for (const r of conn.query(CYPHER.allEntities).rows) {
      const e: Entity = { id: r.id as string, name: r.name as string, kind: r.kind as Entity["kind"], fame: Number(r.fame) };
      if (typeof r.country === "string" && r.country) e.country = r.country; // stored as "" when absent
      if (Number(r.year) > 0) e.year = Number(r.year); // stored as 0 when absent
      byId.set(e.id, e);
      searchKeys.set(e.id, typeof r.search === "string" && r.search ? r.search : searchKey(e.name, []));
    }
    const edges = Number(conn.query(CYPHER.edgeCount).single().n);

    const pool = new Map<string, Category>();
    for (const rule of opts.pool ?? DEFAULT_POOL) {
      const rows = conn.query(poolQuery(rule.where), {
        minDegree: Math.trunc(opts.minDegree ?? 3),
        limit: Math.trunc(rule.limit),
      }).rows;
      for (const r of rows) pool.set(r.id as string, categoryOf(r.kind as string, Number(r.cricket), Number(r.cinema)));
    }

    const hubDegree = opts.hubDegree ?? 150;
    const hubs = Number.isFinite(hubDegree)
      ? conn.query(CYPHER.hubs, { hubDegree: Math.trunc(hubDegree) }).rows.map((r) => r.id as string)
      : [];

    const ms = Math.round(performance.now() - t0);
    return new GameGraph(conn, byId, searchKeys, pool, hubs, { nodes: byId.size, edges, ms, store });
  }

  getNode(id: string): Entity | undefined {
    return this.byId.get(id);
  }

  /**
   * Neighbours of a node, most famous first. With `q`, filters by name or alias over ALL neighbours
   * before the limit is applied. Unknown id → [].
   */
  neighbours(id: string, opts: { q?: string; limit?: number } = {}): Neighbour[] {
    const limit = clampInt(opts.limit ?? 40, 1, 500);
    const q = normalize(opts.q ?? "");
    const squashed = squash(q);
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
        const e = this.byId.get(nid);
        grouped.set(nid, {
          id: nid,
          name: r.name as string,
          kind: r.kind as Entity["kind"],
          fame: Number(r.fame),
          ...(e?.year ? { year: e.year } : {}),
          rels: [rel],
        });
      }
    }

    let list = [...grouped.values()];
    if (q)
      list = list.filter((n) => {
        const key = this.searchKeys.get(n.id) ?? "";
        return key.includes(q) || (squashed !== "" && key.includes(squashed));
      });
    list.sort((a, b) => b.fame - a.fame || a.name.localeCompare(b.name));
    return list.slice(0, limit);
  }

  /** Entities whose name contains `q` (case-insensitive), most famous first. */
  search(q: string, limit = 20): Entity[] {
    const needle = normalize(q).replace(/\|/g, "");
    if (!needle) return [];
    const squashed = squash(needle);
    return this.conn
      .query(CYPHER.search, {
        q: needle,
        squashed,
        exact: `|${needle}|`,
        exactSquashed: squashed ? `|${squashed}|` : `|${needle}|`,
        wordFirst: `|${needle} `,
        wordMiddle: ` ${needle} `,
        wordLast: ` ${needle}|`,
        formStart: `|${needle}`,
        wordStart: ` ${needle}`,
        limit: clampInt(limit, 1, 100),
      })
      .rows.map((r) => this.byId.get(r.id as string)!)
      .filter(Boolean);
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

  /** Hops between two nodes (one shortestPath query): 0 if the same, null if unknown or more than 6 apart. */
  distance(from: string, to: string): number | null {
    return this.shortestPath(from, to)?.len ?? null;
  }

  /** True if any shortest route from → to passes through a hub (start/target themselves don't count). */
  viaHub(from: string, to: string): boolean {
    if (!this.hubs.length) return false;
    const r = this.conn.query(CYPHER.viaHub, { from, to, hubs: [...this.hubs] }).rows[0];
    return Number(r?.viaHub ?? 0) > 0;
  }

  /**
   * Explore mode: how two entities connect. The shortest route first, then every other shortest route (at most
   * `limit` in all; `more` says there were more), the relationships of every hop, and how long Relate took.
   * null if either id is unknown.
   */
  explore(from: string, to: string, limit = 25): ExploreResult | null {
    const a = this.byId.get(from);
    const b = this.byId.get(to);
    if (!a || !b) return null;
    const t0 = performance.now();
    const shortest = this.shortestPath(from, to);
    const t1 = performance.now();
    let paths: string[][] = [];
    let more = false;
    if (shortest && shortest.len > 0) {
      const rows = this.conn.query(CYPHER.allShortestPaths, { from, to, limit: clampInt(limit, 1, 100) + 1 }).rows;
      const t2 = performance.now();
      more = rows.length > limit;
      const key = (ids: string[]) => ids.join("|");
      const first = key(shortest.ids);
      paths = [shortest.ids, ...rows.map((r) => r.ids as string[]).filter((ids) => key(ids) !== first)].slice(0, limit);
      return this.exploreResult(a, b, shortest.len, paths, more, Math.round((t1 - t0) * 10) / 10, Math.round((t2 - t1) * 10) / 10);
    }
    return this.exploreResult(a, b, shortest?.len ?? null, shortest ? [shortest.ids] : [], false, Math.round((t1 - t0) * 10) / 10, 0);
  }

  private exploreResult(a: Entity, b: Entity, len: number | null, paths: string[][], more: boolean, msShortest: number, msAll: number): ExploreResult {
    const nodes: Record<string, Entity> = {};
    const links: Record<string, NeighbourRel[]> = {};
    for (const ids of paths) {
      ids.forEach((id) => (nodes[id] = this.byId.get(id)!));
      for (let i = 1; i < ids.length; i++) links[`${ids[i - 1]}|${ids[i]}`] ??= this.relsBetween(ids[i - 1]!, ids[i]!);
    }
    nodes[a.id] = a;
    nodes[b.id] = b;
    return {
      from: a,
      to: b,
      len,
      paths,
      more,
      nodes,
      links,
      cypher: { shortest: CYPHER.shortestPath, all: CYPHER.allShortestPaths },
      ms: { shortest: msShortest, all: msAll },
    };
  }

  /** The relationship(s) linking two nodes, seen from `from` (outgoing = from → to). [] if none. */
  relsBetween(from: string, to: string): NeighbourRel[] {
    if (from === to || !this.byId.has(from) || !this.byId.has(to)) return [];
    return this.conn
      .query(CYPHER.relsBetween, { from, to })
      .rows.map((r) => ({ type: r.rel as RelType, outgoing: Boolean(r.outgoing) }));
  }

  /** True if an edge links the two nodes, in either direction. */
  isValidMove(from: string, to: string): boolean {
    if (from === to || !this.byId.has(from) || !this.byId.has(to)) return false;
    const r = this.conn.query(CYPHER.isValidMove, { from, to }).rows[0];
    return Boolean(r?.ok);
  }

  /**
   * Random start/target from the pool with MIN_PAR ≤ par ≤ MAX_PAR, not in `exclude`,
   * crossing categories or not as asked. If the asked-for mix can't be found it falls back
   * to the other one (a round must always start); `cross` on the result says which it got.
   */
  pickPair(opts: PickOptions = {}): Pair {
    const rng = opts.rng ?? Math.random;
    const cross = opts.cross ?? rng() < 0.5;
    if (this.pool.length < 2) throw new Error("pickPair: pool has fewer than 2 nodes");
    const pair = this.tryPick(cross, rng, opts) ?? this.tryPick(!cross, rng, opts);
    if (pair) return pair;
    const { minPar = MIN_PAR, maxPar = MAX_PAR, maxTries = 50 } = opts;
    throw new Error(`pickPair: no pair with par ${minPar}-${maxPar} found in ${maxTries} tries`);
  }

  private tryPick(cross: boolean, rng: () => number, opts: PickOptions): Pair | null {
    const { minPar = MIN_PAR, maxPar = MAX_PAR, maxTries = 50 } = opts;
    const pool = this.pool;
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rng() * xs.length)]!;

    for (let i = 0; i < maxTries; i++) {
      const s = pick(pool);
      const cat = this.poolCategory.get(s);
      const targets = pool.filter((t) => t !== s && (this.poolCategory.get(t) !== cat) === cross);
      if (!targets.length) continue;
      const t = pick(targets);
      if (opts.exclude?.has(pairKey(s, t))) continue;
      const path = this.shortestPath(s, t);
      if (!path || path.len < minPar || path.len > maxPar) continue;
      if (this.viaHub(s, t)) continue; // too easy: "everyone was born in Mumbai"
      return { start: this.byId.get(s)!, target: this.byId.get(t)!, par: path.len, path, cross };
    }
    return null;
  }
}

/**
 * Write a graph into a Relate connection: the id index, the nodes, then the typed edges. Used by the build step
 * (into data/six-degrees.rl) and by tests (into :memory:). Validates first, so a bad graph.json never gets in.
 */
export function writeGraph(conn: Conn, data: GraphJson): void {
  validate(data);
  conn.query("CREATE INDEX entity_id FOR (n:Entity) ON (n.id)");

  for (let i = 0; i < data.nodes.length; i += BATCH) {
    const rows = data.nodes.slice(i, i + BATCH).map((n) => ({
      id: n.id,
      name: n.name,
      kind: n.kind,
      fame: Math.trunc(n.fame),
      country: n.country ?? "", // never pass undefined to Relate
      year: Math.trunc(n.year ?? 0),
      search: searchKey(n.name, n.aliases ?? []),
    }));
    conn.query(
      "UNWIND $rows AS r CREATE (:Entity {id: r.id, name: r.name, kind: r.kind, fame: r.fame, country: r.country, year: r.year, search: r.search})",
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
}

function validate(data: GraphJson): void {
  if (!Array.isArray(data?.nodes) || !Array.isArray(data?.edges)) throw new Error("graph: expected {nodes, edges}");
  const ids = new Set<string>();
  for (const n of data.nodes) {
    if (typeof n.id !== "string" || !n.id) throw new Error(`graph: node without id: ${JSON.stringify(n)}`);
    if (ids.has(n.id)) throw new Error(`graph: duplicate node id ${n.id}`);
    if (!isKind(n.kind)) throw new Error(`graph: unknown kind "${n.kind}" on ${n.id}`);
    if (typeof n.fame !== "number" || !Number.isFinite(n.fame)) throw new Error(`graph: bad fame on ${n.id}`);
    if (n.country !== undefined && typeof n.country !== "string") throw new Error(`graph: bad country on ${n.id}`);
    if (n.year !== undefined && !Number.isInteger(n.year)) throw new Error(`graph: bad year on ${n.id}`);
    if (n.aliases !== undefined && (!Array.isArray(n.aliases) || n.aliases.some((a) => typeof a !== "string")))
      throw new Error(`graph: bad aliases on ${n.id}`);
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

/** Lower case, accents removed, spaces collapsed: how names and search text are compared. */
export function normalize(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "") // the accents NFKD split off
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Letters and digits only: "M.S. Dhoni" and "ms dhoni" both become "msdhoni". */
export function squash(text: string): string {
  return text.replace(/[^\p{L}\p{N}]/gu, "");
}

/** "|name|alias|…|squashed name|squashed alias|…|", the text CYPHER.search and neighbour search look in. */
export function searchKey(name: string, aliases: readonly string[]): string {
  const forms = [...new Set([name, ...aliases].map(normalize).filter(Boolean))];
  const squashed = [...new Set(forms.map(squash).filter(Boolean))];
  return `|${[...forms, ...squashed].join("|")}|`;
}
