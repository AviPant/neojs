// Multiplayer over real Socket.IO with fake players. Game time is a manual clock,
// so nothing depends on how fast this machine is; only network round-trips are awaited.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { RoundStart } from "@sdr/shared/types";
import { GameGraph } from "../server/src/graph";
import { FakePlayer, startTestServer, type TestServer } from "./harness";

const graph = GameGraph.load("data/graph.json");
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

/** A neighbour of `id` that isn't `avoid`. */
const otherNeighbour = (id: string, avoid: string) => graph.neighbours(id, { limit: 100 }).find((n) => n.id !== avoid)!.id;

afterEach(() => {
  for (const p of players) p.close();
  players = [];
});

describe("a full round with three players", () => {
  beforeAll(async () => {
    server = await startTestServer({ graph, rounds: 1, roundMs: R });
  });
  afterAll(() => server.close());

  it("invalid move, undo, one finisher at par, one over par, one time-out", async () => {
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

    // Alice: an invalid move is rejected and changes nothing.
    expect(await alice.call("round:move", { toId: s.target.id })).toEqual({ ok: false, error: "invalid_move" });
    expect(await alice.call("round:undo")).toEqual({ ok: false, error: "nothing_to_undo" });

    // Alice: a wrong turn, then undo, back at the start with 0 hops.
    const wrong = otherNeighbour(route[0]!, route[1]!);
    expect(await alice.call("round:move", { toId: wrong })).toEqual({ ok: true });
    let m = alice.mark();
    expect(await alice.call("round:undo")).toEqual({ ok: true });
    const afterUndo = await alice.waitFor("round:you", () => true, m);
    expect([afterUndo.at.id, afterUndo.hops, afterUndo.path.map((n) => n.id)]).toEqual([route[0], 0, [route[0]]]);

    // 30 s pass. Alice walks the shortest route: at par with 60 s left.
    server.clock.advance(30_000);
    for (const to of route.slice(1)) expect(await alice.call("round:move", { toId: to })).toEqual({ ok: true });
    const done = await alice.waitFor("round:you", (y) => y.finished);
    expect(done.hops).toBe(s.par);

    // Bob: a detour there and back (+2 hops), then the shortest route.
    expect(await bob!.call("round:move", { toId: wrong })).toEqual({ ok: true });
    expect(await bob!.call("round:move", { toId: route[0] })).toEqual({ ok: true });
    for (const to of route.slice(1)) expect(await bob!.call("round:move", { toId: to })).toEqual({ ok: true });
    await bob!.waitFor("round:you", (y) => y.finished);
    expect(await bob!.call("round:move", { toId: route[0] })).toEqual({ ok: false, error: "already_finished" });

    // Cara: one step, then nothing.
    expect(await cara!.call("round:move", { toId: route[1] })).toEqual({ ok: true });
    await alice.waitFor("round:position", (p) => p.playerId === caraId && p.hops === 1);
    expect(server.rooms.state((await alice.waitFor("room:state")).code)!.status).toBe("playing"); // still waiting for Cara

    // Time runs out.
    m = alice.mark();
    server.clock.advance(60_000);
    const ends = await Promise.all([alice, bob!, cara!].map((p) => p.waitFor("round:end")));
    const end = ends[0]!;
    expect(end.shortest.len).toBe(s.par);
    expect(end.shortest.ids[0]).toBe(s.start.id);
    expect(end.cypher).toContain("shortestPath");
    expect(end.routes[aliceId!]).toEqual(route); // the undone wrong turn isn't in the route
    expect(end.routes[bobId!]).toEqual([route[0], wrong, ...route]);
    expect(end.routes[caraId!]).toEqual([route[0], route[1]]);
    expect(end.scores[aliceId!]).toMatchObject({ finished: true, parBonus: 100, overPar: 0, speedBonus: 67, total: 267 });
    expect(end.scores[bobId!]).toMatchObject({ finished: true, parBonus: 0, overPar: -40, speedBonus: 67, total: 127 });
    expect(end.scores[caraId!]).toMatchObject({ finished: false, total: 0 });
    for (const id of [...route, wrong]) expect(end.nodes[id]?.name).toBeTruthy();

    // One-round game: game over with a sorted leaderboard.
    const over = await cara!.waitFor("game:end");
    expect(over.leaderboard.map((e) => [e.name, e.total])).toEqual([["Alice", 267], ["Bob", 127], ["Cara", 0]]);
    expect(over.rounds).toEqual([{ round: 1, start: s.start, target: s.target, par: s.par }]);

    // Privacy: round:you only ever went to the player it describes; positions never carry a route.
    const youCount = (p: FakePlayer) => p.events("round:you").length;
    expect(youCount(alice)).toBe(1 + 2 + s.par); // round start + wrong move + undo + the route
    expect(youCount(bob!)).toBe(1 + 2 + s.par);
    expect(youCount(cara!)).toBe(1 + 1);
    for (const p of [alice, bob!, cara!])
      for (const pos of p.events("round:position")) expect(Object.keys(pos).sort()).toEqual(["at", "finished", "hops", "playerId"]);
    expect(alice.events("round:feed").some((f) => f.text === `Alice reached ${s.target.name} in ${s.par} hops!`)).toBe(true);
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
