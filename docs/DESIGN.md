# Design System — Certificate + Table

Monopolymon renders every board, deed, space card and spotlight in `src/render/`. The system is
**one vocabulary, two tables**: the board is a map of game state, and every reading surface is a
paper certificate. Modern and Vintage change the table materials and palette; they share layout,
type roles, owner seals, sector glyphs and copy.

Source of truth lives in code, not in this document:

| Area | Where |
| :--- | :--- |
| Palette tokens, group ramps, owner seals, type scales, contrast helpers | `src/render/tokens.ts` |
| Theme composition (palette, fonts, groups, tokens) | `src/render/themes.ts` |
| Shared copy: money, tiers, rent ladder, owner lines, mortgage, slip model | `src/render/labels.ts` |
| Paper certificate shell, fitted text, pills, tinted rows | `src/render/cardKit.ts` |
| Tile geometry, token anchors, token exclusion rects | `src/render/geometry.ts` |
| Shapes, glyphs, seals, dice, emblems | `src/render/drawHelpers.ts`, `companySymbols.ts` |
| Brand avatar | `src/render/branding.ts` (rasterizes `assets/branding/bot-logo.svg`) |
| Invariants and tests | `tests/design_tokens.test.ts`, `tests/render.test.ts` |
| Asset generation and the visual reference sheet | `scripts/generate-assets.ts`, `assets/previews/system-sheet.png` |

## Design concept

- **The table is the game state.** A 1600×1600 board that stays legible at 420 px: group bands,
  sector glyphs, level numerals, one-line names, price pills, owner edge and seat-shape seal,
  token shapes. It carries what you need to decide a move, not the full rent table.
- **The certificate is the reference.** Deeds, landing slips, space/chance/casino cards and the
  dice slip are paper in both themes. They carry canonical rent tables, owner identity, build cost
  and mortgage terms, with a single type and copy vocabulary.
- **Two materials, one grammar.** Modern is the navy table with emerald brand and brass signal;
  Vintage is the parchment table with oxblood brand and sage centre. Both use paper certificates
  for reading surfaces, so a deed or spotlight never inverts the reading experience.

## Palette

### Modern (navy table, emerald brand, brass signal)

| Role | Value |
| :--- | :--- |
| Table outer / frame / inner | `#0F172A` / `#1E293B` / `#475569` |
| Tile / tile alt | `#1D2B47` / `#243455` |
| Border / corner | `#475569` / `#223150` |
| Board text / secondary / muted | `#FFFFFF` / `#E2E8F0` / `#CBD5E1` |
| Price on tile | `#0A1222`, with `#F8FAFC` price text |
| Centre | `#1E293B → #0F172A`, accent `#34D399` |
| Brand banner | `#0B1424` with brass keyline `#F2C14E`; signal `#F2C14E` |
| Paper / ink / muted / rule | `#F7FAF8` / `#11161A` / `#4A5A5E` / `#8A9A96` |
| Tint / highlight | `#E9EFEC` / `#FBEBC0` |
| Semantic board: chance / tax / casino / go / jail | `#F2C14E` / `#FDA4AF` / `#C084FC` / `#34D399` / `#FDBA74` |
| Semantic card inks on paper | `#8A5A00` / `#B4232F` / `#6B21A8` / `#0E7A5F` / `#9A4A0E` |

### Vintage (parchment table, oxblood brand, sage centre)

| Role | Value |
| :--- | :--- |
| Table outer / frame / inner | `#2C1E14` / `#1E1610` / `#4A3728` |
| Tile / tile alt | `#F3ECD9` / `#ECE2C9` |
| Border / corner | `#3A2C21` / `#E6DAC0` |
| Board text / secondary / muted | `#241A12` / `#4A382B` / `#6E5A46` |
| Price on tile | `#241A12`, with `#F4EAD6` price text |
| Centre | `#D9E7C9 → #C6D8B5`, accent `#9A1D18` |
| Brand banner | `#C1272D` with ink keyline; signal `#A3221D` |
| Paper / ink / muted / rule | `#F4EAD6` / `#241A12` / `#6E5A46` / `#B9A78A` |
| Tint / highlight | `#EADCC0` / `#EAD9A9` |
| Semantic board: chance / tax / casino / go / jail | `#75530E` / `#991B1B` / `#6B21A8` / `#B3261E` / `#9A3A0A` |

### Curated group ramps and auto-ink

Each group has one curated ramp per theme (`GROUP_RAMPS`). Text and glyphs on a fill are never
hard-coded white or black: `pickInk(fill)` chooses whichever of `#FFFFFF` or `#11161A` has the
higher WCAG contrast. Every band, seal, token, badge and pill uses that rule.

| Group | Modern band (ink) | Vintage band (ink) |
| :--- | :--- | :--- |
| Supermarkets | `#C98A3C` (ink) | `#8A5A24` (white) |
| Apparel & Cosmetics | `#62BDE8` (ink) | `#2F6F93` (white) |
| Cafes & Restaurants | `#EE6FA6` (ink) | `#B23A6B` (white) |
| Social Networks | `#F08A3C` (ink) | `#B2571A` (white) |
| Airlines | `#DD5A52` (ink) | `#A3221D` (white) |
| Marketplaces | `#F2C14E` (ink) | `#8F6B10` (white) |
| Automotive | `#48C774` (ink) | `#1F7A45` (white) |
| Technology | `#5B8DEF` (ink) | `#14657A` (white) |
| Finance | `#7C93C4` (ink) | `#33415C` (white) |
| Industry | `#9AA08F` (ink) | `#5F6357` (white) |

Auto-ink on every band is verified at ≥ 4.5:1 in both themes; band vs tile stays ≥ 3.0:1
(measured ≥ 3.80 modern, ≥ 4.16 vintage).

## Owner seals, sector glyphs and levels

- **Owner seals** are five fixed shapes and fills, in seat order 1–5: diamond, star, crown, hex,
  shield (`SEAT_SHAPES`). Seat 1 Ivory `#F3ECDD`, seat 2 Brass `#E8B53A`, seat 3 Coral `#E8604C`,
  seat 4 Jade `#2FA37A`, seat 5 Indigo `#5A57DA`; the seat numeral 1–5 is auto-ink.
- Seal order is identical in both themes, on board chips, cards, spotlight and tokens, and
  matches the chat glyphs `◆ ★ ♛ ⬡ 🛡` (`TOKEN_EMOJIS`). A test enforces the parity.
- Seals, tokens and the board owner edge use the same dual keyline (white + ink) so shapes read
  on light and dark surfaces.
- **Sector glyphs** mark the 10 groups (group band 48 px) so ownership and level read without
  relying on hue alone. On the board the band carries the sector glyph, a level numeral and a
  branch/tower glyph; level 5 (**Corporation**) uses the tower glyph.
- **Tokens**: Ø48 px for 1–3 players, Ø36 px for 4–5; spacing at least Ø + 4; an active-player
  ring marks the current token.

## Typography

Fonts are bundled under `assets/fonts/` (SIL Open Font License 1.1; licence texts are
`OFL-*.txt`, provenance and SHA-256s in `SOURCE.md`). There are no host fonts, no `fc-match` and
no child processes; renders are byte-deterministic across machines.

| Family | Weights | Role |
| :--- | :--- | :--- |
| Bitter | 700, 900 | Display: wordmark and titles (900 reserved for display/hero) |
| Archivo | 400, 500, 600, 700, 800 | Meta 400, labels 500, names/values 600, emphasis 700, heavy UI 800 |
| Barlow Condensed | 600, 700 | Dense board labels: tile names, corner lines, mortgage pill |
| IBM Plex Mono | 600, 700 | Every price, rent, roll total and timer value |

Weight roles are fixed: 400 meta · 500 labels · 600 names/values · 700 emphasis · 900 display
only. `src/render/fonts.ts` registers each face under a Monopolymon alias; font directory
resolution is `MONOPOLYMON_FONT_DIR` → walk up from the module → walk up from the working
directory. A missing file fails with an actionable error instead of silently falling back.

Size floors (canvas px at native size; `BOARD_TYPE`/`CARD_TYPE` in `tokens.ts`):

- Board tile name 28–30 px Barlow Condensed Bold, one fitted line (28 at 420 px ≈ 7.4 px);
  price 28 px mono in a 112×38 px pill; level numeral 30 px; band glyph 30 px.
- Spotlight title 64 px (52 px for names over 12 characters); hero label 40 px, hero value
  104 px; identity row 34 px; footer 34 px.
- Deed title 38 px (32 px long); deed row labels 18 px / values 20 px; stat labels 13 px /
  values 22 px; meta 15 px; footer 13 px.
- Space/Chance headline up to 44 px, title 46 px, body 22 px, meta 16 px, footer 13 px.

## Board anatomy (1600 px → 420 px)

- Canvas 1600×1600, 40 spaces, corners 222 px, side tiles 124.9×222 px, color band 48 px.
- Each company tile: group band with auto-ink sector glyph + level numeral + branch/tower glyph;
  one-line name; 112×38 price pill; 10 px owner edge strip in the owner's seal colour plus a
  42 px seat-shape seal chip (seat numeral auto-ink) when owned.
- No tile emblems, full-tile owner wash, initials, building sprites or floor price chips. The
  board is a state map; the full rent table lives on the deed.
- Mortgage state replaces the band glyphs: `MORTGAGED` pill on top/bottom tiles plus a separate
  `4r` badge at the outer corner; side tiles show `MORTGAGED · 4r` rotated in the band.
- Name aliases are limited to two top/bottom tiles (`Qatar Air`, `Turkish Air`); every other
  name and all card/deed/spotlight titles use the full name.
- Corners: GO (wordmark, arrow, `COLLECT $2,000`), Jail (bars cell, `JAIL`, `JUST VISITING`),
  Casino (dashed ring, `777`, `CASINO`), Go To Jail (siren icon, `GO TO / JAIL`). Corner tokens
  sit in a bottom lane.
- Token/label clearance is enforced over all 40 tiles × 1–5 tokens by `getTokenExclusionRects`:
  tokens never overlap names, prices, seals, corner copy, Chance/Tax labels or the jail bars.

### Centre composition

The live centre is state-forward: mode and round, current player's shape and `NAME'S TURN`, a
slightly rotated brand plate (navy + brass keyline in Modern, oxblood + ink double rule in
Vintage), paper dice (112 px; the Speed die has a bevel and `SPEED` label), the roll label and
64 px total, and a 28 px economy line (salary/tax). The blank/template board keeps the larger
78 px wordmark and edition line.

## Landing slip (spotlight)

`renderBoardSpotlightPng` draws the board, frames the highlighted tile (signal accent) with an
arrow and composes a 900×900 paper slip on a 1084 px overlay:

- Header band (auto-ink): company emblem, `#` position, price; title case name in Bitter Black
  (64 px, or 52 px for long names); identity row (sector, owner or dashed `unowned` seal).
- Hero block from `buildSlipModel`: label 40 px, value 104 px mono, subline 30 px. States:
  - `PRICE` — unowned: price plus "Auction opens at $X".
  - `MORTGAGED / NO RENT` — with forced-auction countdown.
  - `NO RENT $0` — owner is in Jail.
  - `YOUR COMPANY` — current owner's current rent.
  - `RENT DUE` — rent debt phase / viewing another owner's tile.
  - `RENT PAID` — other owner, rent settled on this landing, no debt.
- Current and next tier rows with `CURRENT` / `NEXT` tags and canonical labels; footer ring
  with build / mortgage / unmortgage costs. The full table stays on the deed.
- `destinationPosition` frames the destination of a movement Chance card while the Chance card
  stays in the centre. The Discord runtime (`resolveSpotlightTarget` in `views.ts`) passes the
  Chance tile where the card was drawn (from the `chance_drawn` event's `position`) as the
  spotlight position and the resolved landing as `destinationPosition`; the preview
  (`spotlight-modern-chance.png`) is generated the same way.

## Paper deeds and cards

- **Deed** (560×700, both themes): paper shell; group band with emblem, `SPACE #`, price, title
  case name and group; full-width mortgage banner under the header when mortgaged (e.g.
  `Mortgaged · forced auction in 4 rounds`), never a rotated stamp; owner row with seal, owner
  name and level summary; canonical rent table (`rentLadder`/`deedRentRows`) with the active
  tier highlighted in ink + highlight + `CURRENT` pill; Finance and Industry use their own
  labels (e.g. `1 finance owned`, worked roll-7 industry examples); stat strip `BUILD COST`,
  `MORTGAGE (50%)`, `UNMORTGAGE (60%)` (`Build = None` when not buildable); space metadata and
  edition footer.
- **Space / Chance / Casino cards** (560×460): same paper shell. Meta row `SPACE #` + semantic
  label; Chance title states the action and the body only the extra clause (advance cards do
  not repeat the title); Casino shows the 777 ring, `CASINO`, jackpot and three rule rows (Bet,
  Pick/Match, Jackpot chance); GO, Jail, Go To Jail and Tax use complete copy. The no-card
  template keeps draw-deck copy.
- **Dice slip** (680×220): paper dice roll banner.
- Copy, money formatting (`$1,800`), tier names and level summaries come from `labels.ts` so a
  deed, slip, board and chat line cannot drift apart.

## Asset pipeline

`npm run generate:assets` deterministically writes every committed asset: both theme packs
(boards, dice, tokens, space/chance cards), all previews (showcases, spotlights, deeds,
space/chance cards), `assets/branding/bot-pfp.png` (rasterized from the `assets/branding/bot-logo.svg`
bot emblem), and `assets/previews/system-sheet.png` (1400×1000 — ramps, seals, levels, type
specimen, materials, semantic inks, legend, contrast summary). Inputs are fixed: bundled OFL
fonts, the SVG emblem, a seeded RNG, a fixed showcase time, lossless PNG at `compressionLevel: 1`.

- Drift check: `npm run generate:assets && git diff --exit-code -- assets`.
- `tests/design_tokens.test.ts` checks the committed preview inventory, the system sheet size
  and the 512×512 avatar (rasterized from `bot-logo.svg` with transparent corners for the circular
  crop). The bot emblem is the one theme-independent brand asset; the board and cards use the
  Modern/Vintage palettes.
- `assets/fonts` is the only asset directory read at runtime; the bot draws boards and cards
  dynamically and the previews are documentation snapshots.

## Accessibility guarantees and tests

`tests/design_tokens.test.ts` (50 tests) enforces:

- **Contrast matrix** — auto-ink on all 10 group bands in both themes ≥ 4.5:1; band vs tile
  ≥ 3.0:1; five owner seals ≥ 4.5:1; semantic board colours on every board surface ≥ 4.5:1;
  semantic card inks and paper text roles ≥ 4.5:1.
- **Seat parity** — fixed `SEAT_SHAPES` order, five fills, shared token order and indices across
  themes and chat glyphs.
- **Fit** — all 28 company names on top/bottom and side tiles, spotlight titles, deed titles,
  price pill, tax lines, Chance titles and corner copy.
- **Occlusion** — all 40 tiles × 1–5 tokens fit inside the tile, keep spacing, and avoid the
  name/price/seal/corner/tax exclusion rects.
- **Vocabulary** — one tier vocabulary across deed/slip/tests, canonical Finance/Industry
  ladders, full money formatting, mortgage banner + pill strings, Chance card title/body rules.
- **Slip hero states** — each of the six hero states and their edge cases.
- **Theme/type/token discipline** — modern keeps its navy/emerald/brass identity, bundled font
  families and weight roles, no hard-coded hex outside `tokens.ts`/`themes.ts`, no font
  fallback or child-process spawning.
- **Preview inventory** — required preview files, system-sheet size, avatar size.

`tests/render.test.ts` covers runtime rendering (avatar sizes, Chance destinations, async/sync
byte equality, theme store). Visual review at 420 px (Discord embed size), 550 px and 390 px is
manual: inspect renders with `read_image` before shipping a render change.

## Changing things safely

1. **Colour / type / seal changes** — edit `src/render/tokens.ts` (palettes, `GROUP_RAMPS`,
   `OWNER_SEALS`/`SEAT_SHAPES`, `BOARD_TYPE`/`CARD_TYPE`). Do not scatter hex values into
   renderers; the hard-coded-hex test fails if you do.
2. **Copy or tier changes** — edit `src/render/labels.ts`, then the engine rent data if the
   rules changed, then `docs/RULES.md`.
3. **Layout changes** — edit `src/render/geometry.ts`; keep token anchors and
   `getTokenExclusionRects` in sync so the occlusion test covers the new layout.
4. **Renderer/component changes** — update `cardKit.ts` / `drawHelpers.ts` / the specific
   renderer, then run `npx vitest run tests/design_tokens.test.ts tests/render.test.ts`.
5. **Preview or asset changes** — regenerate with `npm run generate:assets`, inspect the
   affected images at 420/550/390 with `read_image`, and confirm the diff matches the intended
   change (`git diff --exit-code -- assets` must be clean once committed).
6. **Docs** — update README preview images/alt text and this file when the system changes.
