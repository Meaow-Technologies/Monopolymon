# AGENTS.md

Guide for AI coding agents assisting or making changes in **Monopolymon**.

## Project Snapshot

Monopolymon is an open-source TypeScript Discord bot (`discord.js` v14 + `@napi-rs/canvas`, ESM, Node ≥ 20) reimplementing [monopoly-game.io/en](https://monopoly-game.io/en) with 28 real global companies across 10 industry sectors, a 40-space board, 20+1 Chance cards, a Casino corner mini-game, dynamic anti-stalling economy, Speed Die, AI bots, and dual rendered board themes (`modern` & `vintage`).

- **No cosmetics or loot systems:** Profile stats, XP, levels, win streaks, **12 gameplay achievements**, and `/mp-leaderboard` (`src/discord/profileStore.ts`, persisted to `data/profiles.json`) **are** supported. Do **not** add skins, cases, crafting, upgrader wheels, shops, or cosmetic items.
- **Custom auction rule (intentional divergence):** Auctions open at **10% of listed price** (90% off), proceed round-robin one bidder at a time with **`+$2`**, **`+$10`**, **`+$50`**, and **`+$100`** increment buttons (plus Custom Bid modal), and exclude the decliner by default (`auctionExcludeDecliner: true`).
- **Keep `docs/RULES.md` aligned** if you change any core game rule.

## Architecture & Module Boundaries

```text
src/engine/   Pure, zero-dependency, Discord-agnostic game engine
src/render/   @napi-rs/canvas PNG renderer (1600×1600 boards, deeds, spaces) + GuildThemeStore
src/discord/  discord.js v14 slash commands, views, session manager, .env loader
src/index.ts  Bot entrypoint & graceful shutdown wiring
scripts/      Headless simulation & asset pack generator (compiled via tsconfig.scripts.json)
tests/        Vitest unit & regression tests
```

Strict layer rules:
- `src/engine/` must **never** import `discord.js`, `@napi-rs/canvas`, or Node filesystem APIs. It must stay deterministic when passed a seeded PRNG (`createSeededRng`).
- Reuse engine eligibility helpers instead of reimplementing rules in UI code:
  - `getUpgradableProperties(state, playerId)`
  - `getMortgageableProperties(state, playerId)`
  - `getUnmortgageableProperties(state, playerId)`
  - `getSetCompletionTips(state, playerId)`
  - `getUnmortgageCost(company)` (exported from `src/engine/board.ts`)
- Relative TypeScript imports **must** use `.js` extensions (ESM `"type": "module"`).

## Key Engineering Conventions

### Discord UX & Message Lifecycle
- **Preserve game history:** Never overwrite Roll, Landed Space, Buy, Casino, Jail, Debt, Trade, or Bankruptcy messages. Call `disableMessageButtons(...)` on the previous message and send a fresh one (`buildRollLandingMessage`, `buildActionNoticeMessage`, `buildGameView`, or `buildAuctionMessage`).
- **Exceptions that edit in place:**
  - Live auction bids edit `session.auctionMessageId`.
  - The 4-second countdown timer (`TIMER_EDIT_INTERVAL_MS = 4000`) edits **only** `{ content, allowedMentions: { parse: [] } }` so PNGs never flicker and users are never re-pinged.
- **Lobby repost rule:** Every join/leave (via `/mp-join`, `/mp-leave`, or lobby buttons) deletes the previous lobby message and posts a fresh one at the bottom.
- **Player mentions:** Use `formatPlayerMention(player)` in `src/discord/views.ts` (`<@id>` for humans, `**name**` for bots) in player lists, auction queues, and standings. Always pass controlled `allowedMentions` so only the active turn's player/bidder actually gets pinged (`{ users: [] }` for lobbies and `/mp-status`). Use plain `player.name` in embed titles, footers, and select menu options (Discord does not render `<@id>` there).
- **Never use `fetchReply`:** It is deprecated in `discord.js` v14. Always pass `withResponse: true` and read `response.resource?.message?.id`.
- **Slash command prefixes:** All commands are flat top-level commands with the `mp-` prefix (`/mp-create`, `/mp-join`, `/mp-leave`, `/mp-status`, `/mp-trade`, `/mp-properties`, `/mp-mortgage`, `/mp-theme`, `/mp-company`, `/mp-calc`, `/mp-rules`, `/mp-stop`, `/mp-help`, `/mp-ping`, `/mp-profile`, `/mp-achievements`, `/mp-leaderboard`, `/mp-dev test`, `/mp-dev shutdown`) — keep the `mp-` prefix consistent and do **not** convert them to nested `/monopoly` subcommands.
- **Developer-only commands:** `/mp-dev` has `.setDefaultMemberPermissions(0n)` (hides it from non-admins in servers) and enforces `isDeveloperUser(interaction.user.id, this.devUserId)` against `DISCORD_DEV_ID`.
- **Profile tracking (`src/discord/profileStore.ts`):** Track human-only action deltas per session via `recordSessionEvents(session, events)` (stored per session, independent of the returned event array length) and finalize strictly once in `cleanupIfEnded` using `session.statsRecorded`. Persistence is atomic (temp + rename), corrupt files are quarantined, and failed saves are retried from `tick()`. Never award XP or record profiles for bots.

### Concurrency & Component Limits
- **Do not block read-only ephemeral menus on `session.busy`:** `tick()` runs every 1s (4s timer edits + 1.2s bot steps + PNG renders). Read-only menus (`game:props`, `game:props_all`, `game:manage`, `game:mortmenu`, `game:trade`, `upg:open`, `mgr:menu`, `mgr:back`, `auc:custom`, `tb:cash`, and `prop:owner` / `prop:select`) must bypass `withSessionLock` so they always respond immediately.
- For **mutating** interactions that collide with `session.busy`, `withSessionLock` returns `false` — always reply ephemerally (`"⏳ Updating the board..."`) instead of silently dropping the interaction.
- Respect Discord component limits strictly:
  - ≤ 5 `ActionRow`s per message
  - ≤ 5 buttons per row (for `buildPortfolioActionButtonsView`, cap property buttons at 20 + 1 `← Back` row)
  - ≤ 25 options per `StringSelectMenuBuilder` (split 28 companies across 2 dropdowns)
  - Button labels ≤ 80 chars, select option labels ≤ 100 chars, descriptions ≤ 100 chars

### Rendering (`src/render/`)
- Board canvas is `1600×1600` (`src/render/geometry.ts`). Desktop Discord downscales embeds to ~420px wide, so spotlight cards must use high-contrast surfaces, bold readable typography, minimal text, and fill the center court (`CENTER_SIZE - 40`).
- **Async rendering on the bot hot path:** `renderBoardPngAsync` and `renderBoardSpotlightPng` draw synchronously then encode PNG asynchronously (lossless `compressionLevel: 1`, single encode for spotlights). `buildGameView`/`buildStatusView`/`buildRollLandingMessage` snapshot state before awaiting so the board PNG and embed always describe the same state. Keep sync `renderBoardPng` for assets/tests; both produce identical bytes. See `docs/PERFORMANCE.md`.
- **Font loading on Linux/NixOS:** Never rely on multi-family CSS font fallback strings in `@napi-rs/canvas` (they can silently render blank text on NixOS). Always register fonts via `src/render/fonts.ts` (`fc-match` + `GlobalFonts.registerFromPath`). Because resolution uses the host's `fc-match`, regenerated vintage PNGs can differ across machines.
- All 28 companies have bespoke geometric emblems in `src/render/companySymbols.ts` and all 40 spaces have card renderers in `src/render/spaceRenderer.ts`.
- Pre-generated PNGs live under `assets/modern/`, `assets/vintage/`, `assets/branding/`, and `assets/previews/`. They are repository/preview artifacts: the bot renders boards and cards dynamically at runtime and does not read `assets/`.

### Hosting, Deployment & Scripts
- **Hosted on Railway:** Auto-deploys on push to `main` from GitHub using the multi-stage [Dockerfile](Dockerfile) (`node:22-slim`). Runs as a Discord Gateway worker with **no HTTP port or public domain**, as the non-root `node` user (UID 1000).
- **Container fonts:** `Dockerfile` installs `fontconfig`, `fonts-dejavu-core`, and `fonts-liberation` (+ `fc-cache -fv`) so `@napi-rs/canvas` renders text cleanly in production.
- **Persistent storage:** A Railway Volume is mounted at **`/app/data`** to persist `data/profiles.json` and `data/guild-themes.json` across redeploys. The mounted volume must be writable by UID 1000 (`node`).
- **Commands & restarts:** Pushing code auto-redeploys on Railway; only run `npm run deploy:commands` manually when `src/discord/commands.ts` changes (skip `DISCORD_DEV_GUILD_ID` in production for global commands). Note that `/mp-dev shutdown` exits cleanly, which causes Railway's default restart policy to restart the container.
- **Scripts:** `scripts/*.ts` must import from `../src/...` (never `../dist/...`) and compile via `tsconfig.scripts.json` into `dist/scripts-build` so clean checkouts and Node 20 CI pass without `--experimental-strip-types`.

## Security & Git Hygiene

- **Never read, print, log, or commit `.env`, `data/`, or `examples/`.** `.env` holds live bot credentials and `DISCORD_DEV_ID`. Only `.env.example` (placeholders) is tracked; `.env*`, `*.pem`, `*.key`, `.npmrc`, and `.git-credentials` are gitignored — keep them untracked.
- Keep commits small, focused, and conventional (e.g., `feat(discord): ...`, `fix(engine): ...`, `docs: ...`). Verify `git status` is clean after committing.
- When `src/discord/commands.ts` changes, remind the user to run `npm run deploy:commands && npm start`. Otherwise remind them to restart with `npm start`.

## Commands

| Command | Purpose |
| :--- | :--- |
| `npm run typecheck` | Strict TypeScript check (`tsc --noEmit`) |
| `npm run build` | Compile to `dist/` (`tsc -p tsconfig.build.json`) |
| `npm test` | Run Vitest suite (`tests/*.test.ts`) |
| `npm run test:watch` | Run Vitest in watch mode |
| `npm run simulate` | Run 100 headless AI-vs-AI games across the 4 preset modes (Classic, Speed, Showdown, 2v2; Custom excluded) |
| `npm run generate:assets` | Regenerate Modern & Vintage asset packs + preview PNGs |
| `npm run deploy:commands` | Register slash commands with Discord (uses `DISCORD_DEV_GUILD_ID` if set) |
| `npm start` | Run the compiled bot (`node dist/index.js`) |
| `npm run dev` | Build and run the compiled bot |

## Verification Checklist

Before finishing any code change:
1. Run `npm run typecheck && npm run build && npm test`.
2. If you touched `src/engine/`, also run `npm run simulate`.
3. If you touched `src/render/`, verify rendered PNGs (or run `npm run generate:assets` if static assets changed) and check `tests/render.test.ts`.
4. Add or update targeted tests in `tests/` for new behavior or bug fixes; for engine state changes, run the property suite (`tests/invariants.property.test.ts`, `tests/regression_properties.test.ts`) and keep `docs/INVARIANTS.md` aligned.
5. Commit your edits cleanly on `main` (never staging `.env`, `data/`, or `examples/`).
