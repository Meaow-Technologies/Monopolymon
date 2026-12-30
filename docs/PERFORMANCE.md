# Performance Notes (Measured)

All numbers below were measured on the same host in this environment (Node 24.22.3,
`@napi-rs/canvas`, 4-core shared machine; absolute milliseconds are noisy, ratios are stable).
The baseline is commit `6114aeb` before the optimization wave.

## Render path (dominant cost)

Profiling showed PNG encoding is 93–97% of every render (drawing a board is ~11 ms; encoding it
at the default zlib level is ~350–450 ms). `renderBoardSpotlightPng` previously encoded the
whole board, decoded it, composited a card, and encoded the whole board again.

Implemented:

- `src/render/png.ts`: centralised lossless PNG encoding with `compressionLevel: 1`.
- `boardRenderer.ts`: shared `drawBoardInto`; spotlight composites the board + card on one
  canvas and encodes once (removed the base-board PNG round-trip).
- `renderBoardPngAsync`: draws synchronously, then awaits `canvas.encode("png", { compressionLevel: 1 })`
  so timers/other games/interactions are not blocked during encoding. Sync `renderBoardPng`
  remains for assets/tests and is byte-identical.
- Deed, space, and dice renderers use the same level-1 encoder.

Measured medians (interleaved A/B, same state):

| Operation | Baseline | After | Speedup |
|---|---:|---:|---:|
| Live board, Modern | 347.9 ms | 178.6 ms | **1.95×** |
| Live board, Vintage | 383.0 ms | 196.1 ms | **1.95×** |
| Deed card (Modern, buildable) | 31.7 ms | 25.1 ms | **1.27×** |
| Space card (GO) | 16.4 ms | 12.7 ms | **1.29×** |
| Dice roll image | 10.7 ms | 8.2 ms | **1.30×** |
| Spotlight, company landing | 605.9 ms | 197.2 ms | **3.07×** |
| Spotlight, corner GO | 586.1 ms | 192.9 ms | **3.04×** |
| Spotlight, jail | 628.1 ms | 189.5 ms | **3.32×** |

Losslessness: decoded RGBA SHA-256 of baseline vs refactored output matched **15/15** cases
(blank/live boards both themes, deed, space, dice, spotlights for company/corner/jail/chance).
Async board bytes equal sync bytes. PNG files grow at level 1 (board ~0.7 MB → ~1.04 MB,
spotlight ~0.46 MB → ~0.53 MB), still well under Discord's attachment limit.

Event-loop responsiveness (5 ms heartbeat during a board render):

- baseline synchronous encode: **0 ticks**, 350–620 ms stall;
- `renderBoardPngAsync`: **28–37 ticks**, max gap ≈ 37–49 ms.

## Engine / simulation

- Removed the write-only `state.events` rolling log (no reader in `src/`, `tests/`, or
  `scripts/`; action returns still carry their event arrays). On an identical 180,653-step
  seeded bot run: CPU 478.5 → 416.9 ms (**−12.9%**), wall 460.1 → 399.8 ms (**−13.1%**).
- Simulation remains deterministic across repeated runs (same seed → identical stats):
  `node dist/scripts-build/scripts/simulate.js` runs 100 games in **0.79–0.83 s** node time
  (baseline 0.81–0.94 s; `npm run simulate` adds ~4.7 s of `tsc` compilation).
- `npm run simulate` stats after fixes (identical over 3 independent runs):

  ```
  [CLASSIC ] 25/25 finished | avg rounds: 107.8 | avg steps: 2116
  [SPEED   ] 25/25 finished | avg rounds: 93.6  | avg steps: 1557
  [SHOWDOWN] 25/25 finished | avg rounds: 80.1  | avg steps: 1142
  [TEAM2V2 ] 25/25 finished | avg rounds: 102.3 | avg steps: 2065
  ```

  (The step/round counts differ from baseline because gameplay bugs were fixed — e.g. the M1
  leak and timeout cascades — not because of a determinism regression.)

## What was *not* done, and why

- **Not 100× faster:** PNG encoding of a 1600×1600 lossless image is the floor (~165 ms at
  level 1). JPEG q90 would encode in ~41 ms (~8–9×), but changes format/quality and attachment
  names; it was not adopted without product sign-off. Lower resolutions or lossy WebP would
  similarly change documented output. The achieved wall-time gains are 1.3–3.3× per render plus
  non-blocking encoding and roughly halved render duty cycle per turn.
- **Not "delete half the codebase":** the audit found only ~60 LOC of clearly dead exports/
  config plus the write-only event log and a few dead fields/branches. Removing half of the
  ~13.5k source LOC would remove live features. Net source LOC increased because fixes added
  validation, settlement paths, and safety checks; the test suite grew substantially (from
  44 tests to 205, including 42 property/regression tests and an invariant checker).
- **Remaining known limitations:** vintage pre-generated PNGs depend on host font resolution
  (`fc-match`) and were not regenerated; `node:20` is end-of-life though still in the CI matrix;
  the Railway volume mounted at `/app/data` must be writable by UID 1000 now that the container
  runs as `node`; canvas native memory is high but not a leak (async encoding lets finalizers
  run).
