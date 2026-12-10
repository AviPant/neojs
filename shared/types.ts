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
  /**
   * ISO 3166-1 alpha-2 country code. Cities: their country, e.g. "IN". People: "IN" for Indian citizens. Films: "IN"
   * for Indian films in an Indian language. Unset otherwise. The pair picker draws only from "IN" people, films, cities.
   */
  country?: string;
  /** Films only: release year, to tell apart films with the same title ("Don" 1978 and 2006). */
  year?: number;
}

/** A node in data/graph.json: an Entity plus the other names people know it by (search only, not sent to clients). */
export interface GraphNode extends Entity {
  /** e.g. Shah Rukh Khan: ["SRK", "Shahrukh Khan", "King Khan"]; Mumbai: ["Bombay"] */
  aliases?: string[];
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
  nodes: GraphNode[];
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

// ---------------------------------------------------------------------------
// Game
// ---------------------------------------------------------------------------

export const TOTAL_ROUNDS = 5;
export const ROUND_MS = 90_000;
export const MAX_PLAYERS = 6;
export const NAME_MAX = 20;
/** The client locks moves this long after each one (the hotter/colder animation plays meanwhile). */
export const MOVE_COOLDOWN_MS = 1000;
/** The server refuses a move or undo sooner than this after your last one (a little under the client's lock, for network jitter). */
export const SERVER_COOLDOWN_MS = 800;
/** Further than this many hops counts as "far" (the shortestPath query's limit). */
export const MAX_DISTANCE = 6;

/** How your last step changed your distance to the target. */
export type Heat = "hotter" | "same" | "colder" | "arrived";

/** Points for one player in one round, with the parts shown on the results screen. */
export interface RoundScore {
  finished: boolean;
  /** hops taken: every move and every undo counts */
  hops: number;
  par: number;
  base: number; // 100 if finished
  parBonus: number; // +100 if hops === par
  overPar: number; // −20 per hop over par (≤ 0)
  speedBonus: number; // 0–100, in proportion to time left
  hints: number; // −20 per hint (≤ 0)
  /** hops from the target when the round ended: 0 if finished, null if further than MAX_DISTANCE */
  away: number | null;
  nearBonus: number; // not finished: +40 if 1 hop away, +20 if 2 hops away
  total: number; // never below 0
}

export interface LeaderboardEntry {
  playerId: string;
  name: string;
  total: number;
  /** one per round played; null for rounds the player missed */
  rounds: (number | null)[];
}

// ---------------------------------------------------------------------------
// Real-time contract (Socket.IO)
// ---------------------------------------------------------------------------

export type ErrorCode =
  | "bad_request"
  | "no_room"
  | "room_full"
  | "not_in_room"
  | "not_host"
  | "already_playing"
  | "not_playing" // no round is running, or you joined mid-round
  | "invalid_move" // no edge between your current node and toId
  | "already_finished"
  | "time_up"
  | "nothing_to_undo"
  | "cooldown" // a move or undo too soon after your last one
  | "hint_too_early" // before your first hop you're exactly par away, which everyone can already see
  | "no_pair" // the server couldn't find a pair for the round
  | "not_implemented";

/** Every ack is either ok (plus data) or an error code. */
export type AckResult<T extends object = object> = ({ ok: true } & T) | { ok: false; error: ErrorCode };
export type Ack<T extends object = object> = (res: AckResult<T>) => void;

export type RoomStatus = "lobby" | "playing" | "results" | "ended";

export interface PlayerInfo {
  id: string;
  name: string;
  /** colour slot "p1"…"p6", assigned in join order; the web app maps it to a palette token */
  color: string;
  connected: boolean;
  isHost: boolean;
  isBot: boolean;
  /** total score this game */
  score: number;
}

export interface RoomState {
  code: string;
  hostId: string;
  players: PlayerInfo[];
  status: RoomStatus;
  /** current or last round, 0 before the first */
  round: number;
  totalRounds: number;
  /** how long each round lasts, in seconds (90 unless the server runs with test settings) */
  roundSeconds: number;
}

export interface RoundStart {
  round: number;
  totalRounds: number;
  start: Entity;
  target: Entity;
  par: number;
  /** server time (ms since epoch) when the round ends */
  endsAt: number;
  /** server time when this message was sent, so clients can correct their clock */
  serverNow: number;
  /** false if you joined mid-round: you can watch, and play from the next round */
  playing: boolean;
}

/** Sent only to the player it describes. */
export interface RoundYou {
  at: Entity;
  /** hops taken: every move and every undo counts */
  hops: number;
  /** what your last step did: closer, same, further, or there (null before your first step) */
  heat: Heat | null;
  /** the hint you bought at this place: hops to the target (null = more than 6); absent if none */
  hint?: { away: number | null };
  /** your route so far, start first */
  path: Entity[];
  /** links[i] = the relationship(s) between path[i] and path[i + 1] */
  links: NeighbourRel[][];
  /** top neighbours of `at` (search the rest via REST ?q=) */
  neighbours: Neighbour[];
  /** true if `at` has more neighbours than `neighbours` holds */
  more: boolean;
  finished: boolean;
}

/** Sent to everyone. Where a player is, never their route. */
export interface RoundPosition {
  playerId: string;
  at: Entity;
  hops: number;
  finished: boolean;
  /** 0 (cold: 5+ hops away or far) … 5 (finished); 4 = 1 hop away. A bar, never shown as a number. */
  heat: number;
}

export interface RoundFeed {
  text: string;
  kind: "move" | "finish" | "system" | "bot";
  playerId?: string;
}

export interface RoundEnd {
  round: number;
  totalRounds: number;
  shortest: PathResult;
  /** Cypher used to find the shortest route, shown on the results screen */
  cypher: string;
  /** each player's route as it ended: undone hops are gone */
  routes: Record<string, string[]>;
  /** each player's whole walk: every place stood on, wrong turns and undos included (length = hops taken + 1) */
  walks: Record<string, string[]>;
  scores: Record<string, RoundScore>;
  /** every entity on any route or walk, so the client can draw them */
  nodes: Record<string, Entity>;
  /** how each hop on any route connects, keyed "fromId|toId" in the direction it was taken */
  links: Record<string, NeighbourRel[]>;
  /** server time when the next round starts, or (after the last round) when the final standings appear */
  nextAt: number;
  /** server time when this was sent, so the countdown works even after a refresh (no round:start to sync from) */
  serverNow: number;
}

export interface RoundSummary {
  round: number;
  start: Entity;
  target: Entity;
  par: number;
}

export interface GameEnd {
  leaderboard: LeaderboardEntry[];
  /** what each round was, so the game-end screen can summarise it even after a refresh */
  rounds: RoundSummary[];
}

/** GET /api/path: how two entities connect (Explore mode). */
export interface ExploreResult {
  from: Entity;
  to: Entity;
  /** hops on a shortest route; 0 if from = to; null if no route within MAX_DISTANCE */
  len: number | null;
  /** the shortest route first (from shortestPath), then the other shortest routes (allShortestPaths) */
  paths: string[][];
  /** true if there were more shortest routes than `paths` holds */
  more: boolean;
  nodes: Record<string, Entity>;
  /** how each hop connects, keyed "fromId|toId" in the direction of the route */
  links: Record<string, NeighbourRel[]>;
  cypher: { shortest: string; all: string };
  /** time Relate took for each query, in ms */
  ms: { shortest: number; all: number };
}

export interface ClientToServerEvents {
  "room:create": (p: { name: string }, ack: Ack<{ code: string; playerId: string; token: string }>) => void;
  /** With `token`, rejoins as the same player (after a refresh or dropped connection). */
  "room:join": (p: { code: string; name: string; token?: string }, ack: Ack<{ code: string; playerId: string; token: string }>) => void;
  "room:leave": (ack: Ack) => void;
  "game:start": (ack: Ack) => void;
  "round:move": (p: { toId: string }, ack: Ack) => void;
  "round:undo": (ack: Ack) => void;
  /** −20 points, charged once per place: how many hops you are from the target (null = more than 6). */
  "round:hint": (ack: Ack<{ away: number | null }>) => void;
  "bot:add": (ack: Ack) => void; // optional, Day 4
}

export interface ServerToClientEvents {
  "room:state": (p: RoomState) => void;
  "round:start": (p: RoundStart) => void;
  "round:you": (p: RoundYou) => void;
  "round:position": (p: RoundPosition) => void;
  "round:feed": (p: RoundFeed) => void;
  "round:end": (p: RoundEnd) => void;
  "game:end": (p: GameEnd) => void;
}
