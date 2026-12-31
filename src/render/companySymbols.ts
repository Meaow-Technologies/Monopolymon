import type { SKRSContext2D } from "@napi-rs/canvas";
import type { PropertyGroupId } from "../engine/index.js";
import { drawSectorIcon } from "./drawHelpers.js";

/**
 * Draws a simple geometric shorthand inspired by each company's identity for this
 * fan-made game (no external logo binaries are copied or scraped; likenesses are
 * acknowledged as fan-project shorthand, not licensed marks). Falls back to the sector icon.
 */
export function drawCompanySymbol(
  ctx: SKRSContext2D,
  companyId: string,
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
  ctx.lineWidth = Math.max(2, size * 0.1);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  switch (companyId) {
    case "apple": {
      // Minimal geometric apple silhouette + leaf
      ctx.beginPath();
      ctx.arc(-r * 0.24, r * 0.08, r * 0.48, 0, Math.PI * 2);
      ctx.arc(r * 0.24, r * 0.08, r * 0.48, 0, Math.PI * 2);
      ctx.fill();
      // Leaf
      ctx.beginPath();
      ctx.ellipse(r * 0.16, -r * 0.56, r * 0.18, r * 0.3, 0.6, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "microsoft": {
      // Clean 2x2 window grid
      const g = r * 0.12;
      const b = r * 0.62;
      ctx.fillRect(-b - g / 2, -b - g / 2, b, b);
      ctx.fillRect(g / 2, -b - g / 2, b, b);
      ctx.fillRect(-b - g / 2, g / 2, b, b);
      ctx.fillRect(g / 2, g / 2, b, b);
      break;
    }
    case "tesla": {
      // Sleek stylized T crest
      ctx.beginPath();
      ctx.moveTo(-r * 0.85, -r * 0.52);
      ctx.quadraticCurveTo(0, -r * 0.85, r * 0.85, -r * 0.52);
      ctx.lineTo(r * 0.68, -r * 0.28);
      ctx.quadraticCurveTo(0, -r * 0.48, r * 0.18, -r * 0.16);
      ctx.lineTo(0, r * 0.86);
      ctx.lineTo(-r * 0.18, -r * 0.16);
      ctx.quadraticCurveTo(0, -r * 0.48, -r * 0.68, -r * 0.28);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "bmw": {
      // Clean 4-quadrant roundel
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, r * 0.58, Math.PI, Math.PI * 1.5);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, r * 0.58, 0, Math.PI * 0.5);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "toyota": {
      // Triple-ellipse geometric badge
      ctx.lineWidth = Math.max(1.8, size * 0.08);
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 0.82, r * 0.54, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 0.28, r * 0.52, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(0, -r * 0.16, r * 0.56, r * 0.24, 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case "mcdonalds": {
      // Twin golden arches M
      ctx.lineWidth = Math.max(2.6, size * 0.16);
      ctx.beginPath();
      ctx.moveTo(-r * 0.68, r * 0.62);
      ctx.quadraticCurveTo(-r * 0.44, -r * 1.0, 0, r * 0.42);
      ctx.quadraticCurveTo(r * 0.44, -r * 1.0, r * 0.68, r * 0.62);
      ctx.stroke();
      break;
    }
    case "starbucks": {
      // Crowned coffee cup emblem
      ctx.beginPath();
      ctx.arc(0, r * 0.06, r * 0.7, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-r * 0.4, -r * 0.18);
      ctx.lineTo(-r * 0.2, -r * 0.54);
      ctx.lineTo(0, -r * 0.26);
      ctx.lineTo(r * 0.2, -r * 0.54);
      ctx.lineTo(r * 0.4, -r * 0.18);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, r * 0.2, r * 0.22, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "kfc": {
      // Striped food bucket
      ctx.beginPath();
      ctx.moveTo(-r * 0.58, -r * 0.42);
      ctx.lineTo(r * 0.58, -r * 0.42);
      ctx.lineTo(r * 0.42, r * 0.72);
      ctx.lineTo(-r * 0.42, r * 0.72);
      ctx.closePath();
      ctx.stroke();
      ctx.fillRect(-r * 0.24, -r * 0.42, r * 0.14, r * 1.12);
      ctx.fillRect(r * 0.1, -r * 0.42, r * 0.14, r * 1.12);
      break;
    }
    case "instagram": {
      // Minimal rounded camera square + lens
      ctx.beginPath();
      ctx.roundRect(-r * 0.72, -r * 0.72, r * 1.44, r * 1.44, r * 0.36);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.36, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(r * 0.42, -r * 0.42, r * 0.12, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "tiktok": {
      // Stylized music note
      ctx.lineWidth = Math.max(2.6, size * 0.15);
      ctx.beginPath();
      ctx.moveTo(r * 0.14, -r * 0.74);
      ctx.lineTo(r * 0.14, r * 0.32);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-r * 0.18, r * 0.42, r * 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(r * 0.14, -r * 0.68);
      ctx.quadraticCurveTo(r * 0.3, -r * 0.28, r * 0.66, -r * 0.24);
      ctx.stroke();
      break;
    }
    case "youtube": {
      // Rounded screen + play triangle
      ctx.beginPath();
      ctx.roundRect(-r * 0.85, -r * 0.58, r * 1.7, r * 1.16, r * 0.28);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-r * 0.22, -r * 0.32);
      ctx.lineTo(r * 0.38, 0);
      ctx.lineTo(-r * 0.22, r * 0.32);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "nike": {
      // Dynamic soaring curved check
      ctx.beginPath();
      ctx.moveTo(-r * 0.85, -r * 0.18);
      ctx.quadraticCurveTo(-r * 0.65, r * 0.55, r * 0.9, -r * 0.45);
      ctx.quadraticCurveTo(-r * 0.32, r * 0.22, -r * 0.55, -r * 0.24);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "adidas": {
      // Three ascending diagonal stripes
      for (let i = 0; i < 3; i++) {
        const h = r * (0.55 + i * 0.38);
        const x = -r * 0.62 + i * r * 0.44;
        ctx.save();
        ctx.translate(x, r * 0.52);
        ctx.rotate(-0.35);
        ctx.fillRect(-r * 0.13, -h, r * 0.26, h);
        ctx.restore();
      }
      break;
    }
    case "zara": {
      // Bold high-fashion Z monogram
      ctx.lineWidth = Math.max(2.6, size * 0.16);
      ctx.beginPath();
      ctx.moveTo(-r * 0.56, -r * 0.58);
      ctx.lineTo(r * 0.56, -r * 0.58);
      ctx.lineTo(-r * 0.56, r * 0.58);
      ctx.lineTo(r * 0.56, r * 0.58);
      ctx.stroke();
      break;
    }
    case "amazon": {
      // Curved smile arrow beneath box
      ctx.beginPath();
      ctx.arc(0, -r * 0.15, r * 0.38, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = Math.max(2.5, size * 0.14);
      ctx.beginPath();
      ctx.moveTo(-r * 0.72, r * 0.38);
      ctx.quadraticCurveTo(0, r * 0.88, r * 0.72, r * 0.36);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(r * 0.46, r * 0.28);
      ctx.lineTo(r * 0.78, r * 0.34);
      ctx.lineTo(r * 0.66, r * 0.66);
      ctx.stroke();
      break;
    }
    case "aliexpress": {
      // Shopping bag with happy arc
      ctx.beginPath();
      ctx.roundRect(-r * 0.65, -r * 0.25, r * 1.3, r * 1.0, r * 0.18);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -r * 0.25, r * 0.34, Math.PI, 0);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, r * 0.2, r * 0.28, 0.2, Math.PI - 0.2);
      ctx.stroke();
      break;
    }
    case "ebay": {
      // 4 crisp tag blocks
      const w = r * 0.3;
      const gap = r * 0.1;
      const startX = -r * 0.75;
      for (let i = 0; i < 4; i++) {
        ctx.fillRect(startX + i * (w + gap), i % 2 === 0 ? -r * 0.4 : -r * 0.22, w, r * 0.78);
      }
      break;
    }
    case "mastercard": {
      // Overlapping twin circles
      ctx.beginPath();
      ctx.arc(-r * 0.32, 0, r * 0.52, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.65;
      ctx.beginPath();
      ctx.arc(r * 0.32, 0, r * 0.52, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "visa": {
      // Sleek slanted V monogram
      ctx.lineWidth = Math.max(2.6, size * 0.16);
      ctx.beginPath();
      ctx.moveTo(-r * 0.65, -r * 0.55);
      ctx.lineTo(-r * 0.1, r * 0.6);
      ctx.lineTo(r * 0.65, -r * 0.55);
      ctx.stroke();
      break;
    }
    case "paypal": {
      // Overlapping twin P strokes
      ctx.lineWidth = Math.max(2.4, size * 0.15);
      ctx.beginPath();
      ctx.moveTo(-r * 0.34, r * 0.68);
      ctx.lineTo(-r * 0.14, -r * 0.62);
      ctx.lineTo(r * 0.38, -r * 0.62);
      ctx.arc(r * 0.34, -r * 0.24, r * 0.38, -Math.PI / 2, Math.PI / 2);
      ctx.lineTo(-r * 0.22, r * 0.14);
      ctx.stroke();
      break;
    }
    case "revolut": {
      // Bold modern R glyph
      ctx.font = `900 ${Math.round(size * 0.92)}px MonopolymonSansBold`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("R", 0, 2);
      break;
    }
    case "lidl": {
      // Bold circle coin badge with L
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.76, 0, Math.PI * 2);
      ctx.stroke();
      ctx.font = `900 ${Math.round(size * 0.64)}px MonopolymonSansBold`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("L", 0, 2);
      break;
    }
    case "walmart": {
      // 6-ray sunburst spark
      ctx.lineWidth = Math.max(2.8, size * 0.16);
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r * 0.28, Math.sin(a) * r * 0.28);
        ctx.lineTo(Math.cos(a) * r * 0.82, Math.sin(a) * r * 0.82);
        ctx.stroke();
      }
      break;
    }
    case "dhl": {
      // Three slanted courier speed lines
      ctx.lineWidth = Math.max(2.4, size * 0.14);
      for (const y of [-r * 0.42, 0, r * 0.42]) {
        ctx.beginPath();
        ctx.moveTo(-r * 0.78, y);
        ctx.lineTo(r * 0.68, y);
        ctx.stroke();
      }
      break;
    }
    case "fedex": {
      // Forward parcel arrow
      ctx.beginPath();
      ctx.moveTo(-r * 0.72, -r * 0.26);
      ctx.lineTo(r * 0.1, -r * 0.26);
      ctx.lineTo(r * 0.1, -r * 0.64);
      ctx.lineTo(r * 0.82, 0);
      ctx.lineTo(r * 0.1, r * 0.64);
      ctx.lineTo(r * 0.1, r * 0.26);
      ctx.lineTo(-r * 0.72, r * 0.26);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "qatar-airways":
    case "ryanair":
    case "turkish-airlines": {
      // Crisp winged tail emblem per airline
      ctx.beginPath();
      ctx.moveTo(-r * 0.72, r * 0.56);
      ctx.lineTo(-r * 0.1, -r * 0.76);
      ctx.lineTo(r * 0.76, -r * 0.36);
      ctx.lineTo(r * 0.16, r * 0.08);
      ctx.lineTo(r * 0.68, r * 0.56);
      ctx.closePath();
      ctx.fill();
      break;
    }
    default:
      drawSectorIcon(ctx, group, 0, 0, size, color);
      break;
  }

  ctx.restore();
}
