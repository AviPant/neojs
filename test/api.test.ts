import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type AppServer } from "../server/src/index";
import { GameGraph } from "../server/src/graph";

const graph = GameGraph.open("data/six-degrees.rl");
const SRK = "Q9535";

describe("REST API", () => {
  let server: AppServer;
  let url: string;
  beforeAll(async () => {
    server = createServer({ graph, webDist: join(tmpdir(), "no-web-dist-here") });
    ({ url } = await server.listen(0, "127.0.0.1"));
  });
  afterAll(() => server.close());

  const get = async (path: string) => {
    const res = await fetch(url + path);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  it("GET /api/health", async () => {
    const { status, body } = await get("/api/health");
    expect(status).toBe(200);
    expect(body).toEqual({ ok: true, nodes: graph.stats.nodes, edges: graph.stats.edges, rooms: 0 });
  });

  it("GET /api/node/:id/neighbours: top 40 by fame, ?limit, ?q over all neighbours, 404", async () => {
    const top = await get(`/api/node/${SRK}/neighbours`);
    expect(top.status).toBe(200);
    expect((top.body.node as { name: string }).name).toBe("Shah Rukh Khan");
    const list = top.body.neighbours as { id: string; fame: number; rels: unknown[] }[];
    expect(list).toHaveLength(40);
    expect(list.every((n, i) => i === 0 || list[i - 1]!.fame >= n.fame)).toBe(true);
    expect(list[0]!.rels.length).toBeGreaterThan(0);

    expect(((await get(`/api/node/${SRK}/neighbours?limit=5`)).body.neighbours as unknown[]).length).toBe(5);

    const all = graph.neighbours(SRK, { limit: 500 });
    const hidden = all[all.length - 1]!; // least famous, not in the top 40
    const q = await get(`/api/node/${SRK}/neighbours?q=${encodeURIComponent(hidden.name)}`);
    expect((q.body.neighbours as { id: string }[]).map((n) => n.id)).toContain(hidden.id);

    expect((await get("/api/node/Q0/neighbours")).status).toBe(404);
  });

  it("GET /api/search", async () => {
    const { status, body } = await get("/api/search?q=khan");
    expect(status).toBe(200);
    const results = body.results as { name: string; fame: number }[];
    expect(results[0]!.name).toBe("Shah Rukh Khan"); // a word that starts with "khan", and the most famous
    expect(results.some((r) => r.name === "Aamir Khan")).toBe(true);
    expect((await get("/api/search?q=k")).status).toBe(400);
    expect((await get("/api/nope")).status).toBe(404);
  });
});

describe("serving the web app", () => {
  it("serves web/dist and falls back to index.html for client routes", async () => {
    const dist = mkdtempSync(join(tmpdir(), "sdr-web-"));
    writeFileSync(join(dist, "index.html"), "<!doctype html><title>Six Degrees Race</title>");
    const server = createServer({ graph, webDist: dist });
    const { url } = await server.listen(0, "127.0.0.1");
    try {
      expect(await (await fetch(url + "/")).text()).toContain("Six Degrees Race");
      expect(await (await fetch(url + "/room/4F7K")).text()).toContain("Six Degrees Race");
      expect((await fetch(url + "/api/health")).headers.get("content-type")).toContain("json");
    } finally {
      await server.close();
    }
  });
});
