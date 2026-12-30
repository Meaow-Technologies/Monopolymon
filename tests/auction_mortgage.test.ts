import { describe, expect, it } from "vitest";
import {
  buildUpgrade,
  createGame,
  declineProperty,
  endTurn,
  getAuctionOpeningBid,
  mortgageProperty,
  passAuction,
  placeAuctionBid,
  rollDice,
} from "../src/engine/index.js";

function setupBuyDecision(position: number, declinerCash = 15000) {
  const state = createGame({
    id: "g-auction",
    mode: "classic",
    nowMs: 1000,
    players: [
      { id: "p1", name: "Alice" },
      { id: "p2", name: "Bob" },
      { id: "p3", name: "Carol" },
    ],
  });
  state.players[0]!.position = position;
  state.players[0]!.cash = declinerCash;
  state.phase = {
    kind: "buy_decision",
    playerId: "p1",
    position,
    price: getAuctionOpeningBid(1, { ...state.rules, auctionOpeningPriceRatio: 1 }),
  };
  return state;
}

describe("custom auction rules (90% off opening + $2/$10/$50/$100 round-robin)", () => {
  it("opens auctions at 10% of listed price (90% less) with [$2, $10, $50, $100] increments", () => {
    const state = setupBuyDecision(1); // Lidl = $600 -> opens at $60
    const res = declineProperty(state, "p1", 1000);
    expect(res.ok).toBe(true);
    expect(state.phase.kind).toBe("auction");
    if (state.phase.kind !== "auction") return;

    expect(state.phase.openingBid).toBe(60);
    expect(state.phase.currentBid).toBe(60);
    expect(state.phase.increments).toEqual([2, 10, 50, 100]);
    // Decliner excluded by default; round-robin order starts with p2 then p3
    expect(state.phase.eligibleOrder).toEqual(["p2", "p3"]);
  });

  it("enforces round-robin bidding one by one and validates increment options", () => {
    const state = setupBuyDecision(39); // Microsoft = $4,000 -> opens at $400
    declineProperty(state, "p1", 1000);

    // Out-of-turn bidder rejected
    expect(placeAuctionBid(state, "p3", { increment: 10 }, 1100).ok).toBe(false);
    // Invalid increment rejected
    expect(placeAuctionBid(state, "p2", { increment: 25 }, 1100).ok).toBe(false);

    // p2 opens with +$10 increment -> $410
    expect(placeAuctionBid(state, "p2", { increment: 10 }, 1100).ok).toBe(true);
    // p3 raises by +$50 -> $460
    expect(placeAuctionBid(state, "p3", { increment: 50 }, 1200).ok).toBe(true);
    // p2 raises by +$2 -> $462
    expect(placeAuctionBid(state, "p2", { increment: 2 }, 1300).ok).toBe(true);
    // p3 raises by +$100 -> $562
    expect(placeAuctionBid(state, "p3", { increment: 100 }, 1400).ok).toBe(true);
    // p2 passes -> p3 wins Microsoft for $562!
    expect(passAuction(state, "p2", 1500).ok).toBe(true);

    expect(state.phase.kind).toBe("post_roll");
    expect(state.properties[39]!.ownerId).toBe("p3");
    expect(state.players[2]!.cash).toBe(15000 - 562);
  });

  it("lets first bidder place exact opening bid (10% of face price)", () => {
    const state = setupBuyDecision(6); // Nike = $1,000 -> opens at $100
    declineProperty(state, "p1", 1000);

    expect(placeAuctionBid(state, "p2", { amount: 100 }, 1100).ok).toBe(true);
    expect(passAuction(state, "p3", 1200).ok).toBe(true);

    expect(state.properties[6]!.ownerId).toBe("p2");
    expect(state.players[1]!.cash).toBe(14900);
  });

  it("leaves property unowned when all bidders pass", () => {
    const state = setupBuyDecision(1);
    declineProperty(state, "p1", 1000);
    passAuction(state, "p2", 1100);
    passAuction(state, "p3", 1200);
    expect(state.properties[1]!.ownerId).toBeNull();
    expect(state.phase.kind).toBe("post_roll");
  });
});

describe("mortgages and 7-round expiry", () => {
  it("blocks mortgaging when group has buildings and triggers forced auction after 7 rounds", () => {
    const state = createGame({
      id: "g-mort",
      mode: "classic",
      nowMs: 0,
      players: [
        { id: "p1", name: "Alice" },
        { id: "p2", name: "Bob" },
      ],
    });
    state.properties[1]!.ownerId = "p1";
    state.properties[3]!.ownerId = "p1";

    expect(buildUpgrade(state, "p1", 1, 100).ok).toBe(true);
    expect(mortgageProperty(state, "p1", 3, 200).ok).toBe(false);

    // Clear building and mortgage Walmart (#3)
    state.properties[1]!.buildingLevel = 0;
    expect(mortgageProperty(state, "p1", 3, 300).ok).toBe(true);
    expect(state.properties[3]!.mortgageRoundsLeft).toBe(7);

    // Advance 7 full turns back to p1
    for (let r = 0; r < 7; r++) {
      // Set p1/p2 phase cleanly to simulate turn cycling
      state.phase = { kind: "post_roll" };
      state.extraTurnGranted = false;
      endTurn(state, "p1", 1000 + r * 1000); // -> p2
      state.phase = { kind: "post_roll" };
      state.extraTurnGranted = false;
      endTurn(state, "p2", 1500 + r * 1000); // -> p1 (ticks mortgage!)
    }

    // After 7 rounds, Walmart enters forced auction opening at $60 (10% of $600)
    expect(state.phase.kind).toBe("auction");
    if (state.phase.kind === "auction") {
      expect(state.phase.reason).toBe("mortgage_expired");
      expect(state.phase.openingBid).toBe(60);
      // Former owner IS allowed to bid in mortgage_expired auctions
      expect(state.phase.eligibleOrder).toContain("p1");
    }

    // Ensure rolling is blocked during forced auction
    expect(rollDice(state, "p1", 99999).ok).toBe(false);
  });
});
