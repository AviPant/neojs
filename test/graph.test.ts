import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { GameGraph, pairKey } from "../server/src/graph";
import type { GraphJson } from "@sdr/shared/types";
import { cliqueGraph, gridGraph, mulberry32 } from "./helpers";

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
  const grid = GameGraph.load(gridGraph(6)); // corners have degree 2, so they're left out of the pool

  it("pool only holds nodes with degree >= 3", () => {
    expect(grid.pool).toHaveLength(32);
    expect(grid.pool).not.toContain("G0_0");
  });

  it("always returns par 3-5, and no repeats when excluding", () => {
    const rng = mulberry32(42);
    const used = new Set<string>();
    for (let i = 0; i < 30; i++) {
      const p = grid.pickPair({ rng, exclude: used });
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
    const k = GameGraph.load(cliqueGraph(6));
    expect(() => k.pickPair({ rng: mulberry32(1), maxTries: 20 })).toThrow(/no pair/);
  });
});
