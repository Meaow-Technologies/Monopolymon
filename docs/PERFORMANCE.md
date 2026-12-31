# Performance Notes (Measured)

All numbers below were measured on the same host in this environment (Node 24.22.3,
`@napi-rs/canvas`, 4-core shared machine; absolute milliseconds are noisy, ratios are stable).
The original baseline is commit `6114aeb` before the optimization wave. The refresh numbers come
from the post-refresh benchmark run on the same machine, using the fixed showcase state
(Speed, round 14, four players, fixed clock `32 * 60_000`) described under
[Re-running measurements](#re-running-measurements).

Two separate comparisons matter:

- **vs. original baseline** — what the live product gained from the optimization wave.
- **vs. previous optimized renderer** — what the visual refresh itself cost or saved. The refresh
  was not a speed pass; the new board carries more state and the honest summary is "roughly
  flat, about 8% slower on the modern board".

## Render path

Profiling showed PNG encoding is the dominant cost (drawing a board is a few milliseconds;
encoding at the default zlib level is hundreds). `renderBoardSpotlightPng` previously encoded the
whole board, decoded it, composited a card, and encoded the whole board again.

Implemented earlier and still in place:

- `src/render/png.ts`: centralised lossless PNG encoding with `compressionLevel: 1`.
- `boardRenderer.ts`: shared `drawBoardInto`; spotlight composites the board + card on one
  canvas and encodes once (no base-board PNG round-trip).
- `renderBoardPngAsync`: draws synchronously, then awaits `canvas.encode("png", { compressionLevel: 1 })`
  so timers, other games and interactions are not blocked during encoding. Sync `renderBoardPng`
  remains for assets/tests and is byte-identical to the async path.
- Deed, space, chance and dice renderers use the same level-1 encoder.

What changed in the visual refresh:

- The board now draws group bands, sector glyphs, level numerals, owner seals/edges and tokens on
  every tile. That extra detail adds roughly 8% to the modern board render and leaves the
  vintage board about 4% faster than before.
- The vintage grain pass was reduced from 3,000 to 1,800 centre dots plus 1,200 board dots, with
  precomputed colours, after an earlier post-refresh vintage median of about 221 ms.
- Single-encode spotlight, lossless level-1 PNG, async encode on the bot path and the auction
  deed cache are unchanged.

Measured medians (11 runs for board/deed/card operations, 5 for spotlights; same state, same
host):

| Operation | Original baseline | Previous optimized | Current | Budget | vs. baseline | vs. previous |
|---|---:|---:|---:|---:|---:|---:|
| Live board, Modern (sync) | 347.9 ms | 178.6 ms | 196.2 ms | ≤ 220 ms | **1.77× faster** | 1.10× slower |
| Live board, Vintage (sync) | 383.0 ms | 196.1 ms | 189.5 ms | ≤ 220 ms | **2.02× faster** | 1.03× faster |
| Board, Modern async | — | — | 190.2 ms | ≤ 220 ms | — | — |
| Deed card 560×700 (Modern, buildable) | 31.7 ms | 25.1 ms | 20.9 ms | ≤ 30 ms | **1.52× faster** | 1.20× faster |
| Space card 560×460 | 16.4 ms | 12.7 ms | 13.0 ms | ≤ 18 ms | 1.26× faster | ≈ flat |
| Chance card 560×460 | — | — | 12.4 ms | ≤ 18 ms | — | — |
| Spotlight, company landing | 605.9 ms | 197.2 ms | 195.7 ms | ≤ 215 ms | **3.10× faster** | ≈ flat |
| Spotlight, Chance card | — | — | 193.8 ms | ≤ 215 ms | — | — |

The earlier spotlight corner/jail measurements (586–628 ms baseline, 189–193 ms after the
optimization wave) were not re-run separately; the company/Chance spotlights above are the
refresh's representative spotlight numbers.

Honest framing of the claims:

- Spotlight is about **3.0× faster than the original baseline**, and the board is about **1.8×
  faster** (Modern) / **2.0× faster** (Vintage). Those are the figures to quote.
- The refresh itself is **not** a speedup. Against the previous optimized renderer, Modern board
  is about 10% slower, Vintage board is about 3% faster, deed is about 20% faster, and
  space/chance/spotlight are flat within noise. Do not merge "the refresh" into "the 3× speedup".
- Budgets still hold with headroom on this host; shared-host outliers of tens of milliseconds
  were observed.

Losslessness and byte sizes:

- The optimization wave verified decoded RGBA SHA-256 identity against the original baseline on
  15/15 cases. The refresh intentionally changes pixels, so that baseline pixel-identity check no
  longer applies. Async and sync board renders still produce identical bytes
  (`tests/render.test.ts`).
- Board PNGs (live, current): Modern **1,129,536 B** (~1.13 MB), Vintage **1,197,015 B** (~1.20 MB);
  blank boards 1,021,768 B / 1,101,570 B. All are under the **1.3 MB** budget and will fit
  Discord's attachment limit. Board size grew from the previous ~1.04 MB because the refresh adds
  bands, seals, glyphs and text to every tile.
- Spotlight preview files are roughly 0.57–0.61 MB (e.g. `spotlight-modern-company.png` 566,296 B,
  `spotlight-modern-casino.png` 611,071 B); deeds are ~78–84 KB and space cards ~35–45 KB.

Event-loop responsiveness: the earlier heartbeat measurement (28–37 ticks during an async board
render, max gap ~37–49 ms, versus 0 ticks and a 350–620 ms stall with synchronous encode) was
taken on the previous renderer. The async encode design is unchanged, but that heartbeat test was
not re-run for the refresh; the current async/sync medians above (190.2 / 196.2 ms) are the
measured evidence.

Asset generation is deterministic: `npm run generate:assets` ran twice with exit 0 both times,
and a SHA-256 manifest over all 160 asset files was identical across the two runs. Inputs are the
bundled OFL fonts, a seeded RNG, a fixed showcase time and lossless PNG at `compressionLevel: 1`.
`npm run generate:assets && git diff --exit-code -- assets` is clean once regenerated assets are
committed.

## Engine / simulation

These figures are from the earlier optimization wave; the refresh only changed pause-vote clock
bookkeeping (`PauseVoteState.startedAtMs`/`deadlineMs` and the single-interval suspension in
`isTurnClockSuspended`/`turnTimerSuspendedAtMs`) and did not change engine hot paths.

- Removed the write-only `state.events` rolling log (no reader in `src/`, `tests/`, or
  `scripts/`; action returns still carry their event arrays). On an identical 180,653-step
  seeded bot run: CPU 478.5 → 416.9 ms (**−12.9%**), wall 460.1 → 399.8 ms (**−13.1%**).
- Simulation remains deterministic across repeated runs (same seed → identical stats).
  `npm run simulate` re-run after the refresh: 100/100 games finished with zero errors and the
  same aggregate stats as documented:

  ```
  [CLASSIC ] 25/25 finished | avg rounds: 107.8 | avg steps: 2116
  [SPEED   ] 25/25 finished | avg rounds: 93.6  | avg steps: 1557
  [SHOWDOWN] 25/25 finished | avg rounds: 80.1  | avg steps: 1142
  [TEAM2V2 ] 25/25 finished | avg rounds: 102.3 | avg steps: 2065
  ```

  (The step/round counts differ from the original baseline because gameplay bugs were fixed —
  e.g. the M1 leak and timeout cascades — not because of a determinism regression.)

## What was *not* done, and why

- **Not 100× faster:** PNG encoding of a 1600×1600 lossless image is the floor (~165 ms at
  level 1). JPEG q90 would encode in ~41 ms (~8–9×), but changes format/quality and attachment
  names; it was not adopted without product sign-off. Lower resolutions or lossy WebP would
  similarly change the documented output. The achieved wall-time gains are roughly 1.25–3.0× per
  render across the baseline set, plus non-blocking encoding and a much smaller render duty cycle
  per turn.
- **Not "delete half the codebase":** the audit found only ~60 LOC of clearly dead exports/config
  plus the write-only event log and a few dead fields/branches. Removing half of the source would
  remove live features. Net source LOC increased because fixes added validation, settlement paths
  and safety checks; the test suite grew from 44 tests to **302 tests across 12 files**, including
  property/regression suites, render and design-token invariants, and Discord UX tests.

## Remaining known limitations

- **Node 20 is end-of-life** though it is still in the CI matrix (`20`, `22`).
- **Docker was not built or run in this environment** (no Docker daemon available). The
  Dockerfile and `.dockerignore` changes (bundled fonts copied, no system font packages, assets
  filtered) were reviewed statically; an image build and a container render smoke test are still
  worth doing before the next deploy.
- The Railway volume mounted at `/app/data` must be writable by UID 1000 (`node`).
- Canvas native memory is high but not a leak; async encoding lets finalizers run. Peak RSS was
  not re-measured after the refresh.
- Shared-host timing is noisy: absolute milliseconds vary by run and machine; use the budgets and
  ratios, and re-run interleaved if a change matters.
- The 2×/3× claims are against the **original baseline** only. Against the previous optimized
  renderer the refresh is flat-to-slightly-slower on the live board; see the table.

## Re-running measurements

The harness used for these numbers is a scratch script (not committed; it lives outside the
tracked source, under `.swarm/ui-critique/impl-render/scratch/perf.mjs` during the refresh).
It is small to recreate:

1. Compile the scripts target so the renderer/engine are available as ESM:
   `npx tsc -p tsconfig.scripts.json`.
2. Create a fixed showcase state at a fixed clock, e.g. `createGame({ id: "showcase", mode: "speed",
   players: [...4 players], nowMs: 0, rng: createSeededRng(2026) })`, then set round 14, current
   player, ownership, a mortgaged company, a buy decision at position 21, and pass
   `now = 32 * 60_000` to every renderer. Using the same fixed state and clock as
   `buildShowcaseState()` in `scripts/generate-assets.ts` keeps the numbers comparable.
3. Import from `dist/scripts-build/src/render/index.js`, call `ensureFontsRegistered()`, warm up
   twice, time 11 runs (5 for spotlights) with `performance.now()` and report the **median**:

   ```js
   async function bench(name, fn, n = 11) {
     for (let i = 0; i < 2; i++) await fn();
     const times = [];
     for (let i = 0; i < n; i++) {
       const t = performance.now();
       await fn();
       times.push(performance.now() - t);
     }
     times.sort((a, b) => a - b);
     console.log(name, times[Math.floor(times.length / 2)].toFixed(1) + "ms");
   }

   await bench("board sync modern", () => R.renderBoardPng("modern", state, now));
   await bench("board async modern", () => R.renderBoardPngAsync("modern", state, now));
   await bench("spotlight company", () => R.renderBoardSpotlightPng("modern", state, 18, { nowMs: now }), 5);
   await bench("deed", () => R.renderDeedCardPng("modern", 18, state));
   await bench("space card", () => R.renderSpaceCardPng("modern", 20, { state }));
   ```

4. Record PNG sizes from the returned `Buffer.length` and compare against the 220/215/30/18 ms
   budgets and the 1.3 MB board budget.
