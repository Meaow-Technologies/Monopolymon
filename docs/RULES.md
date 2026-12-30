# Monopolymon Rules Reference

This document summarizes the rules implemented in `src/engine/`, modeled on [monopoly-game.io/en](https://monopoly-game.io/en) with Monopolymon's custom auction rule.

## Board & Economy Scale

- **40 spaces**, **28 real companies** across **10 groups** (8 buildable color groups, 4 Finance companies, 2 Industry companies), **6 Chance squares** (`#2, #7, #17, #22, #33, #36`), **2 Tax squares** (`#4 Income Tax $2,000`, `#38 Luxury Tax $1,000`), and **4 corners** (`#0 GO`, `#10 Jail`, `#20 Casino`, `#30 Go To Jail`).
- Money is **10×** classic US Monopoly (`$15,000` Classic starting cash, `$2,000` GO salary, `+$1,000` bonus for landing exactly on GO).

## Property Groups

| Group | Color | Build Cost | Companies (Pos, Price) |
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
7. **Balanced trading** — non-teammate trades cannot differ by more than `50%` of the larger side (`max ≤ 2× min`). Any building in a group locks the whole group from trading. Max 3 trades per turn. Mortgaged properties may only be traded between 2v2 teammates.
8. **Bankruptcy transfers** — owing a player transfers cash and properties with buildings removed and mortgages cleared. Owing the bank returns properties unowned (or transfers to your teammate in 2v2).
9. **Casino (#20)** — `$1,000` fixed bet, pick 1–3 numbers (`1–6`). Match pays `$1,000 × (6 / K)`. Independent `1-in-20` chance to win the progressive jackpot (`+$500` bank-funded per bet placed).
10. **Dynamic economy** — GO salary stops at minute 46 (30 in Speed/Showdown). Progressive rent tax starts at minute 61 (40 in Speed/Showdown) at `50%`, increasing `+10%` every 5 minutes up to `99%` (reduces owner payout).

## Custom Monopolymon Auction Rule

When a player declines to buy an unowned company (or a mortgage expires):
- **Opening bid:** **10% of the listed price** (90% discount — e.g., `$600` → `$60`, `$2,000` → `$200`, `$4,000` → `$400`).
- **Turn order:** Round-robin, **one player at a time** (20s per bid, auto-pass on timeout).
- **Increments:** **`+$2`**, **`+$10`**, **`+$50`**, **`+$100`** (first bidder may also bid the exact opening bid; custom bid amounts supported when enabled).
- **Decliner exclusion:** Enabled by default for declined purchases (configurable via `auctionExcludeDecliner`). Former owners *can* bid on their own expired-mortgage auctions.

## Game Modes

| Mode | Players | Start Cash | Turn Timer | Salary Stops / Tax Starts | Highlights |
|---|---:|---:|---:|---|---|
| **Classic** | 2–5 | $15,000 | 75s | 46m / 61m | Even building, 1 build/group/turn, 100% sell-back |
| **Speed** | 2–5 | $17,500 | 45s | 30m / 40m | Uneven building, **Speed Die** from round 8 |
| **Showdown** | 3 | $25,000 | 45s | 30m / 40m | Pre-dealt board, unlimited build until selling, 75% sell-back, instant own-mortgage auction, +`Field Destruction` card |
| **2v2** | 4 | $15,000 | 75s | 46m / 61m | Alternating A/B/A/B seats, no teammate rent, unrestricted teammate trades, teammate inherits on bank debt |
| **Custom** | 2–5 | $5k–$50k | 30s–120s | 10m–120m / 10m–150m | Host configures 9 table settings via the lobby modal |

### Speed Die (Round 8+ in Speed & Showdown)
- Faces: `1`, `2`, `3`, `BUS`, `BUS`, `M1`.
- **`1`/`2`/`3`**: added to dice roll.
- **`BUS`**: choose to move die 1, die 2, or their sum.
- **`M1` (Mr. Monopoly)**: move normally, then advance to the nearest unowned company (or nearest opponent-owned company if all are owned).
- **Triples** (two dice + numeric Speed Die match): jump to any square on the board; does **not** count as doubles.
