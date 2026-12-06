// Types shared by the server and the web app.
// Socket.IO event payloads are added on Day 2.

export const KINDS = [
  "Person",
  "Film",
  "Team",
  "City",
  "Stadium",
  "League",
  "College",
  "Organisation",
] as const;
export type Kind = (typeof KINDS)[number];

/** Allow-list of relationship types. Only these may appear in Cypher query text. */
export const REL_TYPES = [
  "ACTED_IN",
  "DIRECTED",
  "BORN_IN",
  "STUDIED_AT",
  "SPOUSE_OF",
  "PLAYS_FOR",
  "CAPTAIN_OF",
  "OWNS",
  "HOME_GROUND",
  "LOCATED_IN",
  "BASED_IN",
  "PLAYS_IN",
  "FOUNDED",
  "WORKED_AT",
] as const;
export type RelType = (typeof REL_TYPES)[number];

export function isRelType(x: string): x is RelType {
  return (REL_TYPES as readonly string[]).includes(x);
}
export function isKind(x: string): x is Kind {
  return (KINDS as readonly string[]).includes(x);
}

export interface Entity {
  /** Wikidata QID, e.g. "Q123" */
  id: string;
  name: string;
  kind: Kind;
  /** Number of Wikipedia sitelinks (popularity). */
  fame: number;
  /** ISO 3166-1 alpha-2 country code. Set for cities only, e.g. "IN". */
  country?: string;
}

/** Category used to mix up rounds (e.g. a cricketer → a film). */
export type Category = "Film" | "FilmPerson" | "Cricketer" | "Person" | "Team" | "City" | "Other";

/** One stored edge. Stored once, traversed undirected. */
export interface GraphEdge {
  s: string;
  t: string;
  type: RelType;
}

/** Format of data/graph.json */
export interface GraphJson {
  nodes: Entity[];
  edges: GraphEdge[];
}

export interface NeighbourRel {
  type: RelType;
  /** true if the edge points from the current node to the neighbour */
  outgoing: boolean;
}

export interface Neighbour extends Entity {
  /** Usually one; more when two entities are linked twice (e.g. acted in and directed). */
  rels: NeighbourRel[];
}

export interface PathResult {
  ids: string[];
  names: string[];
  rels: RelType[];
  /** Number of hops (= par when used for a round). */
  len: number;
}

export interface Pair {
  start: Entity;
  target: Entity;
  par: number;
  path: PathResult;
  /** true if start and target are in different categories */
  cross: boolean;
}
