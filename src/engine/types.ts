/**
 * Core types for the Monopolymon game engine.
 * Designed to be 100% Discord-agnostic so it can power bots, CLIs, web UIs, and simulations.
 */

export type GameMode = "classic" | "speed" | "showdown" | "team2v2" | "custom";

export type ColorGroupId =
  | "supermarkets"
  | "apparel"
  | "cafes"
  | "social"
  | "airlines"
  | "marketplaces"
  | "automotive"
  | "technology";

export type PropertyGroupId = ColorGroupId | "finance" | "industry";

export type BotDifficulty = "easy" | "normal" | "hard";

export interface ColorGroupInfo {
  id: PropertyGroupId;
  name: string;
  hexColor: string;
  buildCost: number | null;
  buildable: boolean;
  positions: readonly number[];
}

export interface CornerSpace {
  position: number;
  kind: "go" | "jail" | "casino" | "go_to_jail";
  name: string;
}

export interface ChanceSpace {
  position: number;
  kind: "chance";
  name: "Chance";
}

export interface TaxSpace {
  position: number;
  kind: "tax";
  name: string;
  amount: number;
}

export interface CompanySpace {
  position: number;
  kind: "company";
  id: string;
  name: string;
  group: PropertyGroupId;
  price: number;
  mortgageValue: number;
  /** Cost per branch (levels 1-4) and Corporation (level 5). Null for Finance & Industry. */
  buildCost: number | null;
  /**
   * Rent table for buildable companies: [base, 1 branch, 2 branches, 3 branches, 4 branches, corporation].
   * Null for Finance & Industry (calculated dynamically).
   */
  rentTable: readonly [number, number, number, number, number, number] | null;
  /** Real-world profile metadata (from monopoly-game.io/en/companies). */
  profile: {
    founded: number;
    sector: string;
    headquarters: string;
  };
}

export type BoardSpace = CornerSpace | ChanceSpace | TaxSpace | CompanySpace;

export type SpeedDieFace = "1" | "2" | "3" | "bus" | "m1";

export interface DiceRoll {
  die1: number;
  die2: number;
  speedDie: SpeedDieFace | null;
  /** True only when die1 === die2 and NOT a triple (triples never count as doubles). */
  isDoubles: boolean;
  /** True when speedDie is numeric and die1 === die2 === Number(speedDie). */
  isTriple: boolean;
  /** Numeric sum of active dice (for speed die "1"|"2"|"3", includes it; BUS/M1 uses die1+die2 initially). */
  total: number;
}

export interface RulesConfig {
  mode: GameMode;
  baseMode: "classic" | "speed";
  minPlayers: number;
  maxPlayers: number;
  startingCash: number;
  goSalary: number;
  goLandingBonus: number;
  jailFine: number;
  turnTimerSeconds: number;
  /** Minutes elapsed when GO salary stops being paid. */
  salaryStopMinutes: number;
  /** Minutes elapsed when progressive rent tax begins. */
  rentTaxStartMinutes: number;
  /** Starting rent tax percentage (0.50 = 50%). */
  rentTaxStartPercent: number;
  /** Additional rent tax percentage added every step interval. */
  rentTaxStepPercent: number;
  /** Interval in minutes between rent tax increases. */
  rentTaxStepMinutes: number;
  /** Maximum rent tax percentage cap (0.99 = 99%). */
  rentTaxMaxPercent: number;
  /** Rounds before an unredeemed mortgage is forcibly auctioned. */
  mortgageDurationRounds: number;
  /** Fraction of building cost refunded when selling (0.5, 0.75, or 1.0). */
  buildingSellBackRatio: 0.5 | 0.75 | 1;
  /** Enforce even building/selling across a color group. */
  buildEvenly: boolean;
  /** Limit building to at most one upgrade per color group per turn. */
  oneBuildPerGroupPerTurn: boolean;
  /** Enable the third Speed Die. */
  speedDieEnabled: boolean;
  /** Round number when the third Speed Die enters play (1-21). */
  speedDieJoinRound: number;
  /** Showdown rule: mortgaging your own property immediately auctions it. */
  auctionOwnMortgage: boolean;
  /** Showdown rule: include the 21st "Field Destruction" Chance card. */
  fieldDestructionCard: boolean;
  /** Deal out all 28 companies evenly before round 1 (Showdown, 3 players). */
  dealBoardAtStart: boolean;
  /** Team mode (2v2, 4 players, alternating teams). */
  teamMode: boolean;
  /** Fraction of listed price used as the opening auction bid (0.10 = 90% discount). */
  auctionOpeningPriceRatio: number;
  /** Allowed increment buttons during round-robin auctions. */
  auctionIncrements: readonly number[];
  /** Exclude the player who declined to buy from the resulting auction. */
  auctionExcludeDecliner: boolean;
  /** Allow custom bid amounts >= currentBid + min(auctionIncrements). */
  auctionAllowCustomBid: boolean;
  /** Seconds per round-robin auction bid. */
  auctionBidTimerSeconds: number;
  /** Seconds allowed to resolve debt before timeout. */
  debtTimerSeconds: number;
  /** Maximum trades a player can propose per turn. */
  maxTradesPerTurn: number;
  /** Consecutive missed turns triggering automatic bankruptcy. */
  maxConsecutiveTimeouts: number;
  /** Casino fixed bet amount. */
  casinoBetAmount: number;
  /** Bank-funded jackpot contribution per Casino bet placed. */
  casinoJackpotContribution: number;
  /** 1-in-N chance to win the Casino jackpot per bet. */
  casinoJackpotOdds: number;
  /** Pause vote duration in seconds. */
  pauseVoteTimerSeconds: number;
  /** Whether the match enforces standard trade fairness (diff <= 50% of larger side, ratio <= 2x). */
  enforceTradeBalance: boolean;
}

export interface PropertyState {
  position: number;
  ownerId: string | null;
  /** 0 = bare, 1-4 = branches, 5 = Corporation. */
  buildingLevel: 0 | 1 | 2 | 3 | 4 | 5;
  mortgaged: boolean;
  /** Remaining rounds before forced mortgage auction (null when not mortgaged). */
  mortgageRoundsLeft: number | null;
}

export interface PlayerState {
  id: string;
  name: string;
  isBot: boolean;
  botDifficulty: BotDifficulty | null;
  /** Team index (0 or 1) in 2v2 mode; null otherwise. */
  team: 0 | 1 | null;
  cash: number;
  position: number;
  inJail: boolean;
  /** Failed attempts to roll doubles while in Jail (0-3). */
  jailAttempts: number;
  getOutOfJailFreeCards: number;
  bankrupt: boolean;
  /** Round/order elimination index (1 = first eliminated, etc.). */
  eliminatedOrder: number | null;
  consecutiveDoubles: number;
  consecutiveTimeouts: number;
  tradesProposedThisTurn: number;
  /** Color groups upgraded during the current turn (for oneBuildPerGroupPerTurn). */
  builtGroupsThisTurn: PropertyGroupId[];
  /** Showdown rule: selling a building disables unlimited building for rest of turn. */
  soldBuildingThisTurn: boolean;
}

export type ChanceCardId =
  | "advance_to_go"
  | "go_to_jail"
  | "income_tax"
  | "bank_dividend"
  | "pay_each_player"
  | "collect_from_each"
  | "nearest_finance"
  | "nearest_industry"
  | "go_back_3"
  | "building_repairs"
  | "get_out_of_jail_free"
  | "advance_to_tesla"
  | "bank_bonus"
  | "casino_trip"
  | "advance_to_amazon"
  | "birthday"
  | "bank_error"
  | "street_repairs"
  | "investment_matures"
  | "advance_to_mcdonalds"
  | "field_destruction";

export interface ChanceCardDef {
  id: ChanceCardId;
  title: string;
  description: string;
  showdownOnly?: boolean;
}

export interface BuyDecisionState {
  kind: "buy_decision";
  playerId: string;
  position: number;
  price: number;
}

export interface AuctionState {
  kind: "auction";
  position: number;
  reason: "declined" | "mortgage_expired" | "own_mortgage";
  /** Former owner (for mortgage_expired / own_mortgage) or decliner (for declined). */
  originPlayerId: string | null;
  openingBid: number;
  currentBid: number;
  highestBidderId: string | null;
  /** Ordered list of player IDs still active in the auction (haven't passed). */
  eligibleOrder: string[];
  /** Index into eligibleOrder whose turn it is to bid or pass. */
  currentBidderIndex: number;
  /** Players who have passed and left this auction. */
  passedPlayerIds: string[];
  /** Allowed quick increment steps (+$2, +$10, +$50, +$100). */
  increments: readonly number[];
  /** True once at least one bid has been placed. */
  hasBid: boolean;
  /** Deadline timestamp (ms) when current bidder auto-passes. */
  deadlineMs: number | null;
  /** Context to resume once the auction concludes. */
  resumePhase: "post_roll" | "pre_roll" | "after_mortgage_tick";
}

export interface CasinoState {
  kind: "casino";
  playerId: string;
  betAmount: number;
}

export interface BusChoiceState {
  kind: "speed_bus_choice";
  playerId: string;
  die1: number;
  die2: number;
}

export interface TripleChoiceState {
  kind: "speed_triple_choice";
  playerId: string;
}

export interface DebtState {
  kind: "debt";
  debtorId: string;
  creditorId: string | null; // null = bank
  amountOwed: number;
  reason: string;
  /** True when this debt represents a rent payment (subject to progressive rent tax). */
  isRent: boolean;
  /** Deadline timestamp (ms) when debt resolution expires. */
  deadlineMs: number | null;
  /** Pending movement/turn resolution to resume after debt is cleared. */
  onResolved:
    | { type: "post_roll" }
    | {
        type: "auction_win";
        position: number;
        auctionOriginPlayerId: string | null;
        reason: AuctionState["reason"];
        resumePhase: AuctionState["resumePhase"];
        /** Queued auctions parked while the winner resolves this debt. */
        queuedAuctions?: AuctionState[];
      }
    | { type: "after_jail_mandatory_fine"; dice: DiceRoll }
    | {
        type: "pay_each_remaining";
        remainingTargets: string[];
        perTargetAmount: number;
        source: string;
        diceTotal: number;
      }
    | {
        type: "collect_remaining";
        remainingTargets: string[];
        perTargetAmount: number;
        source: string;
        collectorId: string;
        diceTotal: number;
      };
}

export interface TradeOfferSide {
  cash: number;
  properties: number[];
}

export interface TradeOffer {
  id: string;
  fromPlayerId: string;
  toPlayerId: string;
  offer: TradeOfferSide;
  request: TradeOfferSide;
  createdAtMs: number;
}

export interface PauseVoteState {
  requestedBy: string;
  approvals: string[];
  /** When the vote opened (informational; the turn clock is suspended via turnTimerSuspendedAtMs). */
  startedAtMs: number;
  deadlineMs: number;
}

export type TurnPhase =
  | { kind: "pre_roll" }
  | { kind: "jail_turn" }
  | BuyDecisionState
  | AuctionState
  | CasinoState
  | BusChoiceState
  | TripleChoiceState
  | DebtState
  | { kind: "post_roll" }
  | { kind: "game_over"; winnerIds: string[]; winningTeam: 0 | 1 | null };

export type GameEventType =
  | "game_started"
  | "turn_started"
  | "dice_rolled"
  | "player_moved"
  | "passed_go"
  | "landed_on_go"
  | "property_bought"
  | "property_declined"
  | "auction_started"
  | "auction_bid"
  | "auction_passed"
  | "auction_won"
  | "auction_unsold"
  | "rent_paid"
  | "rent_skipped_jail"
  | "rent_skipped_mortgaged"
  | "rent_skipped_teammate"
  | "tax_paid"
  | "chance_drawn"
  | "field_destruction"
  | "building_built"
  | "building_sold"
  | "property_mortgaged"
  | "property_unmortgaged"
  | "mortgage_expired"
  | "casino_result"
  | "casino_skipped"
  | "sent_to_jail"
  | "escaped_jail"
  | "jail_roll_failed"
  | "debt_opened"
  | "debt_cleared"
  | "trade_proposed"
  | "trade_accepted"
  | "trade_declined"
  | "trade_cancelled"
  | "player_bankrupt"
  | "player_timeout"
  | "pause_requested"
  | "game_paused"
  | "resume_confirmed"
  | "game_resumed"
  | "game_ended"
  | "info";

export interface GameEvent {
  seq: number;
  timestampMs: number;
  round: number;
  type: GameEventType;
  message: string;
  playerId?: string;
  data?: Record<string, unknown>;
}

export interface GameState {
  id: string;
  rules: RulesConfig;
  players: PlayerState[];
  /** Board property state keyed by board position (only the 28 company spaces). */
  properties: Record<number, PropertyState>;
  currentPlayerIndex: number;
  round: number;
  phase: TurnPhase;
  /** Whether the current player earned an extra turn from rolling doubles. */
  extraTurnGranted: boolean;
  /** Last dice roll (used by Industry rent calculation and UI display). */
  lastRoll: DiceRoll | null;
  /** Progressive Casino jackpot pool (funded by bank $500 per bet). */
  casinoJackpot: number;
  /** Remaining Chance draw pile. */
  chanceDeck: ChanceCardId[];
  /** Discarded Chance cards (reshuffled when draw pile empties). */
  chanceDiscard: ChanceCardId[];
  /** Active pending trade offers (at most one active between a given pair or per turn). */
  pendingTrades: TradeOffer[];
  /** Active pause vote, if any. */
  pauseVote: PauseVoteState | null;
  /** True when the game is paused. */
  paused: boolean;
  /** Players who confirmed they are ready to resume while paused. */
  resumeConfirmations: string[];
  /** Elapsed active play time in milliseconds (excludes paused time). */
  elapsedActiveMs: number;
  /** Timestamp (ms) when active clock last started/resumed. */
  clockStartedAtMs: number;
  /** Timestamp (ms) when the current turn started. */
  turnStartedAtMs: number;
  /** Timestamp (ms) when the turn timer was suspended for an auction/debt, or null while running. */
  turnTimerSuspendedAtMs: number | null;
  /** Timestamp (ms) when the game was paused, or null when not paused. */
  pausedAtMs: number | null;
  /** Timestamp (ms) when game was created/started. */
  createdAtMs: number;
  /** Monotonically increasing trade ID counter. */
  nextTradeSeq: number;
  /** Monotonically increasing event sequence counter. */
  nextEventSeq: number;
  /** Saved pre-auction turn phase when an auction interrupts a mortgage tick. */
  auctionQueue: AuctionState[];
  /** Player who still owes a Mr. Monopoly (M1) bonus move for their current landing. */
  pendingM1PlayerId: string | null;
  /** True once the current turn has been charged its single missed-turn timeout strike. */
  turnTimeoutCharged: boolean;
}

export interface ActionResult {
  ok: boolean;
  error?: string;
  events: GameEvent[];
}

export interface PlayerCreateInput {
  id: string;
  name: string;
  isBot?: boolean;
  botDifficulty?: BotDifficulty;
  /** Optional desired team (0 or 1) in 2v2 mode. */
  team?: 0 | 1;
}
