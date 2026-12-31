# Monopolymon Rules Reference

This document summarizes the rules implemented in `src/engine/`, modeled on [monopoly-game.io/en](https://monopoly-game.io/en) with Monopolymon's custom auction rule. The visual system is documented in [DESIGN.md](DESIGN.md); the engine invariants in [INVARIANTS.md](INVARIANTS.md).

## Board & Economy Scale

- **40 spaces**, **28 real companies** across **10 groups** (8 buildable color groups, 4 Finance companies, 2 Industry companies), **6 Chance squares** (`#2, #7, #17, #22, #33, #36`), **2 Tax squares** (`#4 Income Tax $2,000`, `#38 Luxury Tax $1,000`), and **4 corners** (`#0 GO`, `#10 Jail`, `#20 Casino`, `#30 Go To Jail`).
- Money is **10×** classic US Monopoly (`$15,000` Classic starting cash, `$2,000` GO salary, `+$1,000` bonus for landing exactly on GO).
- On the Discord board, a tile shows the group band, sector glyph, level numeral/glyph, one-line name, price, owner seal and mortgage state. The complete rent schedule is always on the company deed.

## Property Groups

| Group | Color family | Build Cost | Companies (Pos, Price) |
|---|---|---:|---|
| Supermarkets | Brown | $500 | Lidl (#1, $600), Walmart (#3, $600) |
| Apparel & Cosmetics | Light Blue | $500 | Nike (#6, $1,000), Zara (#8, $1,000), Adidas (#9, $1,200) |
| Cafes & Restaurants | Pink | $1,000 | McDonald's (#11, $1,400), Starbucks (#13, $1,400), KFC (#14, $1,600) |
| Social Networks | Orange | $1,000 | Instagram (#16, $1,800), TikTok (#18, $1,800), YouTube (#19, $2,000) |
| Airlines | Red | $1,500 | Qatar Airways (#21, $2,200), Ryanair (#23, $2,200), Turkish Airlines (#24, $2,400) |
| Marketplaces | Yellow | $1,500 | Amazon (#26, $2,600), AliExpress (#27, $2,600), eBay (#29, $2,800) |
| Automotive | Green | $2,000 | Tesla (#31, $3,000), BMW (#32, $3,000), Toyota (#34, $3,200) |
| Technology | Dark Blue | $2,000 | Apple (#37, $3,500), Microsoft (#39, $4,000) |
| Finance | Slate | — | Visa (#5), Mastercard (#15), PayPal (#25), Revolut (#35) — $2,000 each |
| Industry | Steel | — | DHL (#12), FedEx (#28) — $1,500 each |

## Key Rule Differences vs. Classic Hasbro Monopoly

1. **Auto-collected rent** — players never miss rent by forgetting to ask.
2. **Jailed owners collect $0 rent** while in Jail.
3. **Mortgages break sets** — if any company in a group is mortgaged, the rest drop to base rent (and Finance/Industry count only unmortgaged holdings).
4. **Industry multiplier** — `100×` dice total with 1 unmortgaged company, `250×` with both.
5. **7-round mortgage expiry** — unredeemed mortgages go to forced auction (everyone including the former owner may bid). Unmortgaging costs `60%` of listed price (`50%` + `10%` fee).
6. **No house/hotel supply cap** — 5th upgrade is a **Corporation** (same build cost, no house trade-in). Default sell-back is `100%` (`75%` in Showdown, configurable `50%`/`75%`/`100%` in Custom).
7. **Balanced trading** — non-teammate trades cannot differ by more than `50%` of the larger side (`max ≤ 2× min`). Any building in a group locks the whole group from trading. Max 3 trades per turn. Mortgaged properties may only be traded between 2v2 teammates. See [Trading](#trading) for when trades are allowed and when offers expire.
8. **Bankruptcy transfers** — owing a player transfers cash and properties with buildings removed and mortgages cleared. Owing the bank returns properties unowned (or transfers to your teammate in 2v2).
9. **Casino (#20)** — `$1,000` fixed bet, pick 1–3 numbers (`1–6`). Match pays `$1,000 × (6 / K)`. Independent `1-in-20` chance to win the progressive jackpot (`+$500` bank-funded per bet placed).
10. **Dynamic economy** — GO salary stops at minute 46 (30 in Speed/Showdown). Progressive rent tax starts at minute 61 (40 in Speed/Showdown) at `50%`, increasing `+10%` every 5 minutes up to `99%` (reduces owner payout).

## Trading

- **When trades are allowed:** before rolling (`pre-roll`), during a turn in Jail (`jail-turn`), while deciding to buy a landed company (`buy-decision`), and while the debtor resolves a debt (`debt`). The proposer must be the current player, or the debtor during debt resolution. Accepting a trade re-checks the same phase gate.
- **Proposals and offers:** a trade is proposed to one player and shown as a trade-offer message listing both sides (cash and companies with positions, groups, branches and mortgage state), the fairness line, who can act and when it expires. Only the recipient can accept or decline; only the proposer can withdraw. Other players cannot act on it.
- **Limits:** at most **3 trade proposals per turn** (`maxTradesPerTurn`), and at most **3 pending offers on the table** in the Discord UI. A 4th offer is rejected.
- **Expiry:** an offer expires when the proposer rolls or ends their turn (or whenever the engine determines the offer is no longer valid for the phase); all remaining pending trades are cancelled at turn advance.
- **Fairness:** for non-teammate trades, the value difference cannot exceed **50% of the larger side** (`max ≤ 2× min`); an empty side is invalid. Cash and company values both count. Teammate trades in 2v2 are exempt from the balance rule and may include mortgaged companies.
- **Buildings:** if a group has any buildings, none of its companies can be offered in a trade until all buildings in that group are sold. This applies to teammate trades too.
- **Mortgages:** mortgaged companies can only be traded between 2v2 teammates.
- **Turn copies:** neither cash nor companies change hands until the recipient accepts; an accepted trade transfers both sides atomically.

## Custom Monopolymon Auction Rule

When a player declines to buy an unowned company (or a mortgage expires):
- **Opening bid:** **10% of the listed price by default** (90% discount — e.g., `$600` → `$60`, `$2,000` → `$200`, `$4,000` → `$400`). The default ratio is not exposed in the Discord Custom-lobby settings panel; the engine config supports a custom `auctionOpeningPriceRatio`, but standard tables use 10%.
- **Turn order:** Round-robin, **one player at a time** (20s per bid, auto-pass on timeout). Each bid or pass resets the 20-second clock for the next bidder. If everyone passes, the company stays unowned.
- **Increments:** **`+$2`**, **`+$10`**, **`+$50`**, **`+$100`** (first bidder may also bid the exact opening bid; custom bid amounts are supported when `auctionAllowCustomBid` is enabled and appear as a Custom bid button). Bid buttons are labelled with the resulting total.
- **Decliner exclusion:** Enabled by default for declined purchases (configurable via `auctionExcludeDecliner`). Former owners *can* bid on their own expired-mortgage auctions.
- **Deed:** the company deed is rendered once per auction and cached; bids update the auction message without re-uploading images.

## Game Modes

| Mode | Players | Start Cash | Turn Timer | Salary Stops / Tax Starts | Highlights |
|---|---:|---:|---:|---|---|
| **Classic** | 2–5 | $15,000 | 75s | 46m / 61m | Even building, 1 build/group/turn, 100% sell-back |
| **Speed** | 2–5 | $17,500 | 45s | 30m / 40m | Uneven building, **Speed Die** from round 8 |
| **Showdown** | 3 | $25,000 | 45s | 30m / 40m | Pre-dealt board, unlimited build until selling, 75% sell-back, instant own-mortgage auction, +`Field Destruction` card |
| **2v2** | 4 | $15,000 | 75s | 46m / 61m | Alternating A/B/A/B seats, no teammate rent, unrestricted teammate trades, teammate inherits on bank debt |
| **Custom** | 2–5 | $5k–$50k | 30s–120s | 10m–120m / 10m–150m | Host configures 9 table settings in the lobby settings panel |

### Custom mode settings

In a Custom lobby the host opens **Configure Rules** from the lobby message to use a host-only settings panel. It has two pages (`Money & time`, `Building & rounds`), applies each change immediately to the lobby message, and uses Classic defaults as its base. All nine settings:

| Setting | Options / range |
| :--- | :--- |
| Starting cash | $5,000–$50,000 in $2,500 steps |
| Turn timer | 30–120 seconds in 15-second steps |
| Salary stops at | minute 10–120 in 10-minute steps |
| Rent tax starts at | minute 10–150 in 10-minute steps; never before salary stop (moving salary stop past tax start moves tax start with it) |
| Sell-back | 50% / 75% / 100% of build cost |
| Mortgages expire after | 3–15 rounds |
| Speed Die | on / off (when on, joins at round 8; the join round is not adjustable in the panel) |
| Even building | on / off |
| Build limit | 1 build per group per turn, or unlimited builds per group per turn |

Values not listed above keep their engine defaults (10% auction opening, 20s bid clock, 60s debt clock, 30s pause vote, $500 jail fine, 3 trades per turn, 3 missed turns). Invalid selections are rejected with a "Nothing changed" message rather than silently coerced.

### Speed Die (Round 8+ in Speed & Showdown)
- Faces: `1`, `2`, `3`, `BUS`, `BUS`, `M1`.
- **`1`/`2`/`3`**: added to dice roll.
- **`BUS`**: choose to move die 1, die 2, or their sum.
- **`M1` (Mr. Monopoly)**: move normally, then advance to the nearest unowned company (or nearest opponent-owned company if all are owned).
- **Triples** (two dice + numeric Speed Die match): jump to any square on the board; does **not** count as doubles.

## Timeouts, Auto-Play & Pausing

### Turn timers and inherited deadlines

- Turn timers: **75s** in Classic and 2v2, **45s** in Speed and Showdown, and **30–120s** in Custom. The clock starts when the player's turn starts (`turnStartedAtMs`).
- A turn has **one deadline**. Pre-roll, Jail turn, buy decision, Casino, BUS choice, Triple choice and post-roll all share it — making a decision (landing on a company, choosing a Casino number, and so on) does **not** grant a fresh clock.
- The turn clock is suspended while an auction or debt is unresolved, or while a pause vote is open (and resumes shifted by that time when the turn continues), so waiting for other players or a vote never consumes your turn time.
- The Discord prompt shows exactly one countdown per live prompt; it updates every 4 seconds without re-pinging anyone.

### What happens at 0 seconds

One timeout strike is charged for the turn (`consecutiveTimeouts`), then the default action plays automatically:

| Phase | Auto-play |
| :--- | :--- |
| Pre-roll | Roll the dice |
| Jail turn | Roll for doubles (normal Jail escape rules apply) |
| Buy decision | Decline → the company goes to a round-robin auction |
| Casino | Skip the Casino (no bet) |
| BUS choice | Move the sum of the two dice |
| Triple choice | Jump to GO |
| Post-roll | End the turn |

A turn timeout charges **at most one strike**. If a timed-out decision leads to another sub-phase with the same deadline (for example, declining into an auction), later ticks continue to auto-play the remaining sub-phases without charging another strike for that turn. Auctions and debts have their own clocks and never charge turn-timeout strikes. A manual roll of the dice resets the strike counter; a timeout auto-roll keeps the strike it was charged.

**Three consecutive missed turns** (`maxConsecutiveTimeouts = 3`) bankrupt that player. The Discord prompt shows `Missed turns: n/3` when a player has strikes.

### Debt clock

- Opening a debt starts a **60-second** deadline (`debtTimerSeconds`).
- At 0 seconds the engine pays the debt automatically if the debtor has enough cash; otherwise the debtor goes bankrupt with the debt's reason ("debt timer expired").
- The deadline covers the current debt; paying it or resolving bankruptcy ends it.

### Auction clock

- Each bid gets a fresh **20-second** clock (`auctionBidTimerSeconds`); a bid or pass advances to the next bidder and resets the timer.
- At 0 seconds the current bidder is auto-passed. If no eligible bidder remains, the auction ends and the company stays unowned.

### Pause vote and paused games

- Any active human player can request a pause (in Discord: **More actions… → Pause**). A pause vote lasts **30 seconds** (`pauseVoteTimerSeconds`).
- The requester counts as approving. The game pauses only when **every active human player** approves; any active human can decline, and the vote is declined if the 30-second timer expires. Bots do not vote.
- **While a vote is open, the turn clock is frozen.** A pause vote is a suspension reason alongside auctions and debts, tracked as one continuous interval (`turnTimerSuspendedAtMs`). When the vote ends (approved, declined or timed out), the suspended interval is added back to `turnStartedAtMs`, so overlapping reasons are counted once: a vote that overlaps an auction or a debt keeps that same suspension, and a new turn that starts mid-vote is credited only for the vote time after that turn began. On a timeout the clock is credited only up to the vote deadline, not to the moment a late tick runs. Auctions and debts keep their own deadlines while a vote is open.
- **Once paused**, all game timers are frozen (`pausedAtMs`); no timeout (turn, auction, debt or vote) is resolved. The game resumes only after every active human player confirms **Resume**. On resume, deadlines shift by the paused duration — the turn timer, the current auction/debt deadline, parked auction queues and the turn-timer suspension timestamp — so no player loses time while paused.
- Pausing does not change any rule value or outcome; it only freezes and shifts the clocks.
