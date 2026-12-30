import { describe, expect, it } from "vitest";
import {
  applyRentTax,
  CHANCE_CARDS,
  createChanceDeck,
  createGame,
  createSeededRng,
  drawChanceCard,
  getRentTaxRate,
  isSalaryActive,
  playCasino,
  returnJailCardToDiscard,
} from "../src/engine/index.js";

describe("Chance deck", () => {
  it("contains 20 cards normally and 21 cards in Showdown", () => {
    const rng = createSeededRng(42);
    const classicDeck = createChanceDeck(false, rng);
    const showdownDeck = createChanceDeck(true, rng);

    expect(classicDeck).toHaveLength(20);
    expect(classicDeck).not.toContain("field_destruction");
    expect(showdownDeck).toHaveLength(21);
    expect(showdownDeck).toContain("field_destruction");
    expect(Object.keys(CHANCE_CARDS)).toHaveLength(21);
  });

  it("removes Get Out of Jail Free from circulation while held and reshuffles when empty", () => {
    const rng = createSeededRng(7);
    const state = createGame({
      id: "g-chance",
      mode: "classic",
      nowMs: 0,
      players: [
        { id: "p1", name: "Alice" },
        { id: "p2", name: "Bob" },
      ],
      rng,
    });

    const drawn = [];
    for (let i = 0; i < 20; i++) {
      drawn.push(drawChanceCard(state, rng));
    }
    expect(new Set(drawn).size).toBe(20);
    expect(state.chanceDeck).toHaveLength(0);
    expect(state.chanceDiscard).toHaveLength(19);
    expect(state.chanceDiscard).not.toContain("get_out_of_jail_free");

    // Next pass reshuffles only the 19 cards
    const secondPass = drawChanceCard(state, rng);
    expect(secondPass).not.toBe("get_out_of_jail_free");
    expect(state.chanceDeck).toHaveLength(18);

    // Returning card puts it back into discard pile
    returnJailCardToDiscard(state, 1);
    expect(state.chanceDiscard).toContain("get_out_of_jail_free");
  });
});

describe("dynamic economy & Casino", () => {
  it("stops GO salary at minute 46 (Classic) and applies progressive rent tax 50% -> 99%", () => {
    const state = createGame({
      id: "g-econ",
      mode: "classic",
      nowMs: 0,
      players: [
        { id: "p1", name: "Alice" },
        { id: "p2", name: "Bob" },
      ],
    });

    expect(isSalaryActive(state, 45 * 60_000)).toBe(true);
    expect(isSalaryActive(state, 46 * 60_000)).toBe(false);

    expect(getRentTaxRate(state.rules, 60)).toBe(0);
    expect(getRentTaxRate(state.rules, 61)).toBeCloseTo(0.5);
    expect(getRentTaxRate(state.rules, 66)).toBeCloseTo(0.6);
    expect(getRentTaxRate(state.rules, 71)).toBeCloseTo(0.7);
    expect(getRentTaxRate(state.rules, 86)).toBeCloseTo(0.99);
    expect(getRentTaxRate(state.rules, 120)).toBeCloseTo(0.99);

    expect(applyRentTax(2000, 0.5)).toEqual({ grossRent: 2000, taxAmount: 1000, netToOwner: 1000 });
    expect(applyRentTax(2000, 0.99)).toEqual({ grossRent: 2000, taxAmount: 1980, netToOwner: 20 });
  });

  it("handles Casino payouts (6x/3x/2x) and bank-funded $500 jackpot pool", () => {
    const state = createGame({
      id: "g-casino",
      mode: "classic",
      nowMs: 0,
      players: [
        { id: "p1", name: "Alice" },
        { id: "p2", name: "Bob" },
      ],
    });
    state.phase = { kind: "casino", playerId: "p1", betAmount: 1000 };

    // RNG returning 0 -> rolled die = 1, jackpotRoll = 1 (jackpot hit!)
    const winRng = { next: () => 0 };
    const startCash = state.players[0]!.cash;
    const res = playCasino(state, "p1", [1, 2], 1000, winRng);
    expect(res.ok).toBe(true);
    // Bet $1,000, bank adds $500 to jackpot, 2 picks => 3x ($3,000), jackpot hits ($500)
    expect(state.players[0]!.cash).toBe(startCash - 1000 + 3000 + 500);
    expect(state.casinoJackpot).toBe(0);
    expect(state.phase.kind).toBe("post_roll");

    // Miss both die and jackpot -> bank still added $500 to pool
    state.phase = { kind: "casino", playerId: "p1", betAmount: 1000 };
    const loseRng = { next: () => 0.9 }; // rolled 6, jackpotRoll 19
    const beforeMiss = state.players[0]!.cash;
    playCasino(state, "p1", [1], 2000, loseRng);
    expect(state.players[0]!.cash).toBe(beforeMiss - 1000);
    expect(state.casinoJackpot).toBe(500);
  });
});
