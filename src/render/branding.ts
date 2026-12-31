import { createCanvas } from "@napi-rs/canvas";
import { ensureFontsRegistered } from "./fonts.js";
import { encodePng } from "./png.js";
import { KEYLINE_INK, KEYLINE_WHITE, mixHex, pickInk, THEME_PALETTES, withAlpha } from "./tokens.js";

/**
 * Original, theme-independent brand mark for the bot avatar and README hero.
 *
 * Deep-navy field (circle-crop safe), emerald geometric "M" built from two deed gables
 * with a die-pip diamond ornament, brass keyline ring. No third-party characters, no
 * board silhouette, no typography required. Reproducible on every platform.
 */
export function renderBrandAvatarPng(size = 512): Buffer {
  ensureFontsRegistered();
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext("2d");
  const p = THEME_PALETTES.modern;
  const field = p.bannerBg; // deep navy
  const emerald = p.centerAccent;
  const brass = p.bannerBorder;
  const scale = size / 512;

  ctx.save();
  ctx.scale(scale, scale);

  // Field: full square so Discord's circle crop never shows transparent/white corners.
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, mixHex(field, KEYLINE_WHITE, 0.09));
  grad.addColorStop(0.55, field);
  grad.addColorStop(1, mixHex(field, KEYLINE_INK, 0.55));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // Soft inner glow behind the mark.
  const glow = ctx.createRadialGradient(256, 248, 40, 256, 256, 240);
  glow.addColorStop(0, withAlpha(emerald, 0.14));
  glow.addColorStop(1, withAlpha(emerald, 0));
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(256, 256, 244, 0, Math.PI * 2);
  ctx.fill();

  // Brass keyline ring (sits inside Discord's circular crop).
  ctx.beginPath();
  ctx.arc(256, 256, 232, 0, Math.PI * 2);
  ctx.lineWidth = 9;
  ctx.strokeStyle = brass;
  ctx.stroke();

  // Die-pip / gable diamond ornament above the M.
  const diamondY = 118;
  ctx.save();
  ctx.translate(256, diamondY);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = brass;
  ctx.fillRect(-13, -13, 26, 26);
  ctx.restore();

  // Emerald geometric "M": two deed-gable peaks with a central valley.
  const traceM = (): void => {
    ctx.beginPath();
    ctx.moveTo(138, 372);
    ctx.lineTo(138, 196);
    ctx.lineTo(178, 150);
    ctx.lineTo(256, 242);
    ctx.lineTo(334, 150);
    ctx.lineTo(374, 196);
    ctx.lineTo(374, 372);
    ctx.lineTo(326, 372);
    ctx.lineTo(326, 244);
    ctx.lineTo(256, 320);
    ctx.lineTo(186, 244);
    ctx.lineTo(186, 372);
    ctx.closePath();
  };

  // Subtle low-offset shadow for depth (not a hard offset stamp).
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.5)";
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 8;
  traceM();
  ctx.fillStyle = emerald;
  ctx.fill();
  ctx.restore();

  // Inner highlight line on the gable slopes for a die-bevel feel.
  ctx.save();
  ctx.strokeStyle = withAlpha(KEYLINE_WHITE, 0.22);
  ctx.lineWidth = 5;
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(142, 194);
  ctx.lineTo(178, 155);
  ctx.lineTo(256, 247);
  ctx.lineTo(334, 155);
  ctx.lineTo(370, 194);
  ctx.stroke();
  ctx.restore();

  // Small brass die-pip at the valley of the M (a nod to the tabletop).
  ctx.beginPath();
  ctx.arc(256, 300, 13, 0, Math.PI * 2);
  ctx.fillStyle = brass;
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = withAlpha(field, 0.85);
  ctx.stroke();

  ctx.restore();
  return encodePng(canvas);
}

/** Palette values used by the avatar, exported for tests/system sheet. */
export const BRAND_MARK_COLORS = {
  field: THEME_PALETTES.modern.bannerBg,
  emerald: THEME_PALETTES.modern.centerAccent,
  brass: THEME_PALETTES.modern.bannerBorder,
  inkOnEmerald: pickInk(THEME_PALETTES.modern.centerAccent),
} as const;
