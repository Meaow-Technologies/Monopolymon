import { createCanvas, type Canvas, type SKRSContext2D } from "@napi-rs/canvas";
import {
  BOARD_SPACES,
  getCurrentPlayer,
  getSpace,
  type BoardSpace,
  type ChanceCardId,
  type GameState,
} from "../engine/index.js";
import {
  drawCorpGlyph,
  drawBranchGlyph,
  drawDieFace,
  drawDotGrid,
  drawOwnerSeal,
  drawParchmentGrain,
  drawSirenIcon,
  drawPlayerToken,
  drawSectorIcon,
  drawSpeedDieFace,
  roundedRectPath,
} from "./drawHelpers.js";
import { ensureFontsRegistered } from "./fonts.js";
import {
  BOARD_CANVAS_SIZE,
  BOARD_MARGIN,
  CENTER_ORIGIN,
  CENTER_SIZE,
  CORNER_CONTENT,
  getCompanyTileLayout,
  getSpecialTileLayout,
  getTileGeometry,
  getTokenAnchors,
  getTokenDiameter,
  type TileGeometry,
} from "./geometry.js";
import {
  BOARD_TYPE,
  KEYLINE_INK,
  KEYLINE_WHITE,
  pickInk,
  withAlpha,
} from "./tokens.js";
import {
  boardCompanyName,
  economyLine,
  fitFontSize,
  formatMoney,
  mortgagePill,
} from "./labels.js";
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

// ---------------------------------------------------------------------------
// Owner encoding
// ---------------------------------------------------------------------------

interface OwnerInfo {
  style: PlayerTokenStyle;
  name: string;
  /** Seat number 1..5 for the seal glyph. */
  seat: number;
}

/** Draws the 10px owner-coloured edge with dual keyline along the tile's outer edge. */
function drawOwnerEdge(
  ctx: SKRSContext2D,
  geom: TileGeometry,
  owner: OwnerInfo,
  theme: BoardTheme,
): void {
  const t = geom.rect;
  const edge = BOARD_TYPE.ownerEdge;
  ctx.save();
  roundedRectPath(ctx, t.x, t.y, t.w, t.h, theme.tileRadius);
  ctx.clip();

  const layers: Array<{ inset: number; color: string }> = [
    { inset: 0, color: KEYLINE_WHITE },
    { inset: 2.5, color: KEYLINE_INK },
    { inset: 4.5, color: owner.style.fill },
  ];
  for (const layer of layers) {
    const width = edge + (4.5 - layer.inset);
    ctx.fillStyle = layer.color;
    if (geom.side === "top") {
      ctx.fillRect(t.x, t.y + layer.inset, t.w, width);
    } else if (geom.side === "bottom") {
      ctx.fillRect(t.x, t.y + t.h - layer.inset - width, t.w, width);
    } else if (geom.side === "left") {
      ctx.fillRect(t.x + layer.inset, t.y, width, t.h);
    } else if (geom.side === "right") {
      ctx.fillRect(t.x + t.w - layer.inset - width, t.y, width, t.h);
    }
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Company tiles
// ---------------------------------------------------------------------------

function drawBandContent(
  ctx: SKRSContext2D,
  space: Extract<BoardSpace, { kind: "company" }>,
  geom: TileGeometry,
  theme: BoardTheme,
  level: number,
  mortgaged: boolean,
  roundsLeft: number | null,
): void {
  const band = geom.bandRect!;
  const groupColor = theme.groups[space.group];
  const ink = pickInk(groupColor);
  const horizontal = band.w > band.h;

  ctx.save();
  roundedRectPath(ctx, band.x, band.y, band.w, band.h, theme.id === "modern" ? 4 : 0);
  ctx.fillStyle = groupColor;
  ctx.fill();
  ctx.restore();

  if (mortgaged) {
    // Auto-ink mortgage pill replaces the band glyphs; name/price stay untouched.
    const signal = theme.palette.signal;
    const pillInk = pickInk(signal);
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (horizontal) {
      roundedRectPath(ctx, band.x + 2, band.y + 2, band.w - 4, band.h - 4, theme.id === "modern" ? 10 : 3);
      ctx.fillStyle = signal;
      ctx.fill();
      ctx.fillStyle = pillInk;
      const label = "MORTGAGED";
      // "MORTGAGED" stays at 27-28px (>= 7px at 420); the 28px "4r" badge carries rounds.
      const size = fitFontSize(
        (s) => {
          ctx.font = `700 ${s}px ${theme.fonts.condensedBold}`;
          return ctx.measureText(label).width;
        },
        band.w - 6,
        BOARD_TYPE.mortgagePill,
        BOARD_TYPE.mortgageLabelMin,
      );
      ctx.font = `700 ${size}px ${theme.fonts.condensedBold}`;
      ctx.fillText(label, band.x + band.w / 2, band.y + band.h / 2 + 1);
    } else {
      roundedRectPath(ctx, band.x + 2, band.y + 4, band.w - 4, band.h - 8, theme.id === "modern" ? 10 : 3);
      ctx.fillStyle = signal;
      ctx.fill();
      ctx.fillStyle = pillInk;
      ctx.translate(band.x + band.w / 2, band.y + band.h / 2);
      ctx.rotate(-Math.PI / 2);
      const text = mortgagePill(roundsLeft);
      const size = fitFontSize(
        (s) => {
          ctx.font = `700 ${s}px ${theme.fonts.condensedBold}`;
          return ctx.measureText(text).width;
        },
        band.h - 18,
        BOARD_TYPE.mortgagePill,
        BOARD_TYPE.mortgageLabelMin,
      );
      ctx.font = `700 ${size}px ${theme.fonts.condensedBold}`;
      ctx.fillText(text, 0, 1);
    }
    ctx.restore();
    return;
  }

  ctx.save();
  ctx.fillStyle = ink;
  ctx.strokeStyle = ink;
  ctx.textBaseline = "middle";

  if (horizontal) {
    if (level > 0) {
      drawSectorIcon(ctx, space.group, band.x + 23, band.y + band.h / 2, BOARD_TYPE.bandGlyph, ink);
      // Level numeral + glyph (Corporation uses the tower glyph).
      ctx.font = `700 ${BOARD_TYPE.levelNumeral}px ${theme.fonts.monoBold}`;
      ctx.textAlign = "right";
      ctx.fillText(String(level), band.x + band.w - 34, band.y + band.h / 2 + 1);
      if (level >= 5) {
        drawCorpGlyph(ctx, band.x + band.w - 18, band.y + band.h / 2, BOARD_TYPE.levelGlyph, ink);
      } else {
        drawBranchGlyph(ctx, band.x + band.w - 18, band.y + band.h / 2, BOARD_TYPE.levelGlyph, ink);
      }
    } else {
      drawSectorIcon(ctx, space.group, band.x + band.w / 2, band.y + band.h / 2, BOARD_TYPE.bandGlyph, ink);
    }
  } else {
    if (level > 0) {
      drawSectorIcon(ctx, space.group, band.x + band.w / 2, band.y + 28, BOARD_TYPE.bandGlyph, ink);
      ctx.textAlign = "center";
      ctx.font = `700 ${BOARD_TYPE.levelNumeral}px ${theme.fonts.monoBold}`;
      ctx.fillText(String(level), band.x + band.w / 2, band.y + band.h - 50);
      if (level >= 5) {
        drawCorpGlyph(ctx, band.x + band.w / 2, band.y + band.h - 24, BOARD_TYPE.levelGlyph, ink);
      } else {
        drawBranchGlyph(ctx, band.x + band.w / 2, band.y + band.h - 24, BOARD_TYPE.levelGlyph, ink);
      }
    } else {
      drawSectorIcon(ctx, space.group, band.x + band.w / 2, band.y + band.h / 2, BOARD_TYPE.bandGlyph, ink);
    }
  }
  ctx.restore();
}

function drawCompanyTile(
  ctx: SKRSContext2D,
  space: Extract<BoardSpace, { kind: "company" }>,
  geom: TileGeometry,
  theme: BoardTheme,
  state: GameState | undefined,
  owner: OwnerInfo | undefined,
  tokenCount: number,
): void {
  const t = geom.rect;
  const prop = state?.properties[space.position];
  const level = prop?.buildingLevel ?? 0;
  const isVertical = geom.side === "top" || geom.side === "bottom";

  // Base tile surface (no owner wash, no tile emblems).
  ctx.save();
  roundedRectPath(ctx, t.x, t.y, t.w, t.h, theme.tileRadius);
  ctx.fillStyle = space.position % 2 === 0 ? theme.palette.tileBg : theme.palette.tileBgAlt;
  ctx.fill();
  ctx.lineWidth = theme.doubleRules ? 2.2 : 1.5;
  ctx.strokeStyle = theme.palette.tileBorder;
  ctx.stroke();
  ctx.restore();

  drawBandContent(ctx, space, geom, theme, level, prop?.mortgaged === true, prop?.mortgageRoundsLeft ?? null);

  const layout = getCompanyTileLayout(geom, Math.max(1, tokenCount));
  const label = boardCompanyName(space);

  // Company name — Barlow Condensed Bold, one fitted line (aliases cover the two long top-row names).
  ctx.save();
  ctx.fillStyle = theme.palette.textPrimary;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const nameSize = fitFontSize(
    (s) => {
      ctx.font = `700 ${s}px ${theme.fonts.condensedBold}`;
      return ctx.measureText(label).width;
    },
    layout.name.maxWidth,
    BOARD_TYPE.nameMax,
    BOARD_TYPE.nameMin,
  );
  ctx.font = `700 ${nameSize}px ${theme.fonts.condensedBold}`;
  ctx.fillText(label, layout.name.cx, layout.name.cy + 1);
  ctx.restore();

  // Price pill 112x38, 28px mono.
  ctx.save();
  roundedRectPath(
    ctx,
    layout.price.x,
    layout.price.y,
    layout.price.w,
    layout.price.h,
    theme.id === "modern" ? layout.price.h / 2 : 4,
  );
  ctx.fillStyle = theme.palette.priceBg;
  ctx.fill();
  ctx.fillStyle = theme.palette.priceText;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${BOARD_TYPE.price}px ${theme.fonts.monoBold}`;
  ctx.fillText(formatMoney(space.price), layout.price.x + layout.price.w / 2, layout.price.y + layout.price.h / 2 + 1);
  ctx.restore();

  if (owner) {
    drawOwnerEdge(ctx, geom, owner, theme);
    drawOwnerSeal(
      ctx,
      layout.seal.cx,
      layout.seal.cy,
      layout.seal.r,
      { shape: owner.style.shape, fill: owner.style.fill, ink: owner.style.accent },
      String(owner.seat),
    );
  }

  // Mortgage rounds badge at the outer-right corner of top/bottom tiles (the band pill
  // carries the single word MORTGAGED; side tiles show "MORTGAGED · 4r" in their band).
  if (prop?.mortgaged && prop.mortgageRoundsLeft !== null && isVertical) {
    const signal = theme.palette.signal;
    const badgeInk = pickInk(signal);
    const bw = 46;
    const bh = 34;
    const bx = t.x + t.w - bw - 4;
    const by = layout.seal.cy - bh / 2;
    ctx.save();
    roundedRectPath(ctx, bx, by, bw, bh, theme.id === "modern" ? 10 : 3);
    ctx.fillStyle = signal;
    ctx.fill();
    ctx.fillStyle = badgeInk;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `700 ${BOARD_TYPE.mortgageBadge}px ${theme.fonts.condensedBold}`;
    ctx.fillText(`${prop.mortgageRoundsLeft}r`, bx + bw / 2, by + bh / 2 + 1);
    ctx.restore();
  }
}

// ---------------------------------------------------------------------------
// Chance / Tax tiles
// ---------------------------------------------------------------------------

function drawSpecialTile(
  ctx: SKRSContext2D,
  space: Exclude<BoardSpace, { kind: "company" } | { kind: "go" | "jail" | "casino" | "go_to_jail" }>,
  geom: TileGeometry,
  theme: BoardTheme,
  tokenCount: number,
): void {
  const t = geom.rect;
  const layout = getSpecialTileLayout(geom, Math.max(0, tokenCount));

  ctx.save();
  roundedRectPath(ctx, t.x, t.y, t.w, t.h, theme.tileRadius);
  ctx.fillStyle = space.position % 2 === 0 ? theme.palette.tileBg : theme.palette.tileBgAlt;
  ctx.fill();
  ctx.lineWidth = theme.doubleRules ? 2.2 : 1.5;
  ctx.strokeStyle = theme.palette.tileBorder;
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  if (space.kind === "chance") {
    roundedRectPath(ctx, t.x + 6, t.y + 6, t.w - 12, t.h - 12, theme.id === "modern" ? 8 : 0);
    ctx.fillStyle = theme.palette.chanceBg;
    ctx.fill();
    ctx.strokeStyle = withAlpha(theme.palette.chanceColor, 0.55);
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = theme.palette.chanceColor;
    ctx.font = `900 ${BOARD_TYPE.chanceMark}px ${theme.fonts.displayBlack}`;
    ctx.fillText("?", layout.mark.cx, layout.mark.cy + 2);

    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `700 ${BOARD_TYPE.chanceLabel}px ${theme.fonts.condensedBold}`;
    ctx.fillText("CHANCE", layout.label.cx, layout.label.cy + 1);
  } else {
    // Tax tile: TAX 36 / name 27 / amount 30 (never below the 7px@420 floor).
    ctx.fillStyle = theme.palette.taxColor;
    ctx.font = `900 ${BOARD_TYPE.taxHero}px ${theme.fonts.displayBlack}`;
    ctx.fillText("TAX", layout.mark.cx, layout.mark.cy + 1);

    ctx.fillStyle = theme.palette.textPrimary;
    const nameSize = fitFontSize(
      (s) => {
        ctx.font = `700 ${s}px ${theme.fonts.condensedBold}`;
        return ctx.measureText(space.name).width;
      },
      layout.label.box.w,
      BOARD_TYPE.taxName,
      BOARD_TYPE.taxName,
    );
    ctx.font = `700 ${nameSize}px ${theme.fonts.condensedBold}`;
    ctx.fillText(space.name, layout.label.cx, layout.label.cy + 1);

    ctx.fillStyle = theme.palette.taxColor;
    const amount = formatMoney(space.amount);
    const amountBox = layout.amount!;
    const amountSize = fitFontSize(
      (s) => {
        ctx.font = `700 ${s}px ${theme.fonts.monoBold}`;
        return ctx.measureText(amount).width;
      },
      amountBox.box.w,
      BOARD_TYPE.taxAmount,
      BOARD_TYPE.taxName,
    );
    ctx.font = `700 ${amountSize}px ${theme.fonts.monoBold}`;
    ctx.fillText(amount, amountBox.cx, amountBox.cy + 1);
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Corner tiles
// ---------------------------------------------------------------------------

function drawCornerTile(
  ctx: SKRSContext2D,
  space: BoardSpace,
  geom: TileGeometry,
  theme: BoardTheme,
): void {
  const { x, y, w, h } = geom.rect;
  const cx = x + w / 2;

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
  const C = CORNER_CONTENT;

  if (space.kind === "go") {
    ctx.fillStyle = theme.palette.goColor;
    ctx.font = `900 ${BOARD_TYPE.goHero}px ${theme.fonts.displayBlack}`;
    ctx.fillText("GO", cx, y + C.go.heroCy + 2);

    // Left-pointing arrow beneath the hero.
    const ay = y + C.go.arrowY;
    ctx.strokeStyle = theme.palette.goColor;
    ctx.lineWidth = 7;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(cx + C.go.arrowHalfWidth, ay);
    ctx.lineTo(cx - C.go.arrowHalfWidth, ay);
    ctx.lineTo(cx - C.go.arrowHalfWidth + 26, ay - 17);
    ctx.moveTo(cx - C.go.arrowHalfWidth, ay);
    ctx.lineTo(cx - C.go.arrowHalfWidth + 26, ay + 17);
    ctx.stroke();

    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `700 ${BOARD_TYPE.goSubline}px ${theme.fonts.condensedBold}`;
    ctx.fillText("COLLECT $2,000", cx, y + C.go.sublineCy + 1);
  } else if (space.kind === "jail") {
    const bars = C.jail.bars;
    const bx = x + bars.x;
    const by = y + bars.y;
    ctx.fillStyle = withAlpha(theme.palette.jailColor, 0.18);
    roundedRectPath(ctx, bx, by, bars.w, bars.h, theme.id === "modern" ? 10 : 3);
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = theme.palette.jailColor;
    ctx.stroke();
    ctx.lineWidth = 4;
    for (let i = 1; i <= 3; i++) {
      const lx = bx + (bars.w / 4) * i;
      ctx.beginPath();
      ctx.moveTo(lx, by + 5);
      ctx.lineTo(lx, by + bars.h - 5);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(bx + 5, by + bars.h / 2);
    ctx.lineTo(bx + bars.w - 5, by + bars.h / 2);
    ctx.stroke();

    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `900 ${BOARD_TYPE.jailHero}px ${theme.fonts.displayBlack}`;
    ctx.fillText("JAIL", cx, y + C.jail.jailCy + 2);

    ctx.fillStyle = theme.palette.textSecondary;
    ctx.font = `700 ${BOARD_TYPE.jailSubline}px ${theme.fonts.condensedBold}`;
    ctx.fillText("JUST VISITING", cx, y + C.jail.sublineCy + 1);
  } else if (space.kind === "casino") {
    const ccy = y + C.casino.circleCy;
    ctx.beginPath();
    ctx.arc(cx, ccy, C.casino.circleR, 0, Math.PI * 2);
    ctx.fillStyle = withAlpha(theme.palette.casinoColor, 0.16);
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = theme.palette.casinoColor;
    ctx.setLineDash([14, 10]);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = theme.palette.casinoColor;
    ctx.font = `900 ${BOARD_TYPE.casinoHero}px ${theme.fonts.displayBlack}`;
    ctx.fillText("777", cx, ccy + 2);

    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `900 ${BOARD_TYPE.casinoLabel}px ${theme.fonts.displayBlack}`;
    ctx.fillText("CASINO", cx, y + C.casino.labelCy + 1);
  } else if (space.kind === "go_to_jail") {
    const icy = y + C.goToJail.iconCy;
    // Siren / alarm beacon icon (replaces the old "!" alert ring).
    drawSirenIcon(ctx, cx, icy, C.goToJail.iconSize, theme.palette.jailColor);

    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `900 ${BOARD_TYPE.goToJailHero}px ${theme.fonts.displayBlack}`;
    ctx.fillText("GO TO", cx, y + C.goToJail.line1Cy + 1);
    ctx.fillText("JAIL", cx, y + C.goToJail.line2Cy + 1);
  }

  ctx.restore();
}

// ---------------------------------------------------------------------------
// Center court
// ---------------------------------------------------------------------------

function drawBrandPlate(
  ctx: SKRSContext2D,
  theme: BoardTheme,
  cx: number,
  cy: number,
  options: { live: boolean },
): void {
  const p = theme.palette;
  const wordmark = options.live ? BOARD_TYPE.wordmarkLive : BOARD_TYPE.wordmarkBlank;
  const plateW = options.live ? 640 : 760;
  const plateH = options.live ? 128 : 166;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(theme.id === "vintage" ? -0.09 : -0.05);
  ctx.shadowColor = p.shadowColor;
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 9;

  roundedRectPath(ctx, -plateW / 2, -plateH / 2, plateW, plateH, theme.id === "modern" ? 18 : 5);
  ctx.fillStyle = p.bannerBg;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.lineWidth = theme.doubleRules ? 7 : 4;
  ctx.strokeStyle = p.bannerBorder;
  ctx.stroke();

  if (theme.doubleRules) {
    roundedRectPath(ctx, -plateW / 2 + 11, -plateH / 2 + 11, plateW - 22, plateH - 22, 2);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = withAlpha(p.bannerText, 0.85);
    ctx.stroke();
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = p.bannerText;
  ctx.font = `900 ${wordmark}px ${theme.fonts.displayBlack}`;
  ctx.fillText("MONOPOLYMON", 0, options.live ? -10 : -12);

  ctx.fillStyle = p.bannerSubtext;
  ctx.font = `700 ${options.live ? 19 : 21}px ${theme.fonts.sansBold}`;
  ctx.fillText("REAL COMPANIES · GLOBAL INDUSTRIES", 0, options.live ? 36 : 44);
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
  const p = theme.palette;

  ctx.save();
  const grad = ctx.createLinearGradient(x, y, x + s, y + s);
  grad.addColorStop(0, p.centerBgTop);
  grad.addColorStop(1, p.centerBgBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, s, s);

  if (theme.useGrain) {
    drawParchmentGrain(ctx, x, y, s, s, theme, 42, 1800);
  } else {
    drawDotGrid(ctx, x, y, s, s, p.centerPattern, 40);
  }

  ctx.strokeStyle = p.innerFrameBorder;
  ctx.lineWidth = theme.doubleRules ? 5 : 2.5;
  ctx.strokeRect(x + 14, y + 14, s - 28, s - 28);
  if (theme.doubleRules) {
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 26, y + 26, s - 52, s - 52);
  }

  if (!state) {
    drawBrandPlate(ctx, theme, cx, cy, { live: false });
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = p.textSecondary;
    ctx.font = `700 ${BOARD_TYPE.economy + 2}px ${theme.fonts.sansBold}`;
    ctx.fillText(`${theme.displayName.toUpperCase()} EDITION`, cx, cy + 168);
    ctx.restore();
    return;
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // Mode + round.
  ctx.fillStyle = p.centerAccent;
  ctx.font = `700 ${BOARD_TYPE.modeRound}px ${theme.fonts.sansBold}`;
  ctx.fillText(`${state.rules.mode.toUpperCase()}  ·  ROUND ${state.round}`, cx, y + 84);

  // Current player token + name.
  const current = getCurrentPlayer(state);
  const currentToken = theme.tokens[state.currentPlayerIndex % theme.tokens.length]!;
  const turnText = `${current.name.toUpperCase()}'S TURN`;
  const turnGap = 16;
  const tokenR = 22;
  ctx.font = `700 ${BOARD_TYPE.turn}px ${theme.fonts.display}`;
  const measuredTurn = ctx.measureText(turnText).width;
  const turnSize = fitFontSize(
    (size) => {
      ctx.font = `700 ${size}px ${theme.fonts.display}`;
      return ctx.measureText(turnText).width;
    },
    s - 160 - tokenR * 2 - turnGap,
    BOARD_TYPE.turn,
    BOARD_TYPE.turnMin,
  );
  ctx.font = `700 ${turnSize}px ${theme.fonts.display}`;
  const turnW = Math.min(measuredTurn, s - 160 - tokenR * 2 - turnGap);
  const startX = cx - (tokenR * 2 + turnGap + turnW) / 2;
  drawPlayerToken(ctx, startX + tokenR, y + 148, tokenR, currentToken, false);
  ctx.fillStyle = p.textPrimary;
  ctx.textAlign = "left";
  ctx.fillText(turnText, startX + tokenR * 2 + turnGap, y + 148 + 1);
  ctx.textAlign = "center";

  // Brand plate.
  drawBrandPlate(ctx, theme, cx, y + 372, { live: true });

  // Dice + roll total.
  const diceSize = 112;
  const diceGap = 26;
  const diceTop = y + 492;
  if (state.lastRoll) {
    const count = state.lastRoll.speedDie ? 3 : 2;
    const totalW = count * diceSize + (count - 1) * diceGap;
    const startDiceX = cx - totalW / 2;
    drawDieFace(ctx, startDiceX, diceTop, diceSize, state.lastRoll.die1, theme);
    drawDieFace(ctx, startDiceX + diceSize + diceGap, diceTop, diceSize, state.lastRoll.die2, theme);
    if (state.lastRoll.speedDie) {
      drawSpeedDieFace(ctx, startDiceX + 2 * (diceSize + diceGap), diceTop, diceSize, state.lastRoll.speedDie, theme);
    }

    const label = state.lastRoll.isTriple
      ? "TRIPLE!"
      : state.lastRoll.isDoubles
        ? "DOUBLES"
        : "ROLLED";
    const value = String(state.lastRoll.total);
    const labelSize = BOARD_TYPE.rollLabel;
    const valueSize = BOARD_TYPE.rollTotal;
    ctx.font = `700 ${labelSize}px ${theme.fonts.sansBold}`;
    const labelW = ctx.measureText(label).width;
    ctx.font = `700 ${valueSize}px ${theme.fonts.monoBold}`;
    const valueW = ctx.measureText(value).width;
    const gap = 14;
    const rollY = diceTop + diceSize + 46;
    const rollStart = cx - (labelW + gap + valueW) / 2;
    ctx.textAlign = "left";
    ctx.fillStyle = state.lastRoll.isTriple || state.lastRoll.isDoubles ? p.centerAccent : p.textSecondary;
    ctx.font = `700 ${labelSize}px ${theme.fonts.sansBold}`;
    ctx.fillText(label, rollStart, rollY);
    ctx.fillStyle = p.textPrimary;
    ctx.font = `700 ${valueSize}px ${theme.fonts.monoBold}`;
    ctx.fillText(value, rollStart + labelW + gap, rollY - 4);
    ctx.textAlign = "center";
  } else {
    ctx.fillStyle = p.centerAccent;
    ctx.font = `700 36px ${theme.fonts.display}`;
    ctx.fillText("ROLL TO START", cx, diceTop + 56);
  }

  // Thin economy footer line (time-dependent, like the old HUD).
  ctx.fillStyle = p.textSecondary;
  ctx.font = `600 ${BOARD_TYPE.economy}px ${theme.fonts.sansSemiBold}`;
  ctx.fillText(economyLine(state, nowMs), cx, y + 1004);

  ctx.restore();
}

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------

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
  const p = theme.palette;
  ctx.fillStyle = p.outerBg;
  ctx.fillRect(0, 0, BOARD_CANVAS_SIZE, BOARD_CANVAS_SIZE);

  ctx.fillStyle = p.frameBorder;
  roundedRectPath(
    ctx,
    BOARD_MARGIN - 8,
    BOARD_MARGIN - 8,
    BOARD_CANVAS_SIZE - 2 * BOARD_MARGIN + 16,
    BOARD_CANVAS_SIZE - 2 * BOARD_MARGIN + 16,
    theme.id === "modern" ? 16 : 2,
  );
  ctx.fill();

  // Player / owner lookup + tokens grouped by board position.
  const ownerMap = new Map<string, OwnerInfo>();
  const tokensByPosition = new Map<number, Array<{ idx: number; isActive: boolean; token: PlayerTokenStyle }>>();
  if (state) {
    state.players.forEach((player, idx) => {
      const token = theme.tokens[idx % theme.tokens.length]!;
      ownerMap.set(player.id, { style: token, name: player.name, seat: token.index + 1 });
      if (player.bankrupt) return;
      const list = tokensByPosition.get(player.position) ?? [];
      list.push({ idx, isActive: idx === state.currentPlayerIndex, token });
      tokensByPosition.set(player.position, list);
    });
  }

  drawCenterCourt(ctx, theme, state, nowMs);

  for (const space of BOARD_SPACES) {
    const geom = getTileGeometry(space.position);
    const tokenCount = tokensByPosition.get(space.position)?.length ?? 0;
    if (geom.side === "corner") {
      drawCornerTile(ctx, space, geom, theme);
    } else if (space.kind === "company") {
      const ownerId = state?.properties[space.position]?.ownerId;
      const owner = ownerId ? ownerMap.get(ownerId) : undefined;
      drawCompanyTile(ctx, space, geom, theme, state, owner, tokenCount);
    } else if (space.kind === "chance" || space.kind === "tax") {
      drawSpecialTile(ctx, space, geom, theme, tokenCount);
    }
  }

  if (theme.useGrain) {
    drawParchmentGrain(
      ctx,
      BOARD_MARGIN,
      BOARD_MARGIN,
      BOARD_CANVAS_SIZE - 2 * BOARD_MARGIN,
      BOARD_CANVAS_SIZE - 2 * BOARD_MARGIN,
      theme,
      99,
      1200,
    );
  }

  for (const [position, entries] of tokensByPosition) {
    const geom = getTileGeometry(position);
    const anchors = getTokenAnchors(geom, entries.length);
    const r = getTokenDiameter(entries.length) / 2;
    entries.forEach((entry, i) => {
      const anchor = anchors[i]!;
      drawPlayerToken(ctx, anchor.x, anchor.y, r, entry.token, entry.isActive, p.activeGlow);
    });
  }
}

/**
 * Renders either a blank base board template (`state` omitted) or a live GameState board as PNG.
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
 *  - A bold glowing spotlight frame around the target tile (`destinationPosition` or `spotlightPosition`)
 *  - A crisp directional arrow pointing at the tile
 *  - The zoomed-in landing card / spotlight card composited over the center court
 *
 * `options.destinationPosition` lets a drawn movement Chance card highlight the destination
 * tile while the Chance card itself stays in the center overlay. Existing callers keep the
 * original signature.
 */
export async function renderBoardSpotlightPng(
  themeOrId: BoardTheme | BoardThemeId,
  state: GameState,
  spotlightPosition: number,
  options?: {
    nowMs?: number;
    chanceCardId?: ChanceCardId;
    overlayCard?: boolean;
    destinationPosition?: number;
  },
): Promise<Buffer> {
  const { theme, canvas, ctx } = createBoardSurface(themeOrId);
  // Draw the board straight onto the final canvas: no base PNG encode/decode/redraw.
  drawBoardInto(ctx, theme, state, options?.nowMs);

  const space = BOARD_SPACES[spotlightPosition]!;
  const highlightPosition = options?.destinationPosition ?? spotlightPosition;
  const highlightSpace = getSpace(highlightPosition);
  const geom = getTileGeometry(spotlightPosition);
  const highlightGeom = getTileGeometry(highlightPosition);
  const { x, y, w, h } = highlightGeom.rect;
  const targetCx = x + w / 2;
  const targetCy = y + h / 2;
  const centerCx = BOARD_CANVAS_SIZE / 2;
  const centerCy = BOARD_CANVAS_SIZE / 2;
  const p = theme.palette;

  // Soft dim scrim over center court only (keeps outer board crisp & readable).
  ctx.save();
  ctx.fillStyle = withAlpha(p.outerBg, theme.id === "modern" ? 0.5 : 0.34);
  ctx.fillRect(CENTER_ORIGIN, CENTER_ORIGIN, CENTER_SIZE, CENTER_SIZE);
  ctx.restore();

  // Optional center card overlay (company slip or space/chance/casino/tax/go/jail card).
  const shouldOverlay =
    options?.overlayCard ?? !(highlightSpace.kind === "jail" && !state.players[state.currentPlayerIndex]?.inJail);
  let arrowStartX = centerCx;
  let arrowStartY = centerCy;

  if (shouldOverlay) {
    const isCompany = space.kind === "company";
    const cardCanvas = createCanvas(
      isCompany ? SPOTLIGHT_CARD_WIDTH : SPACE_CARD_WIDTH,
      isCompany ? SPOTLIGHT_CARD_HEIGHT : SPACE_CARD_HEIGHT,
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

    const maxW = CENTER_SIZE - 40; // 1084
    const maxH = CENTER_SIZE - 40;
    const scale = Math.min(maxW / cardCanvas.width, maxH / cardCanvas.height);
    const drawW = Math.round(cardCanvas.width * scale);
    const drawH = Math.round(cardCanvas.height * scale);
    const drawX = Math.round(centerCx - drawW / 2);
    const drawY = Math.round(centerCy - drawH / 2);

    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
    ctx.shadowBlur = 34;
    ctx.shadowOffsetY = 14;
    roundedRectPath(ctx, drawX - 6, drawY - 6, drawW + 12, drawH + 12, theme.id === "modern" ? 26 : 8);
    ctx.fillStyle = p.frameBorder;
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.drawImage(cardCanvas, drawX, drawY, drawW, drawH);
    ctx.restore();

    // Start the pointer arrow from the edge of the center card closest to the target tile.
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

  // Stop the arrow cleanly at the target tile's outer border.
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

  if (!shouldOverlay) {
    const maxLen = 210;
    const rawLen = Math.hypot(stopX - arrowStartX, stopY - arrowStartY);
    if (rawLen > maxLen) {
      arrowStartX = stopX - ux * maxLen;
      arrowStartY = stopY - uy * maxLen;
    }
  }
  const highlightColor = p.signal;

  // Directional arrow.
  const arrowDist = Math.hypot(stopX - arrowStartX, stopY - arrowStartY);
  if (arrowDist > 8) {
    ctx.save();
    if (arrowDist > 34) {
      ctx.strokeStyle = KEYLINE_WHITE;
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

    const headLen = Math.min(42, Math.max(26, arrowDist + 16));
    const headW = 28;
    const perpX = -uy;
    const perpY = ux;
    ctx.fillStyle = highlightColor;
    ctx.strokeStyle = KEYLINE_WHITE;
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

  // Glowing spotlight frame around the target square.
  ctx.save();
  roundedRectPath(ctx, x - 5, y - 5, w + 10, h + 10, theme.id === "modern" ? 12 : 4);
  ctx.strokeStyle = KEYLINE_WHITE;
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
