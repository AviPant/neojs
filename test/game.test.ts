import { beforeEach, describe, expect, it } from "vitest";
import { SERVER_COOLDOWN_MS } from "@sdr/shared/types";
import { Game, heatLevel, type RoundInfo } from "../server/src/game";
import { GameGraph, pairKey } from "../server/src/graph";
import { gridGraph, mulberry32 } from "./helpers";

// 6×6 grid with two categories (City / Film columns) so the pair mix can alternate.
const graph = GameGraph.load(gridGraph(6, true), { pool: [{ label: "all", where: "true", limit: 500 }] });
const R = 90_000;
const T0 = 1_000_000;
/** points for not finishing, by hops still to go */
const near = (away: number) => (away === 1 ? 40 : away === 2 ? 20 : 0);

function newGame(players = ["a", "b", "c"], seed = 1) {
  return new Game(graph, players, { rounds: 5, roundMs: R, rng: mulberry32(seed) });
}

/** Walk a player along ids (skipping the first, which is where they stand), one move per second, the last at `endAt`. */
function walk(g: Game, id: string, ids: string[], endAt: number) {
  const moves = ids.slice(1);
  moves.forEach((to, i) => expect(g.move(id, to, endAt - (moves.length - 1 - i) * 1000)).toMatchObject({ ok: true }));
}

function start(g: Game, now = T0): RoundInfo {
  const r = g.startRound(now);
  if (!r.ok) throw new Error(r.error);
  return r.info;
}

/** A neighbour of `id` that is further from `target` than `id` is (a step the wrong way). */
function awayFrom(id: string, target: string): string {
  const d = graph.distance(id, target)!;
  return graph.neighbours(id, { limit: 50 }).find((n) => graph.distance(n.id, target)! > d)!.id;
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
    const info = start(g);
    expect(info.endsAt).toBe(T0 + R);
    expect(info.pair.par).toBeGreaterThanOrEqual(3);
    for (const p of ["a", "b", "c"]) {
      expect(g.view(p)!.at.id).toBe(info.pair.start.id);
      expect(g.view(p)!.hops).toBe(0);
      expect(g.view(p)!.heat).toBeNull();
      // the list is the top 40 when there are more, all of them otherwise
      const all = graph.neighbours(info.pair.start.id, { limit: 1000 }).length;
      expect(g.view(p)!.neighbours).toHaveLength(Math.min(all, 40));
      expect(g.view(p)!.more).toBe(all > 40);
      expect(g.view(p, 1)!.more).toBe(all > 1);
      expect(g.view(p, 1)!.neighbours).toHaveLength(1);
    }
    expect(g.startRound(T0)).toEqual({ ok: false, error: "already_playing" });
  });

  it("rejects invalid moves and leaves the player where they were (no cooldown either)", () => {
    const info = start(g);
    expect(g.move("a", info.pair.target.id, T0)).toEqual({ ok: false, error: "invalid_move" }); // par >= 3: not adjacent
    expect(g.move("a", "NOPE", T0)).toEqual({ ok: false, error: "invalid_move" });
    expect(g.move("zed", "G0_1", T0)).toEqual({ ok: false, error: "not_playing" });
    expect(g.view("a")!.hops).toBe(0);
    expect(g.move("a", info.pair.path.ids[1]!, T0)).toMatchObject({ ok: true });
  });

  it("undo is a hop back: it counts, and the route loses its last stop", () => {
    const path = start(g).pair.path.ids;
    expect(g.undo("a", T0)).toEqual({ ok: false, error: "nothing_to_undo" });
    g.move("a", path[1]!, T0 + 1000);
    expect(g.view("a")!.hops).toBe(1);
    expect(g.view("a")!.links).toEqual([graph.relsBetween(path[0]!, path[1]!)]);
    expect(g.view("a")!.links[0]!.length).toBeGreaterThan(0);
    expect(g.undo("a", T0 + 2000)).toEqual({ ok: true });
    const v = g.view("a")!;
    expect([v.at.id, v.hops, v.path.map((n) => n.id)]).toEqual([path[0], 2, [path[0]]]);
    expect(g.position("a")!.hops).toBe(2);
  });

  it("a move or undo within the cooldown is refused", () => {
    const path = start(g).pair.path.ids;
    expect(g.move("a", path[1]!, T0)).toMatchObject({ ok: true });
    expect(g.move("a", path[2]!, T0 + SERVER_COOLDOWN_MS - 1)).toEqual({ ok: false, error: "cooldown" });
    expect(g.undo("a", T0 + SERVER_COOLDOWN_MS - 1)).toEqual({ ok: false, error: "cooldown" });
    expect(g.move("b", path[1]!, T0 + 1)).toMatchObject({ ok: true }); // per player
    expect(g.move("a", path[2]!, T0 + SERVER_COOLDOWN_MS)).toMatchObject({ ok: true });
    expect(g.view("a")!.hops).toBe(2); // refused steps don't count
  });

  it("each step reports hotter, colder or arrived", () => {
    const info = start(g);
    const path = info.pair.path.ids;
    g.move("a", path[1]!, T0);
    expect(g.view("a")!.heat).toBe("hotter");
    g.undo("a", T0 + 1000);
    expect(g.view("a")!.heat).toBe("colder"); // back at the start, further again
    g.move("a", awayFrom(path[0]!, info.pair.target.id), T0 + 2000);
    expect(g.view("a")!.heat).toBe("colder");
    g.undo("a", T0 + 3000);
    expect(g.view("a")!.heat).toBe("hotter");
    walk(g, "a", path, T0 + 10_000);
    expect(g.view("a")!.heat).toBe("arrived");
    expect(g.position("a")!.heat).toBe(5);
  });

  it("a hint tells your distance, costs once per place, and again after you move", () => {
    const info = start(g);
    const { par, path } = info.pair;
    expect(g.view("a")!.hint).toBeUndefined();
    expect(g.hint("a", T0)).toEqual({ ok: false, error: "hint_too_early" }); // at the start you're par away: no charge
    g.move("a", path.ids[1]!, T0);
    expect(g.hint("a", T0 + 10)).toEqual({ ok: true, away: par - 1, charged: true });
    expect(g.hint("a", T0 + 20)).toEqual({ ok: true, away: par - 1, charged: false });
    expect(g.view("a")!.hint).toEqual({ away: par - 1 });
    g.undo("a", T0 + 1000); // back at the start, but after a hop: a hint is allowed again
    expect(g.view("a")!.hint).toBeUndefined();
    expect(g.hint("a", T0 + 1100)).toEqual({ ok: true, away: par, charged: true });
    expect(g.hint("zed", T0)).toEqual({ ok: false, error: "not_playing" });

    walk(g, "b", path.ids, T0 + 5000);
    expect(g.hint("b", T0 + 6000)).toEqual({ ok: false, error: "already_finished" });

    const res = g.endRound(T0 + R)!;
    expect(res.scores.a).toMatchObject({ finished: false, hints: -40, away: par, nearBonus: near(par), total: Math.max(0, near(par) - 40) });
  });

  it("reaching the target finishes; no more moves or undo after that", () => {
    const path = start(g).pair.path.ids;
    path.slice(1).forEach((to, i) => expect(g.move("a", to, T0 + 1000 * (i + 1))).toEqual({ ok: true, finished: i === path.length - 2 }));
    expect(g.view("a")!.finished).toBe(true);
    expect(g.view("a")!.neighbours).toEqual([]);
    expect(g.move("a", path[path.length - 2]!, T0 + 20_000)).toEqual({ ok: false, error: "already_finished" });
    expect(g.undo("a", T0 + 20_000)).toEqual({ ok: false, error: "already_finished" });
  });

  it("no moves once the clock runs out", () => {
    const info = start(g);
    expect(g.move("a", info.pair.path.ids[1]!, T0 + R)).toEqual({ ok: false, error: "time_up" });
    expect(g.hint("a", T0 + R)).toEqual({ ok: false, error: "time_up" });
    expect(g.roundDone(T0 + R - 1)).toBe(false);
    expect(g.roundDone(T0 + R)).toBe(true);
  });

  it("ends early when every active player has finished; offline and departed players don't hold it up", () => {
    const info = start(g);
    walk(g, "a", info.pair.path.ids, T0 + 5000);
    expect(g.roundDone(T0 + 5000)).toBe(false);
    g.setActive("b", false); // disconnected
    g.removePlayer("c"); // left
    expect(g.roundDone(T0 + 5000)).toBe(true);
    g.setActive("b", true); // came back, still playing
    expect(g.roundDone(T0 + 5000)).toBe(false);
  });

  it("scores the round: par + speed, over par (every hop counts), not finished", () => {
    const info = start(g);
    const { ids } = info.pair.path;
    const par = info.pair.par;

    walk(g, "a", ids, T0 + 30_000); // at par, 60 s left → speed 67
    // b: a wrong turn and an undo (+2 hops), then the shortest route
    const wrong = awayFrom(ids[0]!, info.pair.target.id);
    g.move("b", wrong, T0 + 10_000);
    g.undo("b", T0 + 11_000);
    walk(g, "b", ids, T0 + 45_000); // 45 s left → speed 50
    g.move("c", ids[1]!, T0 + 5000); // then idles, par - 1 hops away

    const res = g.endRound(T0 + R)!;
    expect(res.scores.a).toMatchObject({ finished: true, hops: par, parBonus: 100, speedBonus: 67, away: 0, total: 267 });
    expect(res.scores.b).toMatchObject({ finished: true, hops: par + 2, overPar: -40, speedBonus: 50, total: 110 });
    expect(res.scores.c).toMatchObject({ finished: false, hops: 1, away: par - 1, nearBonus: near(par - 1), total: near(par - 1) });
    expect(res.routes.b).toEqual(ids); // the undone wrong turn isn't in the route
    // ...but the walk has all of it: out to the wrong place, back, then the route; one stop per hop taken
    expect(res.walks.b).toEqual([ids[0], wrong, ids[0], ...ids.slice(1)]);
    expect(res.walks.b!.length).toBe(res.scores.b!.hops + 1);
    expect(res.walks.a).toEqual(ids);
    expect(res.nodes[wrong]).toBeDefined();
    expect(res.links[`${ids[0]}|${wrong}`]?.length).toBeGreaterThan(0);
    expect(res.links[`${wrong}|${ids[0]}`]?.length).toBeGreaterThan(0); // the undo, read back the other way
    expect(res.shortest.len).toBe(par);
    for (const id of [...res.routes.a!, ...res.routes.b!, ...res.shortest.ids]) expect(res.nodes[id]).toBeDefined();
    expect(g.phase).toBe("between");
    expect(g.totals()).toEqual({ a: 267, b: 110, c: near(par - 1) });
  });

  it("time ran out: 1 hop away scores 40, 2 hops away 20, further 0", () => {
    const info = start(g);
    const { ids } = info.pair.path;
    walk(g, "a", ids.slice(0, -1), T0 + 10_000); // stops 1 hop short
    walk(g, "b", ids.slice(0, -2), T0 + 10_000); // 2 hops short
    const res = g.endRound(T0 + R)!;
    expect(res.scores.a).toMatchObject({ finished: false, away: 1, nearBonus: 40, total: 40 });
    expect(res.scores.b).toMatchObject({ finished: false, away: 2, nearBonus: 20, total: 20 });
    expect(res.scores.c).toMatchObject({ finished: false, away: info.pair.par, nearBonus: 0, total: 0 });
  });

  it("position() shows where a player is and how hot, never their route", () => {
    const info = start(g);
    g.move("a", info.pair.path.ids[1]!, T0);
    expect(Object.keys(g.position("a")!).sort()).toEqual(["at", "finished", "heat", "hops"]);
    expect(g.position("a")!).toMatchObject({ hops: 1, heat: heatLevel(info.pair.par - 1, false) });
  });

  it("a player who joins mid-round watches, then plays from the next round", () => {
    const info = start(g);
    g.addPlayer("late");
    expect(g.move("late", info.pair.path.ids[1]!, T0)).toEqual({ ok: false, error: "not_playing" });
    expect(g.view("late")).toBeNull();
    g.endRound(T0 + R);
    const r2 = start(g, T0 + R + 10_000);
    expect(g.move("late", r2.pair.path.ids[1]!, T0 + R + 10_000)).toMatchObject({ ok: true });
    g.endRound(T0 + 2 * R + 10_000);
    expect(g.leaderboard().find((e) => e.playerId === "late")!.rounds).toEqual([null, near(r2.pair.par - 1)]);
  });
});

describe("Game: a full game", () => {
  it("5 rounds, alternating the category mix, never repeating a pair, then a sorted leaderboard", () => {
    const g = newGame(["a", "b"], 42);
    const crosses: boolean[] = [];
    const keys = new Set<string>();
    let now = T0;
    for (let round = 1; round <= 5; round++) {
      const info = start(g, now);
      expect(info.round).toBe(round);
      crosses.push(info.pair.cross);
      const key = pairKey(info.pair.start.id, info.pair.target.id);
      expect(keys.has(key)).toBe(false);
      keys.add(key);
      if (round % 2) walk(g, "b", info.pair.path.ids, now + 10_000); // b wins odd rounds
      else walk(g, "a", info.pair.path.ids, now + 10_000);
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
    const stub = { ...graph, getNode: graph.getNode.bind(graph), isValidMove: () => false, neighbours: () => [], relsBetween: () => [], distance: () => null, pickPair: () => { throw new Error("none"); } };
    const g = new Game(stub, ["a"], { rng: mulberry32(1) });
    expect(g.startRound(T0)).toEqual({ ok: false, error: "no_pair" });
    expect(g.phase).toBe("idle");
  });
});
