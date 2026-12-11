/**
 * Six Degrees Race server: Express (REST + the built web app) and Socket.IO (the game).
 *   npm start / npm run dev   → listens on PORT (default 3000)
 */
import { existsSync } from "node:fs";
import { createServer as createHttp, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import express, { type Express } from "express";
import { Server } from "socket.io";
import type { ClientToServerEvents, ServerToClientEvents } from "@sdr/shared/types";
import { GameGraph } from "./graph";
import { Rooms, type Clock } from "./rooms";
import { STORE_FILE } from "./store";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

export interface ServerOptions {
  /** An open graph, or the path of the Relate store to open read-only (default data/six-degrees.rl). */
  graph?: GameGraph;
  storePath?: string;
  clock?: Clock;
  rounds?: number;
  roundMs?: number;
  betweenMs?: number;
  graceMs?: number;
  rng?: () => number;
  /** Folder with the built web app. Default web/dist (served only if it exists). */
  webDist?: string;
}

export interface AppServer {
  app: Express;
  http: HttpServer;
  io: Server<ClientToServerEvents, ServerToClientEvents>;
  rooms: Rooms;
  graph: GameGraph;
  listen(port?: number, host?: string): Promise<{ port: number; url: string }>;
  close(): Promise<void>;
}

export function createServer(opts: ServerOptions = {}): AppServer {
  const graph = opts.graph ?? GameGraph.open(opts.storePath ?? STORE_FILE);
  const app = express();
  app.disable("x-powered-by");
  const http = createHttp(app);
  const io = new Server<ClientToServerEvents, ServerToClientEvents>(http);
  const rooms = new Rooms(io as never, {
    graph,
    clock: opts.clock,
    rounds: opts.rounds,
    roundMs: opts.roundMs,
    betweenMs: opts.betweenMs,
    graceMs: opts.graceMs,
    rng: opts.rng,
  });

  // ---------- REST ----------
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, nodes: graph.stats.nodes, edges: graph.stats.edges, rooms: rooms.count });
  });

  app.get("/api/node/:id/neighbours", (req, res) => {
    const node = graph.getNode(req.params.id);
    if (!node) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const q = typeof req.query.q === "string" ? req.query.q.slice(0, 100) : undefined;
    const limit = Number(req.query.limit ?? 40);
    res.json({ node, neighbours: graph.neighbours(node.id, { q, limit: Number.isFinite(limit) ? limit : 40 }) });
  });

  app.get("/api/search", (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
    if (q.length < 2) {
      res.status(400).json({ error: "q must be at least 2 characters" });
      return;
    }
    const limit = Number(req.query.limit ?? 20);
    res.json({ results: graph.search(q, Number.isFinite(limit) ? limit : 20) });
  });

  // Explore mode: how two entities connect (shortest route, every shortest route, the Cypher and its timing)
  app.get("/api/path", (req, res) => {
    const from = typeof req.query.from === "string" ? req.query.from : "";
    const to = typeof req.query.to === "string" ? req.query.to : "";
    if (!from || !to) {
      res.status(400).json({ error: "from and to are required" });
      return;
    }
    if (from === to) {
      res.status(400).json({ error: "same_entity" });
      return;
    }
    const result = graph.explore(from, to);
    if (!result) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.json(result);
  });

  // Explore mode's "Surprise me": a fair, well-known pair from the game's own pair picker
  app.get("/api/random-pair", (_req, res) => {
    try {
      const pair = graph.pickPair();
      res.json({ from: pair.start, to: pair.target, par: pair.par });
    } catch {
      res.status(503).json({ error: "no_pair" });
    }
  });

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "not_found" });
  });

  // ---------- web app (built by Vite, from Day 3) ----------
  const webDist = opts.webDist ?? join(ROOT, "web", "dist");
  if (existsSync(join(webDist, "index.html"))) {
    app.use(express.static(webDist));
    app.use((req, res, next) => {
      if (req.method !== "GET") return next();
      res.sendFile(join(webDist, "index.html")); // client-side routes, e.g. /room/4F7K
    });
  }

  return {
    app,
    http,
    io,
    rooms,
    graph,
    listen: (port = 3000, host?: string) =>
      new Promise((resolveListen, reject) => {
        http.once("error", reject);
        const done = () => {
          const addr = http.address() as AddressInfo;
          // a wildcard address isn't one you can open: show localhost instead
          const shown = !host || host === "0.0.0.0" || host === "::" ? "localhost" : host;
          resolveListen({ port: addr.port, url: `http://${shown}:${addr.port}` });
        };
        if (host) http.listen(port, host, done);
        else http.listen(port, done);
      }),
    close: () =>
      new Promise<void>((r) => {
        rooms.close();
        void io.close(() => r());
      }),
  };
}

// ---------- run directly ----------
const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  try {
    process.loadEnvFile?.(join(ROOT, ".env")); // Node 20.12+; optional
  } catch {
    // no .env file: fine, the game needs no settings
  }
  const port = Number(process.env.PORT) || 3000;
  // every interface by default: friends on the same Wi-Fi can join, and hosts like Render can route to it
  const host = process.env.HOST || "0.0.0.0";
  // Testing shortcut (defaults: 5 rounds of 90 s): ROUNDS=2 ROUND_SECONDS=30 npm run dev
  const envInt = (name: string, min: number, max: number) => {
    const v = Number(process.env[name]);
    return Number.isInteger(v) && v >= min && v <= max ? v : undefined;
  };
  const rounds = envInt("ROUNDS", 1, 10);
  const roundSeconds = envInt("ROUND_SECONDS", 10, 600);
  let server: AppServer;
  try {
    server = createServer({ ...(rounds ? { rounds } : {}), ...(roundSeconds ? { roundMs: roundSeconds * 1000 } : {}) });
  } catch (e) {
    // e.g. the store is missing: say so plainly, no stack trace
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
  if (rounds || roundSeconds) console.log(`Testing settings: ${rounds ?? 5} rounds of ${roundSeconds ?? 90} s`);
  const { stats } = server.graph;
  server
    .listen(port, host)
    .then(({ url }) => {
      console.log(`Graph: opened data/six-degrees.rl read-only in Relate (${stats.nodes} nodes, ${stats.edges} edges, ${stats.ms} ms)`);
      console.log(`Six Degrees Race running at ${url}`);
    })
    .catch((e: NodeJS.ErrnoException) => {
      console.error(e.code === "EADDRINUSE" ? `Port ${port} is in use. Set PORT in .env to use another.` : e);
      process.exit(1);
    });
  const stop = () => void server.close().then(() => process.exit(0));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
