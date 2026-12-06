// Test helpers for multiplayer tests: a manual clock, a server on a random port, fake players.
import { createServer as createHttp } from "node:http";
import type { AddressInfo } from "node:net";
import { Server } from "socket.io";
import { io as connect, type Socket } from "socket.io-client";
import type { ClientToServerEvents, ServerToClientEvents } from "@sdr/shared/types";
import { Rooms, type Clock, type RoomOptions } from "../server/src/rooms";

/** Time only moves when the test says so. Timers fire in order inside advance(). */
export class ManualClock implements Clock {
  t = 1_000_000;
  private seq = 0;
  private timers = new Map<number, { at: number; fn: () => void }>();

  now = () => this.t;
  setTimeout = (fn: () => void, ms: number) => {
    const id = ++this.seq;
    this.timers.set(id, { at: this.t + ms, fn });
    return id;
  };
  clearTimeout = (h: unknown) => {
    this.timers.delete(h as number);
  };

  advance(ms: number): void {
    const end = this.t + ms;
    for (;;) {
      let next: [number, { at: number; fn: () => void }] | undefined;
      for (const e of this.timers) if (e[1].at <= end && (!next || e[1].at < next[1].at)) next = e;
      if (!next) break;
      this.timers.delete(next[0]);
      this.t = next[1].at;
      next[1].fn();
    }
    this.t = end;
  }
}

export interface TestServer {
  url: string;
  rooms: Rooms;
  clock: ManualClock;
  close(): Promise<void>;
}

/** Socket.IO + Rooms on a random port, driven by a manual clock. */
export async function startRoomServer(opts: Omit<RoomOptions, "clock">): Promise<TestServer> {
  const http = createHttp();
  const io = new Server(http);
  const clock = new ManualClock();
  const rooms = new Rooms(io as never, { ...opts, clock });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  const { port } = http.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    rooms,
    clock,
    close: async () => {
      rooms.close();
      await new Promise<void>((r) => io.close(() => r()));
    },
  };
}

type Ev = keyof ServerToClientEvents;
type Payload<E extends Ev> = Parameters<ServerToClientEvents[E]>[0];

/** Generous: only real network round-trips are awaited, never game time. */
const WAIT_MS = 10_000;

/** A fake player that records everything the server sends it. */
export class FakePlayer {
  readonly sock: Socket<ServerToClientEvents, ClientToServerEvents>;
  readonly log: { event: Ev; data: unknown }[] = [];
  private waiters: (() => void)[] = [];

  constructor(url: string, readonly label: string) {
    this.sock = connect(url, { transports: ["websocket"], forceNew: true, reconnection: false });
    this.sock.onAny((event: Ev, data: unknown) => {
      this.log.push({ event, data });
      for (const w of this.waiters.splice(0)) w();
    });
  }

  /** Send an event and wait for its ack. */
  call<T = Record<string, unknown>>(event: keyof ClientToServerEvents, payload?: unknown): Promise<{ ok: boolean; error?: string } & T> {
    const s = this.sock.timeout(WAIT_MS) as unknown as { emitWithAck(e: string, ...a: unknown[]): Promise<never> };
    return payload === undefined ? s.emitWithAck(event) : s.emitWithAck(event, payload);
  }

  /** Index into the log; pass to waitFor to only look at events received after this point. */
  mark(): number {
    return this.log.length;
  }

  events<E extends Ev>(event: E, since = 0): Payload<E>[] {
    return this.log.slice(since).filter((e) => e.event === event).map((e) => e.data as Payload<E>);
  }

  /** First `event` received at/after `since` that matches `pred`; waits for it if needed. */
  waitFor<E extends Ev>(event: E, pred: (d: Payload<E>) => boolean = () => true, since = 0): Promise<Payload<E>> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${this.label}: timed out waiting for ${event}`)), WAIT_MS);
      const check = () => {
        const hit = this.events(event, since).find(pred);
        if (hit !== undefined) {
          clearTimeout(timer);
          resolve(hit);
        } else this.waiters.push(check);
      };
      check();
    });
  }

  async connected(): Promise<void> {
    if (this.sock.connected) return;
    await new Promise<void>((r, j) => {
      this.sock.once("connect", () => r());
      this.sock.once("connect_error", j);
    });
  }

  close(): void {
    this.sock.disconnect();
  }
}
