// The persistent store: data/six-degrees.rl is a single-file Relate database built from data/graph.json and
// committed, and the server opens it read-only.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { Database } from "@relate/relate";
import { GameGraph } from "../server/src/graph";
import { STORE_FILE, missingOverrides, readGraphJson, readMeta, relateVersion, sourceHash } from "../server/src/store";

const data = readGraphJson();
const conn = Database.open(STORE_FILE, { readOnly: true }).connect();

describe("data/six-degrees.rl (committed)", () => {
  it("was built from the current data/graph.json (if not: npm run data:build, then commit it)", () => {
    const meta = readMeta(conn);
    expect(meta, "no Meta node: not built by scripts/build-store.ts").not.toBeNull();
    expect(meta!.sourceHash, "data/graph.json changed since the store was built: run npm run data:build").toBe(sourceHash(data));
    expect(meta).toMatchObject({ nodes: data.nodes.length, edges: data.edges.length, relate: relateVersion() });
  });

  it("holds the entity id index", () => {
    const idx = conn.query("SHOW INDEXES").rows.find((r) => r.name === "entity_id");
    expect(idx).toMatchObject({ labelsOrTypes: ["Entity"], properties: ["id"] });
  });

  it("gives back every entity exactly as graph.json has it", () => {
    const g = GameGraph.open(STORE_FILE);
    // aliases live only in the search key (see search tests), never on the entity sent to clients
    for (const { aliases: _aliases, ...n } of data.nodes) expect(g.getNode(n.id)).toEqual({ ...n, fame: Math.trunc(n.fame) });
  });

  it("is opened read-only: writes are refused", () => {
    expect(() => conn.query("CREATE (:Entity {id: 'Qtest'})")).toThrow();
    expect(conn.query("MATCH (n:Entity {id: 'Qtest'}) RETURN count(n) AS n").single().n).toBe(0);
  });

  it("includes every hand-checked override edge", () => {
    expect(missingOverrides(data)).toEqual([]);
  });

  it("a missing store fails with the command that builds it", () => {
    expect(() => GameGraph.open(join(tmpdir(), "no-such-store.rl"))).toThrow(/npm run data:build/);
  });
});

describe("npm run data:build", () => {
  const dir = mkdtempSync(join(tmpdir(), "sdr-store-"));
  const out = join(dir, "test.rl");
  const build = (...args: string[]) =>
    spawnSync(process.execPath, ["--import", "tsx", "scripts/build-store.ts", "--out", out, ...args], { encoding: "utf8" });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("writes a fresh store that opens read-only, then leaves an up-to-date one alone", () => {
    const first = build();
    expect(first.status, first.stderr).toBe(0);
    expect(first.stdout).toMatch(/Wrote .*3\d{3} nodes, \d+ edges, index entity_id/);
    expect(existsSync(out)).toBe(true);
    expect(existsSync(out.replace(/\.rl$/, ".tmp.rl"))).toBe(false);

    const second = build();
    expect(second.status, second.stderr).toBe(0);
    expect(second.stdout).toMatch(/up to date/);
  }, 60_000);
});
