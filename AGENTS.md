# AGENTS.md

Guide for AI coding agents assisting or making changes in **Monopolymon**.

## Project Snapshot

Monopolymon is an open-source TypeScript Discord bot (`discord.js` v14 + `@napi-rs/canvas`, ESM, Node ≥ 20) reimplementing [monopoly-game.io/en](https://monopoly-game.io/en) with 28 real global companies across 10 industry sectors, a 40-space board, 20+1 Chance cards, a Casino corner mini-game, dynamic anti-stalling economy, Speed Die, AI bots, and dual rendered board themes (`modern` & `vintage`).

- **No cosmetics or loot systems:** Profile stats, XP, levels, win streaks, **12 gameplay achievements**, and `/mp-leaderboard` (`src/discord/profileStore.ts`, persisted to `data/profiles.json`) **are** supported. Do **not** add skins, cases, crafting, upgrader wheels, shops, or cosmetic items.
- **Custom auction rule (intentional divergence):** Auctions open at **10% of listed price** by default (90% off), proceed round-robin one bidder at a time with **`+$2`**, **`+$10`**, **`+$50`**, and **`+$100`** increment buttons (buttons show the resulting total; plus Custom bid), and exclude the decliner by default (`auctionExcludeDecliner: true`).
- **Keep docs aligned:** update `docs/RULES.md` when a game rule, timeout or Custom panel setting changes; update `docs/DESIGN.md` when the visual system changes; update `docs/INVARIANTS.md` when engine or render invariants change.

## Architecture & Module Boundaries

```text
src/engine/   Pure, zero-dependency, Discord-agnostic game engine
src/render/   @napi-rs/canvas PNG renderer (boards, deeds, slips, cards) + GuildThemeStore
src/discord/  discord.js v14 slash commands, views, session manager, .env loader
src/index.ts  Bot entrypoint & graceful shutdown wiring
scripts/      Headless simulation & asset pack generator (compiled via tsconfig.scripts.json)
tests/        Vitest unit, render, UX & regression tests
```

Strict layer rules:
- `src/engine/` must **never** import `discord.js`, `@napi-rs/canvas`, or Node filesystem APIs. It must stay deterministic when passed a seeded PRNG (`createSeededRng`).
- Reuse engine eligibility helpers instead of reimplementing rules in UI code:
  - `getUpgradableProperties(state, playerId)`
  - `getMortgageableProperties(state, playerId)`
  - `getUnmortgageableProperties(state, playerId)`
  - `getSetCompletionTips(state, playerId)`
  - `getUnmortgageCost(company)` (exported from `src/engine/board.ts`)
- The Sell page's `getSellableProperties` (`src/discord/views.ts`) mirrors engine `sellBuilding`
  eligibility (own turn/debt, even-build highest first, sell-back ratio); keep it in sync with
  the engine if selling rules change.
- Relative TypeScript imports **must** use `.js` extensions (ESM `"type": "module"`).

## Key Engineering Conventions

### Discord UX & Message Lifecycle
- **Preserve game history:** Never overwrite Roll, Landed Space, Buy, Casino, Jail, Debt, Trade or Bankruptcy messages. Retire the previous prompt with `disableMessageButtons(...)`, which clears `content` and components while keeping embeds and attachments, then send a fresh message (`buildRollLandingMessage`, `buildActionNoticeMessage`, `buildGameView`, `buildAuctionMessage`).
- **Exceptions that edit in place:**
  - Live auction bid and timer updates edit `session.auctionMessageId`; the deed is rendered once per auction and cached (`session.auctionImage`), and bid updates do not re-upload files.
  - The countdown timer (`TIMER_EDIT_INTERVAL_MS = 4000`) edits **only** `{ content, allowedMentions: { parse: [] } }` so PNGs never flicker and players are never re-pinged.
  - Trade-offer messages edit to a settled summary and strip buttons on accept, decline, withdraw or expiry (`buildTradeOfferMessage` → `buildTradeOfferSettledView`); the live turn message is not disturbed.
  - Ephemeral panels edit in place: Manage hub, trade builder, Custom rules panel (`mono:crules:*`), and the public lobby message after each rule change.
- **Lobby repost rule:** Every join/leave (via `/mp-join`, `/mp-leave`, or lobby buttons) deletes the previous lobby message and posts a fresh one at the bottom.
- **Phase prompts:** `formatTurnTimerContent` in `views.ts` renders one phase-specific guidance line, the consequence, the missed-turn counter when relevant and **exactly one** time representation (`⏱/⚠️ Ns` + bar); do not add `<t:R>` or a second clock. If you change an auto-play default, change `handleTimeout` in `src/engine/actions.ts` and the prompt together.
- **Mentions:** Use `formatPlayerMention(player)` in `src/discord/views.ts` (`<@id>` for humans, `**name**` for bots) where a ping is intended, and always pass controlled `allowedMentions`. Only the turn-start game view, the current auction bidder and a trade recipient ping once. Roll/landing messages, timer refreshes, lobbies and `/mp-status` use `{ users: [] }` or `{ parse: [] }`. Use plain `player.name` in embed titles, footers, and select menu options (Discord does not render `<@id>` there).
- **Trade offers:** One public offer message per trade with `Accept trade` / `Decline` / `Withdraw offer`; Discord cannot vary public-message components per viewer, so all three buttons are shown publicly and **handlers enforce roles** with specific ephemeral denials. Up to 3 pending table offers (`MAX_PENDING_TRADES`); a 4th is rejected. Session tracks `tradeMessageIds` and `tradeOfferSnapshots`; offers expire when the engine removes them from `pendingTrades` (proposer rolls or ends their turn). Expiry copy is "Offer expired when <name> rolled/ended their turn."
- **Custom rules panel:** Host-only ephemeral structured panel, two pages (`Money & time`, `Building & rounds`), 9 settings; changes apply immediately and the public lobby message is edited. Invalid selections are rejected with "Nothing changed" copy — no silent coercion. Salary stop and rent-tax start are ordered (tax cannot start before salary stops; moving salary past tax explicitly moves tax start). `buildCustomRulesModal` / legacy `mono:modal:customrules` remain only as a compatibility fallback; keep it in sync if you add a setting.
- **Manage hub:** Visible labels are `Build (N)`, `Sell (N)`, `Mortgage (N)`, `Unmortgage (N)`; do not reintroduce the retired combined labels or "Upgrade" wording. Debt resolution (`Raise cash`) opens the hub with Sell/Mortgage first. Stale or out-of-turn menu clicks return ephemeral guidance instead of failing silently. `upg:*` handlers remain for old messages only.
- **Button grammar:** exactly one green primary (`ButtonStyle.Success`) per phase; `Primary` for secondary emphasis such as Manage; `Secondary` neutral; `Danger` only for irreversible actions (surrender confirmation, cancel lobby). Disable buttons with a visible reason when not eligible (e.g. unaffordable Buy). Auction increment labels show the resulting total. `More actions…` is a string select (`mono:more:<sessionId>`) holding Manage, Trade, Companies, Pause (lock-wrapped), Surrender (confirmation first) and Rules & help.
- **Accessibility:** attachments carry a generated `description` (alt text) for board, spotlight, deed and auction images; `/mp-status` includes a compact `Text board` field; casino picks use textual `Selected:` states in addition to `✓`; placeholder/status copy uses the current vocabulary (company/companies, group, branch, Corporation, `2v2 Teams`, full dollar amounts, sentences in sentence case).
- **Rules & help:** `/mp-rules` topics live in `commands.ts` (`RULE_TOPICS`, including `timeouts`) and their bodies in `buildRulesEmbed` (`views.ts`), filled from the active `RulesConfig`. `/mp-help` copy lives in `sessionManager.ts`. Keep both aligned with `docs/RULES.md`, and run `npm run deploy:commands` when topics or command descriptions change.
- **Never use `fetchReply`:** It is deprecated in `discord.js` v14. Always pass `withResponse: true` and read `response.resource?.message?.id`.
- **Slash command prefixes:** All commands are flat top-level commands with the `mp-` prefix (`/mp-create`, `/mp-join`, `/mp-leave`, `/mp-status`, `/mp-trade`, `/mp-properties`, `/mp-mortgage`, `/mp-theme`, `/mp-company`, `/mp-calc`, `/mp-rules`, `/mp-stop`, `/mp-help`, `/mp-ping`, `/mp-profile`, `/mp-achievements`, `/mp-leaderboard`, `/mp-dev test`, `/mp-dev shutdown`) — keep the `mp-` prefix consistent and do **not** convert them to nested `/monopoly` subcommands.
- **Developer-only commands:** `/mp-dev` has `.setDefaultMemberPermissions(0n)` (hides it from non-admins in servers) and enforces `isDeveloperUser(interaction.user.id, this.devUserId)` against `DISCORD_DEV_ID`.
- **Profile tracking (`src/discord/profileStore.ts`):** Track human-only action deltas per session via `recordSessionEvents(session, events)` (stored per session, independent of the returned event array length) and finalize strictly once in `cleanupIfEnded` using `session.statsRecorded`. Persistence is atomic (temp + rename), corrupt files are quarantined, and failed saves are retried from `tick()`. Never award XP or record profiles for bots.

### Concurrency & Component Limits
- **Do not block read-only ephemeral menus on `session.busy`:** `tick()` runs every 1s (4s timer edits + 1.2s bot steps + PNG renders). Read-only button scopes (`game:props`, `game:props_all`, `game:manage`, `game:mortmenu`, `game:trade`, `upg:open`, `mgr:menu`, `mgr:back`, `auc:custom`, `tb:cash`, `surrender:cancel`) and read-only string selects (`prop:owner`, `prop:select`) bypass `withSessionLock`. More-actions choices for Companies, Rules & help, Manage, Trade and the Surrender prompt are handled without the lock; `Pause` uses it.
- For **mutating** interactions that collide with `session.busy`, `withSessionLock` returns `false` — always reply ephemerally (`"⏳ Updating the board — please tap again in a second."`) instead of silently dropping the interaction.
- Respect Discord component limits strictly:
  - ≤ 5 `ActionRow`s per message
  - ≤ 5 buttons per row (for `buildPortfolioActionButtonsView`, cap property buttons at 20 + 1 `← Back` row)
  - ≤ 25 options per `StringSelectMenuBuilder` (split 28 companies across 2 dropdowns)
  - Button labels ≤ 80 chars, select option labels ≤ 100 chars, descriptions ≤ 100 chars
- Discord cannot render different components for different viewers on a public message. Role restrictions must be enforced in the handler with an ephemeral denial, never only by hiding a button.

### Rendering (`src/render/`)
- **Design system first:** see [`docs/DESIGN.md`](docs/DESIGN.md). The board is a **state map** (group band, sector glyph, level numeral/glyph, one-line name, 112×38 price pill, owner edge, seat-shape seal, tokens; no tile emblems, full-tile owner wash, initials or building sprites). The full rent table lives on the paper deed only.
- **Bundled OFL fonts:** `src/render/fonts.ts` registers the 11 faces in `assets/fonts/` under Monopolymon aliases. No `fc-match`, no host families, no CSS fallback strings, no child processes. Resolution order is `MONOPOLYMON_FONT_DIR` (optional override) → walk up from the module → walk up from the cwd; a missing file throws an actionable error listing the files. Keep the licence texts (`OFL-*.txt`) and `SOURCE.md` with the fonts.
- **Weight roles:** 400 meta · 500 labels · 600 names/values · 700 emphasis · 900 display only (Bitter Black: wordmark, titles, hero labels). Bitter 700/900 + Archivo 400–800 (Bitter/Archivo static instances), Barlow Condensed 600/700 (dense board labels), IBM Plex Mono 600/700 (all numbers). Canvas aliases are single-face; do not pass numeric weights.
- **Token architecture:** `tokens.ts` owns palettes, `GROUP_RAMPS`, `OWNER_SEALS`/`SEAT_SHAPES`, `BOARD_TYPE`/`CARD_TYPE`, and WCAG helpers (`pickInk`, `contrastRatio`). `themes.ts` composes themes from tokens; renderers must not hard-code hex outside `tokens.ts`/`themes.ts` (test enforced). Every fill uses `pickInk(fill)` — never assume white or ink text.
- **Fixed seat order:** `SEAT_SHAPES = ["diamond", "star", "crown", "hex", "shield"]` and the five seal fills/seat numerals are identical in both themes, on board chips, cards, spotlights, tokens and the chat glyph order (`TOKEN_EMOJIS`: ◆ ★ ♛ ⬡ 🛡). Change the order in one place only, or parity tests fail.
- **Shared vocabulary:** `labels.ts` owns money formatting, tier labels, rent ladders (`deedRentRows`), owner lines, mortgage banner/pill, economy line, Chance card extras, `BOARD_NAME_ALIASES` and `buildSlipModel`. Do not invent copy in a renderer that duplicates these; only two board name aliases are allowed (`Qatar Air`, `Turkish Air`; full names on cards/deeds/spotlights).
- **Spotlight:** `renderBoardSpotlightPng` draws the board, frames the target tile and composes the 900×900 landing slip with the `cardKit.ts` paper shell. Hero states come from `buildSlipModel` (PRICE / MORTGAGED · NO RENT / NO RENT / YOUR COMPANY / RENT DUE / RENT PAID). For a movement Chance card, `resolveSpotlightTarget` in `views.ts` passes the Chance tile where the card was drawn (`chance_drawn` event `position`) as `spotlightPosition` with `options.destinationPosition` = resolved landing, so the Chance card stays in the centre and the frame/arrow point at the destination; otherwise the landing tile is targeted.
- **Geometry:** `geometry.ts` owns tile layouts, `COLOR_BAND_THICKNESS = 48`, token anchors and `getTokenExclusionRects`; `tests/design_tokens.test.ts` checks all 40 tiles × 1–5 tokens for containment, spacing (Ø + 4) and overlap with names, prices, seals, corner copy, Chance/Tax labels and jail bars. If you add text or graphics to a tile, update the exclusion rects or the test fails.
- **Deeds and cards:** `cardKit.ts` is the shared paper shell (fitted text, tag pills, tinted rows, dividers, edition footer). Deeds are 560×700, space/chance/casino cards 560×460, dice slip 680×220. Mortgage copy is a full-width banner on the deed and a pill on the board (`MORTGAGED` + a separate `4r` badge on top/bottom tiles; `MORTGAGED · 4r` on side tiles).
- **Async rendering on the bot hot path:** `renderBoardPngAsync` and `renderBoardSpotlightPng` draw synchronously then encode PNG asynchronously (lossless `compressionLevel: 1`, single encode for spotlights). `buildGameView`/`buildStatusView`/`buildRollLandingMessage` snapshot state before awaiting so the board PNG and embed always describe the same state. Keep sync `renderBoardPng` for assets/tests; both produce identical bytes. See `docs/PERFORMANCE.md`.
- **Brand emblem:** `assets/branding/bot-logo.svg` is the source for the bot avatar and README hero (a dapper bot in a top hat and monocle inside a gold coin ring of property colours). `renderBrandAvatarPng(size)` in `src/render/branding.ts` rasterizes it with Skia's SVG decoder (no fonts, no browser); `generate:assets` writes the 512 px `bot-pfp.png`. Corners are transparent on purpose for Discord's circular crop. Edit the SVG, never the generated PNG.
- **Assets are generated, never hand-edited:** `scripts/generate-assets.ts` deterministically writes both theme packs, every preview (showcases, spotlights, deeds, space/chance cards), `assets/branding/bot-pfp.png` (rasterized from `assets/branding/bot-logo.svg`) and `assets/previews/system-sheet.png` from the bundled fonts, the SVG emblem and a seeded RNG. `npm run generate:assets && git diff --exit-code -- assets` must be clean after regeneration is committed. `tests/design_tokens.test.ts` checks the preview inventory, system-sheet size (1400×1000) and avatar (512×512). `assets/` is documentation/runtime-font storage: the bot reads only `assets/fonts` at runtime and renders boards/cards dynamically.
- **Visual review:** `read_image` is available. Inspect changed renders at **420 px** (Discord embed width), **550 px** and **390 px** before shipping; check contrast, text fit, token overlap and that reading surfaces stay legible.

### Hosting, Deployment & Scripts
- **Hosted on Railway:** Auto-deploys on push to `main` from GitHub using the multi-stage [Dockerfile](Dockerfile) (`node:22-slim`). Runs as a Discord Gateway worker with **no HTTP port or public domain**, as the non-root `node` user (UID 1000).
- **Container fonts:** The runtime stage installs no system font packages (only `ca-certificates`) and copies `assets/fonts` into the image. `.dockerignore` excludes `assets/*` but re-includes `!assets/fonts` and `!assets/fonts/**`. Do not add font APT packages or remove the `.dockerignore` exceptions.
- **Persistent storage:** A Railway Volume is mounted at **`/app/data`** to persist `data/profiles.json` and `data/guild-themes.json` across redeploys. The mounted volume must be writable by UID 1000 (`node`).
- **Commands & restarts:** Pushing code auto-redeploys on Railway; only run `npm run deploy:commands` manually when `src/discord/commands.ts` changes — the UI refresh changed `/mp-rules` topics (added `timeouts`) and descriptions, so schedule a deploy. Skip `DISCORD_DEV_GUILD_ID` in production for global commands. `/mp-dev shutdown` exits cleanly, which causes Railway's default restart policy to restart the container.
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
| `npm test` | Run Vitest suite (`tests/*.test.ts`; 12 files / 302 tests at the UI refresh) |
| `npm run test:watch` | Run Vitest in watch mode |
| `npm run simulate` | Run 100 headless AI-vs-AI games across the 4 preset modes (Classic, Speed, Showdown, 2v2; Custom excluded) |
| `npm run generate:assets` | Regenerate both asset packs, all previews, the brand avatar and the system sheet (deterministic, bundled fonts) |
| `npm run deploy:commands` | Register slash commands with Discord (uses `DISCORD_DEV_GUILD_ID` if set) |
| `npm start` | Run the compiled bot (`node dist/index.js`) |
| `npm run dev` | Build and run the compiled bot |

## Verification Checklist

Before finishing any code change:
1. Run `npm run typecheck && npm run build && npm test`.
2. If you touched `src/engine/`, also run `npm run simulate`, plus the property suites (`tests/invariants.property.test.ts`, `tests/regression_properties.test.ts`) and keep `docs/INVARIANTS.md` aligned. Pause-vote clock rule: an open vote is a suspension reason in `isTurnClockSuspended` alongside auction/debt, so `turnTimerSuspendedAtMs` tracks one continuous interval and overlapping reasons are credited once; tests live in `tests/engine_regressions.test.ts`.
3. If you touched `src/render/` or design tokens, run `npx vitest run tests/design_tokens.test.ts tests/render.test.ts`, visually review the changed output at 420/550/390 px with `read_image`, and run `npm run generate:assets && git diff --exit-code -- assets` (clean once regenerated assets are committed).
4. If you touched Discord UX (prompts, buttons, trade offers, panels, alt text), run `npx vitest run tests/discord_views.test.ts tests/discord_session.test.ts`; confirm handler role checks, component limits and the single timer representation.
5. Add or update targeted tests in `tests/` for new behavior or bug fixes; if a rule or timeout changed, update `docs/RULES.md` and the `/mp-rules` / `/mp-help` copy.
6. If `src/discord/commands.ts` changed, run `npm run deploy:commands` when deploying.
7. Commit your edits cleanly on `main` (never staging `.env`, `data/`, or `examples/`).
