import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { PropertyGroupId } from "../engine/index.js";
import { FONT_ALIASES } from "./fonts.js";
import {
  GROUP_RAMPS,
  OWNER_SEALS,
  THEME_PALETTES,
  type SeatShape,
  type ThemePalette,
} from "./tokens.js";

export type BoardThemeId = "modern" | "vintage";

export const BOARD_THEME_IDS: readonly BoardThemeId[] = ["modern", "vintage"];

export type TokenShape = SeatShape;

export interface PlayerTokenStyle {
  index: number;
  name: string;
  shape: TokenShape;
  fill: string;
  stroke: string;
  accent: string;
}

/** Type roles shared by both themes. Each alias is a single bundled face (no weight fallback). */
export interface ThemeFonts {
  display: string;
  displayBlack: string;
  sans: string;
  sansMedium: string;
  sansSemiBold: string;
  sansBold: string;
  sansExtraBold: string;
  condensed: string;
  condensedBold: string;
  mono: string;
  monoBold: string;
}

export interface BoardTheme {
  id: BoardThemeId;
  displayName: string;
  description: string;
  fonts: ThemeFonts;
  palette: ThemePalette;
  groups: Record<PropertyGroupId, string>;
  tokens: readonly PlayerTokenStyle[];
  useGrain: boolean;
  tileRadius: number;
  doubleRules: boolean;
}

const THEME_FONTS: ThemeFonts = {
  display: FONT_ALIASES.display,
  displayBlack: FONT_ALIASES.displayBlack,
  sans: FONT_ALIASES.sans,
  sansMedium: FONT_ALIASES.sansMedium,
  sansSemiBold: FONT_ALIASES.sansSemiBold,
  sansBold: FONT_ALIASES.sansBold,
  sansExtraBold: FONT_ALIASES.sansExtraBold,
  condensed: FONT_ALIASES.condensed,
  condensedBold: FONT_ALIASES.condensedBold,
  mono: FONT_ALIASES.mono,
  monoBold: FONT_ALIASES.monoBold,
};

/** Seat tokens: shape + owner-seal fill, identical order/fills in both themes. */
const SEAT_TOKENS: readonly PlayerTokenStyle[] = OWNER_SEALS.map((seal) => ({
  index: seal.seat - 1,
  name: `${seal.name} ${seal.shape.charAt(0).toUpperCase()}${seal.shape.slice(1)}`,
  shape: seal.shape,
  fill: seal.fill,
  stroke: "#FFFFFF",
  accent: seal.ink,
}));

/**
 * Modern theme: refined deep-navy table with curated industry bands, emerald brand,
 * brass signal accent, and paper certificates.
 */
export const MODERN_THEME: BoardTheme = {
  id: "modern",
  displayName: "Modern",
  description: "Deep navy table with curated industry bands, emerald brand, brass signal accent, and paper certificates.",
  fonts: THEME_FONTS,
  palette: THEME_PALETTES.modern,
  groups: GROUP_RAMPS.modern,
  tokens: SEAT_TOKENS,
  useGrain: false,
  tileRadius: 6,
  doubleRules: false,
};

/**
 * Vintage theme: warm heirloom parchment board with classic sage center, oxblood brand,
 * ink-ruled borders, and parchment certificates.
 */
export const VINTAGE_THEME: BoardTheme = {
  id: "vintage",
  displayName: "Vintage",
  description: "Classic aged-parchment table with sage center, oxblood brand, and ink typography.",
  fonts: THEME_FONTS,
  palette: THEME_PALETTES.vintage,
  groups: GROUP_RAMPS.vintage,
  tokens: SEAT_TOKENS,
  useGrain: true,
  tileRadius: 0,
  doubleRules: true,
};

/** Validates and returns a BoardTheme (defaults to modern). */
export function getBoardTheme(id?: string): BoardTheme {
  if (id === "vintage") return VINTAGE_THEME;
  return MODERN_THEME;
}

/** True if a string is a supported theme ID. */
export function isBoardThemeId(value: string): value is BoardThemeId {
  return value === "modern" || value === "vintage";
}

/**
 * JSON-backed per-guild theme store so Discord server moderators can toggle
 * between Modern and Vintage board themes (`/mp-theme modern|vintage`).
 *
 * Persistence is atomic (write temp file + rename) so a crash mid-write cannot leave a
 * truncated store. Invalid entries are ignored with a warning; a corrupt file is preserved
 * under a `.corrupt-*` name instead of being silently overwritten.
 */
export class GuildThemeStore {
  private readonly filePath: string;
  private readonly defaultTheme: BoardThemeId;
  private cache: Record<string, BoardThemeId> = {};

  constructor(filePath: string, defaultTheme: BoardThemeId = "modern") {
    this.filePath = filePath;
    this.defaultTheme = defaultTheme;
    this.load();
  }

  private load(): void {
    if (!existsSync(this.filePath)) return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(this.filePath, "utf8"));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[render] Theme store ${this.filePath} is corrupt and could not be parsed (${message}); using defaults.`);
      this.quarantineCorruptFile();
      this.cache = {};
      return;
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      console.warn(`[render] Theme store ${this.filePath} is not a JSON object; using defaults.`);
      this.quarantineCorruptFile();
      this.cache = {};
      return;
    }

    const next: Record<string, BoardThemeId> = {};
    const invalid: string[] = [];
    for (const [guildId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "string" && isBoardThemeId(value)) {
        next[guildId] = value;
      } else {
        invalid.push(guildId);
      }
    }
    if (invalid.length > 0) {
      const shown = invalid.slice(0, 10).join(", ") + (invalid.length > 10 ? ", ..." : "");
      console.warn(
        `[render] Theme store ${this.filePath} ignored ${invalid.length} invalid theme entr${invalid.length === 1 ? "y" : "ies"} (${shown}); valid entries were kept.`,
      );
    }
    this.cache = next;
  }

  private quarantineCorruptFile(): void {
    const quarantinePath = `${this.filePath}.corrupt-${Date.now()}-${process.pid}`;
    try {
      renameSync(this.filePath, quarantinePath);
      console.warn(`[render] Preserved corrupt theme store as ${quarantinePath}.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[render] Could not preserve corrupt theme store ${this.filePath}: ${message}`);
    }
  }

  private save(next: Record<string, BoardThemeId>): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    try {
      writeFileSync(tmpPath, JSON.stringify(next, null, 2) + "\n", "utf8");
      renameSync(tmpPath, this.filePath);
    } catch (error) {
      try {
        rmSync(tmpPath, { force: true });
      } catch {
        // Best-effort cleanup of the temp file; rethrow the original failure.
      }
      throw error;
    }
  }

  getThemeId(guildId: string | null | undefined): BoardThemeId {
    if (!guildId) return this.defaultTheme;
    return this.cache[guildId] ?? this.defaultTheme;
  }

  getTheme(guildId: string | null | undefined): BoardTheme {
    return getBoardTheme(this.getThemeId(guildId));
  }

  setTheme(guildId: string, themeId: BoardThemeId): void {
    if (!isBoardThemeId(themeId)) {
      throw new Error(`Unknown board theme: ${String(themeId)}`);
    }
    // Persist before mutating the in-memory cache so a failed write cannot desync them.
    const next = { ...this.cache, [guildId]: themeId };
    this.save(next);
    this.cache = next;
  }
}
