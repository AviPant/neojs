/**
 * npm run data:build: write data/graph.json into the single-file Relate store data/six-degrees.rl.
 *
 *   npm run data:build                 build if graph.json changed since the last build (else: "up to date")
 *   npm run data:build -- --force      build anyway
 *   npm run data:build -- --out x.rl   build somewhere else (tests)
 *
 * Rebuilding the same data does not give a byte-identical file, so an unchanged graph is never rewritten (that would
 * add a new binary to git history for nothing). The writing happens in a child process: the Relate Node client has no
 * close(), and on Windows the file can only be swapped in and reopened once the writer has exited.
 */
import { spawnSync } from "node:child_process";
import { existsSync, renameSync, rmSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Database } from "@relate/relate";
import { CYPHER } from "../server/src/graph";
import { GRAPH_JSON, ROOT, STORE_FILE, missingOverrides, readGraphJson, readMeta, relateVersion, sourceHash, writeStore } from "../server/src/store";

const SELF = fileURLToPath(import.meta.url);
const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

/** Run this script again as a child (same node, same tsx loader) and return its stdout. */
function child(...childArgs: string[]): string {
  const r = spawnSync(process.execPath, [...process.execArgv, SELF, ...childArgs], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  if (r.status !== 0) throw new Error(`build step "${childArgs[0]}" failed (exit ${r.status})`);
  return r.stdout;
}

interface Inspect {
  meta: ReturnType<typeof readMeta>;
  nodes: number;
  edges: number;
  index: boolean;
}

// ---- child: write a new store ----
if (args[0] === "--write") {
  writeStore(args[1]!, readGraphJson());
  process.exit(0);
}

// ---- child: open a store read-only and describe it ----
if (args[0] === "--inspect") {
  const conn = Database.open(args[1]!, { readOnly: true }).connect();
  const index = conn.query("SHOW INDEXES").rows.some((r) => r.name === "entity_id");
  const nodes = conn.query(CYPHER.allEntities).rows.length;
  const edges = Number(conn.query(CYPHER.edgeCount).single().n);
  const out: Inspect = { meta: readMeta(conn), nodes, edges, index };
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
}

// ---- the build ----
const out = resolve(flag("--out") ?? STORE_FILE);
const force = args.includes("--force");
const t0 = performance.now();

const data = readGraphJson();
const missing = missingOverrides(data);
if (missing.length) {
  console.error(`data/overrides.json has edges that data/graph.json lacks (run npm run data to merge them):\n  ${missing.join("\n  ")}`);
  process.exit(1);
}
const hash = sourceHash(data);
const version = relateVersion();
const show = relative(ROOT, out) || out;

if (!force && existsSync(out)) {
  const now = JSON.parse(child("--inspect", out)) as Inspect;
  if (now.meta?.sourceHash === hash && now.meta.relate === version && now.index) {
    console.log(`${show} is up to date with ${relative(ROOT, GRAPH_JSON)} (${now.nodes} nodes, ${now.edges} edges). Use --force to rebuild.`);
    process.exit(0);
  }
}

const tmp = out.replace(/\.rl$/, "") + ".tmp.rl";
rmSync(tmp, { force: true });
child("--write", tmp);
try {
  renameSync(tmp, out);
} catch (e) {
  rmSync(tmp, { force: true });
  const code = (e as NodeJS.ErrnoException).code;
  console.error(
    code === "EBUSY" || code === "EPERM" || code === "EACCES"
      ? `Could not replace ${show}: another program has it open. Stop the game server (and any relate CLI) and run this again.`
      : String(e),
  );
  process.exit(1);
}

// read it back from a fresh process: it must open read-only, hold the whole graph and the index
const check = JSON.parse(child("--inspect", out)) as Inspect;
const ok = check.meta?.sourceHash === hash && check.nodes === data.nodes.length && check.edges === data.edges.length && check.index;
if (!ok) {
  console.error(`The new store did not check out: ${JSON.stringify(check)}`);
  process.exit(1);
}
const kb = Math.round(statSync(out).size / 1024);
console.log(
  `Wrote ${show}: ${check.nodes} nodes, ${check.edges} edges, index entity_id, ${kb} KB, Relate ${version}, ${Math.round(performance.now() - t0)} ms.`,
);
