import {
  getCompany,
  getUnmortgageCost,
  groupHasBuildings,
  groupHasMortgage,
  ownsFullGroup,
  PROPERTY_GROUPS,
} from "./board.js";
import {
  acceptTrade,
  buildUpgrade,
  buyProperty,
  chooseSpeedBusMove,
  chooseSpeedTripleTarget,
  declineProperty,
  declineTrade,
  endTurn,
  mortgageProperty,
  passAuction,
  payDebt,
  payJailFine,
  placeAuctionBid,
  playCasino,
  rollDice,
  sellBuilding,
  skipCasino,
  surrender,
  tradePhaseError,
  unmortgageProperty,
  useJailFreeCard,
} from "./actions.js";
import { getActivePlayers, getCurrentPlayer, getPlayer } from "./helpers.js";
import { defaultRng, type Rng } from "./rng.js";
import type { ActionResult, BotDifficulty, GameState, PlayerState, PropertyGroupId } from "./types.js";

/**
 * Evaluates a company's strategic ceiling & cash cushion scaled to the game's starting cash
 * (matches monopoly-game.io/en bot design: reserve scales linearly with starting money).
 */
function getCashReserve(state: GameState, difficulty: BotDifficulty): number {
  const scale = state.rules.startingCash / 15000;
  const base = difficulty === "hard" ? 2500 : difficulty === "normal" ? 3000 : 3500;
  return Math.round(base * scale);
}

/** True if buying/winning `position` completes a monopoly for `playerId`. */
function completesGroup(state: GameState, playerId: string, position: number): boolean {
  const company = getCompany(position);
  const info = PROPERTY_GROUPS[company.group];
  return info.positions.every(
    (pos) => pos === position || state.properties[pos]?.ownerId === playerId,
  );
}

/** True if `position` would complete a monopoly for any opponent. */
function blocksOpponentGroup(state: GameState, playerId: string, position: number): boolean {
  return getActivePlayers(state).some(
    (p) => p.id !== playerId && completesGroup(state, p.id, position),
  );
}

/** Returns max building level this AI difficulty targets per monopoly. */
function getTargetBuildLevel(difficulty: BotDifficulty): number {
  switch (difficulty) {
    case "easy":
      return 2;
    case "normal":
      return 3;
    case "hard":
      return 5;
  }
}

/** Picks the best Casino numbers (null to skip) based on cash cushion. */
function decideCasino(state: GameState, player: PlayerState, rng: Rng): number[] | null {
  const reserve = getCashReserve(state, player.botDifficulty ?? "normal");
  if (player.cash < state.rules.casinoBetAmount + reserve) {
    return null;
  }
  const pickCount = player.botDifficulty === "hard" ? 3 : 2;
  const pool = [1, 2, 3, 4, 5, 6];
  const picks: number[] = [];
  for (let i = 0; i < pickCount; i++) {
    const idx = Math.floor(rng.next() * pool.length);
    picks.push(pool.splice(idx, 1)[0]!);
  }
  return picks;
}

/** Executes the next build/unmortgage step for a bot before rolling. */
function tryPreRollManagement(
  state: GameState,
  player: PlayerState,
  nowMs: number,
): ActionResult | null {
  const difficulty = player.botDifficulty ?? "normal";
  const reserve = getCashReserve(state, difficulty);

  // 1. Unmortgage endangered properties first (especially if mortgage timer <= 2)
  const mortgaged = Object.values(state.properties)
    .filter((p) => p.ownerId === player.id && p.mortgaged)
    .sort((a, b) => (a.mortgageRoundsLeft ?? 99) - (b.mortgageRoundsLeft ?? 99));

  for (const prop of mortgaged) {
    const cost = getUnmortgageCost(getCompany(prop.position));
    const urgent = (prop.mortgageRoundsLeft ?? 99) <= 2;
    if (player.cash >= cost + (urgent ? 0 : reserve)) {
      const res = unmortgageProperty(state, player.id, prop.position, nowMs);
      if (res.ok) return res;
    }
  }

  // 2. Build on owned monopolies up to difficulty's target level (Easy: 2, Normal: 3, Hard: 5)
  const maxTarget = getTargetBuildLevel(difficulty);
  const ownedGroups = (Object.keys(PROPERTY_GROUPS) as PropertyGroupId[]).filter((gid) => {
    const g = PROPERTY_GROUPS[gid];
    return (
      g.buildable &&
      ownsFullGroup(state.properties, player.id, gid) &&
      !groupHasMortgage(state.properties, gid)
    );
  });

  // Prioritize Social Networks (orange) & Cafes (pink) & Airlines (red)
  const priorityOrder: PropertyGroupId[] = [
    "social",
    "cafes",
    "airlines",
    "marketplaces",
    "technology",
    "automotive",
    "apparel",
    "supermarkets",
  ];
  ownedGroups.sort((a, b) => priorityOrder.indexOf(a) - priorityOrder.indexOf(b));

  for (const gid of ownedGroups) {
    const info = PROPERTY_GROUPS[gid];
    if (!info.buildCost || player.cash < info.buildCost + reserve * 0.5) continue;

    const candidates = info.positions
      .map((pos) => state.properties[pos]!)
      .filter((p) => p.buildingLevel < maxTarget)
      .sort((a, b) => a.buildingLevel - b.buildingLevel);

    for (const candidate of candidates) {
      const res = buildUpgrade(state, player.id, candidate.position, nowMs);
      if (res.ok) return res;
    }
  }

  return null;
}

/** Handles liquidating assets for a bot facing debt resolution. */
function handleBotDebt(
  state: GameState,
  player: PlayerState,
  amountOwed: number,
  nowMs: number,
  rng: Rng,
): ActionResult {
  if (player.cash >= amountOwed) {
    return payDebt(state, player.id, nowMs, rng);
  }

  // 1. Mortgage bare unmortgaged properties without buildings first (cheaper liquidity)
  const mortgageCandidates = Object.values(state.properties)
    .filter((p) => {
      if (p.ownerId !== player.id || p.mortgaged) return false;
      const c = getCompany(p.position);
      return c.buildCost === null || !groupHasBuildings(state.properties, c.group);
    })
    .sort((a, b) => getCompany(a.position).price - getCompany(b.position).price);

  if (mortgageCandidates.length > 0) {
    const res = mortgageProperty(state, player.id, mortgageCandidates[0]!.position, nowMs);
    if (res.ok) return res;
  }

  // 2. Otherwise sell highest-level buildings first (respecting even building)
  const buildCandidates = Object.values(state.properties)
    .filter((p) => p.ownerId === player.id && p.buildingLevel > 0)
    .sort((a, b) => b.buildingLevel - a.buildingLevel);

  for (const cand of buildCandidates) {
    const res = sellBuilding(state, player.id, cand.position, nowMs);
    if (res.ok) return res;
  }

  return surrender(state, player.id, nowMs, rng);
}

/**
 * Computes and executes a single step for whichever bot currently needs to act.
 * Returns null if no bot is required to act right now.
 */
export function runBotStep(
  state: GameState,
  nowMs = Date.now(),
  rng: Rng = defaultRng,
): ActionResult | null {
  if (state.phase.kind === "game_over" || state.paused) return null;

  // Answer pending trades addressed to bots first
  const botTrade = state.pendingTrades.find((t) => getPlayer(state, t.toPlayerId)?.isBot);
  if (botTrade) {
    const bot = getPlayer(state, botTrade.toPlayerId)!;
    if (tradePhaseError(state, botTrade.fromPlayerId) !== null) {
      return declineTrade(state, bot.id, botTrade.id, nowMs);
    }
    const difficulty = bot.botDifficulty ?? "normal";
    // Accept trades that complete bot's monopoly or don't hand opponent a monopoly for cheap
    const completesBot = botTrade.offer.properties.some((p) => completesGroup(state, bot.id, p));
    const givesOppMonopoly = botTrade.request.properties.some((p) =>
      completesGroup(state, botTrade.fromPlayerId, p),
    );
    if (completesBot || (!givesOppMonopoly && (difficulty === "easy" || botTrade.offer.cash >= botTrade.request.cash))) {
      const accepted = acceptTrade(state, bot.id, botTrade.id, nowMs);
      if (accepted.ok) return accepted;
      // The offer may have expired while re-validating; make sure the bot still makes progress.
      const declined = declineTrade(state, bot.id, botTrade.id, nowMs);
      if (declined.ok) return declined;
      return { ok: true, events: accepted.events };
    }
    return declineTrade(state, bot.id, botTrade.id, nowMs);
  }

  switch (state.phase.kind) {
    case "auction": {
      const bidderId = state.phase.eligibleOrder[state.phase.currentBidderIndex];
      const bidder = bidderId ? getPlayer(state, bidderId) : undefined;
      if (!bidder || !bidder.isBot) return null;

      const difficulty = bidder.botDifficulty ?? "normal";
      const company = getCompany(state.phase.position);
      const completesMine = completesGroup(state, bidder.id, state.phase.position);
      const blocksOpp = blocksOpponentGroup(state, bidder.id, state.phase.position);

      let maxWilling = company.price * (difficulty === "easy" ? 0.85 : difficulty === "normal" ? 1.05 : 1.15);
      if (completesMine) maxWilling = company.price * 1.45;
      if (blocksOpp && difficulty === "hard") maxWilling = Math.max(maxWilling, company.price * 1.35);

      const reserve = getCashReserve(state, difficulty);
      const available = bidder.cash - (completesMine ? 0 : reserve * 0.4);
      const ceiling = Math.min(Math.floor(maxWilling), Math.floor(available));

      if (!state.phase.hasBid && state.phase.openingBid <= ceiling) {
        return placeAuctionBid(state, bidder.id, { amount: state.phase.openingBid }, nowMs, rng);
      }

      // Pick the smallest increment (+$2, +$10, +$50, +$100) that keeps pace cleanly
      const inc =
        state.phase.currentBid < company.price * 0.5 && state.phase.increments.includes(50)
          ? 50
          : state.phase.currentBid < company.price * 0.8 && state.phase.increments.includes(10)
            ? 10
            : Math.min(...state.phase.increments);

      if (state.phase.currentBid + inc <= ceiling) {
        return placeAuctionBid(state, bidder.id, { increment: inc }, nowMs, rng);
      }
      return passAuction(state, bidder.id, nowMs, rng);
    }

    case "debt": {
      const debtor = getPlayer(state, state.phase.debtorId);
      if (!debtor || !debtor.isBot) return null;
      return handleBotDebt(state, debtor, state.phase.amountOwed, nowMs, rng);
    }

    case "buy_decision": {
      const player = getPlayer(state, state.phase.playerId);
      if (!player || !player.isBot) return null;
      const difficulty = player.botDifficulty ?? "normal";
      const cashAfter = player.cash - state.phase.price;
      const scale = state.rules.startingCash / 15000;
      const buyComfort = 8000 * scale;

      if (
        cashAfter >= 0 &&
        (cashAfter >= buyComfort ||
          completesGroup(state, player.id, state.phase.position) ||
          (difficulty === "hard" && blocksOpponentGroup(state, player.id, state.phase.position)) ||
          cashAfter >= getCashReserve(state, difficulty) * 0.5)
      ) {
        return buyProperty(state, player.id, nowMs, rng);
      }
      return declineProperty(state, player.id, nowMs, rng);
    }

    case "casino": {
      const player = getPlayer(state, state.phase.playerId);
      if (!player || !player.isBot) return null;
      const picks = decideCasino(state, player, rng);
      if (picks) return playCasino(state, player.id, picks, nowMs, rng);
      return skipCasino(state, player.id, nowMs);
    }

    case "speed_bus_choice": {
      const player = getPlayer(state, state.phase.playerId);
      if (!player || !player.isBot) return null;
      return chooseSpeedBusMove(state, player.id, "sum", nowMs, rng);
    }

    case "speed_triple_choice": {
      const player = getPlayer(state, state.phase.playerId);
      if (!player || !player.isBot) return null;
      // Pick first unowned company, else GO
      const unowned = Object.values(state.properties).find((p) => p.ownerId === null);
      return chooseSpeedTripleTarget(state, player.id, unowned?.position ?? 0, nowMs, rng);
    }

    case "jail_turn": {
      const player = getCurrentPlayer(state);
      if (!player.isBot) return null;
      const earlyGame = state.round <= 15;
      if (earlyGame && player.getOutOfJailFreeCards > 0) {
        return useJailFreeCard(state, player.id, nowMs);
      }
      if (earlyGame && player.cash >= state.rules.jailFine + 2000) {
        return payJailFine(state, player.id, nowMs);
      }
      return rollDice(state, player.id, nowMs, rng);
    }

    case "pre_roll": {
      const player = getCurrentPlayer(state);
      if (!player.isBot) return null;
      const managed = tryPreRollManagement(state, player, nowMs);
      if (managed) return managed;
      return rollDice(state, player.id, nowMs, rng);
    }

    case "post_roll": {
      const player = getCurrentPlayer(state);
      if (!player.isBot) return null;
      return endTurn(state, player.id, nowMs);
    }
  }
}
