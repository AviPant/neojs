import { beforeEach, describe, expect, it } from "vitest";
import { Game } from "../server/src/game";
import { GameGraph, pairKey } from "../server/src/graph";
import { gridGraph, mulberry32 } from "./helpers";

// 6×6 grid with two categories (City / Film columns) so the pair mix can alternate.
const graph = GameGraph.load(gridGraph(6, true), { pool: [{ label: "all", where: "true", limit: 500 }] });
const R = 90_000;
const T0 = 1_000_000;

function newGame(players = ["a", "b", "c"], seed = 1) {
  return new Game(graph, players, { rounds: 5, roundMs: R, rng: mulberry32(seed) });
}

/** Walk a player along ids (skipping the first, which is where they stand). */
function walk(g: Game, id: string, ids: string[], now: number) {
  for (const to of ids.slice(1)) expect(g.move(id, to, now)).toMatchObject({ ok: true });
}

describe("Game: a round", () => {
  let g: Game;
  beforeEach(() => {
    g = newGame();
  });

  it("refuses moves before the first round", () => {
    expect(g.move("a", "G0_1", T0)).toEqual({ ok: false, error: "not_playing" });
  });

  it("starts everyone on the same start with the same target and clock", () => {
    const r = g.startRound(T0);
    if (!r.ok) throw new Error(r.error);
    expect(r.info.endsAt).toBe(T0 + R);
    expect(r.info.pair.par).toBeGreaterThanOrEqual(3);
    for (const p of ["a", "b", "c"]) {
      expect(g.view(p)!.at.id).toBe(r.info.pair.start.id);
      expect(g.view(p)!.hops).toBe(0);
    }
    expect(g.startRound(T0)).toEqual({ ok: false, error: "already_playing" });
  });

  it("rejects invalid moves and leaves the player where they were", () => {
    const info = (g.startRound(T0) as { ok: true; info: { pair: { target: { id: string } } } }).info;
    expect(g.move("a", info.pair.target.id, T0)).toEqual({ ok: false, error: "invalid_move" }); // par >= 3: not adjacent
    expect(g.move("a", "NOPE", T0)).toEqual({ ok: false, error: "invalid_move" });
    expect(g.move("zed", "G0_1", T0)).toEqual({ ok: false, error: "not_playing" });
    expect(g.view("a")!.hops).toBe(0);
  });

  it("undo goes back one hop; nothing to undo at the start", () => {
    const r = g.startRound(T0);
    if (!r.ok) throw new Error();
    const path = r.info.pair.path.ids;
    expect(g.undo("a", T0)).toEqual({ ok: false, error: "nothing_to_undo" });
    g.move("a", path[1]!, T0 + 1000);
    expect(g.view("a")!.hops).toBe(1);
    expect(g.view("a")!.links).toEqual([graph.relsBetween(path[0]!, path[1]!)]);
    expect(g.view("a")!.links[0]!.length).toBeGreaterThan(0);
    expect(g.undo("a", T0 + 2000)).toEqual({ ok: true });
    expect(g.view("a")!.at.id).toBe(path[0]);
    expect(g.view("a")!.hops).toBe(0);
  });

  it("reaching the target finishes; no more moves or undo after that", () => {
    const r = g.startRound(T0);
    if (!r.ok) throw new Error();
    const path = r.info.pair.path.ids;
    for (const [i, to] of path.slice(1).entries())
      expect(g.move("a", to, T0 + 1000)).toEqual({ ok: true, finished: i === path.length - 2 });
    expect(g.view("a")!.finished).toBe(true);
    expect(g.view("a")!.neighbours).toEqual([]);
    expect(g.move("a", path[path.length - 2]!, T0 + 2000)).toEqual({ ok: false, error: "already_finished" });
    expect(g.undo("a", T0 + 2000)).toEqual({ ok: false, error: "already_finished" });
  });

  it("no moves once the clock runs out", () => {
    const r = g.startRound(T0);
    if (!r.ok) throw new Error();
    expect(g.move("a", r.info.pair.path.ids[1]!, T0 + R)).toEqual({ ok: false, error: "time_up" });
    expect(g.roundDone(T0 + R - 1)).toBe(false);
    expect(g.roundDone(T0 + R)).toBe(true);
  });

  it("ends early when every active player has finished; offline and departed players don't hold it up", () => {
    const r = g.startRound(T0);
    if (!r.ok) throw new Error();
    walk(g, "a", r.info.pair.path.ids, T0 + 1000);
    expect(g.roundDone(T0 + 1000)).toBe(false);
    g.setActive("b", false); // disconnected
    g.removePlayer("c"); // left
    expect(g.roundDone(T0 + 1000)).toBe(true);
    g.setActive("b", true); // came back, still playing
    expect(g.roundDone(T0 + 1000)).toBe(false);
  });

  it("scores the round: par + speed, over par, not finished", () => {
    const r = g.startRound(T0);
    if (!r.ok) throw new Error();
    const { ids } = r.info.pair.path;
    const par = r.info.pair.par;

    walk(g, "a", ids, T0 + 30_000); // at par, 60 s left → speed 67
    // b: a detour to a wrong neighbour and back (+2 hops), then the shortest route
    const wrong = graph.neighbours(ids[0]!, { limit: 50 }).find((n) => n.id !== ids[1])!.id;
    g.move("b", wrong, T0 + 10_000);
    g.move("b", ids[0]!, T0 + 10_000);
    walk(g, "b", ids, T0 + 45_000); // 45 s left → speed 50
    g.move("c", ids[1]!, T0 + 5000); // then idles

    const res = g.endRound(T0 + R)!;
    expect(res.scores.a).toMatchObject({ finished: true, hops: par, parBonus: 100, speedBonus: 67, total: 267 });
    expect(res.scores.b).toMatchObject({ finished: true, hops: par + 2, overPar: -40, speedBonus: 50, total: 110 });
    expect(res.scores.c).toMatchObject({ finished: false, hops: 1, total: 0 });
    expect(res.routes.b).toEqual([ids[0], wrong, ...ids]);
    expect(res.shortest.len).toBe(par);
    for (const id of [...res.routes.a!, ...res.routes.b!, ...res.shortest.ids]) expect(res.nodes[id]).toBeDefined();
    expect(g.phase).toBe("between");
    expect(g.totals()).toEqual({ a: 267, b: 110, c: 0 });
  });

  it("position() shows where a player is, never their route", () => {
    const r = g.startRound(T0);
    if (!r.ok) throw new Error();
    g.move("a", r.info.pair.path.ids[1]!, T0);
    expect(Object.keys(g.position("a")!).sort()).toEqual(["at", "finished", "hops"]);
    expect(g.position("a")!.hops).toBe(1);
  });

  it("a player who joins mid-round watches, then plays from the next round", () => {
    const r = g.startRound(T0);
    if (!r.ok) throw new Error();
    g.addPlayer("late");
    expect(g.move("late", r.info.pair.path.ids[1]!, T0)).toEqual({ ok: false, error: "not_playing" });
    expect(g.view("late")).toBeNull();
    g.endRound(T0 + R);
    const r2 = g.startRound(T0 + R + 10_000);
    if (!r2.ok) throw new Error();
    expect(g.move("late", r2.info.pair.path.ids[1]!, T0 + R + 10_000)).toMatchObject({ ok: true });
    g.endRound(T0 + 2 * R + 10_000);
    expect(g.leaderboard().find((e) => e.playerId === "late")!.rounds).toEqual([null, 0]);
  });
});

describe("Game: a full game", () => {
  it("5 rounds, alternating the category mix, never repeating a pair, then a sorted leaderboard", () => {
    const g = newGame(["a", "b"], 42);
    const crosses: boolean[] = [];
    const keys = new Set<string>();
    let now = T0;
    for (let round = 1; round <= 5; round++) {
      const r = g.startRound(now);
      if (!r.ok) throw new Error(r.error);
      expect(r.info.round).toBe(round);
      crosses.push(r.info.pair.cross);
      const key = pairKey(r.info.pair.start.id, r.info.pair.target.id);
      expect(keys.has(key)).toBe(false);
      keys.add(key);
      if (round % 2) walk(g, "b", r.info.pair.path.ids, now + 1000); // b wins odd rounds
      else walk(g, "a", r.info.pair.path.ids, now + 1000);
      g.endRound(now + R);
      now += R + 10_000;
    }
    // alternates: true,false,true,... or false,true,false,...
    for (let i = 1; i < 5; i++) expect(crosses[i]).toBe(!crosses[i - 1]);
    expect(g.phase).toBe("over");
    expect(g.startRound(now)).toEqual({ ok: false, error: "not_playing" });

    const lb = g.leaderboard();
    expect(lb.map((e) => e.playerId)).toEqual(["b", "a"]); // b won 3 rounds, a won 2
    expect(lb[0]!.rounds).toHaveLength(5);
    expect(lb[0]!.total).toBe(lb[0]!.rounds.reduce((s, x) => s! + (x ?? 0), 0));
    expect(lb[0]!.total).toBeGreaterThan(lb[1]!.total);
  });

  it("reports no_pair instead of throwing when no pair can be found", () => {
    const stub = { ...graph, getNode: graph.getNode.bind(graph), isValidMove: () => false, neighbours: () => [], relsBetween: () => [], pickPair: () => { throw new Error("none"); } };
    const g = new Game(stub, ["a"], { rng: mulberry32(1) });
    expect(g.startRound(T0)).toEqual({ ok: false, error: "no_pair" });
    expect(g.phase).toBe("idle");
  });
});
