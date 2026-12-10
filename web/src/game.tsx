// GameProvider: one Socket.IO connection, socket events → reducer, and the actions the UI calls.
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { io, type Socket } from "socket.io-client";
import type { AckResult, ClientToServerEvents, ErrorCode, ServerToClientEvents } from "@sdr/shared/types";
import { ERROR_TEXT } from "./errors";
import { clearSession, loadSession, saveSession } from "./session";
import { initialState, reducer, type State } from "./state";

type Sock = Socket<ServerToClientEvents, ClientToServerEvents>;
type Fail = { ok: false; error: ErrorCode | "offline" | "timeout" };
export type Result<T extends object = object> = ({ ok: true } & T) | Fail;

const ACK_TIMEOUT_MS = 8000;
/** how long the race screen stays up after you arrive, if that arrival ended the round (the win animation is 0.9 s) */
const WIN_HOLD_MS = 1200;

// One socket for the whole app (same origin; Vite proxies /socket.io in dev).
const socket: Sock = io({ autoConnect: false });

async function call<T extends object = object>(event: keyof ClientToServerEvents, payload?: unknown): Promise<Result<T>> {
  if (!socket.connected) return { ok: false, error: "offline" };
  try {
    const s = socket.timeout(ACK_TIMEOUT_MS) as unknown as { emitWithAck(e: string, ...a: unknown[]): Promise<AckResult<T>> };
    return payload === undefined ? await s.emitWithAck(event) : await s.emitWithAck(event, payload);
  } catch {
    return { ok: false, error: "timeout" };
  }
}

interface Actions {
  create(name: string): Promise<Result>;
  join(code: string, name: string): Promise<Result>;
  leave(): Promise<void>;
  start(): Promise<Result>;
  move(toId: string): Promise<Result>;
  undo(): Promise<Result>;
  /** −20 points (once per place): your distance to the target; it also arrives in round:you */
  hint(): Promise<Result<{ away: number | null }>>;
  /** show a short message at the bottom of the screen */
  toast(text: string): void;
  toastError(r: Result): void;
}

interface Ctx {
  state: State;
  actions: Actions;
}

const GameContext = createContext<Ctx | null>(null);

export function useGame(): Ctx {
  const ctx = useContext(GameContext);
  if (!ctx) throw new Error("useGame outside GameProvider");
  return ctx;
}

export function GameProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [toastText, setToastText] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  /** until when round:end / game:end wait, so your win animation isn't cut off */
  const holdUntil = useRef(0);

  const toast = useCallback((text: string) => {
    setToastText(text);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastText(null), 3500);
  }, []);
  const toastError = useCallback((r: Result) => {
    if (!r.ok) toast(ERROR_TEXT[r.error] ?? "Something went wrong.");
  }, [toast]);

  /** Join (or rejoin with a token). Clears old state first unless it's the same room. */
  const joinRoom = useCallback(async (code: string, name: string, token?: string): Promise<Result> => {
    if (stateRef.current.me?.code !== code.toUpperCase()) dispatch({ type: "left" });
    const r = await call<{ code: string; playerId: string; token: string }>("room:join", { code, name, ...(token ? { token } : {}) });
    if (r.ok) {
      saveSession({ code: r.code, token: r.token, name });
      dispatch({ type: "joined", playerId: r.playerId, code: r.code });
    }
    return r;
  }, []);

  useEffect(() => {
    const on = {
      connect: () => {
        dispatch({ type: "connection", status: "online" });
        // Refresh or dropped connection: rejoin as the same player.
        const s = loadSession();
        if (s)
          void joinRoom(s.code, s.name, s.token).then((r) => {
            if (!r.ok && (r.error === "no_room" || r.error === "bad_request")) {
              clearSession();
              dispatch({ type: "left" });
              toast("That room has closed.");
            }
          });
      },
      disconnect: () => dispatch({ type: "connection", status: "offline" }),
      connect_error: () => dispatch({ type: "connection", status: "offline" }),
    };
    socket.on("connect", on.connect);
    socket.on("disconnect", on.disconnect);
    socket.on("connect_error", on.connect_error);
    socket.on("room:state", (payload) => dispatch({ type: "room:state", payload }));
    socket.on("round:start", (payload) => dispatch({ type: "round:start", payload, now: Date.now() }));
    // If you just reached the target, the round can end at once (you were the last one racing). Hold the
    // end back briefly so the "Made it" card plays; game:end waits for the same moment, so the order holds.
    const afterWin = (fn: () => void) => {
      const wait = holdUntil.current - Date.now();
      if (wait > 0) setTimeout(fn, wait);
      else fn();
    };
    socket.on("round:you", (payload) => {
      if (payload.finished && stateRef.current.you && !stateRef.current.you.finished) holdUntil.current = Date.now() + WIN_HOLD_MS;
      dispatch({ type: "round:you", payload });
    });
    socket.on("round:position", (payload) => dispatch({ type: "round:position", payload }));
    socket.on("round:feed", (payload) => dispatch({ type: "round:feed", payload }));
    // `now` is taken when it arrives (the server time in it is for that moment), not after the win hold
    socket.on("round:end", (payload) => {
      const now = Date.now();
      afterWin(() => dispatch({ type: "round:end", payload, now }));
    });
    socket.on("game:end", (payload) => afterWin(() => dispatch({ type: "game:end", payload })));
    if (!socket.connected) socket.connect();
    else on.connect();
    return () => {
      socket.removeAllListeners();
    };
  }, [joinRoom, toast]);

  const actions = useMemo<Actions>(
    () => ({
      async create(name) {
        dispatch({ type: "left" });
        const r = await call<{ code: string; playerId: string; token: string }>("room:create", { name });
        if (r.ok) {
          saveSession({ code: r.code, token: r.token, name });
          dispatch({ type: "joined", playerId: r.playerId, code: r.code });
        }
        return r;
      },
      join: (code, name) => joinRoom(code, name),
      async leave() {
        await call("room:leave");
        clearSession();
        // before the landing page renders: it pre-fills the code from /room/CODE
        window.history.replaceState(null, "", "/");
        dispatch({ type: "left" });
      },
      start: () => call("game:start"),
      move: (toId) => call("round:move", { toId }),
      undo: () => call("round:undo"),
      hint: () => call<{ away: number | null }>("round:hint"),
      toast,
      toastError,
    }),
    [joinRoom, toast, toastError],
  );

  const value = useMemo(() => ({ state, actions }), [state, actions]);
  return (
    <GameContext.Provider value={value}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-16 z-50 flex justify-center px-4">
        {toastText && (
          <div className="rounded-card border-2 border-ink bg-paper-3 px-4 py-3 text-sm font-bold shadow-card">{toastText}</div>
        )}
      </div>
    </GameContext.Provider>
  );
}
