/**
 * Generates a crisp 1024x1024 vector-illustrated Discord bot PFP for Monopolymon
 * inspired by cute rounded blue-and-white robot-cat charm and classic Monopoly tycoon flair.
 * Output: assets/branding/bot-pfp.png
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";

const SIZE = 1024;
const CX = SIZE / 2;
const CY = SIZE / 2;

function drawSparkle(ctx: SKRSContext2D, x: number, y: number, r: number, color: string): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.quadraticCurveTo(0, 0, r, 0);
  ctx.quadraticCurveTo(0, 0, 0, r);
  ctx.quadraticCurveTo(0, 0, -r, 0);
  ctx.quadraticCurveTo(0, 0, 0, -r);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawCoin(ctx: SKRSContext2D, x: number, y: number, rx: number, ry: number): void {
  // Coin edge
  ctx.save();
  ctx.fillStyle = "#B45309";
  ctx.strokeStyle = "#451A03";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.ellipse(x, y + 12, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Coin face
  const g = ctx.createLinearGradient(x - rx, y - ry, x + rx, y + ry);
  g.addColorStop(0, "#FEF08A");
  g.addColorStop(0.45, "#FBBF24");
  g.addColorStop(1, "#D97706");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = "rgba(255, 251, 235, 0.65)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(x, y, rx * 0.72, ry * 0.68, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawMiniDie(ctx: SKRSContext2D, x: number, y: number, size: number, rot: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.shadowColor = "rgba(0,0,0,0.45)";
  ctx.shadowBlur = 20;
  ctx.shadowOffsetY = 10;

  const r = size * 0.2;
  const h = size / 2;
  ctx.beginPath();
  ctx.moveTo(-h + r, -h);
  ctx.lineTo(h - r, -h);
  ctx.quadraticCurveTo(h, -h, h, -h + r);
  ctx.lineTo(h, h - r);
  ctx.quadraticCurveTo(h, h, h - r, h);
  ctx.lineTo(-h + r, h);
  ctx.quadraticCurveTo(-h, h, -h, h - r);
  ctx.lineTo(-h, -h + r);
  ctx.quadraticCurveTo(-h, -h, -h + r, -h);
  ctx.closePath();

  const g = ctx.createLinearGradient(-h, -h, h, h);
  g.addColorStop(0, "#EF4444");
  g.addColorStop(0.55, "#DC2626");
  g.addColorStop(1, "#991B1B");
  ctx.fillStyle = g;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.lineWidth = 7;
  ctx.strokeStyle = "#450A0A";
  ctx.stroke();

  // Top glossy sheen
  ctx.fillStyle = "rgba(255,255,255,0.22)";
  ctx.beginPath();
  ctx.ellipse(0, -h * 0.56, h * 0.68, h * 0.24, 0, 0, Math.PI * 2);
  ctx.fill();

  // Golden pips (showing 5!)
  const pips: Array<[number, number]> = [
    [-0.48, -0.48],
    [0.48, -0.48],
    [0, 0],
    [-0.48, 0.48],
    [0.48, 0.48],
  ];
  for (const [px, py] of pips) {
    ctx.beginPath();
    ctx.arc(px * h * 0.9, py * h * 0.9, size * 0.095, 0, Math.PI * 2);
    ctx.fillStyle = "#FEF3C7";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#78350F";
    ctx.stroke();
  }
  ctx.restore();
}

const canvas = createCanvas(SIZE, SIZE);
const ctx = canvas.getContext("2d");

// 1. Deep navy-slate radial background with emerald/gold ambient glow
const bg = ctx.createRadialGradient(CX, CY - 40, 60, CX, CY, 620);
bg.addColorStop(0, "#1E3A5F");
bg.addColorStop(0.55, "#0F223D");
bg.addColorStop(1, "#070D19");
ctx.fillStyle = bg;
ctx.fillRect(0, 0, SIZE, SIZE);

// Concentric decorative avatar rings
ctx.save();
ctx.strokeStyle = "rgba(16, 185, 129, 0.20)";
ctx.lineWidth = 4;
ctx.beginPath();
ctx.arc(CX, CY, 446, 0, Math.PI * 2);
ctx.stroke();

ctx.strokeStyle = "rgba(251, 191, 36, 0.26)";
ctx.lineWidth = 3;
ctx.setLineDash([16, 14]);
ctx.beginPath();
ctx.arc(CX, CY, 412, 0, Math.PI * 2);
ctx.stroke();
ctx.setLineDash([]);

// Soft blue spotlight halo behind mascot
const halo = ctx.createRadialGradient(CX, CY + 20, 40, CX, CY + 20, 340);
halo.addColorStop(0, "rgba(56, 189, 248, 0.30)");
halo.addColorStop(1, "rgba(56, 189, 248, 0)");
ctx.fillStyle = halo;
ctx.beginPath();
ctx.arc(CX, CY + 20, 340, 0, Math.PI * 2);
ctx.fill();
ctx.restore();

// Background sparkles
drawSparkle(ctx, 210, 260, 26, "#FDE68A");
drawSparkle(ctx, 815, 250, 20, "#6EE7B7");
drawSparkle(ctx, 185, 590, 16, "#BAE6FD");
drawSparkle(ctx, 845, 555, 28, "#FDE68A");
drawSparkle(ctx, 300, 180, 14, "#FDE68A");
drawSparkle(ctx, 745, 175, 15, "#BAE6FD");

// Subtle rounded shoulder bust (tuxedo torso blending smoothly for circular crop)
ctx.save();
ctx.beginPath();
ctx.ellipse(CX, 905, 225, 225, 0, Math.PI, Math.PI * 2);
ctx.lineTo(CX + 225, 1024);
ctx.lineTo(CX - 225, 1024);
ctx.closePath();
const bodyGrad = ctx.createLinearGradient(CX, 690, CX, 1000);
bodyGrad.addColorStop(0, "#1E293B");
bodyGrad.addColorStop(1, "#0B1120");
ctx.fillStyle = bodyGrad;
ctx.fill();
ctx.clip();

// Crisp white dress-shirt V-front
ctx.fillStyle = "#F8FAFC";
ctx.strokeStyle = "#0F172A";
ctx.lineWidth = 8;
ctx.beginPath();
ctx.moveTo(CX - 118, 700);
ctx.lineTo(CX + 118, 700);
ctx.lineTo(CX + 62, 1024);
ctx.lineTo(CX - 62, 1024);
ctx.closePath();
ctx.fill();
ctx.stroke();

// Dapper blue-lined shoulders
ctx.fillStyle = "#0F172A";
ctx.beginPath();
ctx.moveTo(CX - 170, 710);
ctx.lineTo(CX - 102, 710);
ctx.lineTo(CX - 150, 900);
ctx.closePath();
ctx.fill();
ctx.beginPath();
ctx.moveTo(CX + 170, 710);
ctx.lineTo(CX + 102, 710);
ctx.lineTo(CX + 150, 900);
ctx.closePath();
ctx.fill();

// Sleek tuxedo lapels
ctx.fillStyle = "#0F172A";
ctx.strokeStyle = "#334155";
ctx.lineWidth = 5;
for (const side of [-1, 1]) {
  ctx.beginPath();
  ctx.moveTo(CX + side * 124, 712);
  ctx.lineTo(CX + side * 38, 868);
  ctx.lineTo(CX + side * 98, 922);
  ctx.lineTo(CX + side * 158, 780);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

// Golden tuxedo buttons
for (const by of [870, 922]) {
  ctx.beginPath();
  ctx.arc(CX, by, 10, 0, Math.PI * 2);
  ctx.fillStyle = "#FBBF24";
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#78350F";
  ctx.stroke();
}
ctx.restore();

// Outer outline of rounded shoulder bust
ctx.save();
ctx.strokeStyle = "#082F49";
ctx.lineWidth = 10;
ctx.beginPath();
ctx.ellipse(CX, 905, 225, 225, 0, Math.PI, Math.PI * 2);
ctx.stroke();
ctx.restore();

// 2. Cute tiny ears peeking behind head (original robot-cat nod)
for (const side of [-1, 1]) {
  ctx.save();
  ctx.translate(CX + side * 165, 345);
  ctx.rotate(side * 0.42);
  ctx.fillStyle = "#0EA5E9";
  ctx.strokeStyle = "#082F49";
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.ellipse(0, 0, 48, 56, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#BAE6FD";
  ctx.beginPath();
  ctx.ellipse(0, 6, 25, 30, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// 3. Round glossy blue head
ctx.save();
ctx.shadowColor = "rgba(0,0,0,0.45)";
ctx.shadowBlur = 28;
ctx.shadowOffsetY = 12;
const headGrad = ctx.createRadialGradient(CX - 70, 390, 40, CX, 515, 255);
headGrad.addColorStop(0, "#38BDF8");
headGrad.addColorStop(0.5, "#0284C7");
headGrad.addColorStop(1, "#075985");
ctx.fillStyle = headGrad;
ctx.strokeStyle = "#082F49";
ctx.lineWidth = 11;
ctx.beginPath();
ctx.ellipse(CX, 520, 232, 212, 0, 0, Math.PI * 2);
ctx.fill();
ctx.shadowColor = "transparent";
ctx.stroke();

// Soft rim highlight on blue forehead
ctx.strokeStyle = "rgba(224, 242, 254, 0.36)";
ctx.lineWidth = 10;
ctx.lineCap = "round";
ctx.beginPath();
ctx.arc(CX, 515, 210, Math.PI * 1.16, Math.PI * 1.52);
ctx.stroke();

// 4. White rounded face mask
const faceGrad = ctx.createRadialGradient(CX, 505, 30, CX, 555, 200);
faceGrad.addColorStop(0, "#FFFFFF");
faceGrad.addColorStop(1, "#E2E8F0");
ctx.fillStyle = faceGrad;
ctx.strokeStyle = "#082F49";
ctx.lineWidth = 8;
ctx.beginPath();
ctx.ellipse(CX, 558, 188, 152, 0, 0, Math.PI * 2);
ctx.fill();
ctx.stroke();
ctx.restore();

// Rosy cheeks
for (const side of [-1, 1]) {
  ctx.save();
  ctx.fillStyle = "rgba(251, 113, 133, 0.34)";
  ctx.beginPath();
  ctx.ellipse(CX + side * 124, 578, 34, 20, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// 5. Expressive eyes
// Left eye (happy wide sparkling eye)
ctx.save();
ctx.fillStyle = "#FFFFFF";
ctx.strokeStyle = "#0F172A";
ctx.lineWidth = 7;
ctx.beginPath();
ctx.ellipse(CX - 54, 466, 52, 62, 0, 0, Math.PI * 2);
ctx.fill();
ctx.stroke();

ctx.fillStyle = "#0F172A";
ctx.beginPath();
ctx.ellipse(CX - 38, 474, 22, 28, 0, 0, Math.PI * 2);
ctx.fill();

ctx.fillStyle = "#FFFFFF";
ctx.beginPath();
ctx.arc(CX - 30, 461, 8, 0, Math.PI * 2);
ctx.fill();
ctx.beginPath();
ctx.arc(CX - 46, 483, 4, 0, Math.PI * 2);
ctx.fill();

// Right eye
ctx.fillStyle = "#FFFFFF";
ctx.strokeStyle = "#0F172A";
ctx.lineWidth = 7;
ctx.beginPath();
ctx.ellipse(CX + 54, 466, 52, 62, 0, 0, Math.PI * 2);
ctx.fill();
ctx.stroke();

ctx.fillStyle = "#0F172A";
ctx.beginPath();
ctx.ellipse(CX + 38, 474, 22, 28, 0, 0, Math.PI * 2);
ctx.fill();

ctx.fillStyle = "#FFFFFF";
ctx.beginPath();
ctx.arc(CX + 46, 461, 8, 0, Math.PI * 2);
ctx.fill();
ctx.beginPath();
ctx.arc(CX + 30, 483, 4, 0, Math.PI * 2);
ctx.fill();
ctx.restore();

// 6. Golden Monopoly Monocle over right eye + delicate chain!
ctx.save();
// Glass tint
ctx.fillStyle = "rgba(254, 249, 195, 0.16)";
ctx.beginPath();
ctx.arc(CX + 58, 468, 66, 0, Math.PI * 2);
ctx.fill();

// Diagonal glass sheen
ctx.strokeStyle = "rgba(255,255,255,0.52)";
ctx.lineWidth = 7;
ctx.lineCap = "round";
ctx.beginPath();
ctx.moveTo(CX + 24, 428);
ctx.lineTo(CX + 62, 416);
ctx.stroke();

// Gold monocle rim
const monoGrad = ctx.createLinearGradient(CX, 400, CX + 125, 535);
monoGrad.addColorStop(0, "#FEF08A");
monoGrad.addColorStop(0.5, "#F59E0B");
monoGrad.addColorStop(1, "#B45309");
ctx.strokeStyle = monoGrad;
ctx.lineWidth = 10;
ctx.beginPath();
ctx.arc(CX + 58, 468, 66, 0, Math.PI * 2);
ctx.stroke();

// Crisp outline on rim
ctx.strokeStyle = "#451A03";
ctx.lineWidth = 2.5;
ctx.beginPath();
ctx.arc(CX + 58, 468, 71, 0, Math.PI * 2);
ctx.stroke();

// Dangling gold monocle chain tucked smoothly toward collar
ctx.strokeStyle = "#FBBF24";
ctx.lineWidth = 5;
ctx.setLineDash([7, 5]);
ctx.beginPath();
ctx.moveTo(CX + 124, 474);
ctx.quadraticCurveTo(CX + 178, 560, CX + 136, 706);
ctx.stroke();
ctx.setLineDash([]);
ctx.restore();

// 7. Cute round crimson nose + happy wide smile
ctx.save();
// Vertical philtrum line
ctx.strokeStyle = "#0F172A";
ctx.lineWidth = 7;
ctx.lineCap = "round";
ctx.beginPath();
ctx.moveTo(CX, 536);
ctx.lineTo(CX, 598);
ctx.stroke();

// Wide warm smile with tongue clipped neatly inside
ctx.save();
const drawSmilePath = () => {
  ctx.beginPath();
  ctx.moveTo(CX - 102, 588);
  ctx.quadraticCurveTo(CX, 692, CX + 102, 588);
  ctx.quadraticCurveTo(CX, 622, CX - 102, 588);
  ctx.closePath();
};
drawSmilePath();
ctx.fillStyle = "#E11D48";
ctx.fill();
ctx.save();
ctx.clip();
ctx.fillStyle = "#FDA4AF";
ctx.beginPath();
ctx.ellipse(CX, 638, 48, 22, 0, 0, Math.PI * 2);
ctx.fill();
ctx.restore();
drawSmilePath();
ctx.stroke();
ctx.restore();

// Nose
const noseGrad = ctx.createRadialGradient(CX - 8, 514, 4, CX, 524, 28);
noseGrad.addColorStop(0, "#FB7185");
noseGrad.addColorStop(0.4, "#E11D48");
noseGrad.addColorStop(1, "#9F1239");
ctx.fillStyle = noseGrad;
ctx.lineWidth = 6;
ctx.strokeStyle = "#4C0519";
ctx.beginPath();
ctx.arc(CX, 524, 25, 0, Math.PI * 2);
ctx.fill();
ctx.stroke();

ctx.fillStyle = "#FFFFFF";
ctx.beginPath();
ctx.arc(CX - 8, 515, 7, 0, Math.PI * 2);
ctx.fill();
ctx.restore();

// 8. Sleek whiskers (3 per side)
ctx.save();
ctx.strokeStyle = "#0F172A";
ctx.lineWidth = 6;
ctx.lineCap = "round";
for (const side of [-1, 1]) {
  for (const [y1, y2] of [
    [546, 530],
    [568, 568],
    [590, 608],
  ] as const) {
    ctx.beginPath();
    ctx.moveTo(CX + side * 88, y1);
    ctx.lineTo(CX + side * 168, y2);
    ctx.stroke();
  }
}
ctx.restore();

// 9. Crimson Collar + Shiny Golden Bell!
ctx.save();
ctx.fillStyle = "#DC2626";
ctx.strokeStyle = "#450A0A";
ctx.lineWidth = 9;
ctx.beginPath();
ctx.moveTo(CX - 150, 694);
ctx.quadraticCurveTo(CX, 742, CX + 150, 694);
ctx.lineTo(CX + 138, 738);
ctx.quadraticCurveTo(CX, 782, CX - 138, 738);
ctx.closePath();
ctx.fill();
ctx.stroke();

// Glossy golden bell
const bellY = 758;
ctx.shadowColor = "rgba(0,0,0,0.4)";
ctx.shadowBlur = 12;
ctx.shadowOffsetY = 6;
const bellGrad = ctx.createRadialGradient(CX - 16, bellY - 18, 6, CX, bellY, 48);
bellGrad.addColorStop(0, "#FEF9C3");
bellGrad.addColorStop(0.45, "#FBBF24");
bellGrad.addColorStop(1, "#B45309");
ctx.fillStyle = bellGrad;
ctx.strokeStyle = "#451A03";
ctx.lineWidth = 8;
ctx.beginPath();
ctx.arc(CX, bellY, 46, 0, Math.PI * 2);
ctx.fill();
ctx.shadowColor = "transparent";
ctx.stroke();

// Bell horizontal band
ctx.strokeStyle = "#78350F";
ctx.lineWidth = 5;
ctx.beginPath();
ctx.moveTo(CX - 43, bellY - 4);
ctx.quadraticCurveTo(CX, bellY + 8, CX + 43, bellY - 4);
ctx.stroke();

// Bell keyhole & slit
ctx.fillStyle = "#451A03";
ctx.beginPath();
ctx.arc(CX, bellY + 14, 10, 0, Math.PI * 2);
ctx.fill();
ctx.strokeStyle = "#451A03";
ctx.lineWidth = 6;
ctx.beginPath();
ctx.moveTo(CX, bellY + 20);
ctx.lineTo(CX, bellY + 42);
ctx.stroke();

// Bell specular gleam
ctx.fillStyle = "rgba(255,255,255,0.75)";
ctx.beginPath();
ctx.ellipse(CX - 17, bellY - 18, 12, 7, -0.5, 0, Math.PI * 2);
ctx.fill();
ctx.restore();

// 10. Dapper Tilted Black Silk Top Hat with Crimson Band & Gold Buckle!
ctx.save();
ctx.translate(CX - 18, 312);
ctx.rotate(-0.14);
ctx.shadowColor = "rgba(0,0,0,0.5)";
ctx.shadowBlur = 24;
ctx.shadowOffsetY = 12;

// Crown of top hat
const hatGrad = ctx.createLinearGradient(-135, -180, 145, 0);
hatGrad.addColorStop(0, "#334155");
hatGrad.addColorStop(0.35, "#0F172A");
hatGrad.addColorStop(1, "#020617");
ctx.fillStyle = hatGrad;
ctx.strokeStyle = "#020617";
ctx.lineWidth = 10;
ctx.beginPath();
ctx.moveTo(-124, 14);
ctx.lineTo(-142, -162);
ctx.quadraticCurveTo(0, -196, 142, -162);
ctx.lineTo(124, 14);
ctx.closePath();
ctx.fill();
ctx.shadowColor = "transparent";
ctx.stroke();

// Subtle vertical silk highlight
ctx.fillStyle = "rgba(255,255,255,0.12)";
ctx.beginPath();
ctx.moveTo(-98, -8);
ctx.lineTo(-110, -150);
ctx.lineTo(-56, -158);
ctx.lineTo(-48, -10);
ctx.closePath();
ctx.fill();

// Crimson satin ribbon band (clearly visible above the brim!)
const bandGrad = ctx.createLinearGradient(-126, -54, 126, 2);
bandGrad.addColorStop(0, "#EF4444");
bandGrad.addColorStop(0.5, "#B91C1C");
bandGrad.addColorStop(1, "#7F1D1D");
ctx.fillStyle = bandGrad;
ctx.strokeStyle = "#450A0A";
ctx.lineWidth = 6;
ctx.beginPath();
ctx.moveTo(-130, -56);
ctx.quadraticCurveTo(0, -34, 130, -56);
ctx.lineTo(126, -6);
ctx.quadraticCurveTo(0, 14, -126, -6);
ctx.closePath();
ctx.fill();
ctx.stroke();

// Shiny golden ribbon buckle (prominently visible!)
ctx.fillStyle = "#FBBF24";
ctx.strokeStyle = "#78350F";
ctx.lineWidth = 5;
ctx.fillRect(16, -46, 46, 36);
ctx.strokeRect(16, -46, 46, 36);
ctx.fillStyle = "#991B1B";
ctx.fillRect(28, -36, 22, 16);

// Curved top-hat brim
const brimGrad = ctx.createLinearGradient(-200, 0, 200, 56);
brimGrad.addColorStop(0, "#334155");
brimGrad.addColorStop(0.5, "#0F172A");
brimGrad.addColorStop(1, "#020617");
ctx.fillStyle = brimGrad;
ctx.strokeStyle = "#020617";
ctx.lineWidth = 10;
ctx.beginPath();
ctx.ellipse(0, 22, 206, 40, 0, 0, Math.PI * 2);
ctx.fill();
ctx.stroke();
ctx.restore();

// 11. Playful coin stack (bottom-left) & glossy red-gold die (bottom-right)
drawCoin(ctx, 212, 744, 62, 22);
drawCoin(ctx, 212, 718, 62, 22);
drawCoin(ctx, 212, 692, 62, 22);
drawCoin(ctx, 232, 660, 58, 21);

drawMiniDie(ctx, 816, 704, 134, 0.24);

// Extra foreground sparkle pops
drawSparkle(ctx, 742, 626, 20, "#FEF08A");
drawSparkle(ctx, 182, 628, 16, "#FEF08A");

mkdirSync("assets/branding", { recursive: true });
writeFileSync("assets/branding/bot-pfp.png", canvas.toBuffer("image/png"));
console.log("Generated assets/branding/bot-pfp.png (1024x1024)");
