import { describe, expect, it } from "vitest";
import {
  acceptTrade,
  buildUpgrade,
  chooseSpeedBusMove,
  createGame,
  createRulesConfig,
  createSeededRng,
  evaluateTradeBalance,
  executeBankruptcy,
  handleTimeout,
  proposeTrade,
  surrender,
} from "../src/engine/index.js";

describe("trading validation", () => {
  it("enforces the 50% difference / 2x ratio rule for non-teammate trades", () => {
    const state = createGame({
      id: "g-trade",
      mode: "classic",
      nowMs: 0,
      players: [
        { id: "p1", name: "Alice" },
        { id: "p2", name: "Bob" },
      ],
    });
    state.properties[1]!.ownerId = "p1"; // Lidl $600
    state.properties[5]!.ownerId = "p2"; // Visa $2,000

    // $600 vs $2,000 -> too lopsided
    expect(
      evaluateTradeBalance({ cash: 0, properties: [1] }, { cash: 0, properties: [5] }, state.properties)
        .valid,
    ).toBe(false);
    expect(
      proposeTrade(state, "p1", "p2", { cash: 0, properties: [1] }, { cash: 0, properties: [5] }).ok,
    ).toBe(false);

    // $1,000 vs $2,000 -> exactly 2x / 50% diff -> VALID
    const res = proposeTrade(
      state,
      "p1",
      "p2",
      { cash: 400, properties: [1] },
      { cash: 0, properties: [5] },
    );
    expect(res.ok).toBe(true);
    const tradeId = state.pendingTrades[0]!.id;
    expect(acceptTrade(state, "p2", tradeId).ok).toBe(true);
    expect(state.properties[1]!.ownerId).toBe("p2");
    expect(state.properties[5]!.ownerId).toBe("p1");
  });

  it("blocks trading mortgaged properties and groups with buildings", () => {
    const state = createGame({
      id: "g-trade-lock",
      mode: "classic",
      nowMs: 0,
      players: [
        { id: "p1", name: "Alice" },
        { id: "p2", name: "Bob" },
      ],
    });
    state.properties[1]!.ownerId = "p1";
    state.properties[3]!.ownerId = "p1";
    state.properties[5]!.ownerId = "p2";
    buildUpgrade(state, "p1", 1, 100);

    // Even trying to trade Walmart (#3) is blocked because Lidl (#1) has a branch
    expect(
      proposeTrade(state, "p1", "p2", { cash: 1000, properties: [3] }, { cash: 0, properties: [5] }).ok,
    ).toBe(false);
  });
});

describe("game modes (2v2, Showdown, Custom)", () => {
  it("seats 2v2 players alternating A/B/A/B, allows gifted mortgaged trades, and transfers bank-debt estate to teammate", () => {
    const state = createGame({
      id: "g-2v2",
      mode: "team2v2",
      nowMs: 0,
      players: [
        { id: "a1", name: "A1", team: 0 },
        { id: "a2", name: "A2", team: 0 },
        { id: "b1", name: "B1", team: 1 },
        { id: "b2", name: "B2", team: 1 },
      ],
    });

    expect(state.players.map((p) => p.team)).toEqual([0, 1, 0, 1]);

    // Give A1 a mortgaged property; gifting it to teammate A2 for $0 is allowed
    state.properties[1]!.ownerId = "a1";
    state.properties[1]!.mortgaged = true;
    const trade = proposeTrade(state, "a1", "a2", { cash: 0, properties: [1] }, { cash: 0, properties: [] });
    expect(trade.ok).toBe(true);
    expect(acceptTrade(state, "a2", state.pendingTrades[0]!.id).ok).toBe(true);
    expect(state.properties[1]!.ownerId).toBe("a2");

    // If A2 surrenders (bank debt), A1 inherits A2's properties instead of the bank
    surrender(state, "a2", 1000);
    expect(state.properties[1]!.ownerId).toBe("a1");
    expect(state.properties[1]!.mortgaged).toBe(false);
  });

  it("deals all 28 companies evenly in Showdown and applies 75% building sell-back", () => {
    const rng = createSeededRng(123);
    const state = createGame({
      id: "g-showdown",
      mode: "showdown",
      nowMs: 0,
      players: [
        { id: "p1", name: "P1" },
        { id: "p2", name: "P2" },
        { id: "p3", name: "P3" },
      ],
      rng,
    });

    const ownedCount = Object.values(state.properties).filter((p) => p.ownerId !== null).length;
    expect(ownedCount).toBe(28);
    expect(state.rules.buildingSellBackRatio).toBe(0.75);
    expect(state.rules.fieldDestructionCard).toBe(true);
    expect(state.chanceDeck).toHaveLength(21);
  });

  it("clamps Custom mode settings and forces rentTaxStartMinutes >= salaryStopMinutes", () => {
    const rules = createRulesConfig("custom", {
      baseMode: "speed",
      startingCash: 999999,
      salaryStopMinutes: 80,
      rentTaxStartMinutes: 20,
      mortgageDurationRounds: 1,
      auctionOpeningPriceRatio: 0.1,
    });
    expect(rules.startingCash).toBe(50000);
    expect(rules.salaryStopMinutes).toBe(80);
    expect(rules.rentTaxStartMinutes).toBe(80);
    expect(rules.mortgageDurationRounds).toBe(3);
    expect(rules.auctionOpeningPriceRatio).toBe(0.1);
  });

  it("auto-bankrupts after 3 consecutive missed turns", () => {
    const state = createGame({
      id: "g-timeout",
      mode: "classic",
      nowMs: 0,
      players: [
        { id: "p1", name: "Alice" },
        { id: "p2", name: "Bob" },
      ],
    });
    const rng = createSeededRng(99);

    // Tick like the Discord timer without manually resetting timers/phases.
    let struckThisTurn = false;
    let previousTurnKey = "0:0";
    let advancedTicks = 0;
    for (let t = 1000; t <= 2_000_000 && state.phase.kind !== "game_over"; t += 1000) {
      const before = { index: state.currentPlayerIndex, count: state.players[state.currentPlayerIndex]!.consecutiveTimeouts };
      handleTimeout(state, t, rng);
      const delta = state.players[before.index]!.consecutiveTimeouts - before.count;
      if (delta !== 0) {
        expect(delta).toBe(1);
        expect(struckThisTurn).toBe(false);
        struckThisTurn = true;
      }
      const turnKey = `${state.currentPlayerIndex}:${state.turnStartedAtMs}`;
      if (turnKey !== previousTurnKey) {
        struckThisTurn = false;
        previousTurnKey = turnKey;
      }
      advancedTicks += 1;
    }
    expect(advancedTicks).toBeGreaterThan(0);
    expect(state.phase.kind).toBe("game_over");
    expect(state.players.filter((p) => p.bankrupt)).toHaveLength(1);
    expect(Math.max(...state.players.map((p) => p.consecutiveTimeouts))).toBeGreaterThanOrEqual(3);

    // Smoke-check executeBankruptcy export is wired
    expect(typeof executeBankruptcy).toBe("function");
  });

  it("clears speed_bus_choice cleanly when a player goes bankrupt during a BUS move", () => {
    const state = createGame({
      id: "g-bus-bankrupt",
      mode: "speed",
      nowMs: 0,
      players: [
        { id: "p1", name: "P1" },
        { id: "p2", name: "P2" },
        { id: "p3", name: "P3" },
      ],
    });
    // Put p1 on pos 0 with only $100, moving 4 spaces hits Income Tax ($2,000) -> instant bankruptcy
    state.players[0]!.position = 0;
    state.players[0]!.cash = 100;
    state.phase = { kind: "speed_bus_choice", playerId: "p1", die1: 4, die2: 2 };

    const res = chooseSpeedBusMove(state, "p1", "die1", 1000, createSeededRng(1));
    expect(res.ok).toBe(true);
    expect(state.players[0]!.bankrupt).toBe(true);
    // The eliminated current player's turn advances to the next active player.
    expect(state.phase.kind).toBe("pre_roll");
    expect(state.players[state.currentPlayerIndex]!.id).toBe("p2");
  });
});
