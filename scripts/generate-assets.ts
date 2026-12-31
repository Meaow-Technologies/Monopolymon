/**
 * Deterministically generates every committed Monopolymon asset:
 *  - Base 40-space board templates for both themes (1600x1600)
 *  - Dice faces (standard + Speed Die), tokens, building sprites, chance template
 *  - All 40 board-space cards per theme
 *  - Every README/demo preview: showcases, spotlights, deeds (normal + mortgaged),
 *    space/chance cards, dice banner, brand avatar, and the system sheet
 *
 * Uses the bundled OFL fonts in assets/fonts (no host fonts, no fc-match), so
 * `npm run generate:assets && git diff --exit-code -- assets` is clean on any machine.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import { BOARD_SPACES, createGame, createSeededRng, PROPERTY_GROUPS, type SpeedDieFace } from "../src/engine/index.js";
import {
  BOARD_THEME_IDS,
  FONT_ALIASES,
  GROUP_IDS,
  GROUP_RAMPS,
  MODERN_PALETTE,
  OWNER_SEALS,
  THEME_PALETTES,
  VINTAGE_PALETTE,
  contrastRatio,
  drawBranchGlyph,
  drawBranchIcon,
  drawChanceCardGraphic,
  drawCorpGlyph,
  drawCorporationIcon,
  drawDieFace,
  drawOwnerSeal,
  drawPlayerToken,
  drawSectorIcon,
  drawSpeedDieFace,
  ensureFontsRegistered,
  getBoardTheme,
  KEYLINE_WHITE,
  pickInk,
  renderBoardPng,
  renderBoardSpotlightPng,
  renderBrandAvatarPng,
  renderDeedCardPng,
  renderDiceRollPng,
  renderSpaceCardPng,
  type BoardTheme,
} from "../src/render/index.js";

ensureFontsRegistered();
const ASSETS_ROOT = "assets";
const PREVIEW_DIR = join(ASSETS_ROOT, "previews");
const SHOWCASE_NOW = 32 * 60_000;

function ensureDir(dir: string): void {
  mkdirSync(dir, { recursive: true });
}

function generateThemePack(theme: BoardTheme): void {
  const dir = join(ASSETS_ROOT, theme.id);
  const diceDir = join(dir, "dice");
  const tokenDir = join(dir, "tokens");
  ensureDir(dir);
  ensureDir(diceDir);
  ensureDir(tokenDir);

  // 1. Base 40-space board template (no live state).
  writeFileSync(join(dir, "board.png"), renderBoardPng(theme));

  // 2. Standard 6-sided dice (256x256).
  for (let v = 1; v <= 6; v++) {
    const canvas = createCanvas(256, 256);
    const ctx = canvas.getContext("2d");
    drawDieFace(ctx, 20, 20, 216, v, theme);
    writeFileSync(join(diceDir, `die-${v}.png`), canvas.toBuffer("image/png"));
  }

  // 3. Speed Die faces (256x256): 1, 2, 3, BUS, M1.
  const speedFaces: SpeedDieFace[] = ["1", "2", "3", "bus", "m1"];
  for (const face of speedFaces) {
    const canvas = createCanvas(256, 256);
    const ctx = canvas.getContext("2d");
    drawSpeedDieFace(ctx, 20, 20, 216, face, theme);
    writeFileSync(join(diceDir, `speed-${face}.png`), canvas.toBuffer("image/png"));
  }

  // 4. Player tokens (192x192): same seat shapes/fills in both themes.
  for (const token of theme.tokens) {
    const canvas = createCanvas(192, 192);
    const ctx = canvas.getContext("2d");
    drawPlayerToken(ctx, 96, 96, 70, token, false);
    writeFileSync(join(tokenDir, `token-${token.index + 1}.png`), canvas.toBuffer("image/png"));
  }

  // 5. Building sprites (192x192; asset sheet + cards only, not board tiles).
  {
    const canvas = createCanvas(192, 192);
    const ctx = canvas.getContext("2d");
    drawBranchIcon(ctx, 96, 102, 130, theme);
    writeFileSync(join(dir, "branch.png"), canvas.toBuffer("image/png"));
  }
  {
    const canvas = createCanvas(192, 192);
    const ctx = canvas.getContext("2d");
    drawCorporationIcon(ctx, 96, 102, 130, theme);
    writeFileSync(join(dir, "corporation.png"), canvas.toBuffer("image/png"));
  }

  // 6. Chance card template (400x560, paper).
  {
    const canvas = createCanvas(400, 560);
    const ctx = canvas.getContext("2d");
    drawChanceCardGraphic(ctx, 20, 20, 360, 520, theme, "CHANCE", "?");
    writeFileSync(join(dir, "chance-card.png"), canvas.toBuffer("image/png"));
  }

  // 7. All 40 board space cards (companies + corners + tax + chance).
  const spacesDir = join(dir, "spaces");
  ensureDir(spacesDir);
  for (const space of BOARD_SPACES) {
    const fname = `space-${String(space.position).padStart(2, "0")}.png`;
    writeFileSync(join(spacesDir, fname), renderSpaceCardPng(theme, space.position));
  }

  console.log(`Generated complete ${theme.displayName} asset pack (incl. all 40 space cards) -> ${dir}/`);
}

/** Fixed mid-game showcase state shared by every preview. Deterministic (seeded RNG, fixed time). */
function buildShowcaseState() {
  const rng = createSeededRng(2026);
  const state = createGame({
    id: "showcase",
    mode: "speed",
    players: [
      { id: "p1", name: "Alice" },
      { id: "p2", name: "Bob" },
      { id: "p3", name: "Carol" },
      { id: "p4", name: "Dave" },
    ],
    nowMs: 0,
    rng,
  });

  state.round = 14;
  state.currentPlayerIndex = 0;
  state.casinoJackpot = 3500;
  state.lastRoll = { die1: 4, die2: 3, speedDie: "m1", isDoubles: false, isTriple: false, total: 7 };
  state.phase = { kind: "buy_decision", playerId: "p1", position: 21, price: 2200 };

  // Rich mid-game board state: monopolies, branches, a Corporation, mortgages, shared squares.
  state.players[0]!.position = 21; // Qatar Airways
  state.players[0]!.cash = 11400;
  state.players[1]!.position = 16; // Instagram
  state.players[1]!.cash = 7850;
  state.players[2]!.position = 10; // Jail
  state.players[2]!.inJail = true;
  state.players[2]!.cash = 4200;
  state.players[3]!.position = 16; // Sharing Instagram with Bob
  state.players[3]!.cash = 9600;

  // Alice owns Social Networks (Instagram 3 branches, TikTok 4 branches, YouTube Corporation).
  for (const pos of [16, 18, 19]) state.properties[pos]!.ownerId = "p1";
  state.properties[16]!.buildingLevel = 3;
  state.properties[18]!.buildingLevel = 4;
  state.properties[19]!.buildingLevel = 5;

  // Bob owns Technology & Supermarkets (Walmart mortgaged for 4 rounds).
  state.properties[37]!.ownerId = "p2";
  state.properties[39]!.ownerId = "p2";
  state.properties[39]!.buildingLevel = 2;
  state.properties[1]!.ownerId = "p2";
  state.properties[3]!.ownerId = "p2";
  state.properties[3]!.mortgaged = true;
  state.properties[3]!.mortgageRoundsLeft = 4;

  // Carol owns Finance + DHL (Mastercard mortgaged for 2 rounds).
  for (const pos of [5, 15, 25, 12]) state.properties[pos]!.ownerId = "p3";
  state.properties[15]!.mortgaged = true;
  state.properties[15]!.mortgageRoundsLeft = 2;

  // Dave owns Automotive + Amazon/eBay.
  for (const pos of [31, 32, 34, 26, 29]) state.properties[pos]!.ownerId = "p4";
  state.properties[31]!.buildingLevel = 1;
  state.properties[32]!.buildingLevel = 1;

  return state;
}

/** Draws a tiny text helper for the system sheet. */
function sheetText(
  ctx: SKRSContext2D,
  text: string,
  x: number,
  y: number,
  font: string,
  color: string,
  align: "left" | "center" | "right" = "left",
): void {
  ctx.save();
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y);
  ctx.restore();
}

/**
 * Deterministic "system sheet" (~1400x1000) documenting the visual system:
 * group ramps with auto-ink + contrast, owner seals/tokens, level badges, type roles,
 * table materials, semantic inks, and the ownership/group legend.
 */
function renderSystemSheetPng(): Buffer {
  const W = 1400;
  const H = 1000;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  const paper = MODERN_PALETTE.paper;
  const ink = MODERN_PALETTE.paperInk;
  const muted = MODERN_PALETTE.paperMuted;
  const rule = MODERN_PALETTE.paperRule;
  const accent = MODERN_PALETTE.cardChance;

  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, W, H);

  // Border + subtle inner rule.
  ctx.save();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 3;
  ctx.strokeRect(14, 14, W - 28, H - 28);
  ctx.strokeStyle = rule;
  ctx.lineWidth = 1;
  ctx.strokeRect(22, 22, W - 44, H - 44);
  ctx.restore();

  // Header.
  sheetText(ctx, "MONOPOLYMON", 48, 58, `900 44px ${FONT_ALIASES.displayBlack}`, ink);
  sheetText(
    ctx,
    "SYSTEM SHEET  ·  CERTIFICATE + TABLE  ·  ONE VOCABULARY, TWO TABLES",
    48,
    96,
    `600 18px ${FONT_ALIASES.sansSemiBold}`,
    muted,
  );
  sheetText(ctx, "GROUP  ·  OWNER  ·  LEVEL  ·  PRICE  ·  TYPE", 1352, 58, `700 14px ${FONT_ALIASES.sansBold}`, muted, "right");

  // --- Group ramps -------------------------------------------------------------------
  const rampTop = 148;
  const rowH = 35;
  sheetText(ctx, "GROUP RAMPS · CURATED HUE FAMILIES · AUTO-INK · VERIFIED CONTRAST", 48, rampTop, `700 14px ${FONT_ALIASES.sansBold}`, muted);
  const columns: Array<{ key: "modern" | "vintage"; x: number; title: string; tile: string }> = [
    { key: "modern", x: 48, title: "MODERN · NAVY TABLE", tile: MODERN_PALETTE.tileBg },
    { key: "vintage", x: 716, title: "VINTAGE · PARCHMENT TABLE", tile: VINTAGE_PALETTE.tileBg },
  ];
  const rowsTop = rampTop + 44;
  for (const col of columns) {
    sheetText(ctx, col.title, col.x, rampTop + 22, `700 13px ${FONT_ALIASES.sansBold}`, ink);
    GROUP_IDS.forEach((groupId, idx) => {
      const band = GROUP_RAMPS[col.key][groupId];
      const bandInk = pickInk(band);
      const y = rowsTop + idx * rowH;
      const swatchW = 50;
      const swatchH = 27;
      ctx.save();
      ctx.fillStyle = band;
      ctx.beginPath();
      ctx.roundRect(col.x, y - swatchH / 2, swatchW, swatchH, 5);
      ctx.fill();
      ctx.restore();
      drawSectorIcon(ctx, groupId, col.x + swatchW / 2, y, 20, bandInk);
      sheetText(ctx, PROPERTY_GROUPS[groupId].name, col.x + 60, y + 1, `600 16px ${FONT_ALIASES.sansSemiBold}`, ink);
      sheetText(ctx, band, col.x + 248, y + 1, `700 13px ${FONT_ALIASES.monoBold}`, muted);
      // Ink chip + ink hex.
      ctx.save();
      ctx.fillStyle = bandInk;
      ctx.beginPath();
      ctx.arc(col.x + 322, y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = rule;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
      sheetText(ctx, bandInk, col.x + 336, y + 1, `600 12px ${FONT_ALIASES.mono}`, muted);
      sheetText(
        ctx,
        `ink ${contrastRatio(band, bandInk).toFixed(1)}  ·  vs tile ${contrastRatio(band, col.tile).toFixed(1)}`,
        col.x + 442,
        y + 1,
        `700 12px ${FONT_ALIASES.monoBold}`,
        ink,
      );
    });
  }

  // --- Owner seals / tokens / level badges / legend ------------------------------------
  const sy = 600;
  sheetText(ctx, "OWNER SEALS + TOKENS · FIXED SEAT ORDER · DUAL KEYLINE", 48, sy - 48, `700 14px ${FONT_ALIASES.sansBold}`, muted);
  const sealY = sy;
  OWNER_SEALS.forEach((seal, i) => {
    const x = 74 + i * 104;
    drawOwnerSeal(ctx, x, sealY, 28, seal, String(seal.seat));
    drawPlayerToken(
      ctx,
      x + 56,
      sealY,
      18,
      {
        index: seal.seat - 1,
        name: `${seal.name} ${seal.shape}`,
        shape: seal.shape,
        fill: seal.fill,
        stroke: KEYLINE_WHITE,
        accent: seal.ink,
      },
      i === 0,
      MODERN_PALETTE.signal,
    );
    sheetText(ctx, `${seal.seat} · ${seal.shape}`, x + 20, sealY + 46, `700 14px ${FONT_ALIASES.sansBold}`, ink, "center");
    sheetText(ctx, `${seal.name} · ink ${contrastRatio(seal.fill, seal.ink).toFixed(1)}`, x + 20, sealY + 64, `500 12px ${FONT_ALIASES.sansMedium}`, muted, "center");
  });

  sheetText(ctx, "LEVEL BADGES · NUMERAL + GLYPH (CORPORATION = TOWER)", 640, sy - 48, `700 14px ${FONT_ALIASES.sansBold}`, muted);
  const levelBand = GROUP_RAMPS.modern.technology;
  const levelInk = pickInk(levelBand);
  for (let level = 1; level <= 5; level++) {
    const x = 640 + (level - 1) * 106;
    const y = sealY - 30;
    ctx.save();
    ctx.fillStyle = levelBand;
    ctx.beginPath();
    ctx.roundRect(x, y, 96, 40, 6);
    ctx.fill();
    ctx.restore();
    drawSectorIcon(ctx, "technology", x + 20, y + 20, 22, levelInk);
    sheetText(ctx, String(level), x + 58, y + 21, `700 24px ${FONT_ALIASES.monoBold}`, levelInk, "center");
    if (level === 5) drawCorpGlyph(ctx, x + 80, y + 20, 18, levelInk);
    else drawBranchGlyph(ctx, x + 80, y + 20, 18, levelInk);
    sheetText(ctx, level === 5 ? "Corporation" : `${level} branch${level === 1 ? "" : "es"}`, x + 48, sealY + 46, `600 13px ${FONT_ALIASES.sansSemiBold}`, ink, "center");
  }

  // Legend box.
  ctx.save();
  ctx.fillStyle = MODERN_PALETTE.paperTint;
  ctx.beginPath();
  ctx.roundRect(1172, sy - 54, 180, 136, 10);
  ctx.fill();
  ctx.strokeStyle = rule;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
  sheetText(ctx, "LEGEND", 1186, sy - 34, `700 13px ${FONT_ALIASES.sansBold}`, ink);
  const legend = [
    "Group = band + glyph",
    "Owner = shape + seal + edge",
    "Level = numeral + glyph",
    "Price = mono pill",
    "Reading = paper card",
  ];
  legend.forEach((line, i) => sheetText(ctx, line, 1186, sy - 10 + i * 20, `500 13px ${FONT_ALIASES.sansMedium}`, ink));

  // --- Type specimen -------------------------------------------------------------------
  const ty = 712;
  sheetText(ctx, "TYPE · BUNDLED OFL · FIXED WEIGHT ROLES", 48, ty - 14, `700 14px ${FONT_ALIASES.sansBold}`, muted);
  const specimen: Array<{ text: string; font: string; y: number; caption: string }> = [
    { text: "MONOPOLYMON", font: `900 42px ${FONT_ALIASES.displayBlack}`, y: 24, caption: "Bitter 900 · display only" },
    { text: "TikTok  ·  $1,800", font: `700 28px ${FONT_ALIASES.display}`, y: 64, caption: "Bitter 700 · emphasis display" },
    { text: "Base rent · 1 branch · Corporation", font: `600 21px ${FONT_ALIASES.sansSemiBold}`, y: 98, caption: "Archivo 600 · names / values" },
    { text: "Labels, captions and fine print stay readable.", font: `500 18px ${FONT_ALIASES.sansMedium}`, y: 128, caption: "Archivo 500 · labels  ·  Archivo 400 · meta" },
    { text: "Qatar Air · Turkish Air · Instagram · McDonald's", font: `700 25px ${FONT_ALIASES.condensedBold}`, y: 162, caption: "Barlow Condensed 700 · board labels" },
    { text: "$140   $1,800   $7,500", font: `700 24px ${FONT_ALIASES.monoBold}`, y: 194, caption: "IBM Plex Mono 600 / 700 · all numbers" },
  ];
  for (const line of specimen) {
    sheetText(ctx, line.text, 48, ty + line.y, line.font, ink);
    sheetText(ctx, line.caption, 728, ty + line.y, `500 13px ${FONT_ALIASES.sansMedium}`, muted, "right");
  }

  // --- Materials + semantic inks -------------------------------------------------------
  const mx = 760;
  sheetText(ctx, "MATERIALS · PAPER CERTIFICATES, TWO TABLES", mx, ty - 14, `700 14px ${FONT_ALIASES.sansBold}`, muted);
  const panels: Array<{ x: number; palette: typeof MODERN_PALETTE; title: string; sub: string }> = [
    { x: mx, palette: MODERN_PALETTE, title: "MODERN", sub: "NAVY TABLE · EMERALD · BRASS" },
    { x: mx + 288, palette: VINTAGE_PALETTE, title: "VINTAGE", sub: "PARCHMENT · OXBLOOD · SAGE" },
  ];
  for (const panel of panels) {
    ctx.save();
    ctx.fillStyle = panel.palette.outerBg;
    ctx.beginPath();
    ctx.roundRect(panel.x, ty + 4, 276, 102, 10);
    ctx.fill();
    ctx.restore();
    sheetText(ctx, panel.title, panel.x + 16, ty + 28, `900 20px ${FONT_ALIASES.displayBlack}`, MODERN_PALETTE.bannerText);
    sheetText(ctx, panel.sub, panel.x + 16, ty + 50, `700 11px ${FONT_ALIASES.sansBold}`, MODERN_PALETTE.textSecondary);
    // Paper certificate swatch inside the panel.
    ctx.save();
    ctx.fillStyle = panel.palette.paper;
    ctx.beginPath();
    ctx.roundRect(panel.x + 16, ty + 62, 244, 32, 6);
    ctx.fill();
    ctx.restore();
    sheetText(ctx, `PAPER ${panel.palette.paper}  ·  INK ${panel.palette.paperInk}`, panel.x + 28, ty + 79, `700 11px ${FONT_ALIASES.monoBold}`, panel.palette.paperInk);
  }

  sheetText(ctx, "SEMANTIC INKS · CHANCE / TAX / CASINO / GO / JAIL", mx, ty + 132, `700 13px ${FONT_ALIASES.sansBold}`, muted);
  const semantic: Array<[string, string]> = [
    ["CHANCE", MODERN_PALETTE.cardChance],
    ["TAX", MODERN_PALETTE.cardTax],
    ["CASINO", MODERN_PALETTE.cardCasino],
    ["GO", MODERN_PALETTE.cardGo],
    ["JAIL", MODERN_PALETTE.cardJail],
  ];
  semantic.forEach(([label, color], i) => {
    const x = mx + i * 114;
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, ty + 148, 104, 28, 14);
    ctx.fill();
    ctx.restore();
    sheetText(ctx, label, x + 52, ty + 163, `700 12px ${FONT_ALIASES.sansBold}`, pickInk(color), "center");
  });

  sheetText(
    ctx,
    "Contrast: all group bands auto-ink ≥ 4.5:1  ·  band vs tile ≥ 3.0:1  ·  seals ink ≥ 4.5:1  ·  verified in tests/design_tokens.test.ts",
    48,
    958,
    `600 14px ${FONT_ALIASES.sansSemiBold}`,
    ink,
  );
  sheetText(ctx, "MONOPOLYMON · SYSTEM SHEET", 1352, 958, `700 12px ${FONT_ALIASES.sansBold}`, muted, "right");

  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------------------
// Generate everything
// ---------------------------------------------------------------------------
ensureDir(PREVIEW_DIR);
ensureDir(join(ASSETS_ROOT, "branding"));

const showcase = buildShowcaseState();

for (const themeId of BOARD_THEME_IDS) {
  const theme = getBoardTheme(themeId);
  generateThemePack(theme);
  writeFileSync(
    join(PREVIEW_DIR, `${themeId}-showcase.png`),
    renderBoardPng(theme, showcase, SHOWCASE_NOW),
  );
  console.log(`Generated ${theme.displayName} live showcase -> ${PREVIEW_DIR}/${themeId}-showcase.png`);
}

// Landing-slip spotlights (board + overlay). `destinationPosition` highlights the
// destination of a movement Chance card while the Chance card stays in the center.
const spotlightJobs: Array<{ file: string; theme: "modern" | "vintage"; position: number; options: Parameters<typeof renderBoardSpotlightPng>[3] }> = [
  { file: "spotlight-modern-company.png", theme: "modern", position: 18, options: { nowMs: SHOWCASE_NOW } },
  { file: "spotlight-vintage-company.png", theme: "vintage", position: 16, options: { nowMs: SHOWCASE_NOW } },
  { file: "spotlight-modern-visa.png", theme: "modern", position: 5, options: { nowMs: SHOWCASE_NOW } },
  { file: "spotlight-modern-unowned.png", theme: "modern", position: 21, options: { nowMs: SHOWCASE_NOW } },
  {
    file: "spotlight-modern-chance.png",
    theme: "modern",
    position: 7,
    options: { nowMs: SHOWCASE_NOW, chanceCardId: "advance_to_tesla", destinationPosition: 31 },
  },
  { file: "spotlight-vintage-jail.png", theme: "vintage", position: 10, options: { nowMs: SHOWCASE_NOW } },
  { file: "spotlight-modern-casino.png", theme: "modern", position: 20, options: { nowMs: SHOWCASE_NOW } },
];
for (const job of spotlightJobs) {
  const png = await renderBoardSpotlightPng(job.theme, showcase, job.position, job.options);
  writeFileSync(join(PREVIEW_DIR, job.file), png);
}
console.log("Generated spotlight previews -> assets/previews/");

// Deeds (normal + mortgaged, both themes).
writeFileSync(join(PREVIEW_DIR, "deed-modern-tiktok.png"), renderDeedCardPng("modern", 18, showcase));
writeFileSync(join(PREVIEW_DIR, "deed-vintage-microsoft.png"), renderDeedCardPng("vintage", 39, showcase));
writeFileSync(join(PREVIEW_DIR, "deed-modern-walmart-mortgaged.png"), renderDeedCardPng("modern", 3, showcase));
writeFileSync(join(PREVIEW_DIR, "deed-vintage-walmart-mortgaged.png"), renderDeedCardPng("vintage", 3, showcase));
// Finance + Industry deeds (different tier labels / examples).
writeFileSync(join(PREVIEW_DIR, "deed-modern-visa.png"), renderDeedCardPng("modern", 5, showcase));
writeFileSync(join(PREVIEW_DIR, "deed-vintage-fedex.png"), renderDeedCardPng("vintage", 28, showcase));

// Space / chance cards.
writeFileSync(join(PREVIEW_DIR, "chance-modern-tesla.png"), renderSpaceCardPng("modern", 7, { chanceCardId: "advance_to_tesla" }));
writeFileSync(join(PREVIEW_DIR, "space-modern-casino.png"), renderSpaceCardPng("modern", 20, { state: showcase }));
writeFileSync(join(PREVIEW_DIR, "space-vintage-casino.png"), renderSpaceCardPng("vintage", 20, { state: showcase }));
writeFileSync(join(PREVIEW_DIR, "space-modern-go.png"), renderSpaceCardPng("modern", 0, { state: showcase }));
writeFileSync(join(PREVIEW_DIR, "space-modern-jail.png"), renderSpaceCardPng("modern", 10, { state: showcase }));
writeFileSync(join(PREVIEW_DIR, "space-modern-income-tax.png"), renderSpaceCardPng("modern", 4, { state: showcase }));

// Dice banner + brand avatar + system sheet.
writeFileSync(
  join(PREVIEW_DIR, "dice-modern-preview.png"),
  renderDiceRollPng("modern", { die1: 5, die2: 5, speedDie: "m1", isDoubles: true, isTriple: false, total: 10 }, "Alice"),
);
writeFileSync(join(ASSETS_ROOT, "branding", "bot-pfp.png"), renderBrandAvatarPng(512));
writeFileSync(join(PREVIEW_DIR, "system-sheet.png"), renderSystemSheetPng());
console.log("Generated deeds, space cards, avatar, dice preview and system sheet -> assets/previews/");
