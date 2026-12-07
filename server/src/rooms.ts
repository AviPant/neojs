/**
 * Rooms and players over Socket.IO: room codes, join/leave, host, reconnects,
 * and the timers that drive game.ts (round end, pause between rounds, reconnect grace).
 */
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import type { Server, Socket } from "socket.io";
import {
  MAX_PLAYERS,
  NAME_MAX,
  ROUND_MS,
  TOTAL_ROUNDS,
  type AckResult,
  type ClientToServerEvents,
  type ErrorCode,
  type GameEnd,
  type RoomState,
  type RoomStatus,
  type RoundEnd,
  type ServerToClientEvents,
} from "@sdr/shared/types";
import { Game, type GraphApi } from "./game";
import { CYPHER } from "./graph";

/** Time source + timers. Real by default; tests pass a manual clock. */
export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
};

export interface RoomOptions {
  graph: GraphApi;
  clock?: Clock;
  rounds?: number;
  roundMs?: number;
  /** pause on the results screen before the next round. Default 10 s */
  betweenMs?: number;
  /** how long a disconnected player keeps their place. Default 60 s */
  graceMs?: number;
  rng?: () => number;
}

interface SocketData {
  code?: string;
  playerId?: string;
}
type IO = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;
type Sock = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

/** Player colours in join order ("you" is always lime on your own screen). */
/** Player colour slots in join order; the web app maps each to a palette token (--color-p1 … --color-p6). */
const COLORS = ["p1", "p2", "p3", "p4", "p5", "p6"];
/** No 0/O or 1/I, so codes are easy to read out loud. */
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

interface Player {
  id: string;
  name: string;
  color: string;
  token: string;
  socketId: string | null;
  joinedSeq: number;
  graceTimer: unknown;
}

interface Room {
  code: string;
  players: Map<string, Player>;
  hostId: string;
  status: RoomStatus;
  game: Game | null;
  /** round-end or next-round timer */
  timer: unknown;
  /** the last round:end, without serverNow (added on every send) */
  lastEnd: Omit<RoundEnd, "serverNow"> | null;
  seq: number;
}

export class Rooms {
  private readonly rooms = new Map<string, Room>();
  private readonly clock: Clock;
  private readonly betweenMs: number;
  private readonly graceMs: number;

  constructor(
    private readonly io: IO,
    private readonly opts: RoomOptions,
  ) {
    this.clock = opts.clock ?? realClock;
    this.betweenMs = opts.betweenMs ?? 10_000;
    this.graceMs = opts.graceMs ?? 60_000;
    io.on("connection", (socket) => this.bind(socket));
  }

  get count(): number {
    return this.rooms.size;
  }

  /** Room state, for tests and /api/health. */
  state(code: string): RoomState | null {
    const room = this.rooms.get(code);
    return room ? this.roomState(room) : null;
  }

  /** Stop every timer (server shutdown). */
  close(): void {
    for (const room of this.rooms.values()) this.dropRoom(room);
  }

  // ---------------------------------------------------------------------------
  // Socket handlers
  // ---------------------------------------------------------------------------

  private bind(socket: Sock): void {
    this.handle(socket, "room:create", (p) => this.create(socket, p));
    this.handle(socket, "room:join", (p) => this.join(socket, p));
    this.handle(socket, "room:leave", () => this.leave(socket));
    this.handle(socket, "game:start", () => this.startGame(socket));
    this.handle(socket, "round:move", (p) => this.move(socket, p));
    this.handle(socket, "round:undo", () => this.undo(socket));
    this.handle(socket, "round:hint", () => this.hint(socket));
    this.handle(socket, "bot:add", () => ({ ok: false, error: "not_implemented" }));
    socket.on("disconnect", () => this.disconnected(socket));
  }

  /**
   * Register a handler that never throws and always answers the ack.
   * The ack is the last argument if it's a function (clients may omit the payload or the ack).
   */
  private handle(socket: Sock, event: keyof ClientToServerEvents, fn: (payload: unknown) => AckResult<object>): void {
    (socket as unknown as { on(e: string, cb: (...args: unknown[]) => void): void }).on(event, (...args: unknown[]) => {
      const last = args[args.length - 1];
      const ack = typeof last === "function" ? (last as (r: unknown) => void) : () => {};
      const payload = typeof last === "function" ? args.slice(0, -1)[0] : args[0];
      let res: AckResult<object>;
      try {
        res = fn(payload);
      } catch (e) {
        console.error(`[rooms] ${event} failed:`, e);
        res = { ok: false, error: "bad_request" };
      }
      ack(res);
    });
  }

  private create(socket: Sock, p: unknown): AckResult<{ code: string; playerId: string; token: string }> {
    const name = cleanName((p as { name?: unknown } | null)?.name);
    if (!name) return fail("bad_request");
    this.leaveCurrent(socket);

    let code: string;
    do code = Array.from({ length: 4 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join("");
    while (this.rooms.has(code));

    const room: Room = { code, players: new Map(), hostId: "", status: "lobby", game: null, timer: null, lastEnd: null, seq: 0 };
    this.rooms.set(code, room);
    const player = this.addPlayer(room, name);
    room.hostId = player.id;
    this.attach(socket, room, player);
    this.broadcastState(room);
    return { ok: true, code, playerId: player.id, token: player.token };
  }

  private join(socket: Sock, p: unknown): AckResult<{ code: string; playerId: string; token: string }> {
    const body = (p ?? {}) as { code?: unknown; name?: unknown; token?: unknown };
    const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
    const room = this.rooms.get(code);
    if (!room) return fail("no_room");

    // Rejoin as the same player (refresh, dropped connection, or a new tab).
    if (typeof body.token === "string") {
      const existing = [...room.players.values()].find((x) => x.token === body.token);
      if (existing) {
        if (socket.data.playerId !== existing.id) this.leaveCurrent(socket);
        this.reconnect(socket, room, existing);
        return { ok: true, code, playerId: existing.id, token: existing.token };
      }
    }

    const name = cleanName(body.name);
    if (!name) return fail("bad_request");
    if (room.players.size >= MAX_PLAYERS) return fail("room_full");
    this.leaveCurrent(socket);

    const player = this.addPlayer(room, uniqueName(room, name));
    room.game?.addPlayer(player.id); // mid-game: watches this round, plays from the next
    this.attach(socket, room, player);
    this.broadcastState(room);
    this.feed(room, `${player.name} joined`, "system");
    this.resync(socket, room, player);
    return { ok: true, code, playerId: player.id, token: player.token };
  }

  private leave(socket: Sock): AckResult {
    const ctx = this.ctx(socket);
    if (!ctx) return fail("not_in_room");
    this.leaveCurrent(socket);
    return { ok: true };
  }

  private startGame(socket: Sock): AckResult {
    const ctx = this.ctx(socket);
    if (!ctx) return fail("not_in_room");
    const { room, player } = ctx;
    if (room.hostId !== player.id) return fail("not_host");
    if (room.status === "playing" || room.status === "results") return fail("already_playing");

    room.game = new Game(this.opts.graph, [...room.players.keys()], {
      rounds: this.opts.rounds ?? TOTAL_ROUNDS,
      roundMs: this.opts.roundMs ?? ROUND_MS,
      rng: this.opts.rng,
    });
    for (const pl of room.players.values()) if (!pl.socketId) room.game.setActive(pl.id, false);
    room.lastEnd = null;
    const ok = this.beginRound(room);
    return ok ? { ok: true } : fail("no_pair");
  }

  private move(socket: Sock, p: unknown): AckResult {
    const ctx = this.ctx(socket);
    if (!ctx?.room.game) return fail(ctx ? "not_playing" : "not_in_room");
    const { room, player } = ctx;
    const toId = (p as { toId?: unknown } | null)?.toId;
    if (typeof toId !== "string") return fail("bad_request");

    const res = room.game!.move(player.id, toId, this.clock.now());
    if (!res.ok) return res;
    this.afterStep(room, player, res.finished ? "finish" : "move");
    return { ok: true };
  }

  private undo(socket: Sock): AckResult {
    const ctx = this.ctx(socket);
    if (!ctx?.room.game) return fail(ctx ? "not_playing" : "not_in_room");
    const { room, player } = ctx;
    const res = room.game!.undo(player.id, this.clock.now());
    if (!res.ok) return res;
    this.afterStep(room, player, "undo");
    return { ok: true };
  }

  /** −20 points (once per place): the mover learns their distance; the others only that a hint was used. */
  private hint(socket: Sock): AckResult<{ away: number | null }> {
    const ctx = this.ctx(socket);
    if (!ctx?.room.game) return fail(ctx ? "not_playing" : "not_in_room");
    const { room, player } = ctx;
    const game = room.game!;
    const res = game.hint(player.id, this.clock.now());
    if (!res.ok) return res;
    if (player.socketId) this.io.to(player.socketId).emit("round:you", game.view(player.id)!);
    if (res.charged) this.feed(room, `${player.name} used a hint`, "system", player.id);
    return { ok: true, away: res.away };
  }

  /** After a move or undo: tell the mover everything, everyone else only the position. */
  private afterStep(room: Room, player: Player, kind: "move" | "undo" | "finish"): void {
    const game = room.game!;
    const you = game.view(player.id)!;
    if (player.socketId) this.io.to(player.socketId).emit("round:you", you);
    const pos = game.position(player.id)!;
    this.io.to(room.code).emit("round:position", { playerId: player.id, ...pos });
    const text =
      kind === "finish"
        ? `${player.name} reached ${pos.at.name} in ${pos.hops} hops!`
        : kind === "undo"
          ? `${player.name} went back to ${pos.at.name}`
          : `${player.name} hopped to ${pos.at.name}`;
    this.feed(room, text, kind === "finish" ? "finish" : "move", player.id);
    this.checkRoundDone(room);
  }

  private disconnected(socket: Sock): void {
    const ctx = this.ctx(socket);
    if (!ctx) return;
    const { room, player } = ctx;
    if (player.socketId !== socket.id) return; // an older socket of a player who already reconnected
    player.socketId = null;
    room.game?.setActive(player.id, false);
    this.broadcastState(room);
    player.graceTimer = this.clock.setTimeout(() => {
      player.graceTimer = null;
      if (!player.socketId) this.removePlayer(room, player, `${player.name} left`);
    }, this.graceMs);
    this.checkRoundDone(room);
  }

  // ---------------------------------------------------------------------------
  // Players
  // ---------------------------------------------------------------------------

  private addPlayer(room: Room, name: string): Player {
    const used = new Set([...room.players.values()].map((p) => p.color));
    const player: Player = {
      id: `p_${randomBytes(5).toString("hex")}`,
      name,
      color: COLORS.find((c) => !used.has(c)) ?? COLORS[room.players.size % COLORS.length]!,
      token: randomUUID(),
      socketId: null,
      joinedSeq: room.seq++,
      graceTimer: null,
    };
    room.players.set(player.id, player);
    return player;
  }

  private attach(socket: Sock, room: Room, player: Player): void {
    player.socketId = socket.id;
    socket.data.code = room.code;
    socket.data.playerId = player.id;
    void socket.join(room.code);
  }

  private reconnect(socket: Sock, room: Room, player: Player): void {
    if (player.graceTimer) {
      this.clock.clearTimeout(player.graceTimer);
      player.graceTimer = null;
    }
    // The newest connection wins: detach an older one (e.g. another tab).
    if (player.socketId && player.socketId !== socket.id) {
      const old = this.io.sockets.sockets.get(player.socketId);
      if (old) {
        old.data.code = undefined;
        old.data.playerId = undefined;
        void old.leave(room.code);
      }
    }
    this.attach(socket, room, player);
    room.game?.setActive(player.id, true);
    this.broadcastState(room);
    this.resync(socket, room, player);
  }

  /** Bring a (re)joining client up to date: the round in progress, or the last results. */
  private resync(socket: Sock, room: Room, player: Player): void {
    const game = room.game!;
    const info = game?.current;
    if (!game || !info) return;
    if (room.status === "playing") {
      socket.emit("round:start", {
        round: info.round,
        totalRounds: game.totalRounds,
        start: info.pair.start,
        target: info.pair.target,
        par: info.pair.par,
        endsAt: info.endsAt,
        serverNow: this.clock.now(),
        playing: game.isPlaying(player.id),
      });
      const you = game.view(player.id);
      if (you) socket.emit("round:you", you);
      for (const other of room.players.values()) {
        const pos = game.position(other.id);
        if (pos && other.id !== player.id) socket.emit("round:position", { playerId: other.id, ...pos });
      }
    } else if (room.lastEnd) {
      socket.emit("round:end", { ...room.lastEnd, serverNow: this.clock.now() });
      if (room.status === "ended") socket.emit("game:end", this.gameEnd(room));
    }
  }

  /** The socket's current room membership, if any, ends now (explicit leave). */
  private leaveCurrent(socket: Sock): void {
    const ctx = this.ctx(socket);
    socket.data.code = undefined;
    socket.data.playerId = undefined;
    if (!ctx) return;
    void socket.leave(ctx.room.code);
    if (ctx.player.socketId === socket.id) this.removePlayer(ctx.room, ctx.player, `${ctx.player.name} left`);
  }

  private removePlayer(room: Room, player: Player, message: string): void {
    if (player.graceTimer) this.clock.clearTimeout(player.graceTimer);
    room.players.delete(player.id);
    room.game?.removePlayer(player.id);

    if (room.players.size === 0) {
      this.dropRoom(room);
      return;
    }
    if (room.hostId === player.id) {
      const next = [...room.players.values()].sort(
        (a, b) => Number(!a.socketId) - Number(!b.socketId) || a.joinedSeq - b.joinedSeq,
      )[0]!;
      room.hostId = next.id;
      message += `. ${next.name} is now the host`;
    }
    this.broadcastState(room);
    this.feed(room, message, "system");
    this.checkRoundDone(room);
  }

  private dropRoom(room: Room): void {
    if (room.timer) this.clock.clearTimeout(room.timer);
    for (const p of room.players.values()) if (p.graceTimer) this.clock.clearTimeout(p.graceTimer);
    room.timer = null;
    this.rooms.delete(room.code);
  }

  private ctx(socket: Sock): { room: Room; player: Player } | null {
    const room = socket.data.code ? this.rooms.get(socket.data.code) : undefined;
    const player = room && socket.data.playerId ? room.players.get(socket.data.playerId) : undefined;
    return room && player ? { room, player } : null;
  }

  // ---------------------------------------------------------------------------
  // Rounds
  // ---------------------------------------------------------------------------

  /** Start the next round. Returns false (and ends the game) if no pair could be found. */
  private beginRound(room: Room): boolean {
    const game = room.game!;
    const now = this.clock.now();
    const res = game.startRound(now);
    if (!res.ok) {
      this.feed(room, "Couldn't find a fair pair for the next round, so the game ends here.", "system");
      this.endGame(room);
      return false;
    }
    const { info } = res;
    room.status = "playing";
    this.broadcastState(room);
    for (const p of room.players.values()) {
      if (!p.socketId) continue;
      this.io.to(p.socketId).emit("round:start", {
        round: info.round,
        totalRounds: game.totalRounds,
        start: info.pair.start,
        target: info.pair.target,
        par: info.pair.par,
        endsAt: info.endsAt,
        serverNow: now,
        playing: game.isPlaying(p.id),
      });
      const you = game.view(p.id);
      if (you) this.io.to(p.socketId).emit("round:you", you);
    }
    this.feed(room, `Round ${info.round}: ${info.pair.start.name} → ${info.pair.target.name} (par ${info.pair.par})`, "system");
    this.setTimer(room, info.endsAt - now, () => this.finishRound(room));
    return true;
  }

  private checkRoundDone(room: Room): void {
    if (room.status === "playing" && room.game?.roundDone(this.clock.now())) this.finishRound(room);
  }

  private finishRound(room: Room): void {
    const game = room.game!;
    if (!game || room.status !== "playing" || !this.rooms.has(room.code)) return;
    const res = game.endRound(this.clock.now());
    if (!res) return;
    const last = game.phase === "over";
    const now = this.clock.now();
    room.lastEnd = { ...res, totalRounds: game.totalRounds, cypher: CYPHER.shortestPath, nextAt: now + this.betweenMs };
    room.status = "results";
    this.io.to(room.code).emit("round:end", { ...room.lastEnd, serverNow: now });
    this.broadcastState(room);
    // After the last round its results stay up too, then the final standings.
    this.setTimer(room, this.betweenMs, () => (last ? this.endGame(room) : this.beginRound(room)));
  }

  private endGame(room: Room): void {
    if (room.timer) this.clock.clearTimeout(room.timer);
    room.timer = null;
    room.status = "ended";
    this.broadcastState(room);
    this.io.to(room.code).emit("game:end", this.gameEnd(room));
  }

  private gameEnd(room: Room): GameEnd {
    return { leaderboard: this.leaderboard(room), rounds: room.game?.roundsPlayed() ?? [] };
  }

  private leaderboard(room: Room) {
    return (room.game?.leaderboard() ?? []).map((e) => ({ ...e, name: room.players.get(e.playerId)?.name ?? "?" }));
  }

  private setTimer(room: Room, ms: number, fn: () => void): void {
    if (room.timer) this.clock.clearTimeout(room.timer);
    room.timer = this.clock.setTimeout(() => {
      room.timer = null;
      if (this.rooms.has(room.code)) fn();
    }, Math.max(0, ms));
  }

  // ---------------------------------------------------------------------------
  // Broadcasts
  // ---------------------------------------------------------------------------

  private roomState(room: Room): RoomState {
    const totals = room.game?.totals() ?? {};
    return {
      code: room.code,
      hostId: room.hostId,
      status: room.status,
      round: room.game?.round ?? 0,
      totalRounds: room.game?.totalRounds ?? this.opts.rounds ?? TOTAL_ROUNDS,
      roundSeconds: Math.round((this.opts.roundMs ?? ROUND_MS) / 1000),
      players: [...room.players.values()]
        .sort((a, b) => a.joinedSeq - b.joinedSeq)
        .map((p) => ({
          id: p.id,
          name: p.name,
          color: p.color,
          connected: p.socketId !== null,
          isHost: p.id === room.hostId,
          isBot: false,
          score: totals[p.id] ?? 0,
        })),
    };
  }

  private broadcastState(room: Room): void {
    this.io.to(room.code).emit("room:state", this.roomState(room));
  }

  private feed(room: Room, text: string, kind: "move" | "finish" | "system" | "bot", playerId?: string): void {
    this.io.to(room.code).emit("round:feed", { text, kind, ...(playerId ? { playerId } : {}) });
  }
}

function fail(error: ErrorCode): { ok: false; error: ErrorCode } {
  return { ok: false, error };
}

/** Trim, drop control characters, collapse spaces, cap the length. "" if nothing usable. */
export function cleanName(x: unknown): string {
  if (typeof x !== "string") return "";
  return x
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NAME_MAX)
    .trim();
}

function uniqueName(room: Room, name: string): string {
  const taken = new Set([...room.players.values()].map((p) => p.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let i = 2; ; i++) {
    const candidate = `${name.slice(0, NAME_MAX - String(i).length - 1)} ${i}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}
