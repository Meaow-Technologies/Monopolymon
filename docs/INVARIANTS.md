# State Invariants & Property Tests

This document records the implicit invariants of the Monopolymon engine, the argument for why
each should hold, the historical counterexamples that violated them, and the executable checks
that guard them.

It is deliberately honest about what is proven and what is tested:

- **Proof sketches** below are small-step induction arguments over the public engine actions.
  The engine is a single-threaded, pure state machine: every action validates its preconditions,
  mutates `GameState` atomically, and returns an `ActionResult`. New state fields are
  initialised in `createGame`; each action handler preserves the predicates it touches.
- **Executable checks** are seeded property tests. They are not a machine-checked proof
  (no Coq/TLA+ model); they are deterministic counterexample search over generated games,
  adopt the same invariant IDs, and fail with `mode`, `seed`, `step`, `action`, and phase.
- The invariant checker lives in `tests/helpers/invariants.ts` (`checkInvariants`,
  `checkTransition`, `checkEventAccounting`). It checks ~190 named predicates.
- At the UI/UX refresh the suite is **12 test files / 302 tests**; the design side is guarded
  separately by `tests/design_tokens.test.ts` (50 tests) and `tests/render.test.ts` (24 tests),
  described in [§1.9](#19-rendering-and-design-invariants).

Run the fast suite:

```bash
npm test                                                              # full suite (Vitest)
npx vitest run tests/invariants.property.test.ts tests/regression_properties.test.ts
npx vitest run tests/engine_regressions.test.ts tests/discord_session.test.ts
```

## 1. Invariant Catalogue

### 1.1 Property / board shape

Predicate:

- `properties` has exactly the 28 company positions; each key equals `PropertyState.position`.
- `buildingLevel ∈ {0..5}`; Finance/Industry properties always have level `0`.
- `mortgaged ⇒ buildingLevel = 0`; `mortgaged ⇔ mortgageRoundsLeft !== null`.
- If mortgaged, `1 ≤ mortgageRoundsLeft ≤ rules.mortgageDurationRounds` at action boundaries
  (the countdown is parked at the maximum while its expiry auction is live or queued).
- Unowned (`ownerId === null`) properties are bare, unmortgaged, and have no countdown.

Argument (base + induction):

- Base: `createInitialProperties()` builds all 28 entries from `COMPANY_SPACES` with clean
  defaults. `field_destruction` only changes owned properties.
- Preservation: ownership/mortgage/building fields are written only by `buyProperty`,
  `buildUpgrade`, `sellBuilding`, `mortgageProperty`, `unmortgageProperty`, `acceptTrade`,
  `executeBankruptcy`, `releaseMortgageAuctionProperty`, `finalizeAuction`, `field_destruction`,
  and `createGame`'s Showdown dealing. Each checks the affected preconditions (ownership,
  full group, no group mortgage/buildings, buildability, level bounds) or explicitly resets
  buildings/mortgage when ownership is cleared/transferred.

Checks: `invariants.property.test.ts` (all rollouts/fuzz), `regression_properties.test.ts`
(F2, F6, F9), `engine_regressions.test.ts`.

### 1.2 Ownership and bankruptcy

Predicate:

- Every non-null `ownerId` is an existing, non-bankrupt player.
- A bankrupt player owns no property, has `cash = 0`, is not in Jail, holds no jail card, and
  has a unique `eliminatedOrder ∈ 1..bankruptCount`.
- Outside a live auction, `getCurrentPlayer(state)` is not bankrupt.
- Once `phase.kind === "game_over"`, `winnerIds`/`winningTeam` match the remaining active
  player/team; pause state and transient scheduling fields are cleared.

Argument:

- Ownership transfers (`acceptTrade`, bankruptcy) require active owners as preconditions;
  `executeBankruptcy` sweeps every property owned by the debtor, clears its buildings and
  mortgages, and assigns it to the creditor, teammate, or bank before marking the debtor
  inactive. `releaseMortgageAuctionProperty` refuses to touch property whose owner changed.
- Current-player elimination calls `settleIfCurrentBankrupt` / `settleAndOk` after every public
  action; the only permitted exception is a live auction (current player may be an excluded
  declarer who surrendered), and auction finalisation advances the turn once it ends.
- Action handlers reject a bankrupt current player (`rollDice`, trade, build, endTurn, etc.).
- `checkVictory` sets terminal state and `clearTerminalState` clears pause/queue/M1/timeout
  leftovers.

Historical counterexamples: F1 (a bankrupt player stayed current and could roll/collect salary),
F2/F3 (bankrupt highest bidder/eligible bidder in auctions), F6 (tax-bankrupt current player
stalled until timeout).

Checks: `checkInvariants` (`player.*`, `turn.*`, `phase.game-over-*`), fuzz/rollout tests,
`regression_properties.test.ts` F1/F2/F6.

### 1.3 Cash and ledger

Predicate:

- Every player's cash is a finite integer `≥ 0` after every action.
- Trade swaps conserve total player cash exactly and swap property ownership exactly.
- Build debits `buildCost`; sell credits `floor(buildCost × buildingSellBackRatio)`;
  mortgage credits `mortgageValue`; unmortgage debits `round(price × 0.6)`.
- Auction winner pays `currentBid`; loser cash unchanged; bankruptcy transfers the debtor's
  remaining cash to the recipient (or none to the bank).
- Rent split identity: `taxAmount + netToOwner = grossRent`, `taxAmount = floor(grossRent × rate)`,
  and tax rate is monotone in elapsed time, starts at the configured fraction, caps at 99%.
- GO salary/bonus and casino payouts match configured rules.

Argument:

- `chargePayment` is the single gate for payments: it either has cash and debits it, opens a
  debt (no cash mutation beyond later `payDebt`), or executes bankruptcy. `payDebt` requires
  `cash ≥ amountOwed` before debiting. Actions that add/subtract cash are individually bounded
  by their precondition checks (`buyProperty`, `buildUpgrade`, `playCasino`, etc.).
- Trades validate both cash amounts as non-negative integers before swapping (including
  re-validation on accept, plus corrupt-field rejection).
- Fuzz rollouts compare before/after deltas against the documented constants for every
  action family.

Checks: `ledger` tests in `invariants.property.test.ts`, `chance_economy.test.ts`,
`auction_mortgage.test.ts`, `engine_regressions.test.ts`.

### 1.4 Chance deck

Predicate: `deck`, `discard`, and players' `getOutOfJailFreeCards` together are a permutation of
the enabled `STANDARD_CHANCE_IDS` plus `field_destruction` iff `rules.fieldDestructionCard`.
No duplicate card IDs and no disabled card.

Argument:

- `createChanceDeck` shuffles a copy of the enabled list.
- `drawChanceCard` pops one card; every card except `get_out_of_jail_free` is pushed to discard
  immediately. The jail-free card enters discard only when used or when its holder is
  eliminated (`executeBankruptcy`), matching the single-card rule.
- Reshuffling moves the whole discard back to the deck, preserving the multiset.
- A held jail-free card keeps the deck+discard count at `N-1`; the deck never draws a duplicate.

Checks: `chance_economy.test.ts`, deck conservation property test (100 draws including
rerolls), rollout invariants.

### 1.5 Turn phases and auction/debt structure

Predicate (phase-specific):

- `buy_decision`: current player, unowned company at listed price.
- `casino` / `speed_bus_choice` / `speed_triple_choice`: belongs to the current player; bet
  equals rules amount; dice values valid.
- `auction`: `eligibleOrder` non-empty, duplicate-free, all active; `currentBidderIndex` in
  bounds; `highestBidderId` is null or an eligible active bidder; `hasBid ⇔ highestBidderId`;
  `currentBid ≥ openingBid`; `deadlineMs` present; property still matches its reason
  (`declined` ⇒ unowned; mortgage reasons ⇒ still owned by origin and mortgaged).
- `debt`: debtor exists/active, `amountOwed > 0`, `creditorId ≠ debtorId`, creditor active or
  null; `onResolved` shape valid (`collect_remaining`/`pay_each_remaining` targets exist and are
  not self); parked `queuedAuctions` only on `auction_win`.
- `auctionQueue`: only present while an auction/debt parking is live; validated and drained in
  order, dropped if stale/no eligible bidder.
- `game_over`: cannot contain active auctions/debts; terminal state clean.

Argument:

- `startAuction` filters eligible players by active/bankruptcy/exclusion and records the reason.
- `sanitizeActiveAuction` + `removePlayerFromAuctions` remove bankrupt/missing bidders and void
  invalid highest bids; `finalizeAuction` validates sale preconditions and drains only valid
  queued auctions.
- `resumeAfterAuction`/`resumeAfterDebt`/`resumeFailedDebt` restore a legal turn phase
  (including `jail_turn` when the current player is jailed).
- `handleTimeout` uses only the phase's own deadline for auction/debt; turn timeout is scoped
  to turn-active phases.

Historical counterexamples: F2 (stale queued auction transferred property), F3 (surrendered
highest bidder), F5 (pause let deadlines expire), F6 (non-current debt timeout advanced the
wrong turn), paused-game terminal state.

Checks: `checkInvariants` phase/auction/debt predicates, adversarial fuzz, regression F2/F5/F6.

### 1.6 Turn, timeout, pause, and M1 scheduling

Predicates:

- `currentPlayerIndex` is in bounds; `round` is non-decreasing and increments by at most 1 per
  action when play wraps past the seating order.
- A timeout strike is charged at most once per turn (`turnTimeoutCharged`), only in turn-active
  phases; `consecutiveTimeouts` resets when a player starts a fresh turn/roll (extra turns
  count separately). Auction/debt phases never charge turn-timeout strikes.
- The turn clock is suspended while an auction/debt is unresolved
  (`turnTimerSuspendedAtMs`); returning to a turn phase shifts `turnStartedAtMs` by that
  interval, so waiting on another player's resolution cannot trigger an immediate timeout.
- While a pause vote is open the turn clock is frozen: a pause vote is a suspension reason in
  `isTurnClockSuspended` alongside auction/debt, so `turnTimerSuspendedAtMs` tracks **one
  continuous interval** and overlapping reasons are never double-credited. `PauseVoteState`
  records `startedAtMs` and `deadlineMs` (30 s); `requestPause` opens the suspension, decline or
  approval closes it (approval goes through `pauseGameNow`), and a timeout closes it **at the
  vote deadline** even if the tick arrives late (`updateTurnTimerSuspension(state, voteDeadline)`).
  `handleTimeout` does not evaluate the turn deadline during a turn-phase vote. If the turn
  changes while a vote is open, `advanceToNextTurn` resets the interval and re-suspends the new
  turn from its own start, so only the overlap is refunded. An auction or debt deadline keeps
  running during the vote. The vote closes into either a pause or a normal turn, with no state
  left half-open.
- `paused ⇔ pausedAtMs !== null`; `handleTimeout` does not resolve deadlines while paused;
  `confirmResume` shifts `turnStartedAtMs`, current auction/debt deadlines, parked queues, and
  the suspension timestamp by the actual paused duration (timers created during the pause are
  handled consistently), then resumes.
- `pendingM1PlayerId` is null or the current player's ID; it is set only by an M1 roll,
  consumed only by that player's landing resolution, and cleared on roll start, turn end,
  jail, casino forfeit, and bankruptcy. It can never trigger a bonus move for another player.
- A jailed player is on position 10 and in `jail_turn` when active; no extra-turn flag for
  jailed/bankrupt players.

Argument:

- `advanceToNextTurn` resets per-turn flags at the *start* of each player's turn (including
  extra turns), clears trades/queues/M1/timeout flags, and only increments `round` when the
  seat index wraps; it skips bankrupt players with a bounded loop.
- `handleTimeout` returns early during auction/debt, excludes them from turn-phase timeout
  checks, and `turnTimeoutCharged` makes the strike idempotent while subsequent ticks auto-play
  the remaining sub-phases.
- Timer suspension is updated by `updateTurnTimerSuspension` around phase transitions, and
  pause centring uses `pausedAtMs` as the frozen "now" for newly created timers.
- M1 is keyed by player ID and checked in `finishLandingOrRunM1`; all landing-decision
  continuations (buy, decline+auction, debts, collect cards) call it for the current player.

Historical counterexamples: F1 (per-tick timeout cascade during auction/debt), F3 (M1 leak to
next player), F5 (pause deadlines weren't shifted; a pause vote let the turn deadline expire
while the vote was still open), F8 (out-of-turn flags leaked; post-wait timeouts charged
immediately after auction/debt).

Checks: `regression_properties.test.ts` F1/F3/F5, `engine_regressions.test.ts` (**57 tests**,
including the pause-vote clock tests "freezes the turn clock while a pause vote is still open
past the turn deadline", "refunds the voting interval when a pause vote is declined", "credits
only the overlap when a pause vote spans a turn change", "does not double-credit a pause vote
that overlaps an auction", "keeps the vote interval when the vote ends during a debt" and
"preserves remaining turn time instead of granting a fresh timer"), rollout + fuzz property
tests (timers, pauses, pause votes, surrender, M1, etc.).

### 1.7 Trades and helper parity

Predicates:

- Trades are valid only in `pre_roll`, `jail_turn`, `buy_decision` (for the current player) or
  `debt` (for the debtor); acceptance re-checks the same phase gate.
- Pending trades expire/cancel when the phase or turn context makes them invalid (offers expire
  when the proposer rolls or ends their turn), and are cleared at turn advance/handover.
- `getUpgradableProperties`, `getMortgageableProperties`, `getUnmortgageableProperties` exactly
  match the positions/actions accepted by `buildUpgrade`, `mortgageProperty`,
  `unmortgageProperty`; trade balance accepts exactly `max ≤ 2 × min` and rejects empty sides.
- Out-of-turn debt sales do not pollute the Showdown unlimited-build flag or next turn's
  trade allowance.

Argument: all proposals and accepts go through `tradePhaseError`; helper predicates reuse the
same board/economy predicates as the action handlers; the property test enumerates rollout
states and compares helper sets to action success/failure.

Historical counterexamples: F7 (mid-auction accept), F8 (flags leaked), invalid positions
crashing actions.

Checks: `invariants.property.test.ts` helper-parity + balance tests,
`regression_properties.test.ts` F7/F9, `trade_modes.test.ts`.

### 1.8 Determinism and termination

Predicates:

- Given the same seed and the same action sequence, the final state (and step count) is deep
  equal across runs. All random draws (dice, speed die, casino, chance shuffle) go through the
  injected `Rng`; no `Math.random` fallback is used when a seeded RNG is in scope.
- Seeded AI games across Classic, Speed, Showdown, 2v2, and Custom terminate in
  `game_over` within a bounded number of steps, with no `runBotStep` returning null/failure.

Argument: RNG is threaded through `runBotStep`, debt/buy/auction/M1 continuations, and
`handleTimeout`; deterministic AI games are replayed from the same seed in property tests.
Termination is checked empirically over the generated matrix (no infinite loops found; depth
guards on chance chains; bounded turn-skip loops).

Checks: determinism tests in `invariants.property.test.ts`, `engine_regressions.test.ts`, and
`npm run simulate` (100 games, identical aggregate stats across repeated runs).

### 1.9 Rendering and design invariants

These are machine-checked properties of the "Certificate + Table" design system (see
[DESIGN.md](DESIGN.md)). They are invariants over the committed tokens, renderers, previews and
assets, not engine state:

- **Contrast:** auto-ink (`pickInk`) on all 10 group bands passes ≥ 4.5:1 in both themes (20
  pairs); band vs both tile surfaces ≥ 3.0:1; the five owner seal fills ≥ 4.5:1; semantic board
  colours pass ≥ 4.5:1 in every board context used; semantic card inks and paper text roles
  pass ≥ 4.5:1 on their theme paper.
- **Fixed seat order and parity:** `SEAT_SHAPES = ["diamond","star","crown","hex","shield"]`,
  the five seal fills and seat numerals are identical in both themes, on board chips, cards and
  tokens, and match the chat glyph order (`TOKEN_EMOJIS`).
- **Typography and token discipline:** modern keeps its navy/emerald/brass identity; the
  approved four families and weight roles are bundled with OFL licence files and register from
  the repository; no hard-coded hex outside `tokens.ts`/`themes.ts`; no font fallback strings or
  child-process spawning in the renderer.
- **Fit:** all 28 names fit their board tile on one line (28–30 px Barlow Condensed Bold), the
  spotlight title (64/52 px) and the deed title; only two board aliases are needed
  (`Qatar Air`, `Turkish Air`); prices fit the 112 px pill; tax names/amounts, Chance titles and
  corner copy fit their boxes.
- **Occlusion:** for all 40 tiles × 1–5 tokens, anchors keep spacing ≥ diameter + 4 and tokens
  stay inside the tile without intersecting `getTokenExclusionRects` (names, prices, seals,
  chance/tax labels, corner copy, jail bars).
- **One vocabulary:** one tier vocabulary across deed, landing slip and tests; canonical Finance
  and Industry ladders with worked examples; full `$N,NNN` money formatting; mortgage copy uses
  the words banner plus the compact `MORTGAGED · 4r` pill; Chance card title = action and body =
  only the extra clause.
- **Landing slip state model:** `buildSlipModel` maps unowned / current player / mortgaged /
  rent debt / rent paid / owner in Jail to the documented hero labels and sublines, including
  the "viewed from elsewhere" RENT DUE case and the industry actual-roll case.
- **Asset and preview inventory:** the required previews exist; `system-sheet.png` is 1400×1000;
  `assets/branding/bot-pfp.png` is 512×512 and matches the rasterization of its source
  `assets/branding/bot-logo.svg` (transparent corners are intentional for Discord's circle crop).
  `tests/render.test.ts` covers the avatar at 32/48/64/128, Chance destination highlighting and async/sync byte equality.
- **Manual visual review:** 420 px (Discord embed size), 550 px and 390 px renders are inspected
  with `read_image`; fit/contrast that depends on human judgment (e.g. a new tile label) is not
  fully captured by the automated checks.

Checks: `tests/design_tokens.test.ts`, `tests/render.test.ts`; regenerate and diff assets with
`npm run generate:assets && git diff --exit-code -- assets`.

## 2. Fixed Counterexamples → Regression Properties

| Bug family | Historical counterexample | Property / regression guard |
|---|---|---|
| F1 timeout | One missed turn auto-rolled/declined/ended and bankrupted a solvent player in 3 s; timeout counted during auctions/debts; creditor ignored | `regression_properties.test.ts` F1; `engine_regressions.test.ts` timeout suite; rollout checks |
| F2 auction queue | Stale queued mortgage auction transferred an already-resold property; bankrupt bidders eligible | F2 regression tests; `checkInvariants` auction/queue predicates; fuzz |
| F3 M1 | M1 bonus fired for the next player; pending move vanished at buy/auction/debt | F3 regression tests; `state.pending-m1-*` invariants; rollouts |
| F4 collect card | Only first short opponent paid; later shortfalls vanished | F4 property tests (2–5 players, mixed cash, debt chains); ledger checks |
| F5 pause | Auction/debt deadlines expired during pause; instant auto-pass/bankruptcy on resume | F5 regression tests; pause/resume fuzz; deadline invariants |
| F6 bankrupt current | Current player eliminated by tax/surrender stayed current; table stalled or dead player rolled | F6 regression tests; `turn.current-bankrupt` invariant; rollouts |
| F7 trade phase | Pre-roll trade accepted mid-auction; debtor trade survived past debt/turn | F7 regression tests; phase gate predicate; rollouts |
| F8 out-of-turn flags | Showdown build limit / trade allowance consumed by debt-time actions | Regression tests in `engine_regressions.test.ts` |
| F9 invalid positions | Negative/fractional positions threw inside engine handlers | F9 regression tests; action validation |
| F10 docs/messages | Custom opening message hardcoded "90% off"; custom rules count drift; stale write-only event-log references | Docs updated; `startAuction` computes discount from rules; no event log references remain; `/mp-rules` derives values from the active `RulesConfig` |

Application-layer bugs (Custom Bid modal routing, tick error isolation, lobby start race, message
history overwrites, thread fallback clobber, profile store corruption, casino pick leakage,
spectator trade crash, deferred-error follow-up, etc.) are covered by
`tests/discord_session.test.ts`, `tests/discord_views.test.ts`, `tests/profile_store.test.ts`,
and `tests/render.test.ts`. The UI refresh added coverage for the Custom rules panel, trade-offer
role checks and expiry, the More actions select, phase prompts/timers, alt text and the text
board in `tests/discord_views.test.ts` (45 tests) and `tests/discord_session.test.ts` (40 tests).
Render correctness (unowned/jailed rent highlight, HUD time, PNG dimensions, async/sync byte
equality, theme store atomicity) is covered by `tests/render.test.ts`; design tokens, fit,
occlusion and preview inventory are covered by `tests/design_tokens.test.ts`.

## 3. Limitations

- The property suite is deterministic and fast (~4–5 s for the two property files), not an
  exhaustive proof. Larger sweeps were run during the audit (300 AI games / ~505k actions,
  280 fuzz runs / ~32k actions, 250 termination runs) with zero remaining violations; the
  in-repo suite samples the same generators.
- Runtime invariants are checked at action boundaries by the helper checker and in tests by
  `checkInvariants(state)` / `checkTransition(prev, next)`.
- Some rules are intentional product decisions rather than invariants (e.g. whether the GO
  landing bonus stops with salary, how the progressive rent tax is timed between charge and
  payment, and how the Industry "dice total" treats BUS/triple/M1 moves). These remain
  documented semantics in `docs/RULES.md` and are not asserted as failures by the suite.
