// Multiplayer over real Socket.IO with fake players. Game time is a manual clock,
// so nothing depends on how fast this machine is; only network round-trips are awaited.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { RoundStart } from "@sdr/shared/types";
import { heatOf } from "../server/src/game";
import { GameGraph } from "../server/src/graph";
import { FakePlayer, startTestServer, type TestServer } from "./harness";

const graph = GameGraph.open("data/six-degrees.rl");
const R = 90_000;

let server: TestServer;
let players: FakePlayer[] = [];

async function player(label: string): Promise<FakePlayer> {
  const p = new FakePlayer(server.url, label);
  players.push(p);
  await p.connected();
  return p;
}

/** Alice creates a room; the others join it. */
async function room(...labels: string[]) {
  const [host, ...rest] = await Promise.all(labels.map(player));
  const created = await host!.call<{ code: string; playerId: string; token: string }>("room:create", { name: labels[0] });
  expect(created.ok).toBe(true);
  const joined = [];
  for (const [i, p] of rest.entries()) {
    const j = await p.call<{ playerId: string; token: string }>("room:join", { code: created.code.toLowerCase(), name: labels[i + 1] });
    expect(j.ok).toBe(true);
    joined.push(j);
  }
  return { code: created.code, host: host!, others: rest, ids: [created.playerId, ...joined.map((j) => j.playerId)], tokens: [created.token, ...joined.map((j) => j.token)] };
}

/** A neighbour of `id` (not `avoid`), preferably one no closer to `target` than `id` is (`d` hops).
 *  Some starts have only closer neighbours; then any other one does (the test computes the expected heat). */
const notCloser = (id: string, avoid: string, target: string, d: number) => {
  const others = graph.neighbours(id, { limit: 1000 }).filter((n) => n.id !== avoid);
  return (others.find((n) => (graph.distance(n.id, target) ?? 99) >= d) ?? others[0]!).id;
};

afterEach(() => {
  for (const p of players) p.close();
  players = [];
});

describe("room settings", () => {
  it("the lobby gets the server's real number of rounds and round length (test settings included)", async () => {
    const short = await startTestServer({ graph, rounds: 2, roundMs: 30_000 });
    try {
      const p = new FakePlayer(short.url, "Riya");
      players.push(p);
      await p.connected();
      expect(await p.call("room:create", { name: "Riya" })).toMatchObject({ ok: true });
      expect(await p.waitFor("room:state")).toMatchObject({ status: "lobby", totalRounds: 2, roundSeconds: 30 });
    } finally {
      await short.close();
    }
  });
});

describe("a full round with three players", () => {
  beforeAll(async () => {
    server = await startTestServer({ graph, rounds: 1, roundMs: R });
  });
  afterAll(() => server.close());

  it("every hop counts, cooldown, hint and heat; one at par, one over par, one a hop short", async () => {
    const { host: alice, others: [bob, cara], ids: [aliceId, bobId, caraId] } = await room("Alice", "Bob", "Cara");

    expect(await bob!.call("game:start")).toEqual({ ok: false, error: "not_host" });
    expect(await alice.call("game:start")).toEqual({ ok: true });

    // Everyone gets the same round.
    const starts = await Promise.all([alice, bob!, cara!].map((p) => p.waitFor("round:start")));
    const s: RoundStart = starts[0]!;
    for (const x of starts) expect([x.start.id, x.target.id, x.par, x.endsAt, x.playing]).toEqual([s.start.id, s.target.id, s.par, s.endsAt, true]);
    expect(s.endsAt - s.serverNow).toBe(R);
    expect(s.par).toBeGreaterThanOrEqual(3);
    const route = graph.shortestPath(s.start.id, s.target.id)!.ids;
    expect(route.length - 1).toBe(s.par);

    const tick = () => server.clock.advance(1000);
    /** Walk ids (skipping where the player stands), one move a second; returns the ms of round time used at the last move. */
    const walk = async (p: FakePlayer, ids: string[]) => {
      for (const [i, to] of ids.slice(1).entries()) {
        if (i > 0) tick();
        expect(await p.call("round:move", { toId: to })).toEqual({ ok: true });
      }
      return server.clock.now() - s.serverNow;
    };
    const speed = (used: number) => Math.round((100 * (R - used)) / R);

    // Alice: an invalid move is rejected and changes nothing.
    expect(await alice.call("round:move", { toId: s.target.id })).toEqual({ ok: false, error: "invalid_move" });
    expect(await alice.call("round:undo")).toEqual({ ok: false, error: "nothing_to_undo" });

    // Alice: a wrong turn (no closer to the target), then an undo: back at the start, 2 hops taken.
    const wrong = notCloser(route[0]!, route[1]!, s.target.id, s.par);
    const dWrong = graph.distance(wrong, s.target.id);
    let m = alice.mark();
    expect(await alice.call("round:move", { toId: wrong })).toEqual({ ok: true });
    expect((await alice.waitFor("round:you", () => true, m)).heat).toBe(heatOf(s.par, dWrong));
    expect(await alice.call("round:undo")).toEqual({ ok: false, error: "cooldown" }); // too soon after the move
    tick();
    m = alice.mark();
    expect(await alice.call("round:undo")).toEqual({ ok: true });
    const afterUndo = await alice.waitFor("round:you", () => true, m);
    expect([afterUndo.at.id, afterUndo.hops, afterUndo.heat, afterUndo.path.map((n) => n.id)]).toEqual([route[0], 2, heatOf(dWrong, s.par), [route[0]]]);

    // Alice buys a hint: her distance, charged once at this place.
    m = alice.mark();
    expect(await alice.call("round:hint")).toEqual({ ok: true, away: s.par });
    expect((await alice.waitFor("round:you", () => true, m)).hint).toEqual({ away: s.par });
    expect(await alice.call("round:hint")).toEqual({ ok: true, away: s.par }); // free the second time

    // 28 s later Bob walks the shortest route: at par.
    server.clock.advance(28_000);
    const bobUsed = await walk(bob!, route);
    const bobDone = await bob!.waitFor("round:you", (y) => y.finished);
    expect([bobDone.hops, bobDone.heat]).toEqual([s.par, "arrived"]);
    expect(await bob!.call("round:move", { toId: route[0] })).toEqual({ ok: false, error: "already_finished" });

    // Then Alice walks it too: par + 2 hops taken.
    tick();
    const aliceUsed = await walk(alice, route);
    expect((await alice.waitFor("round:you", (y) => y.finished)).hops).toBe(s.par + 2);

    // Cara stops one hop short. Everyone sees her heat, never her route.
    await walk(cara!, route.slice(0, -1));
    await alice.waitFor("round:position", (p) => p.playerId === caraId && p.hops === s.par - 1 && p.heat === 4);
    expect(server.rooms.state((await alice.waitFor("room:state")).code)!.status).toBe("playing"); // still waiting for Cara

    // Time runs out.
    server.clock.advance(s.endsAt - server.clock.now()); // exactly to time-up (not past the 10 s results pause)
    const ends = await Promise.all([alice, bob!, cara!].map((p) => p.waitFor("round:end")));
    const end = ends[0]!;
    expect(end.shortest.len).toBe(s.par);
    expect(end.shortest.ids[0]).toBe(s.start.id);
    expect(end.cypher).toContain("shortestPath");
    expect(end.routes[aliceId!]).toEqual(route); // the undone wrong turn isn't in the route
    expect(end.walks[aliceId!]!.length).toBe(end.scores[aliceId!]!.hops + 1); // the walk keeps it
    expect(end.routes[bobId!]).toEqual(route);
    expect(end.routes[caraId!]).toEqual(route.slice(0, -1));
    const aliceTotal = 100 - 40 - 20 + speed(aliceUsed);
    const bobTotal = 200 + speed(bobUsed);
    expect(end.scores[aliceId!]).toMatchObject({ finished: true, hops: s.par + 2, parBonus: 0, overPar: -40, hints: -20, speedBonus: speed(aliceUsed), total: aliceTotal });
    expect(end.scores[bobId!]).toMatchObject({ finished: true, hops: s.par, parBonus: 100, overPar: 0, speedBonus: speed(bobUsed), total: bobTotal });
    expect(end.scores[caraId!]).toMatchObject({ finished: false, away: 1, nearBonus: 40, total: 40 });
    for (const id of route) expect(end.nodes[id]?.name).toBeTruthy();
    for (const r of [...Object.values(end.routes), end.shortest.ids])
      for (let i = 1; i < r.length; i++) expect(end.links[`${r[i - 1]}|${r[i]}`]?.length).toBeGreaterThan(0);

    // The last round's results stay up for 10 s too; then the game is over with a sorted leaderboard.
    expect(end.serverNow).toBe(s.endsAt); // ended by the round timer
    expect(end.nextAt - end.serverNow).toBe(10_000);
    expect((await alice.waitFor("room:state", (st) => st.status === "results")).players.find((p) => p.id === bobId)!.score).toBe(bobTotal);
    expect(cara!.events("game:end")).toHaveLength(0);
    server.clock.advance(10_000);
    const over = await cara!.waitFor("game:end");
    expect((await alice.waitFor("room:state", (st) => st.status === "ended")).status).toBe("ended");
    expect(over.leaderboard.map((e) => [e.name, e.total])).toEqual([["Bob", bobTotal], ["Alice", aliceTotal], ["Cara", 40]]);
    expect(over.rounds).toEqual([{ round: 1, start: s.start, target: s.target, par: s.par }]);

    // Privacy: round:you only ever went to the player it describes; positions never carry a route.
    const youCount = (p: FakePlayer) => p.events("round:you").length;
    expect(youCount(alice)).toBe(1 + 2 + 2 + s.par); // round start + wrong move + undo + two hint asks + the route
    expect(youCount(bob!)).toBe(1 + s.par);
    expect(youCount(cara!)).toBe(1 + s.par - 1);
    for (const p of [alice, bob!, cara!])
      for (const pos of p.events("round:position")) expect(Object.keys(pos).sort()).toEqual(["at", "finished", "heat", "hops", "playerId"]);
    const feed = alice.events("round:feed").map((f) => f.text);
    expect(feed).toContain(`Alice reached ${s.target.name} in ${s.par + 2} hops!`);
    expect(feed.filter((t) => t === "Alice used a hint")).toHaveLength(1);
  });

  it("play again: after the final standings the host starts a fresh game", async () => {
    const { host: alice, others: [bob], ids: [aliceId] } = await room("Alice", "Bob");
    expect(await alice.call("game:start")).toEqual({ ok: true });
    const s = await alice.waitFor("round:start");
    const route = graph.shortestPath(s.start.id, s.target.id)!.ids;
    for (const [i, to] of route.slice(1).entries()) {
      if (i > 0) server.clock.advance(1000);
      expect(await alice.call("round:move", { toId: to })).toEqual({ ok: true });
    }
    server.clock.advance(s.endsAt - server.clock.now()); // time up: Bob never finishes
    await alice.waitFor("round:end");
    expect(await alice.call("game:start")).toEqual({ ok: false, error: "already_playing" }); // results still up
    server.clock.advance(10_000);
    const over = await alice.waitFor("game:end");
    expect(over.leaderboard.find((e) => e.playerId === aliceId)!.total).toBeGreaterThan(0);

    expect(await bob!.call("game:start")).toEqual({ ok: false, error: "not_host" });
    const m = alice.mark();
    expect(await alice.call("game:start")).toEqual({ ok: true });
    expect((await alice.waitFor("round:start", () => true, m)).round).toBe(1);
    const st = await alice.waitFor("room:state", (x) => x.status === "playing", m);
    expect(st.players.map((p) => p.score)).toEqual([0, 0]); // a fresh game: totals back to 0
  });
});

describe("rooms: joining, reconnecting, host", () => {
  beforeAll(async () => {
    server = await startTestServer({ graph, rounds: 2, roundMs: R, betweenMs: 10_000, graceMs: 60_000 });
  });
  afterAll(() => server.close());

  it("rejects unknown codes, bad names and a 7th player; renames duplicates", async () => {
    const { code, host } = await room("Asha", "Asha");
    const state = await host.waitFor("room:state", (st) => st.players.length === 2);
    expect(state.players.map((p) => p.name)).toEqual(["Asha", "Asha 2"]);
    expect(new Set(state.players.map((p) => p.color)).size).toBe(2);

    const x = await player("x");
    expect(await x.call("room:join", { code: "ZZZZ", name: "X" })).toEqual({ ok: false, error: "no_room" });
    expect(await x.call("room:join", { code, name: "   " })).toEqual({ ok: false, error: "bad_request" });
    for (let i = 3; i <= 6; i++) expect((await (await player(`p${i}`)).call("room:join", { code, name: `P${i}` })).ok).toBe(true);
    expect(await x.call("room:join", { code, name: "Seventh" })).toEqual({ ok: false, error: "room_full" });
  });

  it("a refresh mid-round puts the player back where they were", async () => {
    const { code, host: alice, others: [bob], tokens: [, bobToken], ids: [, bobId] } = await room("Alice", "Bob");
    await alice.call("game:start");
    const s = await bob!.waitFor("round:start");
    const route = graph.shortestPath(s.start.id, s.target.id)!.ids;
    await bob!.call("round:move", { toId: route[1] });

    bob!.close(); // refresh
    await alice.waitFor("room:state", (st) => st.players.some((p) => p.id === bobId && !p.connected));
    server.clock.advance(20_000); // within the grace period; the round clock keeps running

    const bob2 = await player("Bob (reloaded)");
    const again = await bob2.call<{ playerId: string }>("room:join", { code, name: "Bob", token: bobToken });
    expect(again).toMatchObject({ ok: true, playerId: bobId });
    const start = await bob2.waitFor("round:start");
    expect([start.start.id, start.endsAt, start.playing]).toEqual([s.start.id, s.endsAt, true]);
    const you = await bob2.waitFor("round:you");
    expect([you.at.id, you.hops]).toEqual([route[1], 1]);
    await alice.waitFor("room:state", (st) => st.players.find((p) => p.id === bobId)?.connected === true);

    // and can carry on
    expect(await bob2.call("round:move", { toId: route[2] })).toEqual({ ok: true });
    expect(server.rooms.state(code)!.players).toHaveLength(2);
  });

  it("the next round starts by itself after the results pause", async () => {
    const { host: alice } = await room("Alice", "Bob");
    await alice.call("game:start");
    const s1 = await alice.waitFor("round:start", (s) => s.round === 1);
    server.clock.advance(R); // time out round 1
    const end = await alice.waitFor("round:end");
    expect(end.nextAt).toBeDefined();
    server.clock.advance(10_000);
    const s2 = await alice.waitFor("round:start", (s) => s.round === 2);
    expect(`${s2.start.id}|${s2.target.id}`).not.toBe(`${s1.start.id}|${s1.target.id}`);
  });

  it("a host who refreshes stays host; one who doesn't come back hands over to the next player", async () => {
    const { code, host: alice, others: [bob, cara], tokens: [aliceToken], ids: [aliceId, bobId] } = await room("Alice", "Bob", "Cara");

    alice.close();
    await bob!.waitFor("room:state", (st) => st.players.some((p) => p.id === aliceId && !p.connected));
    server.clock.advance(5_000);
    const alice2 = await player("Alice (reloaded)");
    expect((await alice2.call("room:join", { code, name: "Alice", token: aliceToken })).ok).toBe(true);
    expect(server.rooms.state(code)!.hostId).toBe(aliceId);

    alice2.close(); // gone for good
    await bob!.waitFor("room:state", (st) => st.players.some((p) => p.id === aliceId && !p.connected), bob!.mark());
    server.clock.advance(60_000);
    const st = await cara!.waitFor("room:state", (x) => x.players.length === 2);
    expect(st.hostId).toBe(bobId);
    expect(st.players.find((p) => p.id === bobId)!.isHost).toBe(true);
    await cara!.waitFor("round:feed", (f) => f.text === "Alice left. Bob is now the host");
    expect(await bob!.call("game:start")).toEqual({ ok: true });
  });

  it("room:leave hands over host at once; the last one out closes the room", async () => {
    const { code, host: alice, others: [bob], ids: [, bobId] } = await room("Alice", "Bob");
    expect(await alice.call("room:leave")).toEqual({ ok: true });
    const st = await bob!.waitFor("room:state", (x) => x.players.length === 1);
    expect(st.hostId).toBe(bobId);
    expect(await alice.call("game:start")).toEqual({ ok: false, error: "not_in_room" });
    expect(await bob!.call("room:leave")).toEqual({ ok: true });
    expect(server.rooms.state(code)).toBeNull();
  });
});
