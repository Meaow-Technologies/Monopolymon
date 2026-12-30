# Monopolymon

An open-source TypeScript Discord bot reimplementing the real-company Monopoly game from [monopoly-game.io/en](https://monopoly-game.io/en) — complete with 28 global brands across 10 industry sectors, a shuffled 20+1 Chance deck, Casino corner mini-game, dynamic anti-stalling economy, Speed Die, AI bots, and custom round-robin auctions.

> **Status:** Phases 1 & 2 complete — core TypeScript game engine, test suite, AI simulation harness, and both **Modern** & **Vintage** visual asset packs / live PNG board renderer are ready. Next up: the Discord bot adapter (`discord.js` v14).

## Board Themes (Modern & Vintage)

Server moderators can toggle which visual theme their server uses (backed by `GuildThemeStore`):

| Modern (`monopoly-game.io`-inspired) | Vintage (Classic Parchment) |
| :---: | :---: |
| ![Modern Board Preview](assets/previews/modern-showcase.png) | ![Vintage Board Preview](assets/previews/vintage-showcase.png) |

## Features

- **40-space board & 28 real companies** at 10× money scale (`$600` Lidl → `$4,000` Microsoft) across 10 groups: Supermarkets, Apparel & Cosmetics, Cafes & Restaurants, Social Networks, Airlines, Marketplaces, Automotive, Technology, Finance, and Industry.
- **Faithful `monopoly-game.io` mechanics:**
  - Auto-collected rent, `+$1,000` bonus for landing exactly on GO (`$3,000` total)
  - Jailed owners collect **no rent**
  - Mortgaging any company in a group disables double rent (and reduces Finance/Industry count)
  - Industry rent uses `100×` / `250×` dice total
  - No house/hotel inventory cap; level 5 = **Corporation**
  - **7-round mortgage expiry** triggering a forced auction
  - **Balanced trading** (`≤ 50%` difference / `≤ 2×` ratio, locked if group has buildings, max 3 trades/turn)
  - **20-card Chance deck** (+ Showdown's 21st `Field Destruction` card) with real shuffle/discard & non-tradable `Get Out of Jail Free`
  - **Casino corner (#20)**: pick 1–3 numbers (`1–6`), `$1,000` bet, `6×`/`3×`/`2×` payout + independent `1-in-20` progressive jackpot (`+$500` bank-funded per bet)
  - **Dynamic economy**: GO salary cutoff + escalating rent tax (`50%` → `99%`)
- **Custom Monopolymon Auctions:**
  - Opens at **10% of listed price** (90% below face value — e.g., `$600` Lidl opens at `$60`, `$4,000` Microsoft opens at `$400`)
  - Round-robin turn order (one player at a time)
  - Quick increment options: **`+$2`**, **`+$10`**, **`+$50`**, **`+$100`** (plus configurable custom bid support)
  - Decliner excluded by default (configurable in `RulesConfig`)
- **All 5 Game Modes:** `Classic`, `Speed` (with Speed Die from round 8), `Showdown` (3-player pre-dealt board), `2v2` (alternating seats, teammate inheritance, unrestricted teammate trades), and `Custom` (all 12 table toggles).
- **AI Bots** (`easy`, `normal`, `hard`) for filling empty seats and headless simulation testing.
- **No meta bloat:** Intentionally excludes skins, cases, crafting, upgrader wheels, and ranked/XP systems.

## Project Structure

```text
Monopolymon/
├── src/
│   └── engine/              # Pure, zero-dependency, Discord-agnostic TypeScript engine
│       ├── types.ts         # Complete state, rules, card, and event types
│       ├── rng.ts           # Injectable PRNG for deterministic tests & simulations
│       ├── board.ts         # 40 spaces, 28 companies, 10 groups, rent math
│       ├── modes.ts         # Classic, Speed, Showdown, 2v2, Custom presets & validation
│       ├── chance.ts        # 20+1 Chance cards, real draw/discard cycle
│       ├── economy.ts       # Salary stop, rent tax, liquidation, trade balance math
│       ├── events.ts        # Rolling structured event emitter
│       ├── helpers.ts       # Cloning, seat arrangement, payments, bankruptcy
│       ├── actions.ts       # Every game action, timers, pause vote, Speed Die
│       ├── ai.ts            # Easy / Normal / Hard bot decision runner
│       └── index.ts         # Public barrel export
├── tests/                   # Vitest unit & regression test suite
├── scripts/
│   └── simulate.ts          # Headless AI-vs-AI simulation verifier (100 games)
├── docs/
│   └── RULES.md             # Full rules specification & divergences
└── .github/workflows/ci.yml # CI pipeline (typecheck, build, test, simulate)
```

## Quick Start

Requires **Node.js ≥ 20**.

```bash
# Install dependencies
npm install

# Typecheck
npm run typecheck

# Compile to dist/
npm run build

# Run unit tests
npm test

# Run 100 headless AI-vs-AI games across Classic, Speed, Showdown & 2v2
npm run simulate

# Regenerate all Modern & Vintage PNG assets + showcase previews
npm run generate:assets
```

## Using the Engine

```ts
import {
  createGame,
  createSeededRng,
  rollDice,
  declineProperty,
  placeAuctionBid,
  passAuction,
} from "./src/engine/index.js";

const rng = createSeededRng(42);
const state = createGame({
  id: "table-1",
  mode: "classic",
  players: [
    { id: "u1", name: "Alice" },
    { id: "u2", name: "Bob" },
    { id: "u3", name: "Carol" },
  ],
  rng,
});

rollDice(state, "u1", Date.now(), rng);

if (state.phase.kind === "buy_decision") {
  declineProperty(state, "u1");
  // Auction opens at 10% of listed price; Bob & Carol bid one by one (+$2, +$10, +$50, +$100)
  placeAuctionBid(state, "u2", { increment: 10 });
  placeAuctionBid(state, "u3", { increment: 50 });
  passAuction(state, "u2");
}
```

See [docs/RULES.md](docs/RULES.md) for the complete rules reference.

## Roadmap

- [x] **Phase 1:** Pure TypeScript game engine, tests, 100-game simulation verifier, open-source repo setup
- [x] **Phase 2:** Modern & Vintage visual asset packs (`assets/modern/`, `assets/vintage/`), live PNG board renderer, and per-guild moderator theme store
- [ ] **Phase 3:** Discord bot adapter (`discord.js` v14 slash commands, `/monopoly theme modern|vintage`, interactive buttons/selects/modals, timers)

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Disclaimer

Monopolymon is an independent open-source fan project. It is not affiliated with, endorsed by, or sponsored by Hasbro, Inc., monopoly-game.io, or any of the companies whose names appear on the board. All trademarks belong to their respective owners.

## License

[MIT](LICENSE)
