import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { GameGraph, pairKey, type PoolRule } from "../server/src/graph";
import type { GraphJson } from "@sdr/shared/types";
import { adjacency, cliqueGraph, gridGraph, mulberry32, onSomeShortestPath } from "./helpers";

const MINI = "test/fixtures/mini.json";
const mini = JSON.parse(readFileSync(MINI, "utf8")) as GraphJson;

describe("load", () => {
  it("loads the fixture from a path", () => {
    const g = GameGraph.load(MINI);
    expect(g.stats).toMatchObject({ nodes: 15, edges: 15 });
    expect(g.getNode("P1")?.name).toBe("Actor One");
  });

  it("rejects an unknown relationship type", () => {
    const bad = { ...mini, edges: [...mini.edges, { s: "P1", t: "P2", type: "HATES" }] } as unknown as GraphJson;
    expect(() => GameGraph.load(bad)).toThrow(/Unknown relationship type/);
  });

  it("rejects an edge to a missing node", () => {
    const bad: GraphJson = { ...mini, edges: [...mini.edges, { s: "P1", t: "NOPE", type: "OWNS" }] };
    expect(() => GameGraph.load(bad)).toThrow(/missing node/);
  });

  it("rejects an unknown kind", () => {
    const bad = { ...mini, nodes: [...mini.nodes, { id: "Q9", name: "x", kind: "Planet", fame: 1 }] } as unknown as GraphJson;
    expect(() => GameGraph.load(bad)).toThrow(/unknown kind/);
  });
});

describe("neighbours", () => {
  const g = GameGraph.load(MINI);

  it("lists neighbours by fame, with relationship and direction", () => {
    const n = g.neighbours("T1");
    expect(n.map((x) => x.id)).toEqual(["P1", "P4", "S1", "L1"]);
    expect(n[0]!.rels).toEqual([{ type: "OWNS", outgoing: false }]);
    expect(n[2]!.rels).toEqual([{ type: "HOME_GROUND", outgoing: true }]);
  });

  it("merges two relationships to the same neighbour into one entry", () => {
    const list = g.neighbours("F1").filter((x) => x.id === "P2");
    expect(list).toHaveLength(1);
    expect(list[0]!.rels.map((r) => r.type).sort()).toEqual(["ACTED_IN", "DIRECTED"]);
  });

  it("returns [] for an unknown id", () => {
    expect(g.neighbours("NOPE")).toEqual([]);
  });

  it("limits to the top N but q searches all neighbours", () => {
    const hub: GraphJson = {
      nodes: [
        { id: "H", name: "Hub", kind: "Person", fame: 100 },
        ...Array.from({ length: 60 }, (_, i) => ({ id: `F${i}`, name: `Film ${i}`, kind: "Film" as const, fame: i })),
      ],
      edges: Array.from({ length: 60 }, (_, i) => ({ s: "H", t: `F${i}`, type: "ACTED_IN" as const })),
    };
    const hg = GameGraph.load(hub);
    const top = hg.neighbours("H");
    expect(top).toHaveLength(40);
    expect(top[0]!.fame).toBe(59);
    expect(top.every((x, i) => i === 0 || top[i - 1]!.fame >= x.fame)).toBe(true);
    expect(top.some((x) => x.id === "F3")).toBe(false);

    expect(hg.neighbours("H", { q: "film 3" }).map((x) => x.id)).toContain("F3");
    expect(hg.neighbours("H", { q: "FILM 3" }).map((x) => x.id)).toContain("F3");
    expect(hg.neighbours("H", { limit: 5 })).toHaveLength(5);
  });
});

describe("isValidMove", () => {
  const g = GameGraph.load(MINI);
  it("accepts an edge in either direction", () => {
    expect(g.isValidMove("P1", "F1")).toBe(true);
    expect(g.isValidMove("F1", "P1")).toBe(true);
  });
  it("rejects non-adjacent, self and unknown ids", () => {
    expect(g.isValidMove("P1", "P3")).toBe(false);
    expect(g.isValidMove("P1", "P1")).toBe(false);
    expect(g.isValidMove("P1", "NOPE")).toBe(false);
    expect(g.isValidMove("NOPE", "P1")).toBe(false);
  });
});

describe("relsBetween", () => {
  const g = GameGraph.load(MINI);
  it("gives the relationship(s) and direction seen from the first node", () => {
    expect(g.relsBetween("P1", "T1")).toEqual([{ type: "OWNS", outgoing: true }]);
    expect(g.relsBetween("T1", "P1")).toEqual([{ type: "OWNS", outgoing: false }]);
    expect(g.relsBetween("F1", "P2").map((r) => r.type).sort()).toEqual(["ACTED_IN", "DIRECTED"]);
    expect(g.relsBetween("P1", "P3")).toEqual([]);
    expect(g.relsBetween("P1", "NOPE")).toEqual([]);
  });
});

describe("shortestPath", () => {
  const g = GameGraph.load(MINI);
  it("finds hand-checked lengths", () => {
    expect(g.shortestPath("P1", "C1")?.len).toBe(3);
    expect(g.shortestPath("P1", "P3")?.len).toBe(4);
    expect(g.shortestPath("P5", "P3")?.len).toBe(5);
  });
  it("returns ids, names and relationship types along the path", () => {
    const p = g.shortestPath("P1", "C1")!;
    expect(p.ids).toEqual(["P1", "T1", "S1", "C1"]);
    expect(p.names).toEqual(["Actor One", "Team One", "Stadium One", "City One"]);
    expect(p.rels).toEqual(["OWNS", "HOME_GROUND", "LOCATED_IN"]);
  });
  it("returns null beyond 6 hops, across components, or for unknown ids", () => {
    expect(g.shortestPath("X1", "P3")).toBeNull(); // 7 hops
    expect(g.shortestPath("P1", "Z1")).toBeNull();
    expect(g.shortestPath("P1", "NOPE")).toBeNull();
  });
  it("handles start = target", () => {
    expect(g.shortestPath("P1", "P1")?.len).toBe(0);
  });
});

describe("pickPair", () => {
  const ALL: PoolRule[] = [{ label: "all", where: "true", limit: 500 }];
  const grid = GameGraph.load(gridGraph(6), { pool: ALL }); // corners have degree 2, so they're left out of the pool

  it("pool only holds nodes with degree >= 3", () => {
    expect(grid.pool).toHaveLength(32);
    expect(grid.pool).not.toContain("G0_0");
  });

  it("pool rules apply per kind with their own limits", () => {
    const g = GameGraph.load(gridGraph(6, true), {
      pool: [
        { label: "films", where: "n.kind = 'Film'", limit: 5 },
        { label: "cities", where: "n.kind = 'City'", limit: 3 },
      ],
    });
    expect(g.pool).toHaveLength(8);
    expect(g.pool.filter((id) => g.category(id) === "Film")).toHaveLength(5);
    expect(g.pool.filter((id) => g.category(id) === "City")).toHaveLength(3);
  });

  it("always returns par 3-5, and no repeats when excluding", () => {
    const rng = mulberry32(42);
    const used = new Set<string>();
    for (let i = 0; i < 30; i++) {
      const p = grid.pickPair({ rng, exclude: used, cross: false });
      expect(p.par).toBeGreaterThanOrEqual(3);
      expect(p.par).toBeLessThanOrEqual(5);
      expect(p.path.len).toBe(p.par);
      expect(p.path.ids[0]).toBe(p.start.id);
      expect(p.path.ids.at(-1)).toBe(p.target.id);
      expect(grid.pool).toContain(p.start.id);
      expect(grid.pool).toContain(p.target.id);
      const key = pairKey(p.start.id, p.target.id);
      expect(used.has(key)).toBe(false);
      used.add(key);
    }
  });

  it("is repeatable with the same seed", () => {
    const a = grid.pickPair({ rng: mulberry32(7) });
    const b = grid.pickPair({ rng: mulberry32(7) });
    expect([a.start.id, a.target.id]).toEqual([b.start.id, b.target.id]);
  });

  it("throws when no pair qualifies", () => {
    const k = GameGraph.load(cliqueGraph(6), { pool: ALL });
    expect(() => k.pickPair({ rng: mulberry32(1), maxTries: 20 })).toThrow(/pair with par/);
  });

  describe("hub rule", () => {
    it("viaHub is true if ANY shortest route has a hub as a middle stop", () => {
      const g = GameGraph.load(MINI, { hubDegree: 3 }); // Team One (4 links) is a hub
      expect(g.hubs).toEqual(["T1"]);
      expect(g.viaHub("P1", "C1")).toBe(true); // only route: P1-T1-S1-C1
      expect(g.viaHub("P1", "P3")).toBe(true); // two routes, one through T1
      expect(g.viaHub("P2", "P3")).toBe(false); // P2-F2-P3
      expect(g.viaHub("T1", "C1")).toBe(false); // hub as an endpoint doesn't count
    });

    // 7×7 grid (max 4 links per cell) plus a hub H with 6 links to the edges of the grid.
    const withHub = gridGraph(7);
    withHub.nodes.push({ id: "H", name: "Hub", kind: "City", fame: 10 });
    for (const c of ["G0_0", "G0_6", "G6_0", "G6_6", "G0_3", "G6_3"]) withHub.edges.push({ s: c, t: "H", type: "LOCATED_IN" });
    const adjH = adjacency(withHub);
    const NOT_H: PoolRule[] = [{ label: "all but H", where: "n.id <> 'H'", limit: 500 }];

    it("pickPair never returns a pair whose shortest routes can pass through a hub", () => {
      const g = GameGraph.load(withHub, { pool: NOT_H, hubDegree: 5 });
      expect(g.hubs).toEqual(["H"]);
      const rng = mulberry32(8);
      for (let i = 0; i < 40; i++) {
        const p = g.pickPair({ rng, cross: false });
        expect(onSomeShortestPath(adjH, p.start.id, p.target.id, "H"), `${p.start.id}->${p.target.id}`).toBe(false);
      }
    });

    it("without the rule, some picks do go through the hub (so the test above means something)", () => {
      const g = GameGraph.load(withHub, { pool: NOT_H, hubDegree: Infinity });
      expect(g.hubs).toEqual([]);
      const rng = mulberry32(8);
      let via = 0;
      for (let i = 0; i < 40; i++) {
        const p = g.pickPair({ rng, cross: false });
        if (onSomeShortestPath(adjH, p.start.id, p.target.id, "H")) via++;
      }
      expect(via).toBeGreaterThan(0);
    });
  });

  describe("category mix", () => {
    const mixed = GameGraph.load(gridGraph(7, true), { pool: ALL });

    it("cross: true gives different categories, cross: false the same", () => {
      const rng = mulberry32(3);
      for (let i = 0; i < 15; i++) {
        const a = mixed.pickPair({ rng, cross: true });
        expect(mixed.category(a.start.id)).not.toBe(mixed.category(a.target.id));
        expect(a.cross).toBe(true);
        const b = mixed.pickPair({ rng, cross: false });
        expect(mixed.category(b.start.id)).toBe(mixed.category(b.target.id));
        expect(b.cross).toBe(false);
      }
    });

    it("falls back to a same-category pair when a cross pair is impossible", () => {
      const p = grid.pickPair({ rng: mulberry32(5), cross: true }); // grid is all Cities
      expect(p.cross).toBe(false);
      expect(p.par).toBeGreaterThanOrEqual(3);
    });

    it("by default about half the rounds cross categories", () => {
      const rng = mulberry32(99);
      let crossed = 0;
      for (let i = 0; i < 60; i++) {
        const p = mixed.pickPair({ rng });
        expect(p.cross).toBe(mixed.category(p.start.id) !== mixed.category(p.target.id));
        if (p.cross) crossed++;
      }
      expect(crossed).toBeGreaterThan(18);
      expect(crossed).toBeLessThan(42);
    });
  });
});
