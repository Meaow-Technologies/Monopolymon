# Monopolymon

An open-source TypeScript Discord bot reimplementing the real-company Monopoly game from [monopoly-game.io/en](https://monopoly-game.io/en) — complete with 28 global brands across 10 industry sectors, a shuffled 20+1 Chance deck, Casino corner mini-game, dynamic anti-stalling economy, Speed Die, AI bots, and custom round-robin auctions.

> **Status:** Phases 1, 2 & 3 complete — core TypeScript game engine, Modern & Vintage visual asset packs / live PNG board renderer, and the `discord.js` v14 Discord bot adapter are ready! Fill in `.env` with your bot token to play.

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
│   ├── index.ts             # Bot entrypoint
│   ├── engine/              # Pure, zero-dependency, Discord-agnostic TypeScript engine
│   │   ├── types.ts         # Complete state, rules, card, and event types
│   │   ├── rng.ts           # Injectable PRNG for deterministic tests & simulations
│   │   ├── board.ts         # 40 spaces, 28 companies, 10 groups, rent math
│   │   ├── modes.ts         # Classic, Speed, Showdown, 2v2, Custom presets & validation
│   │   ├── chance.ts        # 20+1 Chance cards, real draw/discard cycle
│   │   ├── economy.ts       # Salary stop, rent tax, liquidation, trade balance math
│   │   ├── events.ts        # Rolling structured event emitter
│   │   ├── helpers.ts       # Cloning, seat arrangement, payments, bankruptcy
│   │   ├── actions.ts       # Every game action, timers, pause vote, Speed Die
│   │   ├── ai.ts            # Easy / Normal / Hard bot decision runner
│   │   └── index.ts         # Public barrel export
│   ├── render/              # Dual-theme PNG board renderer & guild theme store
│   │   ├── fonts.ts         # Portable system font registration
│   │   ├── themes.ts        # Modern & Vintage palettes + GuildThemeStore
│   │   ├── geometry.ts      # 1400x1400 board tile rects & token anchors
│   │   ├── drawHelpers.ts   # Sector emblems, dice, tokens, buildings, Chance card
│   │   ├── boardRenderer.ts # Live GameState & template PNG rendering
│   │   └── index.ts
│   └── discord/             # discord.js v14 slash commands, UI views, session manager
│       ├── config.ts        # Zero-dependency .env loader & validation
│       ├── commands.ts      # /monopoly slash command tree & permission helpers
│       ├── registerCommands.ts # Slash command deployment CLI
│       ├── types.ts         # Lobby, draft, and active game session types
│       ├── views.ts         # Embeds, buttons, select menus, modals
│       ├── sessionManager.ts# Concurrency-locked game coordinator & bot/timer loop
│       └── index.ts
├── assets/                  # Pre-generated Modern & Vintage PNG asset packs + previews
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

# Deploy Discord slash commands (set DISCORD_TOKEN, DISCORD_CLIENT_ID in .env first)
npm run deploy:commands

# Run the Discord bot
npm start
```

## Running the Discord Bot

1. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications) and copy the **Bot Token** and **Application (Client) ID**.
2. Copy `.env.example` to `.env` (already gitignored) and fill in:
   ```env
   DISCORD_TOKEN=your_bot_token
   DISCORD_CLIENT_ID=your_client_id
   DISCORD_DEV_GUILD_ID=optional_test_server_id_for_instant_slash_sync
   DEFAULT_BOARD_THEME=modern
   ```
3. Invite the bot with scopes `bot` and `applications.commands` and permissions: **Send Messages**, **Embed Links**, **Attach Files**, **Create Public Threads**, **Send Messages in Threads**, and **Read Message History**.
4. Register slash commands and start the bot:
   ```bash
   npm run deploy:commands
   npm start
   ```

### Slash Commands

- `/create [mode] [thread]` — Open a lobby directly in the channel (`thread:true` to isolate in a thread) for `classic`, `speed`, `showdown`, `team2v2`, or `custom`.
- `/join` — Join the active lobby in this channel/thread *(deletes the old lobby message and posts a fresh one at the bottom)*.
- `/leave` — Leave the active lobby in this channel/thread *(deletes the old lobby message and posts a fresh one at the bottom)*.
- `/status` — View the live board **privately (ephemeral)** with only the private menu buttons (`Trade`, `Properties`, `Mortgage`, `Build / Sell`).
- `/trade` — Open the private **Trade Builder** for the active game.
- `/properties [player] [all]` — View your own properties (default), peek at any player's list, or pass `all:true` to list all 28 companies with `(unowned)` / `(owned by <player>)` dropdown labels and separate PNG deed card messages.
- `/mortgage` — Open the private **Mortgage / Unmortgage** dropdown menu.
- `/theme <modern|vintage>` — Switch the server's board theme (**Manage Server** / **Administrator** only; updates active games live).
- `/company <name>` — Inspect any company deed, rent table, and real-world profile (with autocomplete).
- `/calc <name>` — Quick rent calculator across all levels.
- `/rules [topic]` — Reference embeds for all game rules.
- `/stop` — Stop the active lobby or game in the current channel/thread (host or moderator).
- `/help` — Command overview.
- `/dev test [include_me] [bots] [mode] [difficulty] [thread]` — **Developer-only** (`DISCORD_DEV_ID`) instant sandbox match with AI bots (optionally including yourself in seat 1).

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
- [x] **Phase 3:** Discord bot adapter (`discord.js` v14 slash commands, `/monopoly theme modern|vintage`, interactive buttons/selects/modals, timers)

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Disclaimer

Monopolymon is an independent open-source fan project. It is not affiliated with, endorsed by, or sponsored by Hasbro, Inc., monopoly-game.io, or any of the companies whose names appear on the board. All trademarks belong to their respective owners.

## License

[MIT](LICENSE)
