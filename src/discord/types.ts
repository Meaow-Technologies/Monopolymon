import type {
  CustomRulesOverrides,
  GameMode,
  GameState,
  PlayerCreateInput,
  TradeOfferSide,
} from "../engine/index.js";
import type { BoardThemeId } from "../render/index.js";
import type { PlayerGameStatsDelta } from "./profileStore.js";

export interface LobbyState {
  id: string;
  guildId: string | null;
  channelId: string;
  messageId: string | null;
  hostId: string;
  mode: GameMode;
  customRules: CustomRulesOverrides;
  players: PlayerCreateInput[];
  nextBotSeq: number;
  createdAtMs: number;
}

export interface TradeDraft {
  fromPlayerId: string;
  toPlayerId: string | null;
  offer: TradeOfferSide;
  request: TradeOfferSide;
}

export interface ActiveGameSession {
  id: string;
  guildId: string | null;
  channelId: string;
  /** Latest active turn/action message ID. */
  messageId: string | null;
  /** Dedicated message ID for the currently active auction (if any). */
  auctionMessageId: string | null;
  hostId: string;
  state: GameState;
  themeId: BoardThemeId;
  /** Temporary Casino number selections keyed by playerId (1-3 distinct numbers in 1..6). */
  casinoPicks: Map<string, number[]>;
  /** Temporary ephemeral trade drafts keyed by playerId. */
  tradeDrafts: Map<string, TradeDraft>;
  /** Dedicated public trade-offer message IDs keyed by tradeId. */
  tradeMessageIds?: Map<string, string>;
  /** Snapshot of the offer terms when its public message was posted, keyed by tradeId. */
  tradeOfferSnapshots?: Map<string, TradeOfferSnapshot>;
  /** Cached rendered auction deed PNG for the current auction session. */
  auctionImage?: { position: number; buffer: Buffer; filename: string } | null;
  /** Timestamp of last bot action for readable pacing in Discord. */
  lastBotStepAtMs: number;
  /** Timestamp of last lightweight content-only countdown timer edit (every 4s). */
  lastTimerEditAtMs: number;
  /** Serialization lock to prevent concurrent state mutations from rapid button clicks. */
  busy: boolean;
  /** Set when the host/moderator stops the game; in-flight ticks/handlers must not post again. */
  stopped?: boolean;
  /** Per-game human stat deltas tracked across every emitted event (independent of the rolling event log). */
  statsTracker?: Map<string, PlayerGameStatsDelta>;
  /** Guards against recording end-of-game XP & achievements more than once. */
  statsRecorded?: boolean;
}

/** Minimal trade terms snapshot stored in the session for settled/expired offer summaries. */
export interface TradeOfferSnapshot {
  id: string;
  fromPlayerId: string;
  toPlayerId: string;
  offer: TradeOfferSide;
  request: TradeOfferSide;
}
