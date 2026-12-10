// The client's game state as a pure reducer: socket events in, state out.
// No DOM or socket code here, so it can be unit-tested (test/web-state.test.ts).
import type {
  GameEnd,
  RoomState,
  RoundEnd,
  RoundFeed,
  RoundPosition,
  RoundStart,
  RoundYou,
} from "@sdr/shared/types";

export type Connection = "connecting" | "online" | "offline";
export type Screen = "landing" | "lobby" | "race" | "results" | "final";

export interface ActiveRound extends RoundStart {
  /** add to Date.now() to get server time */
  offset: number;
}

export interface FeedItem extends RoundFeed {
  id: number;
}

export interface State {
  connection: Connection;
  /** who we are, once a create/join has been acknowledged */
  me: { playerId: string; code: string } | null;
  room: RoomState | null;
  round: ActiveRound | null;
  you: RoundYou | null;
  positions: Record<string, RoundPosition>;
  feed: FeedItem[];
  lastEnd: RoundEnd | null;
  /** add to Date.now() to get server time, taken from the last round:end (works after a refresh, too) */
  endOffset: number;
  /** every round:end of this game, in order (lost on refresh; game:end carries a summary) */
  history: RoundEnd[];
  final: GameEnd | null;
  feedSeq: number;
  /** counts your real steps (a move or undo seen live, not a resync or a hint), so the hotter/colder animation replays per step */
  step: number;
  /** the one-line hotter/colder explainer: shown with your first feedback of the game, gone after your next step */
  tip: { atStep: number } | "done" | null;
}

export const initialState: State = {
  connection: "connecting",
  me: null,
  room: null,
  round: null,
  you: null,
  positions: {},
  feed: [],
  lastEnd: null,
  endOffset: 0,
  history: [],
  final: null,
  feedSeq: 0,
  step: 0,
  tip: null,
};

export type Action =
  | { type: "connection"; status: Connection }
  | { type: "joined"; playerId: string; code: string }
  | { type: "left" }
  | { type: "room:state"; payload: RoomState }
  | { type: "round:start"; payload: RoundStart; now: number }
  | { type: "round:you"; payload: RoundYou }
  | { type: "round:position"; payload: RoundPosition }
  | { type: "round:feed"; payload: RoundFeed }
  | { type: "round:end"; payload: RoundEnd; now: number }
  | { type: "game:end"; payload: GameEnd };

const FEED_MAX = 50;

export function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "connection":
      return { ...state, connection: action.status };

    case "joined":
      // Only records who we are. The server sends room:state and the round catch-up *before* the join ack,
      // so that data is already here and must be kept. (Old state is cleared with "left" before a join starts.)
      return { ...state, me: { playerId: action.playerId, code: action.code } };

    case "left":
      return { ...initialState, connection: state.connection };

    case "room:state":
      return { ...state, room: action.payload };

    case "round:start": {
      const p = action.payload;
      const sameRound = state.round?.round === p.round && state.round.endsAt === p.endsAt; // resync after refresh
      const newGame = p.round === 1 && !sameRound;
      return {
        ...state,
        round: { ...p, offset: p.serverNow - action.now },
        you: sameRound ? state.you : null,
        positions: sameRound ? state.positions : {},
        lastEnd: null,
        // a new round starts a fresh feed (its "Round N" line arrives right after this)
        feed: sameRound ? state.feed : [],
        history: newGame ? [] : state.history,
        final: null,
        tip: newGame ? null : state.tip,
      };
    }

    case "round:you": {
      const p = action.payload;
      // a real step: we already had a position this round and the hop count went up (a hint or resync doesn't count)
      const stepped = state.you !== null && p.hops > state.you.hops;
      if (!stepped) return { ...state, you: p };
      const step = state.step + 1;
      let tip = state.tip;
      if (tip === null && (p.heat === "hotter" || p.heat === "same" || p.heat === "colder")) tip = { atStep: step };
      else if (tip !== null && tip !== "done" && step > tip.atStep) tip = "done";
      return { ...state, you: p, step, tip };
    }

    case "round:position":
      return { ...state, positions: { ...state.positions, [action.payload.playerId]: action.payload } };

    case "round:feed": {
      const id = state.feedSeq + 1;
      return { ...state, feedSeq: id, feed: [...state.feed, { ...action.payload, id }].slice(-FEED_MAX) };
    }

    case "round:end": {
      const p = action.payload;
      const history = [...state.history.filter((h) => h.round !== p.round), p].sort((a, b) => a.round - b.round);
      return { ...state, lastEnd: p, history, endOffset: p.serverNow - action.now };
    }

    case "game:end":
      return { ...state, final: action.payload };
  }
}

/** Which screen to show. Derived from the state, so a refresh rebuilds it from the server's resync. */
export function screenOf(s: State): Screen {
  if (!s.me || !s.room) return "landing";
  switch (s.room.status) {
    case "lobby":
      return "lobby";
    case "playing":
      return s.round ? "race" : "lobby";
    case "results":
      return s.lastEnd ? "results" : s.round ? "race" : "lobby";
    case "ended":
      // the race stays up while the last round's end is briefly held back for your win animation
      return s.final ? "final" : s.lastEnd ? "results" : s.round ? "race" : "lobby";
  }
}

/** Whether to show the hotter/colder explainer under the card right now. */
export function showTip(s: State): boolean {
  return s.tip !== null && s.tip !== "done" && s.tip.atStep === s.step;
}

/** Whole seconds until a server time `at` (e.g. RoundEnd.nextAt), never below 0. */
export function secondsUntil(at: number, offset: number, now: number): number {
  return Math.max(0, Math.ceil((at - (now + offset)) / 1000));
}

/** Seconds left in the round, using the server clock. */
export function secondsLeft(round: ActiveRound, now: number): number {
  return Math.max(0, Math.ceil((round.endsAt - (now + round.offset)) / 1000));
}
