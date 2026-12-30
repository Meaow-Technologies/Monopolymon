import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import {
  BOARD_SPACES,
  getActiveElapsedMinutes,
  getCompany,
  getRentTaxRate,
  isSalaryActive,
  type BoardSpace,
  type GameState,
} from "../engine/index.js";
import {
  drawBranchIcon,
  drawChanceCardGraphic,
  drawCorporationIcon,
  drawDieFace,
  drawDotGrid,
  drawParchmentGrain,
  drawPlayerToken,
  drawSectorIcon,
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

function drawCornerTile(ctx: SKRSContext2D, space: BoardSpace, geom: TileGeometry, theme: BoardTheme, state?: GameState): void {
  const { x, y, w, h } = geom.rect;
  const cx = x + w / 2;
  const cy = y + h / 2;

  ctx.save();
  ctx.fillStyle = theme.palette.cornerBg;
  roundedRectPath(ctx, x, y, w, h, theme.tileRadius);
  ctx.fill();
  ctx.lineWidth = theme.doubleRules ? 2.5 : 1.5;
  ctx.strokeStyle = theme.palette.tileBorder;
  ctx.stroke();

  if (theme.doubleRules) {
    ctx.strokeStyle = theme.palette.innerFrameBorder;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 6, y + 6, w - 12, h - 12);
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  if (space.kind === "go") {
    ctx.fillStyle = theme.palette.goColor;
    ctx.font = `900 44px ${theme.fonts.display}`;
    ctx.fillText("GO", cx, cy - 18);

    // Sleek arrow pointing left (clockwise)
    ctx.strokeStyle = theme.palette.goColor;
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(cx + 38, cy + 20);
    ctx.lineTo(cx - 38, cy + 20);
    ctx.lineTo(cx - 22, cy + 8);
    ctx.moveTo(cx - 38, cy + 20);
    ctx.lineTo(cx - 22, cy + 32);
    ctx.stroke();

    ctx.fillStyle = theme.palette.textSecondary;
    ctx.font = `bold 14px ${theme.fonts.sans}`;
    ctx.fillText("+$2K · +$1K LAND", cx, cy + 54);
  } else if (space.kind === "jail") {
    // Inner barred cell box in top-right quadrant
    const cellSize = 96;
    const cellX = x + w - cellSize - 10;
    const cellY = y + 10;
    ctx.fillStyle = theme.id === "modern" ? "rgba(251, 146, 60, 0.16)" : "#D4B895";
    ctx.strokeStyle = theme.palette.jailColor;
    ctx.lineWidth = 2.5;
    roundedRectPath(ctx, cellX, cellY, cellSize, cellSize, theme.tileRadius);
    ctx.fill();
    ctx.stroke();

    // Prison bars
    ctx.strokeStyle = theme.id === "modern" ? "#FDBA74" : "#3A2C21";
    ctx.lineWidth = 3;
    for (let i = 1; i <= 4; i++) {
      const bx = cellX + (cellSize / 5) * i;
      ctx.beginPath();
      ctx.moveTo(bx, cellY + 4);
      ctx.lineTo(bx, cellY + cellSize - 4);
      ctx.stroke();
    }

    // Crisp backing pill so IN JAIL reads cleanly over the bars
    roundedRectPath(ctx, cellX + 8, cellY + cellSize / 2 - 14, cellSize - 16, 28, theme.id === "modern" ? 6 : 2);
    ctx.fillStyle = theme.id === "modern" ? "rgba(15, 23, 42, 0.9)" : "rgba(243, 236, 217, 0.92)";
    ctx.fill();
    ctx.fillStyle = theme.palette.jailColor;
    ctx.font = `900 16px ${theme.fonts.display}`;
    ctx.fillText("IN JAIL", cellX + cellSize / 2, cellY + cellSize / 2 + 1);

    ctx.fillStyle = theme.palette.textSecondary;
    ctx.font = `bold 14px ${theme.fonts.sans}`;
    ctx.fillText("JUST VISITING", cx, y + h - 26);
  } else if (space.kind === "casino") {
    // Roulette chip emblem
    ctx.beginPath();
    ctx.arc(cx, cy - 18, 42, 0, Math.PI * 2);
    ctx.fillStyle = theme.id === "modern" ? "rgba(168, 85, 247, 0.2)" : "rgba(107, 33, 168, 0.14)";
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = theme.palette.casinoColor;
    ctx.setLineDash([12, 8]);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = theme.palette.casinoColor;
    ctx.font = `900 22px ${theme.fonts.display}`;
    ctx.fillText("777", cx, cy - 18);

    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `900 22px ${theme.fonts.display}`;
    ctx.fillText("CASINO", cx, cy + 40);

    const potText = state && state.casinoJackpot > 0 ? `POT $${state.casinoJackpot.toLocaleString()}` : "$1K BET · 1-3#";
    ctx.fillStyle = theme.palette.casinoColor;
    ctx.font = `bold 13px ${theme.fonts.sans}`;
    ctx.fillText(potText, cx, cy + 62);
  } else if (space.kind === "go_to_jail") {
    // Warning octagon/badge
    ctx.beginPath();
    ctx.arc(cx, cy - 18, 38, 0, Math.PI * 2);
    ctx.fillStyle = theme.id === "modern" ? "rgba(244, 63, 94, 0.2)" : "rgba(153, 27, 27, 0.15)";
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = theme.palette.taxColor;
    ctx.stroke();

    ctx.fillStyle = theme.palette.taxColor;
    ctx.font = `900 32px ${theme.fonts.display}`;
    ctx.fillText("!", cx, cy - 17);

    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `900 19px ${theme.fonts.display}`;
    ctx.fillText("GO TO", cx, cy + 36);
    ctx.fillText("JAIL", cx, cy + 58);
  }

  ctx.restore();
}

function drawRegularTile(
  ctx: SKRSContext2D,
  space: BoardSpace,
  geom: TileGeometry,
  theme: BoardTheme,
  state?: GameState,
  ownerStyle?: PlayerTokenStyle,
): void {
  const { x, y, w, h } = geom.rect;
  const b = geom.bodyRect;
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;

  ctx.save();
  roundedRectPath(ctx, x, y, w, h, theme.tileRadius);
  ctx.fillStyle = space.position % 2 === 0 ? theme.palette.tileBg : theme.palette.tileBgAlt;
  ctx.fill();
  ctx.lineWidth = theme.doubleRules ? 2 : 1.2;
  ctx.strokeStyle = theme.palette.tileBorder;
  ctx.stroke();

  if (space.kind === "chance") {
    roundedRectPath(ctx, x + 6, y + 6, w - 12, h - 12, theme.tileRadius);
    ctx.fillStyle = theme.palette.chanceBg;
    ctx.fill();

    ctx.fillStyle = theme.palette.chanceColor;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const isSide = geom.side === "left" || geom.side === "right";
    ctx.font = `900 ${isSide ? 44 : 52}px ${theme.fonts.display}`;
    ctx.fillText("?", x + w / 2, y + h / 2 - 12);

    ctx.fillStyle = theme.palette.textSecondary;
    ctx.font = `bold 13px ${theme.fonts.display}`;
    ctx.fillText("CHANCE", x + w / 2, y + h / 2 + 28);
    ctx.restore();
    return;
  }

  if (space.kind === "tax") {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = theme.palette.taxColor;
    ctx.font = `900 22px ${theme.fonts.display}`;
    ctx.fillText("TAX", x + w / 2, y + h / 2 - 28);

    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `bold 14px ${theme.fonts.sans}`;
    drawWrappedText(ctx, space.name, x + w / 2, y + h / 2 + 2, w - 16, 16);

    ctx.fillStyle = theme.palette.taxColor;
    ctx.font = `bold 16px ${theme.fonts.mono}`;
    ctx.fillText(`$${space.amount.toLocaleString()}`, x + w / 2, y + h / 2 + 34);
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

  // Inward-facing color band
  ctx.save();
  roundedRectPath(ctx, band.x, band.y, band.w, band.h, theme.id === "modern" ? 4 : 0);
  ctx.fillStyle = groupColor;
  ctx.fill();
  // Subtle glossy top highlight in Modern mode
  if (theme.id === "modern") {
    ctx.fillStyle = "rgba(255,255,255,0.16)";
    ctx.fillRect(band.x, band.y, band.w, Math.min(8, band.h * 0.28));
  }
  ctx.lineWidth = theme.doubleRules ? 1.8 : 1;
  ctx.strokeStyle = theme.palette.tileBorder;
  ctx.stroke();
  ctx.restore();

  // Buildings on the color band (1-4 branches or 5 = Corporation)
  if (prop && prop.buildingLevel > 0) {
    const isHorizBand = band.w > band.h;
    if (prop.buildingLevel === 5) {
      drawCorporationIcon(ctx, band.x + band.w / 2, band.y + band.h / 2, 26, theme);
    } else {
      const count = prop.buildingLevel;
      const step = isHorizBand ? Math.min(24, (band.w - 14) / count) : Math.min(24, (band.h - 14) / count);
      for (let i = 0; i < count; i++) {
        const offset = (i - (count - 1) / 2) * step;
        const bx = isHorizBand ? band.x + band.w / 2 + offset : band.x + band.w / 2;
        const by = isHorizBand ? band.y + band.h / 2 : band.y + band.h / 2 + offset;
        drawBranchIcon(ctx, bx, by, 19, theme);
      }
    }
  } else {
    // Sector emblem badge centered in the band when no buildings are built
    drawSectorIcon(ctx, space.group, band.x + band.w / 2, band.y + band.h / 2, 18, "#FFFFFF");
  }

  // Ownership inner frame border & crisp corner badge
  if (ownerStyle) {
    ctx.save();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = ownerStyle.fill;
    roundedRectPath(ctx, x + 2, y + 2, w - 4, h - 4, Math.max(0, theme.tileRadius - 1));
    ctx.stroke();

    // Small owner dot in outer corner
    const dotX = geom.side === "left" ? x + 12 : geom.side === "right" ? x + w - 12 : x + 12;
    const dotY = geom.side === "top" ? y + 12 : y + h - 12;
    ctx.beginPath();
    ctx.arc(dotX, dotY, 6, 0, Math.PI * 2);
    ctx.fillStyle = ownerStyle.fill;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = ownerStyle.stroke;
    ctx.stroke();
    ctx.restore();
  }

  // Company name (upright!)
  const label = SHORT_NAMES[space.id] ?? space.name;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = theme.palette.textPrimary;
  const isSide = geom.side === "left" || geom.side === "right";
  ctx.font = `bold ${isSide ? 14 : 14}px ${theme.fonts.sans}`;
  drawWrappedText(ctx, label, cx, isSide ? b.y + 26 : b.y + 44, b.w - 14, 16);

  // Price pill
  const priceText = `$${space.price.toLocaleString()}`;
  const pillW = isSide ? 76 : 74;
  const pillH = 22;
  const pillX = cx - pillW / 2;
  const pillY = isSide ? b.y + b.h - 27 : b.y + b.h - 30;
  roundedRectPath(ctx, pillX, pillY, pillW, pillH, theme.id === "modern" ? 11 : 2);
  ctx.fillStyle = theme.palette.priceBg;
  ctx.fill();
  ctx.fillStyle = theme.palette.priceText;
  ctx.font = `bold 13px ${theme.fonts.mono}`;
  ctx.fillText(priceText, cx, pillY + pillH / 2 + 0.5);

  // Subtle position number badge
  ctx.fillStyle = theme.palette.textMuted;
  ctx.font = `bold 10px ${theme.fonts.mono}`;
  const numX = geom.side === "left" ? b.x + 12 : b.x + b.w - 12;
  const numY = b.y + 11;
  ctx.fillText(`${space.position}`, numX, numY);

  // Mortgaged overlay + rounds countdown badge
  if (prop?.mortgaged) {
    ctx.save();
    roundedRectPath(ctx, x + 2, y + 2, w - 4, h - 4, theme.tileRadius);
    ctx.fillStyle = theme.palette.mortgageOverlay;
    ctx.fill();

    // Diagonal hatch bar
    ctx.strokeStyle = "rgba(251, 191, 36, 0.4)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + 8, y + h - 8);
    ctx.lineTo(x + w - 8, y + 8);
    ctx.stroke();

    const mLabel = prop.mortgageRoundsLeft !== null ? `M:${prop.mortgageRoundsLeft}r` : "MORT";
    roundedRectPath(ctx, cx - 28, cy - 12, 56, 24, 4);
    ctx.fillStyle = "#1F1610";
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = theme.palette.mortgageText;
    ctx.stroke();
    ctx.fillStyle = theme.palette.mortgageText;
    ctx.font = `bold 13px ${theme.fonts.mono}`;
    ctx.fillText(mLabel, cx, cy + 0.5);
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
  // Gradient background
  const grad = ctx.createLinearGradient(x, y, x + s, y + s);
  grad.addColorStop(0, theme.palette.centerBgTop);
  grad.addColorStop(1, theme.palette.centerBgBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, s, s);

  if (theme.useGrain) {
    drawParchmentGrain(ctx, x, y, s, s, 42, 2600);
  } else {
    drawDotGrid(ctx, x, y, s, s, theme.palette.centerPattern, 36);
  }

  // Ornate inner frame
  ctx.strokeStyle = theme.palette.innerFrameBorder;
  ctx.lineWidth = theme.doubleRules ? 4 : 2;
  ctx.strokeRect(x + 12, y + 12, s - 24, s - 24);
  if (theme.doubleRules) {
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 22, y + 22, s - 44, s - 44);
  }

  // Decorative Chance deck card in bottom-left of center
  ctx.save();
  ctx.translate(x + 128, y + s - 138);
  ctx.rotate(-0.18);
  drawChanceCardGraphic(ctx, -56, -74, 112, 148, theme, "CHANCE", "?");
  ctx.restore();

  // Decorative Casino jackpot badge in top-right of center
  const jackpotAmount = state?.casinoJackpot ?? 0;
  ctx.save();
  ctx.translate(x + s - 165, y + 115);
  roundedRectPath(ctx, -110, -40, 220, 80, theme.id === "modern" ? 14 : 4);
  ctx.fillStyle = theme.palette.hudBg;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = theme.palette.casinoColor;
  ctx.stroke();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = theme.palette.casinoColor;
  ctx.font = `bold 13px ${theme.fonts.display}`;
  ctx.fillText("CASINO JACKPOT", 0, -14);
  ctx.fillStyle = theme.palette.textPrimary;
  ctx.font = `900 26px ${theme.fonts.mono}`;
  ctx.fillText(`$${jackpotAmount.toLocaleString()}`, 0, 14);
  ctx.restore();

  // Main angled logo banner
  ctx.save();
  ctx.translate(cx, state ? y + 260 : cy);
  ctx.rotate(theme.id === "vintage" ? -0.1 : -0.06);
  ctx.shadowColor = theme.palette.shadowColor;
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 8;

  const bw = 620;
  const bh = 128;
  roundedRectPath(ctx, -bw / 2, -bh / 2, bw, bh, theme.id === "modern" ? 18 : 4);
  ctx.fillStyle = theme.palette.bannerBg;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.lineWidth = theme.doubleRules ? 6 : 4;
  ctx.strokeStyle = theme.palette.bannerBorder;
  ctx.stroke();

  if (theme.doubleRules) {
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#FFF8EC";
    ctx.strokeRect(-bw / 2 + 10, -bh / 2 + 10, bw - 20, bh - 20);
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = theme.palette.bannerText;
  ctx.font = `900 62px ${theme.fonts.display}`;
  ctx.fillText("MONOPOLYMON", 0, -8);

  ctx.fillStyle = theme.palette.bannerSubtext;
  ctx.font = `bold 16px ${theme.fonts.display}`;
  ctx.fillText("REAL COMPANIES · GLOBAL INDUSTRIES", 0, 36);
  ctx.restore();

  if (!state) {
    // Base template subtitle
    ctx.textAlign = "center";
    ctx.fillStyle = theme.palette.textSecondary;
    ctx.font = `bold 20px ${theme.fonts.display}`;
    ctx.fillText(`${theme.displayName.toUpperCase()} EDITION · 40 SPACES · 28 BRANDS`, cx, cy + 125);
    ctx.restore();
    return;
  }

  // Live Economy HUD bar (top-left of center)
  const refNow = nowMs ?? state.turnStartedAtMs;
  const elapsedMin = getActiveElapsedMinutes(state, refNow);
  const salaryOn = isSalaryActive(state, refNow);
  const taxPct = Math.round(getRentTaxRate(state.rules, elapsedMin) * 100);

  ctx.save();
  roundedRectPath(ctx, x + 52, y + 66, 480, 68, theme.id === "modern" ? 12 : 4);
  ctx.fillStyle = theme.palette.hudBg;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = theme.palette.hudBorder;
  ctx.stroke();

  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = theme.palette.centerAccent;
  ctx.font = `900 18px ${theme.fonts.display}`;
  ctx.fillText(`${state.rules.mode.toUpperCase()} · ROUND ${state.round}`, x + 72, y + 90);

  ctx.fillStyle = theme.palette.textSecondary;
  ctx.font = `bold 14px ${theme.fonts.mono}`;
  ctx.fillText(
    `SALARY: ${salaryOn ? "ON ($2K)" : "OFF"}   ·   RENT TAX: ${taxPct}%`,
    x + 72,
    y + 114,
  );
  ctx.restore();

  // Live Dice Display
  if (state.lastRoll) {
    const diceSize = 72;
    const gap = 18;
    const totalCount = state.lastRoll.speedDie ? 3 : 2;
    const totalW = totalCount * diceSize + (totalCount - 1) * gap;
    const startX = cx - totalW / 2;
    const dy = y + 390;

    drawDieFace(ctx, startX, dy, diceSize, state.lastRoll.die1, theme);
    drawDieFace(ctx, startX + diceSize + gap, dy, diceSize, state.lastRoll.die2, theme);
    if (state.lastRoll.speedDie) {
      drawSpeedDieFace(
        ctx,
        startX + 2 * (diceSize + gap),
        dy,
        diceSize,
        state.lastRoll.speedDie,
        theme,
      );
    }

    ctx.textAlign = "center";
    ctx.fillStyle = theme.palette.textSecondary;
    ctx.font = `bold 14px ${theme.fonts.mono}`;
    const tag = state.lastRoll.isTriple
      ? "TRIPLE!"
      : state.lastRoll.isDoubles
        ? "DOUBLES!"
        : `TOTAL ${state.lastRoll.total}`;
    ctx.fillText(tag, cx, dy + diceSize + 20);
  }

  // Player Legend Cards (centered cleanly in center court)
  const cardW = 460;
  const cardH = 62;
  const gapY = 12;
  const listX = cx - cardW / 2;
  const listY = y + 530;

  state.players.forEach((player, idx) => {
    const token = theme.tokens[idx % theme.tokens.length]!;
    const py = listY + idx * (cardH + gapY);
    const isActive = idx === state.currentPlayerIndex && !player.bankrupt;

    ctx.save();
    roundedRectPath(ctx, listX, py, cardW, cardH, theme.id === "modern" ? 12 : 3);
    ctx.fillStyle = theme.palette.hudBg;
    ctx.fill();
    ctx.lineWidth = isActive ? 3 : 1.5;
    ctx.strokeStyle = isActive ? theme.palette.activeGlow : theme.palette.hudBorder;
    ctx.stroke();

    if (player.bankrupt) {
      ctx.globalAlpha = 0.45;
    }

    drawPlayerToken(ctx, listX + 34, py + cardH / 2, 16, token, isActive);

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `bold 17px ${theme.fonts.sans}`;
    const teamTag = player.team !== null ? ` [T${player.team + 1}]` : "";
    const statusTag = player.bankrupt ? " · OUT" : player.inJail ? " · JAIL" : "";
    ctx.fillText(`${player.name}${teamTag}${statusTag}`, listX + 64, py + 22);

    const ownedCount = Object.values(state.properties).filter((p) => p.ownerId === player.id).length;
    ctx.fillStyle = theme.palette.textSecondary;
    ctx.font = `bold 13px ${theme.fonts.mono}`;
    ctx.fillText(`${ownedCount} companies · Pos #${player.position}`, listX + 64, py + 43);

    ctx.textAlign = "right";
    ctx.fillStyle = theme.palette.centerAccent;
    ctx.font = `900 18px ${theme.fonts.mono}`;
    ctx.fillText(`$${player.cash.toLocaleString()}`, listX + cardW - 18, py + cardH / 2 + 1);
    ctx.restore();
  });

  // Current phase pill centered at bottom of center court
  ctx.save();
  const phaseLabel =
    state.phase.kind === "game_over"
      ? "GAME OVER"
      : `PHASE: ${state.phase.kind.replace(/_/g, " ").toUpperCase()}`;
  roundedRectPath(ctx, cx - 155, y + s - 82, 310, 40, theme.id === "modern" ? 20 : 3);
  ctx.fillStyle = theme.palette.hudBg;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = theme.palette.activeGlow;
  ctx.stroke();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = theme.palette.textPrimary;
  ctx.font = `bold 13px ${theme.fonts.mono}`;
  ctx.fillText(phaseLabel, cx, y + s - 62);
  ctx.restore();

  ctx.restore();
}

/**
 * Renders either a blank base board template (`state` omitted) or a live GameState board as PNG.
 */
export function renderBoardPng(
  themeOrId: BoardTheme | BoardThemeId,
  state?: GameState,
  nowMs?: number,
): Buffer {
  ensureFontsRegistered();
  const theme = typeof themeOrId === "string" ? getBoardTheme(themeOrId) : themeOrId;
  const canvas = createCanvas(BOARD_CANVAS_SIZE, BOARD_CANVAS_SIZE);
  const ctx = canvas.getContext("2d");

  // Outer backdrop
  ctx.fillStyle = theme.palette.outerBg;
  ctx.fillRect(0, 0, BOARD_CANVAS_SIZE, BOARD_CANVAS_SIZE);

  // Outer board frame
  ctx.fillStyle = theme.palette.frameBorder;
  roundedRectPath(
    ctx,
    BOARD_MARGIN - 8,
    BOARD_MARGIN - 8,
    BOARD_CANVAS_SIZE - 2 * BOARD_MARGIN + 16,
    BOARD_CANVAS_SIZE - 2 * BOARD_MARGIN + 16,
    theme.id === "modern" ? 14 : 2,
  );
  ctx.fill();

  // Map player ID -> token style
  const ownerStyleMap = new Map<string, PlayerTokenStyle>();
  state?.players.forEach((p, idx) => {
    ownerStyleMap.set(p.id, theme.tokens[idx % theme.tokens.length]!);
  });

  // Draw center court first
  drawCenterCourt(ctx, theme, state, nowMs);

  // Draw all 40 perimeter spaces
  for (const space of BOARD_SPACES) {
    const geom = getTileGeometry(space.position);
    if (geom.side === "corner") {
      drawCornerTile(ctx, space, geom, theme, state);
    } else {
      const ownerId = space.kind === "company" ? state?.properties[space.position]?.ownerId : null;
      const ownerStyle = ownerId ? ownerStyleMap.get(ownerId) : undefined;
      drawRegularTile(ctx, space, geom, theme, state, ownerStyle);
    }
  }

  // Draw subtle paper grain over Vintage tiles
  if (theme.useGrain) {
    drawParchmentGrain(ctx, BOARD_MARGIN, BOARD_MARGIN, BOARD_CANVAS_SIZE - 2 * BOARD_MARGIN, BOARD_CANVAS_SIZE - 2 * BOARD_MARGIN, 99, 1800);
  }

  // Draw live player tokens grouped by shared square (non-overlapping!)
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
      // Place jailed tokens neatly inside the barred cell (top-right quadrant of #10)
      const anchors =
        pos === 10 && entries.every((e) => state.players[e.idx]?.inJail)
          ? entries.map((_, i) => ({
              x: geom.rect.x + geom.rect.w - 58 + (i % 2) * 28 - (entries.length === 1 ? -10 : 14),
              y: geom.rect.y + 34 + Math.floor(i / 2) * 28,
            }))
          : getTokenAnchors(geom, entries.length);
      entries.forEach((entry, i) => {
        const anchor = anchors[i]!;
        const r = entries.length >= 4 || (isSide && entries.length >= 2) ? 12 : 15;
        drawPlayerToken(ctx, anchor.x, isSide ? anchor.y + 2 : anchor.y, r, entry.token, entry.isActive);
      });
    }
  }

  // Guard helper import usage for clear typing (unused if company helper unneeded)
  void getCompany;

  return canvas.toBuffer("image/png");
}
