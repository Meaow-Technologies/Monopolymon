import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, Image } from "@napi-rs/canvas";
import { encodePng } from "./png.js";

/**
 * Source for the theme-independent bot emblem and README hero.
 *
 * `assets/branding/bot-logo.svg` is the canonical artwork (a dapper bot in a top hat and
 * monocle inside a gold coin ring of property colours). It is rasterized with Skia's SVG
 * decoder, so gradients, filters and clip paths render without any host font or browser.
 * The badge keeps transparent corners: Discord crops the 512 px avatar to a circle.
 */
export const BRAND_LOGO_FILE = "bot-logo.svg";
export const BRAND_LOGO_RELATIVE_PATH = join("assets", "branding", BRAND_LOGO_FILE);

function walkUpForLogo(startDir: string, maxDepth = 12): string | null {
  let dir = resolve(startDir);
  for (let depth = 0; depth < maxDepth; depth += 1) {
    const candidate = join(dir, BRAND_LOGO_RELATIVE_PATH);
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/**
 * Resolves the emblem SVG from the repository: walk up from this module (src/render or
 * dist/render) and then from the current working directory.
 */
export function resolveBrandLogoPath(): string {
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const found = walkUpForLogo(moduleDir) ?? walkUpForLogo(process.cwd());
  if (!found) {
    throw new Error(
      `[render] Could not find ${BRAND_LOGO_RELATIVE_PATH}. Run asset generation from the repository root ` +
        `(the SVG lives beside the generated bot-pfp.png).`,
    );
  }
  return found;
}

/**
 * Renders the bot emblem at `size` x `size` from the bundled SVG source. Synchronous and
 * deterministic; used by `scripts/generate-assets.ts` (512 px avatar) and tests
 * (32/48/64/128 px). The corners stay transparent by design.
 */
export function renderBrandAvatarPng(size = 512): Buffer {
  if (!Number.isInteger(size) || size <= 0 || size > 4096) {
    throw new Error(`[render] Invalid avatar size: ${String(size)} (expected a positive integer up to 4096).`);
  }
  const svg = readFileSync(resolveBrandLogoPath());
  const image = new Image();
  image.src = svg;
  if (!image.width || !image.height) {
    throw new Error(`[render] Failed to decode ${BRAND_LOGO_FILE}.`);
  }
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(image, 0, 0, size, size);
  return encodePng(canvas);
}
