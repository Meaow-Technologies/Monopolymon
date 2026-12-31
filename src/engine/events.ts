import type { GameEvent, GameEventType, GameState } from "./types.js";

/** Builds a structured game event and advances the event sequence counter. */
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
  return event;
}
