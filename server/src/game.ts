/**
 * Game rules as pure logic: rounds, moves, undo, scoring, the round clock.
 * No sockets and no timers. Every call takes `now` (ms), so tests control time;
 * rooms.ts owns the timers and the network.
 */
import {
  ROUND_MS,
  SERVER_COOLDOWN_MS,
  TOTAL_ROUNDS,
  type AckResult,
  type Entity,
  type Heat,
  type Neighbour,
  type NeighbourRel,
  type Pair,
  type PathResult,
  type RoundScore,
  type RoundSummary,
} from "@sdr/shared/types";
import { pairKey, type PickOptions } from "./graph";

/** The parts of GameGraph the game needs (lets tests pass a real graph or a stub). */
export interface GraphApi {
  getNode(id: string): Entity | undefined;
  isValidMove(from: string, to: string): boolean;
  neighbours(id: string, opts?: { q?: string; limit?: number }): Neighbour[];
  relsBetween(from: string, to: string): NeighbourRel[];
  /** hops between two nodes; null if more than MAX_DISTANCE apart */
  distance(from: string, to: string): number | null;
  pickPair(opts?: PickOptions): Pair;
}

export const POINTS = {
  finish: 100,
  par: 100,
  perHopOver: -20,
  speedMax: 100,
  perHint: -20,
  /** not finished: points by hops still to go when time ran out */
  near: { 1: 40, 2: 20 } as Record<number, number>,
} as const;

export interface ScoreInput {
  finished: boolean;
  /** hops taken (moves and undos) */
  hops: number;
  par: number;
  /** ms left on the clock when the player finished */
  msLeft: number;
  roundMs: number;
  hints: number;
  /** not finished: hops from the target when time ran out (null = far) */
  away?: number | null;
}

/** Score for one player in one round. See "Scoring per round" in CLAUDE.md. */
export function scoreRound(s: ScoreInput): RoundScore {
  const hintsPts = s.hints > 0 ? s.hints * POINTS.perHint : 0; // avoid -0
  if (!s.finished) {
    const away = s.away ?? null;
    const nearBonus = (away !== null && POINTS.near[away]) || 0;
    const total = Math.max(0, nearBonus + hintsPts);
    return { finished: false, hops: s.hops, par: s.par, base: 0, parBonus: 0, overPar: 0, speedBonus: 0, hints: hintsPts, away, nearBonus, total };
  }
  const over = Math.max(0, s.hops - s.par);
  const base = POINTS.finish;
  const parBonus = over === 0 ? POINTS.par : 0;
  const overPar = over > 0 ? over * POINTS.perHopOver : 0;
  const fraction = s.roundMs > 0 ? Math.min(1, Math.max(0, s.msLeft / s.roundMs)) : 0;
  const speedBonus = Math.round(POINTS.speedMax * fraction);
  const total = Math.max(0, base + parBonus + overPar + speedBonus + hintsPts);
  return { finished: true, hops: s.hops, par: s.par, base, parBonus, overPar, speedBonus, hints: hintsPts, away: 0, nearBonus: 0, total };
}

/** How a step changed the distance to the target. null distances are "far" (further than any number). */
export function heatOf(before: number | null, after: number | null): Heat {
  if (after === 0) return "arrived";
  const b = before ?? Infinity;
  const a = after ?? Infinity;
  return a < b ? "hotter" : a > b ? "colder" : "same";
}

/** The race panel's bar, 0 (cold) … 5 (finished): 5 minus the hops still to go. */
export function heatLevel(away: number | null, finished: boolean): number {
  if (finished) return 5;
  return away === null ? 0 : Math.max(0, Math.min(4, 5 - away));
}

export interface GameOptions {
  rounds?: number;
  roundMs?: number;
  rng?: () => number;
}

export type Phase = "idle" | "round" | "between" | "over";

interface Run {
  path: string[];
  /** every place stood on, in order: the start, then where each move and each undo landed (length = hops + 1) */
  walk: string[];
  finishedAt: number | null;
  hints: number;
  /** hops taken: every move and every undo */
  hops: number;
  /** hops from where you stand to the target (null = far); measured after every step */
  away: number | null;
  /** what the last step did (null before the first) */
  heat: Heat | null;
  /** time of the last accepted move or undo, for the cooldown */
  lastStepAt: number | null;
  /** a hint was bought at the current place (asking again there is free) */
  hinted: boolean;
}

export interface RoundInfo {
  round: number;
  pair: Pair;
  startedAt: number;
  endsAt: number;
}

export interface RoundResult {
  round: number;
  shortest: PathResult;
  routes: Record<string, string[]>;
  walks: Record<string, string[]>;
  scores: Record<string, RoundScore>;
  nodes: Record<string, Entity>;
  links: Record<string, NeighbourRel[]>;
}

export interface YouView {
  at: Entity;
  hops: number;
  heat: Heat | null;
  hint?: { away: number | null };
  path: Entity[];
  links: NeighbourRel[][];
  neighbours: Neighbour[];
  more: boolean;
  finished: boolean;
}

export class Game {
  readonly totalRounds: number;
  readonly roundMs: number;
  private readonly rng: () => number;
  /** whether round 1 crosses categories; then it alternates */
  private readonly firstCross: boolean;

  phase: Phase = "idle";
  round = 0;
  private info: RoundInfo | null = null;
  private runs = new Map<string, Run>();
  private readonly usedPairs = new Set<string>();

  /** every player who has been in this game, in join order */
  private readonly roster: string[] = [];
  private readonly left = new Set<string>();
  private readonly inactive = new Set<string>();
  /** scores[r - 1][playerId] */
  private readonly scores: Record<string, RoundScore>[] = [];
  /** every round started, in order */
  private readonly played: RoundInfo[] = [];

  constructor(
    private readonly graph: GraphApi,
    players: string[],
    opts: GameOptions = {},
  ) {
    this.totalRounds = opts.rounds ?? TOTAL_ROUNDS;
    this.roundMs = opts.roundMs ?? ROUND_MS;
    this.rng = opts.rng ?? Math.random;
    this.firstCross = this.rng() < 0.5;
    for (const p of players) this.addPlayer(p);
  }

  // ---------- players ----------

  /** Join the game. During a round you watch, and play from the next one. */
  addPlayer(id: string): void {
    if (!this.roster.includes(id)) this.roster.push(id);
    this.left.delete(id);
  }

  /** Leave for good. A run in progress stays (as not finished) but no longer holds up the round. */
  removePlayer(id: string): void {
    this.left.add(id);
  }

  /** Disconnected players don't hold up "everyone finished". */
  setActive(id: string, active: boolean): void {
    if (active) this.inactive.delete(id);
    else this.inactive.add(id);
  }

  isPlaying(id: string): boolean {
    return this.phase === "round" && this.runs.has(id) && !this.left.has(id);
  }

  // ---------- rounds ----------

  get current(): RoundInfo | null {
    return this.info;
  }

  /** Whether round `r` (1-based) asks for a cross-category pair. */
  crossFor(r: number): boolean {
    return r % 2 === 1 ? this.firstCross : !this.firstCross;
  }

  startRound(now: number): AckResult<{ info: RoundInfo }> {
    if (this.phase === "round") return { ok: false, error: "already_playing" };
    if (this.phase === "over" || this.round >= this.totalRounds) return { ok: false, error: "not_playing" };

    const next = this.round + 1;
    const pair = this.pick(this.crossFor(next));
    if (!pair) return { ok: false, error: "no_pair" };

    this.round = next;
    this.phase = "round";
    this.usedPairs.add(pairKey(pair.start.id, pair.target.id));
    this.info = { round: next, pair, startedAt: now, endsAt: now + this.roundMs };
    this.played.push(this.info);
    this.runs = new Map();
    for (const id of this.roster)
      if (!this.left.has(id))
        this.runs.set(id, { path: [pair.start.id], walk: [pair.start.id], finishedAt: null, hints: 0, hops: 0, away: pair.par, heat: null, lastStepAt: null, hinted: false });
    return { ok: true, info: this.info };
  }

  private pick(cross: boolean): Pair | null {
    for (const c of [cross, !cross]) {
      try {
        return this.graph.pickPair({ cross: c, exclude: this.usedPairs, rng: this.rng });
      } catch {
        // try the other mix, then give up
      }
    }
    return null;
  }

  /** Check a move is allowed for this player right now. */
  private gate(id: string, now: number): AckResult<{ run: Run; info: RoundInfo }> {
    const info = this.info;
    if (this.phase !== "round" || !info) return { ok: false, error: "not_playing" };
    const run = this.runs.get(id);
    if (!run || this.left.has(id)) return { ok: false, error: "not_playing" };
    if (run.finishedAt !== null) return { ok: false, error: "already_finished" };
    if (now >= info.endsAt) return { ok: false, error: "time_up" };
    return { ok: true, run, info };
  }

  /** gate() plus the cooldown: moves and undos only. */
  private stepGate(id: string, now: number): AckResult<{ run: Run; info: RoundInfo }> {
    const g = this.gate(id, now);
    if (!g.ok) return g;
    if (g.run.lastStepAt !== null && now - g.run.lastStepAt < SERVER_COOLDOWN_MS) return { ok: false, error: "cooldown" };
    return g;
  }

  /** After an accepted move or undo: count the hop, measure the new distance, compare it with the old one. */
  private stepped(run: Run, info: RoundInfo, now: number): void {
    const at = run.path[run.path.length - 1]!;
    run.walk.push(at);
    const away = at === info.pair.target.id ? 0 : this.graph.distance(at, info.pair.target.id);
    run.hops++;
    run.heat = heatOf(run.away, away);
    run.away = away;
    run.lastStepAt = now;
    run.hinted = false;
  }

  move(id: string, toId: string, now: number): AckResult<{ finished: boolean }> {
    const g = this.stepGate(id, now);
    if (!g.ok) return g;
    const at = g.run.path[g.run.path.length - 1]!;
    if (typeof toId !== "string" || !this.graph.isValidMove(at, toId)) return { ok: false, error: "invalid_move" };
    g.run.path.push(toId);
    this.stepped(g.run, g.info, now);
    const finished = toId === g.info.pair.target.id;
    if (finished) g.run.finishedAt = now;
    return { ok: true, finished };
  }

  /** A hop back along your route. It counts as a hop. */
  undo(id: string, now: number): AckResult {
    const g = this.stepGate(id, now);
    if (!g.ok) return g;
    if (g.run.path.length <= 1) return { ok: false, error: "nothing_to_undo" };
    g.run.path.pop();
    this.stepped(g.run, g.info, now);
    return { ok: true };
  }

  /** How far you are from the target. Costs one hint per place; asking again before you move is free. */
  hint(id: string, now: number): AckResult<{ away: number | null; charged: boolean }> {
    const g = this.gate(id, now);
    if (!g.ok) return g;
    if (g.run.hops === 0) return { ok: false, error: "hint_too_early" }; // you're par away: it would cost 20 for nothing
    const charged = !g.run.hinted;
    if (charged) {
      g.run.hints++;
      g.run.hinted = true;
    }
    return { ok: true, away: g.run.away, charged };
  }

  /** The round is over when time is up, or every active player still in the game has finished. */
  roundDone(now: number): boolean {
    if (this.phase !== "round" || !this.info) return false;
    if (now >= this.info.endsAt) return true;
    let waiting = 0;
    for (const [id, run] of this.runs) {
      if (this.left.has(id) || this.inactive.has(id)) continue;
      if (run.finishedAt === null) waiting++;
    }
    return waiting === 0;
  }

  endRound(_now: number): RoundResult | null {
    const info = this.info;
    if (this.phase !== "round" || !info) return null;
    const scores: Record<string, RoundScore> = {};
    const routes: Record<string, string[]> = {};
    const walks: Record<string, string[]> = {};
    const nodes: Record<string, Entity> = {};
    const links: Record<string, NeighbourRel[]> = {};
    const keep = (id: string) => {
      const n = this.graph.getNode(id);
      if (n) nodes[id] = n;
    };
    // how each hop on any route connects, read from where the route stood ("from|to")
    const link = (ids: string[]) => {
      for (let i = 1; i < ids.length; i++) {
        const key = `${ids[i - 1]}|${ids[i]}`;
        links[key] ??= this.graph.relsBetween(ids[i - 1]!, ids[i]!);
      }
    };

    for (const [id, run] of this.runs) {
      routes[id] = [...run.path];
      walks[id] = [...run.walk];
      run.walk.forEach(keep); // the walk holds every stop on the route too
      link(run.walk);
      scores[id] = scoreRound({
        finished: run.finishedAt !== null,
        hops: run.hops,
        par: info.pair.par,
        msLeft: run.finishedAt === null ? 0 : info.endsAt - run.finishedAt,
        roundMs: this.roundMs,
        hints: run.hints,
        away: run.away,
      });
    }
    info.pair.path.ids.forEach(keep);
    link(info.pair.path.ids);

    this.scores.push(scores);
    this.phase = this.round >= this.totalRounds ? "over" : "between";
    return { round: info.round, shortest: info.pair.path, routes, walks, scores, nodes, links };
  }

  // ---------- views ----------

  /** What one player sees about themselves (null if not in this round). */
  view(id: string, neighbourLimit = 40): YouView | null {
    const run = this.runs.get(id);
    if (!run || !this.info) return null;
    const atId = run.path[run.path.length - 1]!;
    // one extra, to know whether the list is all of them
    const ns = run.finishedAt === null ? this.graph.neighbours(atId, { limit: neighbourLimit + 1 }) : [];
    return {
      at: this.graph.getNode(atId)!,
      hops: run.hops,
      heat: run.heat,
      ...(run.hinted ? { hint: { away: run.away } } : {}),
      path: run.path.map((p) => this.graph.getNode(p)!),
      links: run.path.slice(1).map((to, i) => this.graph.relsBetween(run.path[i]!, to)),
      neighbours: ns.slice(0, neighbourLimit),
      more: ns.length > neighbourLimit,
      finished: run.finishedAt !== null,
    };
  }

  /** What everyone may see about a player: position, hop count and a heat level, never the route. */
  position(id: string): { at: Entity; hops: number; finished: boolean; heat: number } | null {
    const run = this.runs.get(id);
    if (!run) return null;
    const finished = run.finishedAt !== null;
    return {
      at: this.graph.getNode(run.path[run.path.length - 1]!)!,
      hops: run.hops,
      finished,
      heat: heatLevel(run.away, finished),
    };
  }

  /** What each round so far was: start, target, par. */
  roundsPlayed(): RoundSummary[] {
    return this.played.map((r) => ({ round: r.round, start: r.pair.start, target: r.pair.target, par: r.pair.par }));
  }

  totals(): Record<string, number> {
    const t: Record<string, number> = {};
    for (const id of this.roster) t[id] = 0;
    for (const r of this.scores) for (const [id, s] of Object.entries(r)) t[id] = (t[id] ?? 0) + s.total;
    return t;
  }

  /** Players still in the game, highest total first (ties: earlier joiner first). */
  leaderboard(): { playerId: string; total: number; rounds: (number | null)[] }[] {
    const totals = this.totals();
    return this.roster
      .filter((id) => !this.left.has(id))
      .map((id) => ({ playerId: id, total: totals[id] ?? 0, rounds: this.scores.map((r) => r[id]?.total ?? null) }))
      .sort((a, b) => b.total - a.total || this.roster.indexOf(a.playerId) - this.roster.indexOf(b.playerId));
  }
}
