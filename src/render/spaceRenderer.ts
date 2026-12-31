import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import {
  CHANCE_CARDS,
  getSpace,
  type ChanceCardId,
  type DiceRoll,
  type GameState,
} from "../engine/index.js";
import { renderDeedCardPng } from "./deedRenderer.js";
import {
  drawChanceCardGraphic,
  drawDieFace,
  drawSirenIcon,
  drawSpeedDieFace,
  roundedRectPath,
  wrapTextLines,
} from "./drawHelpers.js";
import {
  drawEditionFooter,
  drawFittedText,
  drawPaperShell,
  drawTintedCell,
} from "./cardKit.js";
import { ensureFontsRegistered } from "./fonts.js";
import { CARD_TYPE, withAlpha } from "./tokens.js";
import {
  chanceCardExtra,
  chanceCardTitle,
  formatMoney,
} from "./labels.js";
import { encodePng } from "./png.js";
import { getBoardTheme, type BoardTheme, type BoardThemeId } from "./themes.js";

export const SPACE_CARD_WIDTH = 560;
export const SPACE_CARD_HEIGHT = 460;

const CARD_META_Y = 44;
const CARD_FOOTER_Y = 428;

/** Meta row: labelled space index on the left, semantic label on the right. */
function drawSpaceMeta(
  ctx: SKRSContext2D,
  theme: BoardTheme,
  position: number,
  label: string,
  accent: string,
): void {
  ctx.save();
  ctx.textBaseline = "middle";
  ctx.fillStyle = theme.palette.paperMuted;
  ctx.textAlign = "left";
  ctx.font = `700 ${CARD_TYPE.spaceMeta}px ${theme.fonts.sansBold}`;
  ctx.fillText(`SPACE #${position}`, 44, CARD_META_Y + 1);

  ctx.fillStyle = accent;
  ctx.textAlign = "right";
  ctx.fillText(label, SPACE_CARD_WIDTH - 44, CARD_META_Y + 1);
  ctx.restore();
}

/** Draws centered wrapped body copy, shrinking the font until it fits `maxHeight`. */
function drawBodyCopy(
  ctx: SKRSContext2D,
  theme: BoardTheme,
  text: string,
  cx: number,
  cy: number,
  maxWidth: number,
  maxHeight: number,
  options: { maxSize?: number; minSize?: number; color?: string; weight?: number; alias?: string } = {},
): void {
  const maxSize = options.maxSize ?? 23;
  const minSize = options.minSize ?? 16;
  const weight = options.weight ?? 500;
  const alias = options.alias ?? theme.fonts.sansMedium;
  const color = options.color ?? theme.palette.paperInk;
  let size = maxSize;
  let lines: string[] = [];
  for (; size >= minSize; size -= 1) {
    ctx.font = `${weight} ${size}px ${alias}`;
    lines = wrapTextLines(ctx, text, maxWidth);
    if (lines.length * Math.round(size * 1.3) <= maxHeight) break;
  }
  const lineHeight = Math.round(size * 1.3);
  const startY = cy - ((lines.length - 1) * lineHeight) / 2;
  ctx.save();
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `${weight} ${size}px ${alias}`;
  lines.forEach((line, idx) => ctx.fillText(line, cx, startY + idx * lineHeight));
  ctx.restore();
}

/** Draws a horizontal rule row for the Casino rules panel. */
function drawRuleRow(
  ctx: SKRSContext2D,
  theme: BoardTheme,
  label: string,
  value: string,
  x: number,
  cy: number,
  w: number,
): void {
  const p = theme.palette;
  ctx.save();
  ctx.textBaseline = "middle";
  ctx.fillStyle = p.paperMuted;
  ctx.textAlign = "left";
  ctx.font = `600 18px ${theme.fonts.sansSemiBold}`;
  ctx.fillText(label, x, cy + 1);
  ctx.fillStyle = p.paperInk;
  ctx.textAlign = "right";
  ctx.font = `700 19px ${theme.fonts.sansBold}`;
  ctx.fillText(value, x + w, cy + 1);
  ctx.restore();
}

/**
 * Renders a bespoke PNG card for ANY of the 40 board spaces (companies delegate to
 * `renderDeedCardPng`; corners/tax/chance render paper cards sharing one shell).
 */
export function renderSpaceCardPng(
  themeOrId: BoardTheme | BoardThemeId,
  position: number,
  options?: {
    state?: GameState;
    chanceCardId?: ChanceCardId;
  },
): Buffer {
  ensureFontsRegistered();
  const theme = typeof themeOrId === "string" ? getBoardTheme(themeOrId) : themeOrId;
  const space = getSpace(position);

  if (space.kind === "company") {
    return renderDeedCardPng(theme, position, options?.state);
  }

  const canvas = createCanvas(SPACE_CARD_WIDTH, SPACE_CARD_HEIGHT);
  const ctx = canvas.getContext("2d");
  drawSpaceCardInto(ctx, theme, position, options);
  return encodePng(canvas);
}

/**
 * Draws a non-company space card into the supplied 560x460 context.
 * Paper in both themes; raster-only so the board spotlight can composite it without a
 * PNG round-trip.
 */
export function drawSpaceCardInto(
  ctx: SKRSContext2D,
  theme: BoardTheme,
  position: number,
  options?: {
    state?: GameState;
    chanceCardId?: ChanceCardId;
  },
): void {
  const space = getSpace(position);
  if (space.kind === "company") {
    throw new Error(
      `drawSpaceCardInto only renders non-company spaces (position ${position} is a company)`,
    );
  }
  const W = SPACE_CARD_WIDTH;
  const H = SPACE_CARD_HEIGHT;
  const p = theme.palette;
  const cx = W / 2;

  drawPaperShell(ctx, theme, W, H, { seed: 500 + position, grainDensity: 900 });

  if (space.kind === "chance") {
    const accent = p.cardChance;
    drawSpaceMeta(ctx, theme, position, "CHANCE", accent);
    const card = options?.chanceCardId ? CHANCE_CARDS[options.chanceCardId] : undefined;
    if (card) {
      // Title = action; body = only the extra clause.
      drawFittedText(ctx, chanceCardTitle(card.id), cx, 136, {
        fontAlias: theme.fonts.displayBlack,
        weight: 900,
        maxSize: CARD_TYPE.spaceTitle - 2,
        minSize: 28,
        maxWidth: W - 92,
        color: p.paperInk,
      });
      const boxX = 48;
      const boxY = 200;
      const boxW = W - 96;
      const boxH = 156;
      roundedRectPath(ctx, boxX, boxY, boxW, boxH, theme.id === "modern" ? 14 : 4);
      ctx.fillStyle = withAlpha(accent, 0.1);
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = accent;
      ctx.stroke();
      drawBodyCopy(ctx, theme, chanceCardExtra(card.id), cx, boxY + boxH / 2, boxW - 48, boxH - 34, {
        maxSize: 23,
        minSize: 16,
        weight: 500,
        alias: theme.fonts.sansMedium,
        color: p.paperInk,
      });
    } else {
      drawChanceCardGraphic(ctx, cx - 78, 74, 156, 232, theme, "CHANCE", "?");
      drawBodyCopy(
        ctx,
        theme,
        "Draw the top card from the 20-card Chance deck.",
        cx,
        362,
        W - 130,
        64,
        { maxSize: 22, minSize: 17, weight: 500, alias: theme.fonts.sansMedium, color: p.paperInk },
      );
    }
  } else if (space.kind === "casino") {
    const accent = p.cardCasino;
    drawSpaceMeta(ctx, theme, position, "CASINO", accent);

    // 777 chip.
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, 110, 44, 0, Math.PI * 2);
    ctx.fillStyle = withAlpha(accent, 0.1);
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = accent;
    ctx.setLineDash([12, 9]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = accent;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `900 42px ${theme.fonts.displayBlack}`;
    ctx.fillText("777", cx, 112);
    ctx.restore();

    drawFittedText(ctx, "CASINO", cx, 182, {
      fontAlias: theme.fonts.displayBlack,
      weight: 900,
      maxSize: 44,
      minSize: 30,
      maxWidth: W - 100,
      color: p.paperInk,
    });

    const pot = options?.state?.casinoJackpot;
    const jackpotText = pot !== undefined ? `Jackpot ${formatMoney(pot)}` : "Progressive jackpot";
    drawFittedText(ctx, jackpotText, cx, 220, {
      fontAlias: theme.fonts.monoBold,
      weight: 700,
      maxSize: 26,
      minSize: 20,
      maxWidth: W - 100,
      color: accent,
    });

    // Rules panel: three labelled rows (no duplicate jackpot amount).
    const panelX = 48;
    const panelY = 242;
    const panelW = W - 96;
    const panelH = 136;
    drawTintedCell(ctx, theme, panelX, panelY, panelW, panelH, p.paperTint, theme.id === "modern" ? 12 : 3);
    const bet = options?.state?.rules.casinoBetAmount ?? 1000;
    const rules: Array<[string, string]> = [
      ["Bet", formatMoney(bet)],
      ["Pick 1–3 of 1–6", "Match pays 6× / 3× / 2×"],
      ["Jackpot chance", "1 in 20 per bet"],
    ];
    rules.forEach(([label, value], idx) => {
      const rowCy = panelY + 28 + idx * 40;
      drawRuleRow(ctx, theme, label, value, panelX + 18, rowCy, panelW - 36);
      if (idx < rules.length - 1) {
        ctx.save();
        ctx.strokeStyle = p.paperRule;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(panelX + 18, panelY + 28 + idx * 40 + 20);
        ctx.lineTo(panelX + panelW - 18, panelY + 28 + idx * 40 + 20);
        ctx.stroke();
        ctx.restore();
      }
    });
  } else if (space.kind === "go") {
    const accent = p.cardGo;
    drawSpaceMeta(ctx, theme, position, "GO", accent);
    drawFittedText(ctx, "GO", cx, 134, {
      fontAlias: theme.fonts.displayBlack,
      weight: 900,
      maxSize: 92,
      minSize: 60,
      maxWidth: W - 160,
      color: accent,
    });

    const ay = 200;
    ctx.save();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 9;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(cx + 78, ay);
    ctx.lineTo(cx - 78, ay);
    ctx.lineTo(cx - 48, ay - 22);
    ctx.moveTo(cx - 78, ay);
    ctx.lineTo(cx - 48, ay + 22);
    ctx.stroke();
    ctx.restore();

    drawFittedText(ctx, "Collect $2,000 salary", cx, 268, {
      fontAlias: theme.fonts.sansBold,
      weight: 700,
      maxSize: 28,
      minSize: 20,
      maxWidth: W - 100,
      color: p.paperInk,
    });
    drawBodyCopy(
      ctx,
      theme,
      "+$1,000 landing bonus when you land exactly on GO",
      cx,
      322,
      W - 130,
      64,
      { maxSize: 20, minSize: 16, weight: 500, alias: theme.fonts.sansMedium, color: p.paperMuted },
    );
  } else if (space.kind === "jail") {
    const accent = p.cardJail;
    drawSpaceMeta(ctx, theme, position, "JAIL", accent);

    const bx = cx - 64;
    const by = 70;
    const bw = 128;
    const bh = 82;
    ctx.save();
    roundedRectPath(ctx, bx, by, bw, bh, theme.id === "modern" ? 10 : 3);
    ctx.fillStyle = withAlpha(accent, 0.1);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = accent;
    ctx.stroke();
    ctx.lineWidth = 4.5;
    for (let i = 1; i <= 4; i++) {
      const lx = bx + (bw / 5) * i;
      ctx.beginPath();
      ctx.moveTo(lx, by + 8);
      ctx.lineTo(lx, by + bh - 8);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(bx + 8, by + bh / 2);
    ctx.lineTo(bx + bw - 8, by + bh / 2);
    ctx.stroke();
    ctx.restore();

    drawFittedText(ctx, "JAIL", cx, 204, {
      fontAlias: theme.fonts.displayBlack,
      weight: 900,
      maxSize: 48,
      minSize: 32,
      maxWidth: W - 120,
      color: p.paperInk,
    });
    drawBodyCopy(ctx, theme, "Just visiting if you rolled here.", cx, 274, W - 120, 34, {
      maxSize: 22,
      minSize: 17,
      weight: 500,
      alias: theme.fonts.sansMedium,
      color: p.paperInk,
    });
    drawBodyCopy(ctx, theme, "Jailed owners collect $0 rent.", cx, 316, W - 120, 34, {
      maxSize: 22,
      minSize: 17,
      weight: 500,
      alias: theme.fonts.sansMedium,
      color: p.paperMuted,
    });
  } else if (space.kind === "go_to_jail") {
    const accent = p.cardJail;
    drawSpaceMeta(ctx, theme, position, "GO TO JAIL", accent);
    drawSirenIcon(ctx, cx, 124, 98, accent);
    drawFittedText(ctx, "GO TO JAIL", cx, 208, {
      fontAlias: theme.fonts.displayBlack,
      weight: 900,
      maxSize: 46,
      minSize: 30,
      maxWidth: W - 100,
      color: p.paperInk,
    });
    drawBodyCopy(ctx, theme, "Move straight to Jail (#10). Do not collect GO salary.", cx, 300, W - 130, 78, {
      maxSize: 22,
      minSize: 17,
      weight: 500,
      alias: theme.fonts.sansMedium,
      color: p.paperInk,
    });
  } else if (space.kind === "tax") {
    const accent = p.cardTax;
    drawSpaceMeta(ctx, theme, position, "TAX", accent);
    ctx.save();
    ctx.fillStyle = p.paperMuted;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `700 19px ${theme.fonts.sansBold}`;
    ctx.fillText("MANDATORY TAX", cx, 96);
    ctx.restore();

    drawFittedText(ctx, space.name, cx, 150, {
      fontAlias: theme.fonts.displayBlack,
      weight: 900,
      maxSize: 46,
      minSize: 28,
      maxWidth: W - 100,
      color: p.paperInk,
    });

    const pillW = 268;
    const pillH = 78;
    const pillY = 196;
    roundedRectPath(ctx, cx - pillW / 2, pillY, pillW, pillH, theme.id === "modern" ? 16 : 4);
    ctx.fillStyle = p.paperTint;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = accent;
    ctx.stroke();
    drawFittedText(ctx, `Pay ${formatMoney(space.amount)}`, cx, pillY + pillH / 2 + 1, {
      fontAlias: theme.fonts.monoBold,
      weight: 700,
      maxSize: 40,
      minSize: 28,
      maxWidth: pillW - 32,
      color: accent,
    });

    drawBodyCopy(ctx, theme, "Paid directly to the Bank.", cx, 330, W - 120, 34, {
      maxSize: 21,
      minSize: 17,
      weight: 500,
      alias: theme.fonts.sansMedium,
      color: p.paperMuted,
    });
  }

  drawEditionFooter(ctx, theme, cx, CARD_FOOTER_Y);
}

/**
 * Renders a crisp wide banner PNG showing the player's dice roll (+ Speed Die if active).
 * Paper slip in both themes; kept for tests/previews and the asset sheet.
 */
export function renderDiceRollPng(
  themeOrId: BoardTheme | BoardThemeId,
  roll: DiceRoll,
  rollerName?: string,
): Buffer {
  ensureFontsRegistered();
  const theme = typeof themeOrId === "string" ? getBoardTheme(themeOrId) : themeOrId;
  const W = 680;
  const H = 220;
  const p = theme.palette;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");

  drawPaperShell(ctx, theme, W, H, { seed: 321, grainDensity: 700 });

  const diceSize = 112;
  const gap = 24;
  const count = roll.speedDie ? 3 : 2;
  const diceTotalW = count * diceSize + (count - 1) * gap;
  const startX = 44;
  const dy = (H - diceSize) / 2 + 4;

  drawDieFace(ctx, startX, dy, diceSize, roll.die1, theme);
  drawDieFace(ctx, startX + diceSize + gap, dy, diceSize, roll.die2, theme);
  if (roll.speedDie) {
    drawSpeedDieFace(ctx, startX + 2 * (diceSize + gap), dy, diceSize, roll.speedDie, theme);
  }

  const textX = startX + diceTotalW + 28;
  const textW = W - textX - 28;
  const textCx = textX + textW / 2;

  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (rollerName) {
    ctx.fillStyle = p.paperMuted;
    ctx.font = `700 18px ${theme.fonts.sansBold}`;
    ctx.fillText(rollerName.toUpperCase(), textCx, H / 2 - 48);
  }

  ctx.fillStyle = p.paperInk;
  const size = 64;
  ctx.font = `700 ${size}px ${theme.fonts.monoBold}`;
  ctx.fillText(String(roll.total), textCx, H / 2 + 6);

  const badge = roll.isTriple
    ? "TRIPLE!"
    : roll.isDoubles
      ? "DOUBLES!"
      : roll.speedDie === "bus"
        ? "BUS CHOICE"
        : roll.speedDie === "m1"
          ? "MR. MONOPOLY"
          : "TOTAL";
  ctx.fillStyle = roll.isTriple || roll.isDoubles ? p.cardGo : p.cardChance;
  ctx.font = `700 18px ${theme.fonts.sansBold}`;
  ctx.fillText(badge, textCx, H / 2 + 56);
  ctx.restore();

  return encodePng(canvas);
}
