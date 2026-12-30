<div align="center">

<img src="assets/branding/bot-pfp.png" alt="Monopolymon Bot Avatar" width="140" />

# 🎲 Monopolymon

**Real-company Monopoly for Discord — fast, clean, and open source.**

Reimplementing [monopoly-game.io/en](https://monopoly-game.io/en) with 28 global brands, live `1600×1600` PNG board rendering, bespoke company emblems, a Casino corner, dynamic anti-stalling economy, AI bots, and custom 10%-open round-robin auctions.

[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![discord.js](https://img.shields.io/badge/discord.js-v14-5865F2?logo=discord&logoColor=white)](https://discord.js.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A520-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Tests](https://img.shields.io/badge/Vitest-44%20passing-6E9F18?logo=vitest&logoColor=white)](https://vitest.dev/)
[![License: MIT](https://img.shields.io/badge/License-MIT-F59E0B.svg)](LICENSE)

[Showcase](#-visual-showcase) · [Features](#-features) · [Modes](#-game-modes) · [Commands](#-slash-commands) · [Quick Start](#-quick-start) · [Architecture](#-architecture) · [AI Agents](#-for-ai-agents)

</div>

---

> **🤖 Working on this repo with an AI coding agent?** Point it to [`AGENTS.md`](AGENTS.md) first for architecture boundaries, Discord UI conventions, engine helpers, security rules, and verification commands.

## ✨ Visual Showcase

Server moderators can switch between **Modern** (dark-slate, inspired by `monopoly-game.io`) and **Vintage** (classic parchment & serif) live with `/mp-theme` — powered by `GuildThemeStore`.

### Live Boards (`1600×1600` PNG)

| Modern Edition | Vintage Edition |
| :---: | :---: |
| <img src="assets/previews/modern-showcase.png" alt="Modern Board Showcase" width="420" /> | <img src="assets/previews/vintage-showcase.png" alt="Vintage Board Showcase" width="420" /> |

### High-Contrast Spotlight Landings & Full Deed Cards

Every roll posts a dedicated spotlight image zooming straight onto the landed space with a glowing highlight, arrow, and oversized readable card designed for Discord's embed scaling.

| Company Spotlight (Modern) | Space Spotlight (Vintage) | Full Deed Card (Modern) | Full Deed Card (Vintage) |
| :---: | :---: | :---: | :---: |
| <img src="assets/previews/spotlight-modern-visa.png" alt="Visa Spotlight Card" width="210" /> | <img src="assets/previews/spotlight-vintage-jail.png" alt="Jail Spotlight Card" width="210" /> | <img src="assets/previews/deed-modern-tiktok.png" alt="TikTok Deed Card" width="210" /> | <img src="assets/previews/deed-vintage-microsoft.png" alt="Microsoft Deed Card" width="210" /> |

---

## 🔥 Features

| Category | What's inside |
| :--- | :--- |
| **🏢 Real-Company Board** | 40 spaces, **28 global companies** at 10× money scale (`$600` Lidl → `$4,000` Microsoft) across 10 sectors: Supermarkets, Apparel & Cosmetics, Cafes & Restaurants, Social Networks, Airlines, Marketplaces, Automotive, Technology, Finance, and Industry — each with a bespoke drawn emblem. |
| **⚖️ Faithful Core Rules** | Auto-collected rent, `+$1,000` exact-GO landing bonus (`$3,000`), jailed owners collect `$0`, mortgaged lots break full-set double rent, Industry rent `100×` / `250×` dice, unlimited branches & level-5 **Corporations**, **7-round mortgage expiry** → forced auction, balanced trades (`≤ 50%` gap, max 3/turn). |
| **🔨 Custom Auctions** | Opens at **10% of listed price** (90% off — e.g. `$600` Lidl → `$60`, `$4,000` Microsoft → `$400`). Strict round-robin turns with **`+$2`**, **`+$10`**, **`+$50`**, **`+$100`** increment buttons + Custom Bid modal. Decliner excluded by default. |
| **❓ Chance & 🎰 Casino** | Shuffled **20-card Chance deck** (+ Showdown's 21st *Field Destruction* card) with real discard/reshuffle and non-tradable *Get Out of Jail Free*. Casino corner (`#20`): pick 1–3 numbers (`1–6`), bet `$1,000` for `6×` / `3×` / `2×` + independent `1-in-20` progressive jackpot (`+$500`/bet). |
| **⏱ Dynamic Economy & UX** | GO salary cutoff + escalating rent tax (`50%` → `99%`). Clean 2-embed board messages, live **4s countdown timers** (content-only edits, zero flicker), `<@user>` mentions in player lists, button-based **Build / Mortgage / Unmortgage** menus, set-completion tips, and **history-preserving messages** (rolls, buys & events are never overwritten). |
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
| **Custom** | 2–5 | Configurable | Configurable | Interactive modal with 12 live table rule toggles |

See [docs/RULES.md](docs/RULES.md) for the complete rules specification.

---

## ⌨️ Slash Commands

All commands are flat top-level commands with the `mp-` prefix:

| Command | Description |
| :--- | :--- |
| `/mp-create [mode] [thread]` | Open a lobby in the current channel (`thread:true` to use a thread) |
| `/mp-join` | Join the active lobby *(re-posts the lobby cleanly at the bottom)* |
| `/mp-leave` | Leave the active lobby *(re-posts the lobby cleanly at the bottom)* |
| `/mp-status` | Open a private live view with **Trade**, **Properties**, **Mortgage**, and **Build / Mortgage** buttons |
| `/mp-trade` | Open the private **Trade Builder** |
| `/mp-properties [player] [all]` | Inspect your own companies, peek at any player's, or browse all 28 with ownership tags & PNG deed cards |
| `/mp-mortgage` | Open the button-based **Mortgage / Unmortgage** manager |
| `/mp-theme <modern\|vintage>` | Switch the server's board theme live *(Manage Server / Administrator only)* |
| `/mp-company <name>` | Inspect any company deed, rent table & real-world profile (with autocomplete) |
| `/mp-calc <name>` | Quick rent calculator across all building / group levels |
| `/mp-rules [topic]` | Reference cards for every mechanic & custom auction rule |
| `/mp-stop` | Stop the active lobby or game in the current channel *(host or moderator)* |
| `/mp-ping` | Check bot latency, WebSocket ping, uptime, and active games |
| `/mp-profile [player]` | View XP, level progress bar, win rate, streaks, mode wins & lifetime stats |
| `/mp-achievements [player]` | View unlocked & locked gameplay achievements (`12` total, with bonus XP) |
| `/mp-leaderboard [sort]` | Rank players by **XP & Level**, **Wins**, or **Highest Net Worth** |
| `/mp-help` | Overview of all commands & gameplay |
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
| `LOG_LEVEL` | Optional | `info` *(default)* |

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
npm test                  # Run Vitest suite (44 tests)
npm run simulate          # Run 100 headless AI-vs-AI games across all core modes
npm run generate:assets   # Regenerate Modern & Vintage PNG packs + previews
npm run deploy:commands   # Deploy slash commands via Discord REST API
npm start                 # Run dist/index.js
```

### Hosting on Railway

Monopolymon is hosted on [Railway](https://railway.com) using the included multi-stage [`Dockerfile`](Dockerfile) (`node:22-slim` with `fontconfig`, `fonts-dejavu-core`, and `fonts-liberation` so board PNGs render cleanly):

1. Connect the GitHub repo (`main` branch) — Railway auto-detects the `Dockerfile` and **auto-deploys on every push**.
2. Add the environment variables above in **Service → Variables** (leave `DISCORD_DEV_GUILD_ID` unset in production for global commands).
3. Attach a **Railway Volume** mounted at **`/app/data`** so `profiles.json` and `guild-themes.json` persist across redeploys.
4. No public domain or HTTP port is needed (Discord Gateway worker). Run `npm run deploy:commands` manually whenever slash commands change.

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
│   │   ├── boardRenderer.ts     # Full boards & spotlight tile overlays
│   │   ├── deedRenderer.ts      # 560×700 deed cards & high-contrast spotlight cards
│   │   ├── spaceRenderer.ts     # All 40 space cards & dice roll renderer
│   │   ├── companySymbols.ts    # Bespoke geometric emblems for all 28 companies
│   │   ├── geometry.ts          # 1600×1600 tile geometry & token anchors
│   │   ├── themes.ts            # Modern & Vintage palettes + GuildThemeStore
│   │   └── fonts.ts / drawHelpers.ts / index.ts
│   └── discord/                 # discord.js v14 adapter
│       ├── commands.ts          # Slash command definitions & permission guards
│       ├── profileStore.ts      # Persistent stats, XP, levels & 12 achievements
│       ├── views.ts             # Embeds, buttons, select menus, modals, live timers
│       ├── sessionManager.ts    # Game coordinator, bot loop, history-preserving routing
│       └── config.ts / registerCommands.ts / types.ts / index.ts
├── assets/                      # Pre-generated Modern/Vintage packs, PFP & previews
├── scripts/                     # simulate.ts, generate-assets.ts
├── tests/                       # Vitest unit & regression suite
├── docs/RULES.md                # Full rules specification
├── Dockerfile / .dockerignore   # Multi-stage Railway container with DejaVu/Liberation fonts
├── tsconfig.scripts.json        # Compiles scripts/*.ts cleanly for Node 20 & 22
├── AGENTS.md                    # Instructions for AI coding agents
└── .github/workflows/ci.yml     # CI (typecheck, build, test, simulate)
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
- Discord message-history, `<@id>` mention, lock-bypass, and component-limit rules
- Rendering readability constraints & NixOS font registration
- Security rules (`.env`, `data/`, `examples/`) and verification commands

---

## 🗺 Roadmap

- [x] **Phase 1:** Pure TypeScript game engine, tests, 100-game simulation verifier, open-source repo setup
- [x] **Phase 2:** Modern & Vintage visual asset packs, `1600×1600` live renderer, bespoke company emblems, spotlight & deed cards, bot PFP
- [x] **Phase 3:** `discord.js` v14 bot adapter, 18 flat `mp-*` slash commands (incl. `/mp-ping` & `/mp-dev`), live countdown timers, button-based Build/Mortgage/Unmortgage flows, and persistent profile stats / XP / achievements / leaderboard

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Disclaimer

Monopolymon is an independent open-source fan project. It is not affiliated with, endorsed by, or sponsored by Hasbro, Inc., monopoly-game.io, or any of the companies whose names appear on the board. All trademarks belong to their respective owners.

## License

[MIT](LICENSE)
