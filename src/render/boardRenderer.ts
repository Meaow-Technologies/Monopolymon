import { createCanvas, type Canvas, type SKRSContext2D } from "@napi-rs/canvas";
import {
  BOARD_SPACES,
  getActiveElapsedMinutes,
  getRentTaxRate,
  isSalaryActive,
  type BoardSpace,
  type ChanceCardId,
  type GameState,
} from "../engine/index.js";
import { drawCompanySymbol } from "./companySymbols.js";
import {
  drawBranchIcon,
  drawChanceCardGraphic,
  drawCorporationIcon,
  drawDieFace,
  drawDotGrid,
  drawParchmentGrain,
  drawPlayerToken,
  drawSpeedDieFace,
  drawWrappedText,
  roundedRectPath,
} from "./drawHelpers.js";
import { ensureFontsRegistered } from "./fonts.js";
import {
  BOARD_CANVAS_SIZE,
  BOARD_MARGIN,
  CENTER_ORIGIN,
  CENTER_SIZE,
  getTileGeometry,
  getTokenAnchors,
  type TileGeometry,
} from "./geometry.js";
import {
  drawSpotlightCompanyCardInto,
  SPOTLIGHT_CARD_HEIGHT,
  SPOTLIGHT_CARD_WIDTH,
} from "./deedRenderer.js";
import {
  drawSpaceCardInto,
  SPACE_CARD_HEIGHT,
  SPACE_CARD_WIDTH,
} from "./spaceRenderer.js";
import { encodePng, encodePngAsync } from "./png.js";
import { getBoardTheme, type BoardTheme, type BoardThemeId, type PlayerTokenStyle } from "./themes.js";

const SHORT_NAMES: Record<string, string> = {
  "qatar-airways": "Qatar Air",
  "turkish-airlines": "Turkish Air",
  "aliexpress": "AliExpress",
  "mastercard": "Mastercard",
  "mcdonalds": "McDonald's",
  "starbucks": "Starbucks",
  "instagram": "Instagram",
  "microsoft": "Microsoft",
};

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function drawCornerTile(
  ctx: SKRSContext2D,
  space: BoardSpace,
  geom: TileGeometry,
  theme: BoardTheme,
  state?: GameState,
): void {
  const { x, y, w, h } = geom.rect;
  const cx = x + w / 2;
  const cy = y + h / 2;

  ctx.save();
  ctx.fillStyle = theme.palette.cornerBg;
  roundedRectPath(ctx, x, y, w, h, theme.tileRadius);
  ctx.fill();
  ctx.lineWidth = theme.doubleRules ? 3 : 2;
  ctx.strokeStyle = theme.palette.tileBorder;
  ctx.stroke();

  if (theme.doubleRules) {
    ctx.strokeStyle = theme.palette.innerFrameBorder;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 8, y + 8, w - 16, h - 16);
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  if (space.kind === "go") {
    ctx.fillStyle = theme.palette.goColor;
    ctx.font = `900 62px ${theme.fonts.display}`;
    ctx.fillText("GO", cx, cy - 26);

    ctx.strokeStyle = theme.palette.goColor;
    ctx.lineWidth = 7;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(cx + 50, cy + 26);
    ctx.lineTo(cx - 50, cy + 26);
    ctx.lineTo(cx - 28, cy + 10);
    ctx.moveTo(cx - 50, cy + 26);
    ctx.lineTo(cx - 28, cy + 42);
    ctx.stroke();

    ctx.fillStyle = theme.palette.textSecondary;
    ctx.font = `bold 18px ${theme.fonts.sans}`;
    ctx.fillText("+$2K · +$1K LAND", cx, cy + 70);
  } else if (space.kind === "jail") {
    const cellSize = 122;
    const cellX = x + w - cellSize - 12;
    const cellY = y + 12;
    ctx.fillStyle = theme.id === "modern" ? "rgba(251, 146, 60, 0.22)" : "#D4B895";
    ctx.strokeStyle = theme.palette.jailColor;
    ctx.lineWidth = 3.5;
    roundedRectPath(ctx, cellX, cellY, cellSize, cellSize, theme.tileRadius);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = theme.id === "modern" ? "#FDBA74" : "#3A2C21";
    ctx.lineWidth = 4;
    for (let i = 1; i <= 4; i++) {
      const bx = cellX + (cellSize / 5) * i;
      ctx.beginPath();
      ctx.moveTo(bx, cellY + 5);
      ctx.lineTo(bx, cellY + cellSize - 5);
      ctx.stroke();
    }

    roundedRectPath(ctx, cellX + 10, cellY + cellSize / 2 - 17, cellSize - 20, 34, theme.id === "modern" ? 8 : 3);
    ctx.fillStyle = theme.id === "modern" ? "rgba(15, 23, 42, 0.92)" : "rgba(243, 236, 217, 0.94)";
    ctx.fill();
    ctx.fillStyle = theme.palette.jailColor;
    ctx.font = `900 20px ${theme.fonts.display}`;
    ctx.fillText("IN JAIL", cellX + cellSize / 2, cellY + cellSize / 2 + 1);

    ctx.fillStyle = theme.palette.textSecondary;
    ctx.font = `bold 18px ${theme.fonts.sans}`;
    ctx.fillText("JUST VISITING", cx, y + h - 32);
  } else if (space.kind === "casino") {
    ctx.beginPath();
    ctx.arc(cx, cy - 26, 52, 0, Math.PI * 2);
    ctx.fillStyle = theme.id === "modern" ? "rgba(192, 132, 252, 0.24)" : "rgba(107, 33, 168, 0.16)";
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = theme.palette.casinoColor;
    ctx.setLineDash([14, 10]);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = theme.palette.casinoColor;
    ctx.font = `900 30px ${theme.fonts.display}`;
    ctx.fillText("777", cx, cy - 26);

    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `900 28px ${theme.fonts.display}`;
    ctx.fillText("CASINO", cx, cy + 48);

    const potText =
      state && state.casinoJackpot > 0
        ? `POT $${state.casinoJackpot.toLocaleString()}`
        : "$1K · 1-3#";
    ctx.fillStyle = theme.palette.casinoColor;
    ctx.font = `bold 18px ${theme.fonts.mono}`;
    ctx.fillText(potText, cx, cy + 78);
  } else if (space.kind === "go_to_jail") {
    ctx.beginPath();
    ctx.arc(cx, cy - 24, 48, 0, Math.PI * 2);
    ctx.fillStyle = theme.id === "modern" ? "rgba(251, 113, 133, 0.24)" : "rgba(153, 27, 27, 0.18)";
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = theme.palette.taxColor;
    ctx.stroke();

    ctx.fillStyle = theme.palette.taxColor;
    ctx.font = `900 44px ${theme.fonts.display}`;
    ctx.fillText("!", cx, cy - 22);

    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `900 26px ${theme.fonts.display}`;
    ctx.fillText("GO TO", cx, cy + 44);
    ctx.fillText("JAIL", cx, cy + 72);
  }

  ctx.restore();
}

function drawRegularTile(
  ctx: SKRSContext2D,
  space: BoardSpace,
  geom: TileGeometry,
  theme: BoardTheme,
  state?: GameState,
  ownerInfo?: { style: PlayerTokenStyle; name: string },
): void {
  const { x, y, w, h } = geom.rect;
  const b = geom.bodyRect;
  const cx = b.x + b.w / 2;
  const isSide = geom.side === "left" || geom.side === "right";

  ctx.save();
  roundedRectPath(ctx, x, y, w, h, theme.tileRadius);
  ctx.fillStyle = space.position % 2 === 0 ? theme.palette.tileBg : theme.palette.tileBgAlt;
  ctx.fill();

  // Rich translucent owner color wash over the ENTIRE tile when owned!
  if (ownerInfo) {
    roundedRectPath(ctx, x, y, w, h, theme.tileRadius);
    ctx.fillStyle = hexToRgba(ownerInfo.style.fill, theme.id === "modern" ? 0.24 : 0.20);
    ctx.fill();
  }

  ctx.lineWidth = theme.doubleRules ? 2.2 : 1.5;
  ctx.strokeStyle = theme.palette.tileBorder;
  ctx.stroke();

  if (space.kind === "chance") {
    roundedRectPath(ctx, x + 7, y + 7, w - 14, h - 14, theme.tileRadius);
    ctx.fillStyle = theme.palette.chanceBg;
    ctx.fill();

    ctx.fillStyle = theme.palette.chanceColor;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `900 ${isSide ? 58 : 66}px ${theme.fonts.display}`;
    ctx.fillText("?", x + w / 2, y + h / 2 - 14);

    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `bold 17px ${theme.fonts.display}`;
    ctx.fillText("CHANCE", x + w / 2, y + h / 2 + 34);
    ctx.restore();
    return;
  }

  if (space.kind === "tax") {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = theme.palette.taxColor;
    ctx.font = `900 28px ${theme.fonts.display}`;
    ctx.fillText("TAX", x + w / 2, y + h / 2 - 34);

    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `bold 17px ${theme.fonts.sans}`;
    drawWrappedText(ctx, space.name, x + w / 2, y + h / 2 + 2, w - 14, 19);

    ctx.fillStyle = theme.palette.taxColor;
    ctx.font = `900 21px ${theme.fonts.mono}`;
    ctx.fillText(`$${space.amount.toLocaleString()}`, x + w / 2, y + h / 2 + 40);
    ctx.restore();
    return;
  }

  if (space.kind !== "company") {
    ctx.restore();
    return;
  }

  const groupColor = theme.groups[space.group];
  const band = geom.bandRect!;
  const prop = state?.properties[space.position];

  // Thick vivid inward-facing color band
  ctx.save();
  roundedRectPath(ctx, band.x, band.y, band.w, band.h, theme.id === "modern" ? 4 : 0);
  ctx.fillStyle = groupColor;
  ctx.fill();
  if (theme.id === "modern") {
    ctx.fillStyle = "rgba(255,255,255,0.20)";
    ctx.fillRect(band.x, band.y, band.w, Math.min(10, band.h * 0.28));
  }
  ctx.lineWidth = theme.doubleRules ? 2 : 1.2;
  ctx.strokeStyle = theme.palette.tileBorder;
  ctx.stroke();
  ctx.restore();

  // Buildings on the color band (1-4 branches or 5 = Corporation)
  if (prop && prop.buildingLevel > 0) {
    const isHorizBand = band.w > band.h;
    if (prop.buildingLevel === 5) {
      drawCorporationIcon(ctx, band.x + band.w / 2, band.y + band.h / 2, 32, theme);
    } else {
      const count = prop.buildingLevel;
      const step = isHorizBand
        ? Math.min(28, (band.w - 14) / count)
        : Math.min(28, (band.h - 14) / count);
      for (let i = 0; i < count; i++) {
        const offset = (i - (count - 1) / 2) * step;
        const bx = isHorizBand ? band.x + band.w / 2 + offset : band.x + band.w / 2;
        const by = isHorizBand ? band.y + band.h / 2 : band.y + band.h / 2 + offset;
        drawBranchIcon(ctx, bx, by, 23, theme);
      }
    }
  } else {
    // Crisp bespoke company symbol inside the band!
    drawCompanySymbol(ctx, space.id, space.group, band.x + band.w / 2, band.y + band.h / 2, 24, "#FFFFFF");
  }

  // Prominent thick owner border & initial badge
  if (ownerInfo) {
    ctx.save();
    ctx.lineWidth = 6;
    ctx.strokeStyle = ownerInfo.style.fill;
    roundedRectPath(ctx, x + 3, y + 3, w - 6, h - 6, Math.max(0, theme.tileRadius - 1));
    ctx.stroke();

    const badgeR = 13;
    const badgeX = isSide
      ? geom.side === "left"
        ? x + badgeR + 6
        : x + w - badgeR - 6
      : x + badgeR + 7;
    const badgeY =
      geom.side === "top"
        ? y + badgeR + 6
        : isSide
          ? y + h - badgeR - 6
          : b.y + badgeR + 6;
    ctx.beginPath();
    ctx.arc(badgeX, badgeY, badgeR, 0, Math.PI * 2);
    ctx.fillStyle = ownerInfo.style.fill;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = ownerInfo.style.stroke;
    ctx.stroke();
    ctx.fillStyle = theme.id === "modern" ? "#0F172A" : "#FFF8EC";
    ctx.font = `900 13px ${theme.fonts.display}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(ownerInfo.name.charAt(0).toUpperCase(), badgeX, badgeY + 0.5);
    ctx.restore();
  }

  // Company symbol badge inside body for instant brand recognition (when small upright icon fits)
  const label = SHORT_NAMES[space.id] ?? space.name;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  if (!isSide) {
    // Top/bottom tiles: emblem top, crisp name below, open middle lane for tokens, price pill at bottom
    drawCompanySymbol(
      ctx,
      space.id,
      space.group,
      cx,
      b.y + 26,
      26,
      theme.id === "modern" ? "#F1F5F9" : theme.palette.textPrimary,
    );
    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `900 17px ${theme.fonts.sans}`;
    drawWrappedText(ctx, label, cx, b.y + 58, b.w - 10, 18);
  } else {
    // Left/right tiles: bold name near top, spacious middle for tokens, big price at bottom!
    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `900 19px ${theme.fonts.sans}`;
    drawWrappedText(ctx, label, cx, b.y + 29, b.w - 12, 20);
  }

  // High-contrast Price pill
  const priceText = `$${space.price.toLocaleString()}`;
  const pillW = 86;
  const pillH = 28;
  const pillX = cx - pillW / 2;
  const pillY = b.y + b.h - 33;
  roundedRectPath(ctx, pillX, pillY, pillW, pillH, theme.id === "modern" ? 14 : 3);
  ctx.fillStyle = theme.palette.priceBg;
  ctx.fill();
  ctx.fillStyle = theme.palette.priceText;
  ctx.font = `900 17px ${theme.fonts.mono}`;
  ctx.fillText(priceText, cx, pillY + pillH / 2 + 0.5);

  // Mortgaged overlay + bold rounds countdown badge
  if (prop?.mortgaged) {
    ctx.save();
    roundedRectPath(ctx, x + 2, y + 2, w - 4, h - 4, theme.tileRadius);
    ctx.fillStyle = theme.palette.mortgageOverlay;
    ctx.fill();

    ctx.strokeStyle = "rgba(252, 211, 77, 0.5)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x + 10, y + h - 10);
    ctx.lineTo(x + w - 10, y + 10);
    ctx.stroke();

    const mLabel = prop.mortgageRoundsLeft !== null ? `M:${prop.mortgageRoundsLeft}r` : "MORT";
    roundedRectPath(ctx, cx - 36, b.y + b.h / 2 - 15, 72, 30, 5);
    ctx.fillStyle = "#0F172A";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = theme.palette.mortgageText;
    ctx.stroke();
    ctx.fillStyle = theme.palette.mortgageText;
    ctx.font = `900 16px ${theme.fonts.mono}`;
    ctx.fillText(mLabel, cx, b.y + b.h / 2 + 1);
    ctx.restore();
  }

  ctx.restore();
}

function drawCenterCourt(
  ctx: SKRSContext2D,
  theme: BoardTheme,
  state?: GameState,
  nowMs?: number,
): void {
  const x = CENTER_ORIGIN;
  const y = CENTER_ORIGIN;
  const s = CENTER_SIZE;
  const cx = x + s / 2;
  const cy = y + s / 2;

  ctx.save();
  const grad = ctx.createLinearGradient(x, y, x + s, y + s);
  grad.addColorStop(0, theme.palette.centerBgTop);
  grad.addColorStop(1, theme.palette.centerBgBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, s, s);

  if (theme.useGrain) {
    drawParchmentGrain(ctx, x, y, s, s, 42, 3000);
  } else {
    drawDotGrid(ctx, x, y, s, s, theme.palette.centerPattern, 40);
  }

  ctx.strokeStyle = theme.palette.innerFrameBorder;
  ctx.lineWidth = theme.doubleRules ? 5 : 2.5;
  ctx.strokeRect(x + 14, y + 14, s - 28, s - 28);
  if (theme.doubleRules) {
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 26, y + 26, s - 52, s - 52);
  }

  // Minimalist diagonal Chance card graphic
  ctx.save();
  ctx.translate(x + 152, y + s - 160);
  ctx.rotate(-0.18);
  drawChanceCardGraphic(ctx, -64, -84, 128, 168, theme, "CHANCE", "?");
  ctx.restore();

  // Giant, crisp MONOPOLYMON centerpiece banner
  ctx.save();
  ctx.translate(cx, state ? cy - 115 : cy);
  ctx.rotate(theme.id === "vintage" ? -0.09 : -0.05);
  ctx.shadowColor = theme.palette.shadowColor;
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 10;

  const bw = 760;
  const bh = 166;
  roundedRectPath(ctx, -bw / 2, -bh / 2, bw, bh, theme.id === "modern" ? 22 : 5);
  ctx.fillStyle = theme.palette.bannerBg;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.lineWidth = theme.doubleRules ? 7 : 5;
  ctx.strokeStyle = theme.palette.bannerBorder;
  ctx.stroke();

  if (theme.doubleRules) {
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = "#FFF8EC";
    ctx.strokeRect(-bw / 2 + 12, -bh / 2 + 12, bw - 24, bh - 24);
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = theme.palette.bannerText;
  ctx.font = `900 78px ${theme.fonts.display}`;
  ctx.fillText("MONOPOLYMON", 0, -10);

  ctx.fillStyle = theme.palette.bannerSubtext;
  ctx.font = `bold 20px ${theme.fonts.display}`;
  ctx.fillText("REAL COMPANIES · GLOBAL INDUSTRIES", 0, 48);
  ctx.restore();

  if (!state) {
    ctx.textAlign = "center";
    ctx.fillStyle = theme.palette.textSecondary;
    ctx.font = `bold 24px ${theme.fonts.display}`;
    ctx.fillText(`${theme.displayName.toUpperCase()} EDITION`, cx, cy + 145);
    ctx.restore();
    return;
  }

  // Clean minimalistic HUD (players live in Embed 1, so the board stays HUGE & uncluttered!)
  // Live renders default to the current time so the HUD never shows a stale
  // salary/tax state from when the turn began; tests pass an explicit nowMs.
  const refNow = nowMs ?? Date.now();
  const elapsedMin = getActiveElapsedMinutes(state, refNow);
  const salaryOn = isSalaryActive(state, refNow);
  const taxPct = Math.round(getRentTaxRate(state.rules, elapsedMin) * 100);

  // Top center status pill
  roundedRectPath(ctx, cx - 340, y + 64, 680, 74, theme.id === "modern" ? 37 : 4);
  ctx.fillStyle = theme.palette.hudBg;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = theme.palette.hudBorder;
  ctx.stroke();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = theme.palette.centerAccent;
  ctx.font = `900 28px ${theme.fonts.display}`;
  ctx.fillText(
    `${state.rules.mode.toUpperCase()}  ·  ROUND ${state.round}`,
    cx,
    y + 101,
  );

  // Giant live Dice display
  if (state.lastRoll) {
    const diceSize = 112;
    const gap = 26;
    const count = state.lastRoll.speedDie ? 3 : 2;
    const totalW = count * diceSize + (count - 1) * gap;
    const startX = cx - totalW / 2;
    const dy = cy + 36;
    drawDieFace(ctx, startX, dy, diceSize, state.lastRoll.die1, theme);
    drawDieFace(ctx, startX + diceSize + gap, dy, diceSize, state.lastRoll.die2, theme);
    if (state.lastRoll.speedDie) {
      drawSpeedDieFace(ctx, startX + 2 * (diceSize + gap), dy, diceSize, state.lastRoll.speedDie, theme);
    }
    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `900 26px ${theme.fonts.mono}`;
    ctx.fillText(
      state.lastRoll.isTriple
        ? "TRIPLE!"
        : state.lastRoll.isDoubles
          ? `DOUBLES · ${state.lastRoll.total}`
          : `ROLLED ${state.lastRoll.total}`,
      cx,
      dy + diceSize + 36,
    );
  }

  // Bottom Economy & Jackpot cards (balanced beside Chance deck)
  const cardW = 285;
  const cardH = 92;
  const bottomY = y + s - 156;
  const stats = [
    { label: "SALARY / TAX", value: `${salaryOn ? "ON" : "OFF"} · ${taxPct}%`, color: theme.palette.centerAccent },
    { label: "CASINO JACKPOT", value: `$${state.casinoJackpot.toLocaleString()}`, color: theme.palette.casinoColor },
  ];
  stats.forEach((st, i) => {
    const sx = cx + (i === 0 ? -cardW - 14 : 14) + 28;
    roundedRectPath(ctx, sx, bottomY, cardW, cardH, theme.id === "modern" ? 16 : 4);
    ctx.fillStyle = theme.palette.hudBg;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = st.color;
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.fillStyle = st.color;
    ctx.font = `bold 16px ${theme.fonts.display}`;
    ctx.fillText(st.label, sx + cardW / 2, bottomY + 30);
    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `900 30px ${theme.fonts.mono}`;
    ctx.fillText(st.value, sx + cardW / 2, bottomY + 64);
  });

  ctx.restore();
}

function createBoardSurface(themeOrId: BoardTheme | BoardThemeId): {
  theme: BoardTheme;
  canvas: Canvas;
  ctx: SKRSContext2D;
} {
  ensureFontsRegistered();
  const theme = typeof themeOrId === "string" ? getBoardTheme(themeOrId) : themeOrId;
  const canvas = createCanvas(BOARD_CANVAS_SIZE, BOARD_CANVAS_SIZE);
  const ctx = canvas.getContext("2d");
  return { theme, canvas, ctx };
}

/** Draws the complete 1600x1600 board into `ctx` without encoding. */
function drawBoardInto(
  ctx: SKRSContext2D,
  theme: BoardTheme,
  state?: GameState,
  nowMs?: number,
): void {
  ctx.fillStyle = theme.palette.outerBg;
  ctx.fillRect(0, 0, BOARD_CANVAS_SIZE, BOARD_CANVAS_SIZE);

  ctx.fillStyle = theme.palette.frameBorder;
  roundedRectPath(
    ctx,
    BOARD_MARGIN - 8,
    BOARD_MARGIN - 8,
    BOARD_CANVAS_SIZE - 2 * BOARD_MARGIN + 16,
    BOARD_CANVAS_SIZE - 2 * BOARD_MARGIN + 16,
    theme.id === "modern" ? 16 : 2,
  );
  ctx.fill();

  const ownerMap = new Map<string, { style: PlayerTokenStyle; name: string }>();
  state?.players.forEach((p, idx) => {
    ownerMap.set(p.id, { style: theme.tokens[idx % theme.tokens.length]!, name: p.name });
  });

  drawCenterCourt(ctx, theme, state, nowMs);

  for (const space of BOARD_SPACES) {
    const geom = getTileGeometry(space.position);
    if (geom.side === "corner") {
      drawCornerTile(ctx, space, geom, theme, state);
    } else {
      const ownerId = space.kind === "company" ? state?.properties[space.position]?.ownerId : null;
      const ownerInfo = ownerId ? ownerMap.get(ownerId) : undefined;
      drawRegularTile(ctx, space, geom, theme, state, ownerInfo);
    }
  }

  if (theme.useGrain) {
    drawParchmentGrain(
      ctx,
      BOARD_MARGIN,
      BOARD_MARGIN,
      BOARD_CANVAS_SIZE - 2 * BOARD_MARGIN,
      BOARD_CANVAS_SIZE - 2 * BOARD_MARGIN,
      99,
      2000,
    );
  }

  if (state) {
    const byPosition = new Map<number, Array<{ idx: number; isActive: boolean; token: PlayerTokenStyle }>>();
    state.players.forEach((player, idx) => {
      if (player.bankrupt) return;
      const list = byPosition.get(player.position) ?? [];
      list.push({
        idx,
        isActive: idx === state.currentPlayerIndex,
        token: theme.tokens[idx % theme.tokens.length]!,
      });
      byPosition.set(player.position, list);
    });

    for (const [pos, entries] of byPosition.entries()) {
      const geom = getTileGeometry(pos);
      const isSide = geom.side === "left" || geom.side === "right";
      const anchors =
        pos === 10 && entries.every((e) => state.players[e.idx]?.inJail)
          ? entries.map((_, i) => ({
              x: geom.rect.x + geom.rect.w - 72 + (i % 2) * 36 - (entries.length === 1 ? -10 : 18),
              y: geom.rect.y + 42 + Math.floor(i / 2) * 36,
            }))
          : getTokenAnchors(geom, entries.length);
      entries.forEach((entry, i) => {
        const anchor = anchors[i]!;
        const r = entries.length >= 4 || (isSide && entries.length >= 2) ? 16 : 21;
        drawPlayerToken(ctx, anchor.x, anchor.y, r, entry.token, entry.isActive);
      });
    }
  }
}

/**
 * Renders either a blank base board template (`state` omitted) or a live GameState board as PNG.
 * Uses a bold, spacious 1600x1600 layout designed for high clarity inside Discord embeds.
 * Synchronous (used by asset scripts/tests); the bot hot path should use `renderBoardPngAsync`.
 */
export function renderBoardPng(
  themeOrId: BoardTheme | BoardThemeId,
  state?: GameState,
  nowMs?: number,
): Buffer {
  const { theme, canvas, ctx } = createBoardSurface(themeOrId);
  drawBoardInto(ctx, theme, state, nowMs);
  return encodePng(canvas);
}

/**
 * Async variant of `renderBoardPng`: draws synchronously, then awaits the lossless PNG encode
 * so compression runs off the event loop. Output bytes are identical to `renderBoardPng`.
 */
export async function renderBoardPngAsync(
  themeOrId: BoardTheme | BoardThemeId,
  state?: GameState,
  nowMs?: number,
): Promise<Buffer> {
  const { theme, canvas, ctx } = createBoardSurface(themeOrId);
  drawBoardInto(ctx, theme, state, nowMs);
  return encodePngAsync(canvas);
}

/**
 * Renders the full 1600x1600 board with:
 *  - A bold glowing spotlight frame around `spotlightPosition`
 *  - A crisp directional arrow pointing from the center court to the exact landed tile
 *  - The zoomed-in Monopolymon deed/space/Chance card composited cleanly in the center court
 * Inspired by classic Discord board-game UX so players immediately see BOTH location & full details in one image.
 */
export async function renderBoardSpotlightPng(
  themeOrId: BoardTheme | BoardThemeId,
  state: GameState,
  spotlightPosition: number,
  options?: {
    nowMs?: number;
    chanceCardId?: ChanceCardId;
    overlayCard?: boolean;
  },
): Promise<Buffer> {
  const { theme, canvas, ctx } = createBoardSurface(themeOrId);
  // Draw the board straight onto the final canvas: no base PNG encode/decode/redraw.
  drawBoardInto(ctx, theme, state, options?.nowMs);

  const space = BOARD_SPACES[spotlightPosition]!;
  const geom = getTileGeometry(spotlightPosition);
  const { x, y, w, h } = geom.rect;
  const targetCx = x + w / 2;
  const targetCy = y + h / 2;
  const centerCx = BOARD_CANVAS_SIZE / 2;
  const centerCy = BOARD_CANVAS_SIZE / 2;

  // Soft dim scrim over center court only (keeps outer board crisp & readable!)
  ctx.save();
  ctx.fillStyle = theme.id === "modern" ? "rgba(7, 13, 25, 0.42)" : "rgba(44, 30, 20, 0.24)";
  ctx.fillRect(CENTER_ORIGIN, CENTER_ORIGIN, CENTER_SIZE, CENTER_SIZE);
  ctx.restore();

  // Optional center card overlay (company deed, drawn Chance, Casino, Tax, GO, Go To Jail)
  const shouldOverlay = options?.overlayCard ?? !(space.kind === "jail" && !state.players[state.currentPlayerIndex]?.inJail);
  let arrowStartX = centerCx;
  let arrowStartY = centerCy;

  if (shouldOverlay) {
    // Render the overlay card into its own canvas and composite it directly (no PNG round-trip).
    const cardCanvas = createCanvas(
      space.kind === "company" ? SPOTLIGHT_CARD_WIDTH : SPACE_CARD_WIDTH,
      space.kind === "company" ? SPOTLIGHT_CARD_HEIGHT : SPACE_CARD_HEIGHT,
    );
    const cardCtx = cardCanvas.getContext("2d");
    if (space.kind === "company") {
      drawSpotlightCompanyCardInto(cardCtx, theme, spotlightPosition, state);
    } else {
      drawSpaceCardInto(cardCtx, theme, spotlightPosition, {
        state,
        ...(options?.chanceCardId ? { chanceCardId: options.chanceCardId } : {}),
      });
    }

    // Fill right out to the edges of the center court so cards are MASSIVE & crisp on Discord!
    const maxW = CENTER_SIZE - 40; // 1084
    const maxH = CENTER_SIZE - 40; // 1084
    const scale = Math.min(maxW / cardCanvas.width, maxH / cardCanvas.height);
    const drawW = Math.round(cardCanvas.width * scale);
    const drawH = Math.round(cardCanvas.height * scale);
    const drawX = Math.round(centerCx - drawW / 2);
    const drawY = Math.round(centerCy - drawH / 2);

    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.58)";
    ctx.shadowBlur = 34;
    ctx.shadowOffsetY = 14;
    roundedRectPath(ctx, drawX - 6, drawY - 6, drawW + 12, drawH + 12, theme.id === "modern" ? 26 : 8);
    ctx.fillStyle = theme.id === "modern" ? "#0F172A" : "#3A2C21";
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.drawImage(cardCanvas, drawX, drawY, drawW, drawH);
    ctx.restore();

    // Start the pointer arrow cleanly from the edge of the center card closest to the landed tile
    const vx = targetCx - centerCx;
    const vy = targetCy - centerCy;
    const dist = Math.hypot(vx, vy) || 1;
    const ux = vx / dist;
    const uy = vy / dist;
    const tx = ux !== 0 ? (drawW / 2 + 12) / Math.abs(ux) : Infinity;
    const ty = uy !== 0 ? (drawH / 2 + 12) / Math.abs(uy) : Infinity;
    const tEdge = Math.min(tx, ty);
    arrowStartX = centerCx + ux * tEdge;
    arrowStartY = centerCy + uy * tEdge;
  }

  // Stop the arrow cleanly RIGHT AT the spotlight tile's outer border (never overlapping the price!)
  const dx = targetCx - arrowStartX;
  const dy = targetCy - arrowStartY;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const hitTileX = ux !== 0 ? (w / 2 + 12) / Math.abs(ux) : Infinity;
  const hitTileY = uy !== 0 ? (h / 2 + 12) / Math.abs(uy) : Infinity;
  const tileEdgeOffset = Math.min(hitTileX, hitTileY);
  const stopX = targetCx - ux * tileEdgeOffset;
  const stopY = targetCy - uy * tileEdgeOffset;

  // When there's no center card overlay, keep the arrow short & crisp near the target corner
  if (!shouldOverlay) {
    const maxLen = 210;
    const rawLen = Math.hypot(stopX - arrowStartX, stopY - arrowStartY);
    if (rawLen > maxLen) {
      arrowStartX = stopX - ux * maxLen;
      arrowStartY = stopY - uy * maxLen;
    }
  }
  const highlightColor = theme.id === "modern" ? "#F43F5E" : "#C1272D";

  // Glowing directional arrow (draws crisp pointer even when card nearly touches the edge!)
  const arrowDist = Math.hypot(stopX - arrowStartX, stopY - arrowStartY);
  if (arrowDist > 8) {
    ctx.save();
    if (arrowDist > 34) {
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 20;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(arrowStartX, arrowStartY);
      ctx.lineTo(stopX - ux * 18, stopY - uy * 18);
      ctx.stroke();

      ctx.strokeStyle = highlightColor;
      ctx.lineWidth = 12;
      ctx.beginPath();
      ctx.moveTo(arrowStartX, arrowStartY);
      ctx.lineTo(stopX - ux * 18, stopY - uy * 18);
      ctx.stroke();
    }

    // Crisp triangular arrowhead
    const headLen = Math.min(42, Math.max(26, arrowDist + 16));
    const headW = 28;
    const perpX = -uy;
    const perpY = ux;
    ctx.fillStyle = highlightColor;
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(stopX + ux * 12, stopY + uy * 12);
    ctx.lineTo(stopX - ux * headLen + perpX * headW, stopY - uy * headLen + perpY * headW);
    ctx.lineTo(stopX - ux * headLen - perpX * headW, stopY - uy * headLen - perpY * headW);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Bold glowing spotlight rectangle around the exact landed square
  ctx.save();
  roundedRectPath(ctx, x - 5, y - 5, w + 10, h + 10, theme.id === "modern" ? 12 : 4);
  ctx.strokeStyle = "#FFFFFF";
  ctx.lineWidth = 16;
  ctx.stroke();

  roundedRectPath(ctx, x - 5, y - 5, w + 10, h + 10, theme.id === "modern" ? 12 : 4);
  ctx.strokeStyle = highlightColor;
  ctx.lineWidth = 10;
  ctx.shadowColor = highlightColor;
  ctx.shadowBlur = 22;
  ctx.stroke();
  ctx.restore();

  return encodePngAsync(canvas);
}
