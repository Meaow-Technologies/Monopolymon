/**
 * Generates the complete open-source Monopolymon asset packs for BOTH Modern and Vintage themes:
 *  - Base 40-space board template (1400x1400 PNG)
 *  - Standard dice faces (1..6)
 *  - Speed Die faces (1, 2, 3, BUS, M1)
 *  - Player tokens (5 distinct shapes & colors)
 *  - Building sprites (Branch & Corporation)
 *  - Chance card graphic
 *  - Live mid-game showcase previews for both themes
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { BOARD_SPACES, createGame, createSeededRng, type SpeedDieFace } from "../dist/engine/index.js";
import {
  BOARD_THEME_IDS,
  drawBranchIcon,
  drawChanceCardGraphic,
  drawCorporationIcon,
  drawDieFace,
  drawPlayerToken,
  drawSpeedDieFace,
  ensureFontsRegistered,
  getBoardTheme,
  renderBoardPng,
  renderDeedCardPng,
  renderDiceRollPng,
  renderSpaceCardPng,
  type BoardTheme,
} from "../dist/render/index.js";

ensureFontsRegistered();
const ASSETS_ROOT = "assets";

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

  // 1. Base 40-space board template
  writeFileSync(join(dir, "board.png"), renderBoardPng(theme));

  // 2. Standard 6-sided dice (256x256)
  for (let v = 1; v <= 6; v++) {
    const canvas = createCanvas(256, 256);
    const ctx = canvas.getContext("2d");
    drawDieFace(ctx, 20, 20, 216, v, theme);
    writeFileSync(join(diceDir, `die-${v}.png`), canvas.toBuffer("image/png"));
  }

  // 3. Speed Die faces (256x256)
  const speedFaces: SpeedDieFace[] = ["1", "2", "3", "bus", "m1"];
  for (const face of speedFaces) {
    const canvas = createCanvas(256, 256);
    const ctx = canvas.getContext("2d");
    drawSpeedDieFace(ctx, 20, 20, 216, face, theme);
    writeFileSync(join(diceDir, `speed-${face}.png`), canvas.toBuffer("image/png"));
  }

  // 4. Player tokens (192x192)
  for (const token of theme.tokens) {
    const canvas = createCanvas(192, 192);
    const ctx = canvas.getContext("2d");
    drawPlayerToken(ctx, 96, 96, 70, token, false);
    writeFileSync(join(tokenDir, `token-${token.index + 1}.png`), canvas.toBuffer("image/png"));
  }

  // 5. Building sprites (192x192)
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

  // 6. Chance card template (400x560)
  {
    const canvas = createCanvas(400, 560);
    const ctx = canvas.getContext("2d");
    drawChanceCardGraphic(ctx, 20, 20, 360, 520, theme, "CHANCE", "?");
    writeFileSync(join(dir, "chance-card.png"), canvas.toBuffer("image/png"));
  }

  // 7. All 40 board space landing cards (companies + corners + tax + chance)
  const spacesDir = join(dir, "spaces");
  ensureDir(spacesDir);
  for (const space of BOARD_SPACES) {
    const fname = `space-${String(space.position).padStart(2, "0")}.png`;
    writeFileSync(join(spacesDir, fname), renderSpaceCardPng(theme, space.position));
  }

  console.log(`Generated complete ${theme.displayName} asset pack (incl. all 40 space cards) -> ${dir}/`);
}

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

  // Rich mid-game board state showcasing monopolies, branches, Corporations, mortgages, shared squares
  state.players[0]!.position = 21; // Qatar Airways
  state.players[0]!.cash = 11400;
  state.players[1]!.position = 16; // Instagram
  state.players[1]!.cash = 7850;
  state.players[2]!.position = 10; // Jail
  state.players[2]!.inJail = true;
  state.players[2]!.cash = 4200;
  state.players[3]!.position = 16; // Sharing Instagram with Bob!
  state.players[3]!.cash = 9600;

  // Alice owns Social Networks monopoly with branches & a Corporation
  for (const pos of [16, 18, 19]) state.properties[pos]!.ownerId = "p1";
  state.properties[16]!.buildingLevel = 3;
  state.properties[18]!.buildingLevel = 4;
  state.properties[19]!.buildingLevel = 5;

  // Bob owns Technology & Supermarkets (Walmart mortgaged!)
  state.properties[37]!.ownerId = "p2";
  state.properties[39]!.ownerId = "p2";
  state.properties[39]!.buildingLevel = 2;
  state.properties[1]!.ownerId = "p2";
  state.properties[3]!.ownerId = "p2";
  state.properties[3]!.mortgaged = true;
  state.properties[3]!.mortgageRoundsLeft = 4;

  // Carol owns Finance + DHL
  for (const pos of [5, 15, 25, 12]) state.properties[pos]!.ownerId = "p3";
  state.properties[15]!.mortgaged = true;
  state.properties[15]!.mortgageRoundsLeft = 2;

  // Dave owns Automotive + Amazon/eBay
  for (const pos of [31, 32, 34, 26, 29]) state.properties[pos]!.ownerId = "p4";
  state.properties[31]!.buildingLevel = 1;
  state.properties[32]!.buildingLevel = 1;

  return state;
}

const previewDir = join(ASSETS_ROOT, "previews");
ensureDir(previewDir);
const showcase = buildShowcaseState();

for (const themeId of BOARD_THEME_IDS) {
  const theme = getBoardTheme(themeId);
  generateThemePack(theme);
  writeFileSync(join(previewDir, `${themeId}-showcase.png`), renderBoardPng(theme, showcase, 32 * 60_000));
  console.log(`Generated ${theme.displayName} live showcase -> ${previewDir}/${themeId}-showcase.png`);
}

writeFileSync(join(previewDir, "deed-modern-tiktok.png"), renderDeedCardPng("modern", 18, showcase));
writeFileSync(join(previewDir, "deed-vintage-microsoft.png"), renderDeedCardPng("vintage", 39, showcase));
writeFileSync(join(previewDir, "deed-modern-walmart-mortgaged.png"), renderDeedCardPng("modern", 3, showcase));
writeFileSync(
  join(previewDir, "dice-modern-preview.png"),
  renderDiceRollPng("modern", { die1: 5, die2: 5, speedDie: "m1", isDoubles: true, isTriple: false, total: 10 }, "Alice"),
);
writeFileSync(
  join(previewDir, "chance-modern-tesla.png"),
  renderSpaceCardPng("modern", 7, { chanceCardId: "advance_to_tesla" }),
);
writeFileSync(join(previewDir, "space-modern-casino.png"), renderSpaceCardPng("modern", 20, { state: showcase }));
console.log("Generated sample deed/dice/space previews -> assets/previews/");
