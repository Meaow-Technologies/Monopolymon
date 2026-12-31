import { describe, expect, it } from "vitest";
import {
  acceptTrade,
  buildUpgrade,
  buyProperty,
  cancelTrade,
  chooseSpeedBusMove,
  chooseSpeedTripleTarget,
  createGame,
  createSeededRng,
  declineTrade,
  declineProperty,
  endTurn,
  getCurrentPlayer,
  getCompany,
  getMortgageableProperties,
  getUnmortgageableProperties,
  getUpgradableProperties,
  handleTimeout,
  mortgageProperty,
  passAuction,
  payDebt,
  payJailFine,
  playCasino,
  placeAuctionBid,
  confirmResume,
  proposeTrade,
  requestPause,
  rollDice,
  runBotStep,
  sellBuilding,
  skipCasino,
  surrender,
  unmortgageProperty,
  useJailFreeCard,
  validateTrade,
  votePause,
  type ActionResult,
  type AuctionState,
  type GameMode,
  type GameState,
  type PlayerCreateInput,
  type Rng,
} from "../src/engine/index.js";

function seqRng(values: number[]): Rng {
  let i = 0;
  return {
    next() {
      const v = values[Math.min(i, values.length - 1)] ?? 0;
      i += 1;
      return v;
    },
  };
}

function mk(
  mode: GameMode,
  ids: string[],
  options: { nowMs?: number; seed?: number; bots?: boolean; cash?: number } = {},
): GameState {
  const players: PlayerCreateInput[] = ids.map((id, index) => ({
    id,
    name: id.toUpperCase(),
    isBot: options.bots ?? false,
    ...(mode === "team2v2" ? { team: (index % 2) as 0 | 1 } : {}),
  }));
  const state = createGame({
    id: `test-${mode}-${ids.join("-")}`,
    mode,
    players,
    nowMs: options.nowMs ?? 0,
    rng: createSeededRng(options.seed ?? 1),
  });
  if (options.cash !== undefined) {
    for (const p of state.players) p.cash = options.cash;
  }
  return state;
}

function messages(res: ActionResult): string {
  return res.events.map((e) => `${e.type}:${e.message}`).join(" | ");
}

/** Accessor that defeats TypeScript's narrowing across state-mutating engine calls. */
function phaseOf(state: GameState): GameState["phase"] {
  return state.phase;
}

function makeQueueEntry(
  state: GameState,
  position: number,
  reason: AuctionState["reason"],
  originPlayerId: string | null,
  eligibleOrder: string[],
  resumePhase: AuctionState["resumePhase"],
): AuctionState {
  const company = getCompany(position);
  const openingBid = Math.max(1, Math.round(company.price * state.rules.auctionOpeningPriceRatio));
  return {
    kind: "auction",
    position,
    reason,
    originPlayerId,
    openingBid,
    currentBid: openingBid,
    highestBidderId: null,
    eligibleOrder,
    currentBidderIndex: 0,
    passedPlayerIds: [],
    increments: state.rules.auctionIncrements,
    hasBid: false,
    deadlineMs: 20_000,
    resumePhase,
  };
}

function debtPhase(
  state: GameState,
  debtorId: string,
  creditorId: string | null,
  amountOwed: number,
  deadlineMs: number,
  isRent = false,
): void {
  state.phase = {
    kind: "debt",
    debtorId,
    creditorId,
    amountOwed,
    reason: "Test debt",
    isRent,
    deadlineMs,
    onResolved: { type: "post_roll" },
  };
}

// ---------------------------------------------------------------------------
// F1: timeout strike scoping
// ---------------------------------------------------------------------------
describe("timeout semantics (F1)", () => {
  it("does not charge the turn timer while waiting on an auction or debt deadline", () => {
    const auctionState = mk("classic", ["p1", "p2", "p3"]);
    auctionState.turnStartedAtMs = 0;
    auctionState.phase = { kind: "buy_decision", playerId: "p1", position: 39, price: 4000 };
    declineProperty(auctionState, "p1", 70_000);
    expect(auctionState.phase.kind).toBe("auction");
    for (const t of [76_000, 77_000, 78_000]) handleTimeout(auctionState, t);
    expect(auctionState.players[0]!.consecutiveTimeouts).toBe(0);
    expect(auctionState.players[0]!.bankrupt).toBe(false);
    expect(auctionState.phase.kind).toBe("auction");

    const debtState = mk("classic", ["p1", "p2"]);
    debtState.turnStartedAtMs = 0;
    debtPhase(debtState, "p1", "p2", 2000, 80_000, true);
    for (const t of [76_000, 77_000, 78_000]) handleTimeout(debtState, t);
    expect(debtState.players[0]!.consecutiveTimeouts).toBe(0);
    expect(debtState.players[0]!.bankrupt).toBe(false);
    expect(debtState.players[0]!.cash).toBe(15_000);
    expect(debtState.phase.kind).toBe("debt");

    // The debt's own deadline resolves it normally, paying the creditor.
    handleTimeout(debtState, 80_000);
    expect(debtState.players[0]!.bankrupt).toBe(false);
    expect(debtState.players[0]!.cash).toBe(13_000);
    expect(debtState.players[1]!.cash).toBe(17_000);
    expect(debtState.phase.kind).toBe("post_roll");
  });

  it("charges at most one strike per turn and keeps auto-playing sub-phases", () => {
    const state = mk("classic", ["p1", "p2"]);
    const rng = seqRng([0, 0.2]); // 1 + 2 = 3 -> Walmart (#3, unowned)
    handleTimeout(state, 76_000, rng);
    expect(state.phase.kind).toBe("buy_decision");
    expect(state.players[0]!.consecutiveTimeouts).toBe(1);
    expect(state.turnTimeoutCharged).toBe(true);

    handleTimeout(state, 77_000, rng);
    expect(state.phase.kind).toBe("auction");
    expect(state.players[0]!.consecutiveTimeouts).toBe(1);
    expect(state.players[0]!.bankrupt).toBe(false);

    handleTimeout(state, 97_000, rng); // auction deadline (20s after auto-decline)
    expect(state.phase.kind).toBe("post_roll");
    expect(state.players[0]!.consecutiveTimeouts).toBe(1);

    handleTimeout(state, 98_000, rng);
    expect(state.phase.kind).toBe("pre_roll");
    expect(getCurrentPlayer(state).id).toBe("p2");
    expect(state.players[0]!.consecutiveTimeouts).toBe(1);
    expect(state.turnTimeoutCharged).toBe(false);
  });

  it("counts one missed turn as a single strike even when auto-roll lands on an own property", () => {
    const state = mk("classic", ["p1", "p2"]);
    state.properties[3]!.ownerId = "p1";
    const rng = seqRng([0, 0.2]);
    handleTimeout(state, 76_000, rng);
    expect(state.phase.kind).toBe("post_roll");
    expect(state.players[0]!.consecutiveTimeouts).toBe(1);
    handleTimeout(state, 77_000, rng);
    expect(state.players[0]!.consecutiveTimeouts).toBe(1);
    expect(getCurrentPlayer(state).id).toBe("p2");
  });

  it("suspends the turn timer while waiting on a debt that auto-pays at its deadline", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.players[0]!.position = 0;
    state.players[0]!.cash = 10;
    state.properties[39]!.ownerId = "p1"; // Microsoft, mortgage value $2,000
    state.properties[3]!.ownerId = "p2"; // Walmart base rent $40
    state.turnStartedAtMs = 0;

    rollDice(state, "p1", 70_000, seqRng([0, 0.2])); // 1 + 2 = 3 -> Walmart rent $40 opens debt
    const debt = phaseOf(state);
    expect(debt.kind).toBe("debt");
    if (debt.kind === "debt") {
      expect(debt.debtorId).toBe("p1");
      expect(debt.creditorId).toBe("p2");
      expect(debt.deadlineMs).toBe(130_000);
    }
    expect(state.turnTimerSuspendedAtMs).toBe(70_000);

    expect(mortgageProperty(state, "p1", 39, 80_000).ok).toBe(true);
    handleTimeout(state, 130_000); // debt deadline: auto-pays
    expect(state.players[0]!.bankrupt).toBe(false);
    expect(state.players[0]!.cash).toBe(10 + 2000 - 40);
    expect(state.players[1]!.cash).toBe(15_000 + 40);
    expect(phaseOf(state).kind).toBe("post_roll");
    expect(state.turnTimerSuspendedAtMs).toBeNull();
    expect(state.turnStartedAtMs).toBe(60_000); // 70s used before the debt; 60s debt wait refunded

    // Returning to post_roll must not immediately strike or auto-end the turn.
    handleTimeout(state, 131_000);
    expect(state.players[0]!.consecutiveTimeouts).toBe(0);
    expect(getCurrentPlayer(state).id).toBe("p1");
    expect(phaseOf(state).kind).toBe("post_roll");

    // The original turn budget (75s) expires at 60s + 75s = 135s.
    handleTimeout(state, 135_000);
    expect(state.players[0]!.consecutiveTimeouts).toBe(1);
    expect(getCurrentPlayer(state).id).toBe("p2");
  });

  it("suspends the turn timer across an auction resolved by timeout deadlines", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.players[0]!.position = 0;
    state.turnStartedAtMs = 0;
    rollDice(state, "p1", 70_000, seqRng([0, 0.2])); // 1 + 2 = 3 -> unowned Walmart
    expect(phaseOf(state).kind).toBe("buy_decision");
    expect(declineProperty(state, "p1", 71_000).ok).toBe(true);
    const auction = phaseOf(state);
    expect(auction.kind).toBe("auction");
    if (auction.kind === "auction") expect(auction.deadlineMs).toBe(91_000);
    expect(state.turnTimerSuspendedAtMs).toBe(71_000);

    handleTimeout(state, 91_000); // p2 auto-passes; p3's 20s window opens
    const secondWindow = phaseOf(state);
    expect(secondWindow.kind).toBe("auction");
    if (secondWindow.kind === "auction") expect(secondWindow.deadlineMs).toBe(111_000);
    handleTimeout(state, 111_000); // p3 auto-passes -> unsold -> post_roll

    expect(phaseOf(state).kind).toBe("post_roll");
    expect(state.turnTimerSuspendedAtMs).toBeNull();
    expect(state.turnStartedAtMs).toBe(40_000); // 71s used; 40s auction refunded

    handleTimeout(state, 112_000); // 72s elapsed active time -> no strike
    expect(state.players[0]!.consecutiveTimeouts).toBe(0);
    expect(getCurrentPlayer(state).id).toBe("p1");
    expect(phaseOf(state).kind).toBe("post_roll");

    handleTimeout(state, 115_000); // 75s elapsed active time -> strike + auto end turn
    expect(state.players[0]!.consecutiveTimeouts).toBe(1);
    expect(getCurrentPlayer(state).id).toBe("p2");
  });

  it("suspends the turn timer across an auction resolved by player passes", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.players[0]!.position = 0;
    state.turnStartedAtMs = 0;
    rollDice(state, "p1", 70_000, seqRng([0, 0.2]));
    declineProperty(state, "p1", 71_000);
    expect(passAuction(state, "p2", 90_000).ok).toBe(true);
    expect(passAuction(state, "p3", 111_000).ok).toBe(true); // human passes resolve the auction
    expect(phaseOf(state).kind).toBe("post_roll");
    expect(state.turnStartedAtMs).toBe(40_000);

    handleTimeout(state, 112_000);
    expect(state.players[0]!.consecutiveTimeouts).toBe(0);
    expect(getCurrentPlayer(state).id).toBe("p1");
    handleTimeout(state, 115_000);
    expect(state.players[0]!.consecutiveTimeouts).toBe(1);
    expect(getCurrentPlayer(state).id).toBe("p2");
  });

  it("suspends the turn timer across a debt paid by bot actions", () => {
    const state = mk("classic", ["p1", "p2", "p3"], { bots: true });
    state.players[0]!.position = 0;
    state.players[0]!.cash = 10;
    state.properties[39]!.ownerId = "p1";
    state.properties[3]!.ownerId = "p2";
    state.turnStartedAtMs = 0;
    rollDice(state, "p1", 70_000, seqRng([0, 0.2]));
    expect(phaseOf(state).kind).toBe("debt");
    expect(state.turnTimerSuspendedAtMs).toBe(70_000);

    // Bot debt handling: mortgage Microsoft at 80s, then pay the debt at 130s.
    expect(runBotStep(state, 80_000, seqRng([0.5]))?.ok).toBe(true);
    expect(runBotStep(state, 130_000, seqRng([0.5]))?.ok).toBe(true);
    expect(phaseOf(state).kind).toBe("post_roll");
    expect(state.turnStartedAtMs).toBe(60_000);
    handleTimeout(state, 131_000);
    expect(state.players[0]!.consecutiveTimeouts).toBe(0);
    expect(getCurrentPlayer(state).id).toBe("p1");
    handleTimeout(state, 135_000);
    expect(state.players[0]!.consecutiveTimeouts).toBe(1);
    expect(getCurrentPlayer(state).id).toBe("p2");
  });

  it("suspends the turn timer when a debt is resolved directly by payDebt", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.players[0]!.position = 0;
    state.players[0]!.cash = 10;
    state.properties[39]!.ownerId = "p1";
    state.properties[3]!.ownerId = "p2";
    state.turnStartedAtMs = 0;
    rollDice(state, "p1", 70_000, seqRng([0, 0.2]));
    expect(phaseOf(state).kind).toBe("debt");

    expect(mortgageProperty(state, "p1", 39, 80_000).ok).toBe(true);
    expect(payDebt(state, "p1", 130_000).ok).toBe(true);
    expect(phaseOf(state).kind).toBe("post_roll");
    expect(state.turnStartedAtMs).toBe(60_000);
    handleTimeout(state, 131_000);
    expect(state.players[0]!.consecutiveTimeouts).toBe(0);
    expect(getCurrentPlayer(state).id).toBe("p1");
    handleTimeout(state, 135_000);
    expect(state.players[0]!.consecutiveTimeouts).toBe(1);
    expect(getCurrentPlayer(state).id).toBe("p2");
  });
});

// ---------------------------------------------------------------------------
// F2: stale auction queue / auction hardening
// ---------------------------------------------------------------------------
describe("auction queue and eligibility hardening (F2)", () => {
  it("drops a stale queued mortgage auction whose property changed owner", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.properties[3]!.ownerId = "p2"; // stale origin p1 no longer owns it
    state.phase = { kind: "buy_decision", playerId: "p1", position: 1, price: 600 };
    declineProperty(state, "p1", 1000);
    expect(state.phase.kind).toBe("auction");
    const stale = makeQueueEntry(state, 3, "mortgage_expired", "p1", ["p2", "p3", "p1"], "after_mortgage_tick");
    state.auctionQueue.push(stale);

    passAuction(state, "p2", 2000);
    passAuction(state, "p3", 3000);
    expect(state.phase.kind).toBe("post_roll");
    expect(state.auctionQueue).toHaveLength(0);
    expect(state.properties[3]!.ownerId).toBe("p2");
    expect(state.properties[1]!.ownerId).toBeNull();
  });

  it("filters bankrupt players out of queued auctions and activates the valid ones", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.properties[3]!.ownerId = "p1";
    state.properties[3]!.mortgaged = true;
    state.properties[3]!.mortgageRoundsLeft = state.rules.mortgageDurationRounds;
    state.players[1]!.bankrupt = true;
    state.players[1]!.eliminatedOrder = 1;
    state.players[1]!.cash = 0;

    state.phase = { kind: "buy_decision", playerId: "p1", position: 1, price: 600 };
    declineProperty(state, "p1", 1000);
    expect(state.phase.kind).toBe("auction");
    const stale = makeQueueEntry(state, 3, "mortgage_expired", "p1", ["p2", "p3", "p1"], "after_mortgage_tick");
    state.auctionQueue.push(stale);

    passAuction(state, "p3", 2000); // sole eligible bidder in the declined auction
    const active = phaseOf(state);
    expect(active.kind).toBe("auction");
    if (active.kind !== "auction") return;
    expect(active.position).toBe(3);
    expect(active.eligibleOrder).toEqual(["p3", "p1"]);
    expect(active.eligibleOrder).not.toContain("p2");
    expect(active.currentBidderIndex).toBe(0);
    expect(active.hasBid).toBe(false);

    expect(placeAuctionBid(state, "p3", { amount: 60 }, 2100).ok).toBe(true);
    expect(passAuction(state, "p1", 2200).ok).toBe(true);
    expect(state.properties[3]!.ownerId).toBe("p3");
    expect(state.properties[3]!.mortgaged).toBe(false);
    expect(state.players[2]!.cash).toBe(15_000 - 60);
  });

  it("clears the auction queue when the turn advances", () => {
    const state = mk("classic", ["p1", "p2"]);
    const queued = makeQueueEntry(state, 3, "mortgage_expired", "p1", ["p1", "p2"], "after_mortgage_tick");
    state.auctionQueue.push(queued);
    state.phase = { kind: "post_roll" };
    expect(endTurn(state, "p1", 1000).ok).toBe(true);
    expect(state.auctionQueue).toHaveLength(0);
    expect(getCurrentPlayer(state).id).toBe("p2");
  });

  it("clears highestBidderId when the highest bidder surrenders mid-auction", () => {
    const state = mk("classic", ["p1", "p2", "p3", "p4"]);
    state.phase = { kind: "buy_decision", playerId: "p1", position: 39, price: 4000 };
    declineProperty(state, "p1", 1000); // eligible [p2, p3, p4]
    placeAuctionBid(state, "p2", { amount: 400 }, 1100);
    expect(surrender(state, "p2", 1200).ok).toBe(true);
    expect(state.players[1]!.bankrupt).toBe(true);
    const auction = phaseOf(state);
    expect(auction.kind).toBe("auction");
    if (auction.kind !== "auction") return;
    expect(auction.highestBidderId).not.toBe("p2");
    expect(auction.hasBid).toBe(false);
    expect(auction.eligibleOrder).not.toContain("p2");
    expect(auction.currentBid).toBe(auction.openingBid);

    // Auction continues: p3 bids opening, p4 passes, p3 wins for $400.
    expect(placeAuctionBid(state, "p3", { amount: 400 }, 1300).ok).toBe(true);
    expect(passAuction(state, "p4", 1400).ok).toBe(true);
    expect(state.properties[39]!.ownerId).toBe("p3");
    expect(state.players[2]!.cash).toBe(15_000 - 400);
  });

  it("rejects non-active/non-eligible passers and prunes a corrupt bankrupt bidder", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.phase = { kind: "buy_decision", playerId: "p1", position: 3, price: 600 };
    declineProperty(state, "p1", 1000); // eligible [p2, p3]
    expect(passAuction(state, "p1", 1100).ok).toBe(false); // decliner excluded
    expect(passAuction(state, "p9", 1100).ok).toBe(false);

    state.players[1]!.bankrupt = true;
    state.players[1]!.eliminatedOrder = 1;
    state.players[1]!.cash = 0;
    const res = passAuction(state, "p2", 1200);
    expect(res.ok).toBe(true);
    const active = phaseOf(state);
    expect(active.kind).toBe("auction");
    if (active.kind !== "auction") return;
    expect(active.eligibleOrder).toEqual(["p3"]);
    expect(active.passedPlayerIds).not.toContain("p2");
    expect(passAuction(state, "p3", 1300).ok).toBe(true);
    expect(state.phase.kind).toBe("post_roll");
    expect(state.properties[3]!.ownerId).toBeNull();
  });

  it("does not refresh the auction deadline when the excluded decliner surrenders", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.phase = { kind: "buy_decision", playerId: "p1", position: 3, price: 600 };
    declineProperty(state, "p1", 1000); // eligible [p2, p3], deadline 21,000
    placeAuctionBid(state, "p2", { amount: 60 }, 2000); // p3's turn, deadline 22,000
    const before = phaseOf(state);
    expect(before.kind).toBe("auction");
    if (before.kind === "auction") expect(before.deadlineMs).toBe(22_000);

    expect(surrender(state, "p1", 3000).ok).toBe(true);
    expect(state.players[0]!.bankrupt).toBe(true);
    const after = phaseOf(state);
    expect(after.kind).toBe("auction");
    if (after.kind === "auction") {
      expect(after.deadlineMs).toBe(22_000); // unchanged by the non-participant surrender
      expect(after.highestBidderId).toBe("p2");
      expect(after.eligibleOrder).toEqual(["p2", "p3"]);
    }
  });

  it("does not refresh the auction deadline when an already-passed player surrenders", () => {
    const state = mk("classic", ["p1", "p2", "p3", "p4"]);
    state.phase = { kind: "buy_decision", playerId: "p1", position: 39, price: 4000 };
    declineProperty(state, "p1", 1000); // eligible [p2, p3, p4]
    expect(passAuction(state, "p2", 2000).ok).toBe(true); // p2 passed; deadline 22,000
    expect(placeAuctionBid(state, "p3", { amount: 400 }, 3000).ok).toBe(true); // p4's turn, 23,000
    const before = phaseOf(state);
    expect(before.kind).toBe("auction");
    if (before.kind === "auction") expect(before.deadlineMs).toBe(23_000);

    expect(surrender(state, "p2", 4000).ok).toBe(true);
    expect(state.players[1]!.bankrupt).toBe(true);
    const after = phaseOf(state);
    expect(after.kind).toBe("auction");
    if (after.kind === "auction") {
      expect(after.deadlineMs).toBe(23_000);
      expect(after.highestBidderId).toBe("p3");
      expect(after.eligibleOrder).toEqual(["p3", "p4"]);
    }
  });

  it("parks queued auctions while an auction-win debt resolves, then drains them", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    for (const pos of [1, 3]) {
      state.properties[pos]!.ownerId = "p1";
      state.properties[pos]!.mortgaged = true;
      state.properties[pos]!.mortgageRoundsLeft = 1;
    }
    state.properties[39]!.ownerId = "p2"; // Microsoft, mortgage value $2,000
    state.players[1]!.cash = 100;
    state.currentPlayerIndex = 2; // p3's turn ends -> p1's turn starts and expires both mortgages
    state.phase = { kind: "post_roll" };
    expect(endTurn(state, "p3", 1000).ok).toBe(true);
    const first = phaseOf(state);
    expect(first.kind).toBe("auction");
    if (first.kind !== "auction") return;
    expect(first.position).toBe(1);
    expect(state.auctionQueue.map((a) => a.position)).toEqual([3]);

    // p2 wins #1 for $60 but cannot pay cash -> auction-win debt; the queue is parked with the debt.
    expect(placeAuctionBid(state, "p2", { amount: 60 }, 1100).ok).toBe(true);
    state.players[1]!.cash = 0; // simulate cash drained after the bid (e.g. mid-auction trade in old bug)
    expect(passAuction(state, "p3", 1200).ok).toBe(true);
    expect(passAuction(state, "p1", 1300).ok).toBe(true);
    const debt = phaseOf(state);
    expect(debt.kind).toBe("debt");
    expect(state.auctionQueue).toHaveLength(0);
    if (debt.kind === "debt") {
      expect(debt.debtorId).toBe("p2");
      expect(debt.onResolved.type).toBe("auction_win");
      if (debt.onResolved.type === "auction_win") {
        expect(debt.onResolved.queuedAuctions?.map((a: AuctionState) => a.position)).toEqual([3]);
      }
    }
    expect(mortgageProperty(state, "p2", 39, 1400).ok).toBe(true);
    expect(payDebt(state, "p2", 1500).ok).toBe(true);
    expect(state.properties[1]!.ownerId).toBe("p2");
    expect(state.players[1]!.cash).toBe(2000 - 60);
    const nextAuction = phaseOf(state);
    expect(nextAuction.kind).toBe("auction");
    if (nextAuction.kind === "auction") expect(nextAuction.position).toBe(3);
    expect(state.auctionQueue).toHaveLength(0);
  });

  it("resumes a jailed current player to jail_turn after an auction resolves", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.players[0]!.inJail = true;
    state.players[0]!.position = 10;
    state.properties[3]!.ownerId = "p1";
    state.properties[3]!.mortgaged = true;
    state.properties[3]!.mortgageRoundsLeft = 1;
    state.currentPlayerIndex = 2; // p3's turn ends -> p1's turn starts in jail; mortgage expires
    state.phase = { kind: "post_roll" };
    expect(endTurn(state, "p3", 1000).ok).toBe(true);
    const expiring = phaseOf(state);
    expect(expiring.kind).toBe("auction");
    if (expiring.kind !== "auction") return;
    expect(expiring.eligibleOrder).toEqual(["p2", "p3", "p1"]);
    expect(passAuction(state, "p2", 1100).ok).toBe(true);
    expect(passAuction(state, "p3", 1150).ok).toBe(true);
    expect(placeAuctionBid(state, "p1", { amount: 60 }, 1200).ok).toBe(true);
    expect(state.properties[3]!.ownerId).toBe("p1");
    expect(phaseOf(state).kind).toBe("jail_turn");
    expect(getCurrentPlayer(state).id).toBe("p1");
  });
});

// ---------------------------------------------------------------------------
// F3: M1 pending move is scoped to the roller and resumed after decisions
// ---------------------------------------------------------------------------
describe("Speed Die M1 scoping and resumption (F3)", () => {
  function speedState(): GameState {
    const state = mk("speed", ["p1", "p2", "p3"]);
    state.round = 8;
    return state;
  }

  it("resumes M1 for the same player after buying, and never leaks to the next player", () => {
    const state = speedState();
    const m1Rng = seqRng([0, 0.2, 0.9]); // 1 + 2 + M1 = 3 -> Walmart (#3)
    rollDice(state, "p1", 1000, m1Rng);
    expect(state.phase.kind).toBe("buy_decision");
    expect(state.pendingM1PlayerId).toBe("p1");

    expect(buyProperty(state, "p1", 1100).ok).toBe(true);
    // M1 advances p1 from #3 to the nearest unowned company: Visa (#5).
    expect(state.pendingM1PlayerId).toBeNull();
    expect(state.players[0]!.position).toBe(5);
    expect(state.phase.kind).toBe("buy_decision");
    if (state.phase.kind === "buy_decision") {
      expect(state.phase.playerId).toBe("p1");
      expect(state.phase.position).toBe(5);
    }
    expect(state.players[0]!.cash).toBe(state.rules.startingCash - 600);

    expect(declineProperty(state, "p1", 1200).ok).toBe(true);
    expect(state.phase.kind).toBe("auction");
    expect(passAuction(state, "p2", 1300).ok).toBe(true);
    expect(passAuction(state, "p3", 1400).ok).toBe(true);
    expect(state.phase.kind).toBe("post_roll");
    expect(state.pendingM1PlayerId).toBeNull();

    expect(endTurn(state, "p1", 1500).ok).toBe(true);
    expect(getCurrentPlayer(state).id).toBe("p2");
    expect(state.pendingM1PlayerId).toBeNull();

    // p2 rolls 1 + 2 + numeric Speed Die 1 = 4 -> Income Tax (#4); no M1 bonus must fire for p2.
    const p2Res = rollDice(state, "p2", 2000, seqRng([0, 0.2, 0]));
    expect(p2Res.ok).toBe(true);
    expect(state.players[1]!.position).toBe(4);
    expect(state.players[1]!.cash).toBe(state.rules.startingCash - 2000);
    expect(state.phase.kind).toBe("post_roll");
    expect(state.pendingM1PlayerId).toBeNull();
    expect(messages(p2Res)).not.toContain("Speed Die (M1): P2");
  });

  it("resumes M1 after declining and the resulting auction concludes", () => {
    const state = speedState();
    rollDice(state, "p1", 1000, seqRng([0, 0.2, 0.9]));
    expect(state.phase.kind).toBe("buy_decision");
    expect(state.pendingM1PlayerId).toBe("p1");

    expect(declineProperty(state, "p1", 1100).ok).toBe(true);
    expect(state.phase.kind).toBe("auction");
    expect(state.pendingM1PlayerId).toBe("p1");
    expect(passAuction(state, "p2", 1200).ok).toBe(true);
    expect(passAuction(state, "p3", 1300).ok).toBe(true);

    // Unsold auction -> M1 resumes for p1 -> nearest unowned company #5 (Visa).
    expect(state.pendingM1PlayerId).toBeNull();
    expect(state.players[0]!.position).toBe(5);
    expect(state.phase.kind).toBe("buy_decision");
    if (state.phase.kind === "buy_decision") expect(state.phase.position).toBe(5);
  });

  it("resumes M1 after debt resolution on the same landing", () => {
    const state = speedState();
    state.properties[1]!.ownerId = "p2";
    state.properties[3]!.ownerId = "p2";
    state.properties[39]!.ownerId = "p1";
    state.players[0]!.cash = 10; // cannot pay the $80 rent on Walmart

    rollDice(state, "p1", 1000, seqRng([0, 0.2, 0.9]));
    expect(state.phase.kind).toBe("debt");
    expect(state.pendingM1PlayerId).toBe("p1");
    if (state.phase.kind === "debt") {
      expect(state.phase.debtorId).toBe("p1");
      expect(state.phase.creditorId).toBe("p2");
      expect(state.phase.amountOwed).toBe(80);
    }
    expect(mortgageProperty(state, "p1", 39, 1500).ok).toBe(true);
    expect(payDebt(state, "p1", 1600).ok).toBe(true);
    expect(state.players[1]!.cash).toBe(state.rules.startingCash + 80);
    expect(state.pendingM1PlayerId).toBeNull();
    expect(state.players[0]!.position).toBe(5);
    expect(state.phase.kind).toBe("buy_decision");
  });

  it("forfeits M1 at Casino and Go To Jail without leaking", () => {
    const casinoState = speedState();
    casinoState.players[0]!.position = 15;
    rollDice(casinoState, "p1", 1000, seqRng([0, 0.5, 0.9])); // 1 + 4 + M1 = 5 -> Casino #20
    expect(casinoState.phase.kind).toBe("casino");
    expect(casinoState.pendingM1PlayerId).toBeNull();
    expect(skipCasino(casinoState, "p1", 1100).ok).toBe(true);
    expect(casinoState.phase.kind).toBe("post_roll");
    expect(casinoState.players[0]!.position).toBe(20);

    const jailState = speedState();
    jailState.players[0]!.position = 27;
    rollDice(jailState, "p1", 1000, seqRng([0, 0.2, 0.9])); // 1 + 2 + M1 = 3 -> Go To Jail #30
    expect(jailState.phase.kind).toBe("post_roll");
    expect(jailState.players[0]!.position).toBe(10);
    expect(jailState.players[0]!.inJail).toBe(true);
    expect(jailState.pendingM1PlayerId).toBeNull();
  });

  it("advances the turn if the resumed M1 move bankrupts the roller", () => {
    const state = speedState();
    for (const prop of Object.values(state.properties)) {
      if (prop.position !== 3) prop.ownerId = "p2"; // #3 is the only unowned company
    }
    state.players[0]!.cash = 10;
    rollDice(state, "p1", 1000, seqRng([0, 0.2, 0.9])); // 1 + 2 + M1 = 3 -> unowned Walmart
    expect(state.phase.kind).toBe("buy_decision");
    expect(declineProperty(state, "p1", 1100).ok).toBe(true);
    expect(state.phase.kind).toBe("auction");
    expect(placeAuctionBid(state, "p2", { amount: 60 }, 1200).ok).toBe(true); // p2 now owns every company
    expect(passAuction(state, "p3", 1300).ok).toBe(true); // finalize -> M1 moves p1 to Visa (#5)

    expect(state.players[0]!.bankrupt).toBe(true);
    expect(state.players[0]!.cash).toBe(0);
    expect(state.properties[3]!.ownerId).toBe("p2");
    // p2 paid $60 for Walmart and inherited p1's remaining $10 as the rent creditor.
    expect(state.players[1]!.cash).toBe(state.rules.startingCash - 60 + 10);
    expect(phaseOf(state).kind).toBe("pre_roll");
    expect(getCurrentPlayer(state).id).toBe("p2");
    expect(state.pendingM1PlayerId).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// F4: collect_from_each / birthday process every opponent
// ---------------------------------------------------------------------------
describe("collect_from_each / birthday (F4)", () => {
  it("charges two short opponents sequentially (bankruptcy then debt)", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.players[1]!.cash = 0;
    state.players[1]!.position = 1;
    state.properties[1]!.ownerId = "p2"; // Lidl, mortgage value $300
    state.players[2]!.cash = 0;
    state.players[2]!.position = 39;
    state.properties[39]!.ownerId = "p3"; // Microsoft, mortgage value $2,000
    state.chanceDeck = ["collect_from_each"];

    const res = rollDice(state, "p1", 1000, seqRng([0, 0.84])); // 1 + 6 = 7 -> Chance
    expect(res.ok).toBe(true);
    expect(state.players[1]!.bankrupt).toBe(true); // liquidatable $300 < $500
    expect(state.properties[1]!.ownerId).toBe("p1");
    expect(state.phase.kind).toBe("debt");
    if (state.phase.kind !== "debt") return;
    expect(state.phase.debtorId).toBe("p3");
    expect(state.phase.creditorId).toBe("p1");
    expect(state.phase.amountOwed).toBe(500);
    expect(state.phase.onResolved).toMatchObject({
      type: "collect_remaining",
      collectorId: "p1",
      perTargetAmount: 500,
      diceTotal: 7,
      remainingTargets: [],
    });

    expect(mortgageProperty(state, "p3", 39, 2000).ok).toBe(true);
    expect(payDebt(state, "p3", 3000).ok).toBe(true);
    expect(state.players[0]!.cash).toBe(15_000 + 500);
    expect(state.properties[39]!.ownerId).toBe("p3");
    expect(state.players[2]!.cash).toBe(2000 - 500);
    expect(state.players[2]!.bankrupt).toBe(false);
    expect(state.phase.kind).toBe("post_roll");
  });

  it("continues collecting from remaining opponents after the first short opponent pays", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.players[1]!.cash = 0;
    state.players[1]!.position = 39;
    state.properties[39]!.ownerId = "p2"; // Microsoft, liquidatable $2,000
    state.players[2]!.cash = 0; // no assets: should be bankrupted, not skipped
    state.chanceDeck = ["collect_from_each"];

    rollDice(state, "p1", 1000, seqRng([0, 0.84]));
    expect(state.phase.kind).toBe("debt");
    if (state.phase.kind !== "debt") return;
    expect(state.phase.debtorId).toBe("p2");
    expect(state.phase.creditorId).toBe("p1");
    expect(state.phase.amountOwed).toBe(500);
    if (state.phase.onResolved.type === "collect_remaining") {
      expect(state.phase.onResolved.remainingTargets).toEqual(["p3"]);
    }

    expect(mortgageProperty(state, "p2", 39, 2000).ok).toBe(true);
    expect(payDebt(state, "p2", 3000).ok).toBe(true);
    expect(state.players[0]!.cash).toBe(15_000 + 500);
    expect(state.players[2]!.bankrupt).toBe(true); // p3 was processed after p2's debt cleared
    expect(state.phase.kind).toBe("post_roll");
    expect(state.pendingM1PlayerId).toBeNull();
  });

  it("drives a chain of three short opponents through sequential debts", () => {
    const state = mk("classic", ["p1", "p2", "p3", "p4"]);
    const owned: Record<string, number> = { p2: 39, p3: 37, p4: 31 };
    for (const [id, pos] of Object.entries(owned)) {
      const p = state.players.find((x) => x.id === id)!;
      p.cash = 100;
      state.properties[pos]!.ownerId = id;
    }
    state.chanceDeck = ["collect_from_each"];
    rollDice(state, "p1", 1000, seqRng([0, 0])); // 1 + 1 = 2 -> Chance #2
    // Only the first opponent's partial payment is collected before their debt opens.
    expect(state.players[0]!.cash).toBe(15_000 + 100);

    let guard = 0;
    while (state.phase.kind === "debt" && guard < 10) {
      const debt = state.phase;
      const pos = owned[debt.debtorId]!;
      expect(mortgageProperty(state, debt.debtorId, pos, 2000 + guard).ok).toBe(true);
      expect(payDebt(state, debt.debtorId, 3000 + guard).ok).toBe(true);
      guard += 1;
    }
    expect(guard).toBe(3);
    expect(state.phase.kind).toBe("post_roll");
    expect(state.players[0]!.cash).toBe(15_000 + 1500);
    expect(state.players.slice(1).every((p) => !p.bankrupt)).toBe(true);
    expect(state.players[1]!.cash).toBe(1600);
    expect(state.players[2]!.cash).toBe(1350);
    expect(state.players[3]!.cash).toBe(1100);
  });

  it("continues collecting from remaining opponents when a non-current debtor's timer expires", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.players[1]!.cash = 0;
    state.properties[39]!.ownerId = "p2"; // Microsoft, liquidatable $2,000
    state.players[2]!.cash = 0;
    state.properties[37]!.ownerId = "p3"; // Apple, liquidatable $1,750
    state.chanceDeck = ["collect_from_each"];
    rollDice(state, "p1", 1000, seqRng([0, 0.84]));
    expect(state.phase.kind).toBe("debt");
    if (state.phase.kind !== "debt") return;
    expect(state.phase.debtorId).toBe("p2");
    expect(state.phase.creditorId).toBe("p1");
    const deadline = state.phase.deadlineMs!;

    // p2's debt timer expires: p2 is bankrupted to p1 and p3's $500 shortfall is still processed.
    handleTimeout(state, deadline);
    expect(state.players[1]!.bankrupt).toBe(true);
    expect(state.properties[39]!.ownerId).toBe("p1");
    expect(state.phase.kind).toBe("debt");
    if (state.phase.kind !== "debt") return;
    expect(state.phase.debtorId).toBe("p3");
    expect(state.phase.creditorId).toBe("p1");
    expect(state.phase.amountOwed).toBe(500);
    expect(getCurrentPlayer(state).id).toBe("p1");

    expect(mortgageProperty(state, "p3", 37, deadline + 100).ok).toBe(true);
    expect(payDebt(state, "p3", deadline + 200).ok).toBe(true);
    expect(state.players[0]!.cash).toBe(15_000 + 500);
    expect(state.phase.kind).toBe("post_roll");
    expect(getCurrentPlayer(state).id).toBe("p1");
  });

  it("refunds a Pay Each Player share when a target is eliminated while the debt is open", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.players[0]!.position = 0;
    state.players[0]!.cash = 100;
    state.properties[39]!.ownerId = "p1"; // Microsoft, mortgage value $2,000
    state.chanceDeck = ["pay_each_player"];
    rollDice(state, "p1", 1000, seqRng([0, 0])); // 1 + 1 = 2 -> Chance #2
    const debt = phaseOf(state);
    expect(debt.kind).toBe("debt");
    if (debt.kind === "debt") {
      expect(debt.debtorId).toBe("p1");
      expect(debt.creditorId).toBeNull();
      expect(debt.amountOwed).toBe(1000); // $500 each for p2 and p3
      expect(debt.onResolved).toMatchObject({
        type: "pay_each_remaining",
        remainingTargets: ["p2", "p3"],
        perTargetAmount: 500,
      });
    }

    // p2 is eliminated while p1's debt is open.
    expect(surrender(state, "p2", 2000).ok).toBe(true);
    expect(state.players[1]!.bankrupt).toBe(true);
    expect(phaseOf(state).kind).toBe("debt");

    expect(mortgageProperty(state, "p1", 39, 3000).ok).toBe(true);
    expect(payDebt(state, "p1", 4000).ok).toBe(true);
    expect(state.players[0]!.cash).toBe(100 + 2000 - 1000 + 500); // refunded p2's share
    expect(state.players[2]!.cash).toBe(15_000 + 500);
    expect(phaseOf(state).kind).toBe("post_roll");
  });
});

// ---------------------------------------------------------------------------
// F5: pause deadline preservation
// ---------------------------------------------------------------------------
describe("pause deadline preservation (F5)", () => {
  it("shifts an open debt deadline by the paused duration", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.players[0]!.cash = 100;
    state.properties[39]!.ownerId = "p1";
    state.turnStartedAtMs = 0;
    debtPhase(state, "p1", null, 1000, 62_000);

    requestPause(state, "p1", 3000);
    votePause(state, "p2", true, 3100);
    votePause(state, "p3", true, 3200);
    expect(state.paused).toBe(true);
    expect(state.pausedAtMs).toBe(3200);

    confirmResume(state, "p1", 63_000);
    confirmResume(state, "p2", 63_000);
    confirmResume(state, "p3", 63_000);
    expect(state.paused).toBe(false);
    expect(state.pausedAtMs).toBeNull();
    expect(state.phase.kind).toBe("debt");
    if (state.phase.kind === "debt") expect(state.phase.deadlineMs).toBe(121_800);
    expect(state.turnStartedAtMs).toBe(59_800);

    handleTimeout(state, 63_000);
    expect(state.players[0]!.bankrupt).toBe(false);
    expect(state.phase.kind).toBe("debt");
    handleTimeout(state, 121_799);
    expect(state.players[0]!.bankrupt).toBe(false);
    handleTimeout(state, 121_800);
    expect(state.players[0]!.bankrupt).toBe(true);
    expect(getCurrentPlayer(state).id).toBe("p2");
    expect(state.phase.kind).toBe("pre_roll");
  });

  it("shifts an open auction deadline without auto-passing on resume", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.phase = { kind: "buy_decision", playerId: "p1", position: 3, price: 600 };
    declineProperty(state, "p1", 1000);
    placeAuctionBid(state, "p2", { amount: 60 }, 2000);
    const auction = phaseOf(state);
    expect(auction.kind).toBe("auction");
    if (auction.kind !== "auction") return;
    expect(auction.deadlineMs).toBe(22_000);

    requestPause(state, "p1", 3000);
    votePause(state, "p2", true, 3100);
    votePause(state, "p3", true, 3200);
    confirmResume(state, "p1", 30_000);
    confirmResume(state, "p2", 30_000);
    confirmResume(state, "p3", 30_000);

    const resumed = phaseOf(state);
    if (resumed.kind === "auction") expect(resumed.deadlineMs).toBe(48_800);
    expect(state.turnStartedAtMs).toBe(26_800);
    const early = handleTimeout(state, 30_000);
    expect(phaseOf(state).kind).toBe("auction");
    expect(early.events.some((e) => e.type === "auction_passed")).toBe(false);
    expect(state.properties[3]!.ownerId).toBeNull();

    handleTimeout(state, 48_800);
    expect(state.properties[3]!.ownerId).toBe("p2");
    expect(state.players[1]!.cash).toBe(15_000 - 60);
    expect(phaseOf(state).kind).toBe("post_roll");
  });

  it("preserves remaining turn time instead of granting a fresh timer", () => {
    const state = mk("classic", ["p1", "p2"]);
    requestPause(state, "p1", 30_000);
    votePause(state, "p2", true, 30_100);
    expect(state.paused).toBe(true);
    confirmResume(state, "p1", 90_000);
    confirmResume(state, "p2", 90_000);
    expect(state.paused).toBe(false);
    // 0.1s of voting + 59.9s paused are both refunded; the player keeps their full turn.
    expect(state.turnStartedAtMs).toBe(60_000);

    handleTimeout(state, 134_999);
    expect(state.players[0]!.consecutiveTimeouts).toBe(0);
    handleTimeout(state, 135_000, seqRng([0, 0.2]));
    expect(state.players[0]!.consecutiveTimeouts).toBe(1);
    expect(state.phase.kind).toBe("buy_decision");
  });

  it("freezes the turn clock while a pause vote is still open past the turn deadline", () => {
    const state = mk("classic", ["p1", "p2"]);
    state.turnStartedAtMs = 0;
    requestPause(state, "p1", 70_000); // vote is open from 70s to 100s; turn deadline was 75s

    const midVote = handleTimeout(state, 76_000);
    expect(midVote.events.some((e) => e.type === "player_timeout")).toBe(false);
    expect(state.players[0]!.consecutiveTimeouts).toBe(0);
    expect(state.phase.kind).toBe("pre_roll");

    handleTimeout(state, 100_000); // vote times out and is declined
    expect(state.pauseVote).toBeNull();
    expect(state.turnStartedAtMs).toBe(30_000); // 30s of voting refunded
    expect(state.players[0]!.consecutiveTimeouts).toBe(0);

    handleTimeout(state, 104_999);
    expect(state.players[0]!.consecutiveTimeouts).toBe(0);
    handleTimeout(state, 105_000, seqRng([0, 0.2]));
    expect(state.players[0]!.consecutiveTimeouts).toBe(1);
  });

  it("refunds the voting interval when a pause vote is declined", () => {
    const state = mk("classic", ["p1", "p2"]);
    state.turnStartedAtMs = 0;
    requestPause(state, "p1", 10_000);
    expect(votePause(state, "p2", false, 25_000).ok).toBe(true);
    expect(state.pauseVote).toBeNull();
    expect(state.turnStartedAtMs).toBe(15_000);

    handleTimeout(state, 89_999);
    expect(state.players[0]!.consecutiveTimeouts).toBe(0);
    handleTimeout(state, 90_000, seqRng([0, 0.2]));
    expect(state.players[0]!.consecutiveTimeouts).toBe(1);
  });

  it("records the Chance tile where the card was drawn on chance_drawn", () => {
    const state = mk("classic", ["p1", "p2"]);
    state.players[0]!.position = 4;
    state.players[0]!.cash = 50_000;
    const res = rollDice(state, "p1", 1000, seqRng([0, 0.2])); // 3 -> #7 Chance
    expect(res.ok).toBe(true);
    const chanceEv = res.events.find((e) => e.type === "chance_drawn");
    expect(chanceEv).toBeTruthy();
    expect(chanceEv!.data?.["position"]).toBe(7);
  });

  it("credits only the overlap when a pause vote spans a turn change", () => {
    const state = mk("classic", ["p1", "p2"]);
    state.phase = { kind: "post_roll" };
    state.turnStartedAtMs = 0;
    requestPause(state, "p1", 10_000); // vote 10s..40s

    // p1 ends their turn mid-vote; p2's turn starts at 20s while the vote is still open.
    expect(endTurn(state, "p1", 20_000).ok).toBe(true);
    expect(getCurrentPlayer(state).id).toBe("p2");
    expect(state.turnStartedAtMs).toBe(20_000);
    expect(state.turnTimerSuspendedAtMs).toBe(20_000); // p2's clock frozen while vote is open

    handleTimeout(state, 40_000); // vote times out
    expect(state.pauseVote).toBeNull();
    // p2 keeps a full turn: 20s of voting refunded (not 30s, which would include p1's turn).
    expect(state.turnStartedAtMs).toBe(40_000);
    expect(state.turnTimerSuspendedAtMs).toBeNull();
    handleTimeout(state, 114_999);
    expect(state.players[1]!.consecutiveTimeouts).toBe(0);
    handleTimeout(state, 115_000, seqRng([0, 0.2]));
    expect(state.players[1]!.consecutiveTimeouts).toBe(1);
  });

  it("treats a vote approved after its deadline as timed out, not paused", () => {
    const state = mk("classic", ["p1", "p2"]);
    state.turnStartedAtMs = 0;
    requestPause(state, "p1", 10_000); // vote 10s..40s
    const late = votePause(state, "p2", true, 50_000); // approval arrives 10s late
    expect(late.ok).toBe(true);
    expect(late.events.some((e) => e.type === "info" && e.message.includes("timed out"))).toBe(true);
    expect(state.paused).toBe(false);
    expect(state.pauseVote).toBeNull();
    // Only the 30s vote window (10s..40s) is refunded, never the 10s after the deadline.
    expect(state.turnStartedAtMs).toBe(30_000);
    expect(state.turnTimerSuspendedAtMs).toBeNull();
    handleTimeout(state, 104_999);
    expect(state.players[0]!.consecutiveTimeouts).toBe(0);
    handleTimeout(state, 105_000, seqRng([0, 0.2]));
    expect(state.players[0]!.consecutiveTimeouts).toBe(1);
  });

  it("does not double-credit a pause vote that overlaps an auction", () => {
    const state = mk("classic", ["p1", "p2"]);
    state.phase = { kind: "buy_decision", playerId: "p1", position: 3, price: 600 };
    state.turnStartedAtMs = 0;
    expect(declineProperty(state, "p1", 10_000).ok).toBe(true); // auction 10s..30s, clock suspended
    requestPause(state, "p1", 15_000); // vote 15s..45s; overlaps the auction
    expect(state.turnTimerSuspendedAtMs).toBe(10_000);

    handleTimeout(state, 30_000); // auction expires while the vote is still open
    const afterAuction = phaseOf(state);
    expect(afterAuction.kind).not.toBe("auction");
    expect(state.pauseVote).not.toBeNull();
    expect(state.turnTimerSuspendedAtMs).toBe(10_000); // suspension continues through the vote

    handleTimeout(state, 45_000); // vote times out
    expect(state.pauseVote).toBeNull();
    // Suspended continuously 10s..45s (auction + vote): 10s of play elapsed, full 75s remains.
    expect(state.turnStartedAtMs).toBe(35_000);
    handleTimeout(state, 109_999);
    expect(state.players[0]!.consecutiveTimeouts).toBe(0);
    handleTimeout(state, 110_000, seqRng([0, 0.2]));
    expect(state.players[0]!.consecutiveTimeouts).toBe(1);
  });

  it("keeps the vote interval when the vote ends during a debt", () => {
    const state = mk("classic", ["p1", "p2"]);
    state.players[0]!.position = 0;
    state.players[0]!.cash = 10;
    state.properties[3]!.ownerId = "p2";
    state.properties[39]!.ownerId = "p1";
    state.turnStartedAtMs = 0;
    requestPause(state, "p1", 10_000); // vote opens at 10s
    const rolled = rollDice(state, "p1", 15_000, seqRng([0, 0.2])); // lands on #3 Walmart, opens rent debt
    expect(rolled.ok).toBe(true);
    expect(phaseOf(state).kind).toBe("debt");
    expect(state.turnTimerSuspendedAtMs).toBe(10_000);

    expect(votePause(state, "p2", false, 20_000).ok).toBe(true); // declined during debt
    expect(state.pauseVote).toBeNull();
    expect(state.turnTimerSuspendedAtMs).toBe(10_000); // debt keeps the clock frozen

    expect(mortgageProperty(state, "p1", 39, 25_000).ok).toBe(true);
    expect(payDebt(state, "p1", 30_000).ok).toBe(true);
    expect(phaseOf(state).kind).toBe("post_roll");
    // Frozen 10s..30s (vote + debt): 10s of play elapsed, so 65s remain.
    expect(state.turnStartedAtMs).toBe(20_000);
    expect(state.turnTimerSuspendedAtMs).toBeNull();
    handleTimeout(state, 94_999);
    expect(state.players[0]!.consecutiveTimeouts).toBe(0);
    handleTimeout(state, 95_000);
    expect(state.players[0]!.consecutiveTimeouts).toBe(1);
  });

  it("does not over-credit a turn that started during the pause", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.players[2]!.isBot = true;
    state.players[2]!.botDifficulty = "normal";
    requestPause(state, "p1", 12_000);
    votePause(state, "p2", true, 12_000);
    expect(state.paused).toBe(true);
    expect(state.pausedAtMs).toBe(12_000);

    expect(surrender(state, "p1", 20_000).ok).toBe(true);
    expect(state.paused).toBe(true); // p2 (human) remains; p3 is a bot
    expect(getCurrentPlayer(state).id).toBe("p2");
    expect(phaseOf(state).kind).toBe("pre_roll");
    expect(state.turnStartedAtMs).toBe(12_000); // frozen clock, not wall 20,000

    confirmResume(state, "p2", 100_000); // sole remaining human
    expect(state.paused).toBe(false);
    expect(state.turnStartedAtMs).toBe(100_000); // full 75s from resume, not 108,000
    handleTimeout(state, 174_999);
    expect(state.players[1]!.consecutiveTimeouts).toBe(0);
    handleTimeout(state, 175_000, seqRng([0, 0.2]));
    expect(state.players[1]!.consecutiveTimeouts).toBe(1);
  });

  it("does not over-credit an auction that started during the pause", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.properties[3]!.ownerId = "p2";
    state.properties[3]!.mortgaged = true;
    state.properties[3]!.mortgageRoundsLeft = 1;
    requestPause(state, "p1", 12_000);
    votePause(state, "p2", true, 12_000);
    votePause(state, "p3", true, 12_000);
    expect(state.paused).toBe(true);

    // p1 surrenders while paused -> p2's turn starts and its mortgage expires during the pause.
    expect(surrender(state, "p1", 20_000).ok).toBe(true);
    expect(state.paused).toBe(true);
    expect(getCurrentPlayer(state).id).toBe("p2");
    const auction = phaseOf(state);
    expect(auction.kind).toBe("auction");
    if (auction.kind === "auction") {
      expect(auction.position).toBe(3);
      expect(auction.deadlineMs).toBe(32_000);
    }
    expect(state.turnStartedAtMs).toBe(12_000);
    expect(state.turnTimerSuspendedAtMs).toBe(12_000);

    confirmResume(state, "p2", 100_000);
    confirmResume(state, "p3", 100_000);
    expect(state.paused).toBe(false);
    expect(state.turnStartedAtMs).toBe(100_000);
    expect(state.turnTimerSuspendedAtMs).toBe(100_000);
    const resumed = phaseOf(state);
    expect(resumed.kind).toBe("auction");
    if (resumed.kind === "auction") expect(resumed.deadlineMs).toBe(120_000);

    handleTimeout(state, 101_000);
    const afterEarlyTick = phaseOf(state);
    expect(afterEarlyTick.kind).toBe("auction");
    if (afterEarlyTick.kind === "auction") {
      expect(afterEarlyTick.eligibleOrder[afterEarlyTick.currentBidderIndex]).toBe("p3");
      expect(afterEarlyTick.deadlineMs).toBe(120_000);
    }
  });

  it("suspends the turn timer across a pause while waiting on a debt", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.players[0]!.position = 0;
    state.players[0]!.cash = 10;
    state.properties[39]!.ownerId = "p1";
    state.properties[3]!.ownerId = "p2";
    state.turnStartedAtMs = 0;
    rollDice(state, "p1", 70_000, seqRng([0, 0.2])); // debt opens, deadline 130,000
    expect(phaseOf(state).kind).toBe("debt");
    expect(state.turnTimerSuspendedAtMs).toBe(70_000);

    requestPause(state, "p1", 80_000);
    votePause(state, "p2", true, 80_000);
    votePause(state, "p3", true, 80_000);
    expect(state.pausedAtMs).toBe(80_000);
    confirmResume(state, "p1", 140_000);
    confirmResume(state, "p2", 140_000);
    confirmResume(state, "p3", 140_000);
    expect(state.paused).toBe(false);
    expect(state.turnTimerSuspendedAtMs).toBe(130_000); // 70s + 60s paused
    expect(state.turnStartedAtMs).toBe(60_000);
    const shifted = phaseOf(state);
    expect(shifted.kind).toBe("debt");
    if (shifted.kind === "debt") expect(shifted.deadlineMs).toBe(190_000);

    expect(mortgageProperty(state, "p1", 39, 150_000).ok).toBe(true);
    handleTimeout(state, 190_000); // auto-pays at the shifted deadline
    expect(state.players[0]!.bankrupt).toBe(false);
    expect(phaseOf(state).kind).toBe("post_roll");
    expect(state.turnStartedAtMs).toBe(120_000); // 60s pause + 60s active debt time
    handleTimeout(state, 191_000);
    expect(state.players[0]!.consecutiveTimeouts).toBe(0);
    expect(getCurrentPlayer(state).id).toBe("p1");
    handleTimeout(state, 195_000);
    expect(state.players[0]!.consecutiveTimeouts).toBe(1);
    expect(getCurrentPlayer(state).id).toBe("p2");
  });

  it("rejects pausing an all-bot game", () => {
    const state = mk("classic", ["p1", "p2", "p3"], { bots: true });
    const res = requestPause(state, "p1", 1000);
    expect(res.ok).toBe(false);
    expect(state.paused).toBe(false);
    expect(state.pauseVote).toBeNull();
  });

  it("auto-resumes when the last human is eliminated while paused", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.players[1]!.isBot = true;
    state.players[1]!.botDifficulty = "normal";
    state.players[2]!.isBot = true;
    state.players[2]!.botDifficulty = "normal";
    requestPause(state, "p1", 12_000);
    expect(state.paused).toBe(true);
    expect(state.pausedAtMs).toBe(12_000);

    const res = surrender(state, "p1", 20_000);
    expect(res.ok).toBe(true);
    expect(state.paused).toBe(false);
    expect(state.pausedAtMs).toBeNull();
    expect(res.events.some((e) => e.type === "game_resumed" && e.message.includes("No human players"))).toBe(true);
    expect(state.players[0]!.bankrupt).toBe(true);
    expect(getCurrentPlayer(state).id).toBe("p2");
    expect(phaseOf(state).kind).toBe("pre_roll");
    expect(state.turnStartedAtMs).toBe(20_000);
  });

  it("clears pause state when a paused game ends", () => {
    const state = mk("classic", ["p1", "p2"]);
    requestPause(state, "p1", 100);
    votePause(state, "p2", true, 200);
    expect(state.paused).toBe(true);
    expect(state.pausedAtMs).toBe(200);
    expect(surrender(state, "p1", 300).ok).toBe(true);
    expect(state.phase.kind).toBe("game_over");
    expect(state.paused).toBe(false);
    expect(state.pausedAtMs).toBeNull();
    expect(surrender(state, "p1", 400).ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// F6: bankrupt current player advances
// ---------------------------------------------------------------------------
describe("bankrupt current player advancement (F6)", () => {
  it("advances after roll bankruptcy and rejects further actions by the eliminated player", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.players[0]!.position = 36;
    state.players[0]!.cash = 100;
    const res = rollDice(state, "p1", 1000, seqRng([0])); // 1 + 1 = 2 -> Luxury Tax (#38, $1,000)
    expect(res.ok).toBe(true);
    expect(state.players[0]!.bankrupt).toBe(true);
    expect(state.players[0]!.cash).toBe(0);
    expect(state.phase.kind).toBe("pre_roll");
    expect(getCurrentPlayer(state).id).toBe("p2");
    expect(rollDice(state, "p1", 2000, seqRng([0])).ok).toBe(false);
    expect(endTurn(state, "p1", 2000).ok).toBe(false);
  });

  it("transfers the estate to a 2v2 teammate and advances to the next active player", () => {
    const state = mk("team2v2", ["a1", "b1", "a2", "b2"]);
    expect(state.players.map((p) => p.id)).toEqual(["a1", "b1", "a2", "b2"]);
    state.players[0]!.position = 36;
    state.players[0]!.cash = 100;
    state.players[2]!.cash = 15_000;
    state.properties[1]!.ownerId = "a1";

    const res = rollDice(state, "a1", 1000, seqRng([0]));
    expect(res.ok).toBe(true);
    expect(state.players[0]!.bankrupt).toBe(true);
    expect(state.players[2]!.cash).toBe(15_100);
    expect(state.properties[1]!.ownerId).toBe("a2");
    expect(state.phase.kind).toBe("pre_roll");
    expect(getCurrentPlayer(state).id).toBe("b1");
  });

  it("advances after the current player surrenders during a live auction once it resolves", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.phase = { kind: "buy_decision", playerId: "p1", position: 3, price: 600 };
    declineProperty(state, "p1", 1000); // eligible [p2, p3]
    passAuction(state, "p2", 1100); // eligible [p3], no bid
    expect(surrender(state, "p1", 1500).ok).toBe(true);
    expect(state.players[0]!.bankrupt).toBe(true);
    expect(state.phase.kind).toBe("auction"); // auction continues for p3
    expect(rollDice(state, "p1", 1600, seqRng([0])).ok).toBe(false);

    expect(passAuction(state, "p3", 1700).ok).toBe(true);
    expect(state.phase.kind).toBe("pre_roll");
    expect(getCurrentPlayer(state).id).toBe("p2");
    expect(state.properties[3]!.ownerId).toBeNull();
    expect(state.auctionQueue).toHaveLength(0);
  });

  it("abandons an own-mortgage auction when its owner surrenders (Showdown)", () => {
    const state = mk("showdown", ["p1", "p2", "p3"]);
    state.currentPlayerIndex = 2;
    state.phase = { kind: "pre_roll" };
    state.turnStartedAtMs = 0;
    const owned = Object.values(state.properties).find((p) => p.ownerId === "p3")!;
    expect(mortgageProperty(state, "p3", owned.position, 100).ok).toBe(true);
    expect(state.phase.kind).toBe("auction");
    expect(surrender(state, "p3", 200).ok).toBe(true);
    expect(state.players[2]!.bankrupt).toBe(true);
    expect(state.players[2]!.cash).toBe(0);
    expect(state.phase.kind).toBe("pre_roll");
    expect(getCurrentPlayer(state).id).toBe("p1");
    expect(state.properties[owned.position]!.ownerId).toBeNull();
    expect(rollDice(state, "p3", 300, seqRng([0, 0])).ok).toBe(false);
  });

  it("keeps a 2v2 teammate's inherited property when its owner surrenders during the mortgage auction", () => {
    const state = mk("team2v2", ["a1", "b1", "a2", "b2"]);
    state.properties[3]!.ownerId = "a1";
    state.properties[3]!.mortgaged = true;
    state.properties[3]!.mortgageRoundsLeft = 1;
    state.currentPlayerIndex = 3; // b2's turn ends -> a1's turn starts; mortgage expires -> auction
    state.phase = { kind: "post_roll" };
    expect(endTurn(state, "b2", 1000).ok).toBe(true);
    const auction = phaseOf(state);
    expect(auction.kind).toBe("auction");
    if (auction.kind !== "auction") return;
    expect(auction.position).toBe(3);

    expect(surrender(state, "a1", 1100).ok).toBe(true);
    expect(state.players[0]!.bankrupt).toBe(true);
    // Teammate a2 inherits #3 (mortgages cleared); the abandoned auction must not release it.
    expect(state.properties[3]!.ownerId).toBe("a2");
    expect(state.properties[3]!.mortgaged).toBe(false);
    expect(getCurrentPlayer(state).id).toBe("b1");
    expect(phaseOf(state).kind).toBe("pre_roll");
    expect(state.auctionQueue).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// F7: trade phase gating / expiry and F8: per-turn flags
// ---------------------------------------------------------------------------
describe("trade phase gating and per-turn flags (F7/F8)", () => {
  it("rejects and expires a trade accepted during an auction", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.properties[6]!.ownerId = "p3"; // Nike $1,000
    expect(
      proposeTrade(state, "p1", "p3", { cash: 1000, properties: [] }, { cash: 0, properties: [6] }, 1000).ok,
    ).toBe(true);
    rollDice(state, "p1", 2000, seqRng([0, 0.2])); // 1 + 2 = 3 -> Walmart
    expect(state.phase.kind).toBe("buy_decision");
    expect(state.pendingTrades).toHaveLength(1); // still valid in buy_decision
    declineProperty(state, "p1", 2100);
    expect(state.phase.kind).toBe("auction");
    // The offer expired as soon as the auction phase began.
    expect(state.pendingTrades).toHaveLength(0);

    // A stale offer that somehow survived into the auction is also rejected and expired by acceptTrade.
    state.pendingTrades.push({
      id: "trade-stale",
      fromPlayerId: "p1",
      toPlayerId: "p3",
      offer: { cash: 1000, properties: [] },
      request: { cash: 0, properties: [6] },
      createdAtMs: 0,
    });
    const accepted = acceptTrade(state, "p3", "trade-stale", 2200);
    expect(accepted.ok).toBe(false);
    expect(accepted.error).toContain("expired");
    expect(state.pendingTrades).toHaveLength(0);
    expect(state.players[0]!.cash).toBe(15_000);
    expect(state.properties[6]!.ownerId).toBe("p3");
  });

  it("cancels a debtor's trade when the debt resolves and when the turn advances", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.players[1]!.cash = 2000;
    state.properties[6]!.ownerId = "p2"; // Nike
    debtPhase(state, "p2", "p1", 1000, 60_000);
    expect(
      proposeTrade(state, "p2", "p3", { cash: 0, properties: [6] }, { cash: 1000, properties: [] }, 1000).ok,
    ).toBe(true);
    expect(state.pendingTrades).toHaveLength(1);
    expect(payDebt(state, "p2", 2000).ok).toBe(true);
    expect(state.pendingTrades).toHaveLength(0);
    expect(state.players[0]!.cash).toBe(16_000);
    expect(state.players[1]!.cash).toBe(1000);
    expect(state.properties[6]!.ownerId).toBe("p2");

    // A trade proposed on the current turn expires when the player rolls into post_roll.
    const state2 = mk("classic", ["p1", "p2", "p3"]);
    state2.properties[3]!.ownerId = "p1"; // own Walmart
    expect(
      proposeTrade(state2, "p1", "p2", { cash: 100, properties: [] }, { cash: 100, properties: [] }, 1000).ok,
    ).toBe(true);
    expect(state2.pendingTrades).toHaveLength(1);
    rollDice(state2, "p1", 2000, seqRng([0, 0.2])); // lands on own Walmart -> post_roll
    expect(state2.phase.kind).toBe("post_roll");
    expect(state2.pendingTrades).toHaveLength(0);
  });

  it("rejects a pending trade with corrupt cash fields instead of writing NaN", () => {
    const cases: Array<{ side: "offer" | "request"; value: number }> = [
      { side: "offer", value: Number.NaN },
      { side: "request", value: Number.POSITIVE_INFINITY },
      { side: "offer", value: -1 },
    ];
    for (const { side, value } of cases) {
      const state = mk("classic", ["p1", "p2"]);
      const beforeP1 = state.players[0]!.cash;
      const beforeP2 = state.players[1]!.cash;
      expect(
        proposeTrade(state, "p1", "p2", { cash: 100, properties: [] }, { cash: 100, properties: [] }, 1000).ok,
      ).toBe(true);
      const trade = state.pendingTrades[0]!;
      if (side === "offer") trade.offer.cash = value;
      else trade.request.cash = value;

      const res = acceptTrade(state, "p2", trade.id, 2000);
      expect(res.ok).toBe(false);
      expect(state.pendingTrades).toHaveLength(0);
      expect(state.players[0]!.cash).toBe(beforeP1);
      expect(state.players[1]!.cash).toBe(beforeP2);
      expect(Number.isFinite(state.players[0]!.cash)).toBe(true);
      expect(Number.isFinite(state.players[1]!.cash)).toBe(true);
    }
  });

  it("does not let a Showdown debtor's debt-time building sale pollute their next turn", () => {
    const state = mk("showdown", ["p1", "p2", "p3"]);
    for (const pos of [37, 39]) {
      state.properties[pos]!.ownerId = "p2";
      state.properties[pos]!.buildingLevel = 1;
    }
    state.players[1]!.cash = 100;
    debtPhase(state, "p2", "p1", 500, 60_000);
    expect(sellBuilding(state, "p2", 37, 1000).ok).toBe(true);
    expect(state.players[1]!.soldBuildingThisTurn).toBe(false);
    expect(state.players[1]!.cash).toBe(100 + 1500);
    expect(payDebt(state, "p2", 2000).ok).toBe(true);
    expect(state.phase.kind).toBe("post_roll");
    expect(endTurn(state, "p1", 3000).ok).toBe(true);
    expect(getCurrentPlayer(state).id).toBe("p2");
    expect(state.players[1]!.soldBuildingThisTurn).toBe(false);
    expect(state.players[1]!.builtGroupsThisTurn).toEqual([]);
    state.players[1]!.cash = 10_000;
    expect(buildUpgrade(state, "p2", 37, 4000).ok).toBe(true);
    expect(buildUpgrade(state, "p2", 39, 4100).ok).toBe(true);
    expect(state.properties[37]!.buildingLevel).toBe(1);
    expect(state.properties[39]!.buildingLevel).toBe(2);
  });

  it("does not let out-of-turn debtor trade proposals consume the next turn's allowance", () => {
    const state = mk("classic", ["p1", "p2", "p3"]);
    state.players[1]!.cash = 2000;
    state.properties[6]!.ownerId = "p2";
    debtPhase(state, "p2", "p1", 1000, 60_000);
    expect(
      proposeTrade(state, "p2", "p3", { cash: 0, properties: [6] }, { cash: 1000, properties: [] }, 1000).ok,
    ).toBe(true);
    expect(state.players[1]!.tradesProposedThisTurn).toBe(1);
    expect(payDebt(state, "p2", 2000).ok).toBe(true);
    expect(endTurn(state, "p1", 3000).ok).toBe(true);
    expect(getCurrentPlayer(state).id).toBe("p2");
    expect(state.players[1]!.tradesProposedThisTurn).toBe(0);
    expect(
      proposeTrade(state, "p2", "p3", { cash: 0, properties: [6] }, { cash: 1000, properties: [] }, 4000).ok,
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Invalid inputs and deterministic/invariant properties
// ---------------------------------------------------------------------------
describe("invalid position inputs fail gracefully", () => {
  const badPositions: number[] = [Number.NaN, Number.POSITIVE_INFINITY, -1, 40, 1.5];

  it("returns errors instead of throwing from building/mortgage/trade actions", () => {
    const state = mk("classic", ["p1", "p2"]);
    state.properties[1]!.ownerId = "p1";
    state.properties[3]!.ownerId = "p1";
    state.properties[5]!.ownerId = "p2";
    for (const pos of badPositions) {
      expect(buildUpgrade(state, "p1", pos, 100).ok).toBe(false);
      expect(sellBuilding(state, "p1", pos, 100).ok).toBe(false);
      expect(mortgageProperty(state, "p1", pos, 100).ok).toBe(false);
      expect(unmortgageProperty(state, "p1", pos, 100).ok).toBe(false);
      expect(
        proposeTrade(
          state,
          "p1",
          "p2",
          { cash: 0, properties: [pos] },
          { cash: 0, properties: [] },
          100,
        ).ok,
      ).toBe(false);
      expect(
        validateTrade(state, "p1", "p2", { cash: 0, properties: [pos] }, { cash: 0, properties: [] }),
      ).not.toBeNull();
    }
  });

  it("rejects a pending trade whose property position was corrupted", () => {
    const state = mk("classic", ["p1", "p2"]);
    expect(
      proposeTrade(state, "p1", "p2", { cash: 100, properties: [] }, { cash: 100, properties: [] }, 100).ok,
    ).toBe(true);
    state.pendingTrades[0]!.offer.properties = [Number.NaN];
    expect(acceptTrade(state, "p2", state.pendingTrades[0]!.id, 200).ok).toBe(false);
    expect(state.pendingTrades).toHaveLength(0);
  });
});

describe("determinism and invariants", () => {
  const MODES: GameMode[] = ["classic", "speed", "showdown", "team2v2"];

  function botPlayers(mode: GameMode): PlayerCreateInput[] {
    if (mode === "team2v2") {
      return [
        { id: "a1", name: "A1", isBot: true, botDifficulty: "hard", team: 0 },
        { id: "a2", name: "A2", isBot: true, botDifficulty: "normal", team: 0 },
        { id: "b1", name: "B1", isBot: true, botDifficulty: "normal", team: 1 },
        { id: "b2", name: "B2", isBot: true, botDifficulty: "easy", team: 1 },
      ];
    }
    return [
      { id: "p1", name: "P1", isBot: true, botDifficulty: "hard" },
      { id: "p2", name: "P2", isBot: true, botDifficulty: "normal" },
      { id: "p3", name: "P3", isBot: true, botDifficulty: "easy" },
    ];
  }

  function runSeededBots(mode: GameMode, seed: number, maxSteps: number) {
    const rng = createSeededRng(seed);
    const state = createGame({
      id: `det-${mode}-${seed}`,
      mode,
      players: botPlayers(mode),
      nowMs: 0,
      rng,
    });
    let nowMs = 0;
    let steps = 0;
    while (state.phase.kind !== "game_over" && steps < maxSteps) {
      nowMs += 15_000;
      const res = runBotStep(state, nowMs, rng);
      if (!res || !res.ok) {
        throw new Error(
          `Bot step failed in ${mode} seed=${seed} step=${steps} phase=${state.phase.kind}: ${res?.error ?? "null"}`,
        );
      }
      steps += 1;
    }
    return { state, steps };
  }

  it("seeded bot games are deterministic (same seed -> deep-equal state and steps)", () => {
    for (const mode of MODES) {
      for (const seed of [11, 29]) {
        const a = runSeededBots(mode, seed, 4000);
        const b = runSeededBots(mode, seed, 4000);
        expect(a.steps).toBe(b.steps);
        expect(JSON.stringify(a.state)).toBe(JSON.stringify(b.state));
      }
    }
  }, 30_000);

  function checkAuction(state: GameState, auction: AuctionState, where: string, issues: string[]): void {
    const prop = state.properties[auction.position];
    if (!prop) {
      issues.push(`${where}: auction position ${auction.position} missing`);
      return;
    }
    if (auction.eligibleOrder.length === 0) issues.push(`${where}: empty eligibleOrder`);
    if (new Set(auction.eligibleOrder).size !== auction.eligibleOrder.length) {
      issues.push(`${where}: duplicate eligible bidders`);
    }
    for (const id of auction.eligibleOrder) {
      const p = state.players.find((x) => x.id === id);
      if (!p || p.bankrupt) issues.push(`${where}: ineligible/bankrupt bidder ${id}`);
    }
    if (
      !Number.isInteger(auction.currentBidderIndex) ||
      auction.currentBidderIndex < 0 ||
      auction.currentBidderIndex >= auction.eligibleOrder.length
    ) {
      issues.push(`${where}: currentBidderIndex out of range`);
    }
    if (auction.hasBid !== (auction.highestBidderId !== null)) {
      issues.push(`${where}: hasBid/highestBidderId mismatch`);
    }
    if (auction.highestBidderId !== null) {
      const hb = state.players.find((x) => x.id === auction.highestBidderId);
      if (!hb || hb.bankrupt) issues.push(`${where}: highest bidder inactive`);
      if (!auction.eligibleOrder.includes(auction.highestBidderId)) {
        issues.push(`${where}: highest bidder not eligible`);
      }
      if (auction.passedPlayerIds.includes(auction.highestBidderId)) {
        issues.push(`${where}: highest bidder passed`);
      }
      if (hb && hb.cash < auction.currentBid) issues.push(`${where}: highest bidder cannot pay`);
    }
    if (!auction.hasBid && auction.currentBid !== auction.openingBid) {
      issues.push(`${where}: currentBid changed before first bid`);
    }
    if (auction.reason === "declined") {
      if (prop.ownerId !== null) issues.push(`${where}: declined auction property is owned`);
    } else {
      if (prop.ownerId !== auction.originPlayerId) issues.push(`${where}: mortgage auction owner changed`);
      if (!prop.mortgaged) issues.push(`${where}: mortgage auction property is not mortgaged`);
    }
  }

  function findViolations(state: GameState): string[] {
    const issues: string[] = [];
    const players = state.players;
    for (const p of players) {
      if (!Number.isFinite(p.cash) || p.cash < 0) issues.push(`negative cash for ${p.id}: ${p.cash}`);
      if (!Number.isInteger(p.position) || p.position < 0 || p.position >= 40) {
        issues.push(`invalid position for ${p.id}: ${p.position}`);
      }
      if (p.bankrupt) {
        if (p.cash !== 0) issues.push(`bankrupt ${p.id} has cash ${p.cash}`);
        if (p.inJail) issues.push(`bankrupt ${p.id} is jailed`);
        if (p.getOutOfJailFreeCards !== 0) issues.push(`bankrupt ${p.id} holds jail card`);
        if (p.eliminatedOrder === null) issues.push(`bankrupt ${p.id} missing eliminatedOrder`);
      } else if (p.eliminatedOrder !== null) {
        issues.push(`active ${p.id} has eliminatedOrder`);
      }
      if (p.inJail && p.position !== 10) issues.push(`jailed ${p.id} is at ${p.position}`);
      if (!p.inJail && p.jailAttempts !== 0) issues.push(`non-jailed ${p.id} has jailAttempts`);
      if (p.inJail && (p.jailAttempts < 0 || p.jailAttempts > 3)) issues.push(`bad jailAttempts for ${p.id}`);
      if (p.consecutiveDoubles < 0 || p.consecutiveDoubles > 2) {
        issues.push(`bad consecutiveDoubles for ${p.id}: ${p.consecutiveDoubles}`);
      }
    }
    if (state.currentPlayerIndex < 0 || state.currentPlayerIndex >= players.length) {
      issues.push(`currentPlayerIndex out of bounds: ${state.currentPlayerIndex}`);
      return issues;
    }
    const current = players[state.currentPlayerIndex]!;
    if (state.phase.kind !== "game_over") {
      if (current.bankrupt && state.phase.kind !== "auction") {
        issues.push(`bankrupt current player ${current.id} during ${state.phase.kind}`);
      }
    } else {
      if (state.paused) issues.push("game over while paused");
      if (state.auctionQueue.length > 0) issues.push("game over with queued auctions");
      if (state.pendingM1PlayerId !== null) issues.push("game over with pending M1");
    }

    for (const prop of Object.values(state.properties)) {
      if (!Number.isInteger(prop.buildingLevel) || prop.buildingLevel < 0 || prop.buildingLevel > 5) {
        issues.push(`bad building level at #${prop.position}: ${prop.buildingLevel}`);
      }
      if (prop.ownerId !== null) {
        const owner = players.find((p) => p.id === prop.ownerId);
        if (!owner) issues.push(`missing owner at #${prop.position}`);
        else if (owner.bankrupt) issues.push(`bankrupt owner at #${prop.position}`);
      } else if (prop.buildingLevel !== 0 || prop.mortgaged || prop.mortgageRoundsLeft !== null) {
        issues.push(`unowned property #${prop.position} is not clean`);
      }
      if (prop.mortgaged !== (prop.mortgageRoundsLeft !== null)) {
        issues.push(`mortgage flag/rounds mismatch at #${prop.position}`);
      }
      if (prop.mortgaged && prop.buildingLevel > 0) issues.push(`mortgaged property with building at #${prop.position}`);
      if (
        prop.mortgaged &&
        prop.mortgageRoundsLeft !== null &&
        (prop.mortgageRoundsLeft < 0 || prop.mortgageRoundsLeft > state.rules.mortgageDurationRounds)
      ) {
        issues.push(`bad mortgageRoundsLeft at #${prop.position}: ${prop.mortgageRoundsLeft}`);
      }
    }

    // Chance deck conservation (per card uniqueness including held jail-free cards).
    const cardCounts = new Map<string, number>();
    const add = (id: string) => cardCounts.set(id, (cardCounts.get(id) ?? 0) + 1);
    state.chanceDeck.forEach(add);
    state.chanceDiscard.forEach(add);
    for (const p of players) for (let i = 0; i < p.getOutOfJailFreeCards; i += 1) add("get_out_of_jail_free");
    let totalCards = 0;
    for (const [id, count] of cardCounts) {
      totalCards += count;
      if (count !== 1) issues.push(`chance card ${id} count=${count}`);
    }
    if (totalCards !== (state.rules.fieldDestructionCard ? 21 : 20)) {
      issues.push(`chance deck total=${totalCards}`);
    }

    const phase = state.phase;
    if (phase.kind === "auction") {
      checkAuction(state, phase, "active", issues);
    } else if (state.auctionQueue.length > 0) {
      issues.push(`auctionQueue non-empty during ${phase.kind}`);
    }
    state.auctionQueue.forEach((queued, i) => {
      checkAuction(state, queued, `queue[${i}]`, issues);
      if (phase.kind === "auction" && phase.position === queued.position) {
        issues.push(`duplicate active/queued auction position ${queued.position}`);
      }
    });
    if (phase.kind === "pre_roll" && current.inJail) issues.push("pre_roll while current player is jailed");
    if (phase.kind === "jail_turn" && !current.inJail) issues.push("jail_turn while current player is free");
    if (phase.kind === "debt") {
      const debtor = players.find((p) => p.id === phase.debtorId);
      if (!debtor) issues.push("debt debtor missing");
      else if (debtor.bankrupt) issues.push("debt debtor is bankrupt");
      if (!(phase.amountOwed > 0)) issues.push(`debt amount invalid: ${phase.amountOwed}`);
      if (phase.creditorId !== null) {
        const creditor = players.find((p) => p.id === phase.creditorId);
        if (!creditor) issues.push("debt creditor missing");
        else if (creditor.id === phase.debtorId) issues.push("debt to self");
      }
    }
    if (phase.kind === "buy_decision") {
      const prop = state.properties[phase.position];
      if (!prop || prop.ownerId !== null) issues.push("buy_decision on owned property");
      if (phase.playerId !== current.id) issues.push("buy_decision for non-current player");
    }
    if (state.pendingM1PlayerId !== null) {
      if (phase.kind === "pre_roll" || phase.kind === "post_roll" || phase.kind === "game_over") {
        issues.push(`stale pendingM1 during ${phase.kind}`);
      }
      if (state.pendingM1PlayerId !== current.id) issues.push("pendingM1 belongs to non-current player");
      if (state.lastRoll?.speedDie !== "m1") issues.push("pendingM1 without M1 roll");
    }
    if (state.extraTurnGranted) {
      if (!state.lastRoll?.isDoubles) issues.push("extraTurn without doubles");
      if (current.inJail || current.bankrupt) issues.push("extraTurn for jailed/bankrupt player");
      if (phase.kind === "pre_roll") issues.push("extraTurn still set at pre_roll");
    }
    for (const trade of state.pendingTrades) {
      const from = players.find((p) => p.id === trade.fromPlayerId);
      const to = players.find((p) => p.id === trade.toPlayerId);
      if (!from || !to || from.id === to.id || from.bankrupt || to.bankrupt) {
        issues.push(`invalid pending trade ${trade.id}`);
      }
    }
    return issues;
  }

  function pick<T>(rng: Rng, items: readonly T[]): T {
    return items[Math.floor(rng.next() * items.length)]!;
  }

  it("seeded random legal-ish play across modes preserves invariants", () => {
    for (const mode of MODES) {
      for (const seed of [3, 17]) {
        const engineRng = createSeededRng(9000 + seed * 131 + mode.length);
        const choiceRng = createSeededRng(4000 + seed * 17 + MODES.indexOf(mode));
        const state = createGame({
          id: `inv-${mode}-${seed}`,
          mode,
          players: botPlayers(mode).map((p) => ({ ...p, isBot: false })),
          nowMs: 0,
          rng: engineRng,
        });
        let nowMs = 0;
        let steps = 0;
        const context = () => `mode=${mode} seed=${seed} step=${steps} phase=${phaseOf(state).kind}`;
        const assertClean = () => {
          const issues = findViolations(state);
          expect(issues, `${context()} issues=${issues.join("; ")}`).toEqual([]);
        };
        assertClean();
        while (phaseOf(state).kind !== "game_over" && steps < 320) {
          nowMs += 500 + Math.floor(choiceRng.next() * 4000);
          const current = state.players[state.currentPlayerIndex]!;
          if (choiceRng.next() < 0.05) {
            handleTimeout(state, nowMs, engineRng);
            assertClean();
            if (phaseOf(state).kind === "game_over") break;
          }
          if (state.pendingTrades.length > 0 && choiceRng.next() < 0.3) {
            const trade = pick(choiceRng, state.pendingTrades);
            const roll = choiceRng.next();
            if (roll < 0.4) acceptTrade(state, trade.toPlayerId, trade.id, nowMs);
            else if (roll < 0.8) declineTradeSafe(state, trade.toPlayerId, trade.id, nowMs);
            else cancelTradeSafe(state, trade.fromPlayerId, trade.id, nowMs);
          } else {
            const ph = phaseOf(state);
            switch (ph.kind) {
              case "pre_roll": {
                const roll = choiceRng.next();
                if (roll < 0.15) {
                  const list = getUpgradableProperties(state, current.id);
                  if (list.length > 0) buildUpgrade(state, current.id, pick(choiceRng, list).position, nowMs);
                } else if (roll < 0.25) {
                  const list = getMortgageableProperties(state, current.id);
                  if (list.length > 0) mortgageProperty(state, current.id, pick(choiceRng, list).position, nowMs);
                } else if (roll < 0.33) {
                  const list = getUnmortgageableProperties(state, current.id);
                  if (list.length > 0) {
                    unmortgageProperty(state, current.id, pick(choiceRng, list).position, nowMs);
                  }
                }
                if (phaseOf(state).kind === "pre_roll") rollDice(state, current.id, nowMs, engineRng);
                break;
              }
              case "jail_turn": {
                const action = choiceRng.next();
                if (action < 0.2 && current.getOutOfJailFreeCards > 0) {
                  useJailFreeCardSafe(state, current.id, nowMs);
                } else if (action < 0.35) {
                  payJailFineSafe(state, current.id, nowMs);
                }
                if (phaseOf(state).kind === "jail_turn") rollDice(state, current.id, nowMs, engineRng);
                break;
              }
              case "buy_decision": {
                if (choiceRng.next() < 0.6) buyProperty(state, ph.playerId, nowMs, engineRng);
                else declineProperty(state, ph.playerId, nowMs, engineRng);
                break;
              }
              case "auction": {
                const bidderId = ph.eligibleOrder[ph.currentBidderIndex];
                if (bidderId) {
                  if (choiceRng.next() < 0.6) {
                    const inc = pick(choiceRng, ph.increments);
                    const res = placeAuctionBid(state, bidderId, { increment: inc }, nowMs, engineRng);
                    if (!res.ok) passAuction(state, bidderId, nowMs, engineRng);
                  } else {
                    passAuction(state, bidderId, nowMs, engineRng);
                  }
                }
                break;
              }
              case "casino": {
                if (choiceRng.next() < 0.6) {
                  const count = 1 + Math.floor(choiceRng.next() * 3);
                  const picks = [1, 2, 3, 4, 5, 6].slice(0, count);
                  playCasinoSafe(state, ph.playerId, picks, nowMs, engineRng);
                } else {
                  skipCasino(state, ph.playerId, nowMs);
                }
                break;
              }
              case "speed_bus_choice": {
                chooseSpeedBusMove(
                  state,
                  ph.playerId,
                  pick(choiceRng, ["die1", "die2", "sum"] as const),
                  nowMs,
                  engineRng,
                );
                break;
              }
              case "speed_triple_choice": {
                chooseSpeedTripleTargetSafe(
                  state,
                  ph.playerId,
                  Math.floor(choiceRng.next() * 40),
                  nowMs,
                  engineRng,
                );
                break;
              }
              case "debt": {
                const debtor = state.players.find((p) => p.id === ph.debtorId);
                if (!debtor) break;
                if (debtor.cash >= ph.amountOwed && choiceRng.next() < 0.5) {
                  payDebt(state, debtor.id, nowMs, engineRng);
                  break;
                }
                const mortgageList = getMortgageableProperties(state, debtor.id);
                if (mortgageList.length > 0 && choiceRng.next() < 0.6) {
                  mortgageProperty(state, debtor.id, pick(choiceRng, mortgageList).position, nowMs);
                  break;
                }
                const withBuildings = Object.values(state.properties).filter(
                  (p) => p.ownerId === debtor.id && p.buildingLevel > 0,
                );
                if (withBuildings.length > 0 && choiceRng.next() < 0.6) {
                  sellBuilding(state, debtor.id, pick(choiceRng, withBuildings).position, nowMs);
                  break;
                }
                if (choiceRng.next() < 0.25) {
                  surrender(state, debtor.id, nowMs, engineRng);
                  break;
                }
                if (debtor.cash >= ph.amountOwed) {
                  payDebt(state, debtor.id, nowMs, engineRng);
                } else {
                  surrender(state, debtor.id, nowMs, engineRng);
                }
                break;
              }
              case "post_roll": {
                if (choiceRng.next() < 0.1) {
                  const list = getMortgageableProperties(state, current.id);
                  if (list.length > 0) mortgageProperty(state, current.id, pick(choiceRng, list).position, nowMs);
                }
                if (phaseOf(state).kind === "post_roll") endTurn(state, current.id, nowMs);
                break;
              }
              case "game_over":
                break;
            }
          }
          assertClean();
          steps += 1;
        }
      }
    }
  }, 30_000);
});

function declineTradeSafe(state: GameState, playerId: string, tradeId: string, nowMs: number) {
  return declineTrade(state, playerId, tradeId, nowMs);
}
function cancelTradeSafe(state: GameState, playerId: string, tradeId: string, nowMs: number) {
  return cancelTrade(state, playerId, tradeId, nowMs);
}
function useJailFreeCardSafe(state: GameState, playerId: string, nowMs: number) {
  return useJailFreeCard(state, playerId, nowMs);
}
function payJailFineSafe(state: GameState, playerId: string, nowMs: number) {
  return payJailFine(state, playerId, nowMs);
}
function playCasinoSafe(state: GameState, playerId: string, picks: number[], nowMs: number, rng: Rng) {
  return playCasino(state, playerId, picks, nowMs, rng);
}
function chooseSpeedTripleTargetSafe(state: GameState, playerId: string, target: number, nowMs: number, rng: Rng) {
  return chooseSpeedTripleTarget(state, playerId, target, nowMs, rng);
}
