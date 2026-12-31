import type { SKRSContext2D } from "@napi-rs/canvas";
import { drawParchmentGrain, roundedRectPath } from "./drawHelpers.js";
import { KEYLINE_INK } from "./tokens.js";
import { withAlpha } from "./tokens.js";
import type { BoardTheme } from "./themes.js";

/** Shared paper "certificate" shell used by the deed, spotlight slip, and space cards. */
export const PAPER_BORDER_INSET = 8;

/**
 * Fills the whole canvas with the certificate paper, adds the theme's border (ink rule,
 * vintage double rule) and optional parchment grain. Reading surfaces are paper in BOTH
 * themes; the table (board) stays dark/parchment.
 */
export function drawPaperShell(
  ctx: SKRSContext2D,
  theme: BoardTheme,
  width: number,
  height: number,
  options: { seed?: number; grainDensity?: number; radius?: number } = {},
): void {
  const p = theme.palette;
  ctx.save();
  ctx.fillStyle = p.paper;
  ctx.fillRect(0, 0, width, height);
  if (theme.useGrain) {
    drawParchmentGrain(ctx, 0, 0, width, height, theme, options.seed ?? 700, options.grainDensity ?? 1100);
  }

  const inset = PAPER_BORDER_INSET;
  const rad = options.radius ?? (theme.id === "modern" ? 16 : 4);
  roundedRectPath(ctx, inset, inset, width - inset * 2, height - inset * 2, rad);
  ctx.lineWidth = theme.doubleRules ? 5 : 3;
  ctx.strokeStyle = p.paperInk;
  ctx.stroke();

  if (theme.doubleRules) {
    roundedRectPath(ctx, inset + 7, inset + 7, width - (inset + 7) * 2, height - (inset + 7) * 2, 2);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = p.paperRule;
    ctx.stroke();
  }
  ctx.restore();
}

/** Horizontal paper divider line. */
export function drawPaperDivider(
  ctx: SKRSContext2D,
  theme: BoardTheme,
  x1: number,
  x2: number,
  y: number,
  width = 2,
): void {
  ctx.save();
  ctx.strokeStyle = theme.palette.paperRule;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x1, y);
  ctx.lineTo(x2, y);
  ctx.stroke();
  ctx.restore();
}

export interface FittedTextOptions {
  fontAlias: string;
  maxSize: number;
  minSize: number;
  maxWidth: number;
  color: string;
  weight?: number;
  align?: SKRSContext2D["textAlign"];
  baseline?: SKRSContext2D["textBaseline"];
}

/**
 * Draws a single line of text, shrinking the font size until it fits `maxWidth`.
 * Returns the chosen size. Uses the bundled fonts registered by `ensureFontsRegistered`.
 */
export function drawFittedText(
  ctx: SKRSContext2D,
  text: string,
  x: number,
  y: number,
  options: FittedTextOptions,
): number {
  const weight = options.weight ?? 700;
  let size = options.maxSize;
  ctx.font = `${weight} ${size}px ${options.fontAlias}`;
  while (size > options.minSize && ctx.measureText(text).width > options.maxWidth) {
    size -= 1;
    ctx.font = `${weight} ${size}px ${options.fontAlias}`;
  }
  ctx.fillStyle = options.color;
  ctx.textAlign = options.align ?? "center";
  ctx.textBaseline = options.baseline ?? "middle";
  ctx.fillText(text, x, y);
  return size;
}

/** Measures text width with a bundled font alias. */
export function measureTextWidth(
  ctx: SKRSContext2D,
  text: string,
  fontAlias: string,
  size: number,
  weight = 700,
): number {
  ctx.save();
  ctx.font = `${weight} ${size}px ${fontAlias}`;
  const width = ctx.measureText(text).width;
  ctx.restore();
  return width;
}

/**
 * Draws a small uppercase tag pill ("CURRENT", "NEXT", ...). Returns its measured width.
 * When `filled` is false the pill is an outline in paper ink (used on the "NEXT" row).
 */
export function drawTagPill(
  ctx: SKRSContext2D,
  text: string,
  x: number,
  cy: number,
  theme: BoardTheme,
  options: { filled?: boolean; align?: "left" | "center"; fontSize?: number } = {},
): number {
  const p = theme.palette;
  const filled = options.filled ?? true;
  const fontSize = options.fontSize ?? 14;
  ctx.save();
  ctx.font = `700 ${fontSize}px ${theme.fonts.sansBold}`;
  const textW = ctx.measureText(text).width;
  const padX = 10;
  const w = Math.ceil(textW + padX * 2);
  const h = Math.ceil(fontSize + 12);
  const left = options.align === "center" ? x - w / 2 : x;
  roundedRectPath(ctx, left, cy - h / 2, w, h, h / 2);
  if (filled) {
    ctx.fillStyle = p.tagBg;
    ctx.fill();
    ctx.fillStyle = p.tagText;
  } else {
    ctx.fillStyle = p.paper;
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = p.paperInk;
    ctx.stroke();
    ctx.fillStyle = p.paperInk;
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, left + w / 2, cy + 1);
  ctx.restore();
  return w;
}

/** Soft tinted block with a hairline paper rule (stat cells, detail panels). */
export function drawTintedCell(
  ctx: SKRSContext2D,
  theme: BoardTheme,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
  radius?: number,
  stroke?: string,
): void {
  roundedRectPath(ctx, x, y, w, h, radius ?? (theme.id === "modern" ? 8 : 3));
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = stroke ?? theme.palette.paperRule;
  ctx.stroke();
}

/** Soft tint helper for semantic accents on paper (kept low enough to preserve text contrast). */
export function paperTint(theme: BoardTheme, accent: string, strength = 0.1): string {
  return withAlpha(accent, strength);
}

/** Small edition footer used by cards. */
export function drawEditionFooter(
  ctx: SKRSContext2D,
  theme: BoardTheme,
  cx: number,
  y: number,
): void {
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = theme.palette.paperMuted;
  ctx.font = `700 12px ${theme.fonts.sansBold}`;
  ctx.fillText(`MONOPOLYMON · ${theme.displayName.toUpperCase()} EDITION`, cx, y);
  ctx.restore();
}

/** Shared paper rule colour for outlines that need a hard keyline on paper. */
export const PAPER_KEYLINE = KEYLINE_INK;
