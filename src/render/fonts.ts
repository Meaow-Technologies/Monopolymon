import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GlobalFonts } from "@napi-rs/canvas";

/**
 * Bundled OFL fonts.
 *
 * Fonts ship in `assets/fonts/` and are registered from disk under Monopolymon aliases, so
 * every machine (dev, CI, Docker) renders identical bytes. No `fc-match`, no host fonts,
 * no child processes, no retry/backoff.
 *
 * Resolution order for the font directory:
 *  1. `MONOPOLYMON_FONT_DIR` environment override (must contain the files).
 *  2. Walk up from this module (`src/render`, `dist/render`, `dist/scripts-build/src/render`)
 *     looking for `assets/fonts/`.
 *  3. Walk up from `process.cwd()` looking for `assets/fonts/`.
 *
 * Weight roles:
 *  400 = fine print/meta (Archivo Regular)
 *  500 = labels/captions (Archivo Medium)
 *  600 = names/values (Archivo SemiBold, IBM Plex Mono SemiBold)
 *  700 = emphasis (Archivo Bold, Barlow Condensed Bold, IBM Plex Mono Bold, Bitter Bold)
 *  900 = display only (Bitter Black)
 *
 * Bitter 700/900 and Archivo 400-800 are static instances generated from the upstream
 * variable fonts with fontTools (see assets/fonts/SOURCE.md); Barlow Condensed and
 * IBM Plex Mono are copied unmodified from google/fonts.
 */

export interface BundledFontFace {
  /** Canvas family alias (single-face alias; use without a numeric weight). */
  alias: string;
  /** File name under assets/fonts. */
  file: string;
  /** Upstream family name. */
  family: string;
  /** Upstream weight class. */
  weight: number;
  /** Role note (what this face is for). */
  role: string;
}

/** All bundled faces, in registration order. */
export const BUNDLED_FONTS: readonly BundledFontFace[] = [
  { alias: "MonopolymonDisplay", file: "Bitter-Bold.ttf", family: "Bitter", weight: 700, role: "emphasis display (deed/wordmark support)" },
  { alias: "MonopolymonDisplayBlack", file: "Bitter-Black.ttf", family: "Bitter", weight: 900, role: "display only (wordmark, titles, hero labels)" },
  { alias: "MonopolymonSans", file: "Archivo-Regular.ttf", family: "Archivo", weight: 400, role: "fine print / metadata" },
  { alias: "MonopolymonSansMedium", file: "Archivo-Medium.ttf", family: "Archivo", weight: 500, role: "labels / captions" },
  { alias: "MonopolymonSansSemiBold", file: "Archivo-SemiBold.ttf", family: "Archivo", weight: 600, role: "names / values" },
  { alias: "MonopolymonSansBold", file: "Archivo-Bold.ttf", family: "Archivo", weight: 700, role: "emphasis" },
  { alias: "MonopolymonSansExtraBold", file: "Archivo-ExtraBold.ttf", family: "Archivo", weight: 800, role: "heavy UI emphasis" },
  { alias: "MonopolymonCondensed", file: "BarlowCondensed-SemiBold.ttf", family: "Barlow Condensed", weight: 600, role: "dense board labels (secondary)" },
  { alias: "MonopolymonCondensedBold", file: "BarlowCondensed-Bold.ttf", family: "Barlow Condensed", weight: 700, role: "dense board labels (tile names, corner lines)" },
  { alias: "MonopolymonMono", file: "IBMPlexMono-SemiBold.ttf", family: "IBM Plex Mono", weight: 600, role: "numbers / values" },
  { alias: "MonopolymonMonoBold", file: "IBMPlexMono-Bold.ttf", family: "IBM Plex Mono", weight: 700, role: "emphasis numbers (prices, rent, hero values)" },
];

/** Convenience alias map (role → canvas family alias). */
export const FONT_ALIASES = {
  display: "MonopolymonDisplay",
  displayBlack: "MonopolymonDisplayBlack",
  sans: "MonopolymonSans",
  sansMedium: "MonopolymonSansMedium",
  sansSemiBold: "MonopolymonSansSemiBold",
  sansBold: "MonopolymonSansBold",
  sansExtraBold: "MonopolymonSansExtraBold",
  condensed: "MonopolymonCondensed",
  condensedBold: "MonopolymonCondensedBold",
  mono: "MonopolymonMono",
  monoBold: "MonopolymonMonoBold",
} as const;

/** Required license files that must sit beside the fonts. */
export const BUNDLED_FONT_LICENSES: readonly string[] = [
  "OFL-Bitter.txt",
  "OFL-Archivo.txt",
  "OFL-BarlowCondensed.txt",
  "OFL-IBMPlexMono.txt",
];

let initialized = false;
let resolvedDir: string | null = null;
let resolvedFrom: "env" | "module" | "cwd" | null = null;

function isFontDirCandidate(dir: string): boolean {
  return BUNDLED_FONTS.every((face) => existsSync(join(dir, face.file)));
}

function walkUp(startDir: string, maxDepth = 12): string | null {
  let dir = resolve(startDir);
  for (let depth = 0; depth < maxDepth; depth += 1) {
    const candidate = join(dir, "assets", "fonts");
    if (isFontDirCandidate(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/**
 * Returns the directory that contains the bundled fonts, or throws an actionable error.
 * Checked in order: `MONOPOLYMON_FONT_DIR`, module-relative walk-up, cwd-relative walk-up.
 */
export function resolveFontDir(): string {
  const override = process.env["MONOPOLYMON_FONT_DIR"];
  if (override && override.trim().length > 0) {
    const dir = resolve(override.trim());
    const missing = missingFontFiles(dir);
    if (missing.length > 0) {
      throw new Error(
        `[render] MONOPOLYMON_FONT_DIR="${override}" is missing bundled font file(s): ${missing.join(", ")}. ` +
          `Point it at the repository's assets/fonts directory (or unset it to auto-resolve).`,
      );
    }
    resolvedDir = dir;
    resolvedFrom = "env";
    return dir;
  }

  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const fromModule = walkUp(moduleDir);
  if (fromModule) {
    resolvedDir = fromModule;
    resolvedFrom = "module";
    return fromModule;
  }
  const fromCwd = walkUp(process.cwd());
  if (fromCwd) {
    resolvedDir = fromCwd;
    resolvedFrom = "cwd";
    return fromCwd;
  }

  throw new Error(
    `[render] Bundled fonts not found. Expected assets/fonts/ (relative to the package root, the module, or cwd) ` +
      `to contain ${BUNDLED_FONTS.map((face) => face.file).join(", ")}. ` +
      `Restore the assets/fonts directory, or set MONOPOLYMON_FONT_DIR to its absolute path.`,
  );
}

/** Lists bundled font files missing from `fontDir` (empty when complete). */
export function missingFontFiles(fontDir: string): string[] {
  return BUNDLED_FONTS.filter((face) => !existsSync(join(fontDir, face.file))).map((face) => face.file);
}

/** Describes how the font directory was resolved (useful for diagnostics/tests). */
export function getFontResolution(): { dir: string | null; from: "env" | "module" | "cwd" | null } {
  return { dir: resolvedDir, from: resolvedFrom };
}

/**
 * Registers every bundled font face once per process. Throws an actionable error when the
 * fonts are missing or cannot be registered, instead of falling back to host fonts.
 */
export function ensureFontsRegistered(): void {
  if (initialized) return;

  const fontDir = resolveFontDir();
  const missing = missingFontFiles(fontDir);
  if (missing.length > 0) {
    throw new Error(
      `[render] Bundled fonts are incomplete in ${fontDir}; missing: ${missing.join(", ")}. ` +
        `Restore assets/fonts or set MONOPOLYMON_FONT_DIR to a complete font directory.`,
    );
  }

  for (const face of BUNDLED_FONTS) {
    if (GlobalFonts.has(face.alias)) continue;
    const file = join(fontDir, face.file);
    let registered: unknown;
    try {
      registered = GlobalFonts.registerFromPath(file, face.alias);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`[render] Failed to register bundled font "${face.alias}" from ${file}: ${message}`);
    }
    if (!registered || !GlobalFonts.has(face.alias)) {
      throw new Error(
        `[render] Failed to register bundled font "${face.alias}" from ${file}. ` +
          `The file may be corrupt; restore it from the repository.`,
      );
    }
  }
  initialized = true;
}

/** Test helper: forget registration state (fonts stay registered in the canvas process). */
export function resetFontRegistrationForTests(): void {
  initialized = false;
  resolvedDir = null;
  resolvedFrom = null;
}
