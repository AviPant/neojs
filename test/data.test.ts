// Checks on the real game graph: data/graph.json, and the Relate store built from it (data/six-degrees.rl).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { GameGraph } from "../server/src/graph";
import { isKind, isRelType, type GraphJson } from "@sdr/shared/types";
import { adjacency, bfsDistance, mulberry32, onSomeShortestPath } from "./helpers";

const data = JSON.parse(readFileSync("data/graph.json", "utf8")) as GraphJson;
const g = GameGraph.open("data/six-degrees.rl");
const adj = adjacency(data);

describe("data/graph.json", () => {
  it("has 3,000-6,000 nodes, all well-formed", () => {
    expect(data.nodes.length).toBeGreaterThanOrEqual(3000);
    expect(data.nodes.length).toBeLessThanOrEqual(6000);
    for (const n of data.nodes) {
      expect(n.id).toMatch(/^Q\d+$/);
      expect(isKind(n.kind)).toBe(true);
      expect(n.name.trim()).not.toBe("");
      expect(n.name).not.toMatch(/^Q\d+$/); // English label present
      expect(n.fame).toBeGreaterThanOrEqual(0);
    }
  });

  it("every edge has a known type and points at existing nodes; no self-loops or duplicates", () => {
    const ids = new Set(data.nodes.map((n) => n.id));
    const seen = new Set<string>();
    for (const e of data.edges) {
      expect(isRelType(e.type)).toBe(true);
      expect(ids.has(e.s) && ids.has(e.t)).toBe(true);
      expect(e.s).not.toBe(e.t);
      const key = `${e.s}|${e.type}|${e.t}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
  });

  it("has no isolated nodes and is one connected group", () => {
    for (const n of data.nodes) expect(adj.get(n.id)?.length ?? 0).toBeGreaterThan(0);
    const first = data.nodes[0]!.id;
    const seen = new Set([first]);
    const queue = [first];
    for (let i = 0; i < queue.length; i++)
      for (const nb of adj.get(queue[i]!) ?? []) if (!seen.has(nb)) (seen.add(nb), queue.push(nb));
    expect(seen.size).toBe(data.nodes.length);
  });

  it("every stadium is a team's home ground and is linked to its city", () => {
    const stadiums = data.nodes.filter((n) => n.kind === "Stadium");
    expect(stadiums.length).toBeGreaterThanOrEqual(12);
    const byId = new Map(data.nodes.map((n) => [n.id, n]));
    for (const s of stadiums) {
      expect(data.edges.some((e) => e.type === "HOME_GROUND" && e.t === s.id && byId.get(e.s)?.kind === "Team"), s.name).toBe(true);
      expect(data.edges.some((e) => e.type === "LOCATED_IN" && e.s === s.id && byId.get(e.t)?.kind === "City"), s.name).toBe(true);
    }
    const eden = data.nodes.find((n) => n.name === "Eden Gardens")!;
    expect(data.edges).toContainEqual({ s: eden.id, t: "Q1348", type: "LOCATED_IN" }); // Kolkata
  });

  it("opens from the Relate store, read-only, with the whole graph", () => {
    expect(g.stats).toMatchObject({ store: "file", nodes: data.nodes.length, edges: data.edges.length });
    expect(g.stats.ms).toBeLessThan(5000);
  });
});

describe("real graph queries", () => {
  it("Relate's shortestPath length matches a plain BFS for 50 random pairs", () => {
    const rng = mulberry32(2026);
    let checked = 0;
    while (checked < 50) {
      const a = data.nodes[Math.floor(rng() * data.nodes.length)]!.id;
      const b = data.nodes[Math.floor(rng() * data.nodes.length)]!.id;
      if (a === b) continue;
      const expected = bfsDistance(adj, a, b);
      const got = g.shortestPath(a, b);
      if (expected === null || expected > 6) expect(got).toBeNull();
      else {
        expect(got?.len, `${a} -> ${b}`).toBe(expected);
        // every hop on the returned path is a real move
        for (let i = 0; i + 1 < got!.ids.length; i++) expect(g.isValidMove(got!.ids[i]!, got!.ids[i + 1]!)).toBe(true);
      }
      checked++;
    }
  });

  it("the pool follows the quotas: film people, cricketers, films, IPL/India teams, Indian cities", () => {
    const kinds = (k: string) => g.pool.filter((id) => g.getNode(id)!.kind === k);
    const cats = (c: string) => g.pool.filter((id) => g.category(id) === c);
    expect(cats("FilmPerson").length).toBeLessThanOrEqual(180);
    expect(cats("Cricketer").length).toBeLessThanOrEqual(120);
    expect(cats("Cricketer").length).toBeGreaterThanOrEqual(60);
    expect(kinds("Person").length).toBe(cats("FilmPerson").length + cats("Cricketer").length);
    expect(kinds("Film").length).toBeLessThanOrEqual(120);
    expect(kinds("City").length).toBeLessThanOrEqual(30);
    for (const id of kinds("City")) expect(g.getNode(id)!.country).toBe("IN");
    const teams = kinds("Team");
    expect(teams).toContain("Q1143793"); // India national cricket team
    for (const id of teams)
      expect(id === "Q1143793" || g.neighbours(id, { limit: 500 }).some((n) => n.rels.some((r) => r.type === "PLAYS_IN"))).toBe(true);
    expect(g.pool.length).toBe(kinds("Person").length + kinds("Film").length + teams.length + kinds("City").length);
    expect(kinds("Stadium")).toEqual([]);
  });

  it("Mumbai and the India national cricket team are hubs", () => {
    expect(g.hubs).toEqual(expect.arrayContaining(["Q1156", "Q1143793"]));
  });

  it("pickPair returns par 3-5 on the real graph, mixing categories, never routed through a hub", () => {
    const rng = mulberry32(11);
    let crossed = 0;
    for (let i = 0; i < 30; i++) {
      const p = g.pickPair({ rng });
      expect(p.par).toBeGreaterThanOrEqual(3);
      expect(p.par).toBeLessThanOrEqual(5);
      expect(bfsDistance(adj, p.start.id, p.target.id)).toBe(p.par);
      for (const hub of g.hubs)
        expect(onSomeShortestPath(adj, p.start.id, p.target.id, hub), `${p.start.name} -> ${p.target.name} via ${hub}`).toBe(false);
      if (p.cross) crossed++;
    }
    expect(crossed).toBeGreaterThan(5);
    expect(crossed).toBeLessThan(25);
  });

  it("a top-40 neighbour list is sorted by fame and search reaches beyond it", () => {
    const mumbai = "Q1156";
    const top = g.neighbours(mumbai);
    expect(top).toHaveLength(40);
    expect(top.every((x, i) => i === 0 || top[i - 1]!.fame >= x.fame)).toBe(true);
    const all = g.neighbours(mumbai, { limit: 500 });
    const hidden = all[all.length - 1]!; // least famous, not in the top 40
    expect(top.some((x) => x.id === hidden.id)).toBe(false);
    expect(g.neighbours(mumbai, { q: hidden.name }).some((x) => x.id === hidden.id)).toBe(true);
  });
});
