/**
 * Game rules as pure logic: rounds, moves, undo, scoring, the round clock.
 * No sockets and no timers. Every call takes `now` (ms), so tests control time;
 * rooms.ts owns the timers and the network.
 */
import {
  ROUND_MS,
  TOTAL_ROUNDS,
  type AckResult,
  type Entity,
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
  pickPair(opts?: PickOptions): Pair;
}

export const POINTS = {
  finish: 100,
  par: 100,
  perHopOver: -20,
  speedMax: 100,
  perHint: -20,
} as const;

export interface ScoreInput {
  finished: boolean;
  hops: number;
  par: number;
  /** ms left on the clock when the player finished */
  msLeft: number;
  roundMs: number;
  hints: number;
}

/** Score for one player in one round. See "Scoring per round" in CLAUDE.md. */
export function scoreRound(s: ScoreInput): RoundScore {
  const hintsPts = s.hints > 0 ? s.hints * POINTS.perHint : 0; // avoid -0
  if (!s.finished) {
    return { finished: false, hops: s.hops, par: s.par, base: 0, parBonus: 0, overPar: 0, speedBonus: 0, hints: hintsPts, total: 0 };
  }
  const over = Math.max(0, s.hops - s.par);
  const base = POINTS.finish;
  const parBonus = over === 0 ? POINTS.par : 0;
  const overPar = over > 0 ? over * POINTS.perHopOver : 0;
  const fraction = s.roundMs > 0 ? Math.min(1, Math.max(0, s.msLeft / s.roundMs)) : 0;
  const speedBonus = Math.round(POINTS.speedMax * fraction);
  const total = Math.max(0, base + parBonus + overPar + speedBonus + hintsPts);
  return { finished: true, hops: s.hops, par: s.par, base, parBonus, overPar, speedBonus, hints: hintsPts, total };
}

export interface GameOptions {
  rounds?: number;
  roundMs?: number;
  rng?: () => number;
}

export type Phase = "idle" | "round" | "between" | "over";

interface Run {
  path: string[];
  finishedAt: number | null;
  hints: number;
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
  scores: Record<string, RoundScore>;
  nodes: Record<string, Entity>;
}

export interface YouView {
  at: Entity;
  hops: number;
  path: Entity[];
  links: NeighbourRel[][];
  neighbours: Neighbour[];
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
    for (const id of this.roster) if (!this.left.has(id)) this.runs.set(id, { path: [pair.start.id], finishedAt: null, hints: 0 });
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

  move(id: string, toId: string, now: number): AckResult<{ finished: boolean }> {
    const g = this.gate(id, now);
    if (!g.ok) return g;
    const at = g.run.path[g.run.path.length - 1]!;
    if (typeof toId !== "string" || !this.graph.isValidMove(at, toId)) return { ok: false, error: "invalid_move" };
    g.run.path.push(toId);
    const finished = toId === g.info.pair.target.id;
    if (finished) g.run.finishedAt = now;
    return { ok: true, finished };
  }

  undo(id: string, now: number): AckResult {
    const g = this.gate(id, now);
    if (!g.ok) return g;
    if (g.run.path.length <= 1) return { ok: false, error: "nothing_to_undo" };
    g.run.path.pop();
    return { ok: true };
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
    const nodes: Record<string, Entity> = {};
    const keep = (id: string) => {
      const n = this.graph.getNode(id);
      if (n) nodes[id] = n;
    };

    for (const [id, run] of this.runs) {
      routes[id] = [...run.path];
      run.path.forEach(keep);
      scores[id] = scoreRound({
        finished: run.finishedAt !== null,
        hops: run.path.length - 1,
        par: info.pair.par,
        msLeft: run.finishedAt === null ? 0 : info.endsAt - run.finishedAt,
        roundMs: this.roundMs,
        hints: run.hints,
      });
    }
    info.pair.path.ids.forEach(keep);

    this.scores.push(scores);
    this.phase = this.round >= this.totalRounds ? "over" : "between";
    return { round: info.round, shortest: info.pair.path, routes, scores, nodes };
  }

  // ---------- views ----------

  /** What one player sees about themselves (null if not in this round). */
  view(id: string, neighbourLimit = 40): YouView | null {
    const run = this.runs.get(id);
    if (!run || !this.info) return null;
    const atId = run.path[run.path.length - 1]!;
    return {
      at: this.graph.getNode(atId)!,
      hops: run.path.length - 1,
      path: run.path.map((p) => this.graph.getNode(p)!),
      links: run.path.slice(1).map((to, i) => this.graph.relsBetween(run.path[i]!, to)),
      neighbours: run.finishedAt === null ? this.graph.neighbours(atId, { limit: neighbourLimit }) : [],
      finished: run.finishedAt !== null,
    };
  }

  /** What everyone may see about a player: position and hop count, never the route. */
  position(id: string): { at: Entity; hops: number; finished: boolean } | null {
    const run = this.runs.get(id);
    if (!run) return null;
    return {
      at: this.graph.getNode(run.path[run.path.length - 1]!)!,
      hops: run.path.length - 1,
      finished: run.finishedAt !== null,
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
