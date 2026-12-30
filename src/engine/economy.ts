import { getCompany } from "./board.js";
import type {
  GameState,
  PlayerState,
  PropertyState,
  RulesConfig,
  TradeOfferSide,
} from "./types.js";

/** Returns total active (unpaused) game duration in milliseconds at timestamp `nowMs`. */
export function getActiveElapsedMs(state: GameState, nowMs: number): number {
  if (state.paused) {
    return state.elapsedActiveMs;
  }
  return state.elapsedActiveMs + Math.max(0, nowMs - state.clockStartedAtMs);
}

/** Returns total active (unpaused) game duration in minutes. */
export function getActiveElapsedMinutes(state: GameState, nowMs: number): number {
  return getActiveElapsedMs(state, nowMs) / 60_000;
}

/** True if GO salary is still being paid at timestamp `nowMs`. */
export function isSalaryActive(state: GameState, nowMs: number): boolean {
  return getActiveElapsedMinutes(state, nowMs) < state.rules.salaryStopMinutes;
}

/**
 * Returns the active rent tax fraction in [0, 0.99].
 * Starts at 50% at `rentTaxStartMinutes`, climbs +10% every 5 minutes, capped at 99%.
 */
export function getRentTaxRate(rules: RulesConfig, elapsedMinutes: number): number {
  if (elapsedMinutes < rules.rentTaxStartMinutes) {
    return 0;
  }
  const steps = Math.floor((elapsedMinutes - rules.rentTaxStartMinutes) / rules.rentTaxStepMinutes);
  const raw = rules.rentTaxStartPercent + steps * rules.rentTaxStepPercent;
  return Math.min(rules.rentTaxMaxPercent, Math.max(0, raw));
}

/**
 * Splits a rent payment into the amount paid to the owner and the bank's progressive rent tax.
 * Per monopoly-game.io/en: payer still pays the full rent; only the owner's payout shrinks.
 */
export function applyRentTax(
  grossRent: number,
  taxRate: number,
): { grossRent: number; taxAmount: number; netToOwner: number } {
  if (taxRate <= 0 || grossRent <= 0) {
    return { grossRent, taxAmount: 0, netToOwner: grossRent };
  }
  const taxAmount = Math.floor(grossRent * taxRate);
  return {
    grossRent,
    taxAmount,
    netToOwner: grossRent - taxAmount,
  };
}

/** Returns total cash a player could raise by selling all buildings (at current sell-back ratio). */
export function getBuildingLiquidationValue(
  playerId: string,
  properties: Record<number, PropertyState>,
  rules: RulesConfig,
): number {
  let total = 0;
  for (const prop of Object.values(properties)) {
    if (prop.ownerId === playerId && prop.buildingLevel > 0) {
      const company = getCompany(prop.position);
      if (company.buildCost !== null) {
        total += Math.floor(company.buildCost * rules.buildingSellBackRatio) * prop.buildingLevel;
      }
    }
  }
  return total;
}

/** Returns total cash a player could raise by mortgaging all unmortgaged properties. */
export function getMortgageCapacity(
  playerId: string,
  properties: Record<number, PropertyState>,
): number {
  let total = 0;
  for (const prop of Object.values(properties)) {
    if (prop.ownerId === playerId && !prop.mortgaged) {
      total += getCompany(prop.position).mortgageValue;
    }
  }
  return total;
}

/**
 * Maximum emergency cash a player can raise without trading:
 * cash + building sell-back value + mortgage value of unmortgaged properties.
 */
export function getLiquidatableAssets(
  player: PlayerState,
  properties: Record<number, PropertyState>,
  rules: RulesConfig,
): number {
  return (
    player.cash +
    getBuildingLiquidationValue(player.id, properties, rules) +
    getMortgageCapacity(player.id, properties)
  );
}

/**
 * Returns total estimated net worth (cash + full property prices (or mortgage value if mortgaged)
 * + full building cost invested). Used for ranking remaining players & AI evaluation.
 */
export function getNetWorth(
  player: PlayerState,
  properties: Record<number, PropertyState>,
): number {
  let total = player.cash;
  for (const prop of Object.values(properties)) {
    if (prop.ownerId !== player.id) continue;
    const company = getCompany(prop.position);
    total += prop.mortgaged ? company.mortgageValue : company.price;
    if (company.buildCost !== null && prop.buildingLevel > 0) {
      total += company.buildCost * prop.buildingLevel;
    }
  }
  return total;
}

/**
 * Computes the nominal value of one side of a trade offer.
 * Unmortgaged properties count at listed price; mortgaged properties count at mortgage value.
 */
export function calculateTradeSideValue(
  side: TradeOfferSide,
  properties: Record<number, PropertyState>,
): number {
  let value = side.cash;
  for (const pos of side.properties) {
    const company = getCompany(pos);
    const prop = properties[pos];
    value += prop?.mortgaged ? company.mortgageValue : company.price;
  }
  return value;
}

/**
 * Validates trade balance according to monopoly-game.io/en rules:
 * - Value difference cannot exceed 50% of the larger side.
 * - One side cannot exceed 2x the other.
 * (Both sides must have positive value.)
 */
export function evaluateTradeBalance(
  offer: TradeOfferSide,
  request: TradeOfferSide,
  properties: Record<number, PropertyState>,
): {
  valid: boolean;
  offerValue: number;
  requestValue: number;
  diffPercentOfLarger: number;
  reason?: string;
} {
  const offerValue = calculateTradeSideValue(offer, properties);
  const requestValue = calculateTradeSideValue(request, properties);
  const larger = Math.max(offerValue, requestValue);
  const smaller = Math.min(offerValue, requestValue);

  if (larger === 0) {
    return {
      valid: false,
      offerValue,
      requestValue,
      diffPercentOfLarger: 0,
      reason: "Trade cannot be completely empty.",
    };
  }

  const diff = larger - smaller;
  const diffPercentOfLarger = diff / larger;

  if (smaller === 0 || diffPercentOfLarger > 0.5 || larger > smaller * 2) {
    return {
      valid: false,
      offerValue,
      requestValue,
      diffPercentOfLarger,
      reason: `Trade is too lopsided ($${offerValue.toLocaleString()} vs $${requestValue.toLocaleString()}). Difference cannot exceed 50% of the larger side.`,
    };
  }

  return { valid: true, offerValue, requestValue, diffPercentOfLarger };
}

/** Returns building repair fee for Chance cards (Building Repairs / Street Repairs). */
export function calculateRepairsCost(
  playerId: string,
  properties: Record<number, PropertyState>,
  perBranch: number,
  perCorporation: number,
): { branches: number; corporations: number; total: number } {
  let branches = 0;
  let corporations = 0;
  for (const prop of Object.values(properties)) {
    if (prop.ownerId !== playerId || prop.buildingLevel === 0) continue;
    if (prop.buildingLevel === 5) {
      corporations += 1;
    } else {
      branches += prop.buildingLevel;
    }
  }
  return {
    branches,
    corporations,
    total: branches * perBranch + corporations * perCorporation,
  };
}
