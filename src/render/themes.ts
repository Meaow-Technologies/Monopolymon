import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { PropertyGroupId } from "../engine/index.js";

export type BoardThemeId = "modern" | "vintage";

export const BOARD_THEME_IDS: readonly BoardThemeId[] = ["modern", "vintage"];

export type TokenShape = "diamond" | "crown" | "hex" | "shield" | "star";

export interface PlayerTokenStyle {
  index: number;
  name: string;
  shape: TokenShape;
  fill: string;
  stroke: string;
  accent: string;
}

export interface BoardTheme {
  id: BoardThemeId;
  displayName: string;
  description: string;
  fonts: {
    display: string;
    sans: string;
    mono: string;
  };
  palette: {
    outerBg: string;
    frameBorder: string;
    innerFrameBorder: string;
    centerBgTop: string;
    centerBgBottom: string;
    centerAccent: string;
    centerPattern: string;
    tileBg: string;
    tileBgAlt: string;
    tileBorder: string;
    cornerBg: string;
    textPrimary: string;
    textSecondary: string;
    textMuted: string;
    priceBg: string;
    priceText: string;
    bannerBg: string;
    bannerBorder: string;
    bannerText: string;
    bannerSubtext: string;
    hudBg: string;
    hudBorder: string;
    mortgageOverlay: string;
    mortgageText: string;
    chanceColor: string;
    chanceBg: string;
    taxColor: string;
    casinoColor: string;
    goColor: string;
    jailColor: string;
    branchFill: string;
    branchRoof: string;
    branchStroke: string;
    corpFill: string;
    corpRoof: string;
    corpStroke: string;
    dieBg: string;
    dieBorder: string;
    diePip: string;
    speedDieBg: string;
    speedDieBorder: string;
    speedDieText: string;
    activeGlow: string;
    shadowColor: string;
  };
  groups: Record<PropertyGroupId, string>;
  tokens: readonly PlayerTokenStyle[];
  useGrain: boolean;
  tileRadius: number;
  doubleRules: boolean;
}

/**
 * Modern theme: sleek dark-slate tabletop inspired by monopoly-game.io/en.
 */
export const MODERN_THEME: BoardTheme = {
  id: "modern",
  displayName: "Modern",
  description: "Sleek dark-slate tabletop with vivid industry colors inspired by monopoly-game.io.",
  fonts: {
    display: "MonopolymonSansBold",
    sans: "MonopolymonSansBold",
    mono: "MonopolymonMono",
  },
  palette: {
    outerBg: "#0F172A",
    frameBorder: "#1E293B",
    innerFrameBorder: "#475569",
    centerBgTop: "#1E293B",
    centerBgBottom: "#0F172A",
    centerAccent: "#10B981",
    centerPattern: "rgba(226, 232, 240, 0.08)",
    tileBg: "#1F2D45",
    tileBgAlt: "#263754",
    tileBorder: "#475569",
    cornerBg: "#283956",
    textPrimary: "#FFFFFF",
    textSecondary: "#E2E8F0",
    textMuted: "#CBD5E1",
    priceBg: "rgba(15, 23, 42, 0.85)",
    priceText: "#F8FAFC",
    bannerBg: "#0F172A",
    bannerBorder: "#10B981",
    bannerText: "#FFFFFF",
    bannerSubtext: "#34D399",
    hudBg: "rgba(15, 23, 42, 0.90)",
    hudBorder: "#475569",
    mortgageOverlay: "rgba(15, 23, 42, 0.76)",
    mortgageText: "#FCD34D",
    chanceColor: "#FBBF24",
    chanceBg: "rgba(245, 158, 11, 0.16)",
    taxColor: "#FB7185",
    casinoColor: "#C084FC",
    goColor: "#34D399",
    jailColor: "#FB923C",
    branchFill: "#10B981",
    branchRoof: "#6EE7B7",
    branchStroke: "#064E3B",
    corpFill: "#EF4444",
    corpRoof: "#FDE047",
    corpStroke: "#450A0A",
    dieBg: "#FFFFFF",
    dieBorder: "#94A3B8",
    diePip: "#0F172A",
    speedDieBg: "#FEF08A",
    speedDieBorder: "#CA8A04",
    speedDieText: "#422006",
    activeGlow: "#38BDF8",
    shadowColor: "rgba(0, 0, 0, 0.45)",
  },
  groups: {
    supermarkets: "#A16207",
    apparel: "#38BDF8",
    cafes: "#EC4899",
    social: "#F97316",
    airlines: "#EF4444",
    marketplaces: "#EAB308",
    automotive: "#22C55E",
    technology: "#3B82F6",
    finance: "#64748B",
    industry: "#94A3B8",
  },
  tokens: [
    { index: 0, name: "Emerald Diamond", shape: "diamond", fill: "#10B981", stroke: "#ECFDF5", accent: "#065F46" },
    { index: 1, name: "Teal Star", shape: "star", fill: "#2DD4BF", stroke: "#F0FDFA", accent: "#115E59" },
    { index: 2, name: "Rose Crown", shape: "crown", fill: "#F43F5E", stroke: "#FFF1F2", accent: "#881337" },
    { index: 3, name: "Amber Hex", shape: "hex", fill: "#F59E0B", stroke: "#FFFBEB", accent: "#78350F" },
    { index: 4, name: "Violet Shield", shape: "shield", fill: "#A855F7", stroke: "#FAF5FF", accent: "#581C87" },
  ],
  useGrain: false,
  tileRadius: 6,
  doubleRules: false,
};

/**
 * Vintage theme: warm heirloom parchment board with classic mint center and ink-ruled borders.
 */
export const VINTAGE_THEME: BoardTheme = {
  id: "vintage",
  displayName: "Vintage",
  description: "Classic aged-parchment board game style with pale mint center and serif ink typography.",
  fonts: {
    display: "MonopolymonSerifBold",
    sans: "MonopolymonSerifBold",
    mono: "MonopolymonMono",
  },
  palette: {
    outerBg: "#2C1E14",
    frameBorder: "#1E1610",
    innerFrameBorder: "#4A3728",
    centerBgTop: "#D9E7C9",
    centerBgBottom: "#C6D8B5",
    centerAccent: "#B3261E",
    centerPattern: "rgba(62, 47, 35, 0.08)",
    tileBg: "#F3ECD9",
    tileBgAlt: "#ECE2C9",
    tileBorder: "#3A2C21",
    cornerBg: "#E6DAC0",
    textPrimary: "#231912",
    textSecondary: "#4A382B",
    textMuted: "#6E5847",
    priceBg: "rgba(58, 44, 33, 0.09)",
    priceText: "#231912",
    bannerBg: "#C1272D",
    bannerBorder: "#1F1610",
    bannerText: "#FFF8EC",
    bannerSubtext: "#FDE68A",
    hudBg: "rgba(243, 236, 217, 0.92)",
    hudBorder: "#3A2C21",
    mortgageOverlay: "rgba(74, 55, 40, 0.64)",
    mortgageText: "#FDE68A",
    chanceColor: "#C85A17",
    chanceBg: "rgba(200, 90, 23, 0.14)",
    taxColor: "#991B1B",
    casinoColor: "#6B21A8",
    goColor: "#B3261E",
    jailColor: "#C2410C",
    branchFill: "#2F7D32",
    branchRoof: "#4CAF50",
    branchStroke: "#1B431E",
    corpFill: "#B3261E",
    corpRoof: "#D94338",
    corpStroke: "#4C0F0B",
    dieBg: "#FAF4E6",
    dieBorder: "#4A382B",
    diePip: "#1F1610",
    speedDieBg: "#F5D06F",
    speedDieBorder: "#6B4E16",
    speedDieText: "#2F1E06",
    activeGlow: "#B3261E",
    shadowColor: "rgba(35, 25, 18, 0.28)",
  },
  groups: {
    supermarkets: "#7C4A21",
    apparel: "#8FC9E2",
    cafes: "#C93B7D",
    social: "#E07A22",
    airlines: "#C1272D",
    marketplaces: "#DFB829",
    automotive: "#287A43",
    technology: "#1C4F91",
    finance: "#4B4E52",
    industry: "#6B7263",
  },
  tokens: [
    { index: 0, name: "Crimson Crown", shape: "crown", fill: "#B3261E", stroke: "#FFF8EC", accent: "#4C0F0B" },
    { index: 1, name: "Forest Diamond", shape: "diamond", fill: "#1F6F3D", stroke: "#FFF8EC", accent: "#0D351C" },
    { index: 2, name: "Navy Shield", shape: "shield", fill: "#1C4F91", stroke: "#FFF8EC", accent: "#0C2444" },
    { index: 3, name: "Brass Star", shape: "star", fill: "#C88A1E", stroke: "#FFF8EC", accent: "#5C3D06" },
    { index: 4, name: "Plum Hex", shape: "hex", fill: "#6D286B", stroke: "#FFF8EC", accent: "#320E31" },
  ],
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
