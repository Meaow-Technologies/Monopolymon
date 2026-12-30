import type { GameMode, RulesConfig } from "./types.js";

/** Default quick-increment buttons for Monopolymon round-robin auctions. */
export const DEFAULT_AUCTION_INCREMENTS: readonly number[] = [2, 10, 50, 100];

/** Default auction opening bid ratio: 0.10 = 90% below listed price. */
export const DEFAULT_AUCTION_OPENING_PRICE_RATIO = 0.1;

/** Custom table configuration options & ranges matching monopoly-game.io/en. */
export interface CustomRulesOverrides {
  baseMode?: "classic" | "speed";
  startingCash?: number;
  turnTimerSeconds?: number;
  salaryStopMinutes?: number;
  rentTaxStartMinutes?: number;
  mortgageDurationRounds?: number;
  buildingSellBackRatio?: 0.5 | 0.75 | 1;
  buildEvenly?: boolean;
  oneBuildPerGroupPerTurn?: boolean;
  speedDieEnabled?: boolean;
  speedDieJoinRound?: number;
  auctionOwnMortgage?: boolean;
  fieldDestructionCard?: boolean;
  auctionOpeningPriceRatio?: number;
  auctionExcludeDecliner?: boolean;
  auctionAllowCustomBid?: boolean;
}

const SHARED_AUCTION_AND_ECONOMY_DEFAULTS = {
  goSalary: 2000,
  goLandingBonus: 1000,
  jailFine: 500,
  rentTaxStartPercent: 0.5,
  rentTaxStepPercent: 0.1,
  rentTaxStepMinutes: 5,
  rentTaxMaxPercent: 0.99,
  auctionOpeningPriceRatio: DEFAULT_AUCTION_OPENING_PRICE_RATIO,
  auctionIncrements: DEFAULT_AUCTION_INCREMENTS,
  auctionExcludeDecliner: true,
  auctionAllowCustomBid: true,
  auctionBidTimerSeconds: 20,
  debtTimerSeconds: 60,
  maxTradesPerTurn: 3,
  maxConsecutiveTimeouts: 3,
  casinoBetAmount: 1000,
  casinoJackpotContribution: 500,
  casinoJackpotOdds: 20,
  pauseVoteTimerSeconds: 30,
} as const;

export function createRulesConfig(
  mode: GameMode,
  custom?: CustomRulesOverrides,
): RulesConfig {
  switch (mode) {
    case "classic":
      return {
        ...SHARED_AUCTION_AND_ECONOMY_DEFAULTS,
        mode: "classic",
        baseMode: "classic",
        minPlayers: 2,
        maxPlayers: 5,
        startingCash: 15000,
        turnTimerSeconds: 75,
        salaryStopMinutes: 46,
        rentTaxStartMinutes: 61,
        mortgageDurationRounds: 7,
        buildingSellBackRatio: 1,
        buildEvenly: true,
        oneBuildPerGroupPerTurn: true,
        speedDieEnabled: false,
        speedDieJoinRound: 8,
        auctionOwnMortgage: false,
        fieldDestructionCard: false,
        dealBoardAtStart: false,
        teamMode: false,
        enforceTradeBalance: true,
        rankedEligible: true,
      };

    case "speed":
      return {
        ...SHARED_AUCTION_AND_ECONOMY_DEFAULTS,
        mode: "speed",
        baseMode: "speed",
        minPlayers: 2,
        maxPlayers: 5,
        startingCash: 17500,
        turnTimerSeconds: 45,
        salaryStopMinutes: 30,
        rentTaxStartMinutes: 40,
        mortgageDurationRounds: 7,
        buildingSellBackRatio: 1,
        buildEvenly: false,
        oneBuildPerGroupPerTurn: true,
        speedDieEnabled: true,
        speedDieJoinRound: 8,
        auctionOwnMortgage: false,
        fieldDestructionCard: false,
        dealBoardAtStart: false,
        teamMode: false,
        enforceTradeBalance: true,
        rankedEligible: false,
      };

    case "showdown":
      return {
        ...SHARED_AUCTION_AND_ECONOMY_DEFAULTS,
        mode: "showdown",
        baseMode: "speed",
        minPlayers: 3,
        maxPlayers: 3,
        startingCash: 25000,
        turnTimerSeconds: 45,
        salaryStopMinutes: 30,
        rentTaxStartMinutes: 40,
        mortgageDurationRounds: 7,
        buildingSellBackRatio: 0.75,
        buildEvenly: false,
        oneBuildPerGroupPerTurn: false,
        speedDieEnabled: true,
        speedDieJoinRound: 8,
        auctionOwnMortgage: true,
        fieldDestructionCard: true,
        dealBoardAtStart: true,
        teamMode: false,
        enforceTradeBalance: true,
        rankedEligible: false,
      };

    case "team2v2":
      return {
        ...SHARED_AUCTION_AND_ECONOMY_DEFAULTS,
        mode: "team2v2",
        baseMode: "classic",
        minPlayers: 4,
        maxPlayers: 4,
        startingCash: 15000,
        turnTimerSeconds: 75,
        salaryStopMinutes: 46,
        rentTaxStartMinutes: 61,
        mortgageDurationRounds: 7,
        buildingSellBackRatio: 1,
        buildEvenly: true,
        oneBuildPerGroupPerTurn: true,
        speedDieEnabled: false,
        speedDieJoinRound: 8,
        auctionOwnMortgage: false,
        fieldDestructionCard: false,
        dealBoardAtStart: false,
        teamMode: true,
        enforceTradeBalance: true,
        rankedEligible: false,
      };

    case "custom": {
      const baseMode = custom?.baseMode ?? "classic";
      const base = createRulesConfig(baseMode);
      const startingCash = clampStep(custom?.startingCash ?? base.startingCash, 5000, 50000, 2500);
      const turnTimerSeconds = clampStep(
        custom?.turnTimerSeconds ?? base.turnTimerSeconds,
        30,
        120,
        15,
      );
      const salaryStopMinutes = clamp(custom?.salaryStopMinutes ?? base.salaryStopMinutes, 10, 120);
      // monopoly-game.io rule: rent tax can never start before GO salary stops
      const rentTaxStartMinutes = clamp(
        Math.max(custom?.rentTaxStartMinutes ?? base.rentTaxStartMinutes, salaryStopMinutes),
        10,
        150,
      );
      const mortgageDurationRounds = clamp(
        Math.round(custom?.mortgageDurationRounds ?? base.mortgageDurationRounds),
        3,
        15,
      );
      const speedDieJoinRound = clamp(
        Math.round(custom?.speedDieJoinRound ?? base.speedDieJoinRound),
        1,
        21,
      );
      const auctionOpeningPriceRatio = clamp(
        custom?.auctionOpeningPriceRatio ?? base.auctionOpeningPriceRatio,
        0.01,
        1,
      );
      const sellBack = custom?.buildingSellBackRatio ?? base.buildingSellBackRatio;
      const validSellBack: 0.5 | 0.75 | 1 =
        sellBack === 0.5 || sellBack === 0.75 || sellBack === 1 ? sellBack : 1;

      return {
        ...base,
        mode: "custom",
        baseMode,
        startingCash,
        turnTimerSeconds,
        salaryStopMinutes,
        rentTaxStartMinutes,
        mortgageDurationRounds,
        buildingSellBackRatio: validSellBack,
        buildEvenly: custom?.buildEvenly ?? base.buildEvenly,
        oneBuildPerGroupPerTurn: custom?.oneBuildPerGroupPerTurn ?? base.oneBuildPerGroupPerTurn,
        speedDieEnabled: custom?.speedDieEnabled ?? base.speedDieEnabled,
        speedDieJoinRound,
        auctionOwnMortgage: custom?.auctionOwnMortgage ?? base.auctionOwnMortgage,
        fieldDestructionCard: custom?.fieldDestructionCard ?? base.fieldDestructionCard,
        auctionOpeningPriceRatio,
        auctionExcludeDecliner: custom?.auctionExcludeDecliner ?? base.auctionExcludeDecliner,
        auctionAllowCustomBid: custom?.auctionAllowCustomBid ?? base.auctionAllowCustomBid,
        rankedEligible: false,
      };
    }
  }
}

/** Returns the opening auction bid for a property (rounded to nearest integer dollar, minimum $1). */
export function getAuctionOpeningBid(price: number, rules: RulesConfig): number {
  return Math.max(1, Math.round(price * rules.auctionOpeningPriceRatio));
}

/** Returns a human-readable summary of a custom ruleset for Discord lobby cards. */
export function formatRulesSummary(rules: RulesConfig): string {
  const parts = [
    `Mode: ${rules.mode.toUpperCase()}`,
    `Cash: $${rules.startingCash.toLocaleString()}`,
    `Turn: ${rules.turnTimerSeconds}s`,
    `Salary ends: ${rules.salaryStopMinutes}m`,
    `Tax starts: ${rules.rentTaxStartMinutes}m`,
    `Mortgage: ${rules.mortgageDurationRounds}r`,
    `Sell-back: ${Math.round(rules.buildingSellBackRatio * 100)}%`,
    `Even build: ${rules.buildEvenly ? "On" : "Off"}`,
    `1/group/turn: ${rules.oneBuildPerGroupPerTurn ? "On" : "Off"}`,
    `Speed Die: ${rules.speedDieEnabled ? `On (r${rules.speedDieJoinRound})` : "Off"}`,
    `Auction open: ${Math.round(rules.auctionOpeningPriceRatio * 100)}%`,
  ];
  if (rules.auctionOwnMortgage) parts.push("Auction own mortgage: On");
  if (rules.fieldDestructionCard) parts.push("Field Destruction card: On");
  if (rules.teamMode) parts.push("Teams: 2v2");
  return parts.join(" · ");
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampStep(value: number, min: number, max: number, step: number): number {
  const snapped = Math.round(value / step) * step;
  return clamp(snapped, min, max);
}
