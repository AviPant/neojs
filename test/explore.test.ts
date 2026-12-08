// Explore mode: GET /api/path (shortest + all shortest routes) and GET /api/random-pair, on the real store.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExploreResult } from "@sdr/shared/types";
import { createServer, type AppServer } from "../server/src/index";
import { GameGraph, MAX_PAR, MIN_PAR } from "../server/src/graph";

const graph = GameGraph.open("data/six-degrees.rl");
const SRK = "Q9535";
const SATYAJIT_RAY = "Q8873";
const INDIA_TEAM = "Q1143793"; // a hub: degree 300+
const MUMBAI = "Q1156";

describe("Explore API", () => {
  let server: AppServer;
  let url: string;
  beforeAll(async () => {
    server = createServer({ graph, webDist: join(tmpdir(), "no-web-dist-here") });
    ({ url } = await server.listen(0, "127.0.0.1"));
  });
  afterAll(() => server.close());

  const get = async <T,>(path: string) => {
    const res = await fetch(url + path);
    return { status: res.status, body: (await res.json()) as T };
  };

  it("Shah Rukh Khan to Satyajit Ray: 3 hops, with the Cypher and the relationships read in route order", async () => {
    const { status, body } = await get<ExploreResult>(`/api/path?from=${SRK}&to=${SATYAJIT_RAY}`);
    expect(status).toBe(200);
    expect(body.len).toBe(3);
    expect(body.paths[0]).toEqual(graph.shortestPath(SRK, SATYAJIT_RAY)!.ids);
    expect(body.cypher.shortest).toMatch(/shortestPath/);
    expect(body.cypher.all).toMatch(/allShortestPaths/);
    expect(body.ms.shortest).toBeGreaterThanOrEqual(0);
    // SRK owns KKR: read from SRK's side, OWNS is outgoing
    const [a, b] = body.paths[0]!;
    expect(body.links[`${a}|${b}`]).toContainEqual({ type: "OWNS", outgoing: true });
  });

  it("every shortest route has the same length, is distinct, and every hop is a real edge", async () => {
    const { body } = await get<ExploreResult>(`/api/path?from=${INDIA_TEAM}&to=${MUMBAI}`);
    expect(body.paths.length).toBeGreaterThan(1);
    expect(new Set(body.paths.map((p) => p.join("|"))).size).toBe(body.paths.length);
    for (const p of body.paths) {
      expect(p.length - 1).toBe(body.len);
      expect(p[0]).toBe(INDIA_TEAM);
      expect(p.at(-1)).toBe(MUMBAI);
      for (let i = 1; i < p.length; i++) {
        expect(graph.isValidMove(p[i - 1]!, p[i]!)).toBe(true);
        expect(body.links[`${p[i - 1]}|${p[i]}`]?.length).toBeGreaterThan(0);
      }
      for (const id of p) expect(body.nodes[id]?.name).toBeTruthy();
    }
  });

  it("caps the routes at 25 and says there were more (a pair joined through a hub)", async () => {
    const { body } = await get<ExploreResult>(`/api/path?from=${INDIA_TEAM}&to=${MUMBAI}`);
    expect(body.paths).toHaveLength(25);
    expect(body.more).toBe(true);
  });

  it("a single shortest route is not reported as more", async () => {
    const { body } = await get<ExploreResult>(`/api/path?from=${SRK}&to=${SATYAJIT_RAY}`);
    expect(body.more).toBe(false);
    expect(body.paths.length).toBeGreaterThanOrEqual(1);
  });

  it("refuses the same entity twice, unknown ids and missing parameters", async () => {
    expect((await get(`/api/path?from=${SRK}&to=${SRK}`)).status).toBe(400);
    expect((await get(`/api/path?from=${SRK}&to=Q0`)).status).toBe(404);
    expect((await get(`/api/path?from=${SRK}`)).status).toBe(400);
  });

  it("Surprise me: a fair pair from the game's picker", async () => {
    const { status, body } = await get<{ from: { id: string }; to: { id: string }; par: number }>("/api/random-pair");
    expect(status).toBe(200);
    expect(body.par).toBeGreaterThanOrEqual(MIN_PAR);
    expect(body.par).toBeLessThanOrEqual(MAX_PAR);
    expect(graph.shortestPath(body.from.id, body.to.id)!.len).toBe(body.par);
  });
});

describe("GameGraph.explore", () => {
  it("no route within 6 hops: len null, no paths", () => {
    const g = GameGraph.load({
      nodes: [
        { id: "Q1", name: "A", kind: "Person", fame: 1 },
        { id: "Q2", name: "B", kind: "Person", fame: 1 },
      ],
      edges: [],
    });
    expect(g.explore("Q1", "Q2")).toMatchObject({ len: null, paths: [], more: false });
  });
});
