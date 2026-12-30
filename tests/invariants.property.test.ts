/**
 * Permanent property/invariant suite for the Monopolymon engine.
 *
 * Layers:
 *   1. Seeded AI rollouts across every mode, checked after every action
 *      (state invariant + transition invariant + event-seq accounting) and
 *      required to terminate.
 *   2. Deterministic adversarial fuzz of legal-ish actions (auctions, trades,
 *      pause votes, timeouts, surrenders) with coverage assertions so the
 *      generator cannot silently become vacuous.
 *   3. Pure-rules oracles (rent/tax/deck/trade-balance/mode constants).
 *   4. Exact ledger deltas (trade, build/sell, mortgage, auction, debt,
 *      bankruptcy) and UI-helper/action parity.
 *   5. Determinism of "same seed + same actions => same digest".
 *
 * The invariant checker lives in tests/helpers/invariants.ts.
 */
import { describe, expect, it } from "vitest";
import {
  acceptTrade,
  applyRentTax,
  buildUpgrade,
  buyProperty,
  calculateRent,
  cancelTrade,
  CHANCE_CARDS,
  chooseSpeedBusMove,
  chooseSpeedTripleTarget,
  COMPANY_SPACES,
  confirmResume,
  createChanceDeck,
  createGame,
  createInitialProperties,
  createRulesConfig,
  createSeededRng,
  declineProperty,
  declineTrade,
  drawChanceCard,
  endTurn,
  evaluateTradeBalance,
  executeBankruptcy,
  getAuctionOpeningBid,
  getMortgageableProperties,
  getRentTaxRate,
  getUnmortgageableProperties,
  getUnmortgageCost,
  getUpgradableProperties,
  handleTimeout,
  mortgageProperty,
  payDebt,
  payJailFine,
  passAuction,
  placeAuctionBid,
  playCasino,
  PROPERTY_GROUPS,
  proposeTrade,
  requestPause,
  returnJailCardToDiscard,
  rollDice,
  runBotStep,
  sellBuilding,
  skipCasino,
  surrender,
  unmortgageProperty,
  useJailFreeCard,
  votePause,
  type CustomRulesOverrides,
  type GameMode,
  type GameState,
  type PlayerCreateInput,
  type Rng,
} from "../src/engine/index.js";
import {
  checkEventAccounting,
  checkInvariants,
  checkTransition,
  formatViolations,
  type Violation,
} from "./helpers/invariants.js";

// ---------------------------------------------------------------------------
// Fixtures / helpers
// ---------------------------------------------------------------------------

const DIFFS = ["hard", "normal", "easy"] as const;

function makePlayers(n: number, opts: { bots?: boolean; teams?: boolean } = {}): PlayerCreateInput[] {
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
  seed = 1,
  opts: { bots?: boolean; teams?: boolean; customRules?: CustomRulesOverrides } = {},
): GameState {
  return createGame({
    id: `prop-${mode}-${n}-${seed}`,
    mode,
    players: makePlayers(n, opts),
    nowMs: 0,
    rng: createSeededRng(seed),
    ...(opts.customRules ? { customRules: opts.customRules } : {}),
  });
}

function rngOf(values: number[]): Rng {
  let i = 0;
  return {
    next: () => values[i++] ?? values[values.length - 1] ?? 0,
  };
}

function violationText(prefix: string, violations: readonly Violation[]): string {
  return `${prefix}\n${formatViolations(violations)}`;
}

// ===========================================================================
// 1. Seeded AI rollouts
// ===========================================================================

interface RolloutSpec {
  name: string;
  mode: GameMode;
  n: number;
  seeds: number[];
  maxSteps: number;
  customRules?: CustomRulesOverrides;
}

const ROLLOUTS: RolloutSpec[] = [
  { name: "classic-2", mode: "classic", n: 2, seeds: [101, 5101], maxSteps: 3000 },
  { name: "classic-3", mode: "classic", n: 3, seeds: [202, 5202], maxSteps: 3000 },
  { name: "classic-4", mode: "classic", n: 4, seeds: [303, 5303], maxSteps: 3000 },
  { name: "speed-3", mode: "speed", n: 3, seeds: [404, 5404], maxSteps: 3000 },
  { name: "showdown-3", mode: "showdown", n: 3, seeds: [505, 5505], maxSteps: 3000 },
  { name: "team2v2", mode: "team2v2", n: 4, seeds: [606, 5606], maxSteps: 3000 },
  {
    name: "custom-3",
    mode: "custom",
    n: 3,
    seeds: [707, 5708],
    maxSteps: 3000,
    customRules: {
      baseMode: "classic",
      startingCash: 10000,
      turnTimerSeconds: 30,
      speedDieEnabled: true,
      speedDieJoinRound: 2,
      buildEvenly: false,
      auctionOwnMortgage: true,
      fieldDestructionCard: true,
      mortgageDurationRounds: 3,
    },
  },
];

interface RolloutOutcome {
  state: GameState;
  steps: number;
  failures: string[];
  digests: string[];
}

function runAiRollout(spec: RolloutSpec, seed: number): RolloutOutcome {
  const rng = createSeededRng(seed);
  let now = 0;
  const state = createGame({
    id: `rollout-${spec.name}-${seed}`,
    mode: spec.mode,
    players: makePlayers(spec.n, { bots: true, teams: spec.mode === "team2v2" }),
    nowMs: 0,
    rng,
    ...(spec.customRules ? { customRules: spec.customRules } : {}),
  });
  const failures: string[] = [];
  const digests: string[] = [];
  const fail = (msg: string): void => {
    if (failures.length < 8) failures.push(msg);
  };
  const initial = checkInvariants(state);
  if (initial.length > 0) fail(violationText(`[${spec.name} seed=${seed}] initial state`, initial));

  let steps = 0;
  while (state.phase.kind !== "game_over" && steps < spec.maxSteps) {
    const prev = structuredClone(state);
    const prevSeq = state.nextEventSeq;
    now += 15_000;
    const res = runBotStep(state, now, rng);
    if (!res || !res.ok) {
      fail(
        `[${spec.name} seed=${seed} step=${steps}] bot action failed in phase ${prev.phase.kind}: ${res?.error ?? "null result"}`,
      );
      break;
    }
    const action = res.events.map((e) => e.type).join(",") || "no-events";
    const violations = [
      ...checkInvariants(state),
      ...checkTransition(prev, state),
      ...checkEventAccounting(prevSeq, res.events, state.nextEventSeq),
    ];
    if (violations.length > 0) {
      fail(
        violationText(
          `[${spec.name} seed=${seed} step=${steps} action=${action} phase=${prev.phase.kind}->${state.phase.kind} round=${state.round}]`,
          violations,
        ),
      );
    }
    digests.push(JSON.stringify(state));
    steps++;
  }
  if (state.phase.kind !== "game_over") {
    fail(
      `[${spec.name} seed=${seed}] did not terminate in ${spec.maxSteps} steps (phase=${state.phase.kind}, round=${state.round})`,
    );
  }
  return { state, steps, failures, digests };
}

describe("seeded AI rollouts preserve invariants and terminate", () => {
  for (const spec of ROLLOUTS) {
    it(`${spec.name}: invariant-clean after every action and reaches game_over`, () => {
      for (const seed of spec.seeds) {
        const outcome = runAiRollout(spec, seed);
        expect(outcome.failures, outcome.failures.join("\n\n")).toEqual([]);
        expect(outcome.state.phase.kind, `seed ${seed} must terminate`).toBe("game_over");
        expect(outcome.steps).toBeGreaterThan(0);
      }
    });
  }

  it("createGame is invariant-clean for every mode and seed", () => {
    const cases: Array<[GameMode, number, CustomRulesOverrides?]> = [
      ["classic", 2],
      ["classic", 5],
      ["speed", 5],
      ["showdown", 3],
      ["team2v2", 4],
      [
        "custom",
        3,
        {
          baseMode: "speed",
          startingCash: 50000,
          turnTimerSeconds: 30,
          speedDieEnabled: true,
          speedDieJoinRound: 1,
          auctionOwnMortgage: true,
          fieldDestructionCard: true,
          auctionOpeningPriceRatio: 0.5,
          mortgageDurationRounds: 3,
          buildingSellBackRatio: 0.5,
        },
      ],
    ];
    for (const [mode, n, customRules] of cases) {
      for (let seed = 1; seed <= 8; seed++) {
        const state = mk(mode, n, seed, {
          teams: mode === "team2v2",
          ...(customRules ? { customRules } : {}),
        });
        const violations = checkInvariants(state);
        expect(violations, violationText(`${mode}/${n} seed=${seed}`, violations)).toEqual([]);
      }
    }
  });
});

// ===========================================================================
// 2. Determinism: same seed + same actions => same state digest
// ===========================================================================

describe("seeded runs are deterministic", () => {
  const cases: Array<{ name: string; mode: GameMode; n: number; seed: number }> = [
    { name: "classic-4", mode: "classic", n: 4, seed: 4242 },
    { name: "showdown-3", mode: "showdown", n: 3, seed: 77 },
    { name: "team2v2", mode: "team2v2", n: 4, seed: 99 },
  ];
  for (const c of cases) {
    it(c.name, () => {
      const run = (): string[] => {
        const rng = createSeededRng(c.seed);
        let now = 0;
        const state = createGame({
          id: `det-${c.name}`,
          mode: c.mode,
          players: makePlayers(c.n, { bots: true, teams: c.mode === "team2v2" }),
          nowMs: 0,
          rng,
        });
        const digests: string[] = [];
        for (let i = 0; i < 300 && state.phase.kind !== "game_over"; i++) {
          now += 15_000;
          const res = runBotStep(state, now, rng);
          if (!res || !res.ok) throw new Error(`bot step ${i} failed: ${res?.error ?? "null"}`);
          digests.push(JSON.stringify(state));
        }
        return digests;
      };
      const a = run();
      const b = run();
      expect(a.length).toBeGreaterThan(0);
      expect(b).toEqual(a);
    });
  }
});

// ===========================================================================
// 3. Adversarial legal-action fuzz
// ===========================================================================

interface FuzzConfig {
  name: string;
  mode: GameMode;
  n: number;
  customRules?: CustomRulesOverrides;
}

const FUZZ_CONFIGS: FuzzConfig[] = [
  { name: "classic-2", mode: "classic", n: 2 },
  { name: "classic-3", mode: "classic", n: 3 },
  { name: "classic-4", mode: "classic", n: 4 },
  { name: "speed-3", mode: "speed", n: 3 },
  { name: "showdown-3", mode: "showdown", n: 3 },
  { name: "team2v2", mode: "team2v2", n: 4 },
  {
    name: "custom-3",
    mode: "custom",
    n: 3,
    customRules: {
      baseMode: "speed",
      startingCash: 50000,
      turnTimerSeconds: 30,
      speedDieEnabled: true,
      speedDieJoinRound: 1,
      auctionOwnMortgage: true,
      fieldDestructionCard: true,
      auctionOpeningPriceRatio: 0.5,
      mortgageDurationRounds: 3,
    },
  },
];

interface FuzzCoverage {
  phases: Record<string, number>;
  actions: Record<string, number>;
  pausedStates: number;
  timeoutEvents: number;
  gainedCashWhileBankrupt: number;
}

function newCoverage(): FuzzCoverage {
  return { phases: {}, actions: {}, pausedStates: 0, timeoutEvents: 0, gainedCashWhileBankrupt: 0 };
}

function bump(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

const randInt = (rng: Rng, maxExclusive: number): number =>
  Math.min(maxExclusive - 1, Math.floor(rng.next() * maxExclusive));
const pickOne = <T,>(rng: Rng, arr: readonly T[]): T | undefined =>
  arr.length === 0 ? undefined : arr[randInt(rng, arr.length)];
function shuffled<T>(rng: Rng, arr: readonly T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = randInt(rng, i + 1);
    const t = a[i]!;
    a[i] = a[j]!;
    a[j] = t;
  }
  return a;
}

interface FuzzOutcome {
  ok: boolean;
  label: string;
  events: { seq: number }[];
}

function fuzzCandidates(
  state: GameState,
  rng: Rng,
  now: number,
  actionRng: Rng,
  allowTimeout: boolean,
): Array<() => FuzzOutcome> {
  const cands: Array<() => FuzzOutcome> = [];
  const wrap = (label: string, fn: () => { ok: boolean; events: { seq: number }[] }): FuzzOutcome => {
    try {
      const res = fn();
      return { ok: res.ok, label: `${label}${res.ok ? "" : ":fail"}`, events: res.events };
    } catch (e) {
      return { ok: false, label: `${label}:throw:${(e as Error).message}`, events: [] };
    }
  };
  const push = (label: string, fn: () => { ok: boolean; events: { seq: number }[] }): void => {
    cands.push(() => wrap(label, fn));
  };
  const active = state.players.filter((p) => !p.bankrupt);
  const cur = state.players[state.currentPlayerIndex]!;
  const phase = state.phase;

  if (state.paused) {
    for (const p of active) push(`confirmResume:${p.id}`, () => confirmResume(state, p.id, now));
    if (rng.next() < 0.05) {
      const v = pickOne(rng, active);
      if (v) push(`surrender:${v.id}`, () => surrender(state, v.id, now, actionRng));
    }
    return cands;
  }
  if (state.pauseVote) {
    const voter = pickOne(rng, active);
    if (voter) {
      const approve = rng.next() < 0.7;
      push(`votePause:${voter.id}:${approve}`, () => votePause(state, voter.id, approve, now));
    }
  }
  if (allowTimeout) {
    push("handleTimeout", () => handleTimeout(state, now, actionRng));
  }
  if (phase.kind === "pre_roll" || phase.kind === "jail_turn") {
    push("rollDice", () => rollDice(state, cur.id, now, actionRng));
    if (phase.kind === "jail_turn") {
      push("payJailFine", () => payJailFine(state, cur.id, now));
      push("useJailFreeCard", () => useJailFreeCard(state, cur.id, now));
    }
    const up = pickOne(rng, getUpgradableProperties(state, cur.id));
    if (up) push(`build:${up.position}`, () => buildUpgrade(state, cur.id, up.position, now));
    const mo = pickOne(rng, getMortgageableProperties(state, cur.id));
    if (mo) push(`mortgage:${mo.position}`, () => mortgageProperty(state, cur.id, mo.position, now));
    const un = pickOne(rng, getUnmortgageableProperties(state, cur.id));
    if (un) push(`unmortgage:${un.position}`, () => unmortgageProperty(state, cur.id, un.position, now));
  }
  if (phase.kind === "post_roll") {
    push("endTurn", () => endTurn(state, cur.id, now));
    const mo = pickOne(rng, getMortgageableProperties(state, cur.id));
    if (mo) push(`mortgage:${mo.position}`, () => mortgageProperty(state, cur.id, mo.position, now));
    const un = pickOne(rng, getUnmortgageableProperties(state, cur.id));
    if (un) push(`unmortgage:${un.position}`, () => unmortgageProperty(state, cur.id, un.position, now));
    const sellable = Object.values(state.properties).filter(
      (p) => p.ownerId === cur.id && p.buildingLevel > 0,
    );
    const s = pickOne(rng, sellable);
    if (s) push(`sell:${s.position}`, () => sellBuilding(state, cur.id, s.position, now));
  }
  if (phase.kind === "buy_decision") {
    push("buyProperty", () => buyProperty(state, cur.id, now, actionRng));
    push("declineProperty", () => declineProperty(state, cur.id, now, actionRng));
  }
  if (phase.kind === "auction") {
    const a = phase;
    const bidder = a.eligibleOrder[a.currentBidderIndex] ?? cur.id;
    const bidderPlayer = state.players.find((p) => p.id === bidder)!;
    const inc = pickOne(rng, a.increments) ?? 2;
    if (rng.next() < 0.6) {
      push(`bid+${inc}`, () => placeAuctionBid(state, bidder, { increment: inc }, now, actionRng));
    } else {
      const minInc = Math.min(...a.increments);
      const amount = a.hasBid ? a.currentBid + minInc : a.openingBid;
      push(`bidAmt:${amount}`, () => placeAuctionBid(state, bidder, { amount }, now, actionRng));
      push(`bidAllIn:${bidderPlayer.cash}`, () =>
        placeAuctionBid(state, bidder, { amount: bidderPlayer.cash }, now, actionRng),
      );
    }
    push("passAuction", () => passAuction(state, bidder, now, actionRng));
  }
  if (phase.kind === "casino") {
    push("skipCasino", () => skipCasino(state, cur.id, now));
    const k = 1 + randInt(rng, 3);
    const nums = shuffled(rng, [1, 2, 3, 4, 5, 6]).slice(0, k);
    push(`playCasino:${nums.join("/")}`, () => playCasino(state, cur.id, nums, now, actionRng));
  }
  if (phase.kind === "speed_bus_choice") {
    const choice = pickOne(rng, ["die1", "die2", "sum"] as const)!;
    push(`bus:${choice}`, () => chooseSpeedBusMove(state, cur.id, choice, now, actionRng));
  }
  if (phase.kind === "speed_triple_choice") {
    const unowned = Object.values(state.properties)
      .filter((p) => p.ownerId === null)
      .map((p) => p.position);
    const target = rng.next() < 0.5 ? randInt(rng, 40) : (pickOne(rng, unowned) ?? 0);
    push(`triple:${target}`, () => chooseSpeedTripleTarget(state, cur.id, target, now, actionRng));
  }
  if (phase.kind === "debt") {
    const debtorId = phase.debtorId;
    const debtor = state.players.find((p) => p.id === debtorId)!;
    push("payDebt", () => payDebt(state, debtor.id, now, actionRng));
    const mo = pickOne(rng, getMortgageableProperties(state, debtor.id));
    if (mo) push(`mortgage:${mo.position}`, () => mortgageProperty(state, debtor.id, mo.position, now));
    const sellable = Object.values(state.properties).filter(
      (p) => p.ownerId === debtor.id && p.buildingLevel > 0,
    );
    const s = pickOne(rng, sellable);
    if (s) push(`sell:${s.position}`, () => sellBuilding(state, debtor.id, s.position, now));
  }

  if (state.pendingTrades.length > 0) {
    const t = pickOne(rng, state.pendingTrades)!;
    const r = rng.next();
    if (r < 0.4) push("acceptTrade", () => acceptTrade(state, t.toPlayerId, t.id, now));
    else if (r < 0.7) push("declineTrade", () => declineTrade(state, t.toPlayerId, t.id, now));
    else push("cancelTrade", () => cancelTrade(state, t.fromPlayerId, t.id, now));
  }
  {
    const debtorId = phase.kind === "debt" ? phase.debtorId : null;
    const proposer = debtorId !== null ? state.players.find((p) => p.id === debtorId) : cur;
    if (
      proposer &&
      (phase.kind === "pre_roll" || phase.kind === "jail_turn" || phase.kind === "buy_decision" || phase.kind === "debt")
    ) {
      const recipient = pickOne(rng, active.filter((p) => p.id !== proposer.id));
      if (recipient) {
        const offerable = Object.values(state.properties)
          .filter((p) => p.ownerId === proposer.id)
          .map((p) => p.position);
        const requestable = Object.values(state.properties)
          .filter((p) => p.ownerId === recipient.id)
          .map((p) => p.position);
        const pickProps = (pool: number[], maxTake: number): number[] =>
          shuffled(rng, pool).slice(0, randInt(rng, Math.min(maxTake, pool.length) + 1));
        const mkSide = (props: number[]) => ({
          cash: pickOne(rng, [0, 0, 25, 50, 100, 200, 500, 1000, 2000]) ?? 0,
          properties: props,
        });
        const offer = mkSide(pickProps(offerable, 2));
        const request = mkSide(pickProps(requestable, 2));
        push("proposeTrade", () => proposeTrade(state, proposer.id, recipient.id, offer, request, now));
      }
    }
  }
  if (rng.next() < 0.06) {
    const victim = pickOne(rng, active);
    if (victim) push(`surrender:${victim.id}`, () => surrender(state, victim.id, now, actionRng));
  }
  if (rng.next() < 0.03) {
    push("requestPause", () => requestPause(state, cur.id, now));
  }
  return cands;
}

const FUZZ_SEEDS = 6;
const FUZZ_STEPS = 220;

describe("adversarial legal-action fuzz preserves invariants", () => {
  it("random actions, clock jumps, timeouts, trades, surrenders and pause votes", () => {
    const failures: string[] = [];
    const errors: string[] = [];
    const coverage = newCoverage();
    let actions = 0;
    let finished = 0;
    let unfinished = 0;

    for (const cfg of FUZZ_CONFIGS) {
      for (let s = 0; s < FUZZ_SEEDS; s++) {
        const seed = 5000 + s * 977 + cfg.name.length * 101;
        const rng = createSeededRng(seed);
        let now = 0;
        const state = createGame({
          id: `fuzz-${cfg.name}-${s}`,
          mode: cfg.mode,
          players: makePlayers(cfg.n, { teams: cfg.mode === "team2v2" }),
          ...(cfg.customRules ? { customRules: cfg.customRules } : {}),
          nowMs: 0,
          rng,
        });
        let failStreak = 0;
        for (let step = 0; step < FUZZ_STEPS && state.phase.kind !== "game_over"; step++) {
          now += randInt(rng, 4) * 1000;
          if (rng.next() < 0.01) now += 60_000;
          const allowTimeout = rng.next() < 0.14;
          const prev = structuredClone(state);
          let candidateList = shuffled(rng, fuzzCandidates(state, rng, now, rng, allowTimeout));
          let chosen: FuzzOutcome | null = null;
          let attempts = 0;
          for (const c of candidateList) {
            if (attempts++ > 16) break;
            const before = state.nextEventSeq;
            const out = c();
            if (out.label.includes(":throw:")) {
              errors.push(`${cfg.name} seed=${seed} step=${step} ${out.label}`);
            }
            if (out.ok || state.nextEventSeq !== before) {
              chosen = out;
              break;
            }
          }
          actions++;
          if (!chosen) {
            failStreak++;
            if (failStreak > 25) {
              failures.push(`${cfg.name} seed=${seed} step=${step}: deadlock (no legal action accepted in 25 steps, phase=${state.phase.kind})`);
              break;
            }
            continue;
          }
          failStreak = 0;
          bump(coverage.phases, state.phase.kind);
          if (state.paused) coverage.pausedStates++;
          const labelKey = chosen.label.split(":")[0]!.split("+")[0]!;
          bump(coverage.actions, labelKey);
          if (labelKey === "handleTimeout") coverage.timeoutEvents++;
          for (const p of state.players) {
            if (p.bankrupt && p.cash !== 0) coverage.gainedCashWhileBankrupt++;
          }
          const violations = [
            ...checkInvariants(state),
            ...checkTransition(prev, state),
            ...checkEventAccounting(prev.nextEventSeq, chosen.events, state.nextEventSeq),
          ];
          if (violations.length > 0) {
            const snippet = JSON.stringify({
              players: state.players.map((p) => ({
                id: p.id,
                cash: p.cash,
                bankrupt: p.bankrupt,
                position: p.position,
                inJail: p.inJail,
                timeouts: p.consecutiveTimeouts,
              })),
              phase: state.phase,
              round: state.round,
              currentPlayerIndex: state.currentPlayerIndex,
              pendingM1PlayerId: state.pendingM1PlayerId,
              turnTimeoutCharged: state.turnTimeoutCharged,
              paused: state.paused,
              pausedAtMs: state.pausedAtMs,
              auctionQueue: state.auctionQueue.map((a) => a.position),
              pendingTrades: state.pendingTrades.map((t) => t.id),
            });
            failures.push(
              violationText(
                `[${cfg.name} seed=${seed} step=${step} action=${chosen.label} phase=${prev.phase.kind}->${state.phase.kind} round=${prev.round}->${state.round}]\nstate=${snippet}`,
                violations,
              ),
            );
          }
        }
        if (state.phase.kind === "game_over") finished++;
        else unfinished++;
      }
    }

    expect(errors, `actions threw instead of returning a failure:\n${errors.join("\n")}`).toEqual([]);
    expect(failures, failures.join("\n\n")).toEqual([]);

    // Non-vacuity: the generator actually reached the interesting machinery.
    expect(actions).toBeGreaterThan(1000);
    expect(finished).toBeGreaterThan(0);
    for (const phase of ["pre_roll", "post_roll", "buy_decision", "auction", "debt", "casino", "game_over"]) {
      expect(coverage.phases[phase] ?? 0, `fuzz never reached phase ${phase}`).toBeGreaterThan(0);
    }
    for (const action of [
      "rollDice",
      "endTurn",
      "buyProperty",
      "declineProperty",
      "passAuction",
      "handleTimeout",
      "surrender",
      "mortgage",
      "unmortgage",
      "proposeTrade",
      "acceptTrade",
      "requestPause",
      "votePause",
      "confirmResume",
      "payDebt",
    ]) {
      expect(coverage.actions[action] ?? 0, `fuzz never executed ${action}`).toBeGreaterThan(0);
    }
    expect(coverage.actions.bid ?? 0, "fuzz never placed an increment bid").toBeGreaterThan(0);
    expect(coverage.pausedStates, "fuzz never observed a paused state").toBeGreaterThan(0);
    expect(coverage.timeoutEvents, "fuzz never ticked handleTimeout").toBeGreaterThan(0);
    expect(unfinished).toBeLessThanOrEqual(FUZZ_CONFIGS.length * FUZZ_SEEDS);
  });
});

// ===========================================================================
// 4. Pure rules properties
// ===========================================================================

describe("pure rules properties", () => {
  it("rent oracle: all 28 companies, full set, mortgage break, buildings, Finance, Industry", () => {
    const props = createInitialProperties();
    const owner = "p1";
    for (const c of COMPANY_SPACES) {
      const group = PROPERTY_GROUPS[c.group];
      for (const pos of group.positions) props[pos]!.ownerId = owner;
      if (group.buildable) {
        const table = c.rentTable!;
        expect(calculateRent(c.position, props, 7), `${c.name} full-set double rent`).toBe(table[0] * 2);
        const other = group.positions.find((p) => p !== c.position) ?? c.position;
        props[other]!.mortgaged = true;
        expect(calculateRent(c.position, props, 7), `${c.name} mortgage breaks set bonus`).toBe(table[0]);
        props[other]!.mortgaged = false;
        for (let level = 1; level <= 5; level++) {
          props[c.position]!.buildingLevel = level as 1 | 2 | 3 | 4 | 5;
          expect(calculateRent(c.position, props, 7), `${c.name} level ${level}`).toBe(table[level]);
        }
        props[c.position]!.buildingLevel = 0;
        props[c.position]!.mortgaged = true;
        expect(calculateRent(c.position, props, 7), `${c.name} mortgaged => 0`).toBe(0);
        props[c.position]!.mortgaged = false;
        // unowned
        for (const pos of group.positions) props[pos]!.ownerId = null;
        expect(calculateRent(c.position, props, 7), `${c.name} unowned`).toBe(0);
        for (const pos of group.positions) props[pos]!.ownerId = owner;
      } else if (c.group === "finance") {
        for (const pos of PROPERTY_GROUPS.finance.positions) props[pos]!.ownerId = owner;
        expect(calculateRent(c.position, props, 7), `${c.name} finance count 4`).toBe(2000);
        const other = PROPERTY_GROUPS.finance.positions.find((p) => p !== c.position)!;
        props[other]!.mortgaged = true;
        expect(calculateRent(c.position, props, 7), `${c.name} finance count 3`).toBe(1000);
        props[other]!.mortgaged = false;
        props[c.position]!.mortgaged = true;
        expect(calculateRent(c.position, props, 7), `${c.name} mortgaged finance`).toBe(0);
        props[c.position]!.mortgaged = false;
        for (const pos of PROPERTY_GROUPS.finance.positions) props[pos]!.ownerId = null;
      } else {
        for (const pos of PROPERTY_GROUPS.industry.positions) props[pos]!.ownerId = owner;
        expect(calculateRent(c.position, props, 7), `${c.name} industry both`).toBe(7 * 250);
        const other = PROPERTY_GROUPS.industry.positions.find((p) => p !== c.position)!;
        props[other]!.mortgaged = true;
        expect(calculateRent(c.position, props, 7), `${c.name} industry one`).toBe(7 * 100);
        props[other]!.mortgaged = false;
        for (const pos of PROPERTY_GROUPS.industry.positions) props[pos]!.ownerId = null;
      }
    }
  });

  it("rent tax is bounded, monotone, starts at the configured fraction and caps at 99%", () => {
    for (const mode of ["classic", "speed", "showdown", "team2v2"] as const) {
      const rules = createRulesConfig(mode);
      expect(getRentTaxRate(rules, rules.rentTaxStartMinutes - 0.01)).toBe(0);
      expect(getRentTaxRate(rules, rules.rentTaxStartMinutes)).toBeCloseTo(0.5);
      expect(getRentTaxRate(rules, rules.rentTaxStartMinutes + 1000)).toBeLessThanOrEqual(0.99);
      expect(getRentTaxRate(rules, rules.rentTaxStartMinutes + 1000)).toBeCloseTo(0.99);
      let prevRate = 0;
      for (let m = 0; m <= 200; m += 0.5) {
        const rate = getRentTaxRate(rules, m);
        expect(rate, `${mode} @${m}m non-negative`).toBeGreaterThanOrEqual(0);
        expect(rate, `${mode} @${m}m capped`).toBeLessThanOrEqual(0.99);
        expect(rate, `${mode} @${m}m monotone`).toBeGreaterThanOrEqual(prevRate);
        prevRate = rate;
      }
      for (const gross of [1, 7, 100, 2000, 12345]) {
        for (const rate of [0, 0.13, 0.5, 0.99]) {
          const split = applyRentTax(gross, rate);
          expect(split.taxAmount + split.netToOwner).toBe(gross);
          expect(split.taxAmount).toBe(Math.floor(gross * rate));
          expect(split.netToOwner).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });

  it("Chance deck is a permutation with one GOJF, conserved across 100 draws and reshuffles", () => {
    for (const field of [false, true]) {
      const rng = createSeededRng(99);
      const deck = createChanceDeck(field, rng);
      const expected = Object.keys(CHANCE_CARDS).filter((id) => field || id !== "field_destruction");
      expect([...deck].sort()).toEqual([...expected].sort());
      expect(new Set(deck).size).toBe(deck.length);

      const state = mk("classic", 3, 5);
      state.chanceDeck = createChanceDeck(field, rng);
      state.chanceDiscard = [];
      state.rules.fieldDestructionCard = field;
      let held = 0;
      for (let i = 0; i < 100; i++) {
        const card = drawChanceCard(state, rng);
        if (card === "get_out_of_jail_free") held += 1;
        if (card === "get_out_of_jail_free" && held > 0) {
          // Emulate the holder using it immediately; the card returns to discard.
          returnJailCardToDiscard(state, 1);
          held -= 1;
        }
        const all = [...state.chanceDeck, ...state.chanceDiscard];
        expect(all.length + held, `total after draw ${i}`).toBe(expected.length);
        expect(new Set(all).size, `duplicates after draw ${i}`).toBe(all.length);
        expect(all.filter((c) => c === "get_out_of_jail_free").length + held, `GOJF count ${i}`).toBe(1);
        expect(all.filter((c) => c === "field_destruction").length).toBe(field ? 1 : 0);
      }
    }
  });

  it("trade balance accepts exactly 2x and rejects beyond that; empty sides are invalid", () => {
    const props = createInitialProperties();
    expect(evaluateTradeBalance({ cash: 1000, properties: [] }, { cash: 500, properties: [] }, props).valid).toBe(true);
    expect(evaluateTradeBalance({ cash: 500, properties: [] }, { cash: 1000, properties: [] }, props).valid).toBe(true);
    expect(evaluateTradeBalance({ cash: 1001, properties: [] }, { cash: 500, properties: [] }, props).valid).toBe(false);
    expect(evaluateTradeBalance({ cash: 0, properties: [] }, { cash: 0, properties: [] }, props).valid).toBe(false);
    expect(evaluateTradeBalance({ cash: 0, properties: [] }, { cash: 5, properties: [] }, props).valid).toBe(false);
  });

  it("mode constants match docs/RULES.md; Custom clamps stay in documented ranges", () => {
    const expectedModes: Record<string, { cash: number; timer: number; salaryStop: number; taxStart: number; sellBack: number }> = {
      classic: { cash: 15000, timer: 75, salaryStop: 46, taxStart: 61, sellBack: 1 },
      speed: { cash: 17500, timer: 45, salaryStop: 30, taxStart: 40, sellBack: 1 },
      showdown: { cash: 25000, timer: 45, salaryStop: 30, taxStart: 40, sellBack: 0.75 },
      team2v2: { cash: 15000, timer: 75, salaryStop: 46, taxStart: 61, sellBack: 1 },
    };
    for (const [mode, exp] of Object.entries(expectedModes)) {
      const rules = createRulesConfig(mode as GameMode);
      expect(rules.startingCash, `${mode} cash`).toBe(exp.cash);
      expect(rules.turnTimerSeconds, `${mode} timer`).toBe(exp.timer);
      expect(rules.salaryStopMinutes, `${mode} salaryStop`).toBe(exp.salaryStop);
      expect(rules.rentTaxStartMinutes, `${mode} taxStart`).toBe(exp.taxStart);
      expect(rules.buildingSellBackRatio, `${mode} sellBack`).toBe(exp.sellBack);
      expect(rules.goSalary).toBe(2000);
      expect(rules.goLandingBonus).toBe(1000);
      expect(rules.jailFine).toBe(500);
      expect(rules.casinoBetAmount).toBe(1000);
      expect(rules.casinoJackpotContribution).toBe(500);
      expect(rules.casinoJackpotOdds).toBe(20);
      expect(rules.maxTradesPerTurn).toBe(3);
      expect(getAuctionOpeningBid(600, rules), `${mode} opening bid`).toBe(60);
    }
    expect(createRulesConfig("classic").buildEvenly).toBe(true);
    expect(createRulesConfig("speed").buildEvenly).toBe(false);
    expect(createRulesConfig("showdown").oneBuildPerGroupPerTurn).toBe(false);
    expect(createRulesConfig("showdown").dealBoardAtStart).toBe(true);
    expect(createRulesConfig("showdown").fieldDestructionCard).toBe(true);
    expect(createRulesConfig("team2v2").teamMode).toBe(true);
    expect(createRulesConfig("showdown").speedDieEnabled).toBe(true);
    expect(createRulesConfig("showdown").speedDieJoinRound).toBe(8);

    const custom = createRulesConfig("custom", {
      baseMode: "classic",
      startingCash: 999999,
      turnTimerSeconds: 1,
      salaryStopMinutes: 500,
      rentTaxStartMinutes: 0,
      mortgageDurationRounds: 1,
      auctionOpeningPriceRatio: 5,
    });
    expect(custom.startingCash).toBe(50000);
    expect(custom.turnTimerSeconds).toBe(30);
    expect(custom.salaryStopMinutes).toBe(120);
    expect(custom.rentTaxStartMinutes).toBe(120);
    expect(custom.mortgageDurationRounds).toBe(3);
    expect(custom.auctionOpeningPriceRatio).toBe(1);
  });
});

// ===========================================================================
// 5. Ledger deltas
// ===========================================================================

describe("ledger deltas", () => {
  it("trade conserves total cash and swaps ownership exactly", () => {
    const state = mk("classic", 3, 2);
    state.players[0]!.cash = 5000;
    state.players[1]!.cash = 5000;
    state.players[2]!.cash = 0;
    state.properties[1]!.ownerId = "p1"; // Lidl 600
    state.properties[6]!.ownerId = "p2"; // Nike 1000
    state.phase = { kind: "pre_roll" };
    const before = state.players.reduce((sum, p) => sum + p.cash, 0);
    const proposed = proposeTrade(
      state,
      "p1",
      "p2",
      { cash: 100, properties: [1] },
      { cash: 200, properties: [6] },
      100,
    );
    expect(proposed.ok).toBe(true);
    const trade = state.pendingTrades[0]!;
    const accepted = acceptTrade(state, "p2", trade.id, 110);
    expect(accepted.ok).toBe(true);
    expect(state.players.reduce((sum, p) => sum + p.cash, 0)).toBe(before);
    expect(state.players[0]!.cash).toBe(5100);
    expect(state.players[1]!.cash).toBe(4900);
    expect(state.properties[1]!.ownerId).toBe("p2");
    expect(state.properties[6]!.ownerId).toBe("p1");
    expect(state.pendingTrades).toEqual([]);
  });

  it("build/sell, mortgage/unmortgage and auction transfers match documented amounts", () => {
    for (const [mode, ratio] of [["classic", 1], ["showdown", 0.75]] as const) {
      const state = mk(mode, 3, 2);
      // Showdown pre-deals; reduce to a known fixture.
      for (const prop of Object.values(state.properties)) prop.ownerId = null;
      state.properties[1]!.ownerId = "p1";
      state.properties[3]!.ownerId = "p1";
      state.players[0]!.cash = 5000;
      state.currentPlayerIndex = 0;
      state.phase = { kind: "pre_roll" };
      const start = state.players[0]!.cash;
      expect(buildUpgrade(state, "p1", 1, 100).ok).toBe(true);
      expect(state.players[0]!.cash).toBe(start - 500);
      expect(state.properties[1]!.buildingLevel).toBe(1);
      expect(sellBuilding(state, "p1", 1, 200).ok).toBe(true);
      expect(state.players[0]!.cash).toBe(start - 500 + Math.floor(500 * ratio));
      expect(state.properties[1]!.buildingLevel).toBe(0);
    }

    const own = mk("classic", 3, 2);
    own.properties[6]!.ownerId = "p1";
    own.players[0]!.cash = 5000;
    own.currentPlayerIndex = 0;
    own.phase = { kind: "pre_roll" };
    const wipe = own.players.reduce((sum, p) => sum + p.cash, 0);
    expect(mortgageProperty(own, "p1", 6, 100).ok).toBe(true);
    expect(own.players[0]!.cash).toBe(5500);
    expect(own.properties[6]!.mortgageRoundsLeft).toBe(own.rules.mortgageDurationRounds);
    expect(unmortgageProperty(own, "p1", 6, 200).ok).toBe(true);
    expect(own.players[0]!.cash).toBe(4900);
    expect(own.players.reduce((sum, p) => sum + p.cash, 0)).toBe(wipe - 100);
    expect(checkInvariants(own), violationText("mortgage round-trip", checkInvariants(own))).toEqual([]);

    const auction = mk("classic", 4, 3);
    auction.phase = { kind: "buy_decision", playerId: "p1", position: 39, price: 4000 };
    expect(declineProperty(auction, "p1", 100).ok).toBe(true);
    const before = auction.players.map((p) => p.cash);
    expect(placeAuctionBid(auction, "p2", { amount: 400 }, 200).ok).toBe(true);
    expect(placeAuctionBid(auction, "p3", { increment: 10 }, 300).ok).toBe(true);
    expect(passAuction(auction, "p4", 400).ok).toBe(true);
    expect(passAuction(auction, "p2", 500).ok).toBe(true);
    expect(auction.phase.kind).toBe("post_roll");
    expect(auction.properties[39]!.ownerId).toBe("p3");
    expect(auction.players[2]!.cash).toBe(before[2]! - 410);
    expect(auction.players[1]!.cash).toBe(before[1]!);
    expect(auction.players[0]!.cash).toBe(before[0]!);
    expect(auction.players[3]!.cash).toBe(before[3]!);
    const violations = checkInvariants(auction);
    expect(violations, violationText("auction ledger", violations)).toEqual([]);
  });

  it("debt payment debits the debtor, credits the creditor, and clears the debt", () => {
    const state = mk("classic", 2, 4);
    state.players[0]!.cash = 5000;
    state.players[1]!.cash = 15000;
    state.phase = {
      kind: "debt",
      debtorId: "p1",
      creditorId: "p2",
      amountOwed: 2000,
      reason: "rent",
      isRent: false,
      deadlineMs: 61_000,
      onResolved: { type: "post_roll" },
    };
    const before = state.players.reduce((sum, p) => sum + p.cash, 0);
    const paid = payDebt(state, "p1", 1000);
    expect(paid.ok).toBe(true);
    expect(state.players[0]!.cash).toBe(3000);
    expect(state.players[1]!.cash).toBe(17000);
    expect(state.players.reduce((sum, p) => sum + p.cash, 0)).toBe(before);
    expect(state.phase.kind).toBe("post_roll");
    const violations = checkInvariants(state);
    expect(violations, violationText("debt payment", violations)).toEqual([]);
  });

  it("bankruptcy to a creditor transfers cash and properties; bankruptcy to the bank returns them unowned", () => {
    const toCreditor = mk("classic", 3, 5);
    toCreditor.players[1]!.cash = 700;
    toCreditor.properties[1]!.ownerId = "p2";
    toCreditor.properties[1]!.buildingLevel = 2;
    toCreditor.properties[1]!.mortgaged = true;
    toCreditor.properties[1]!.mortgageRoundsLeft = 4;
    const before = toCreditor.players.reduce((sum, p) => sum + p.cash, 0);
    const creditorBefore = toCreditor.players[0]!.cash;
    executeBankruptcy(toCreditor, "p2", "p1", "test", 1000, []);
    expect(toCreditor.players[1]!.bankrupt).toBe(true);
    expect(toCreditor.players[1]!.cash).toBe(0);
    expect(toCreditor.players[0]!.cash).toBe(creditorBefore + 700);
    expect(toCreditor.players.reduce((sum, p) => sum + p.cash, 0)).toBe(before);
    expect(toCreditor.properties[1]).toMatchObject({
      ownerId: "p1",
      buildingLevel: 0,
      mortgaged: false,
      mortgageRoundsLeft: null,
    });

    const toBank = mk("classic", 3, 5);
    toBank.players[1]!.cash = 700;
    toBank.properties[1]!.ownerId = "p2";
    const beforeBank = toBank.players.reduce((sum, p) => sum + p.cash, 0);
    executeBankruptcy(toBank, "p2", null, "test", 1000, []);
    expect(toBank.players[1]!.bankrupt).toBe(true);
    expect(toBank.players[1]!.cash).toBe(0);
    expect(toBank.players.reduce((sum, p) => sum + p.cash, 0)).toBe(beforeBank - 700);
    expect(toBank.properties[1]!.ownerId).toBeNull();
    expect(toBank.properties[1]!.mortgaged).toBe(false);
    const violations = checkInvariants(toBank);
    expect(violations, violationText("bankruptcy to bank", violations)).toEqual([]);
  });
});

// ===========================================================================
// 6. UI helper / action parity
// ===========================================================================

describe("eligibility helpers exactly match action-level validation", () => {
  it("upgrade / mortgage / unmortgage helpers vs buildUpgrade / mortgageProperty / unmortgageProperty", () => {
    const specs: Array<{ mode: GameMode; n: number; seed: number }> = [
      { mode: "classic", n: 3, seed: 1 },
      { mode: "speed", n: 3, seed: 2 },
      { mode: "showdown", n: 3, seed: 3 },
      { mode: "team2v2", n: 4, seed: 4 },
    ];
    const mismatches: string[] = [];
    for (const spec of specs) {
      const rng = createSeededRng(spec.seed);
      let now = 0;
      const state = createGame({
        id: `parity-${spec.mode}-${spec.seed}`,
        mode: spec.mode,
        players: makePlayers(spec.n, { bots: true, teams: spec.mode === "team2v2" }),
        nowMs: 0,
        rng,
      });
      for (let step = 0; step < 70 && state.phase.kind !== "game_over"; step++) {
        now += 15_000;
        const phase = state.phase;
        if (
          !state.paused &&
          (phase.kind === "pre_roll" ||
            phase.kind === "jail_turn" ||
            phase.kind === "post_roll" ||
            phase.kind === "debt")
        ) {
          for (const p of state.players) {
            if (p.bankrupt) continue;
            // --- upgradable ---
            const upSet = new Set(getUpgradableProperties(state, p.id).map((u) => u.position));
            const fullOwnedPositions = Object.values(PROPERTY_GROUPS)
              .filter(
                (g) =>
                  g.buildable &&
                  g.positions.every((pos) => state.properties[pos]?.ownerId === p.id),
              )
              .flatMap((g) => [...g.positions]);
            for (const pos of new Set([...upSet, ...fullOwnedPositions])) {
              const clone = structuredClone(state);
              const ok = buildUpgrade(clone, p.id, pos, now).ok;
              if (ok !== upSet.has(pos)) {
                mismatches.push(
                  `upgrade ${spec.mode}/seed${spec.seed} step${step} phase=${phase.kind} ${p.id}@${pos}: helper=${upSet.has(pos)} action=${ok}`,
                );
              }
            }
            // --- mortgageable ---
            const moSet = new Set(getMortgageableProperties(state, p.id).map((u) => u.position));
            const ownedPositions = Object.values(state.properties)
              .filter((x) => x.ownerId === p.id)
              .map((x) => x.position);
            for (const pos of new Set([...moSet, ...ownedPositions])) {
              const clone = structuredClone(state);
              const ok = mortgageProperty(clone, p.id, pos, now).ok;
              if (ok !== moSet.has(pos)) {
                mismatches.push(
                  `mortgage ${spec.mode}/seed${spec.seed} step${step} phase=${phase.kind} ${p.id}@${pos}: helper=${moSet.has(pos)} action=${ok}`,
                );
              }
            }
            // --- unmortgageable (helper.affordable predicts action success) ---
            const unInfo = getUnmortgageableProperties(state, p.id);
            const unAffordable = new Set(unInfo.filter((u) => u.affordable).map((u) => u.position));
            const mortgagedPositions = Object.values(state.properties)
              .filter((x) => x.ownerId === p.id && x.mortgaged)
              .map((x) => x.position);
            for (const pos of new Set([...unInfo.map((u) => u.position), ...mortgagedPositions])) {
              const clone = structuredClone(state);
              const ok = unmortgageProperty(clone, p.id, pos, now).ok;
              if (ok !== unAffordable.has(pos)) {
                mismatches.push(
                  `unmortgage ${spec.mode}/seed${spec.seed} step${step} phase=${phase.kind} ${p.id}@${pos}: helper-affordable=${unAffordable.has(pos)} action=${ok}`,
                );
              }
            }
          }
        }
        const res = runBotStep(state, now, rng);
        if (!res || !res.ok) {
          mismatches.push(`bot step failed ${spec.mode}/seed${spec.seed} step${step}: ${res?.error ?? "null"}`);
          break;
        }
      }
    }
    expect(mismatches, mismatches.slice(0, 20).join("\n")).toEqual([]);
  });
});
