import {
  advanceBy,
  advanceTo,
  BOARD_SIZE,
  COMPANY_SPACES,
  createInitialProperties,
  findNextPosition,
  getCompany,
  getSpace,
  getUnmortgageCost,
  groupHasBuildings,
  groupHasMortgage,
  ownsFullGroup,
  POSITION_CASINO,
  POSITION_GO,
  POSITION_JAIL,
  PROPERTY_GROUPS,
  calculateRent,
} from "./board.js";
import { CHANCE_CARDS, createChanceDeck, drawChanceCard, returnJailCardToDiscard } from "./chance.js";
import {
  applyRentTax,
  calculateRepairsCost,
  evaluateTradeBalance,
  getActiveElapsedMinutes,
  getActiveElapsedMs,
  getRentTaxRate,
  isSalaryActive,
} from "./economy.js";
import { emitEvent } from "./events.js";
import {
  areTeammates,
  arrangeTeamSeats,
  cancelAllTrades,
  chargePayment,
  checkVictory,
  executeBankruptcy,
  fail,
  getActivePlayers,
  getCurrentPlayer,
  getPlayer,
  isAuctionPropertyValid,
  ok,
  pruneQueuedAuctionsForPlayer,
  unpauseGame,
} from "./helpers.js";
import { createRulesConfig, getAuctionOpeningBid, type CustomRulesOverrides } from "./modes.js";
import { defaultRng, randomInt, shuffle, type Rng } from "./rng.js";
import type {
  ActionResult,
  AuctionState,
  DebtState,
  DiceRoll,
  GameEvent,
  GameMode,
  GameState,
  PlayerCreateInput,
  PlayerState,
  SpeedDieFace,
  TradeOfferSide,
} from "./types.js";

const SPEED_DIE_FACES: readonly SpeedDieFace[] = ["1", "2", "3", "bus", "bus", "m1"];

/** Current time on the game's timer clock (frozen at pausedAtMs while paused). */
function timerNow(state: GameState, nowMs: number): number {
  return state.paused && state.pausedAtMs !== null ? Math.min(nowMs, state.pausedAtMs) : nowMs;
}

/**
 * True while the turn clock must not run: during an auction, during debt resolution,
 * or while a pause vote is open. Suspension is tracked as one interval so overlapping
 * reasons (for example a vote that starts during an auction) are never double-counted.
 */
function isTurnClockSuspended(state: GameState): boolean {
  return state.phase.kind === "auction" || state.phase.kind === "debt" || state.pauseVote !== null;
}

/**
 * Suspends the turn timer while `isTurnClockSuspended` holds, and shifts `turnStartedAtMs`
 * by the suspended duration when the clock starts running again. When a new turn starts
 * mid-suspension, `advanceToNextTurn` resets the interval and calls this immediately so the
 * new turn is only credited for time from its own start.
 */
function updateTurnTimerSuspension(state: GameState, nowMs: number): void {
  if (state.phase.kind === "game_over") {
    state.turnTimerSuspendedAtMs = null;
    return;
  }
  if (isTurnClockSuspended(state)) {
    if (state.turnTimerSuspendedAtMs === null) {
      state.turnTimerSuspendedAtMs = timerNow(state, nowMs);
    }
    return;
  }
  if (state.turnTimerSuspendedAtMs !== null) {
    state.turnStartedAtMs += Math.max(0, timerNow(state, nowMs) - state.turnTimerSuspendedAtMs);
    state.turnTimerSuspendedAtMs = null;
  }
}

/** True for an integer board space position (0..39). */
function isValidBoardPosition(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < BOARD_SIZE;
}

export interface CreateGameOptions {
  id: string;
  mode: GameMode;
  players: readonly PlayerCreateInput[];
  customRules?: CustomRulesOverrides;
  nowMs?: number;
  rng?: Rng;
}

/**
 * Creates a brand-new Monopolymon game state for any supported mode.
 */
export function createGame(options: CreateGameOptions): GameState {
  const rng = options.rng ?? defaultRng;
  const nowMs = options.nowMs ?? Date.now();
  const rules = createRulesConfig(options.mode, options.customRules);

  if (options.players.length < rules.minPlayers || options.players.length > rules.maxPlayers) {
    throw new Error(
      `Mode "${rules.mode}" requires ${rules.minPlayers}-${rules.maxPlayers} players (got ${options.players.length}).`,
    );
  }

  const orderedInputs: Array<Omit<PlayerCreateInput, "team"> & { team: 0 | 1 | null }> = rules.teamMode
    ? arrangeTeamSeats(options.players)
    : options.players.map((p) => ({ ...p, team: null }));

  const ids = new Set<string>();
  const players: PlayerState[] = orderedInputs.map((input) => {
    if (ids.has(input.id)) {
      throw new Error(`Duplicate player id: ${input.id}`);
    }
    ids.add(input.id);
    return {
      id: input.id,
      name: input.name,
      isBot: input.isBot ?? false,
      botDifficulty: input.isBot ? (input.botDifficulty ?? "normal") : null,
      team: input.team,
      cash: rules.startingCash,
      position: POSITION_GO,
      inJail: false,
      jailAttempts: 0,
      getOutOfJailFreeCards: 0,
      bankrupt: false,
      eliminatedOrder: null,
      consecutiveDoubles: 0,
      consecutiveTimeouts: 0,
      tradesProposedThisTurn: 0,
      builtGroupsThisTurn: [],
      soldBuildingThisTurn: false,
    };
  });

  const properties = createInitialProperties();

  // Showdown deals all 28 properties evenly among the 3 players before round 1
  if (rules.dealBoardAtStart) {
    const shuffledCompanies = shuffle(
      COMPANY_SPACES.map((c) => c.position),
      rng,
    );
    shuffledCompanies.forEach((pos, idx) => {
      const owner = players[idx % players.length]!;
      properties[pos]!.ownerId = owner.id;
    });
  }

  const state: GameState = {
    id: options.id,
    rules,
    players,
    properties,
    currentPlayerIndex: 0,
    round: 1,
    phase: { kind: "pre_roll" },
    extraTurnGranted: false,
    lastRoll: null,
    casinoJackpot: 0,
    chanceDeck: createChanceDeck(rules.fieldDestructionCard, rng),
    chanceDiscard: [],
    pendingTrades: [],
    pauseVote: null,
    paused: false,
    resumeConfirmations: [],
    elapsedActiveMs: 0,
    clockStartedAtMs: nowMs,
    turnStartedAtMs: nowMs,
    turnTimerSuspendedAtMs: null,
    pausedAtMs: null,
    createdAtMs: nowMs,
    nextTradeSeq: 1,
    nextEventSeq: 1,
    auctionQueue: [],
    pendingM1PlayerId: null,
    turnTimeoutCharged: false,
  };

  emitEvent(
    state,
    nowMs,
    "game_started",
    `Game started (${rules.mode.toUpperCase()}) with ${players.map((p) => p.name).join(", ")}. Starting cash: $${rules.startingCash.toLocaleString()}.`,
  );
  if (rules.dealBoardAtStart) {
    emitEvent(state, nowMs, "info", "All 28 companies have been dealt out among the 3 players!");
  }
  emitEvent(state, nowMs, "turn_started", `${players[0]!.name}'s turn (Round 1).`, players[0]!.id);

  return state;
}

/** True if the Speed Die is active for the current round. */
export function isSpeedDieActive(state: GameState): boolean {
  return state.rules.speedDieEnabled && state.round >= state.rules.speedDieJoinRound;
}

/** Rolls 2d6 plus optional Speed Die. */
export function rollDiceValues(useSpeedDie: boolean, rng: Rng): DiceRoll {
  const die1 = randomInt(rng, 1, 6);
  const die2 = randomInt(rng, 1, 6);
  const speedDie: SpeedDieFace | null = useSpeedDie
    ? SPEED_DIE_FACES[randomInt(rng, 0, SPEED_DIE_FACES.length - 1)]!
    : null;

  const isSpeedNumeric = speedDie === "1" || speedDie === "2" || speedDie === "3";
  const speedNum = isSpeedNumeric ? Number(speedDie) : 0;
  const isTriple = isSpeedNumeric && die1 === die2 && die2 === speedNum;
  // monopoly-game.io rule: triples do NOT count as doubles
  const isDoubles = die1 === die2 && !isTriple;

  return {
    die1,
    die2,
    speedDie,
    isDoubles,
    isTriple,
    total: die1 + die2 + speedNum,
  };
}

function ensureNotPausedOrOver(state: GameState): string | null {
  if (state.phase.kind === "game_over") return "The game is already over.";
  if (state.paused) return "The game is currently paused.";
  return null;
}

function sendToJail(
  state: GameState,
  player: PlayerState,
  reason: string,
  nowMs: number,
  events: GameEvent[],
): void {
  player.position = POSITION_JAIL;
  player.inJail = true;
  player.jailAttempts = 0;
  player.consecutiveDoubles = 0;
  state.extraTurnGranted = false;
  if (state.pendingM1PlayerId === player.id) state.pendingM1PlayerId = null;
  state.phase = { kind: "post_roll" };
  events.push(
    emitEvent(state, nowMs, "sent_to_jail", `${player.name} was sent to Jail (${reason}).`, player.id, {
      reason,
    }),
  );
}

function creditGoSalary(
  state: GameState,
  player: PlayerState,
  landedExactly: boolean,
  nowMs: number,
  events: GameEvent[],
): void {
  if (!isSalaryActive(state, nowMs)) return;

  player.cash += state.rules.goSalary;
  if (landedExactly) {
    player.cash += state.rules.goLandingBonus;
    events.push(
      emitEvent(
        state,
        nowMs,
        "landed_on_go",
        `${player.name} landed on GO and collected $${state.rules.goSalary.toLocaleString()} salary + $${state.rules.goLandingBonus.toLocaleString()} bonus!`,
        player.id,
        { salary: state.rules.goSalary, bonus: state.rules.goLandingBonus },
      ),
    );
  } else {
    events.push(
      emitEvent(
        state,
        nowMs,
        "passed_go",
        `${player.name} passed GO and collected $${state.rules.goSalary.toLocaleString()} salary.`,
        player.id,
        { salary: state.rules.goSalary },
      ),
    );
  }
}

/** Moves player to a position, grants GO salary if applicable, and resolves landing effects. */
function moveAndResolve(
  state: GameState,
  player: PlayerState,
  newPos: number,
  passedGo: boolean,
  diceTotal: number,
  nowMs: number,
  rng: Rng,
  events: GameEvent[],
  depth = 0,
): void {
  const fromPos = player.position;
  player.position = ((newPos % BOARD_SIZE) + BOARD_SIZE) % BOARD_SIZE;

  const landedOnGo = player.position === POSITION_GO;
  if (passedGo || (landedOnGo && fromPos !== POSITION_GO)) {
    creditGoSalary(state, player, landedOnGo, nowMs, events);
  }

  const space = getSpace(player.position);
  events.push(
    emitEvent(
      state,
      nowMs,
      "player_moved",
      `${player.name} moved to ${space.name} (#${space.position}).`,
      player.id,
      { from: fromPos, to: space.position },
    ),
  );

  resolveCurrentSpace(state, player, diceTotal, nowMs, rng, events, depth);
}

/** Resolves whatever happens on the square the player is currently standing on. */
function resolveCurrentSpace(
  state: GameState,
  player: PlayerState,
  diceTotal: number,
  nowMs: number,
  rng: Rng,
  events: GameEvent[],
  depth = 0,
): void {
  if (depth > 8) {
    // Safety guard against hypothetical infinite Chance chains
    state.phase = { kind: "post_roll" };
    return;
  }

  const space = getSpace(player.position);

  switch (space.kind) {
    case "go":
    case "jail":
      finishLandingOrRunM1(state, player, diceTotal, nowMs, rng, events, depth);
      return;

    case "go_to_jail":
      sendToJail(state, player, "landed on Go To Jail", nowMs, events);
      return;

    case "casino":
      if (state.pendingM1PlayerId === player.id) state.pendingM1PlayerId = null;
      state.phase = {
        kind: "casino",
        playerId: player.id,
        betAmount: state.rules.casinoBetAmount,
      };
      return;

    case "tax": {
      const paid = chargePayment(
        state,
        player,
        null,
        space.amount,
        space.name,
        false,
        nowMs,
        events,
        { type: "post_roll" },
      );
      if (paid) {
        finishLandingOrRunM1(state, player, diceTotal, nowMs, rng, events, depth);
      }
      return;
    }

    case "chance": {
      const cardId = drawChanceCard(state, rng);
      const card = CHANCE_CARDS[cardId];
      events.push(
        emitEvent(
          state,
          nowMs,
          "chance_drawn",
          `${player.name} drew Chance: ${card.title} — ${card.description}`,
          player.id,
          { cardId, position: space.position },
        ),
      );
      resolveChanceCard(state, player, cardId, diceTotal, nowMs, rng, events, depth);
      return;
    }

    case "company": {
      const prop = state.properties[space.position]!;
      if (prop.ownerId === null) {
        state.phase = {
          kind: "buy_decision",
          playerId: player.id,
          position: space.position,
          price: space.price,
        };
        return;
      }

      if (prop.ownerId === player.id) {
        finishLandingOrRunM1(state, player, diceTotal, nowMs, rng, events, depth);
        return;
      }

      const owner = getPlayer(state, prop.ownerId);
      if (!owner || owner.bankrupt) {
        finishLandingOrRunM1(state, player, diceTotal, nowMs, rng, events, depth);
        return;
      }

      // 2v2 rule: teammates never pay each other rent
      if (areTeammates(state, player.id, owner.id)) {
        events.push(
          emitEvent(
            state,
            nowMs,
            "rent_skipped_teammate",
            `${player.name} landed on teammate ${owner.name}'s ${space.name} — no rent charged.`,
            player.id,
            { position: space.position, ownerId: owner.id },
          ),
        );
        finishLandingOrRunM1(state, player, diceTotal, nowMs, rng, events, depth);
        return;
      }

      // monopoly-game.io rule: mortgaged properties collect no rent
      if (prop.mortgaged) {
        events.push(
          emitEvent(
            state,
            nowMs,
            "rent_skipped_mortgaged",
            `${space.name} is mortgaged — ${player.name} pays no rent to ${owner.name}.`,
            player.id,
            { position: space.position, ownerId: owner.id },
          ),
        );
        finishLandingOrRunM1(state, player, diceTotal, nowMs, rng, events, depth);
        return;
      }

      // monopoly-game.io rule: jailed owners collect NO rent
      if (owner.inJail) {
        events.push(
          emitEvent(
            state,
            nowMs,
            "rent_skipped_jail",
            `${owner.name} is in Jail — ${player.name} pays no rent for ${space.name}.`,
            player.id,
            { position: space.position, ownerId: owner.id },
          ),
        );
        finishLandingOrRunM1(state, player, diceTotal, nowMs, rng, events, depth);
        return;
      }

      const rent = calculateRent(space.position, state.properties, diceTotal);
      const paid = chargePayment(
        state,
        player,
        owner,
        rent,
        space.name,
        true,
        nowMs,
        events,
        { type: "post_roll" },
      );
      if (paid) {
        finishLandingOrRunM1(state, player, diceTotal, nowMs, rng, events, depth);
      }
      return;
    }
  }
}

/** Handles Speed Die M1 (Mr. Monopoly) bonus move after the initial landing resolves. */
function finishLandingOrRunM1(
  state: GameState,
  player: PlayerState,
  diceTotal: number,
  nowMs: number,
  rng: Rng,
  events: GameEvent[],
  depth: number,
): void {
  if (state.phase.kind === "game_over") {
    if (state.pendingM1PlayerId === player.id) state.pendingM1PlayerId = null;
    return;
  }
  if (player.bankrupt) {
    if (state.pendingM1PlayerId === player.id) state.pendingM1PlayerId = null;
    state.phase = { kind: "post_roll" };
    return;
  }

  if (state.pendingM1PlayerId === player.id) {
    state.pendingM1PlayerId = null;
    // Nearest unowned company first; otherwise nearest opponent-owned company
    const nextUnowned = findNextPosition(player.position, (pos) => {
      const sp = getSpace(pos);
      return sp.kind === "company" && state.properties[pos]?.ownerId === null;
    });
    const hasUnowned =
      getSpace(nextUnowned.position).kind === "company" &&
      state.properties[nextUnowned.position]?.ownerId === null;

    if (hasUnowned) {
      events.push(
        emitEvent(
          state,
          nowMs,
          "info",
          `Speed Die (M1): ${player.name} advances to the nearest unowned company!`,
          player.id,
        ),
      );
      moveAndResolve(
        state,
        player,
        nextUnowned.position,
        nextUnowned.passedGo,
        diceTotal,
        nowMs,
        rng,
        events,
        depth + 1,
      );
      return;
    }

    const nextOpponent = findNextPosition(player.position, (pos) => {
      const sp = getSpace(pos);
      if (sp.kind !== "company") return false;
      const ownerId = state.properties[pos]?.ownerId;
      return ownerId !== null && ownerId !== undefined && ownerId !== player.id;
    });
    const sp = getSpace(nextOpponent.position);
    const ownerId = state.properties[nextOpponent.position]?.ownerId;
    if (sp.kind === "company" && ownerId && ownerId !== player.id) {
      events.push(
        emitEvent(
          state,
          nowMs,
          "info",
          `Speed Die (M1): ${player.name} advances to the nearest opponent-owned company!`,
          player.id,
        ),
      );
      moveAndResolve(
        state,
        player,
        nextOpponent.position,
        nextOpponent.passedGo,
        diceTotal,
        nowMs,
        rng,
        events,
        depth + 1,
      );
      return;
    }
  }

  state.phase = { kind: "post_roll" };
}

/** Pays a sequence of active opponents (e.g. Pay Each Player Chance card). */
function payEachOpponent(
  state: GameState,
  payer: PlayerState,
  targets: string[],
  perTargetAmount: number,
  source: string,
  diceTotal: number,
  nowMs: number,
  rng: Rng,
  events: GameEvent[],
  depth: number,
): void {
  const queue = targets.slice();
  while (queue.length > 0) {
    const targetId = queue.shift()!;
    const target = getPlayer(state, targetId);
    if (!target || target.bankrupt || target.id === payer.id) continue;

    // monopoly-game.io: if payer cannot cover the entire bill, enter debt for the full remaining amount
    const remainingTargets = [
      targetId,
      ...queue.filter((id) => {
        const p = getPlayer(state, id);
        return p !== undefined && !p.bankrupt && p.id !== payer.id;
      }),
    ];
    const remainingTotal = perTargetAmount * remainingTargets.length;

    if (payer.cash < remainingTotal) {
      chargePayment(
        state,
        payer,
        null,
        remainingTotal,
        source,
        false,
        nowMs,
        events,
        {
          type: "pay_each_remaining",
          remainingTargets,
          perTargetAmount,
          source,
          diceTotal,
        },
      );
      return;
    }

    payer.cash -= perTargetAmount;
    target.cash += perTargetAmount;
    events.push(
      emitEvent(
        state,
        nowMs,
        "info",
        `${payer.name} paid $${perTargetAmount.toLocaleString()} to ${target.name} (${source}).`,
        payer.id,
        { targetId: target.id, amount: perTargetAmount },
      ),
    );
  }
  finishLandingOrRunM1(state, payer, diceTotal, nowMs, rng, events, depth);
}

/** Collects a fixed amount from every active opponent sequentially (collect_from_each / birthday). */
function collectFromOpponents(
  state: GameState,
  collector: PlayerState,
  targets: string[],
  perTargetAmount: number,
  source: string,
  diceTotal: number,
  nowMs: number,
  rng: Rng,
  events: GameEvent[],
  depth: number,
): void {
  const queue = targets.slice();
  while (queue.length > 0) {
    const targetId = queue.shift()!;
    if (targetId === collector.id) continue;
    const target = getPlayer(state, targetId);
    if (!target || target.bankrupt) continue;

    const partial = Math.min(target.cash, perTargetAmount);
    if (partial > 0) {
      target.cash -= partial;
      collector.cash += partial;
      events.push(
        emitEvent(
          state,
          nowMs,
          "info",
          `${target.name} paid $${partial.toLocaleString()} to ${collector.name} (${source}).`,
          target.id,
          { targetId: target.id, collectorId: collector.id, amount: partial },
        ),
      );
    }

    const shortfall = perTargetAmount - partial;
    if (shortfall > 0) {
      const remainingTargets = queue.filter((id) => {
        const p = getPlayer(state, id);
        return p !== undefined && !p.bankrupt && p.id !== collector.id;
      });
      const phaseBefore = state.phase;
      const paid = chargePayment(
        state,
        target,
        collector,
        shortfall,
        source,
        false,
        nowMs,
        events,
        {
          type: "collect_remaining",
          remainingTargets,
          perTargetAmount,
          source,
          collectorId: collector.id,
          diceTotal,
        },
      );
      // A newly opened debt pauses this queue; the outer debt phase staying active does not.
      if (state.phase !== phaseBefore && state.phase.kind === "debt") return;
      if (paid) {
        events.push(
          emitEvent(
            state,
            nowMs,
            "info",
            `${target.name} paid $${shortfall.toLocaleString()} to ${collector.name} (${source}).`,
            target.id,
            { targetId: target.id, collectorId: collector.id, amount: shortfall },
          ),
        );
      }
    }
  }
  finishLandingOrRunM1(state, collector, diceTotal, nowMs, rng, events, depth);
}

function resolveChanceCard(
  state: GameState,
  player: PlayerState,
  cardId: ReturnType<typeof drawChanceCard>,
  diceTotal: number,
  nowMs: number,
  rng: Rng,
  events: GameEvent[],
  depth: number,
): void {
  switch (cardId) {
    case "advance_to_go":
      moveAndResolve(state, player, POSITION_GO, true, diceTotal, nowMs, rng, events, depth + 1);
      return;

    case "go_to_jail":
      sendToJail(state, player, "Chance card", nowMs, events);
      return;

    case "income_tax": {
      const paid = chargePayment(
        state,
        player,
        null,
        1000,
        "Chance: Income Tax",
        false,
        nowMs,
        events,
        { type: "post_roll" },
      );
      if (paid) finishLandingOrRunM1(state, player, diceTotal, nowMs, rng, events, depth);
      return;
    }

    case "bank_dividend":
    case "investment_matures":
      player.cash += 1500;
      finishLandingOrRunM1(state, player, diceTotal, nowMs, rng, events, depth);
      return;

    case "bank_bonus":
      player.cash += 2000;
      finishLandingOrRunM1(state, player, diceTotal, nowMs, rng, events, depth);
      return;

    case "bank_error":
      player.cash += 1000;
      finishLandingOrRunM1(state, player, diceTotal, nowMs, rng, events, depth);
      return;

    case "pay_each_player": {
      const opponents = getActivePlayers(state)
        .filter((p) => p.id !== player.id)
        .map((p) => p.id);
      payEachOpponent(
        state,
        player,
        opponents,
        500,
        "Chance: Pay Each Player",
        diceTotal,
        nowMs,
        rng,
        events,
        depth,
      );
      return;
    }

    case "collect_from_each":
    case "birthday": {
      const opponents = getActivePlayers(state)
        .filter((p) => p.id !== player.id)
        .map((p) => p.id);
      collectFromOpponents(
        state,
        player,
        opponents,
        500,
        `Chance: ${CHANCE_CARDS[cardId].title}`,
        diceTotal,
        nowMs,
        rng,
        events,
        depth,
      );
      return;
    }

    case "nearest_finance": {
      const target = findNextPosition(
        player.position,
        (pos) => getSpace(pos).kind === "company" && getCompany(pos).group === "finance",
      );
      moveAndResolve(state, player, target.position, target.passedGo, diceTotal, nowMs, rng, events, depth + 1);
      return;
    }

    case "nearest_industry": {
      const target = findNextPosition(
        player.position,
        (pos) => getSpace(pos).kind === "company" && getCompany(pos).group === "industry",
      );
      moveAndResolve(state, player, target.position, target.passedGo, diceTotal, nowMs, rng, events, depth + 1);
      return;
    }

    case "go_back_3": {
      const backPos = ((player.position - 3) % BOARD_SIZE + BOARD_SIZE) % BOARD_SIZE;
      // Moving backwards never collects GO salary
      moveAndResolve(state, player, backPos, false, diceTotal, nowMs, rng, events, depth + 1);
      return;
    }

    case "building_repairs": {
      const cost = calculateRepairsCost(player.id, state.properties, 250, 1000);
      if (cost.total === 0) {
        finishLandingOrRunM1(state, player, diceTotal, nowMs, rng, events, depth);
        return;
      }
      const paid = chargePayment(
        state,
        player,
        null,
        cost.total,
        `Chance: Building Repairs (${cost.branches} branches, ${cost.corporations} corps)`,
        false,
        nowMs,
        events,
        { type: "post_roll" },
      );
      if (paid) finishLandingOrRunM1(state, player, diceTotal, nowMs, rng, events, depth);
      return;
    }

    case "street_repairs": {
      const cost = calculateRepairsCost(player.id, state.properties, 400, 1150);
      if (cost.total === 0) {
        finishLandingOrRunM1(state, player, diceTotal, nowMs, rng, events, depth);
        return;
      }
      const paid = chargePayment(
        state,
        player,
        null,
        cost.total,
        `Chance: Street Repairs (${cost.branches} branches, ${cost.corporations} corps)`,
        false,
        nowMs,
        events,
        { type: "post_roll" },
      );
      if (paid) finishLandingOrRunM1(state, player, diceTotal, nowMs, rng, events, depth);
      return;
    }

    case "get_out_of_jail_free":
      player.getOutOfJailFreeCards += 1;
      finishLandingOrRunM1(state, player, diceTotal, nowMs, rng, events, depth);
      return;

    case "advance_to_tesla": {
      const target = advanceTo(player.position, 31);
      moveAndResolve(state, player, target.position, target.passedGo, diceTotal, nowMs, rng, events, depth + 1);
      return;
    }

    case "casino_trip": {
      const target = advanceTo(player.position, POSITION_CASINO);
      moveAndResolve(state, player, target.position, target.passedGo, diceTotal, nowMs, rng, events, depth + 1);
      return;
    }

    case "advance_to_amazon": {
      const target = advanceTo(player.position, 26);
      moveAndResolve(state, player, target.position, target.passedGo, diceTotal, nowMs, rng, events, depth + 1);
      return;
    }

    case "advance_to_mcdonalds": {
      const target = advanceTo(player.position, 11);
      moveAndResolve(state, player, target.position, target.passedGo, diceTotal, nowMs, rng, events, depth + 1);
      return;
    }

    case "field_destruction": {
      const affected: string[] = [];
      for (let delta = -3; delta <= 3; delta++) {
        const pos = ((player.position + delta) % BOARD_SIZE + BOARD_SIZE) % BOARD_SIZE;
        const prop = state.properties[pos];
        if (!prop || !prop.ownerId) continue;
        const company = getCompany(pos);
        if (prop.buildingLevel > 0) {
          prop.buildingLevel = (prop.buildingLevel - 1) as 0 | 1 | 2 | 3 | 4 | 5;
          affected.push(`${company.name} (-1 building)`);
        } else if (!prop.mortgaged) {
          prop.mortgaged = true;
          prop.mortgageRoundsLeft = state.rules.mortgageDurationRounds;
          affected.push(`${company.name} (mortgaged)`);
        }
      }
      events.push(
        emitEvent(
          state,
          nowMs,
          "field_destruction",
          affected.length > 0
            ? `Field Destruction hit: ${affected.join(", ")}.`
            : "Field Destruction hit no owned properties.",
          player.id,
          { affected },
        ),
      );
      finishLandingOrRunM1(state, player, diceTotal, nowMs, rng, events, depth);
      return;
    }
  }
}

/**
 * Starts an auction for `position`.
 * Custom Monopolymon rule: opens at 10% of listed price (90% below original),
 * round-robin one bidder at a time with increments [+$2, +$10, +$50, +$100].
 */
function startAuction(
  state: GameState,
  position: number,
  reason: AuctionState["reason"],
  originPlayerId: string | null,
  resumePhase: AuctionState["resumePhase"],
  nowMs: number,
  events: GameEvent[],
): boolean {
  const company = getCompany(position);
  const openingBid = getAuctionOpeningBid(company.price, state.rules);

  // Build eligible bidder order starting right after current player (or origin player)
  const total = state.players.length;
  const startIdx =
    originPlayerId !== null
      ? Math.max(0, state.players.findIndex((p) => p.id === originPlayerId))
      : state.currentPlayerIndex;

  const eligibleOrder: string[] = [];
  for (let offset = 1; offset <= total; offset++) {
    const candidate = state.players[(startIdx + offset) % total]!;
    if (candidate.bankrupt) continue;
    if (reason === "declined" && state.rules.auctionExcludeDecliner && candidate.id === originPlayerId) {
      continue;
    }
    if (reason === "own_mortgage" && candidate.id === originPlayerId) {
      continue;
    }
    // mortgage_expired: everyone (including former owner) can bid!
    eligibleOrder.push(candidate.id);
  }

  if (eligibleOrder.length === 0) {
    events.push(
      emitEvent(
        state,
        nowMs,
        "auction_unsold",
        `Auction for ${company.name} had no eligible bidders; it remains unowned.`,
        undefined,
        { position },
      ),
    );
    if (reason === "mortgage_expired" || reason === "own_mortgage") {
      releaseMortgageAuctionProperty(state, position, originPlayerId);
    }
    return false;
  }

  const auction: AuctionState = {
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
    deadlineMs: timerNow(state, nowMs) + state.rules.auctionBidTimerSeconds * 1000,
    resumePhase,
  };

  if (state.phase.kind === "auction") {
    state.auctionQueue.push(auction);
    return true;
  }

  state.phase = auction;
  const discountPct = Math.round((1 - state.rules.auctionOpeningPriceRatio) * 100);
  events.push(
    emitEvent(
      state,
      nowMs,
      "auction_started",
      `Auction started for ${company.name} (listed $${company.price.toLocaleString()})! Opening bid: $${openingBid.toLocaleString()} (${discountPct}% off). ${getPlayer(state, eligibleOrder[0]!)?.name} bids first.`,
      eligibleOrder[0]!,
      { position, openingBid, reason },
    ),
  );
  return true;
}

/**
 * An expired/own mortgage auction with no sale returns the property to the bank.
 * If the property was already transferred elsewhere (e.g. 2v2 teammate inheritance),
 * the new owner is left untouched.
 */
function releaseMortgageAuctionProperty(
  state: GameState,
  position: number,
  originPlayerId: string | null,
): void {
  const prop = state.properties[position];
  if (!prop) return;
  if (prop.ownerId !== null && prop.ownerId !== originPlayerId) return;
  prop.ownerId = null;
  prop.buildingLevel = 0;
  prop.mortgaged = false;
  prop.mortgageRoundsLeft = null;
}

/**
 * Activates the next still-valid queued auction, dropping entries whose property is
 * no longer eligible. Returns true when a new auction became the active phase.
 */
function drainAuctionQueue(
  state: GameState,
  nowMs: number,
  events: GameEvent[],
): boolean {
  while (state.auctionQueue.length > 0) {
    const next = state.auctionQueue.shift()!;
    if (!isAuctionPropertyValid(state, next)) {
      events.push(
        emitEvent(
          state,
          nowMs,
          "info",
          `Skipped stale queued auction for ${getCompany(next.position).name}: the property is no longer eligible.`,
          undefined,
          { position: next.position, reason: next.reason, dropped: true },
        ),
      );
      continue;
    }

    const seen = new Set<string>();
    next.eligibleOrder = next.eligibleOrder.filter((id) => {
      if (seen.has(id)) return false;
      seen.add(id);
      const p = getPlayer(state, id);
      if (!p || p.bankrupt) return false;
      if (next.reason === "declined" && state.rules.auctionExcludeDecliner && id === next.originPlayerId) {
        return false;
      }
      if (next.reason === "own_mortgage" && id === next.originPlayerId) return false;
      return true;
    });
    next.highestBidderId = null;
    next.hasBid = false;
    next.currentBid = next.openingBid;
    next.passedPlayerIds = [];
    next.currentBidderIndex = 0;

    if (next.eligibleOrder.length === 0) {
      if (next.reason !== "declined") {
        releaseMortgageAuctionProperty(state, next.position, next.originPlayerId);
      }
      events.push(
        emitEvent(
          state,
          nowMs,
          "auction_unsold",
          `Auction for ${getCompany(next.position).name} had no eligible bidders; it remains unowned.`,
          undefined,
          { position: next.position },
        ),
      );
      continue;
    }

    next.deadlineMs = timerNow(state, nowMs) + state.rules.auctionBidTimerSeconds * 1000;
    state.phase = next;
    const nextCompany = getCompany(next.position);
    events.push(
      emitEvent(
        state,
        nowMs,
        "auction_started",
        `Next auction: ${nextCompany.name} opening at $${next.openingBid.toLocaleString()}.`,
        next.eligibleOrder[0],
        { position: next.position, openingBid: next.openingBid, reason: next.reason },
      ),
    );
    return true;
  }
  return false;
}

/** Resumes the interrupted phase after an auction (and every queued auction) resolves. */
function resumeAfterAuction(
  state: GameState,
  resumePhase: AuctionState["resumePhase"],
  nowMs: number,
  rng: Rng,
  events: GameEvent[],
): void {
  if (resumePhase === "post_roll") {
    // Leave the auction phase before resolving an M1 bonus move / landing decisions.
    state.phase = { kind: "post_roll" };
    const current = getCurrentPlayer(state);
    finishLandingOrRunM1(state, current, state.lastRoll?.total ?? 0, nowMs, rng, events, 0);
    return;
  }
  state.pendingM1PlayerId = null;
  const current = getCurrentPlayer(state);
  state.phase = { kind: current.inJail ? "jail_turn" : "pre_roll" };
}

/**
 * Removes a player from the active auction and all queued auctions after bankruptcy/surrender.
 * Adjusts bidder order, voids an invalid highest bid, and finalizes when nobody can bid.
 */
function removePlayerFromAuctions(
  state: GameState,
  playerId: string,
  nowMs: number,
  rng: Rng,
  events: GameEvent[],
): void {
  pruneQueuedAuctionsForPlayer(state, playerId);
  if (state.phase.kind !== "auction") return;
  const auction = state.phase;

  // The property itself became ineligible (e.g. its owner went bankrupt during an expired-mortgage auction).
  if (!isAuctionPropertyValid(state, auction)) {
    auction.highestBidderId = null;
    auction.hasBid = false;
    auction.currentBid = auction.openingBid;
    finalizeAuction(state, auction, nowMs, events, rng);
    return;
  }

  const wasHighest = auction.highestBidderId === playerId;
  const idx = auction.eligibleOrder.indexOf(playerId);
  if (idx === -1 && !wasHighest) {
    // Not a participant (excluded decliner or already passed): leave the bid clock alone.
    return;
  }
  if (wasHighest) {
    auction.highestBidderId = null;
    auction.hasBid = false;
    auction.currentBid = auction.openingBid;
  }

  if (idx !== -1 || wasHighest) {
    events.push(
      emitEvent(
        state,
        nowMs,
        "info",
        `${getPlayer(state, playerId)?.name ?? playerId} is no longer active in the auction.`,
        playerId,
        { position: auction.position },
      ),
    );
  }
  if (idx !== -1) {
    auction.eligibleOrder.splice(idx, 1);
    if (idx < auction.currentBidderIndex) auction.currentBidderIndex -= 1;
  }

  if (auction.highestBidderId !== null && !auction.eligibleOrder.includes(auction.highestBidderId)) {
    auction.highestBidderId = null;
    auction.hasBid = false;
    auction.currentBid = auction.openingBid;
  }

  if (auction.eligibleOrder.length === 0) {
    finalizeAuction(state, auction, nowMs, events, rng);
    return;
  }
  if (auction.eligibleOrder.length === 1 && auction.hasBid) {
    finalizeAuction(state, auction, nowMs, events, rng);
    return;
  }

  if (auction.currentBidderIndex >= auction.eligibleOrder.length) auction.currentBidderIndex = 0;
  if (auction.currentBidderIndex < 0) auction.currentBidderIndex = 0;
  auction.deadlineMs = timerNow(state, nowMs) + state.rules.auctionBidTimerSeconds * 1000;
}

/** Self-heals an active auction that still lists missing/bankrupt bidders. */
function sanitizeActiveAuction(state: GameState, nowMs: number, rng: Rng, events: GameEvent[]): void {
  if (state.phase.kind !== "auction") return;
  const inactive = state.phase.eligibleOrder.filter((id) => {
    const p = getPlayer(state, id);
    return !p || p.bankrupt;
  });
  for (const id of inactive) {
    if (state.phase.kind !== "auction") return;
    removePlayerFromAuctions(state, id, nowMs, rng, events);
  }
  if (state.phase.kind !== "auction") return;
  const auction = state.phase;
  if (auction.eligibleOrder.length === 0) {
    finalizeAuction(state, auction, nowMs, events, rng);
    return;
  }
  if (auction.currentBidderIndex < 0 || auction.currentBidderIndex >= auction.eligibleOrder.length) {
    auction.currentBidderIndex =
      ((auction.currentBidderIndex % auction.eligibleOrder.length) + auction.eligibleOrder.length) %
      auction.eligibleOrder.length;
  }
}

function finalizeAuction(
  state: GameState,
  auction: AuctionState,
  nowMs: number,
  events: GameEvent[],
  rng: Rng,
): void {
  const company = getCompany(auction.position);
  const prop = state.properties[auction.position]!;
  let sold = false;

  if (auction.highestBidderId) {
    const winner = getPlayer(state, auction.highestBidderId);
    if (winner && !winner.bankrupt) {
      if (winner.cash >= auction.currentBid) {
        winner.cash -= auction.currentBid;
        prop.ownerId = winner.id;
        prop.buildingLevel = 0;
        prop.mortgaged = false;
        prop.mortgageRoundsLeft = null;
        sold = true;
        events.push(
          emitEvent(
            state,
            nowMs,
            "auction_won",
            `${winner.name} won ${company.name} at auction for $${auction.currentBid.toLocaleString()}!`,
            winner.id,
            { position: auction.position, amount: auction.currentBid },
          ),
        );
      } else {
        const paid = chargePayment(
          state,
          winner,
          null,
          auction.currentBid,
          `Auction win: ${company.name}`,
          false,
          nowMs,
          events,
          {
            type: "auction_win",
            position: auction.position,
            auctionOriginPlayerId: auction.originPlayerId,
            reason: auction.reason,
            resumePhase: auction.resumePhase,
          },
        );
        if (!paid && state.phase.kind === "debt") {
          // Park queued auctions with the debt so no queue sits outside an auction phase.
          if (state.auctionQueue.length > 0 && state.phase.onResolved.type === "auction_win") {
            state.phase.onResolved.queuedAuctions = state.auctionQueue;
            state.auctionQueue = [];
          }
          return;
        }
        if (paid) {
          prop.ownerId = winner.id;
          prop.buildingLevel = 0;
          prop.mortgaged = false;
          prop.mortgageRoundsLeft = null;
          sold = true;
          events.push(
            emitEvent(
              state,
              nowMs,
              "auction_won",
              `${winner.name} won ${company.name} at auction for $${auction.currentBid.toLocaleString()}!`,
              winner.id,
              { position: auction.position, amount: auction.currentBid },
            ),
          );
        }
      }
    }
  }

  if (state.phase.kind === "game_over") {
    state.auctionQueue = [];
    return;
  }

  if (!sold) {
    if (auction.reason === "mortgage_expired" || auction.reason === "own_mortgage") {
      releaseMortgageAuctionProperty(state, auction.position, auction.originPlayerId);
    }
    events.push(
      emitEvent(
        state,
        nowMs,
        "auction_unsold",
        auction.highestBidderId
          ? `Auction for ${company.name} ended without a sale; the winner could not complete payment.`
          : `No bids placed for ${company.name}. It remains unowned.`,
        undefined,
        { position: auction.position },
      ),
    );
  }

  // Drain queued auctions (e.g. multiple expired mortgages on the same round tick)
  if (!drainAuctionQueue(state, nowMs, events)) {
    resumeAfterAuction(state, auction.resumePhase, nowMs, rng, events);
  }
  settleIfCurrentBankrupt(state, nowMs, events);
  expireInvalidTrades(state, nowMs, events);
}

/** Rolls the dice for the current player (either normal pre_roll or attempting doubles in Jail). */
export function rollDice(
  state: GameState,
  playerId: string,
  nowMs = Date.now(),
  rng: Rng = defaultRng,
): ActionResult {
  const blocked = ensureNotPausedOrOver(state);
  if (blocked) return fail(blocked);

  const player = getCurrentPlayer(state);
  if (player.id !== playerId) return fail("It is not your turn.");
  if (player.bankrupt) return fail("You are bankrupt and can no longer take actions.");
  if (state.phase.kind !== "pre_roll" && state.phase.kind !== "jail_turn") {
    return fail(`Cannot roll dice during phase "${state.phase.kind}".`);
  }

  const events: GameEvent[] = [];
  state.pendingM1PlayerId = null;
  player.consecutiveTimeouts = 0;

  if (state.phase.kind === "jail_turn") {
    const roll = rollDiceValues(false, rng);
    state.lastRoll = roll;
    events.push(
      emitEvent(
        state,
        nowMs,
        "dice_rolled",
        `${player.name} rolled ${roll.die1} + ${roll.die2} in Jail${roll.isDoubles ? " (DOUBLES!)" : ""}.`,
        player.id,
        { roll },
      ),
    );

    if (roll.isDoubles) {
      player.inJail = false;
      player.jailAttempts = 0;
      state.extraTurnGranted = false; // monopoly-game.io rule: escaping Jail on doubles grants NO extra turn
      events.push(
        emitEvent(state, nowMs, "escaped_jail", `${player.name} rolled doubles and escaped Jail!`, player.id),
      );
      const move = advanceBy(player.position, roll.die1 + roll.die2);
      moveAndResolve(state, player, move.position, move.passedGo, roll.total, nowMs, rng, events);
      return settleAndOk(state, nowMs, events);
    }

    player.jailAttempts += 1;
    if (player.jailAttempts >= 3) {
      events.push(
        emitEvent(
          state,
          nowMs,
          "jail_roll_failed",
          `${player.name} failed 3 Jail roll attempts and must pay the $${state.rules.jailFine.toLocaleString()} fine.`,
          player.id,
        ),
      );
      const paid = chargePayment(
        state,
        player,
        null,
        state.rules.jailFine,
        "Mandatory Jail fine",
        false,
        nowMs,
        events,
        { type: "after_jail_mandatory_fine", dice: roll },
      );
      if (paid) {
        player.inJail = false;
        player.jailAttempts = 0;
        const move = advanceBy(player.position, roll.die1 + roll.die2);
        moveAndResolve(state, player, move.position, move.passedGo, roll.total, nowMs, rng, events);
      }
      return settleAndOk(state, nowMs, events);
    }

    events.push(
      emitEvent(
        state,
        nowMs,
        "jail_roll_failed",
        `${player.name} stayed in Jail (attempt ${player.jailAttempts}/3).`,
        player.id,
      ),
    );
    state.phase = { kind: "post_roll" };
    return settleAndOk(state, nowMs, events);
  }

  // Normal roll (possibly with Speed Die)
  const roll = rollDiceValues(isSpeedDieActive(state), rng);
  state.lastRoll = roll;
  const speedText = roll.speedDie ? ` + Speed Die [${roll.speedDie.toUpperCase()}]` : "";
  events.push(
    emitEvent(
      state,
      nowMs,
      "dice_rolled",
      `${player.name} rolled ${roll.die1} + ${roll.die2}${speedText}${roll.isTriple ? " (TRIPLE!)" : roll.isDoubles ? " (DOUBLES!)" : ""}.`,
      player.id,
      { roll },
    ),
  );

  // Triple on Speed Die lets you jump anywhere on the board (does NOT count as doubles)
  if (roll.isTriple) {
    player.consecutiveDoubles = 0;
    state.extraTurnGranted = false;
    state.phase = { kind: "speed_triple_choice", playerId: player.id };
    return settleAndOk(state, nowMs, events);
  }

  if (roll.isDoubles) {
    player.consecutiveDoubles += 1;
    if (player.consecutiveDoubles >= 3) {
      sendToJail(state, player, "rolled doubles 3 times in a row", nowMs, events);
      return settleAndOk(state, nowMs, events);
    }
    state.extraTurnGranted = true;
  } else {
    player.consecutiveDoubles = 0;
    state.extraTurnGranted = false;
  }

  if (roll.speedDie === "bus") {
    state.phase = {
      kind: "speed_bus_choice",
      playerId: player.id,
      die1: roll.die1,
      die2: roll.die2,
    };
    return settleAndOk(state, nowMs, events);
  }

  if (roll.speedDie === "m1") {
    state.pendingM1PlayerId = player.id;
  }

  const move = advanceBy(player.position, roll.total);
  moveAndResolve(state, player, move.position, move.passedGo, roll.total, nowMs, rng, events);
  return settleAndOk(state, nowMs, events);
}

/** Resolves Speed Die BUS choice: move die1, die2, or their sum. */
export function chooseSpeedBusMove(
  state: GameState,
  playerId: string,
  choice: "die1" | "die2" | "sum",
  nowMs = Date.now(),
  rng: Rng = defaultRng,
): ActionResult {
  const blocked = ensureNotPausedOrOver(state);
  if (blocked) return fail(blocked);
  if (state.phase.kind !== "speed_bus_choice") return fail("No BUS choice is active.");
  if (state.phase.playerId !== playerId) return fail("It is not your BUS choice.");

  const player = getCurrentPlayer(state);
  if (player.bankrupt) return fail("You are bankrupt and can no longer take actions.");
  const steps =
    choice === "die1"
      ? state.phase.die1
      : choice === "die2"
        ? state.phase.die2
        : state.phase.die1 + state.phase.die2;

  const events: GameEvent[] = [
    emitEvent(state, nowMs, "info", `${player.name} chose BUS move: ${steps} spaces.`, player.id, {
      choice,
      steps,
    }),
  ];
  const move = advanceBy(player.position, steps);
  moveAndResolve(state, player, move.position, move.passedGo, steps, nowMs, rng, events);
  return settleAndOk(state, nowMs, events);
}

/** Resolves Speed Die Triple choice: jump to any board space (0..39). */
export function chooseSpeedTripleTarget(
  state: GameState,
  playerId: string,
  targetPosition: number,
  nowMs = Date.now(),
  rng: Rng = defaultRng,
): ActionResult {
  const blocked = ensureNotPausedOrOver(state);
  if (blocked) return fail(blocked);
  if (state.phase.kind !== "speed_triple_choice") return fail("No Triple jump choice is active.");
  if (state.phase.playerId !== playerId) return fail("It is not your Triple choice.");
  if (!Number.isInteger(targetPosition) || targetPosition < 0 || targetPosition >= BOARD_SIZE) {
    return fail(`Target position must be an integer between 0 and ${BOARD_SIZE - 1}.`);
  }

  const player = getCurrentPlayer(state);
  if (player.bankrupt) return fail("You are bankrupt and can no longer take actions.");
  const events: GameEvent[] = [];
  const move = advanceTo(player.position, targetPosition);
  moveAndResolve(
    state,
    player,
    move.position,
    move.passedGo,
    state.lastRoll?.total ?? 0,
    nowMs,
    rng,
    events,
  );
  return settleAndOk(state, nowMs, events);
}

/** Purchases the unowned company the current player landed on. */
export function buyProperty(
  state: GameState,
  playerId: string,
  nowMs = Date.now(),
  rng: Rng = defaultRng,
): ActionResult {
  const blocked = ensureNotPausedOrOver(state);
  if (blocked) return fail(blocked);
  if (state.phase.kind !== "buy_decision") return fail("No property purchase decision is active.");
  if (state.phase.playerId !== playerId) return fail("It is not your purchase decision.");

  const player = getPlayer(state, playerId);
  if (!player || player.bankrupt) return fail("Player is not active in this game.");
  const company = getCompany(state.phase.position);
  if (player.cash < state.phase.price) {
    return fail(`Insufficient cash ($${player.cash.toLocaleString()} < $${state.phase.price.toLocaleString()}).`);
  }

  player.cash -= state.phase.price;
  const prop = state.properties[company.position]!;
  prop.ownerId = player.id;
  prop.buildingLevel = 0;
  prop.mortgaged = false;
  prop.mortgageRoundsLeft = null;

  const events = [
    emitEvent(
      state,
      nowMs,
      "property_bought",
      `${player.name} bought ${company.name} for $${state.phase.price.toLocaleString()}.`,
      player.id,
      { position: company.position, price: state.phase.price },
    ),
  ];

  // Resume the Mr. Monopoly bonus move for the same player, if this landing opened a decision.
  finishLandingOrRunM1(state, player, state.lastRoll?.total ?? 0, nowMs, rng, events, 0);
  return settleAndOk(state, nowMs, events);
}

/** Declines buying the unowned company, starting a round-robin auction at 10% of listed price. */
export function declineProperty(
  state: GameState,
  playerId: string,
  nowMs = Date.now(),
  rng: Rng = defaultRng,
): ActionResult {
  const blocked = ensureNotPausedOrOver(state);
  if (blocked) return fail(blocked);
  if (state.phase.kind !== "buy_decision") return fail("No property purchase decision is active.");
  if (state.phase.playerId !== playerId) return fail("It is not your purchase decision.");

  const player = getPlayer(state, playerId);
  if (!player || player.bankrupt) return fail("Player is not active in this game.");
  const position = state.phase.position;
  const company = getCompany(position);

  const events = [
    emitEvent(
      state,
      nowMs,
      "property_declined",
      `${player.name} declined to buy ${company.name}. Sending to auction!`,
      player.id,
      { position },
    ),
  ];

  const started = startAuction(state, position, "declined", player.id, "post_roll", nowMs, events);
  if (!started) {
    finishLandingOrRunM1(state, player, state.lastRoll?.total ?? 0, nowMs, rng, events, 0);
  }
  return settleAndOk(state, nowMs, events);
}

/**
 * Places a bid during an active round-robin auction.
 * Supports either a quick increment (`{ increment: 2 | 10 | 50 | 100 }`) or an explicit amount (`{ amount }`).
 * On the very first bid (`hasBid === false`), the player may bid exactly `openingBid` (10% of face price)
 * or `openingBid + increment`.
 */
export function placeAuctionBid(
  state: GameState,
  playerId: string,
  bid: { increment: number } | { amount: number },
  nowMs = Date.now(),
  rng: Rng = defaultRng,
): ActionResult {
  const blocked = ensureNotPausedOrOver(state);
  if (blocked) return fail(blocked);
  if (state.phase.kind !== "auction") return fail("No auction is currently active.");

  const preEvents: GameEvent[] = [];
  sanitizeActiveAuction(state, nowMs, rng, preEvents);
  if (state.phase.kind !== "auction") {
    settleIfCurrentBankrupt(state, nowMs, preEvents);
    expireInvalidTrades(state, nowMs, preEvents);
    return ok(preEvents);
  }

  const auction = state.phase;
  const currentBidderId = auction.eligibleOrder[auction.currentBidderIndex];
  if (currentBidderId !== playerId) return fail("It is not your turn to bid.");

  const player = getPlayer(state, playerId);
  if (!player || player.bankrupt) return fail("Player is not active in this auction.");
  if (!auction.eligibleOrder.includes(playerId)) return fail("Player is not active in this auction.");
  const minInc = Math.min(...auction.increments);
  let targetAmount: number;

  if ("increment" in bid) {
    if (!auction.increments.includes(bid.increment)) {
      return fail(`Invalid increment +$${bid.increment}. Allowed: ${auction.increments.map((n) => `+$${n}`).join(", ")}.`);
    }
    targetAmount = auction.currentBid + bid.increment;
  } else {
    if (!Number.isInteger(bid.amount) || bid.amount <= 0) {
      return fail("Bid amount must be a positive integer.");
    }
    if (!state.rules.auctionAllowCustomBid) {
      return fail("Custom bid amounts are disabled; use the increment options.");
    }
    targetAmount = bid.amount;
  }

  const minAllowed = auction.hasBid ? auction.currentBid + minInc : auction.openingBid;
  if (targetAmount < minAllowed) {
    return fail(`Bid must be at least $${minAllowed.toLocaleString()}.`);
  }

  if (player.cash < targetAmount) {
    return fail(`Insufficient cash to bid $${targetAmount.toLocaleString()} (you have $${player.cash.toLocaleString()}).`);
  }

  auction.currentBid = targetAmount;
  auction.highestBidderId = player.id;
  auction.hasBid = true;

  const company = getCompany(auction.position);
  const events: GameEvent[] = [
    ...preEvents,
    emitEvent(
      state,
      nowMs,
      "auction_bid",
      `${player.name} bid $${targetAmount.toLocaleString()} for ${company.name}.`,
      player.id,
      { position: auction.position, amount: targetAmount },
    ),
  ];

  // If only one eligible bidder remains, they win immediately
  if (auction.eligibleOrder.length === 1) {
    finalizeAuction(state, auction, nowMs, events, rng);
    return settleAndOk(state, nowMs, events);
  }

  auction.currentBidderIndex = (auction.currentBidderIndex + 1) % auction.eligibleOrder.length;
  auction.deadlineMs = timerNow(state, nowMs) + state.rules.auctionBidTimerSeconds * 1000;
  return settleAndOk(state, nowMs, events);
}

/** Passes during an active round-robin auction, leaving the bidding for this property. */
export function passAuction(
  state: GameState,
  playerId: string,
  nowMs = Date.now(),
  rng: Rng = defaultRng,
): ActionResult {
  const blocked = ensureNotPausedOrOver(state);
  if (blocked) return fail(blocked);
  if (state.phase.kind !== "auction") return fail("No auction is currently active.");

  const preEvents: GameEvent[] = [];
  sanitizeActiveAuction(state, nowMs, rng, preEvents);
  if (state.phase.kind !== "auction") {
    settleIfCurrentBankrupt(state, nowMs, preEvents);
    expireInvalidTrades(state, nowMs, preEvents);
    return ok(preEvents);
  }

  const auction = state.phase;
  const currentBidderId = auction.eligibleOrder[auction.currentBidderIndex];
  if (currentBidderId !== playerId) {
    if (preEvents.length > 0) {
      settleIfCurrentBankrupt(state, nowMs, preEvents);
      expireInvalidTrades(state, nowMs, preEvents);
      return ok(preEvents);
    }
    return fail("It is not your turn to bid or pass.");
  }

  const player = getPlayer(state, playerId);
  if (!player || player.bankrupt) return fail("Player is not active in this auction.");
  if (!auction.eligibleOrder.includes(playerId)) return fail("Player is not active in this auction.");
  auction.passedPlayerIds.push(playerId);
  auction.eligibleOrder.splice(auction.currentBidderIndex, 1);

  const events: GameEvent[] = [
    ...preEvents,
    emitEvent(state, nowMs, "auction_passed", `${player.name} passed in the auction.`, player.id, {
      position: auction.position,
    }),
  ];

  if (auction.eligibleOrder.length === 0) {
    finalizeAuction(state, auction, nowMs, events, rng);
    return settleAndOk(state, nowMs, events);
  }

  if (auction.eligibleOrder.length === 1 && auction.hasBid) {
    finalizeAuction(state, auction, nowMs, events, rng);
    return settleAndOk(state, nowMs, events);
  }

  auction.currentBidderIndex = auction.currentBidderIndex % auction.eligibleOrder.length;
  auction.deadlineMs = timerNow(state, nowMs) + state.rules.auctionBidTimerSeconds * 1000;
  return settleAndOk(state, nowMs, events);
}

/** Pays voluntary $500 fine to leave Jail before rolling. */
export function payJailFine(state: GameState, playerId: string, nowMs = Date.now()): ActionResult {
  const blocked = ensureNotPausedOrOver(state);
  if (blocked) return fail(blocked);
  if (state.phase.kind !== "jail_turn") return fail("You are not on a Jail turn.");

  const player = getCurrentPlayer(state);
  if (player.id !== playerId) return fail("It is not your turn.");
  if (player.bankrupt) return fail("You are bankrupt and can no longer take actions.");
  if (player.cash < state.rules.jailFine) {
    return fail(`Insufficient cash to pay the $${state.rules.jailFine.toLocaleString()} fine.`);
  }

  player.cash -= state.rules.jailFine;
  player.inJail = false;
  player.jailAttempts = 0;
  state.phase = { kind: "pre_roll" };

  return ok([
    emitEvent(
      state,
      nowMs,
      "escaped_jail",
      `${player.name} paid $${state.rules.jailFine.toLocaleString()} and left Jail.`,
      player.id,
    ),
  ]);
}

/** Uses a Get Out of Jail Free card before rolling. */
export function useJailFreeCard(state: GameState, playerId: string, nowMs = Date.now()): ActionResult {
  const blocked = ensureNotPausedOrOver(state);
  if (blocked) return fail(blocked);
  if (state.phase.kind !== "jail_turn") return fail("You are not on a Jail turn.");

  const player = getCurrentPlayer(state);
  if (player.id !== playerId) return fail("It is not your turn.");
  if (player.bankrupt) return fail("You are bankrupt and can no longer take actions.");
  if (player.getOutOfJailFreeCards <= 0) {
    return fail("You do not hold a Get Out of Jail Free card.");
  }

  player.getOutOfJailFreeCards -= 1;
  returnJailCardToDiscard(state, 1);
  player.inJail = false;
  player.jailAttempts = 0;
  state.phase = { kind: "pre_roll" };

  return ok([
    emitEvent(
      state,
      nowMs,
      "escaped_jail",
      `${player.name} used a Get Out of Jail Free card and left Jail.`,
      player.id,
    ),
  ]);
}

/**
 * Plays the Casino mini-game on corner square #20.
 * Pick 1-3 distinct numbers from 1-6; bet $1,000; match pays $1,000 * (6 / K).
 * Independent 1-in-20 jackpot chance; bank adds $500 to jackpot pool per bet placed.
 */
export function playCasino(
  state: GameState,
  playerId: string,
  picks: readonly number[],
  nowMs = Date.now(),
  rng: Rng = defaultRng,
): ActionResult {
  const blocked = ensureNotPausedOrOver(state);
  if (blocked) return fail(blocked);
  if (state.phase.kind !== "casino") return fail("No Casino mini-game is active.");
  if (state.phase.playerId !== playerId) return fail("It is not your Casino turn.");

  const uniquePicks = [...new Set(picks)];
  if (uniquePicks.length < 1 || uniquePicks.length > 3) {
    return fail("Pick between 1 and 3 distinct numbers (1-6).");
  }
  if (uniquePicks.some((n) => !Number.isInteger(n) || n < 1 || n > 6)) {
    return fail("Casino picks must be integers from 1 to 6.");
  }

  const player = getPlayer(state, playerId);
  if (!player || player.bankrupt) return fail("Player is not active in this game.");
  const bet = state.phase.betAmount;
  if (player.cash < bet) {
    return fail(`Insufficient cash to place a $${bet.toLocaleString()} Casino bet.`);
  }

  player.cash -= bet;
  // Bank funds the jackpot pool increase
  state.casinoJackpot += state.rules.casinoJackpotContribution;

  const rolled = randomInt(rng, 1, 6);
  const wonDie = uniquePicks.includes(rolled);
  const multiplier = 6 / uniquePicks.length;
  const diePayout = wonDie ? bet * multiplier : 0;

  // Independent 1-in-20 jackpot check
  const jackpotRoll = randomInt(rng, 1, state.rules.casinoJackpotOdds);
  const wonJackpot = jackpotRoll === 1;
  const jackpotPayout = wonJackpot ? state.casinoJackpot : 0;
  if (wonJackpot) {
    state.casinoJackpot = 0;
  }

  const totalPayout = diePayout + jackpotPayout;
  player.cash += totalPayout;

  const parts: string[] = [
    `${player.name} bet $${bet.toLocaleString()} on [${uniquePicks.join(", ")}] — rolled ${rolled}!`,
  ];
  if (wonDie) {
    parts.push(`Won $${diePayout.toLocaleString()} (${multiplier}×)!`);
  } else {
    parts.push("No match.");
  }
  if (wonJackpot) {
    parts.push(`JACKPOT! Won $${jackpotPayout.toLocaleString()}!`);
  }

  state.phase = { kind: "post_roll" };
  return ok([
    emitEvent(state, nowMs, "casino_result", parts.join(" "), player.id, {
      picks: uniquePicks,
      rolled,
      wonDie,
      diePayout,
      wonJackpot,
      jackpotPayout,
      remainingJackpot: state.casinoJackpot,
    }),
  ]);
}

/** Declines playing the Casino mini-game and moves to post_roll. */
export function skipCasino(state: GameState, playerId: string, nowMs = Date.now()): ActionResult {
  const blocked = ensureNotPausedOrOver(state);
  if (blocked) return fail(blocked);
  if (state.phase.kind !== "casino") return fail("No Casino mini-game is active.");
  if (state.phase.playerId !== playerId) return fail("It is not your Casino turn.");

  const player = getPlayer(state, playerId);
  if (!player || player.bankrupt) return fail("Player is not active in this game.");
  state.phase = { kind: "post_roll" };
  return ok([
    emitEvent(state, nowMs, "casino_skipped", `${player.name} skipped the Casino.`, player.id),
  ]);
}

/** Builds one branch (levels 1-4) or upgrades to a Corporation (level 5) before rolling. */
export function buildUpgrade(
  state: GameState,
  playerId: string,
  position: number,
  nowMs = Date.now(),
): ActionResult {
  const blocked = ensureNotPausedOrOver(state);
  if (blocked) return fail(blocked);

  const current = getCurrentPlayer(state);
  if (current.id !== playerId) return fail("You can only build on your own turn.");
  if (state.phase.kind !== "pre_roll" && state.phase.kind !== "jail_turn") {
    return fail("Buildings can only be purchased before rolling the dice.");
  }
  if (current.bankrupt) return fail("You are bankrupt and can no longer take actions.");
  if (!isValidBoardPosition(position)) return fail("Invalid board position.");

  const space = getSpace(position);
  if (space.kind !== "company" || space.buildCost === null) {
    return fail("This space cannot be upgraded with buildings.");
  }

  const prop = state.properties[position]!;
  if (prop.ownerId !== playerId) return fail("You do not own this company.");
  if (!ownsFullGroup(state.properties, playerId, space.group)) {
    return fail(`You must own all companies in ${PROPERTY_GROUPS[space.group].name} to build.`);
  }
  if (groupHasMortgage(state.properties, space.group)) {
    return fail("Cannot build while any company in this group is mortgaged.");
  }
  if (prop.buildingLevel >= 5) {
    return fail(`${space.name} already has a Corporation (max level).`);
  }

  // Showdown rule: selling a building disables unlimited building for the rest of the turn
  const onePerTurn =
    state.rules.oneBuildPerGroupPerTurn || (state.rules.mode === "showdown" && current.soldBuildingThisTurn);
  if (onePerTurn && current.builtGroupsThisTurn.includes(space.group)) {
    return fail(`You have already upgraded ${PROPERTY_GROUPS[space.group].name} this turn.`);
  }

  if (state.rules.buildEvenly) {
    const groupLevels = PROPERTY_GROUPS[space.group].positions.map(
      (pos) => state.properties[pos]!.buildingLevel,
    );
    const minLevel = Math.min(...groupLevels);
    if (prop.buildingLevel > minLevel) {
      return fail("Even building is enabled: upgrade the lowest-level company in the group first.");
    }
  }

  if (current.cash < space.buildCost) {
    return fail(`Insufficient cash ($${current.cash.toLocaleString()} < $${space.buildCost.toLocaleString()}).`);
  }

  current.cash -= space.buildCost;
  prop.buildingLevel = (prop.buildingLevel + 1) as 0 | 1 | 2 | 3 | 4 | 5;
  current.builtGroupsThisTurn.push(space.group);

  const label = prop.buildingLevel === 5 ? "a Corporation" : `branch #${prop.buildingLevel}`;
  return ok([
    emitEvent(
      state,
      nowMs,
      "building_built",
      `${current.name} built ${label} on ${space.name} for $${space.buildCost.toLocaleString()}.`,
      current.id,
      { position, buildingLevel: prop.buildingLevel, cost: space.buildCost },
    ),
  ]);
}

/** Sells one building level (branch or Corporation) back to the bank. */
export function sellBuilding(
  state: GameState,
  playerId: string,
  position: number,
  nowMs = Date.now(),
): ActionResult {
  const blocked = ensureNotPausedOrOver(state);
  if (blocked) return fail(blocked);

  const player = getPlayer(state, playerId);
  if (!player || player.bankrupt) return fail("Invalid player.");

  const allowedInDebt = state.phase.kind === "debt" && state.phase.debtorId === playerId;
  const allowedOwnTurn =
    getCurrentPlayer(state).id === playerId &&
    (state.phase.kind === "pre_roll" || state.phase.kind === "jail_turn" || state.phase.kind === "post_roll");
  if (!allowedInDebt && !allowedOwnTurn) {
    return fail("You can only sell buildings on your turn or during your debt resolution.");
  }
  if (!isValidBoardPosition(position)) return fail("Invalid board position.");

  const space = getSpace(position);
  if (space.kind !== "company" || space.buildCost === null) {
    return fail("This space has no buildable upgrades.");
  }

  const prop = state.properties[position]!;
  if (prop.ownerId !== playerId) return fail("You do not own this company.");
  if (prop.buildingLevel === 0) return fail(`${space.name} has no buildings to sell.`);

  if (state.rules.buildEvenly) {
    const groupLevels = PROPERTY_GROUPS[space.group].positions.map(
      (pos) => state.properties[pos]!.buildingLevel,
    );
    const maxLevel = Math.max(...groupLevels);
    if (prop.buildingLevel < maxLevel) {
      return fail("Even building is enabled: sell from the highest-level company in the group first.");
    }
  }

  const refund = Math.floor(space.buildCost * state.rules.buildingSellBackRatio);
  const wasCorporation = prop.buildingLevel === 5;
  prop.buildingLevel = (prop.buildingLevel - 1) as 0 | 1 | 2 | 3 | 4 | 5;
  player.cash += refund;
  if (allowedOwnTurn) player.soldBuildingThisTurn = true;

  return ok([
    emitEvent(
      state,
      nowMs,
      "building_sold",
      `${player.name} sold ${wasCorporation ? "a Corporation" : "a branch"} on ${space.name} for $${refund.toLocaleString()}.`,
      player.id,
      { position, buildingLevel: prop.buildingLevel, refund },
    ),
  ]);
}

/** Mortgages a bare company for 50% of its listed price. */
export function mortgageProperty(
  state: GameState,
  playerId: string,
  position: number,
  nowMs = Date.now(),
): ActionResult {
  const blocked = ensureNotPausedOrOver(state);
  if (blocked) return fail(blocked);

  const player = getPlayer(state, playerId);
  if (!player || player.bankrupt) return fail("Invalid player.");

  const allowedInDebt = state.phase.kind === "debt" && state.phase.debtorId === playerId;
  const allowedOwnTurn =
    getCurrentPlayer(state).id === playerId &&
    (state.phase.kind === "pre_roll" || state.phase.kind === "jail_turn" || state.phase.kind === "post_roll");
  if (!allowedInDebt && !allowedOwnTurn) {
    return fail("You can only mortgage properties on your turn or during your debt resolution.");
  }
  if (!isValidBoardPosition(position)) return fail("Invalid board position.");

  const space = getSpace(position);
  if (space.kind !== "company") return fail("This space cannot be mortgaged.");

  const prop = state.properties[position]!;
  if (prop.ownerId !== playerId) return fail("You do not own this company.");
  if (prop.mortgaged) return fail(`${space.name} is already mortgaged.`);
  if (space.buildCost !== null && groupHasBuildings(state.properties, space.group)) {
    return fail("Sell all buildings in this color group before mortgaging.");
  }

  prop.mortgaged = true;
  prop.mortgageRoundsLeft = state.rules.mortgageDurationRounds;
  player.cash += space.mortgageValue;

  const events: GameEvent[] = [
    emitEvent(
      state,
      nowMs,
      "property_mortgaged",
      `${player.name} mortgaged ${space.name} for $${space.mortgageValue.toLocaleString()} (${state.rules.mortgageDurationRounds} rounds to redeem).`,
      player.id,
      { position, mortgageValue: space.mortgageValue, roundsLeft: prop.mortgageRoundsLeft },
    ),
  ];

  // Showdown rule: mortgaging your own property immediately auctions it (outside debt resolution)
  if (state.rules.auctionOwnMortgage && !allowedInDebt) {
    const resumePhase = state.phase.kind === "post_roll" ? "post_roll" : "pre_roll";
    startAuction(state, position, "own_mortgage", player.id, resumePhase, nowMs, events);
  }

  return settleAndOk(state, nowMs, events);
}

/** Unmortgages a company by paying 60% of its listed price (50% + 10% fee). */
export function unmortgageProperty(
  state: GameState,
  playerId: string,
  position: number,
  nowMs = Date.now(),
): ActionResult {
  const blocked = ensureNotPausedOrOver(state);
  if (blocked) return fail(blocked);

  const player = getPlayer(state, playerId);
  if (!player || player.bankrupt) return fail("Invalid player.");

  const allowedOwnTurn =
    getCurrentPlayer(state).id === playerId &&
    (state.phase.kind === "pre_roll" || state.phase.kind === "jail_turn" || state.phase.kind === "post_roll");
  if (!allowedOwnTurn) {
    return fail("You can only unmortgage properties on your own turn.");
  }
  if (!isValidBoardPosition(position)) return fail("Invalid board position.");

  const space = getSpace(position);
  if (space.kind !== "company") return fail("This space is not a company.");

  const prop = state.properties[position]!;
  if (prop.ownerId !== playerId) return fail("You do not own this company.");
  if (!prop.mortgaged) return fail(`${space.name} is not mortgaged.`);

  const cost = getUnmortgageCost(space);
  if (player.cash < cost) {
    return fail(`Insufficient cash ($${player.cash.toLocaleString()} < $${cost.toLocaleString()}).`);
  }

  player.cash -= cost;
  prop.mortgaged = false;
  prop.mortgageRoundsLeft = null;

  return ok([
    emitEvent(
      state,
      nowMs,
      "property_unmortgaged",
      `${player.name} unmortgaged ${space.name} for $${cost.toLocaleString()}.`,
      player.id,
      { position, cost },
    ),
  ]);
}

/**
 * Returns null when `proposerId` may currently propose or have a trade accepted, or an error message.
 * Trades are only valid on the proposer's own turn (pre-roll, jail turn, buy decision) or while the
 * proposer is the debtor resolving a debt.
 */
export function tradePhaseError(state: GameState, proposerId: string): string | null {
  if (state.phase.kind === "debt") {
    return state.phase.debtorId === proposerId
      ? null
      : "Trades can only be accepted or proposed during debt resolution by the debtor.";
  }
  if (
    state.phase.kind === "pre_roll" ||
    state.phase.kind === "jail_turn" ||
    state.phase.kind === "buy_decision"
  ) {
    const current = getCurrentPlayer(state);
    if (state.phase.kind === "buy_decision" && state.phase.playerId !== current.id) {
      return "Trades can only be proposed before rolling, while deciding to buy, or during debt resolution.";
    }
    return current.id === proposerId ? null : "You can only trade on your own turn (or while resolving debt).";
  }
  return "Trades can only be proposed or accepted before rolling, while deciding to buy, or during debt resolution.";
}

/** Cancels the pending trade at `idx` and records the cancellation event. */
function cancelPendingTradeAt(
  state: GameState,
  idx: number,
  nowMs: number,
  events: GameEvent[],
): void {
  const trade = state.pendingTrades[idx];
  if (!trade) return;
  state.pendingTrades.splice(idx, 1);
  events.push(
    emitEvent(state, nowMs, "trade_cancelled", `Trade ${trade.id} was cancelled.`, trade.fromPlayerId, {
      tradeId: trade.id,
    }),
  );
}

/** Cancels pending trades that are no longer valid in the current phase. */
function expireInvalidTrades(state: GameState, nowMs: number, events: GameEvent[]): void {
  for (let i = state.pendingTrades.length - 1; i >= 0; i -= 1) {
    const trade = state.pendingTrades[i]!;
    const from = getPlayer(state, trade.fromPlayerId);
    const to = getPlayer(state, trade.toPlayerId);
    if (!from || from.bankrupt || !to || to.bankrupt || tradePhaseError(state, trade.fromPlayerId) !== null) {
      cancelPendingTradeAt(state, i, nowMs, events);
    }
  }
}

/** Validates a trade proposal without mutating state. */
export function validateTrade(
  state: GameState,
  fromId: string,
  toId: string,
  offer: TradeOfferSide,
  request: TradeOfferSide,
): string | null {
  if (fromId === toId) return "You cannot trade with yourself.";
  const from = getPlayer(state, fromId);
  const to = getPlayer(state, toId);
  if (!from || from.bankrupt || !to || to.bankrupt) return "Both players must be active in the game.";

  const phaseErr = tradePhaseError(state, fromId);
  if (phaseErr) return phaseErr;

  if (from.tradesProposedThisTurn >= state.rules.maxTradesPerTurn) {
    return `Trade limit reached (${state.rules.maxTradesPerTurn} per turn).`;
  }

  if (offer.cash < 0 || request.cash < 0 || !Number.isInteger(offer.cash) || !Number.isInteger(request.cash)) {
    return "Trade cash amounts must be non-negative integers.";
  }
  if (from.cash < offer.cash) return `${from.name} does not have $${offer.cash.toLocaleString()}.`;
  if (to.cash < request.cash) return `${to.name} does not have $${request.cash.toLocaleString()}.`;

  const teammateTrade = areTeammates(state, fromId, toId);

  const checkSide = (side: TradeOfferSide, owner: PlayerState): string | null => {
    const unique = new Set(side.properties);
    if (unique.size !== side.properties.length) return "Duplicate property in trade offer.";
    for (const pos of side.properties) {
      if (!isValidBoardPosition(pos)) return `Position ${String(pos)} is not a tradeable company.`;
      const sp = getSpace(pos);
      if (sp.kind !== "company") return `Position ${pos} is not a tradeable company.`;
      const prop = state.properties[pos]!;
      if (prop.ownerId !== owner.id) return `${owner.name} does not own ${sp.name}.`;
      if (sp.buildCost !== null && groupHasBuildings(state.properties, sp.group)) {
        return `Sell all buildings in ${PROPERTY_GROUPS[sp.group].name} before trading ${sp.name}.`;
      }
      if (prop.mortgaged && !teammateTrade) {
        return `Mortgaged property ${sp.name} can only be traded between 2v2 teammates.`;
      }
    }
    return null;
  };

  const offerErr = checkSide(offer, from);
  if (offerErr) return offerErr;
  const reqErr = checkSide(request, to);
  if (reqErr) return reqErr;

  if (state.rules.enforceTradeBalance && !teammateTrade) {
    const balance = evaluateTradeBalance(offer, request, state.properties);
    if (!balance.valid) return balance.reason ?? "Trade is unbalanced.";
  }

  return null;
}

/** Proposes a trade between the active player (or debtor) and another active player. */
export function proposeTrade(
  state: GameState,
  fromId: string,
  toId: string,
  offer: TradeOfferSide,
  request: TradeOfferSide,
  nowMs = Date.now(),
): ActionResult {
  const blocked = ensureNotPausedOrOver(state);
  if (blocked) return fail(blocked);

  const err = validateTrade(state, fromId, toId, offer, request);
  if (err) return fail(err);

  const from = getPlayer(state, fromId)!;
  const to = getPlayer(state, toId)!;
  from.tradesProposedThisTurn += 1;

  const tradeId = `trade-${state.nextTradeSeq++}`;
  state.pendingTrades.push({
    id: tradeId,
    fromPlayerId: fromId,
    toPlayerId: toId,
    offer: { cash: offer.cash, properties: offer.properties.slice() },
    request: { cash: request.cash, properties: request.properties.slice() },
    createdAtMs: nowMs,
  });

  return ok([
    emitEvent(
      state,
      nowMs,
      "trade_proposed",
      `${from.name} proposed a trade to ${to.name} (${tradeId}).`,
      fromId,
      { tradeId, toPlayerId: toId, offer, request },
    ),
  ]);
}

/** Accepts a pending trade offer after re-validating ownership, buildings, mortgages, and balance. */
export function acceptTrade(
  state: GameState,
  playerId: string,
  tradeId: string,
  nowMs = Date.now(),
): ActionResult {
  const blocked = ensureNotPausedOrOver(state);
  if (blocked) return fail(blocked);

  const idx = state.pendingTrades.findIndex((t) => t.id === tradeId);
  if (idx === -1) return fail("Trade offer not found or already closed.");
  const trade = state.pendingTrades[idx]!;
  if (trade.toPlayerId !== playerId) return fail("Only the trade recipient can accept it.");

  const from = getPlayer(state, trade.fromPlayerId);
  const to = getPlayer(state, trade.toPlayerId);
  const failEvents: GameEvent[] = [];
  if (!from || from.bankrupt || !to || to.bankrupt) {
    cancelPendingTradeAt(state, idx, nowMs, failEvents);
    return { ok: false, error: "One of the traders is no longer active.", events: failEvents };
  }

  const phaseErr = tradePhaseError(state, trade.fromPlayerId);
  if (phaseErr) {
    cancelPendingTradeAt(state, idx, nowMs, failEvents);
    return { ok: false, error: `Trade offer expired: ${phaseErr}`, events: failEvents };
  }

  if (
    !Number.isInteger(trade.offer.cash) ||
    !Number.isInteger(trade.request.cash) ||
    trade.offer.cash < 0 ||
    trade.request.cash < 0
  ) {
    cancelPendingTradeAt(state, idx, nowMs, failEvents);
    return {
      ok: false,
      error: "Trade cash amounts must be non-negative integers.",
      events: failEvents,
    };
  }

  // Re-validate cash, ownership, buildings, and mortgage constraints atomically
  const teammateTrade = areTeammates(state, from.id, to.id);
  if (from.cash < trade.offer.cash || to.cash < trade.request.cash) {
    cancelPendingTradeAt(state, idx, nowMs, failEvents);
    return { ok: false, error: "A player no longer has enough cash for this trade.", events: failEvents };
  }

  const verifySide = (side: TradeOfferSide, ownerId: string): string | null => {
    for (const pos of side.properties) {
      if (!isValidBoardPosition(pos)) return "Invalid trade property.";
      const sp = getSpace(pos);
      if (sp.kind !== "company") return "Invalid trade property.";
      const prop = state.properties[pos]!;
      if (prop.ownerId !== ownerId) return `${sp.name} is no longer owned by the trader.`;
      if (sp.buildCost !== null && groupHasBuildings(state.properties, sp.group)) {
        return `${PROPERTY_GROUPS[sp.group].name} now has buildings and cannot be traded.`;
      }
      if (prop.mortgaged && !teammateTrade) {
        return `${sp.name} is now mortgaged and cannot be traded.`;
      }
    }
    return null;
  };
  const vErr = verifySide(trade.offer, from.id) ?? verifySide(trade.request, to.id);
  if (vErr) {
    cancelPendingTradeAt(state, idx, nowMs, failEvents);
    return { ok: false, error: vErr, events: failEvents };
  }

  // Execute swap
  from.cash = from.cash - trade.offer.cash + trade.request.cash;
  to.cash = to.cash - trade.request.cash + trade.offer.cash;
  for (const pos of trade.offer.properties) {
    state.properties[pos]!.ownerId = to.id;
  }
  for (const pos of trade.request.properties) {
    state.properties[pos]!.ownerId = from.id;
  }

  state.pendingTrades.splice(idx, 1);
  return ok([
    emitEvent(
      state,
      nowMs,
      "trade_accepted",
      `${to.name} accepted ${from.name}'s trade (${tradeId})!`,
      to.id,
      { tradeId, fromPlayerId: from.id, offer: trade.offer, request: trade.request },
    ),
  ]);
}

/** Declines a pending trade offer. */
export function declineTrade(
  state: GameState,
  playerId: string,
  tradeId: string,
  nowMs = Date.now(),
): ActionResult {
  const idx = state.pendingTrades.findIndex((t) => t.id === tradeId);
  if (idx === -1) return fail("Trade offer not found.");
  const trade = state.pendingTrades[idx]!;
  if (trade.toPlayerId !== playerId) return fail("Only the trade recipient can decline it.");

  state.pendingTrades.splice(idx, 1);
  return ok([
    emitEvent(
      state,
      nowMs,
      "trade_declined",
      `${getPlayer(state, playerId)?.name ?? playerId} declined trade ${tradeId}.`,
      playerId,
      { tradeId },
    ),
  ]);
}

/** Cancels a trade offer created by the proposer. */
export function cancelTrade(
  state: GameState,
  playerId: string,
  tradeId: string,
  nowMs = Date.now(),
): ActionResult {
  const idx = state.pendingTrades.findIndex((t) => t.id === tradeId);
  if (idx === -1) return fail("Trade offer not found.");
  const trade = state.pendingTrades[idx]!;
  if (trade.fromPlayerId !== playerId) return fail("Only the proposer can cancel this trade.");

  state.pendingTrades.splice(idx, 1);
  return ok([
    emitEvent(
      state,
      nowMs,
      "trade_cancelled",
      `${getPlayer(state, playerId)?.name ?? playerId} cancelled trade ${tradeId}.`,
      playerId,
      { tradeId },
    ),
  ]);
}

/** Pays off an open Debt Resolution once the debtor has raised enough cash. */
export function payDebt(
  state: GameState,
  playerId: string,
  nowMs = Date.now(),
  rng: Rng = defaultRng,
): ActionResult {
  const blocked = ensureNotPausedOrOver(state);
  if (blocked) return fail(blocked);
  if (state.phase.kind !== "debt") return fail("No debt resolution is active.");

  const debt: DebtState = state.phase;
  if (debt.debtorId !== playerId) return fail("This debt does not belong to you.");

  const debtor = getPlayer(state, debt.debtorId);
  if (!debtor || debtor.bankrupt) return fail("The debtor is no longer active in this game.");
  if (debtor.cash < debt.amountOwed) {
    return fail(
      `Still short $${(debt.amountOwed - debtor.cash).toLocaleString()} (cash: $${debtor.cash.toLocaleString()}, owed: $${debt.amountOwed.toLocaleString()}).`,
    );
  }

  const events: GameEvent[] = [];
  const creditor = debt.creditorId ? getPlayer(state, debt.creditorId) ?? null : null;

  debtor.cash -= debt.amountOwed;
  if (creditor && !creditor.bankrupt) {
    if (debt.isRent) {
      const elapsedMin = getActiveElapsedMinutes(state, nowMs);
      const taxRate = getRentTaxRate(state.rules, elapsedMin);
      const { taxAmount, netToOwner } = applyRentTax(debt.amountOwed, taxRate);
      creditor.cash += netToOwner;
      events.push(
        emitEvent(
          state,
          nowMs,
          "rent_paid",
          taxAmount > 0
            ? `${debtor.name} paid $${debt.amountOwed.toLocaleString()} rent to ${creditor.name} (${debt.reason}). Bank took $${taxAmount.toLocaleString()} tax (${Math.round(taxRate * 100)}%).`
            : `${debtor.name} paid $${debt.amountOwed.toLocaleString()} rent to ${creditor.name} (${debt.reason}).`,
          debtor.id,
          { creditorId: creditor.id, grossRent: debt.amountOwed, taxAmount, netToOwner, taxRate },
        ),
      );
    } else {
      creditor.cash += debt.amountOwed;
    }
  }

  events.push(
    emitEvent(
      state,
      nowMs,
      "debt_cleared",
      `${debtor.name} cleared their $${debt.amountOwed.toLocaleString()} debt (${debt.reason}).`,
      debtor.id,
      { amount: debt.amountOwed, creditorId: debt.creditorId },
    ),
  );

  cancelAllTrades(state, nowMs, events);
  resumeAfterDebt(state, debtor, debt.onResolved, nowMs, rng, events);
  return settleAndOk(state, nowMs, events);
}

function resumeAfterDebt(
  state: GameState,
  debtor: PlayerState,
  onResolved: DebtState["onResolved"],
  nowMs: number,
  rng: Rng,
  events: GameEvent[],
): void {
  switch (onResolved.type) {
    case "post_roll": {
      if (getCurrentPlayer(state).id === debtor.id) {
        finishLandingOrRunM1(state, debtor, state.lastRoll?.total ?? 0, nowMs, rng, events, 0);
      } else {
        state.phase = { kind: "post_roll" };
      }
      return;
    }
    case "auction_win": {
      const prop = state.properties[onResolved.position]!;
      prop.ownerId = debtor.id;
      prop.buildingLevel = 0;
      prop.mortgaged = false;
      prop.mortgageRoundsLeft = null;
      if (onResolved.queuedAuctions && onResolved.queuedAuctions.length > 0) {
        state.auctionQueue = [...onResolved.queuedAuctions, ...state.auctionQueue];
      }
      if (!drainAuctionQueue(state, nowMs, events)) {
        resumeAfterAuction(state, onResolved.resumePhase, nowMs, rng, events);
      }
      return;
    }
    case "after_jail_mandatory_fine": {
      debtor.inJail = false;
      debtor.jailAttempts = 0;
      const move = advanceBy(debtor.position, onResolved.dice.die1 + onResolved.dice.die2);
      moveAndResolve(
        state,
        debtor,
        move.position,
        move.passedGo,
        onResolved.dice.total,
        nowMs,
        rng,
        events,
      );
      return;
    }
    case "pay_each_remaining": {
      for (const tid of onResolved.remainingTargets) {
        const target = getPlayer(state, tid);
        if (target && !target.bankrupt && target.id !== debtor.id) {
          target.cash += onResolved.perTargetAmount;
          events.push(
            emitEvent(
              state,
              nowMs,
              "info",
              `${debtor.name} paid $${onResolved.perTargetAmount.toLocaleString()} to ${target.name} (${onResolved.source}).`,
              debtor.id,
              { targetId: target.id, amount: onResolved.perTargetAmount },
            ),
          );
        } else {
          // A target left the game while the debt was open: refund that share to the payer.
          debtor.cash += onResolved.perTargetAmount;
          events.push(
            emitEvent(
              state,
              nowMs,
              "info",
              `${debtor.name} was refunded $${onResolved.perTargetAmount.toLocaleString()} for an eliminated target (${onResolved.source}).`,
              debtor.id,
              { refund: onResolved.perTargetAmount },
            ),
          );
        }
      }
      finishLandingOrRunM1(
        state,
        debtor,
        onResolved.diceTotal ?? state.lastRoll?.total ?? 0,
        nowMs,
        rng,
        events,
        0,
      );
      return;
    }
    case "collect_remaining": {
      const collector = getPlayer(state, onResolved.collectorId);
      if (!collector || collector.bankrupt || collector.id === debtor.id) {
        state.phase = { kind: "post_roll" };
        return;
      }
      collectFromOpponents(
        state,
        collector,
        onResolved.remainingTargets,
        onResolved.perTargetAmount,
        onResolved.source,
        onResolved.diceTotal,
        nowMs,
        rng,
        events,
        0,
      );
      return;
    }
  }
}

/**
 * Resolves the continuation of a debt when its (non-current) debtor is eliminated
 * without paying. The current player's interrupted action/turn continues.
 */
function resumeFailedDebt(
  state: GameState,
  debt: DebtState,
  nowMs: number,
  rng: Rng,
  events: GameEvent[],
): void {
  const onResolved = debt.onResolved;
  switch (onResolved.type) {
    case "collect_remaining": {
      const collector = getPlayer(state, onResolved.collectorId);
      if (!collector || collector.bankrupt) {
        state.phase = { kind: "post_roll" };
        return;
      }
      collectFromOpponents(
        state,
        collector,
        onResolved.remainingTargets,
        onResolved.perTargetAmount,
        onResolved.source,
        onResolved.diceTotal,
        nowMs,
        rng,
        events,
        0,
      );
      return;
    }
    case "auction_win": {
      const company = getCompany(onResolved.position);
      if (onResolved.reason === "mortgage_expired" || onResolved.reason === "own_mortgage") {
        releaseMortgageAuctionProperty(state, onResolved.position, onResolved.auctionOriginPlayerId);
      }
      events.push(
        emitEvent(
          state,
          nowMs,
          "auction_unsold",
          `Auction for ${company.name} ended without a sale; the winner could not complete payment.`,
          undefined,
          { position: onResolved.position },
        ),
      );
      if (onResolved.queuedAuctions && onResolved.queuedAuctions.length > 0) {
        state.auctionQueue = [...onResolved.queuedAuctions, ...state.auctionQueue];
      }
      if (!drainAuctionQueue(state, nowMs, events)) {
        resumeAfterAuction(state, onResolved.resumePhase, nowMs, rng, events);
      }
      return;
    }
    case "post_roll": {
      const current = getCurrentPlayer(state);
      if (!current.bankrupt) {
        finishLandingOrRunM1(state, current, state.lastRoll?.total ?? 0, nowMs, rng, events, 0);
      } else {
        state.phase = { kind: "post_roll" };
      }
      return;
    }
    case "pay_each_remaining":
    case "after_jail_mandatory_fine": {
      state.phase = { kind: "post_roll" };
      return;
    }
  }
}

function isGameOver(state: GameState): boolean {
  return state.phase.kind === "game_over";
}

/** Voluntarily surrenders (bankrupts) a player. */
export function surrender(
  state: GameState,
  playerId: string,
  nowMs = Date.now(),
  rng: Rng = defaultRng,
): ActionResult {
  if (state.phase.kind === "game_over") return fail("The game is already over.");
  const player = getPlayer(state, playerId);
  if (!player || player.bankrupt) return fail("Player is already eliminated.");

  const events: GameEvent[] = [];
  const openDebt = state.phase.kind === "debt" ? state.phase : null;
  const creditorId = openDebt && openDebt.debtorId === playerId ? openDebt.creditorId : null;

  executeBankruptcy(state, playerId, creditorId, "surrendered", nowMs, events);

  if (!isGameOver(state)) {
    // Remove the player from the live auction (possibly ending it) and every queued auction.
    removePlayerFromAuctions(state, playerId, nowMs, rng, events);
  }
  if (isGameOver(state)) {
    expireInvalidTrades(state, nowMs, events);
    return ok(events);
  }
  // If a non-current debtor surrendered, the current player's interrupted resolution continues.
  if (openDebt && openDebt.debtorId === playerId && state.phase.kind === "debt") {
    resumeFailedDebt(state, openDebt, nowMs, rng, events);
  }
  updateTurnTimerSuspension(state, nowMs);
  settleIfCurrentBankrupt(state, nowMs, events);
  expireInvalidTrades(state, nowMs, events);
  return ok(events);
}

/** Ticks down mortgaged properties owned by `ownerId`, queuing forced auctions when countdown hits 0. */
function tickMortgagesForPlayer(
  state: GameState,
  ownerId: string,
  nowMs: number,
  events: GameEvent[],
): void {
  const expiredPositions: number[] = [];
  for (const prop of Object.values(state.properties)) {
    if (prop.ownerId !== ownerId || !prop.mortgaged || prop.mortgageRoundsLeft === null) continue;
    prop.mortgageRoundsLeft -= 1;
    if (prop.mortgageRoundsLeft <= 0) {
      expiredPositions.push(prop.position);
    }
  }

  for (const pos of expiredPositions) {
    const company = getCompany(pos);
    events.push(
      emitEvent(
        state,
        nowMs,
        "mortgage_expired",
        `Mortgage on ${company.name} expired! Sending to forced auction (starting at $${getAuctionOpeningBid(company.price, state.rules).toLocaleString()}).`,
        ownerId,
        { position: pos },
      ),
    );
    // Park the countdown at max while the forced auction is active/queued so it is not stale.
    const expiredProp = state.properties[pos]!;
    expiredProp.mortgageRoundsLeft = state.rules.mortgageDurationRounds;
    startAuction(state, pos, "mortgage_expired", ownerId, "after_mortgage_tick", nowMs, events);
  }
}

/** Resets per-turn allowances/flags for the player whose turn is starting. */
function resetTurnFlags(player: PlayerState): void {
  player.tradesProposedThisTurn = 0;
  player.builtGroupsThisTurn = [];
  player.soldBuildingThisTurn = false;
}

/** Advances the turn when the current player was eliminated mid-action (not during a live auction). */
function settleIfCurrentBankrupt(state: GameState, nowMs: number, events: GameEvent[]): void {
  if (state.phase.kind === "game_over") return;
  const current = getCurrentPlayer(state);
  if (!current.bankrupt) return;
  if (state.phase.kind === "auction") return;
  advanceToNextTurn(state, nowMs, events);
}

/** Settles after a resolution, expires invalid trades, and returns the action result. */
function settleAndOk(state: GameState, nowMs: number, events: GameEvent[]): ActionResult {
  updateTurnTimerSuspension(state, nowMs);
  settleIfCurrentBankrupt(state, nowMs, events);
  expireInvalidTrades(state, nowMs, events);
  return ok(events);
}

/** Advances play to the next active player (or grants extra turn on doubles). */
function advanceToNextTurn(state: GameState, nowMs: number, events: GameEvent[]): void {
  if (checkVictory(state, nowMs, events)) return;

  const current = getCurrentPlayer(state);
  resetTurnFlags(current);
  cancelAllTrades(state, nowMs, events);
  state.auctionQueue = [];
  state.pendingM1PlayerId = null;
  state.turnTimeoutCharged = false;
  state.turnTimerSuspendedAtMs = null;

  if (!current.bankrupt && state.extraTurnGranted && !current.inJail) {
    state.extraTurnGranted = false;
    state.phase = { kind: "pre_roll" };
    state.turnStartedAtMs = timerNow(state, nowMs);
    resetTurnFlags(current);
    events.push(
      emitEvent(state, nowMs, "turn_started", `${current.name} gets an extra turn for rolling doubles!`, current.id),
    );
    return;
  }

  state.extraTurnGranted = false;
  const n = state.players.length;
  let nextIdx = (state.currentPlayerIndex + 1) % n;
  let safety = 0;
  while (state.players[nextIdx]!.bankrupt && safety < n) {
    nextIdx = (nextIdx + 1) % n;
    safety += 1;
  }

  if (nextIdx <= state.currentPlayerIndex) {
    state.round += 1;
  }
  state.currentPlayerIndex = nextIdx;
  state.turnStartedAtMs = timerNow(state, nowMs);

  const nextPlayer = getCurrentPlayer(state);
  resetTurnFlags(nextPlayer);
  state.phase = { kind: nextPlayer.inJail ? "jail_turn" : "pre_roll" };
  events.push(
    emitEvent(
      state,
      nowMs,
      "turn_started",
      `${nextPlayer.name}'s turn (Round ${state.round}).`,
      nextPlayer.id,
      { round: state.round },
    ),
  );

  // Decrement mortgage countdowns for the player starting their turn
  tickMortgagesForPlayer(state, nextPlayer.id, nowMs, events);
  updateTurnTimerSuspension(state, nowMs);
}

/** Ends the current player's turn after resolving their roll. */
export function endTurn(state: GameState, playerId: string, nowMs = Date.now()): ActionResult {
  const blocked = ensureNotPausedOrOver(state);
  if (blocked) return fail(blocked);
  if (state.phase.kind !== "post_roll") {
    return fail(`Cannot end turn during phase "${state.phase.kind}".`);
  }

  const current = getCurrentPlayer(state);
  if (current.id !== playerId) return fail("It is not your turn.");
  if (current.bankrupt) return fail("You are bankrupt and can no longer take actions.");

  const events: GameEvent[] = [];
  advanceToNextTurn(state, nowMs, events);
  return settleAndOk(state, nowMs, events);
}

/** Requests a unanimous pause vote (30s timeout). */
export function requestPause(state: GameState, playerId: string, nowMs = Date.now()): ActionResult {
  if (state.phase.kind === "game_over") return fail("The game is already over.");
  if (state.paused) return fail("The game is already paused.");
  if (state.pauseVote) return fail("A pause vote is already in progress.");

  const player = getPlayer(state, playerId);
  if (!player || player.bankrupt) return fail("Only active players can request a pause.");

  const active = getActivePlayers(state).filter((p) => !p.isBot);
  if (active.length === 0) {
    return fail("No human players are available to pause the game.");
  }
  const events: GameEvent[] = [
    emitEvent(
      state,
      nowMs,
      "pause_requested",
      `${player.name} requested to pause the game (${state.rules.pauseVoteTimerSeconds}s to vote).`,
      player.id,
    ),
  ];

  state.pauseVote = {
    requestedBy: playerId,
    approvals: [playerId],
    startedAtMs: nowMs,
    deadlineMs: nowMs + state.rules.pauseVoteTimerSeconds * 1000,
  };

  if (active.every((p) => state.pauseVote!.approvals.includes(p.id))) {
    pauseGameNow(state, nowMs, events);
  } else {
    // Freeze the turn clock for as long as the vote is open.
    updateTurnTimerSuspension(state, nowMs);
  }
  return ok(events);
}

/** Votes yes/no on an active pause vote. */
export function votePause(
  state: GameState,
  playerId: string,
  approve: boolean,
  nowMs = Date.now(),
): ActionResult {
  if (!state.pauseVote) return fail("No pause vote is active.");

  // A vote that has passed its deadline is already declined, even if the tick that
  // settles it has not run yet. Close it at the deadline so a late approval cannot
  // turn a timed-out vote into a pause (and cannot credit time beyond the deadline).
  if (nowMs >= state.pauseVote.deadlineMs) {
    const deadlineMs = state.pauseVote.deadlineMs;
    state.pauseVote = null;
    updateTurnTimerSuspension(state, deadlineMs);
    return ok([emitEvent(state, nowMs, "info", "Pause vote timed out and was declined.")]);
  }

  const player = getPlayer(state, playerId);
  if (!player || player.bankrupt) return fail("Only active players can vote.");

  const events: GameEvent[] = [];
  if (!approve) {
    state.pauseVote = null;
    updateTurnTimerSuspension(state, nowMs);
    events.push(emitEvent(state, nowMs, "info", `${player.name} declined the pause request.`, player.id));
    return ok(events);
  }

  if (!state.pauseVote.approvals.includes(playerId)) {
    state.pauseVote.approvals.push(playerId);
  }

  const activeHumans = getActivePlayers(state).filter((p) => !p.isBot);
  if (activeHumans.every((p) => state.pauseVote!.approvals.includes(p.id))) {
    pauseGameNow(state, nowMs, events);
  }
  return ok(events);
}

function pauseGameNow(state: GameState, nowMs: number, events: GameEvent[]): void {
  state.elapsedActiveMs = getActiveElapsedMs(state, nowMs);
  state.paused = true;
  state.pausedAtMs = nowMs;
  state.pauseVote = null;
  state.resumeConfirmations = [];
  // Closing the vote resumes the clock; the pause then freezes it again via pausedAtMs.
  updateTurnTimerSuspension(state, nowMs);
  events.push(emitEvent(state, nowMs, "game_paused", "Game paused! All players must confirm to resume."));
}

/** Confirms readiness to resume a paused game. */
export function confirmResume(state: GameState, playerId: string, nowMs = Date.now()): ActionResult {
  if (!state.paused) return fail("The game is not paused.");
  const player = getPlayer(state, playerId);
  if (!player || player.bankrupt) return fail("Only active players can resume.");

  const events: GameEvent[] = [];
  if (!state.resumeConfirmations.includes(playerId)) {
    state.resumeConfirmations.push(playerId);
    events.push(
      emitEvent(state, nowMs, "resume_confirmed", `${player.name} is ready to resume.`, player.id),
    );
  }

  const activeHumans = getActivePlayers(state).filter((p) => !p.isBot);
  if (activeHumans.every((p) => state.resumeConfirmations.includes(p.id))) {
    unpauseGame(state, nowMs);
    events.push(emitEvent(state, nowMs, "game_resumed", "All players confirmed — game resumed!"));
  }
  return ok(events);
}

/**
 * Handles timer expiration for pause votes, auctions, debt resolution, and turns.
 * Call this periodically from the Discord session manager.
 */
export function handleTimeout(
  state: GameState,
  nowMs = Date.now(),
  rng: Rng = defaultRng,
): ActionResult {
  if (state.phase.kind === "game_over") return ok([]);
  const events: GameEvent[] = [];

  if (state.pauseVote && nowMs >= state.pauseVote.deadlineMs) {
    // The vote expires at its deadline; the turn clock is only frozen until then even if
    // this tick arrives late.
    const voteDeadlineMs = state.pauseVote.deadlineMs;
    state.pauseVote = null;
    updateTurnTimerSuspension(state, voteDeadlineMs);
    events.push(emitEvent(state, nowMs, "info", "Pause vote timed out and was declined."));
  }

  if (state.paused) return ok(events);
  // A pause vote freezes the turn clock; only an auction/debt deadline keeps running during it.
  if (state.pauseVote && state.phase.kind !== "auction" && state.phase.kind !== "debt") {
    return ok(events);
  }

  // Auctions and debts have their own deadlines; the turn timer is not evaluated during them.
  if (state.phase.kind === "auction" && state.phase.deadlineMs !== null && nowMs >= state.phase.deadlineMs) {
    sanitizeActiveAuction(state, nowMs, rng, events);
    if (state.phase.kind === "auction") {
      const bidderId = state.phase.eligibleOrder[state.phase.currentBidderIndex];
      if (bidderId) {
        const res = passAuction(state, bidderId, nowMs, rng);
        events.push(...res.events);
      } else {
        finalizeAuction(state, state.phase, nowMs, events, rng);
      }
    }
    return settleAndOk(state, nowMs, events);
  }

  if (state.phase.kind === "debt" && state.phase.deadlineMs !== null && nowMs >= state.phase.deadlineMs) {
    const debt = state.phase;
    const debtor = getPlayer(state, debt.debtorId);
    if (!debtor) {
      state.phase = { kind: "post_roll" };
      return settleAndOk(state, nowMs, events);
    }
    if (debtor.cash >= debt.amountOwed) {
      const res = payDebt(state, debtor.id, nowMs, rng);
      events.push(...res.events);
      return settleAndOk(state, nowMs, events);
    }
    executeBankruptcy(state, debtor.id, debt.creditorId, `${debt.reason} (debt timer expired)`, nowMs, events);
    if (!isGameOver(state)) {
      // Non-current debtors (e.g. collect_from_each targets) leave the current player's resolution running.
      if (state.phase.kind === "debt") {
        resumeFailedDebt(state, debt, nowMs, rng, events);
      }
      settleIfCurrentBankrupt(state, nowMs, events);
    }
    return settleAndOk(state, nowMs, events);
  }

  const current = getCurrentPlayer(state);
  if (current.bankrupt) {
    return settleAndOk(state, nowMs, events);
  }

  const turnPhase =
    state.phase.kind === "pre_roll" ||
    state.phase.kind === "jail_turn" ||
    state.phase.kind === "buy_decision" ||
    state.phase.kind === "casino" ||
    state.phase.kind === "speed_bus_choice" ||
    state.phase.kind === "speed_triple_choice" ||
    state.phase.kind === "post_roll";
  if (!turnPhase) return settleAndOk(state, nowMs, events);

  const turnDeadline = state.turnStartedAtMs + state.rules.turnTimerSeconds * 1000;
  const timedOut = state.turnTimeoutCharged || nowMs >= turnDeadline;
  if (!timedOut) return ok(events);

  if (!state.turnTimeoutCharged) {
    state.turnTimeoutCharged = true;
    current.consecutiveTimeouts += 1;
    events.push(
      emitEvent(
        state,
        nowMs,
        "player_timeout",
        `${current.name} ran out of time (${current.consecutiveTimeouts}/${state.rules.maxConsecutiveTimeouts}).`,
        current.id,
      ),
    );

    if (current.consecutiveTimeouts >= state.rules.maxConsecutiveTimeouts) {
      // Defensive: open debt is not reachable from turn-active phases.
      const creditorId = state.phase.kind === "debt" ? state.phase.creditorId : null;
      executeBankruptcy(
        state,
        current.id,
        creditorId,
        `${state.rules.maxConsecutiveTimeouts} consecutive missed turns`,
        nowMs,
        events,
      );
      return settleAndOk(state, nowMs, events);
    }
  }

  // Auto-play the default action for the current phase (also on later ticks after a timeout).
  switch (state.phase.kind) {
    case "buy_decision": {
      const res = declineProperty(state, current.id, nowMs, rng);
      events.push(...res.events);
      break;
    }
    case "casino": {
      const res = skipCasino(state, current.id, nowMs);
      events.push(...res.events);
      break;
    }
    case "speed_bus_choice": {
      const res = chooseSpeedBusMove(state, current.id, "sum", nowMs, rng);
      events.push(...res.events);
      break;
    }
    case "speed_triple_choice": {
      const res = chooseSpeedTripleTarget(state, current.id, POSITION_GO, nowMs, rng);
      events.push(...res.events);
      break;
    }
    case "pre_roll":
    case "jail_turn": {
      const missedCount = current.consecutiveTimeouts;
      const rolled = rollDice(state, current.id, nowMs, rng);
      events.push(...rolled.events);
      if (!current.bankrupt) current.consecutiveTimeouts = missedCount;
      break;
    }
    case "post_roll": {
      const res = endTurn(state, current.id, nowMs);
      events.push(...res.events);
      break;
    }
  }
  return settleAndOk(state, nowMs, events);
}
