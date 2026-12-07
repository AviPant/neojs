import type { ErrorCode } from "@sdr/shared/types";

/** Plain-language messages for server error codes. */
export const ERROR_TEXT: Record<ErrorCode | "offline" | "timeout", string> = {
  bad_request: "That didn't work. Check what you typed and try again.",
  no_room: "No room with that code. Check the code and try again.",
  room_full: "That room is full (6 players).",
  not_in_room: "You're not in a room any more.",
  not_host: "Only the host can do that.",
  already_playing: "A game is already running.",
  not_playing: "No round is running for you right now.",
  invalid_move: "There's no connection to that one from here.",
  already_finished: "You've already reached the target.",
  time_up: "Time's up for this round.",
  nothing_to_undo: "Nothing to undo: you're at the start.",
  cooldown: "One hop at a time: wait a moment.",
  hint_too_early: "Make your first hop, then a hint can help.",
  no_pair: "Couldn't find a fair pair to play. Try again.",
  not_implemented: "That isn't available yet.",
  offline: "Not connected to the game server.",
  timeout: "The server didn't answer. Try again.",
};
