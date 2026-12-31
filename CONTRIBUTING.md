# Contributing to Monopolymon

Thank you for your interest in contributing!

## Development Setup

1. Fork and clone the repository.
2. Install dependencies (requires Node.js ≥ 20):
   ```bash
   npm install
   ```
3. Run checks before opening a pull request:
   ```bash
   npm run typecheck
   npm run build
   npm test
   npm run simulate
   ```

## Architecture Guidelines

- **Keep `src/engine/` completely pure and Discord-agnostic.** Engine modules must never import `discord.js`, file-system APIs, or rendering libraries.
- **Inject randomness via `Rng`.** Never call `Math.random()` directly inside game logic so tests and simulations remain deterministic.
- **Return `ActionResult` instead of throwing** on invalid player moves. Reserve thrown errors for invalid programmer input (e.g., creating a game with 1 player).
- **Document rule differences.** Whenever adding or changing a game rule, update both `docs/RULES.md` and the relevant test suite in `tests/`.
- **Keep rules users see in sync.** Timeout/auto-play values, Custom-lobby settings, auctions and trading rules live in the engine and are mirrored in `/mp-rules` (`src/discord/commands.ts`, `buildRulesEmbed` in `views.ts`) and `/mp-help` (`sessionManager.ts`). Update both the doc and the in-bot copy when any of those change.
- **Visual changes follow the design system.** Tokens, palettes, owner seals and type scales live in `src/render/tokens.ts`; shared copy lives in `src/render/labels.ts`; see `docs/DESIGN.md`. Do not hand-edit files under `assets/` — regenerate them with `npm run generate:assets`.
- **Fonts are bundled OFL.** Fonts live in `assets/fonts/` and must ship with their license texts (`OFL-*.txt`) and `SOURCE.md` provenance. Renderers must not depend on host fonts, `fc-match`, or font fallback strings.
- **Avoid secrets.** Never commit `.env*` files (except `.env.example` placeholders), Discord tokens, private keys, or local IDE files.

## Pull Request Checklist

- Clear description of what changed and why.
- Unit tests covering new behavior or bug fixes.
- `npm run typecheck`, `npm run build`, `npm test`, and `npm run simulate` all pass.
- For rendering or design-token changes: `npx vitest run tests/design_tokens.test.ts tests/render.test.ts` passes, regenerated renders are reviewed at 420 px, 550 px and 390 px (coding agents can use their `read_image` tool), and `npm run generate:assets && git diff --exit-code -- assets` is clean once the regenerated assets are committed.
- For Discord UX changes (prompts, buttons, trade offers, Custom rules panel, accessibility text): `npx vitest run tests/discord_views.test.ts tests/discord_session.test.ts` passes and the single timer representation, role checks and component limits are respected.
- For rule, timeout, Custom-panel or trading changes: `docs/RULES.md` and the `/mp-rules` / `/mp-help` copy match the implementation.
