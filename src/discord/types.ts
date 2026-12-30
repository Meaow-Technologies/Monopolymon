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
  /** Timestamp of last bot action for readable pacing in Discord. */
  lastBotStepAtMs: number;
  /** Timestamp of last lightweight content-only countdown timer edit (every 4s). */
  lastTimerEditAtMs: number;
  /** Serialization lock to prevent concurrent state mutations from rapid button clicks. */
  busy: boolean;
  /** Monotonically incremented render counter. */
  renderSeq: number;
  /** Per-game human stat deltas tracked across every emitted event (immune to 200-event log cap). */
  statsTracker?: Map<string, PlayerGameStatsDelta>;
  /** Guards against recording end-of-game XP & achievements more than once. */
  statsRecorded?: boolean;
}
