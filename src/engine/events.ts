import type { GameEvent, GameEventType, GameState } from "./types.js";

const MAX_EVENT_LOG = 200;

/** Appends a structured event to the game's rolling event log and returns it. */
export function emitEvent(
  state: GameState,
  timestampMs: number,
  type: GameEventType,
  message: string,
  playerId?: string,
  data?: Record<string, unknown>,
): GameEvent {
  const event: GameEvent = {
    seq: state.nextEventSeq++,
    timestampMs,
    round: state.round,
    type,
    message,
    ...(playerId !== undefined ? { playerId } : {}),
    ...(data !== undefined ? { data } : {}),
  };
  state.events.push(event);
  if (state.events.length > MAX_EVENT_LOG) {
    state.events.splice(0, state.events.length - MAX_EVENT_LOG);
  }
  return event;
}
