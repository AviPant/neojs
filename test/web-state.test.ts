import { describe, expect, it } from "vitest";
import type { Entity, RoomState, RoundEnd, RoundStart, RoundYou } from "@sdr/shared/types";
import { initialState, reducer, screenOf, secondsLeft, secondsUntil, showTip, type Action, type State } from "../web/src/state";

const A: Entity = { id: "Q1", name: "Start", kind: "Person", fame: 10 };
const B: Entity = { id: "Q2", name: "Target", kind: "Film", fame: 10 };
const room = (status: RoomState["status"], round = 0): RoomState => ({
  code: "AB12",
  hostId: "p1",
  status,
  round,
  totalRounds: 5,
  roundSeconds: 90,
  players: [{ id: "p1", name: "Riya", color: "p1", connected: true, isHost: true, isBot: false, score: 0 }],
});
const start = (round = 1, endsAt = 100_000): RoundStart => ({
  round, totalRounds: 5, start: A, target: B, par: 3, endsAt, serverNow: endsAt - 90_000, playing: true,
});
const you: RoundYou = { at: A, hops: 0, heat: null, path: [A], links: [], neighbours: [], more: false, finished: false };
const end = (round = 1): RoundEnd => ({
  round, totalRounds: 5, shortest: { ids: ["Q1", "Q2"], names: ["Start", "Target"], rels: ["ACTED_IN"], len: 1 },
  cypher: "MATCH …", routes: {}, walks: {}, scores: {}, nodes: {}, links: {}, nextAt: 60_000, serverNow: 50_000,
});

const run = (...actions: Action[]): State => actions.reduce(reducer, initialState);

describe("web state", () => {
  it("lands on the landing screen until joined", () => {
    expect(screenOf(initialState)).toBe("landing");
    expect(screenOf(run({ type: "room:state", payload: room("lobby") }))).toBe("landing"); // not joined yet
  });

  it("keeps room data that arrived before the join ack (the server sends it first)", () => {
    const s = run(
      { type: "room:state", payload: room("playing", 1) },
      { type: "round:start", payload: start(), now: 10_000 },
      { type: "round:you", payload: you },
      { type: "joined", playerId: "p1", code: "AB12" },
    );
    expect(screenOf(s)).toBe("race");
    expect(s.you?.at.id).toBe("Q1");
  });

  it("follows the room: lobby → race → results → final", () => {
    let s = run({ type: "joined", playerId: "p1", code: "AB12" }, { type: "room:state", payload: room("lobby") });
    expect(screenOf(s)).toBe("lobby");
    s = reducer(reducer(s, { type: "room:state", payload: room("playing", 1) }), { type: "round:start", payload: start(), now: 10_000 });
    expect(screenOf(s)).toBe("race");
    s = reducer(reducer(s, { type: "round:end", payload: end(), now: 0 }), { type: "room:state", payload: room("results", 1) });
    expect(screenOf(s)).toBe("results");
    s = reducer(s, { type: "room:state", payload: room("ended", 1) });
    expect(screenOf(s)).toBe("results"); // until game:end arrives
    s = reducer(s, { type: "game:end", payload: { leaderboard: [], rounds: [] } });
    expect(screenOf(s)).toBe("final");
  });

  it("round:start clears your position and others' positions, but a resync of the same round keeps them", () => {
    let s = run(
      { type: "joined", playerId: "p1", code: "AB12" },
      { type: "round:start", payload: start(1, 100_000), now: 10_000 },
      { type: "round:you", payload: { ...you, hops: 2 } },
      { type: "round:position", payload: { playerId: "p2", at: A, hops: 1, finished: false, heat: 2 } },
    );
    s = reducer(s, { type: "round:start", payload: start(1, 100_000), now: 12_000 }); // same round again (resync)
    expect(s.you?.hops).toBe(2);
    expect(s.positions.p2?.hops).toBe(1);
    s = reducer(s, { type: "round:start", payload: start(2, 200_000), now: 120_000 });
    expect(s.you).toBeNull();
    expect(s.positions).toEqual({});
  });

  it("keeps a history of round results; a new game clears it", () => {
    let s = run({ type: "round:end", payload: end(1), now: 0 }, { type: "round:end", payload: end(2), now: 0 }, { type: "round:end", payload: end(2), now: 0 });
    expect(s.history.map((h) => h.round)).toEqual([1, 2]);
    s = reducer(s, { type: "round:start", payload: start(1, 999_000), now: 0 });
    expect(s.history).toEqual([]);
  });

  it("caps the feed at 50", () => {
    let s = initialState;
    for (let i = 0; i < 60; i++) s = reducer(s, { type: "round:feed", payload: { text: `m${i}`, kind: "move" } });
    expect(s.feed).toHaveLength(50);
    expect(s.feed.at(-1)!.text).toBe("m59");
  });

  it("a new round starts a fresh feed; a resync of the same round keeps it", () => {
    let s = reducer(initialState, { type: "round:start", payload: start(1, 100_000), now: 0 });
    s = reducer(s, { type: "round:feed", payload: { text: "Riya hopped to Eden Gardens", kind: "move" } });
    s = reducer(s, { type: "round:start", payload: start(1, 100_000), now: 1_000 }); // resync
    expect(s.feed.map((f) => f.text)).toEqual(["Riya hopped to Eden Gardens"]);
    s = reducer(s, { type: "round:start", payload: start(2, 200_000), now: 110_000 });
    expect(s.feed).toEqual([]);
  });

  it("leaving resets everything but the connection", () => {
    const s = run({ type: "connection", status: "online" }, { type: "joined", playerId: "p1", code: "AB12" }, { type: "left" });
    expect(s).toEqual({ ...initialState, connection: "online" });
  });

  it("the next-round countdown works from round:end alone (after a refresh there is no round:start)", () => {
    // local clock is 7 s ahead of the server; the round ended at server 50 s, next round at server 60 s
    const s = run({ type: "round:end", payload: end(1), now: 57_000 });
    expect(s.endOffset).toBe(-7_000);
    expect(secondsUntil(s.lastEnd!.nextAt, s.endOffset, 57_000)).toBe(10);
    expect(secondsUntil(s.lastEnd!.nextAt, s.endOffset, 63_500)).toBe(4);
    expect(secondsUntil(s.lastEnd!.nextAt, s.endOffset, 90_000)).toBe(0);
  });

  it("the timer uses the server clock, whatever the local clock says", () => {
    // local clock is 5 s behind the server
    const s = run({ type: "round:start", payload: { ...start(1, 100_000), serverNow: 10_000 }, now: 5_000 });
    expect(secondsLeft(s.round!, 5_000)).toBe(90);
    expect(secondsLeft(s.round!, 50_000)).toBe(45);
    expect(secondsLeft(s.round!, 200_000)).toBe(0);
  });

  it("counts live steps (not resyncs or hints) and shows the hotter/colder explainer once per game", () => {
    const at = (hops: number, heat: RoundYou["heat"], extra: Partial<RoundYou> = {}): Action => ({ type: "round:you", payload: { ...you, hops, heat, ...extra } });
    let s = run({ type: "round:start", payload: start(1), now: 10_000 }, at(0, null)); // the first view of a round: not a step
    expect([s.step, s.tip, showTip(s)]).toEqual([0, null, false]);
    s = reducer(s, at(1, "hotter"));
    expect([s.step, showTip(s)]).toEqual([1, true]); // first feedback: explain it
    s = reducer(s, at(1, "hotter", { hint: { away: 2 } })); // a hint: same hops, not a step
    expect([s.step, showTip(s), s.you!.hint]).toEqual([1, true, { away: 2 }]);
    s = reducer(s, at(2, "colder"));
    expect([s.step, s.tip, showTip(s)]).toEqual([2, "done", false]); // gone after the next step
    s = reducer(s, { type: "round:start", payload: start(2, 200_000), now: 20_000 }); // next round, same game
    s = reducer(s, at(0, null));
    s = reducer(s, at(1, "same"));
    expect(showTip(s)).toBe(false);
    s = reducer(s, { type: "round:start", payload: start(1, 900_000), now: 30_000 }); // a new game: explain again
    expect(s.tip).toBeNull();
  });
});
