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
- **Avoid secrets.** Never commit `.env*` files (except `.env.example` placeholders), Discord tokens, private keys, or local IDE files.

## Pull Request Checklist

- Clear description of what changed and why.
- Unit tests covering new behavior or bug fixes.
- `npm run typecheck`, `npm run build`, `npm test`, and `npm run simulate` all pass.
