/**
 * Regression properties for the invariant audit's confirmed bug families.
 *
 * Each block encodes the CORRECT behavior found by the recon probes now that
 * the fixes have landed, plus the general property that should hold for any
 * rollout. They are written to fail on the pre-fix engine:
 *   F1  timeout strike scoping (no strikes during auction/debt, one per turn)
 *   F2  auction/surrender/queue integrity (highest bidder voided, queue parked,
 *       jailed owner resumes to jail_turn)
 *   F3  Mr. Monopoly lifecycle (resumes for the roller only, never leaks,
 *       forfeited at Casino / Go To Jail)
 *   F4  collect-from-each / Birthday resolves every short opponent
 *   F5  pause preserves turn/auction/debt deadlines
 *   F6  bankrupt current player advances (roll bankruptcy, own-mortgage auction)
 *   F7  trades are gated by phase and expire when the phase changes
 *   F8  out-of-turn flags / debt creditor attribution
 *   F9  invalid board positions fail gracefully without mutating state
 */
import { describe, expect, it } from "vitest";
import {
  acceptTrade,
  buildUpgrade,
  buyProperty,
  COMPANY_SPACES,
  confirmResume,
  createGame,
  createSeededRng,
  declineProperty,
  endTurn,
  handleTimeout,
  mortgageProperty,
  passAuction,
  payDebt,
  placeAuctionBid,
  proposeTrade,
  requestPause,
  rollDice,
  sellBuilding,
  surrender,
  unmortgageProperty,
  votePause,
  type ActionResult,
  type GameMode,
  type GameState,
  type PlayerCreateInput,
  type Rng,
} from "../src/engine/index.js";
import { checkInvariants, formatViolations } from "./helpers/invariants.js";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const DIFFS = ["hard", "normal", "easy"] as const;

function makePlayers(n: number, opts: { bots?: boolean | undefined; teams?: boolean | undefined } = {}): PlayerCreateInput[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `p${i + 1}`,
    name: `P${i + 1}`,
    isBot: opts.bots ?? false,
    ...(opts.bots ? { botDifficulty: DIFFS[i % DIFFS.length]! } : {}),
    ...(opts.teams ? { team: (i % 2) as 0 | 1 } : {}),
  }));
}

function mk(
  mode: GameMode,
  n: number,
  opts: { seed?: number; nowMs?: number; bots?: boolean; teams?: boolean } = {},
): GameState {
  return createGame({
    id: `reg-${mode}-${n}`,
    mode,
    players: makePlayers(n, { bots: opts.bots, teams: opts.teams ?? mode === "team2v2" }),
    nowMs: opts.nowMs ?? 0,
    rng: createSeededRng(opts.seed ?? 1),
  });
}

function rngOf(values: number[]): Rng {
  let i = 0;
  return {
    next: () => values[i++] ?? values[values.length - 1] ?? 0,
  };
}

/** Non-narrowing phase accessor: engine actions mutate state.phase behind TS's back. */
function phaseOf(state: GameState): GameState["phase"] {
  return state.phase;
}

function expectClean(state: GameState, label: string): void {
  const violations = checkInvariants(state);
  expect(violations, `${label}\n${formatViolations(violations)}`).toEqual([]);
}

function expectOk(result: ActionResult, label: string): void {
  expect(result.ok, `${label}: ${result.error ?? "(no error message)"}`).toBe(true);
}

/** Deck with `top` as the next card drawn (drawChanceCard pops from the end). */
function deckWithTop(top: string): GameState["chanceDeck"] {
  const base = [
    "advance_to_go",
    "go_to_jail",
    "income_tax",
    "bank_dividend",
    "pay_each_player",
    "collect_from_each",
    "nearest_finance",
    "nearest_industry",
    "go_back_3",
    "building_repairs",
    "get_out_of_jail_free",
    "advance_to_tesla",
    "bank_bonus",
    "casino_trip",
    "advance_to_amazon",
    "birthday",
    "bank_error",
    "street_repairs",
    "investment_matures",
    "advance_to_mcdonalds",
  ].filter((c) => c !== top);
  return [...base, top] as GameState["chanceDeck"];
}

// ===========================================================================
// F1 — timeout strike scoping
// ===========================================================================

describe("F1 timeout semantics", () => {
  it("does not charge the turn timer while an auction is live", () => {
    const state = mk("classic", 3);
    state.turnStartedAtMs = 0;
    state.phase = { kind: "buy_decision", playerId: "p1", position: 39, price: 4000 };
    expectOk(declineProperty(state, "p1", 70_000), "decline");
    const phase = phaseOf(state);
    expect(phase.kind).toBe("auction");
    if (phase.kind !== "auction") return;
    expect(phase.deadlineMs).toBe(90_000); // 20 s auction timer
    expect(90_000).toBeGreaterThan(75_000); // turn deadline (75 s) already passed

    for (const t of [76_000, 77_000, 78_000]) {
      handleTimeout(state, t, createSeededRng(1));
      expect(state.players[0]!.consecutiveTimeouts, `strike charged at t=${t}`).toBe(0);
      expect(state.players[0]!.bankrupt).toBe(false);
      expect(phaseOf(state).kind).toBe("auction");
    }
    expectClean(state, "waiting on auction");
  });

  it("does not charge the turn timer while another player's debt is being resolved", () => {
    const state = mk("classic", 3);
    state.turnStartedAtMs = 0;
    state.players[1]!.cash = 0; // debtor p2 cannot pay
    state.phase = {
      kind: "debt",
      debtorId: "p2",
      creditorId: "p1",
      amountOwed: 400,
      reason: "Chance: Collect From Each",
      isRent: false,
      deadlineMs: 80_000,
      onResolved: {
        type: "collect_remaining",
        remainingTargets: ["p3"],
        perTargetAmount: 500,
        source: "Chance: Collect From Each",
        collectorId: "p1",
        diceTotal: 2,
      },
    };
    expectClean(state, "debt setup");
    for (const t of [76_000, 77_000, 78_000]) {
      handleTimeout(state, t, createSeededRng(1));
      expect(state.players[0]!.consecutiveTimeouts, `strike charged at t=${t}`).toBe(0);
      expect(state.players[0]!.bankrupt).toBe(false);
      expect(phaseOf(state).kind).toBe("debt");
      expect(state.players[1]!.bankrupt).toBe(false);
    }
    expectClean(state, "waiting on debt");

    // The debt's own deadline resolves it (bankrupt debtor -> creditor gets nothing,
    // current player's collection continues and the turn stays with p1).
    handleTimeout(state, 80_001, createSeededRng(1));
    expect(state.players[1]!.bankrupt).toBe(true);
    expect(state.currentPlayerIndex).toBe(0);
    expect(state.players[0]!.consecutiveTimeouts).toBe(0);
    expect(state.players[0]!.cash).toBe(15_500); // p3's remaining $500 was collected
    expect(state.players[2]!.cash).toBe(14_500);
    const phase = phaseOf(state);
    expect(phase.kind).toBe("post_roll");
    expectClean(state, "after debt deadline");
  });

  it("charges at most one strike per turn and keeps auto-playing sub-phases", () => {
    const state = mk("classic", 2);
    const rng = rngOf([0, 0.2]); // 1 + 2 = 3 -> Walmart (#3, unowned)
    handleTimeout(state, 76_000, rng);
    let phase = phaseOf(state);
    expect(phase.kind).toBe("buy_decision");
    if (phase.kind === "buy_decision") expect(phase.position).toBe(3);
    expect(state.players[0]!.consecutiveTimeouts).toBe(1);
    expect(state.turnTimeoutCharged).toBe(true);
    expectClean(state, "strike 1 + buy decision");

    handleTimeout(state, 77_000, rng); // auto-decline to auction
    phase = phaseOf(state);
    expect(phase.kind).toBe("auction");
    expect(state.players[0]!.consecutiveTimeouts).toBe(1);
    expect(state.players[0]!.bankrupt).toBe(false);
    expectClean(state, "auto-decline on charged turn");

    handleTimeout(state, 97_000, rng); // auction deadline (20 s after decline)
    phase = phaseOf(state);
    expect(phase.kind).toBe("post_roll");
    expect(state.players[0]!.consecutiveTimeouts).toBe(1);
    expectClean(state, "auction auto-pass on charged turn");

    handleTimeout(state, 98_000, rng); // auto end turn -> p2
    expect(state.players[0]!.consecutiveTimeouts).toBe(1);
    expect(state.turnTimeoutCharged).toBe(false);
    expect(state.currentPlayerIndex).toBe(1);
    phase = phaseOf(state);
    expect(phase.kind).toBe("pre_roll");
    expectClean(state, "after auto end turn");
  });

  it("debt creditor attribution: a bankrupt creditor's open debt becomes a bank debt", () => {
    const state = mk("classic", 3);
    state.currentPlayerIndex = 1; // p2's turn
    state.turnStartedAtMs = 0;
    state.players[1]!.cash = 0;
    state.players[0]!.cash = 5000;
    state.properties[1]!.ownerId = "p2";
    state.properties[5]!.ownerId = "p1";
    state.phase = {
      kind: "debt",
      debtorId: "p2",
      creditorId: "p1",
      amountOwed: 400,
      reason: "rent",
      isRent: false,
      deadlineMs: 80_000,
      onResolved: { type: "post_roll" },
    };
    expectClean(state, "debt setup");

    // The creditor (p1, not current) surrenders: the debt must fall back to the bank.
    expectOk(surrender(state, "p1", 1000), "creditor surrender");
    expect(state.players[0]!.bankrupt).toBe(true);
    expect(state.players[0]!.cash).toBe(0);
    expect(state.properties[5]!.ownerId).toBeNull();
    const afterSurrender = phaseOf(state);
    expect(afterSurrender.kind).toBe("debt");
    if (afterSurrender.kind === "debt") {
      expect(afterSurrender.creditorId).toBeNull();
      expect(afterSurrender.debtorId).toBe("p2");
    }
    expectClean(state, "creditor bankrupt in debt");

    // On expiry the debtor goes bankrupt to the bank; its estate must NOT go to p1.
    handleTimeout(state, 80_001, createSeededRng(1));
    const phase = phaseOf(state);
    expect(phase.kind).toBe("game_over");
    if (phase.kind === "game_over") expect(phase.winnerIds).toEqual(["p3"]);
    expect(state.players[0]!.cash).toBe(0);
    expect(state.players[1]!.bankrupt).toBe(true);
    expect(state.properties[1]!.ownerId).toBeNull();
    expect(state.players[1]!.eliminatedOrder).toBe(2);
    expectClean(state, "debt expiry after creditor exit");
  });
});

// ===========================================================================
// F2 — auction / surrender / queue integrity
// ===========================================================================

describe("F2 auction integrity", () => {
  it("a surrendering highest bidder is voided and the auction still sells to someone else", () => {
    const state = mk("classic", 4);
    state.phase = { kind: "buy_decision", playerId: "p1", position: 39, price: 4000 };
    expectOk(declineProperty(state, "p1", 1000), "decline");
    expectOk(placeAuctionBid(state, "p2", { amount: 400 }, 1100), "p2 bid");
    let phase = phaseOf(state);
    expect(phase.kind).toBe("auction");
    if (phase.kind !== "auction") return;
    expect(phase.highestBidderId).toBe("p2");

    expectOk(surrender(state, "p2", 1200), "p2 surrender");
    phase = phaseOf(state);
    expect(phase.kind).toBe("auction");
    if (phase.kind !== "auction") return;
    expect(phase.highestBidderId, "bankrupt highest bidder must be cleared").toBeNull();
    expect(phase.hasBid).toBe(false);
    expect(phase.currentBid).toBe(phase.openingBid);
    expect(phase.eligibleOrder).toEqual(["p3", "p4"]);
    expect(phase.eligibleOrder).not.toContain("p2");
    expect(phase.eligibleOrder.some((id) => state.players.find((p) => p.id === id)!.bankrupt)).toBe(false);
    expectClean(state, "after highest-bidder surrender");

    expectOk(placeAuctionBid(state, "p3", { amount: 400 }, 1300), "p3 bid opening");
    expectOk(passAuction(state, "p4", 1400), "p4 pass");
    phase = phaseOf(state);
    expect(phase.kind).toBe("post_roll");
    expect(state.properties[39]!.ownerId).toBe("p3");
    expect(state.properties[39]!.mortgaged).toBe(false);
    expect(state.players[2]!.cash).toBe(15_000 - 400);
    expect(state.players[1]!.bankrupt).toBe(true);
    expect(state.players[1]!.cash).toBe(0);
    expectClean(state, "after auction sells to p3");
  });

  it("queued expired mortgages stay inside auction/debt parking, drain in order, and a jailed owner resumes to jail_turn", () => {
    const state = mk("classic", 3);
    state.currentPlayerIndex = 2; // p3's turn will end
    state.phase = { kind: "post_roll" };
    state.turnStartedAtMs = 0;
    state.players[0]!.inJail = true;
    state.players[0]!.position = 10;
    state.players[0]!.cash = 15_000;
    for (const pos of [1, 3]) {
      state.properties[pos]!.ownerId = "p1";
      state.properties[pos]!.mortgaged = true;
      state.properties[pos]!.mortgageRoundsLeft = 1;
    }
    expectClean(state, "pre-turn mortgages");

    expectOk(endTurn(state, "p3", 1000), "end p3 turn");
    let phase = phaseOf(state);
    expect(phase.kind).toBe("auction");
    if (phase.kind === "auction") {
      expect(phase.position).toBe(1);
      expect(phase.reason).toBe("mortgage_expired");
      expect(phase.originPlayerId).toBe("p1");
      expect(phase.eligibleOrder).toEqual(["p2", "p3", "p1"]);
      expect(phase.deadlineMs).toBe(21_000);
    }
    expect(state.auctionQueue.map((a) => a.position)).toEqual([3]);
    expect(state.players[0]!.position).toBe(10);
    expect(state.players[0]!.inJail).toBe(true);
    expect(state.properties[1]!.mortgageRoundsLeft).toBe(state.rules.mortgageDurationRounds);
    expectClean(state, "two queued mortgage auctions");

    // First auction (Lidl): p2 bids opening $60, p3 and p1 pass.
    expectOk(placeAuctionBid(state, "p2", { amount: 60 }, 1100), "p2 bids Lidl");
    expectOk(passAuction(state, "p3", 1200), "p3 passes Lidl");
    expectOk(passAuction(state, "p1", 1300), "p1 passes Lidl");
    phase = phaseOf(state);
    expect(phase.kind).toBe("auction");
    if (phase.kind === "auction") {
      expect(phase.position).toBe(3);
      expect(phase.reason).toBe("mortgage_expired");
      expect(phase.eligibleOrder).toEqual(["p2", "p3", "p1"]);
      expect(phase.hasBid).toBe(false);
    }
    expect(state.auctionQueue).toEqual([]);
    expect(state.properties[1]!.ownerId).toBe("p2");
    expect(state.properties[1]!.mortgaged).toBe(false);
    expect(state.players[1]!.cash).toBe(15_000 - 60);
    expectClean(state, "second auction active");

    // Second auction (Walmart): p2 wins at $60 again; owner p1 is in Jail.
    expectOk(placeAuctionBid(state, "p2", { amount: 60 }, 1400), "p2 bids Walmart");
    expectOk(passAuction(state, "p3", 1500), "p3 passes Walmart");
    expectOk(passAuction(state, "p1", 1600), "p1 passes Walmart");
    phase = phaseOf(state);
    expect(phase.kind).toBe("jail_turn");
    if (phase.kind === "jail_turn") expect(phase.kind).toBe("jail_turn");
    expect(state.currentPlayerIndex).toBe(0);
    expect(state.players[0]!.inJail).toBe(true);
    expect(state.players[0]!.position).toBe(10);
    expect(state.properties[3]!.ownerId).toBe("p2");
    expect(state.properties[3]!.mortgaged).toBe(false);
    expect(state.players[1]!.cash).toBe(15_000 - 120);
    expect(state.auctionQueue).toEqual([]);
    expectClean(state, "resumed jail turn after auctions");
  });
});

// ===========================================================================
// F3 — Mr. Monopoly (M1) lifecycle
// ===========================================================================

describe("F3 M1 lifecycle", () => {
  it("resumes for the roller only and never leaks to the next player", () => {
    const state = mk("speed", 3, { seed: 2 });
    state.round = 8; // Speed Die joined
    state.currentPlayerIndex = 0;
    state.phase = { kind: "pre_roll" };
    state.turnStartedAtMs = 0;
    state.players[0]!.position = 0;
    // die1=1, die2=2, speed die index 5 => m1 ; total 3 => Walmart (#3)
    const rng = rngOf([0.0, 0.2, 0.99]);
    expectOk(rollDice(state, "p1", 1000, rng), "M1 roll");
    let phase = phaseOf(state);
    expect(phase.kind).toBe("buy_decision");
    if (phase.kind === "buy_decision") {
      expect(phase.position).toBe(3);
      expect(phase.playerId).toBe("p1");
    }
    expect(state.pendingM1PlayerId).toBe("p1");
    expect(state.lastRoll?.speedDie).toBe("m1");
    expectClean(state, "M1 landing on unowned property");

    // Buying in the decision must consume the pending move and advance to the
    // nearest unowned company (#5 Visa), not leave the flag behind.
    expectOk(buyProperty(state, "p1", 2000, rng), "buy Walmart");
    phase = phaseOf(state);
    expect(phase.kind).toBe("buy_decision");
    if (phase.kind === "buy_decision") {
      expect(phase.position).toBe(5);
      expect(phase.playerId).toBe("p1");
    }
    expect(state.players[0]!.position).toBe(5);
    expect(state.pendingM1PlayerId).toBeNull();
    expect(state.properties[3]!.ownerId).toBe("p1");
    expectClean(state, "M1 resumed to Visa");

    // Declining Visa starts an auction; once it resolves the turn continues and
    // the pending move is still not resurrected.
    expectOk(declineProperty(state, "p1", 3000, rng), "decline Visa");
    phase = phaseOf(state);
    expect(phase.kind).toBe("auction");
    if (phase.kind === "auction") {
      expect(phase.position).toBe(5);
      expect(phase.eligibleOrder).toEqual(["p2", "p3"]);
    }
    expectOk(passAuction(state, "p2", 3100, rng), "p2 passes");
    expectOk(passAuction(state, "p3", 3200, rng), "p3 passes");
    phase = phaseOf(state);
    expect(phase.kind).toBe("post_roll");
    expect(state.players[0]!.position).toBe(5);
    expect(state.pendingM1PlayerId).toBeNull();
    expectClean(state, "after declined M1 auction");

    expectOk(endTurn(state, "p1", 3300), "end p1 turn");
    expect(state.currentPlayerIndex).toBe(1);
    expect(state.pendingM1PlayerId).toBeNull();
    expectClean(state, "start of p2 turn");

    // p2 rolls 1 + 2 + speed "1" = 4 -> Income Tax (#4). No M1 move may fire.
    const p2Roll = rollDice(state, "p2", 4000, rngOf([0.0, 0.2, 0.0]));
    expectOk(p2Roll, "p2 roll");
    expect(state.lastRoll?.speedDie).toBe("1");
    expect(state.players[1]!.position).toBe(4);
    expect(state.players[1]!.cash).toBe(17_500 - 2000);
    expect(p2Roll.events.some((e) => e.message.includes("Speed Die (M1)"))).toBe(false);
    expect(state.pendingM1PlayerId).toBeNull();
    phase = phaseOf(state);
    expect(phase.kind).toBe("post_roll");
    expectClean(state, "next player unaffected by M1");
  });

  it("is forfeited at Casino and Go To Jail without leaking", () => {
    // 18 + (1+1) = 20 Casino with speed die m1.
    const casino = mk("speed", 3, { seed: 3 });
    casino.round = 8;
    casino.phase = { kind: "pre_roll" };
    casino.players[0]!.position = 18;
    expectOk(rollDice(casino, "p1", 1000, rngOf([0.0, 0.0, 0.99])), "M1 roll to casino");
    let phase = phaseOf(casino);
    expect(phase.kind).toBe("casino");
    expect(casino.pendingM1PlayerId).toBeNull();
    expect(casino.players[0]!.position).toBe(20);
    expectClean(casino, "M1 at Casino");

    // 28 + (1+1) = 30 Go To Jail with speed die m1.
    const jail = mk("speed", 3, { seed: 3 });
    jail.round = 8;
    jail.phase = { kind: "pre_roll" };
    jail.players[0]!.position = 28;
    expectOk(rollDice(jail, "p1", 1000, rngOf([0.0, 0.0, 0.99])), "M1 roll to Go To Jail");
    phase = phaseOf(jail);
    expect(phase.kind).toBe("post_roll");
    expect(jail.players[0]!.inJail).toBe(true);
    expect(jail.players[0]!.position).toBe(10);
    expect(jail.players[0]!.cash).toBe(17_500);
    expect(jail.pendingM1PlayerId).toBeNull();
    expect(jail.extraTurnGranted).toBe(false);
    expectClean(jail, "M1 at Go To Jail");
  });
});

// ===========================================================================
// F4 — collect_from_each / Birthday
// ===========================================================================

describe("F4 collect from opponents", () => {
  it("collect_from_each resolves every short opponent's remainder (chain of three debts)", () => {
    const state = mk("classic", 4);
    state.players[0]!.position = 0;
    state.players[0]!.cash = 15_000;
    for (const i of [1, 2, 3]) state.players[i]!.cash = 100;
    state.properties[1]!.ownerId = "p2";
    state.properties[3]!.ownerId = "p2";
    state.properties[6]!.ownerId = "p3";
    state.properties[39]!.ownerId = "p4";
    state.chanceDeck = deckWithTop("collect_from_each");
    state.chanceDiscard = [];
    state.phase = { kind: "pre_roll" };
    state.turnStartedAtMs = 0;

    expectOk(rollDice(state, "p1", 1000, rngOf([0])), "roll to Chance #2"); // 1+1
    let phase = phaseOf(state);
    expect(phase.kind).toBe("debt");
    if (phase.kind === "debt") {
      expect(phase.debtorId).toBe("p2");
      expect(phase.creditorId).toBe("p1");
      expect(phase.amountOwed).toBe(400);
      expect(phase.onResolved.type).toBe("collect_remaining");
    }
    // Sequential collection: p2 paid the $100 it had and its $400 remainder opened
    // a debt, so p3/p4 have not been visited yet.
    expect(state.players[0]!.cash).toBe(15_100);
    expect(state.players[1]!.cash).toBe(0);
    expect(state.players[2]!.cash).toBe(100);
    expect(state.players[3]!.cash).toBe(100);
    expectClean(state, "first short opponent");

    // p2: +$600 mortgage, -$400 debt -> $200, then continuation charges p3 $400.
    for (const pos of [1, 3]) expectOk(mortgageProperty(state, "p2", pos, 1100), `p2 mortgage ${pos}`);
    expectOk(payDebt(state, "p2", 1300, createSeededRng(1)), "p2 pays");
    phase = phaseOf(state);
    expect(phase.kind).toBe("debt");
    if (phase.kind === "debt") {
      expect(phase.debtorId).toBe("p3");
      expect(phase.creditorId).toBe("p1");
      expect(phase.amountOwed).toBe(400);
    }
    // p1: 15100 + 400 (p2) + 100 (p3 partial) = 15600; p3's $400 remainder is now a debt.
    expect(state.players[0]!.cash).toBe(15_600);
    expect(state.players[1]!.cash).toBe(200);
    expect(state.players[2]!.cash).toBe(0);
    expect(state.players[3]!.cash).toBe(100);
    expectClean(state, "second short opponent");

    // p3: +$500 mortgage, -$400 debt -> $100, then continuation charges p4 $400.
    expectOk(mortgageProperty(state, "p3", 6, 1400), "p3 mortgage");
    expectOk(payDebt(state, "p3", 1500, createSeededRng(1)), "p3 pays");
    phase = phaseOf(state);
    expect(phase.kind).toBe("debt");
    if (phase.kind === "debt") {
      expect(phase.debtorId).toBe("p4");
      expect(phase.creditorId).toBe("p1");
      expect(phase.amountOwed).toBe(400);
    }
    // p1: 15600 + 400 (p3) + 100 (p4 partial) = 16100; p4's $400 remainder is a debt.
    expect(state.players[0]!.cash).toBe(16_100);
    expect(state.players[2]!.cash).toBe(100);
    expect(state.players[3]!.cash).toBe(0);
    expectClean(state, "third short opponent");

    // p4: +$2,000 mortgage, -$400 debt -> $1,600; queue ends, turn continues.
    expectOk(mortgageProperty(state, "p4", 39, 1600), "p4 mortgage");
    expectOk(payDebt(state, "p4", 1700, createSeededRng(1)), "p4 pays");
    phase = phaseOf(state);
    expect(phase.kind).toBe("post_roll");
    expect(state.players[0]!.cash).toBe(16_500);
    expect(state.players[1]!.cash).toBe(200);
    expect(state.players[2]!.cash).toBe(100);
    expect(state.players[3]!.cash).toBe(1_600);
    expect(state.players.every((p) => !p.bankrupt)).toBe(true);
    expect(state.pendingM1PlayerId).toBeNull();
    expectClean(state, "all shortfalls resolved");
  });

  it("collect_from_each settles every opponent across 2-5 players and mixed cash levels", () => {
    const donorProps = [39, 37, 34, 31, 29, 27, 26, 24];
    const patterns = [
      [0, 100, 250, 499],
      [10, 20, 30, 40],
      [499, 0, 100, 250],
    ];
    for (let n = 2; n <= 5; n++) {
      for (const pattern of patterns) {
        const state = mk("classic", n);
        state.players[0]!.position = 0;
        state.players[0]!.cash = 15_000;
        let initialTotal = 15_000;
        for (let i = 1; i < n; i++) {
          const cash = pattern[(i - 1) % pattern.length]!;
          state.players[i]!.cash = cash;
          initialTotal += cash;
          state.properties[donorProps[(i - 1) * 2]!]!.ownerId = `p${i + 1}`;
          state.properties[donorProps[(i - 1) * 2 + 1]!]!.ownerId = `p${i + 1}`;
        }
        state.chanceDeck = deckWithTop("collect_from_each");
        state.chanceDiscard = [];
        state.phase = { kind: "pre_roll" };
        state.turnStartedAtMs = 0;
        expectOk(rollDice(state, "p1", 1000, rngOf([0])), `n=${n} roll 1+1 to Chance`);
        expectClean(state, `n=${n} after card`);

        let guard = 0;
        while (guard++ < 12) {
          const phase = phaseOf(state);
          if (phase.kind !== "debt") break;
          expect(phase.creditorId, `n=${n} debt must be owed to the collector`).toBe("p1");
          const debtorId = phase.debtorId;
          const debtor = state.players.find((p) => p.id === debtorId)!;
          // Raise enough cash by mortgaging this debtor's donor properties.
          for (const pos of donorProps) {
            const current = phaseOf(state);
            if (current.kind !== "debt" || current.debtorId !== debtorId) break;
            const prop = state.properties[pos]!;
            if (prop.ownerId === debtor.id && !prop.mortgaged && debtor.cash < current.amountOwed) {
              expectOk(mortgageProperty(state, debtor.id, pos, 1000 + guard), `n=${n} mortgage ${pos}`);
            }
          }
          const beforePay = phaseOf(state);
          if (beforePay.kind !== "debt" || beforePay.debtorId !== debtorId) break;
          expectOk(payDebt(state, debtor.id, 2000 + guard, createSeededRng(1)), `n=${n} pay debt`);
          expectClean(state, `n=${n} after ${debtorId} pays`);
        }
        const phase = phaseOf(state);
        expect(phase.kind, `n=${n} pattern=${pattern.join(",")}`).toBe("post_roll");
        expect(state.players[0]!.cash, `n=${n} collector total`).toBe(15_000 + 500 * (n - 1));
        for (let i = 1; i < n; i++) {
          expect(state.players[i]!.bankrupt, `p${i + 1} stays solvent with donor properties`).toBe(false);
        }
        // Ledger: player cash only grows by the mortgage proceeds paid by the bank;
        // the $500-per-opponent collection itself is conserved among players.
        const mortgagedValue = donorProps
          .slice(0, 2 * (n - 1))
          .filter((pos) => state.properties[pos]!.mortgaged)
          .reduce(
            (sum, pos) => sum + (COMPANY_SPACES.find((c) => c.position === pos)?.mortgageValue ?? 0),
            0,
          );
        const finalTotal = state.players.reduce((sum, p) => sum + p.cash, 0);
        expect(finalTotal, `n=${n} cash ledger`).toBe(initialTotal + mortgagedValue);
        expect(state.players[state.currentPlayerIndex]!.id).toBe("p1");
        expectClean(state, `n=${n} final`);
      }
    }
  });

  it("Birthday honors every active opponent including a short one", () => {
    const state = mk("classic", 3);
    state.players[0]!.position = 0;
    state.players[0]!.cash = 15_000;
    state.players[1]!.cash = 100;
    state.players[2]!.cash = 500;
    state.properties[1]!.ownerId = "p2";
    state.properties[3]!.ownerId = "p2";
    state.chanceDeck = deckWithTop("birthday");
    state.chanceDiscard = [];
    state.phase = { kind: "pre_roll" };
    state.turnStartedAtMs = 0;

    expectOk(rollDice(state, "p1", 1000, rngOf([0])), "roll to Chance #2");
    let phase = phaseOf(state);
    expect(phase.kind).toBe("debt");
    if (phase.kind === "debt") {
      expect(phase.debtorId).toBe("p2");
      expect(phase.creditorId).toBe("p1");
      expect(phase.amountOwed).toBe(400);
    }
    expect(state.players[0]!.cash).toBe(15_100);
    expectClean(state, "birthday first short opponent");

    for (const pos of [1, 3]) expectOk(mortgageProperty(state, "p2", pos, 1100), `p2 mortgage ${pos}`);
    expectOk(payDebt(state, "p2", 1300, createSeededRng(1)), "p2 pays");
    phase = phaseOf(state);
    expect(phase.kind).toBe("post_roll");
    // p1: 15000 + 100 (partial) + 400 (shortfall) + 500 (p3 full) = 16000
    expect(state.players[0]!.cash).toBe(16_000);
    expect(state.players[1]!.cash).toBe(200);
    expect(state.players[2]!.cash).toBe(0);
    expect(state.players.every((p) => !p.bankrupt)).toBe(true);
    expectClean(state, "birthday settled");
  });
});

// ===========================================================================
// F5 — pause preserves deadlines
// ===========================================================================

describe("F5 pause deadline preservation", () => {
  it("shifts auction and turn deadlines by the paused duration (no fresh timer)", () => {
    const state = mk("classic", 2);
    state.turnStartedAtMs = 0;
    state.phase = { kind: "buy_decision", playerId: "p1", position: 39, price: 4000 };
    expectOk(declineProperty(state, "p1", 1000), "decline");
    let phase = phaseOf(state);
    expect(phase.kind).toBe("auction");
    if (phase.kind === "auction") expect(phase.deadlineMs).toBe(21_000);

    expectOk(requestPause(state, "p1", 5000), "request pause");
    expect(state.paused).toBe(false);
    expectOk(votePause(state, "p2", true, 5000), "vote pause");
    expect(state.paused).toBe(true);
    expect(state.pausedAtMs).toBe(5000);
    expect(state.elapsedActiveMs).toBe(5000);
    expectClean(state, "paused");

    expectOk(confirmResume(state, "p1", 63_000), "p1 confirms");
    expect(state.paused).toBe(true); // needs both humans
    expectOk(confirmResume(state, "p2", 63_000), "p2 confirms");
    expect(state.paused).toBe(false);
    expect(state.pausedAtMs).toBeNull();
    // 58 s paused: deadlines shift by exactly 58,000 ms.
    expect(state.turnStartedAtMs).toBe(58_000);
    expect(state.clockStartedAtMs).toBe(63_000);
    expect(state.elapsedActiveMs).toBe(5000);
    phase = phaseOf(state);
    expect(phase.kind).toBe("auction");
    if (phase.kind === "auction") expect(phase.deadlineMs).toBe(79_000);
    expectClean(state, "resumed");

    // 78 s: past the old deadline but before the shifted one -> still live, no strike.
    handleTimeout(state, 78_000, createSeededRng(1));
    expect(phaseOf(state).kind).toBe("auction");
    expect(state.players[0]!.consecutiveTimeouts).toBe(0);
    handleTimeout(state, 79_000, createSeededRng(1)); // shifted auction deadline
    phase = phaseOf(state);
    expect(phase.kind).toBe("post_roll");
    expect(state.players[0]!.consecutiveTimeouts).toBe(0);
    expectClean(state, "shifted auction deadline");
  });

  it("shifts an open debt deadline by the paused duration and pays the creditor at the shifted deadline", () => {
    const state = mk("classic", 2);
    state.turnStartedAtMs = 0;
    state.players[0]!.cash = 15_000;
    state.players[1]!.cash = 15_000;
    state.phase = {
      kind: "debt",
      debtorId: "p1",
      creditorId: "p2",
      amountOwed: 2000,
      reason: "test debt",
      isRent: false,
      deadlineMs: 21_000,
      onResolved: { type: "post_roll" },
    };
    expectOk(requestPause(state, "p1", 5000), "request pause");
    expectOk(votePause(state, "p2", true, 5000), "vote pause");
    expect(state.paused).toBe(true);
    expectOk(confirmResume(state, "p1", 63_000), "p1 confirms");
    expectOk(confirmResume(state, "p2", 63_000), "p2 confirms");
    let phase = phaseOf(state);
    expect(phase.kind).toBe("debt");
    if (phase.kind === "debt") expect(phase.deadlineMs).toBe(79_000);
    expect(state.turnStartedAtMs).toBe(58_000);
    expectClean(state, "resumed debt");

    handleTimeout(state, 78_000, createSeededRng(1)); // before shifted deadline
    phase = phaseOf(state);
    expect(phase.kind).toBe("debt");
    expect(state.players[0]!.cash).toBe(15_000);
    expect(state.players[0]!.bankrupt).toBe(false);
    expect(state.players[0]!.consecutiveTimeouts).toBe(0);

    handleTimeout(state, 79_000, createSeededRng(1)); // shifted deadline -> pay
    phase = phaseOf(state);
    expect(phase.kind).toBe("post_roll");
    expect(state.players[0]!.cash).toBe(13_000);
    expect(state.players[1]!.cash).toBe(17_000);
    expectClean(state, "debt paid at shifted deadline");
  });

  it("clears pause state when a paused game ends", () => {
    const state = mk("classic", 2);
    expectOk(requestPause(state, "p1", 100), "request pause");
    expectOk(votePause(state, "p2", true, 100), "vote pause");
    expect(state.paused).toBe(true);
    expectOk(surrender(state, "p1", 200), "surrender while paused");
    const phase = phaseOf(state);
    expect(phase.kind).toBe("game_over");
    if (phase.kind === "game_over") expect(phase.winnerIds).toEqual(["p2"]);
    expect(state.paused).toBe(false);
    expect(state.pausedAtMs).toBeNull();
    expect(state.pauseVote).toBeNull();
    expect(state.resumeConfirmations).toEqual([]);
    expectClean(state, "paused game over");
  });
});

// ===========================================================================
// F6 — bankrupt current player advances
// ===========================================================================

describe("F6 bankrupt current player", () => {
  it("roll-tax bankruptcy advances the turn, zeroes cash and rejects all further actions", () => {
    const state = mk("classic", 3);
    state.players[0]!.position = 36; // two steps before Luxury Tax (#38)
    state.players[0]!.cash = 100;
    state.phase = { kind: "pre_roll" };
    state.turnStartedAtMs = 0;
    expectOk(rollDice(state, "p1", 1000, rngOf([0])), "roll 1+1"); // 38 -> Luxury Tax $1,000
    expect(state.players[0]!.bankrupt).toBe(true);
    expect(state.players[0]!.cash).toBe(0);
    expect(state.players[0]!.eliminatedOrder).toBe(1);
    expect(state.currentPlayerIndex).toBe(1);
    let phase = phaseOf(state);
    expect(phase.kind).toBe("pre_roll");
    expect(state.players[state.currentPlayerIndex]!.id).toBe("p2");
    expectClean(state, "after roll bankruptcy");

    // An eliminated player must not be able to take any action or gain cash.
    const before = state.players[0]!.cash;
    expect(rollDice(state, "p1", 1100, rngOf([0])).ok).toBe(false);
    expect(buildUpgrade(state, "p1", 1, 1100).ok).toBe(false);
    expect(mortgageProperty(state, "p1", 1, 1100).ok).toBe(false);
    expect(sellBuilding(state, "p1", 1, 1100).ok).toBe(false);
    expect(unmortgageProperty(state, "p1", 1, 1100).ok).toBe(false);
    expect(surrender(state, "p1", 1100).ok).toBe(false);
    expect(proposeTrade(state, "p1", "p2", { cash: 0, properties: [] }, { cash: 0, properties: [] }, 1100).ok).toBe(false);
    expect(state.players[0]!.cash).toBe(before);
    expect(state.currentPlayerIndex).toBe(1);
    expect(phaseOf(state).kind).toBe("pre_roll");
    expectClean(state, "after rejected actions by eliminated player");
  });

  it("own-mortgage auction surrender resolves the auction, advances the turn, and cannot collect GO salary", () => {
    const state = createGame({
      id: "reg-showdown-own-mortgage",
      mode: "showdown",
      players: makePlayers(3),
      nowMs: 0,
      rng: createSeededRng(11),
    });
    state.currentPlayerIndex = 2; // p3's turn
    state.phase = { kind: "pre_roll" };
    state.turnStartedAtMs = 0;
    const owned = Object.values(state.properties).find((p) => p.ownerId === "p3");
    expect(owned, "Showdown deals p3 a property").toBeDefined();
    const pos = owned!.position;

    expectClean(state, "showdown setup");
    expectOk(mortgageProperty(state, "p3", pos, 100), "p3 mortgages own property");
    let phase = phaseOf(state);
    expect(phase.kind).toBe("auction");
    if (phase.kind === "auction") {
      expect(phase.reason).toBe("own_mortgage");
      expect(phase.originPlayerId).toBe("p3");
      expect(phase.eligibleOrder).not.toContain("p3");
    }
    expectClean(state, "own-mortgage auction");

    expectOk(surrender(state, "p3", 200), "p3 surrenders during auction");
    expect(state.players[2]!.bankrupt).toBe(true);
    expect(state.players[2]!.cash).toBe(0);
    expect(["auction", "pre_roll"]).toContain(phaseOf(state).kind);

    let guard = 0;
    while (phaseOf(state).kind === "auction" && guard < 10) {
      const activeAuction = phaseOf(state);
      if (activeAuction.kind !== "auction") break;
      const bidder = activeAuction.eligibleOrder[activeAuction.currentBidderIndex]!;
      expectOk(passAuction(state, bidder, 300 + guard, createSeededRng(1)), `pass ${bidder}`);
      guard++;
    }
    phase = phaseOf(state);
    expect(phase.kind).toBe("pre_roll");
    expect(state.currentPlayerIndex).toBe(0);
    expect(state.players[state.currentPlayerIndex]!.id).toBe("p1");
    expect(state.players[2]!.bankrupt).toBe(true);
    expect(state.players[2]!.cash).toBe(0);
    expect(Object.values(state.properties).some((p) => p.ownerId === "p3")).toBe(false);
    expect(state.pendingM1PlayerId).toBeNull();
    expectClean(state, "after own-mortgage auction");

    // The eliminated player can never roll again (or collect GO salary).
    state.players[2]!.position = 38;
    expect(rollDice(state, "p3", 2000, rngOf([0])).ok).toBe(false);
    expect(state.players[2]!.cash).toBe(0);
    // Play continues with the next active player.
    expectOk(rollDice(state, "p1", 2200, createSeededRng(1)), "p1 rolls");
    expectClean(state, "p1 continues after eliminated current player");
  });
});

// ===========================================================================
// F7 — trade phase gate
// ===========================================================================

describe("F7 trade phase gate", () => {
  it("a pending offer expires when the phase becomes an auction; acceptance is rejected", () => {
    const state = mk("classic", 3);
    state.phase = { kind: "pre_roll" };
    state.players[0]!.cash = 5000;
    state.properties[1]!.ownerId = "p1";
    state.properties[6]!.ownerId = "p2";
    const proposed = proposeTrade(
      state,
      "p1",
      "p2",
      { cash: 0, properties: [1] },
      { cash: 600, properties: [] },
      100,
    );
    expectOk(proposed, "propose in pre_roll");
    expect(state.pendingTrades).toHaveLength(1);
    const tradeId = state.pendingTrades[0]!.id;
    expectClean(state, "trade pending in pre_roll");

    state.phase = { kind: "buy_decision", playerId: "p1", position: 39, price: 4000 };
    expectOk(declineProperty(state, "p1", 110), "decline to auction");
    expect(phaseOf(state).kind).toBe("auction");
    expect(state.pendingTrades, "trade must expire when the auction starts").toHaveLength(0);

    const staleAccept = acceptTrade(state, "p2", tradeId, 120);
    expect(staleAccept.ok).toBe(false);
    expect(state.properties[1]!.ownerId).toBe("p1");
    expect(state.players[0]!.cash).toBe(5000);
    // Proposing during the auction is rejected by the phase gate.
    expect(proposeTrade(state, "p2", "p3", { cash: 0, properties: [6] }, { cash: 500, properties: [] }, 130).ok).toBe(
      false,
    );
    expect(state.pendingTrades).toHaveLength(0);
    expectClean(state, "auction trade gate");
  });

  it("in debt only the debtor may propose/accept, and acceptance stays gated by phase", () => {
    const state = mk("classic", 3);
    state.phase = {
      kind: "debt",
      debtorId: "p2",
      creditorId: "p1",
      amountOwed: 400,
      reason: "Chance: Collect From Each",
      isRent: false,
      deadlineMs: 80_000,
      onResolved: {
        type: "collect_remaining",
        remainingTargets: ["p3"],
        perTargetAmount: 500,
        source: "Chance: Collect From Each",
        collectorId: "p1",
        diceTotal: 2,
      },
    };
    state.properties[1]!.ownerId = "p1";
    state.properties[6]!.ownerId = "p2";
    state.players[1]!.cash = 15_000;
    state.players[2]!.cash = 15_000;
    expectClean(state, "debt trade setup");

    // The current player (p1) is not the debtor -> cannot propose.
    const byCurrent = proposeTrade(
      state,
      "p1",
      "p2",
      { cash: 0, properties: [1] },
      { cash: 0, properties: [] },
      100,
    );
    expect(byCurrent.ok).toBe(false);
    expect(state.pendingTrades).toHaveLength(0);

    // The debtor may propose (and the recipient may accept) a balanced trade.
    const byDebtor = proposeTrade(
      state,
      "p2",
      "p3",
      { cash: 0, properties: [6] },
      { cash: 500, properties: [] },
      110,
    );
    expectOk(byDebtor, "debtor proposes");
    expect(state.pendingTrades).toHaveLength(1);
    expectClean(state, "debtor trade pending");
    const trade = state.pendingTrades[0]!;
    expectOk(acceptTrade(state, "p3", trade.id, 120), "recipient accepts debtor trade");
    expect(state.players[1]!.cash).toBe(15_500);
    expect(state.players[2]!.cash).toBe(14_500);
    expect(state.properties[6]!.ownerId).toBe("p3");
    expect(state.pendingTrades).toHaveLength(0);
    expectClean(state, "debtor trade accepted");
  });

  it("offers proposed in pre_roll expire in post_roll/auction phases", () => {
    const state = mk("classic", 3);
    state.phase = { kind: "pre_roll" };
    state.properties[1]!.ownerId = "p1";
    state.properties[6]!.ownerId = "p2";
    expectOk(
      proposeTrade(state, "p1", "p2", { cash: 0, properties: [1] }, { cash: 600, properties: [] }, 100),
      "propose",
    );
    // Losing the roll into post_roll expires the offer via settle/expire.
    state.players[0]!.position = 36;
    expectOk(rollDice(state, "p1", 200, rngOf([0])), "roll lands on tax"); // 38, post_roll
    expect(phaseOf(state).kind).toBe("post_roll");
    expect(state.pendingTrades).toHaveLength(0);
    expectClean(state, "post_roll expired trade");
  });
});

// ===========================================================================
// F9 — invalid positions fail gracefully (no throw, no mutation)
// ===========================================================================

describe("F9 invalid board positions", () => {
  it("building/mortgage/sell/unmortgage/trade reject non-integer or out-of-range positions without mutating state", () => {
    const state = mk("classic", 3);
    state.phase = { kind: "pre_roll" };
    state.properties[1]!.ownerId = "p1";
    state.properties[3]!.ownerId = "p1";
    state.properties[6]!.ownerId = "p1";
    state.properties[6]!.mortgaged = true;
    state.properties[6]!.mortgageRoundsLeft = state.rules.mortgageDurationRounds;
    expectClean(state, "invalid-input setup");

    const before = JSON.stringify(state);
    const badPositions: number[] = [NaN, Infinity, -Infinity, -1, 40, 1.5, 999, -0.5];
    const calls: Array<[string, () => ActionResult]> = [];
    for (const pos of badPositions) {
      calls.push([`build ${String(pos)}`, () => buildUpgrade(state, "p1", pos, 100)]);
      calls.push([`mortgage ${String(pos)}`, () => mortgageProperty(state, "p1", pos, 100)]);
      calls.push([`sell ${String(pos)}`, () => sellBuilding(state, "p1", pos, 100)]);
      calls.push([`unmortgage ${String(pos)}`, () => unmortgageProperty(state, "p1", pos, 100)]);
      calls.push([
        `trade ${String(pos)}`,
        () => proposeTrade(state, "p1", "p2", { cash: 0, properties: [pos] }, { cash: 0, properties: [] }, 100),
      ]);
    }
    for (const [label, fn] of calls) {
      let result: ActionResult | null = null;
      expect(() => {
        result = fn();
      }, `${label} must not throw`).not.toThrow();
      expect(result!.ok, `${label} must fail`).toBe(false);
    }
    expect(state.pendingTrades).toHaveLength(0);
    expect(JSON.stringify(state), "invalid positions must not mutate state").toBe(before);
    expectClean(state, "after invalid inputs");

    // Non-vacuous: a valid position still succeeds on this fixture.
    expectOk(buildUpgrade(state, "p1", 1, 100), "valid build still works");
    expectClean(state, "after valid build");
  });
});
