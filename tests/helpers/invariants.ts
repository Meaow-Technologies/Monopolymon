/**
 * Reusable implicit-invariant checker for the Monopolymon game state machine.
 *
 * Used by the property/regression suites in this directory:
 *   tests/invariants.property.test.ts
 *   tests/regression_properties.test.ts
 *
 * Invariants are written against the public GameState shape and the documented
 * rules (docs/RULES.md). They intentionally check *relationships* (e.g. "a
 * mortgaged property has a countdown", "the highest bidder is eligible and
 * solvent") rather than restating the implementation.
 *
 * Severity vocabulary:
 *   critical - corrupts the outcome or loses/duplicates assets
 *   high     - reachable state contradicting documented rules / type contract
 *   medium   - stale or UI-visible state that should have been cleaned up
 *   low      - hygiene / message-level inconsistency
 */
import {
  CHANCE_CARDS,
  COMPANY_SPACES,
  PROPERTY_GROUPS,
  STANDARD_CHANCE_IDS,
  getAuctionOpeningBid,
  isAuctionPropertyValid,
  tradePhaseError,
} from "../../src/engine/index.js";
import type {
  AuctionState,
  GameState,
  TurnPhase,
} from "../../src/engine/index.js";

export type Severity = "critical" | "high" | "medium" | "low";

export interface Violation {
  id: string;
  severity: Severity;
  message: string;
  detail?: Record<string, unknown>;
}

const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const EXPECTED_STANDARD_CARDS = new Set<string>(STANDARD_CHANCE_IDS);
const isInt = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n);
const isFiniteNum = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

export function sortViolations(violations: readonly Violation[]): Violation[] {
  return [...violations].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

export function formatViolations(violations: readonly Violation[]): string {
  return sortViolations(violations)
    .map((v) => `[${v.severity}] ${v.id}: ${v.message}${v.detail ? ` :: ${JSON.stringify(v.detail)}` : ""}`)
    .join("\n");
}

/**
 * Checks every state invariant. Returns an empty array when the state is clean.
 * The checker never mutates `state`.
 */
export function checkInvariants(state: GameState): Violation[] {
  const out: Violation[] = [];
  const push = (id: string, severity: Severity, message: string, detail?: Record<string, unknown>): void => {
    const v: Violation = { id, severity, message };
    if (detail !== undefined) v.detail = detail;
    out.push(v);
  };

  // -------------------------------------------------------------------------
  // Property board shape
  // -------------------------------------------------------------------------
  const expectedPositions = COMPANY_SPACES.map((c) => c.position).sort((a, b) => a - b);
  const actualPositions = Object.keys(state.properties)
    .map(Number)
    .sort((a, b) => a - b);
  if (
    actualPositions.length !== expectedPositions.length ||
    actualPositions.some((p, i) => p !== expectedPositions[i])
  ) {
    push("shape.property-key-set", "high", "properties must be keyed by exactly the 28 company positions", {
      actual: actualPositions,
    });
  }

  for (const [key, prop] of Object.entries(state.properties)) {
    const pos = Number(key);
    const company = COMPANY_SPACES.find((c) => c.position === pos);
    const where = `prop#${pos}`;
    if (!company) {
      push("shape.unknown-property", "high", "properties contains a non-company position", { where });
      continue;
    }
    if (prop.position !== pos) {
      push("shape.property-position-mismatch", "high", "PropertyState.position must equal its key", {
        where,
        value: prop.position,
      });
    }
    const lvl = prop.buildingLevel;
    if (!isInt(lvl) || lvl < 0 || lvl > 5) {
      push("shape.building-level-range", "high", "buildingLevel must be an integer 0..5", { where, lvl });
    }
    if (company.buildCost === null && lvl !== 0) {
      push("shape.non-buildable-building", "high", "Finance/Industry companies cannot hold buildings", { where, lvl });
    }
    if (prop.mortgaged && lvl > 0) {
      push("shape.mortgaged-with-building", "high", "a mortgaged property cannot hold buildings", { where, lvl });
    }
    if (prop.mortgaged !== (prop.mortgageRoundsLeft !== null)) {
      push("shape.mortgage-rounds-null-iff", "high", "mortgageRoundsLeft must be null iff not mortgaged", {
        where,
        mortgaged: prop.mortgaged,
        roundsLeft: prop.mortgageRoundsLeft,
      });
    }
    if (prop.mortgaged && prop.mortgageRoundsLeft !== null) {
      // The engine parks the countdown at its maximum while the expiry auction runs,
      // so at every action boundary a mortgaged property has 1..duration rounds left.
      if (
        !isInt(prop.mortgageRoundsLeft) ||
        prop.mortgageRoundsLeft < 1 ||
        prop.mortgageRoundsLeft > state.rules.mortgageDurationRounds
      ) {
        push("shape.mortgage-rounds-range", "high", "mortgaged property countdown must be in 1..mortgageDurationRounds", {
          where,
          roundsLeft: prop.mortgageRoundsLeft,
          max: state.rules.mortgageDurationRounds,
        });
      }
    }
    if (prop.ownerId === null) {
      if (lvl !== 0 || prop.mortgaged || prop.mortgageRoundsLeft !== null) {
        push("shape.unowned-clean", "high", "unowned property must be bare, unmortgaged, with no countdown", {
          where,
          lvl,
          mortgaged: prop.mortgaged,
          roundsLeft: prop.mortgageRoundsLeft,
        });
      }
    } else {
      const owner = state.players.find((p) => p.id === prop.ownerId);
      if (!owner) {
        push("shape.owner-exists", "high", "ownerId references a missing player", { where, ownerId: prop.ownerId });
      } else if (owner.bankrupt) {
        push("shape.owner-bankrupt", "critical", "a bankrupt player still owns a property", {
          where,
          ownerId: owner.id,
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // Players
  // -------------------------------------------------------------------------
  const playerIds = new Set<string>();
  for (const p of state.players) {
    const where = `player:${p.id}`;
    if (playerIds.has(p.id)) push("player.duplicate-id", "critical", "duplicate player id", { where });
    playerIds.add(p.id);
    if (!isInt(p.cash) || p.cash < 0) {
      push("player.cash", "critical", "cash must be a non-negative integer", { where, cash: p.cash });
    }
    if (!isInt(p.position) || p.position < 0 || p.position > 39) {
      push("player.position", "high", "position must be an integer 0..39", { where, position: p.position });
    }
    if (p.inJail && p.position !== 10) {
      push("player.jailed-position", "high", "a jailed player must stand on position 10", {
        where,
        position: p.position,
      });
    }
    if (!isInt(p.jailAttempts) || p.jailAttempts < 0 || p.jailAttempts > 3) {
      push("player.jail-attempts", "high", "jailAttempts must be an integer 0..3", {
        where,
        jailAttempts: p.jailAttempts,
      });
    }
    if (!p.inJail && p.jailAttempts !== 0) {
      push("player.jail-attempts-reset", "medium", "jailAttempts must be 0 when not in jail", {
        where,
        jailAttempts: p.jailAttempts,
      });
    }
    if (!isInt(p.getOutOfJailFreeCards) || p.getOutOfJailFreeCards < 0 || p.getOutOfJailFreeCards > 1) {
      push("player.jail-cards", "high", "getOutOfJailFreeCards must be 0 or 1", {
        where,
        cards: p.getOutOfJailFreeCards,
      });
    }
    if (!isInt(p.consecutiveDoubles) || p.consecutiveDoubles < 0 || p.consecutiveDoubles > 2) {
      push("player.consecutive-doubles", "high", "consecutiveDoubles must be 0..2 (3 jails the roller)", {
        where,
        value: p.consecutiveDoubles,
      });
    }
    if (!isInt(p.consecutiveTimeouts) || p.consecutiveTimeouts < 0) {
      push("player.consecutive-timeouts", "medium", "consecutiveTimeouts must be a non-negative integer", {
        where,
        value: p.consecutiveTimeouts,
      });
    } else if (!p.bankrupt && p.consecutiveTimeouts >= state.rules.maxConsecutiveTimeouts) {
      push("player.timeouts-below-max", "high", "an active player must have fewer than maxConsecutiveTimeouts strikes", {
        where,
        value: p.consecutiveTimeouts,
        max: state.rules.maxConsecutiveTimeouts,
      });
    }
    if (!isInt(p.tradesProposedThisTurn) || p.tradesProposedThisTurn < 0 || p.tradesProposedThisTurn > state.rules.maxTradesPerTurn) {
      push("player.trades-proposed", "medium", "tradesProposedThisTurn must be in 0..maxTradesPerTurn", {
        where,
        value: p.tradesProposedThisTurn,
        max: state.rules.maxTradesPerTurn,
      });
    }
    if (!Array.isArray(p.builtGroupsThisTurn) || p.builtGroupsThisTurn.some((g) => !(g in PROPERTY_GROUPS))) {
      push("player.built-groups", "medium", "builtGroupsThisTurn contains an unknown group", {
        where,
        value: p.builtGroupsThisTurn,
      });
    }
    if (typeof p.soldBuildingThisTurn !== "boolean") {
      push("player.sold-flag", "low", "soldBuildingThisTurn must be boolean", { where });
    }
    if (p.isBot) {
      if (p.botDifficulty !== "easy" && p.botDifficulty !== "normal" && p.botDifficulty !== "hard") {
        push("player.bot-difficulty", "low", "bot must have a valid difficulty", { where, d: p.botDifficulty });
      }
    } else if (p.botDifficulty !== null) {
      push("player.human-difficulty", "low", "human must have botDifficulty null", { where });
    }
    if (p.bankrupt) {
      if (p.cash !== 0) {
        push("player.bankrupt-cash", "critical", "bankrupt player must have zero cash", { where, cash: p.cash });
      }
      if (p.eliminatedOrder === null || !isInt(p.eliminatedOrder) || p.eliminatedOrder < 1) {
        push("player.eliminated-order", "medium", "bankrupt player must have eliminatedOrder >= 1", {
          where,
          order: p.eliminatedOrder,
        });
      }
      if (p.getOutOfJailFreeCards !== 0) {
        push("player.bankrupt-jail-card", "high", "bankrupt player must not hold a jail card", { where });
      }
      if (p.inJail) {
        push("player.bankrupt-jailed", "medium", "bankrupt player must not be in jail", { where });
      }
    } else if (p.eliminatedOrder !== null) {
      push("player.eliminated-order", "medium", "active player must have eliminatedOrder null", {
        where,
        order: p.eliminatedOrder,
      });
    }
  }

  // Elimination order must be a permutation of 1..bankruptCount.
  const bankruptPlayers = state.players.filter((p) => p.bankrupt);
  const orders = bankruptPlayers.map((p) => p.eliminatedOrder);
  if (
    orders.some((o) => !isInt(o)) ||
    [...orders]
      .sort((a, b) => (a as number) - (b as number))
      .some((o, i) => o !== i + 1)
  ) {
    push("player.eliminated-orders-unique", "medium", "eliminatedOrder values must be exactly 1..bankruptCount", {
      orders,
    });
  }

  // Teams / mode shape.
  if (state.rules.teamMode) {
    if (state.players.length !== 4) {
      push("team.player-count", "high", "2v2 requires exactly 4 players", { count: state.players.length });
    }
    const t0 = state.players.filter((p) => p.team === 0).length;
    const t1 = state.players.filter((p) => p.team === 1).length;
    if (state.players.some((p) => p.team !== 0 && p.team !== 1) || t0 !== 2 || t1 !== 2) {
      push("team.assignment", "high", "2v2 must assign two players to each team", { t0, t1 });
    }
    state.players.forEach((p, i) => {
      if (p.team !== null && p.team !== i % 2) {
        push("team.seat-alternation", "high", "2v2 seats must alternate team 0/1/0/1", {
          index: i,
          team: p.team,
        });
      }
    });
  } else if (state.players.some((p) => p.team !== null)) {
    push("team.unexpected", "medium", "team must be null outside 2v2", {
      teams: state.players.map((p) => p.team),
    });
  }
  if (state.rules.teamMode !== (state.rules.mode === "team2v2")) {
    push("rules.team-mode", "high", "teamMode must be true exactly in team2v2 mode");
  }
  if (state.rules.dealBoardAtStart !== (state.rules.mode === "showdown")) {
    push("rules.showdown-deal", "high", "dealBoardAtStart must be true exactly in Showdown");
  }
  if (state.players.length < state.rules.minPlayers || state.players.length > state.rules.maxPlayers) {
    push("rules.player-count", "high", "player count is outside the mode's min/max", {
      count: state.players.length,
      min: state.rules.minPlayers,
      max: state.rules.maxPlayers,
    });
  }

  // -------------------------------------------------------------------------
  // Turn bookkeeping
  // -------------------------------------------------------------------------
  if (!isInt(state.round) || state.round < 1) {
    push("turn.round", "high", "round must be an integer >= 1", { round: state.round });
  }
  if (
    !isInt(state.currentPlayerIndex) ||
    state.currentPlayerIndex < 0 ||
    state.currentPlayerIndex >= state.players.length
  ) {
    push("turn.current-index", "critical", "currentPlayerIndex out of bounds", {
      currentPlayerIndex: state.currentPlayerIndex,
    });
  }
  const currentPlayer =
    isInt(state.currentPlayerIndex) && state.currentPlayerIndex >= 0
      ? state.players[state.currentPlayerIndex]
      : undefined;
  const currentId = currentPlayer?.id ?? null;
  const phase = state.phase;

  // A bankrupt player may only remain the current player while a live auction is
  // still on the table (the engine documents this transient; other phases advance).
  if (phase.kind !== "game_over" && phase.kind !== "auction" && currentPlayer?.bankrupt) {
    push("turn.current-bankrupt", "high", "current player is bankrupt outside a live auction", {
      currentPlayerId: currentPlayer.id,
      phase: phase.kind,
    });
  }

  // Extra-turn flag: doubles only, held by an active, non-jailed player, and never
  // carried into a fresh roll.
  if (state.extraTurnGranted) {
    if (!state.lastRoll || !state.lastRoll.isDoubles) {
      push("state.extra-turn-without-doubles", "high", "extraTurnGranted set without a doubles roll", {
        phase: phase.kind,
      });
    }
    if (currentPlayer && (currentPlayer.inJail || currentPlayer.bankrupt)) {
      push("state.extra-turn-jailed-or-bankrupt", "high", "extraTurnGranted held by a jailed/bankrupt player", {
        playerId: currentPlayer.id,
      });
    }
    if (phase.kind === "pre_roll" || phase.kind === "jail_turn" || phase.kind === "game_over") {
      push("state.extra-turn-at-preroll", "high", "extraTurnGranted set while waiting for a new roll or after the game", {
        phase: phase.kind,
      });
    }
  }

  // Mr. Monopoly pending bonus move: it must belong to the player who rolled M1,
  // be resolved before their turn ends, and never be attached to another player.
  if (state.pendingM1PlayerId !== null) {
    const pending = state.players.find((p) => p.id === state.pendingM1PlayerId);
    if (!pending) {
      push("state.pending-m1-unknown-player", "high", "pendingM1PlayerId references a missing player", {
        pendingM1PlayerId: state.pendingM1PlayerId,
      });
    } else {
      if (pending.bankrupt) {
        push("state.pending-m1-bankrupt", "high", "pending Mr. Monopoly move belongs to a bankrupt player", {
          playerId: pending.id,
        });
      }
      if (state.pendingM1PlayerId !== currentId) {
        push("state.pending-m1-not-current", "high", "pending Mr. Monopoly move belongs to a non-current player", {
          pendingM1PlayerId: state.pendingM1PlayerId,
          currentId,
        });
      }
      if (phase.kind === "game_over") {
        push("state.pending-m1-at-game-over", "medium", "pendingM1PlayerId left set at game over");
      } else if (phase.kind !== "buy_decision" && phase.kind !== "auction" && phase.kind !== "debt") {
        push("state.pending-m1-phase", "high", "pending Mr. Monopoly move outside a decision/auction/debt phase", {
          phase: phase.kind,
        });
      }
      if (state.lastRoll?.speedDie !== "m1") {
        push("state.pending-m1-without-m1-roll", "high", "pendingM1PlayerId is set but lastRoll is not an M1 roll", {
          lastRoll: state.lastRoll,
        });
      }
    }
  }

  // Turn-timeout strike flag: one strike per turn, cleared when the turn changes.
  if (state.turnTimeoutCharged) {
    if (!currentPlayer || currentPlayer.consecutiveTimeouts < 1) {
      push("state.timeout-flag-without-strike", "high", "turnTimeoutCharged set but no strike is recorded", {
        currentId,
        consecutiveTimeouts: currentPlayer?.consecutiveTimeouts,
      });
    }
    if (phase.kind === "pre_roll" || phase.kind === "jail_turn" || phase.kind === "game_over") {
      push("state.timeout-flag-in-fresh-turn", "medium", "turnTimeoutCharged set in a fresh turn or after game over", {
        phase: phase.kind,
      });
    }
  }

  // Last roll shape.
  if (state.lastRoll) {
    const r = state.lastRoll;
    if (!isInt(r.die1) || r.die1 < 1 || r.die1 > 6 || !isInt(r.die2) || r.die2 < 1 || r.die2 > 6) {
      push("state.last-roll-dice", "high", "lastRoll dice must be 1..6", { roll: r });
    }
    const speedOk = r.speedDie === null || ["1", "2", "3", "bus", "m1"].includes(r.speedDie);
    if (!speedOk) push("state.last-roll-speed-die", "high", "lastRoll.speedDie invalid", { roll: r });
    const expectTriple =
      r.speedDie !== null &&
      ["1", "2", "3"].includes(r.speedDie) &&
      r.die1 === r.die2 &&
      r.die2 === Number(r.speedDie);
    const expectDoubles = r.die1 === r.die2 && !expectTriple;
    if (r.isTriple !== expectTriple) {
      push("state.last-roll-triple-flag", "high", "lastRoll.isTriple inconsistent with dice", { roll: r });
    }
    if (r.isDoubles !== expectDoubles) {
      push("state.last-roll-doubles-flag", "high", "lastRoll.isDoubles inconsistent with dice", { roll: r });
    }
    const expectTotal =
      r.die1 + r.die2 + (r.speedDie && ["1", "2", "3"].includes(r.speedDie) ? Number(r.speedDie) : 0);
    if (r.total !== expectTotal) {
      push("state.last-roll-total", "high", "lastRoll.total inconsistent with dice", {
        total: r.total,
        expected: expectTotal,
      });
    }
    if (r.speedDie !== null && !state.rules.speedDieEnabled) {
      push("state.last-roll-speed-die-disabled", "medium", "lastRoll has a Speed Die while speedDieEnabled is false");
    }
    if (r.speedDie !== null && state.round < state.rules.speedDieJoinRound) {
      push("state.last-roll-speed-die-early", "low", "lastRoll has a Speed Die before its join round");
    }
  }

  // -------------------------------------------------------------------------
  // Chance deck conservation
  // -------------------------------------------------------------------------
  const expectedCards = new Set<string>(EXPECTED_STANDARD_CARDS);
  if (state.rules.fieldDestructionCard) expectedCards.add("field_destruction");
  const cardCounts = new Map<string, number>();
  const addCard = (id: string, where: string): void => {
    if (!(id in CHANCE_CARDS)) {
      push("chance.unknown-card", "high", "unknown Chance card id in circulation", { id, where });
      return;
    }
    cardCounts.set(id, (cardCounts.get(id) ?? 0) + 1);
  };
  state.chanceDeck.forEach((id) => addCard(id, "deck"));
  state.chanceDiscard.forEach((id) => addCard(id, "discard"));
  for (const p of state.players) {
    for (let i = 0; i < p.getOutOfJailFreeCards; i++) addCard("get_out_of_jail_free", `held:${p.id}`);
  }
  for (const id of expectedCards) {
    if ((cardCounts.get(id) ?? 0) !== 1) {
      push("chance.card-count", "high", "each enabled Chance card must exist exactly once across deck/discard/hands", {
        cardId: id,
        count: cardCounts.get(id) ?? 0,
      });
    }
  }
  for (const [id, count] of cardCounts) {
    if (!expectedCards.has(id)) {
      push("chance.disabled-card-present", "high", "Showdown-only card present while its rule is disabled", {
        cardId: id,
        count,
      });
    } else if (count !== 1) {
      push("chance.duplicate-card", "high", "Chance card duplicated in circulation", { cardId: id, count });
    }
  }

  // -------------------------------------------------------------------------
  // Trades
  // -------------------------------------------------------------------------
  if (!isInt(state.nextTradeSeq) || state.nextTradeSeq < 1) {
    push("trade.next-seq", "high", "nextTradeSeq must be an integer >= 1", { nextTradeSeq: state.nextTradeSeq });
  }
  const tradeIds = new Set<string>();
  for (const t of state.pendingTrades) {
    if (tradeIds.has(t.id)) push("trade.duplicate-id", "high", "pending trade ids must be unique", { id: t.id });
    tradeIds.add(t.id);
    const m = /^trade-(\d+)$/.exec(t.id);
    if (!m || Number(m[1]) >= state.nextTradeSeq) {
      push("trade.id-sequence", "medium", "pending trade id must come from the nextTradeSeq counter", {
        id: t.id,
        nextTradeSeq: state.nextTradeSeq,
      });
    }
    const from = state.players.find((p) => p.id === t.fromPlayerId);
    const to = state.players.find((p) => p.id === t.toPlayerId);
    if (!from || !to || from.id === to.id) {
      push("trade.participants", "high", "pending trade must reference two distinct players", { id: t.id });
      continue;
    }
    if (from.bankrupt || to.bankrupt) {
      push("trade.bankrupt-participant", "high", "pending trade involves a bankrupt player", {
        id: t.id,
        from: t.fromPlayerId,
        to: t.toPlayerId,
      });
    }
    const phaseErr = tradePhaseError(state, t.fromPlayerId);
    if (phaseErr !== null) {
      push("trade.phase-gated", "high", "a pending trade exists in a phase that no longer permits it", {
        id: t.id,
        phase: phase.kind,
        error: phaseErr,
      });
    }
    const sideOk = (side: { cash: number; properties: number[] }, actor: string): void => {
      if (!isInt(side.cash) || side.cash < 0) {
        push("trade.cash", "high", "pending trade cash must be a non-negative integer", { id: t.id, actor });
      }
      if (!Array.isArray(side.properties) || new Set(side.properties).size !== side.properties.length) {
        push("trade.duplicate-property", "high", "pending trade side contains duplicate properties", {
          id: t.id,
          actor,
        });
      }
      for (const pos of side.properties) {
        if (!isInt(pos) || pos < 0 || pos >= 40 || !COMPANY_SPACES.some((c) => c.position === pos)) {
          push("trade.non-company", "high", "pending trade contains a non-company position", { id: t.id, pos });
        }
      }
    };
    sideOk(t.offer, "offer");
    sideOk(t.request, "request");
  }

  // -------------------------------------------------------------------------
  // Pause / clock / scalar state
  // -------------------------------------------------------------------------
  if (state.paused && state.pausedAtMs === null) {
    push("state.paused-without-timestamp", "high", "paused game must record pausedAtMs");
  }
  if (!state.paused && state.pausedAtMs !== null) {
    push("state.paused-timestamp-without-pause", "medium", "pausedAtMs must be null while not paused", {
      pausedAtMs: state.pausedAtMs,
    });
  }
  if (state.paused && state.pauseVote !== null) {
    push("state.paused-with-vote", "medium", "paused game must not also have a pause vote");
  }
  if (state.resumeConfirmations.some((id) => !state.players.some((p) => p.id === id))) {
    push("state.resume-confirmation-unknown-player", "medium", "resumeConfirmations references a missing player");
  }
  if (!state.paused && state.resumeConfirmations.length > 0) {
    push("state.stale-resume-confirmations", "medium", "resumeConfirmations must be empty while not paused");
  }
  if (new Set(state.resumeConfirmations).size !== state.resumeConfirmations.length) {
    push("state.resume-confirmation-duplicate", "low", "resumeConfirmations contains duplicates");
  }
  if (state.pauseVote) {
    const vote = state.pauseVote;
    if (!state.players.some((p) => p.id === vote.requestedBy)) {
      push("state.pause-vote-requester", "medium", "pause vote requester does not exist");
    }
    if (!vote.approvals.includes(vote.requestedBy)) {
      push("state.pause-vote-requester-approval", "medium", "pause vote requester must have approved their own request");
    }
    if (vote.approvals.some((id) => !state.players.some((p) => p.id === id))) {
      push("state.pause-vote-approval", "medium", "pause vote approval references a missing player");
    }
    if (new Set(vote.approvals).size !== vote.approvals.length) {
      push("state.pause-vote-duplicate", "low", "pause vote approvals contain duplicates");
    }
    if (!isFiniteNum(vote.deadlineMs)) {
      push("state.pause-vote-deadline", "medium", "pause vote deadline must be finite");
    }
    if (!isFiniteNum(vote.startedAtMs) || vote.startedAtMs > vote.deadlineMs) {
      push("state.pause-vote-start", "medium", "pause vote must record a finite start no later than its deadline", {
        startedAtMs: vote.startedAtMs,
        deadlineMs: vote.deadlineMs,
      });
    }
  }
  if (!isFiniteNum(state.elapsedActiveMs) || state.elapsedActiveMs < 0) {
    push("state.elapsed-active", "medium", "elapsedActiveMs must be a non-negative finite number", {
      elapsedActiveMs: state.elapsedActiveMs,
    });
  }
  if (!isFiniteNum(state.clockStartedAtMs) || !isFiniteNum(state.turnStartedAtMs) || !isFiniteNum(state.createdAtMs)) {
    push("state.clock", "medium", "clock timestamps must be finite");
  }
  if (state.pausedAtMs !== null && !isFiniteNum(state.pausedAtMs)) {
    push("state.paused-at-finite", "medium", "pausedAtMs must be finite when set");
  }
  if (!isInt(state.casinoJackpot) || state.casinoJackpot < 0) {
    push("state.casino-jackpot", "medium", "casinoJackpot must be a non-negative integer", {
      casinoJackpot: state.casinoJackpot,
    });
  }
  if (!isInt(state.nextEventSeq) || state.nextEventSeq < 1) {
    push("state.next-event-seq", "high", "nextEventSeq must be an integer >= 1", {
      nextEventSeq: state.nextEventSeq,
    });
  }
  if (typeof state.extraTurnGranted !== "boolean") {
    push("state.boolean-flags", "medium", "extraTurnGranted must be boolean");
  }
  if (typeof state.pendingM1PlayerId !== "string" && state.pendingM1PlayerId !== null) {
    push("state.pending-m1-type", "medium", "pendingM1PlayerId must be a string or null");
  }

  // -------------------------------------------------------------------------
  // Phase-specific invariants
  // -------------------------------------------------------------------------
  const validateAuction = (
    a: AuctionState,
    where: string,
    options: { checkProperty: boolean },
  ): void => {
    const company = COMPANY_SPACES.find((c) => c.position === a.position);
    if (!company) {
      push("auction.position", "high", "auction position is not a company", { where });
      return;
    }
    if (a.reason !== "declined" && a.reason !== "mortgage_expired" && a.reason !== "own_mortgage") {
      push("auction.reason", "high", "auction reason invalid", { where, reason: a.reason });
    }
    if (a.resumePhase !== "post_roll" && a.resumePhase !== "pre_roll" && a.resumePhase !== "after_mortgage_tick") {
      push("auction.resume-phase", "high", "auction resumePhase invalid", { where, resumePhase: a.resumePhase });
    }
    if (!Array.isArray(a.eligibleOrder) || a.eligibleOrder.length === 0) {
      push("auction.eligible-empty", "high", "auction must have at least one eligible bidder", { where });
    }
    if (new Set(a.eligibleOrder).size !== a.eligibleOrder.length) {
      push("auction.eligible-duplicate", "high", "eligibleOrder contains duplicate ids", { where });
    }
    if (!isInt(a.currentBidderIndex) || a.currentBidderIndex < 0 || a.currentBidderIndex >= a.eligibleOrder.length) {
      push("auction.bidder-index", "high", "currentBidderIndex out of bounds", {
        where,
        index: a.currentBidderIndex,
        length: a.eligibleOrder.length,
      });
    }
    for (const id of a.eligibleOrder) {
      const p = state.players.find((pl) => pl.id === id);
      if (!p) push("auction.eligible-missing", "high", "eligible bidder does not exist", { where, id });
      else if (p.bankrupt) push("auction.eligible-bankrupt", "high", "bankrupt player is still eligible to bid", { where, id });
    }
    for (const id of a.passedPlayerIds) {
      if (!state.players.some((pl) => pl.id === id)) {
        push("auction.passed-missing", "medium", "passedPlayerIds references a missing player", { where, id });
      }
      if (a.eligibleOrder.includes(id)) {
        push("auction.passed-still-eligible", "high", "a passed player is still eligible", { where, id });
      }
    }
    if (new Set(a.passedPlayerIds).size !== a.passedPlayerIds.length) {
      push("auction.passed-duplicate", "low", "passedPlayerIds contains duplicates", { where });
    }
    const openingExpected = getAuctionOpeningBid(company.price, state.rules);
    if (a.openingBid !== openingExpected) {
      push("auction.opening-bid", "high", "openingBid does not match the configured opening ratio", {
        where,
        openingBid: a.openingBid,
        expected: openingExpected,
      });
    }
    if (!isInt(a.currentBid) || a.currentBid < a.openingBid) {
      push("auction.current-bid", "high", "currentBid must be an integer >= openingBid", {
        where,
        currentBid: a.currentBid,
        openingBid: a.openingBid,
      });
    }
    if (a.hasBid !== (a.highestBidderId !== null)) {
      push("auction.has-bid-flag", "high", "hasBid must be true iff highestBidderId is set", {
        where,
        hasBid: a.hasBid,
        highestBidderId: a.highestBidderId,
      });
    }
    if (a.highestBidderId !== null) {
      const hb = state.players.find((pl) => pl.id === a.highestBidderId);
      if (!hb) {
        push("auction.highest-missing", "high", "highestBidderId references a missing player", {
          where,
          highestBidderId: a.highestBidderId,
        });
      } else {
        if (hb.bankrupt) {
          push("auction.highest-bankrupt", "high", "highest bidder is bankrupt while the auction is active", {
            where,
            highestBidderId: hb.id,
          });
        }
        if (!a.eligibleOrder.includes(hb.id)) {
          push("auction.highest-not-eligible", "high", "highest bidder is no longer in eligibleOrder", {
            where,
            highestBidderId: hb.id,
          });
        }
        if (hb.cash < a.currentBid) {
          push("auction.highest-cannot-pay", "high", "highest bidder can no longer cover the current bid", {
            where,
            highestBidderId: hb.id,
            cash: hb.cash,
            currentBid: a.currentBid,
          });
        }
      }
    }
    if (!Array.isArray(a.increments) || a.increments.some((n) => !Number.isInteger(n) || n <= 0)) {
      push("auction.increments", "high", "auction increments must be positive integers", { where });
    } else if (JSON.stringify(a.increments) !== JSON.stringify(state.rules.auctionIncrements)) {
      push("auction.increments-config", "low", "auction increments differ from rules.auctionIncrements", { where });
    }
    if (a.deadlineMs !== null && !isFiniteNum(a.deadlineMs)) {
      push("auction.deadline", "medium", "auction deadline must be null or finite", { where });
    }
    if (a.originPlayerId !== null && !state.players.some((pl) => pl.id === a.originPlayerId)) {
      push("auction.origin-missing", "high", "auction origin references a missing player", {
        where,
        originPlayerId: a.originPlayerId,
      });
    }
    if (options.checkProperty) {
      if (!isAuctionPropertyValid(state, a)) {
        push("auction.property-ineligible", "high", "auction property no longer satisfies the auction reason", {
          where,
          position: a.position,
          reason: a.reason,
          ownerId: state.properties[a.position]?.ownerId ?? null,
          mortgaged: state.properties[a.position]?.mortgaged ?? null,
          originPlayerId: a.originPlayerId,
        });
      }
    }
  };

  const checkParkedQueuedAuctions = (list: readonly AuctionState[], where: string): void => {
    for (const [i, queued] of list.entries()) {
      // Parked entries are dormant: structural checks only (ownership can change while
      // the winner resolves a debt, and the queue is re-validated when it drains).
      validateAuction(queued, `${where}[${i}]`, { checkProperty: false });
    }
  };

  switch (phase.kind) {
    case "pre_roll": {
      if (currentPlayer && currentPlayer.inJail) {
        push("phase.pre-roll-while-jailed", "high", "pre_roll phase with the current player in Jail", {
          playerId: currentPlayer.id,
        });
      }
      break;
    }
    case "jail_turn": {
      if (currentPlayer && !currentPlayer.inJail) {
        push("phase.jail-turn-without-jail", "high", "jail_turn phase with the current player not in Jail", {
          playerId: currentPlayer.id,
        });
      }
      break;
    }
    case "buy_decision": {
      const c = COMPANY_SPACES.find((x) => x.position === phase.position);
      if (!c) {
        push("phase.buy-position", "high", "buy_decision position is not a company", { position: phase.position });
      } else {
        if (phase.price !== c.price) {
          push("phase.buy-price", "high", "buy_decision price does not match the board price", {
            price: phase.price,
            expected: c.price,
          });
        }
        const prop = state.properties[phase.position];
        if (prop && prop.ownerId !== null) {
          push("phase.buy-already-owned", "high", "buy_decision property is already owned", {
            ownerId: prop.ownerId,
          });
        }
      }
      if (phase.playerId !== currentId) {
        push("phase.buy-player", "high", "buy_decision player is not the current player", {
          playerId: phase.playerId,
          currentId,
        });
      }
      const buyer = state.players.find((p) => p.id === phase.playerId);
      if (!buyer || buyer.bankrupt) {
        push("phase.buy-player-active", "high", "buy_decision player is missing or bankrupt", {
          playerId: phase.playerId,
        });
      }
      break;
    }
    case "auction": {
      validateAuction(phase, "phase", { checkProperty: true });
      break;
    }
    case "casino": {
      if (phase.playerId !== currentId) {
        push("phase.casino-player", "high", "casino player is not the current player", {
          playerId: phase.playerId,
          currentId,
        });
      }
      if (!isInt(phase.betAmount) || phase.betAmount !== state.rules.casinoBetAmount) {
        push("phase.casino-bet", "high", "casino betAmount must equal rules.casinoBetAmount", {
          betAmount: phase.betAmount,
          expected: state.rules.casinoBetAmount,
        });
      }
      break;
    }
    case "speed_bus_choice": {
      if (phase.playerId !== currentId) {
        push("phase.bus-player", "high", "speed_bus_choice player is not the current player", {
          playerId: phase.playerId,
          currentId,
        });
      }
      if (
        !isInt(phase.die1) || phase.die1 < 1 || phase.die1 > 6 ||
        !isInt(phase.die2) || phase.die2 < 1 || phase.die2 > 6
      ) {
        push("phase.bus-dice", "high", "speed_bus_choice dice must be 1..6", {
          die1: phase.die1,
          die2: phase.die2,
        });
      }
      break;
    }
    case "speed_triple_choice": {
      if (phase.playerId !== currentId) {
        push("phase.triple-player", "high", "speed_triple_choice player is not the current player", {
          playerId: phase.playerId,
          currentId,
        });
      }
      break;
    }
    case "debt": {
      const debt = phase;
      const debtor = state.players.find((p) => p.id === debt.debtorId);
      if (!debtor) {
        push("phase.debt-debtor", "critical", "debt debtor does not exist", { debtorId: debt.debtorId });
      } else if (debtor.bankrupt) {
        push("phase.debt-debtor-bankrupt", "high", "debt debtor is bankrupt", { debtorId: debt.debtorId });
      }
      if (debt.creditorId !== null) {
        const creditor = state.players.find((p) => p.id === debt.creditorId);
        if (!creditor) {
          push("phase.debt-creditor-missing", "high", "debt creditor does not exist", {
            creditorId: debt.creditorId,
          });
        } else if (creditor.id === debt.debtorId) {
          push("phase.debt-self", "high", "debtor and creditor are the same player", {
            debtorId: debt.debtorId,
            creditorId: debt.creditorId,
          });
        } else if (creditor.bankrupt) {
          push("phase.debt-creditor-bankrupt", "high", "debt creditor is bankrupt", {
            creditorId: debt.creditorId,
          });
        }
      }
      if (!isInt(debt.amountOwed) || debt.amountOwed <= 0) {
        push("phase.debt-amount", "high", "debt amountOwed must be a positive integer", {
          amountOwed: debt.amountOwed,
        });
      }
      if (typeof debt.isRent !== "boolean") {
        push("phase.debt-is-rent", "low", "debt isRent must be boolean");
      }
      if (debt.deadlineMs !== null && !isFiniteNum(debt.deadlineMs)) {
        push("phase.debt-deadline", "medium", "debt deadline must be null or finite");
      }
      const onResolved = debt.onResolved;
      const checkTargets = (targets: unknown, where: string): void => {
        if (!Array.isArray(targets) || targets.some((id) => typeof id !== "string" || !state.players.some((p) => p.id === id))) {
          push("phase.debt-targets", "high", `${where} targets must reference existing players`, { where });
          return;
        }
        if (new Set(targets).size !== targets.length) {
          push("phase.debt-targets-duplicate", "medium", `${where} targets contain duplicates`, { where });
        }
      };
      switch (onResolved.type) {
        case "post_roll": {
          if (currentId !== null && debt.debtorId !== currentId) {
            push("phase.debt-post-roll-debtor", "medium", "post_roll debt should belong to the current player", {
              debtorId: debt.debtorId,
              currentId,
            });
          }
          break;
        }
        case "auction_win": {
          const c = COMPANY_SPACES.find((x) => x.position === onResolved.position);
          if (!c) {
            push("phase.debt-auction-position", "high", "debt.auction_win position is not a company");
          }
          if (
            onResolved.resumePhase !== "post_roll" &&
            onResolved.resumePhase !== "pre_roll" &&
            onResolved.resumePhase !== "after_mortgage_tick"
          ) {
            push("phase.debt-auction-resume", "high", "debt.auction_win resumePhase invalid");
          }
          if (onResolved.reason !== "declined" && onResolved.reason !== "mortgage_expired" && onResolved.reason !== "own_mortgage") {
            push("phase.debt-auction-reason", "high", "debt.auction_win reason invalid");
          }
          if (onResolved.auctionOriginPlayerId !== null && !state.players.some((p) => p.id === onResolved.auctionOriginPlayerId)) {
            push("phase.debt-auction-origin", "medium", "debt.auction_win origin player missing");
          }
          if (debt.creditorId !== null) {
            push("phase.debt-auction-creditor", "medium", "auction_win debt should be owed to the bank", {
              creditorId: debt.creditorId,
            });
          }
          if (onResolved.queuedAuctions) {
            checkParkedQueuedAuctions(onResolved.queuedAuctions, "debt.onResolved.queuedAuctions");
          }
          break;
        }
        case "after_jail_mandatory_fine": {
          const d = onResolved.dice;
          if (
            !d ||
            !isInt(d.die1) || d.die1 < 1 || d.die1 > 6 ||
            !isInt(d.die2) || d.die2 < 1 || d.die2 > 6
          ) {
            push("phase.debt-jail-dice", "high", "debt.after_jail_mandatory_fine dice invalid");
          }
          if (currentId !== null && debt.debtorId !== currentId) {
            push("phase.debt-jail-debtor", "medium", "jail fine debt should belong to the current player", {
              debtorId: debt.debtorId,
              currentId,
            });
          }
          break;
        }
        case "pay_each_remaining": {
          checkTargets(onResolved.remainingTargets, "pay_each_remaining");
          if (!isInt(onResolved.perTargetAmount) || onResolved.perTargetAmount <= 0) {
            push("phase.debt-payeach-amount", "high", "debt.pay_each_remaining amount invalid");
          }
          if (!isInt(onResolved.diceTotal) || onResolved.diceTotal < 0) {
            push("phase.debt-payeach-dice", "medium", "debt.pay_each_remaining diceTotal invalid");
          }
          if (currentId !== null && debt.debtorId !== currentId) {
            push("phase.debt-payeach-debtor", "high", "pay_each_remaining debtor must be the current player", {
              debtorId: debt.debtorId,
              currentId,
            });
          }
          if (debt.creditorId !== null) {
            push("phase.debt-payeach-creditor", "medium", "pay_each_remaining debt should be owed to the bank", {
              creditorId: debt.creditorId,
            });
          }
          break;
        }
        case "collect_remaining": {
          checkTargets(onResolved.remainingTargets, "collect_remaining");
          if (!isInt(onResolved.perTargetAmount) || onResolved.perTargetAmount <= 0) {
            push("phase.debt-collect-amount", "high", "debt.collect_remaining amount invalid");
          }
          if (!isInt(onResolved.diceTotal) || onResolved.diceTotal < 0) {
            push("phase.debt-collect-dice", "medium", "debt.collect_remaining diceTotal invalid");
          }
          const collector = state.players.find((p) => p.id === onResolved.collectorId);
          if (!collector) {
            push("phase.debt-collect-collector", "high", "debt.collect_remaining collector does not exist");
          } else {
            if (collector.bankrupt) {
              push("phase.debt-collect-collector-bankrupt", "high", "collect_remaining collector is bankrupt");
            }
            if (currentId !== null && collector.id !== currentId) {
              push("phase.debt-collect-not-current", "high", "collect_remaining collector must be the current player", {
                collectorId: collector.id,
                currentId,
              });
            }
            if (debt.creditorId !== collector.id) {
              push("phase.debt-collect-creditor", "high", "collect_remaining creditor must be the collector", {
                creditorId: debt.creditorId,
                collectorId: collector.id,
              });
            }
            if (debt.debtorId === collector.id) {
              push("phase.debt-collect-self", "high", "collect_remaining debtor cannot be the collector");
            }
          }
          break;
        }
        default: {
          const unknownType = (onResolved as { type?: unknown }).type;
          push("phase.debt-onresolved", "high", "unknown debt.onResolved type", { type: unknownType });
        }
      }
      break;
    }
    case "post_roll":
      break;
    case "game_over": {
      const active = state.players.filter((p) => !p.bankrupt);
      if (state.rules.teamMode) {
        const aliveTeams = new Set(active.map((p) => p.team));
        if (aliveTeams.size !== 1) {
          push("phase.game-over-team-teams", "high", "game_over in 2v2 must leave exactly one team alive", {
            aliveTeams: [...aliveTeams],
          });
        }
        if (phase.winningTeam === null) {
          push("phase.game-over-team-winner", "high", "team game_over must set winningTeam");
        } else {
          if (active.some((p) => p.team !== phase.winningTeam)) {
            push("phase.game-over-team-active", "high", "an active player belongs to the losing team", {
              winningTeam: phase.winningTeam,
            });
          }
          const expectedWinnerIds = state.players.filter((p) => p.team === phase.winningTeam).map((p) => p.id);
          if (JSON.stringify([...phase.winnerIds].sort()) !== JSON.stringify([...expectedWinnerIds].sort())) {
            push("phase.game-over-team-winner-ids", "medium", "winnerIds must be exactly the winning team", {
              winnerIds: phase.winnerIds,
              expectedWinnerIds,
            });
          }
        }
      } else {
        if (phase.winningTeam !== null) {
          push("phase.game-over-team-should-be-null", "medium", "non-team game_over must set winningTeam null");
        }
        if (active.length === 1) {
          if (phase.winnerIds.length !== 1 || phase.winnerIds[0] !== active[0]!.id) {
            push("phase.game-over-winner", "high", "winnerIds must be the single remaining active player", {
              winnerIds: phase.winnerIds,
              active: active.map((p) => p.id),
            });
          }
        } else if (active.length === 0) {
          if (phase.winnerIds.length !== 0) {
            push("phase.game-over-draw", "medium", "all-bankrupt draw must have empty winnerIds", {
              winnerIds: phase.winnerIds,
            });
          }
        } else {
          push("phase.game-over-active", "high", "game_over declared with more than one active player", {
            active: active.map((p) => p.id),
          });
        }
      }
      for (const id of phase.winnerIds) {
        if (!state.players.some((p) => p.id === id)) {
          push("phase.game-over-winner-missing", "high", "winnerIds references a missing player", { id });
        }
      }
      if (state.paused || state.pausedAtMs !== null) {
        push("phase.game-over-paused", "medium", "game ended while pause state was still set");
      }
      if (state.pauseVote !== null) {
        push("phase.game-over-pause-vote", "medium", "game ended with a pause vote still pending");
      }
      if (state.resumeConfirmations.length > 0) {
        push("phase.game-over-resume-confirmations", "medium", "game ended with resume confirmations pending");
      }
      if (state.auctionQueue.length > 0) {
        push("phase.game-over-auction-queue", "medium", "game ended with queued auctions still pending", {
          queue: state.auctionQueue.length,
        });
      }
      if (state.pendingM1PlayerId !== null) {
        push("phase.game-over-pending-m1", "medium", "game ended with a pending Mr. Monopoly move");
      }
      if (state.extraTurnGranted) {
        push("phase.game-over-extra-turn", "medium", "game ended with an extra turn still granted");
      }
      if (state.turnTimeoutCharged) {
        push("phase.game-over-timeout-flag", "medium", "game ended with the timeout flag still set");
      }
      if (state.pendingTrades.length > 0) {
        push("phase.game-over-pending-trades", "medium", "game ended with pending trade offers", {
          trades: state.pendingTrades.map((t) => t.id),
        });
      }
      break;
    }
    default: {
      push("phase.unknown", "critical", "unknown phase kind", {
        kind: (phase as { kind?: unknown }).kind,
      });
    }
  }

  // -------------------------------------------------------------------------
  // Auction queue (active auction phase only; parked queues live in debt)
  // -------------------------------------------------------------------------
  if (state.auctionQueue.length > 0 && state.phase.kind !== "auction") {
    push("state.auction-queue-needs-auction-phase", "high", "auctionQueue is non-empty while phase is not auction", {
      phase: state.phase.kind,
      queue: state.auctionQueue.map((a) => ({ position: a.position, reason: a.reason })),
    });
  }
  const queuedPositions = new Set<number>();
  for (const [i, a] of state.auctionQueue.entries()) {
    validateAuction(a, `queue[${i}]`, { checkProperty: true });
    if (a.hasBid || a.highestBidderId !== null || a.currentBid !== a.openingBid || a.passedPlayerIds.length > 0) {
      push("auction.queue-pristine", "medium", "a queued auction should still be pristine", {
        where: `queue[${i}]`,
        hasBid: a.hasBid,
        highestBidderId: a.highestBidderId,
        currentBid: a.currentBid,
        openingBid: a.openingBid,
      });
    }
    if (queuedPositions.has(a.position) || (state.phase.kind === "auction" && state.phase.position === a.position)) {
      push("state.auction-duplicate-position", "medium", "same property is queued/auctioned twice", {
        position: a.position,
      });
    }
    queuedPositions.add(a.position);
  }

  return sortViolations(out);
}

/**
 * Checks invariants that relate two consecutive states (after one action). This
 * catches counter regressions, resurrection, and cross-player M1 assignment that
 * a single-state check cannot see.
 */
export function checkTransition(prev: GameState, next: GameState): Violation[] {
  const out: Violation[] = [];
  const push = (id: string, severity: Severity, message: string, detail?: Record<string, unknown>): void => {
    const v: Violation = { id, severity, message };
    if (detail !== undefined) v.detail = detail;
    out.push(v);
  };

  if (next.round < prev.round) {
    push("transition.round-decreased", "critical", "round decreased", { from: prev.round, to: next.round });
  }
  if (next.round > prev.round + 1) {
    push("transition.round-jumped", "high", "round jumped by more than one", { from: prev.round, to: next.round });
  }
  if (next.nextEventSeq < prev.nextEventSeq) {
    push("transition.next-event-seq-decreased", "critical", "nextEventSeq decreased");
  }
  if (next.nextTradeSeq < prev.nextTradeSeq) {
    push("transition.next-trade-seq-decreased", "critical", "nextTradeSeq decreased");
  }
  if (next.players.length !== prev.players.length) {
    push("transition.player-count", "critical", "player count changed");
  }
  if (next.elapsedActiveMs < prev.elapsedActiveMs) {
    push("transition.elapsed-active-decreased", "high", "elapsedActiveMs decreased", {
      from: prev.elapsedActiveMs,
      to: next.elapsedActiveMs,
    });
  }
  for (const p of prev.players) {
    const after = next.players.find((q) => q.id === p.id);
    if (!after) continue;
    if (p.bankrupt && !after.bankrupt) {
      push("transition.bankrupt-resurrected", "critical", "a bankrupt player became active again", {
        playerId: p.id,
      });
    }
    if (p.bankrupt && after.cash !== 0) {
      push("transition.bankrupt-gained-cash", "critical", "a bankrupt player gained cash", {
        playerId: p.id,
        cash: after.cash,
      });
    }
    if (p.eliminatedOrder !== null && after.eliminatedOrder !== p.eliminatedOrder) {
      push("transition.eliminated-order-changed", "high", "eliminatedOrder changed", {
        playerId: p.id,
        before: p.eliminatedOrder,
        after: after.eliminatedOrder,
      });
    }
  }
  const prevCurrentId = prev.players[prev.currentPlayerIndex]?.id ?? null;
  const nextCurrentId = next.players[next.currentPlayerIndex]?.id ?? null;
  const sameTurn =
    prevCurrentId === nextCurrentId &&
    prev.turnStartedAtMs === next.turnStartedAtMs &&
    !prev.paused &&
    !next.paused;

  // One timeout strike per missed turn: once charged, the count may not increase
  // again while the same turn is still running (it may drop to 0 on a roll).
  if (sameTurn && prev.turnTimeoutCharged) {
    const before = prev.players[prev.currentPlayerIndex]?.consecutiveTimeouts ?? 0;
    const after = next.players[next.currentPlayerIndex]?.consecutiveTimeouts ?? 0;
    if (after > before) {
      push("transition.double-timeout-strike", "high", "the same turn was charged more than one timeout strike", {
        playerId: nextCurrentId,
        before,
        after,
      });
    }
  }

  // Mr. Monopoly's pending move can only be assigned to the player who rolled the
  // M1 face, never to another player.
  if (
    next.pendingM1PlayerId !== null &&
    next.pendingM1PlayerId !== prev.pendingM1PlayerId &&
    next.pendingM1PlayerId !== prevCurrentId
  ) {
    push("transition.m1-assigned-to-other-player", "high", "pending Mr. Monopoly move was assigned to a non-roller", {
      pendingM1PlayerId: next.pendingM1PlayerId,
      prevCurrentId,
    });
  }

  // Pause bookkeeping: elapsed active time is frozen while paused, and resuming
  // clears the pause marker without crediting paused time.
  if (prev.paused && next.paused) {
    if (next.elapsedActiveMs !== prev.elapsedActiveMs) {
      push("transition.elapsed-while-paused", "medium", "elapsedActiveMs changed while paused", {
        before: prev.elapsedActiveMs,
        after: next.elapsedActiveMs,
      });
    }
  }
  if (prev.paused && !next.paused) {
    if (next.elapsedActiveMs !== prev.elapsedActiveMs) {
      push("transition.resume-credits-paused-time", "medium", "resuming must not add paused time to elapsedActiveMs", {
        before: prev.elapsedActiveMs,
        after: next.elapsedActiveMs,
      });
    }
    if (next.pausedAtMs !== null) {
      push("transition.resume-clears-paused-at", "medium", "resuming must clear pausedAtMs");
    }
  }
  if (!prev.paused && next.paused && next.pausedAtMs === null) {
    push("transition.pause-sets-timestamp", "high", "pausing must record pausedAtMs");
  }

  return out;
}

/**
 * Verifies the event-sequence counter contract for one action: every returned
 * event has a contiguous seq starting at `prevNextEventSeq`, and the state
 * counter advanced by exactly the number of emitted events.
 */
export function checkEventAccounting(
  prevNextEventSeq: number,
  events: readonly { seq: number }[],
  nextNextEventSeq: number,
): Violation[] {
  const out: Violation[] = [];
  for (let i = 0; i < events.length; i++) {
    const expected = prevNextEventSeq + i;
    if (events[i]!.seq !== expected) {
      out.push({
        id: "events.seq-contiguous",
        severity: "high",
        message: "action event seq numbers must be contiguous from the previous counter",
        detail: { index: i, expected, actual: events[i]!.seq },
      });
      break;
    }
  }
  if (nextNextEventSeq !== prevNextEventSeq + events.length) {
    out.push({
      id: "events.counter-advanced-exactly",
      severity: "high",
      message: "nextEventSeq must advance by exactly the number of emitted events",
      detail: { before: prevNextEventSeq, emitted: events.length, after: nextNextEventSeq },
    });
  }
  return out;
}

/** Convenience for tests: returns a compact description or null when clean. */
export function invariantFailure(state: GameState, label = ""): string | null {
  const violations = checkInvariants(state);
  if (violations.length === 0) return null;
  return `${label ? `${label}: ` : ""}${violations.length} invariant violation(s):\n${formatViolations(violations)}`;
}

/** Type-level helper for exhaustive phase handling in tests. */
export function phaseOf(state: GameState): TurnPhase {
  return state.phase;
}
