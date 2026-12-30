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
  drawParchmentGrain,
  drawSpeedDieFace,
  drawWrappedText,
  roundedRectPath,
} from "./drawHelpers.js";
import { ensureFontsRegistered } from "./fonts.js";
import { encodePng } from "./png.js";
import { getBoardTheme, type BoardTheme, type BoardThemeId } from "./themes.js";

export const SPACE_CARD_WIDTH = 560;
export const SPACE_CARD_HEIGHT = 460;

/**
 * Renders a crisp wide banner PNG showing the player's dice roll (+ Speed Die if active).
 * Used as Embed 1 image when sending a fresh Roll message.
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
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = theme.palette.outerBg;
  ctx.fillRect(0, 0, W, H);

  roundedRectPath(ctx, 14, 14, W - 28, H - 28, theme.id === "modern" ? 20 : 6);
  ctx.fillStyle = theme.palette.tileBg;
  ctx.fill();
  ctx.lineWidth = theme.doubleRules ? 4 : 2.5;
  ctx.strokeStyle = theme.palette.tileBorder;
  ctx.stroke();

  if (theme.useGrain) {
    ctx.save();
    roundedRectPath(ctx, 14, 14, W - 28, H - 28, 6);
    ctx.clip();
    drawParchmentGrain(ctx, 14, 14, W - 28, H - 28, 321, 700);
    ctx.restore();
  }

  const diceSize = 112;
  const gap = 24;
  const count = roll.speedDie ? 3 : 2;
  const diceTotalW = count * diceSize + (count - 1) * gap;
  const startX = 48;
  const dy = (H - diceSize) / 2;

  drawDieFace(ctx, startX, dy, diceSize, roll.die1, theme);
  drawDieFace(ctx, startX + diceSize + gap, dy, diceSize, roll.die2, theme);
  if (roll.speedDie) {
    drawSpeedDieFace(ctx, startX + 2 * (diceSize + gap), dy, diceSize, roll.speedDie, theme);
  }

  const textX = startX + diceTotalW + 34;
  const textW = W - textX - 28;
  const textCx = textX + textW / 2;

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (rollerName) {
    ctx.fillStyle = theme.palette.textSecondary;
    ctx.font = `bold 18px ${theme.fonts.display}`;
    ctx.fillText(rollerName.toUpperCase(), textCx, H / 2 - 42);
  }

  ctx.fillStyle = theme.palette.textPrimary;
  ctx.font = `900 58px ${theme.fonts.mono}`;
  ctx.fillText(String(roll.total), textCx, H / 2 + 8);

  const badge = roll.isTriple
    ? "TRIPLE!"
    : roll.isDoubles
      ? "DOUBLES!"
      : roll.speedDie === "bus"
        ? "BUS CHOICE"
        : roll.speedDie === "m1"
          ? "MR. MONOPOLY"
          : "TOTAL";
  ctx.fillStyle =
    roll.isTriple || roll.isDoubles ? theme.palette.goColor : theme.palette.chanceColor;
  ctx.font = `bold 16px ${theme.fonts.display}`;
  ctx.fillText(badge, textCx, H / 2 + 56);

  return encodePng(canvas);
}

/**
 * Renders a bespoke PNG card for ANY of the 40 board spaces (companies delegate to `renderDeedCardPng`,
 * corners/tax/chance render dedicated themed artwork cards).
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
 * Kept raster-only so `renderBoardSpotlightPng` can composite it without a PNG round-trip.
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

  ctx.fillStyle = theme.palette.outerBg;
  ctx.fillRect(0, 0, W, H);

  const pad = 20;
  const rad = theme.id === "modern" ? 22 : 6;
  roundedRectPath(ctx, pad, pad, W - pad * 2, H - pad * 2, rad);
  ctx.fillStyle = theme.palette.tileBg;
  ctx.fill();

  if (theme.useGrain) {
    ctx.save();
    roundedRectPath(ctx, pad, pad, W - pad * 2, H - pad * 2, rad);
    ctx.clip();
    drawParchmentGrain(ctx, pad, pad, W - pad * 2, H - pad * 2, 500 + position, 900);
    ctx.restore();
  }

  const accent =
    space.kind === "go"
      ? theme.palette.goColor
      : space.kind === "jail"
        ? theme.palette.jailColor
        : space.kind === "casino"
          ? theme.palette.casinoColor
          : space.kind === "chance"
            ? theme.palette.chanceColor
            : theme.palette.taxColor;

  ctx.lineWidth = theme.doubleRules ? 5 : 3;
  ctx.strokeStyle = accent;
  roundedRectPath(ctx, pad, pad, W - pad * 2, H - pad * 2, rad);
  ctx.stroke();

  if (theme.doubleRules) {
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = theme.palette.innerFrameBorder;
    ctx.strokeRect(pad + 10, pad + 10, W - (pad + 10) * 2, H - (pad + 10) * 2);
  }

  const cx = W / 2;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // Position pill top-right
  roundedRectPath(ctx, W - pad - 88, pad + 18, 68, 30, theme.id === "modern" ? 15 : 3);
  ctx.fillStyle = theme.palette.priceBg;
  ctx.fill();
  ctx.fillStyle = theme.palette.textPrimary;
  ctx.font = `bold 15px ${theme.fonts.mono}`;
  ctx.fillText(`#${space.position}`, W - pad - 54, pad + 34);

  if (space.kind === "go") {
    ctx.fillStyle = accent;
    ctx.font = `900 108px ${theme.fonts.display}`;
    ctx.fillText("GO", cx, 148);

    ctx.strokeStyle = accent;
    ctx.lineWidth = 10;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(cx + 92, 232);
    ctx.lineTo(cx - 92, 232);
    ctx.lineTo(cx - 56, 204);
    ctx.moveTo(cx - 92, 232);
    ctx.lineTo(cx - 56, 260);
    ctx.stroke();

    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `bold 24px ${theme.fonts.display}`;
    ctx.fillText("COLLECT $2,000 SALARY", cx, 316);
    ctx.fillStyle = theme.palette.textSecondary;
    ctx.font = `bold 18px ${theme.fonts.sans}`;
    ctx.fillText("+$1,000 bonus when landing exactly on GO!", cx, 358);
  } else if (space.kind === "jail") {
    const cs = 156;
    const cx0 = cx - cs / 2;
    const cy0 = 70;
    ctx.fillStyle = theme.id === "modern" ? "rgba(251, 146, 60, 0.2)" : "#D4B895";
    ctx.strokeStyle = accent;
    ctx.lineWidth = 5;
    roundedRectPath(ctx, cx0, cy0, cs, cs, theme.id === "modern" ? 14 : 4);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = theme.id === "modern" ? "#FDBA74" : "#3A2C21";
    ctx.lineWidth = 6;
    for (let i = 1; i <= 4; i++) {
      const bx = cx0 + (cs / 5) * i;
      ctx.beginPath();
      ctx.moveTo(bx, cy0 + 8);
      ctx.lineTo(bx, cy0 + cs - 8);
      ctx.stroke();
    }

    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `900 44px ${theme.fonts.display}`;
    ctx.fillText("JAIL", cx, 286);
    ctx.fillStyle = theme.palette.textSecondary;
    ctx.font = `bold 18px ${theme.fonts.sans}`;
    drawWrappedText(
      ctx,
      "Just visiting if you rolled here. Jailed owners collect $0 rent.",
      cx,
      348,
      W - 110,
      26,
    );
  } else if (space.kind === "casino") {
    ctx.beginPath();
    ctx.arc(cx, 146, 78, 0, Math.PI * 2);
    ctx.fillStyle = theme.id === "modern" ? "rgba(192, 132, 252, 0.22)" : "rgba(107, 33, 168, 0.14)";
    ctx.fill();
    ctx.lineWidth = 8;
    ctx.strokeStyle = accent;
    ctx.setLineDash([20, 12]);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = accent;
    ctx.font = `900 46px ${theme.fonts.display}`;
    ctx.fillText("777", cx, 148);

    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `900 44px ${theme.fonts.display}`;
    ctx.fillText("CASINO", cx, 276);

    const pot = options?.state?.casinoJackpot ?? 0;
    ctx.fillStyle = accent;
    ctx.font = `bold 20px ${theme.fonts.mono}`;
    ctx.fillText(`JACKPOT: $${pot.toLocaleString()}`, cx, 326);
    ctx.fillStyle = theme.palette.textSecondary;
    ctx.font = `bold 17px ${theme.fonts.sans}`;
    ctx.fillText("$1,000 bet · Pick 1–3# (6× / 3× / 2×) · 1-in-20 jackpot", cx, 368);
  } else if (space.kind === "go_to_jail") {
    ctx.beginPath();
    ctx.arc(cx, 148, 74, 0, Math.PI * 2);
    ctx.fillStyle = theme.id === "modern" ? "rgba(251, 113, 133, 0.24)" : "rgba(153, 27, 27, 0.16)";
    ctx.fill();
    ctx.lineWidth = 7;
    ctx.strokeStyle = accent;
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.font = `900 84px ${theme.fonts.display}`;
    ctx.fillText("!", cx, 150);

    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `900 42px ${theme.fonts.display}`;
    ctx.fillText("GO TO JAIL", cx, 278);
    ctx.fillStyle = theme.palette.textSecondary;
    ctx.font = `bold 18px ${theme.fonts.sans}`;
    drawWrappedText(ctx, "Move straight to Jail (#10). Do not collect GO salary.", cx, 342, W - 110, 26);
  } else if (space.kind === "tax") {
    ctx.fillStyle = accent;
    ctx.font = `900 32px ${theme.fonts.display}`;
    ctx.fillText("MANDATORY TAX", cx, 112);

    ctx.fillStyle = theme.palette.textPrimary;
    ctx.font = `900 48px ${theme.fonts.display}`;
    ctx.fillText(space.name.toUpperCase(), cx, 192);

    roundedRectPath(ctx, cx - 130, 248, 260, 74, theme.id === "modern" ? 16 : 4);
    ctx.fillStyle = theme.palette.priceBg;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = accent;
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.font = `900 40px ${theme.fonts.mono}`;
    ctx.fillText(`PAY $${space.amount.toLocaleString()}`, cx, 286);

    ctx.fillStyle = theme.palette.textSecondary;
    ctx.font = `bold 16px ${theme.fonts.sans}`;
    ctx.fillText("Paid directly to the Bank.", cx, 368);
  } else if (space.kind === "chance") {
    const card = options?.chanceCardId ? CHANCE_CARDS[options.chanceCardId] : undefined;
    if (card) {
      ctx.fillStyle = accent;
      ctx.font = `900 22px ${theme.fonts.display}`;
      ctx.fillText("CHANCE CARD DRAWN", cx, 94);

      ctx.fillStyle = theme.palette.textPrimary;
      ctx.font = `900 38px ${theme.fonts.display}`;
      drawWrappedText(ctx, card.title, cx, 174, W - 96, 44);

      roundedRectPath(ctx, 56, 238, W - 112, 134, theme.id === "modern" ? 14 : 4);
      ctx.fillStyle = theme.palette.chanceBg;
      ctx.fill();
      ctx.fillStyle = theme.palette.textPrimary;
      ctx.font = `bold 20px ${theme.fonts.sans}`;
      drawWrappedText(ctx, card.description, cx, 305, W - 148, 28);
    } else {
      drawChanceCardGraphic(ctx, cx - 94, 62, 188, 250, theme, "CHANCE", "?");
      ctx.fillStyle = theme.palette.textSecondary;
      ctx.font = `bold 18px ${theme.fonts.sans}`;
      ctx.fillText("Draw the top card from the 20-card Chance deck.", cx, 366);
    }
  }

  ctx.fillStyle = theme.palette.textMuted;
  ctx.font = `bold 12px ${theme.fonts.display}`;
  ctx.fillText(`MONOPOLYMON · ${theme.displayName.toUpperCase()} EDITION`, cx, H - 38);
}
