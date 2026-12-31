<div align="center">

<img src="assets/branding/bot-pfp.png" alt="Monopolymon bot emblem: a robot in a top hat and monocle with a ruby bow tie, flanked by a die and a red hotel, inside a gold coin ring of property colour bands" width="140" />

# 🎲 Monopolymon

**Real-company Monopoly for Discord — fast, clean, and open source.**

Reimplementing [monopoly-game.io/en](https://monopoly-game.io/en) with 28 global brands, live `1600×1600` PNG board rendering, bespoke company emblems, bundled OFL typography, a Casino corner, dynamic anti-stalling economy, AI bots, and custom 10%-open round-robin auctions.

[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![discord.js](https://img.shields.io/badge/discord.js-v14-5865F2?logo=discord&logoColor=white)](https://discord.js.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A520-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Tests](https://img.shields.io/badge/Vitest-suite-6E9F18?logo=vitest&logoColor=white)](https://vitest.dev/)
[![License: MIT](https://img.shields.io/badge/License-MIT-F59E0B.svg)](LICENSE)

[Showcase](#-visual-showcase) · [Features](#-features) · [Modes](#-game-modes) · [Commands](#-slash-commands) · [Quick Start](#-quick-start) · [Architecture](#-architecture) · [AI Agents](#-for-ai-agents)

</div>

---

> **🤖 Working on this repo with an AI coding agent?** Point it to [`AGENTS.md`](AGENTS.md) first for architecture boundaries, Discord UI conventions, rendering rules, security rules, and verification commands.

## ✨ Visual Showcase

Members with **Manage Server** or **Administrator** can switch between **Modern** (navy table, emerald brand, brass signal) and **Vintage** (parchment table, oxblood brand, sage centre) live with `/mp-theme` — powered by `GuildThemeStore`. Both themes share one layout, one typography system and one vocabulary; the board is a state map you can read at Discord size, and the full rent tables live on paper deed and landing certificates.

### Live Boards (`1600×1600` PNG)

| Modern Edition | Vintage Edition |
| :---: | :---: |
| <img src="assets/previews/modern-showcase.png" alt="Modern board mid-game: navy table, group bands with sector glyphs and level numerals, price pills, owner seals and tokens, Dice and Speed die in the centre with the Monopolymon brand plate." width="450" /> | <img src="assets/previews/vintage-showcase.png" alt="Vintage board mid-game: parchment table with muted group bands, oxblood Monopolymon brand plate, owner seals, tokens and paper dice in the centre." width="450" /> |

### At Discord size (420 px)

Every roll posts a spotlight image: the board frames the landed space, and a paper landing slip or card fills the centre. These previews are rendered at 1600 px and shown here at 420 px, the size Discord displays.

| Spotlight (Modern) | Spotlight (Modern) |
| :---: | :---: |
| <img src="assets/previews/spotlight-modern-company.png" alt="Modern spotlight for TikTok, owned by Alice: landing slip shows YOUR COMPANY, $7,500 current rent for 4 branches, next tier Corporation $9,500, and build $1,000, mortgage $900, unmortgage $1,080." width="420" /> | <img src="assets/previews/spotlight-modern-chance.png" alt="Modern spotlight with the Chance card Advance to Tesla in the centre and the highlight frame and arrow on the Tesla tile." width="420" /> |
| <img src="assets/previews/spotlight-modern-unowned.png" alt="Modern spotlight for unowned Qatar Airways: PRICE $2,200, auction opens at $220, base rent $180 and full-group rent $360." width="420" /> | <img src="assets/previews/spotlight-modern-casino.png" alt="Modern spotlight on the Casino corner: paper card shows the 777 ring, Jackpot $3,500, Bet $1,000, pick 1–3 of 1–6, match pays 6×/3×/2× and a 1-in-20 jackpot chance." width="420" /> |
| <img src="assets/previews/deed-modern-tiktok.png" alt="Modern paper deed for TikTok: rent schedule from $140 base to $9,500 Corporation, with 4 branches marked CURRENT at $7,500, owner Alice, build cost $1,000, mortgage $900 and unmortgage $1,080." width="420" /> | <img src="assets/previews/space-modern-casino.png" alt="Modern Casino space card: 777 ring, Jackpot $3,500, Bet $1,000, pick 1–3 of 1–6, match pays 6×/3×/2×, jackpot chance 1 in 20 per bet." width="420" /> |

### Design system reference

The [system sheet](assets/previews/system-sheet.png) shows the group colour ramps with hex values and contrast ratios, owner seals and token shapes, level badges, the type specimen, materials and semantic inks for both themes.

<img src="assets/previews/system-sheet.png" alt="Monopolymon system sheet: curated group colour ramps with ink contrast for Modern and Vintage, five owner seals and tokens, level badges 1–5, a type specimen of bundled OFL fonts, material panels, semantic inks and a legend." width="820" />

> **Asset note:** `assets/` holds the pre-generated PNG packs, previews and branding images used by this README and the docs. The bot renders boards and cards dynamically at runtime and reads only `assets/fonts` from the repository (the Docker image copies that directory). All previews are generated by `npm run generate:assets` using the bundled OFL fonts in `assets/fonts`, so every machine produces identical output; after committing regenerated assets, `npm run generate:assets && git diff --exit-code -- assets` should be clean. The bot emblem is rasterized from `assets/branding/bot-logo.svg` (edit the SVG, not the PNG). See [docs/DESIGN.md](docs/DESIGN.md) for the design system.

---

## 🔥 Features

| Category | What's inside |
| :--- | :--- |
| **🏢 Real-Company Board** | 40 spaces, **28 global companies** at 10× money scale (`$600` Lidl → `$4,000` Microsoft) across 10 sectors: Supermarkets, Apparel & Cosmetics, Cafes & Restaurants, Social Networks, Airlines, Marketplaces, Automotive, Technology, Finance, and Industry — each with a bespoke emblem shown on its deed, card and spotlight. |
| **⚖️ Faithful Core Rules** | Auto-collected rent, `+$1,000` exact-GO landing bonus (`$3,000`), jailed owners collect `$0`, mortgaged lots break full-set double rent, Industry rent `100×` / `250×` dice, unlimited branches & level-5 **Corporations**, **7-round mortgage expiry** → forced auction, balanced trades (`≤ 50%` gap, max 3/turn). |
| **🔨 Custom Auctions** | Opens at **10% of listed price** by default (90% off — e.g. `$600` Lidl → `$60`, `$4,000` Microsoft → `$400`). Round-robin turns with **`+$2`**, **`+$10`**, **`+$50`**, **`+$100`** increment buttons that show the resulting total, plus a Custom bid option and a 20 s per-bid clock. Decliner excluded by default. |
| **❓ Chance & 🎰 Casino** | Shuffled **20-card Chance deck** (+ Showdown's 21st *Field Destruction* card) with real discard/reshuffle and non-tradable *Get Out of Jail Free*. Casino corner (`#20`): pick 1–3 numbers (`1–6`), bet `$1,000` for `6×` / `3×` / `2×` + independent `1-in-20` progressive jackpot (`+$500`/bet). |
| **🎨 Visual System** | Two themes from shared tokens: Modern navy/emerald/brass and Vintage parchment/oxblood/sage. Bundled OFL typography (Bitter, Archivo, Barlow Condensed, IBM Plex Mono), a board built as a state map at Discord size (group bands, sector glyphs, level numerals, price pills, owner edge and seat-shape seals, tokens), and paper certificates for deeds, landing slips, space cards and dice. Every coloured surface uses auto-ink contrast. |
| **♿ Accessible by Default** | Owner seals pair shape, colour and seat numeral; sector glyphs label every group; attachments carry generated alt text (board, spotlight, deed, auction); `/mp-status` adds a compact **Text board** field; button labels state the outcome. |
| **⏱ Dynamic Economy & UX** | GO salary cutoff + escalating rent tax (`50%` → `99%`). Phase-specific turn prompts with one countdown; a **More actions…** select; a **Manage** hub for Build, Sell, Mortgage and Unmortgage; trade-offer messages with role-checked buttons; a host-only settings panel for Custom rules; history-preserving messages whose retired prompts clear transient content but keep embeds and attachments. |
| **🤖 AI Bots** | `easy`, `normal`, and `hard` AI players to fill empty seats or run 100-game headless simulations. |
| **📊 Stats, XP & Achievements** | Automatic human-only XP, progressive levels, win/loss/streak/mode records, lifetime economy & Casino stats, **12 gameplay achievements** with bonus XP, end-of-game reward summaries, and a `/mp-leaderboard` (XP, wins, net worth) persisted to `data/profiles.json`. |
| **🧹 Zero Cosmetics** | Strictly focused on gameplay & stats — **no skins, cases, crafting, upgrader wheels, shops, or cosmetic items**. |

---

## 🎮 Game Modes

| Mode | Players | Starting Cash | Turn Timer | Highlights |
| :--- | :---: | :---: | :---: | :--- |
| **Classic** | 2–5 | `$15,000` | `75s` | Even building, salary stops at min 46, rent tax starts at min 61 |
| **Speed** | 2–5 | `$17,500` | `45s` | Uneven building, **Speed Die** from round 8 (`1/2/3`, `BUS`, `M1`, `Triples`) |
| **Showdown** | 3 | `$25,000` | `45s` | Pre-dealt board, 75% sell-back, instant auction on own mortgage, +*Field Destruction* |
| **2v2 Teams** | 4 | `$15,000` | `75s` | Alternating seats, no teammate rent, unrestricted teammate trades, bank-debt inheritance |
| **Custom** | 2–5 | Configurable | 30s–120s | Host-only settings panel in the lobby with 9 configurable table settings |

See [docs/RULES.md](docs/RULES.md) for the complete rules specification (including timeouts, auto-play, pausing and trades), [docs/DESIGN.md](docs/DESIGN.md) for the design system, and [docs/INVARIANTS.md](docs/INVARIANTS.md) for the engine invariants, proof sketches, historical counterexamples, and the seeded property-test suite.

---

## ⌨️ Slash Commands

All commands are flat top-level commands with the `mp-` prefix:

| Command | Description |
| :--- | :--- |
| `/mp-create [mode] [thread]` | Open a lobby in the current channel (`thread:true` to use a thread) |
| `/mp-join` | Join the active lobby *(the lobby reposts at the bottom)* |
| `/mp-leave` | Leave the active lobby *(the lobby reposts at the bottom)* |
| `/mp-status` | Private live view: board, **Text board**, current prompt, and **Trade / Companies / Manage** buttons |
| `/mp-trade` | Open the private **Trade Builder** (lists your pending and incoming offers) |
| `/mp-properties [player] [all]` | Inspect your own companies, peek at any player's, or browse all 28 with ownership tags and deed cards |
| `/mp-mortgage` | Mortgage or unmortgage your companies privately |
| `/mp-theme style:<modern\|vintage>` | Switch the server's board theme live *(Manage Server / Administrator only)* |
| `/mp-company <name>` | Inspect any company deed, rent table & real-world profile (with autocomplete) |
| `/mp-calc <name>` | Quick rent calculator across all building / group levels |
| `/mp-rules [topic]` | Reference cards for every mechanic, including **Timeouts & auto-play**, with a topic select menu in the reply |
| `/mp-stop` | Stop the active lobby or game in the current channel/thread *(host or Manage Server / Administrator)* |
| `/mp-ping` | Check bot latency, WebSocket ping, uptime, and active games |
| `/mp-profile [player]` | View XP, level progress bar, win rate, streaks, mode wins & lifetime stats |
| `/mp-achievements [player]` | View unlocked & locked gameplay achievements (`12` total, with bonus XP) |
| `/mp-leaderboard [sort]` | Rank players by **XP & Level**, **Wins**, or **Highest Net Worth** |
| `/mp-help` | Quick start, turn actions, command overview, and rules reference |
| `/mp-dev test [...]` | Launch an instant AI sandbox match *(hidden from non-admins; `DISCORD_DEV_ID` only)* |
| `/mp-dev shutdown` | Gracefully shut down the bot *(hidden from non-admins; `DISCORD_DEV_ID` only)* |

---

## 🚀 Quick Start

Requires **Node.js ≥ 20**.

### 1. Install & Verify

```bash
npm install
npm run typecheck && npm run build && npm test
```

### 2. Configure `.env`

Create an app in the [Discord Developer Portal](https://discord.com/developers/applications), copy your **Bot Token** and **Application (Client) ID**, and copy `.env.example` to `.env` (gitignored):

| Variable | Required | Description |
| :--- | :---: | :--- |
| `DISCORD_TOKEN` | ✅ | Bot token from the Bot tab (not the OAuth2 Client Secret) |
| `DISCORD_CLIENT_ID` | ✅ | Application / Client ID |
| `DISCORD_DEV_GUILD_ID` | Optional | Guild ID for instant slash-command sync during development |
| `DISCORD_DEV_ID` | Optional | Discord user ID allowed to run `/mp-dev test` and `/mp-dev shutdown` |
| `DEFAULT_BOARD_THEME` | Optional | `modern` *(default)* or `vintage` |
| `MONOPOLYMON_FONT_DIR` | Optional | Override the bundled font directory (defaults to `assets/fonts`) |

### 3. Invite, Deploy & Run

Invite the bot with scopes `bot` and `applications.commands` and permissions: **Send Messages**, **Embed Links**, **Attach Files**, **Create Public Threads**, **Send Messages in Threads**, and **Read Message History**.

```bash
npm run deploy:commands
npm start
```

### Available Scripts

```bash
npm run typecheck         # Strict tsc --noEmit check
npm run build             # Compile TypeScript to dist/
npm test                  # Run the Vitest suite (tests/*.test.ts)
npm run test:watch        # Run Vitest in watch mode
npm run simulate          # Run 100 headless AI-vs-AI games across the 4 preset modes (Custom excluded)
npm run generate:assets   # Regenerate both asset packs, all previews, the brand avatar and the system sheet
npm run deploy:commands   # Deploy slash commands via Discord REST API
npm start                 # Run dist/index.js
npm run dev               # Build and run the bot
```

### Hosting on Railway

Monopolymon is hosted on [Railway](https://railway.com) using the included multi-stage [`Dockerfile`](Dockerfile) (`node:22-slim`, non-root `node` user). Fonts are bundled in `assets/fonts` and copied into the image; the runtime installs no system font packages, and `.dockerignore` keeps `assets/fonts` in the build context while excluding the rest of `assets/`.

1. Connect the GitHub repo (`main` branch) — Railway auto-detects the `Dockerfile` and **auto-deploys on every push**.
2. Add the environment variables above in **Service → Variables** (leave `DISCORD_DEV_GUILD_ID` unset in production for global commands). Set `MONOPOLYMON_FONT_DIR` only if you relocate the bundled fonts.
3. Attach a **Railway Volume** mounted at **`/app/data`** so `profiles.json` and `guild-themes.json` persist across redeploys. The container runs as the non-root `node` user (UID 1000), so the mounted volume must be writable by that UID.
4. No public domain or HTTP port is needed (Discord Gateway worker). Run `npm run deploy:commands` manually whenever slash commands change — `/mp-rules` topics and command descriptions changed in the latest refresh.

---

## 🏗 Architecture

```mermaid
flowchart LR
    Engine["src/engine (Pure TS)"] --> Render["src/render (@napi-rs/canvas 1600×1600)"]
    Engine --> Discord["src/discord (discord.js v14)"]
    Render --> Discord
    Discord --> Entry["src/index.ts"]
```

```text
Monopolymon/
├── src/
│   ├── index.ts                 # Bot entrypoint & graceful shutdown
│   ├── engine/                  # Pure, zero-dependency, Discord-agnostic engine
│   │   ├── board.ts             # 40 spaces, 28 companies, 10 groups, rent math
│   │   ├── modes.ts             # Classic, Speed, Showdown, 2v2, Custom presets
│   │   ├── chance.ts            # 20+1 Chance deck with draw/discard cycle
│   │   ├── economy.ts           # Salary cutoff, rent tax, liquidation, trade balance
│   │   ├── helpers.ts           # Eligibility helpers, bankruptcy, team seating
│   │   ├── actions.ts           # Turn actions, timers, Speed Die, auctions, trades
│   │   ├── ai.ts                # Easy / Normal / Hard bot runner
│   │   └── types.ts / rng.ts / events.ts / index.ts
│   ├── render/                  # Dual-theme PNG renderer & guild theme store
│   │   ├── boardRenderer.ts     # Full boards & spotlight overlays
│   │   ├── deedRenderer.ts      # 560×700 paper deeds & 900×900 landing slips
│   │   ├── spaceRenderer.ts     # Space / Chance / Casino cards & dice slip
│   │   ├── cardKit.ts           # Shared paper certificate shell & fitted text
│   │   ├── tokens.ts            # Palettes, group ramps, owner seals, type scales, contrast
│   │   ├── labels.ts            # One vocabulary: money, tiers, rent ladders, slip states
│   │   ├── geometry.ts          # 1600×1600 tile geometry, token anchors & exclusion rects
│   │   ├── themes.ts            # Modern & Vintage themes + GuildThemeStore
│   │   ├── branding.ts          # Rasterizes the bot emblem SVG (bot-logo.svg) to avatar sizes
│   │   ├── companySymbols.ts    # Bespoke geometric emblems for all 28 companies
│   │   └── fonts.ts / drawHelpers.ts / index.ts
│   └── discord/                 # discord.js v14 adapter
│       ├── commands.ts          # Slash command definitions & permission guards
│       ├── profileStore.ts      # Persistent stats, XP, levels & 12 achievements
│       ├── views.ts             # Embeds, buttons, selects, prompts, alt text
│       ├── sessionManager.ts    # Game coordinator, bot loop, message lifecycle
│       └── config.ts / registerCommands.ts / types.ts / index.ts
├── assets/                      # Bundled OFL fonts (runtime) + pre-generated packs, PFP & previews
├── scripts/                     # simulate.ts, generate-assets.ts
├── tests/                       # Vitest unit, render, UX & regression suite
│   ├── helpers/invariants.ts    # Reusable game-state invariant checker
│   ├── design_tokens.test.ts    # Contrast, fit, occlusion, seat parity, preview inventory
│   ├── render.test.ts           # Renderer behavior & async/sync byte equality
│   ├── discord_views.test.ts    # Embeds, prompts, buttons, alt text & permissions
│   ├── discord_session.test.ts  # Message lifecycle, trade offers, timers, panels
│   ├── invariants.property.test.ts   # Seeded AI rollouts, adversarial fuzz, rule/ledger properties
│   └── regression_properties.test.ts # Fixed-bug properties (timeouts, auctions, M1, pause, ...)
├── docs/RULES.md                # Full rules specification
├── docs/DESIGN.md               # Design system: tokens, board/deed anatomy, asset pipeline
├── docs/INVARIANTS.md           # Invariant catalogue, proof sketches & fixed-bug mapping
├── docs/PERFORMANCE.md          # Measured render/engine optimizations & limitations
├── Dockerfile / .dockerignore   # Multi-stage Railway container with bundled OFL fonts
├── tsconfig.scripts.json        # Compiles scripts/*.ts cleanly for Node 20 & 22
├── AGENTS.md                    # Instructions for AI coding agents
└── .github/workflows/ci.yml     # CI (audit, typecheck, build, test, simulate)
```

### Using the Engine Standalone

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
  // Opens at 10% of listed price; Bob & Carol bid round-robin (+$2, +$10, +$50, +$100)
  placeAuctionBid(state, "u2", { increment: 10 });
  placeAuctionBid(state, "u3", { increment: 50 });
  passAuction(state, "u2");
}
```

---

## 🤖 For AI Agents

AI assistants and automated coding agents working on Monopolymon **must read [`AGENTS.md`](AGENTS.md)** before making changes. It documents:

- Layer boundaries (`src/engine` stays pure and Discord-agnostic)
- Intentional divergences (10%-open round-robin auctions, stats/XP/achievements without cosmetics)
- Discord message-history, mention, lock-bypass, and component-limit rules
- Bundled OFL fonts, design tokens, auto-ink contrast, the board-as-state-map and asset determinism
- Security rules (`.env`, `data/`, `examples/`) and verification commands

---

## 🗺 Roadmap

- [x] **Phase 1:** Pure TypeScript game engine, tests, 100-game simulation verifier, open-source repo setup
- [x] **Phase 2:** Modern & Vintage visual asset packs, `1600×1600` live renderer, bespoke company emblems, spotlight & deed cards, bot PFP
- [x] **Phase 3:** `discord.js` v14 bot adapter, 18 flat `mp-*` slash commands (incl. `/mp-ping` & `/mp-dev`), live countdown timers, Manage flows for building, selling, mortgaging and unmortgaging, and persistent profile stats / XP / achievements / leaderboard
- [x] **Phase 4:** "Certificate + Table" refresh — bundled OFL typography, board-as-state-map, paper deeds and landing slips, host-only Custom rules panel, trade-offer messages, accessible alt text and text board

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Disclaimer

Monopolymon is an independent open-source fan project. It is not affiliated with, endorsed by, or sponsored by Hasbro, Inc., monopoly-game.io, or any of the companies whose names appear on the board. All trademarks belong to their respective owners.

## License

[MIT](LICENSE)
