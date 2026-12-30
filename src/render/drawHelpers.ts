import type { SKRSContext2D } from "@napi-rs/canvas";
import { createSeededRng, type PropertyGroupId, type SpeedDieFace } from "../engine/index.js";
import type { BoardTheme, PlayerTokenStyle } from "./themes.js";

/** Draws a rounded rectangle path (falls back to crisp rect when radius <= 0). */
export function roundedRectPath(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  if (rad === 0) {
    ctx.rect(x, y, w, h);
    return;
  }
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

/** Deterministic subtle parchment noise overlay for Vintage theme. */
export function drawParchmentGrain(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  seed = 1337,
  density = 2400,
): void {
  const rng = createSeededRng(seed);
  ctx.save();
  for (let i = 0; i < density; i++) {
    const px = x + rng.next() * w;
    const py = y + rng.next() * h;
    const alpha = 0.015 + rng.next() * 0.035;
    ctx.fillStyle = rng.next() > 0.5 ? `rgba(92, 67, 42, ${alpha})` : `rgba(255, 250, 235, ${alpha})`;
    ctx.fillRect(px, py, 2, 2);
  }
  ctx.restore();
}

/** Draws a subtle crisp dot grid inside the Modern center court. */
export function drawDotGrid(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  step = 36,
): void {
  ctx.save();
  ctx.fillStyle = color;
  for (let gx = x + step / 2; gx < x + w; gx += step) {
    for (let gy = y + step / 2; gy < y + h; gy += step) {
      ctx.beginPath();
      ctx.arc(gx, gy, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** Draws a clean geometric sector emblem inside a badge circle/square (no trademarked scraping). */
export function drawSectorIcon(
  ctx: SKRSContext2D,
  group: PropertyGroupId,
  cx: number,
  cy: number,
  size: number,
  color: string,
): void {
  const r = size / 2;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, size * 0.12);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  switch (group) {
    case "supermarkets": // shopping bag
      ctx.beginPath();
      ctx.rect(-r * 0.65, -r * 0.25, r * 1.3, r * 1.0);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, -r * 0.25, r * 0.36, Math.PI, 0);
      ctx.stroke();
      break;
    case "apparel": // diamond tag / hanger
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.72);
      ctx.lineTo(r * 0.85, r * 0.45);
      ctx.lineTo(-r * 0.85, r * 0.45);
      ctx.closePath();
      ctx.stroke();
      break;
    case "cafes": // coffee cup
      ctx.beginPath();
      ctx.rect(-r * 0.55, -r * 0.3, r * 1.0, r * 0.9);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(r * 0.45, r * 0.12, r * 0.26, -Math.PI / 2, Math.PI / 2);
      ctx.stroke();
      break;
    case "social": // chat bubble
      ctx.beginPath();
      ctx.arc(0, -r * 0.08, r * 0.65, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-r * 0.2, r * 0.45);
      ctx.lineTo(-r * 0.55, r * 0.82);
      ctx.lineTo(r * 0.15, r * 0.5);
      ctx.fill();
      break;
    case "airlines": // sleek jet silhouette
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.82);
      ctx.lineTo(r * 0.2, -r * 0.1);
      ctx.lineTo(r * 0.85, r * 0.22);
      ctx.lineTo(r * 0.2, r * 0.28);
      ctx.lineTo(r * 0.2, r * 0.7);
      ctx.lineTo(r * 0.45, r * 0.85);
      ctx.lineTo(-r * 0.45, r * 0.85);
      ctx.lineTo(-r * 0.2, r * 0.7);
      ctx.lineTo(-r * 0.2, r * 0.28);
      ctx.lineTo(-r * 0.85, r * 0.22);
      ctx.lineTo(-r * 0.2, -r * 0.1);
      ctx.closePath();
      ctx.fill();
      break;
    case "marketplaces": // storefront box
      ctx.beginPath();
      ctx.moveTo(-r * 0.75, -r * 0.2);
      ctx.lineTo(0, -r * 0.72);
      ctx.lineTo(r * 0.75, -r * 0.2);
      ctx.lineTo(r * 0.75, r * 0.68);
      ctx.lineTo(-r * 0.75, r * 0.68);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-r * 0.75, -r * 0.2);
      ctx.lineTo(r * 0.75, -r * 0.2);
      ctx.stroke();
      break;
    case "automotive": // wheel
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.22, 0, Math.PI * 2);
      ctx.fill();
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * r * 0.72, Math.sin(a) * r * 0.72);
        ctx.stroke();
      }
      break;
    case "technology": // microchip
      ctx.beginPath();
      ctx.rect(-r * 0.48, -r * 0.48, r * 0.96, r * 0.96);
      ctx.fill();
      for (const d of [-0.25, 0.25]) {
        ctx.beginPath();
        ctx.moveTo(d * r, -r * 0.48);
        ctx.lineTo(d * r, -r * 0.85);
        ctx.moveTo(d * r, r * 0.48);
        ctx.lineTo(d * r, r * 0.85);
        ctx.moveTo(-r * 0.48, d * r);
        ctx.lineTo(-r * 0.85, d * r);
        ctx.moveTo(r * 0.48, d * r);
        ctx.lineTo(r * 0.85, d * r);
        ctx.stroke();
      }
      break;
    case "finance": // bank card
      ctx.beginPath();
      ctx.rect(-r * 0.82, -r * 0.52, r * 1.64, r * 1.04);
      ctx.stroke();
      ctx.beginPath();
      ctx.fillRect(-r * 0.82, -r * 0.2, r * 1.64, r * 0.24);
      break;
    case "industry": // logistics parcel
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.78);
      ctx.lineTo(r * 0.75, -r * 0.35);
      ctx.lineTo(r * 0.75, r * 0.45);
      ctx.lineTo(0, r * 0.85);
      ctx.lineTo(-r * 0.75, r * 0.45);
      ctx.lineTo(-r * 0.75, -r * 0.35);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.02);
      ctx.lineTo(0, r * 0.85);
      ctx.moveTo(-r * 0.75, -r * 0.35);
      ctx.lineTo(0, -r * 0.02);
      ctx.lineTo(r * 0.75, -r * 0.35);
      ctx.stroke();
      break;
  }

  ctx.restore();
}

/** Draws a crisp branch house sprite (levels 1-4). */
export function drawBranchIcon(
  ctx: SKRSContext2D,
  cx: number,
  cy: number,
  size: number,
  theme: BoardTheme,
): void {
  const s = size;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = theme.palette.branchFill;
  ctx.strokeStyle = theme.palette.branchStroke;
  ctx.lineWidth = Math.max(1.2, s * 0.08);
  ctx.beginPath();
  ctx.rect(-s * 0.36, -s * 0.04, s * 0.72, s * 0.46);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = theme.palette.branchRoof;
  ctx.beginPath();
  ctx.moveTo(0, -s * 0.48);
  ctx.lineTo(s * 0.5, -s * 0.02);
  ctx.lineTo(-s * 0.5, -s * 0.02);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/** Draws a crisp Corporation (level 5) tower/hotel sprite. */
export function drawCorporationIcon(
  ctx: SKRSContext2D,
  cx: number,
  cy: number,
  size: number,
  theme: BoardTheme,
): void {
  const s = size;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = theme.palette.corpFill;
  ctx.strokeStyle = theme.palette.corpStroke;
  ctx.lineWidth = Math.max(1.4, s * 0.07);
  ctx.beginPath();
  ctx.rect(-s * 0.46, -s * 0.32, s * 0.92, s * 0.78);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = theme.palette.corpRoof;
  ctx.beginPath();
  ctx.moveTo(-s * 0.52, -s * 0.32);
  ctx.lineTo(0, -s * 0.58);
  ctx.lineTo(s * 0.52, -s * 0.32);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Golden windows
  ctx.fillStyle = "#FEF3C7";
  for (const wx of [-0.24, 0.08]) {
    for (const wy of [-0.14, 0.14]) {
      ctx.fillRect(wx * s, wy * s, s * 0.16, s * 0.14);
    }
  }
  ctx.restore();
}

/** Draws a distinct, colorblind-friendly player token shape. */
export function drawPlayerToken(
  ctx: SKRSContext2D,
  cx: number,
  cy: number,
  radius: number,
  token: PlayerTokenStyle,
  isActive = false,
): void {
  ctx.save();
  ctx.translate(cx, cy);

  if (isActive) {
    ctx.beginPath();
    ctx.arc(0, 0, radius + 5, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255,255,255,0.28)";
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = token.stroke;
    ctx.stroke();
  }

  ctx.shadowColor = "rgba(0,0,0,0.45)";
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 2;

  ctx.fillStyle = token.fill;
  ctx.strokeStyle = token.stroke;
  ctx.lineWidth = Math.max(2, radius * 0.16);

  ctx.beginPath();
  switch (token.shape) {
    case "diamond":
      ctx.moveTo(0, -radius);
      ctx.lineTo(radius * 0.92, 0);
      ctx.lineTo(0, radius);
      ctx.lineTo(-radius * 0.92, 0);
      break;
    case "hex":
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i - Math.PI / 6;
        const px = Math.cos(a) * radius;
        const py = Math.sin(a) * radius;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      break;
    case "shield":
      ctx.moveTo(0, -radius);
      ctx.lineTo(radius * 0.88, -radius * 0.55);
      ctx.lineTo(radius * 0.72, radius * 0.35);
      ctx.lineTo(0, radius);
      ctx.lineTo(-radius * 0.72, radius * 0.35);
      ctx.lineTo(-radius * 0.88, -radius * 0.55);
      break;
    case "crown":
      ctx.moveTo(-radius * 0.88, radius * 0.68);
      ctx.lineTo(-radius * 0.92, -radius * 0.35);
      ctx.lineTo(-radius * 0.38, radius * 0.08);
      ctx.lineTo(0, -radius * 0.88);
      ctx.lineTo(radius * 0.38, radius * 0.08);
      ctx.lineTo(radius * 0.92, -radius * 0.35);
      ctx.lineTo(radius * 0.88, radius * 0.68);
      break;
    case "star":
      for (let i = 0; i < 10; i++) {
        const rad = i % 2 === 0 ? radius * 1.05 : radius * 0.48;
        const a = (Math.PI / 5) * i - Math.PI / 2;
        const px = Math.cos(a) * rad;
        const py = Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      break;
  }
  ctx.closePath();
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.stroke();

  // Inner specular highlight
  ctx.beginPath();
  ctx.arc(0, -radius * 0.12, radius * 0.22, 0, Math.PI * 2);
  ctx.fillStyle = token.accent;
  ctx.fill();
  ctx.restore();
}

const PIP_LAYOUTS: Record<number, ReadonlyArray<readonly [number, number]>> = {
  1: [[0, 0]],
  2: [[-0.5, -0.5], [0.5, 0.5]],
  3: [[-0.5, -0.5], [0, 0], [0.5, 0.5]],
  4: [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]],
  5: [[-0.5, -0.5], [0.5, -0.5], [0, 0], [-0.5, 0.5], [0.5, 0.5]],
  6: [[-0.5, -0.55], [0.5, -0.55], [-0.5, 0], [0.5, 0], [-0.5, 0.55], [0.5, 0.55]],
};

/** Draws a shaded standard 6-sided die face. */
export function drawDieFace(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  size: number,
  value: number,
  theme: BoardTheme,
): void {
  const rad = theme.id === "modern" ? size * 0.2 : size * 0.12;
  ctx.save();
  ctx.shadowColor = theme.palette.shadowColor;
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 3;
  roundedRectPath(ctx, x, y, size, size, rad);
  ctx.fillStyle = theme.palette.dieBg;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.lineWidth = Math.max(2, size * 0.045);
  ctx.strokeStyle = theme.palette.dieBorder;
  ctx.stroke();

  const pips = PIP_LAYOUTS[value] ?? [];
  const pipR = size * 0.1;
  ctx.fillStyle = theme.palette.diePip;
  for (const [px, py] of pips) {
    ctx.beginPath();
    ctx.arc(x + size / 2 + px * size * 0.52, y + size / 2 + py * size * 0.52, pipR, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Draws a Speed Die face (1, 2, 3, BUS, or M1). */
export function drawSpeedDieFace(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  size: number,
  face: SpeedDieFace,
  theme: BoardTheme,
): void {
  const rad = theme.id === "modern" ? size * 0.2 : size * 0.12;
  ctx.save();
  ctx.shadowColor = theme.palette.shadowColor;
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 3;
  roundedRectPath(ctx, x, y, size, size, rad);
  ctx.fillStyle = theme.palette.speedDieBg;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.lineWidth = Math.max(2, size * 0.05);
  ctx.strokeStyle = theme.palette.speedDieBorder;
  ctx.stroke();

  if (face === "1" || face === "2" || face === "3") {
    const pips = PIP_LAYOUTS[Number(face)] ?? [];
    ctx.fillStyle = theme.palette.speedDieText;
    for (const [px, py] of pips) {
      ctx.beginPath();
      ctx.arc(x + size / 2 + px * size * 0.5, y + size / 2 + py * size * 0.5, size * 0.1, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    ctx.fillStyle = theme.palette.speedDieText;
    ctx.font = `bold ${Math.round(size * (face === "bus" ? 0.34 : 0.38))}px ${theme.fonts.display}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(face.toUpperCase(), x + size / 2, y + size / 2 + 1);
  }
  ctx.restore();
}

/** Draws wrapped centered text inside maxWidth with clean line breaks. */
export function drawWrappedText(
  ctx: SKRSContext2D,
  text: string,
  cx: number,
  cy: number,
  maxWidth: number,
  lineHeight: number,
): void {
  const words = text.split(" ");
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);

  const totalH = (lines.length - 1) * lineHeight;
  const startY = cy - totalH / 2;
  lines.forEach((l, idx) => {
    ctx.fillText(l, cx, startY + idx * lineHeight);
  });
}

/** Draws a crisp Chance card illustration/template. */
export function drawChanceCardGraphic(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  theme: BoardTheme,
  title = "CHANCE",
  subtitle = "?",
): void {
  ctx.save();
  ctx.shadowColor = theme.palette.shadowColor;
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 6;
  roundedRectPath(ctx, x, y, w, h, theme.id === "modern" ? 16 : 6);
  ctx.fillStyle = theme.id === "modern" ? "#1E293B" : "#F6E7C8";
  ctx.fill();
  ctx.shadowColor = "transparent";

  ctx.lineWidth = theme.doubleRules ? 5 : 3;
  ctx.strokeStyle = theme.palette.chanceColor;
  ctx.stroke();

  if (theme.doubleRules) {
    roundedRectPath(ctx, x + 12, y + 12, w - 24, h - 24, 2);
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#3A2C21";
    ctx.stroke();
  } else {
    roundedRectPath(ctx, x + 12, y + 12, w - 24, h - 24, 10);
    ctx.fillStyle = "#243047";
    ctx.fill();
  }

  ctx.fillStyle = theme.palette.chanceColor;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `bold ${Math.round(h * 0.42)}px ${theme.fonts.display}`;
  ctx.fillText(subtitle, x + w / 2, y + h * 0.44);

  ctx.fillStyle = theme.palette.textPrimary;
  ctx.font = `bold ${Math.round(h * 0.12)}px ${theme.fonts.display}`;
  ctx.fillText(title, x + w / 2, y + h * 0.8);
  ctx.restore();
}
