import { shuffle, type Rng } from "./rng.js";
import type { ChanceCardDef, ChanceCardId, GameState } from "./types.js";

/** Complete Chance deck matching monopoly-game.io/en (20 standard + 1 Showdown card). */
export const CHANCE_CARDS: Record<ChanceCardId, ChanceCardDef> = {
  advance_to_go: {
    id: "advance_to_go",
    title: "Advance to GO",
    description: "Move straight to GO. Collect $2,000 salary plus $1,000 landing bonus ($3,000 if salary is active).",
  },
  go_to_jail: {
    id: "go_to_jail",
    title: "Go to Jail",
    description: "Go directly to Jail. Do not pass GO, do not collect salary.",
  },
  income_tax: {
    id: "income_tax",
    title: "Income Tax",
    description: "Pay the bank $1,000.",
  },
  bank_dividend: {
    id: "bank_dividend",
    title: "Bank Dividend",
    description: "Collect $1,500 from the bank.",
  },
  pay_each_player: {
    id: "pay_each_player",
    title: "Pay Each Player",
    description: "Pay $500 to every active opponent.",
  },
  collect_from_each: {
    id: "collect_from_each",
    title: "Collect From Each",
    description: "Collect $500 from every active opponent.",
  },
  nearest_finance: {
    id: "nearest_finance",
    title: "Nearest Finance",
    description: "Advance to the next Finance company (Visa, Mastercard, PayPal, or Revolut). Pay normal rent if owned.",
  },
  nearest_industry: {
    id: "nearest_industry",
    title: "Nearest Industry",
    description: "Advance to the next Industry company (DHL or FedEx). Pay normal dice-multiple rent if owned.",
  },
  go_back_3: {
    id: "go_back_3",
    title: "Go Back 3",
    description: "Move back 3 spaces and resolve the destination square.",
  },
  building_repairs: {
    id: "building_repairs",
    title: "Building Repairs",
    description: "Pay $250 per branch and $1,000 per Corporation.",
  },
  get_out_of_jail_free: {
    id: "get_out_of_jail_free",
    title: "Get Out of Jail Free",
    description: "Keep this card until used to leave Jail for free. Cannot be sold or traded.",
  },
  advance_to_tesla: {
    id: "advance_to_tesla",
    title: "Advance to Tesla",
    description: "Advance to Tesla (#31). Collect salary if you pass GO.",
  },
  bank_bonus: {
    id: "bank_bonus",
    title: "Bank Bonus",
    description: "Collect $2,000 from the bank.",
  },
  casino_trip: {
    id: "casino_trip",
    title: "Casino Trip",
    description: "Advance to the Casino (#20). Collect salary if you pass GO.",
  },
  advance_to_amazon: {
    id: "advance_to_amazon",
    title: "Advance to Amazon",
    description: "Advance to Amazon (#26). Collect salary if you pass GO.",
  },
  birthday: {
    id: "birthday",
    title: "Birthday",
    description: "Collect $500 from every active opponent.",
  },
  bank_error: {
    id: "bank_error",
    title: "Bank Error",
    description: "Collect $1,000 from the bank.",
  },
  street_repairs: {
    id: "street_repairs",
    title: "Street Repairs",
    description: "Pay $400 per branch and $1,150 per Corporation.",
  },
  investment_matures: {
    id: "investment_matures",
    title: "Investment Matures",
    description: "Collect $1,500 from the bank.",
  },
  advance_to_mcdonalds: {
    id: "advance_to_mcdonalds",
    title: "Advance to McDonald's",
    description: "Advance to McDonald's (#11). Collect salary if you pass GO.",
  },
  field_destruction: {
    id: "field_destruction",
    title: "Field Destruction",
    description:
      "Every owned company within 3 squares of you (both directions) loses 1 building; if it has no buildings, it becomes mortgaged.",
    showdownOnly: true,
  },
};

export const STANDARD_CHANCE_IDS: readonly ChanceCardId[] = Object.values(CHANCE_CARDS)
  .filter((c) => !c.showdownOnly)
  .map((c) => c.id);

/** Creates a shuffled Chance deck (20 cards normally, 21 if Field Destruction is enabled). */
export function createChanceDeck(includeFieldDestruction: boolean, rng: Rng): ChanceCardId[] {
  const cards = includeFieldDestruction
    ? [...STANDARD_CHANCE_IDS, "field_destruction" as const]
    : [...STANDARD_CHANCE_IDS];
  return shuffle(cards, rng);
}

/**
 * Draws the top card from the deck.
 * Reshuffles the discard pile automatically when the draw pile runs empty.
 * Note: Get Out of Jail Free is NOT added to discard when drawn; it returns only when played.
 */
export function drawChanceCard(state: GameState, rng: Rng): ChanceCardId {
  if (state.chanceDeck.length === 0) {
    if (state.chanceDiscard.length === 0) {
      state.chanceDeck = createChanceDeck(state.rules.fieldDestructionCard, rng);
    } else {
      state.chanceDeck = shuffle(state.chanceDiscard, rng);
      state.chanceDiscard = [];
    }
  }
  const card = state.chanceDeck.pop();
  if (!card) {
    throw new Error("Chance deck is unexpectedly empty");
  }
  if (card !== "get_out_of_jail_free") {
    state.chanceDiscard.push(card);
  }
  return card;
}

/** Returns a Get Out of Jail Free card back to the discard pile when used or owner is eliminated. */
export function returnJailCardToDiscard(state: GameState, count = 1): void {
  for (let i = 0; i < count; i++) {
    state.chanceDiscard.push("get_out_of_jail_free");
  }
}
