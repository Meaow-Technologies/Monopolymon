/**
 * Design tokens for Monopolymon's rendered art.
 *
 * Every colour, group ramp, owner seal, and type size used by the renderers lives here
 * (or in `themes.ts`, which composes these tokens into a `BoardTheme`). Renderers must not
 * hard-code palette hex values; they read `theme.palette` / `theme.groups` / `SEAL_*`.
 *
 * Accessibility rules encoded here:
 *  - `pickInk(hex)` picks whichever of white or ink has the higher WCAG contrast.
 *  - Group ramps keep recognisable hue families; every band is paired with auto-ink and
 *    keeps >= 3.0 contrast against both tile surfaces (see tests/design_tokens.test.ts).
 *  - Owner seals are shape-first (diamond, star, crown, hex, shield; fixed seat order in
 *    both themes and in chat): the fill is never the only ownership cue.
 */
import type { PropertyGroupId } from "../engine/index.js";

export type ThemeKey = "modern" | "vintage";

/** Seat shapes in canonical order. Chat glyphs ◆ ★ ♛ ⬡ 🛡 map by index. */
export const SEAT_SHAPES = ["diamond", "star", "crown", "hex", "shield"] as const;
export type SeatShape = (typeof SEAT_SHAPES)[number];

/**
 * Chat/embed glyph paired with each seat shape, in the same fixed order as `SEAT_SHAPES`
 * (and `theme.tokens`). `tests/design_tokens.test.ts` asserts the Discord `TOKEN_EMOJIS`
 * constant matches this order so the board and chat never disagree after a theme switch.
 */
export const SEAT_GLYPHS: Readonly<Record<SeatShape, string>> = {
  diamond: "◆",
  star: "★",
  crown: "♛",
  hex: "⬡",
  shield: "🛡",
};

export const GROUP_IDS: readonly PropertyGroupId[] = [
  "supermarkets",
  "apparel",
  "cafes",
  "social",
  "airlines",
  "marketplaces",
  "automotive",
  "technology",
  "finance",
  "industry",
];

/** Inks used for auto-ink decisions. */
export const INK_DARK = "#11161A";
export const INK_LIGHT = "#FFFFFF";

function normalizeHex(hex: string): string {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length === 3 && /^[0-9a-fA-F]{3}$/.test(clean)) {
    return `#${clean
      .split("")
      .map((c) => c + c)
      .join("")
      .toUpperCase()}`;
  }
  if (clean.length !== 6 || !/^[0-9a-fA-F]{6}$/.test(clean)) {
    throw new Error(`Invalid hex colour: ${hex}`);
  }
  return `#${clean.toUpperCase()}`;
}

/** Relative luminance per WCAG 2.x. */
export function relativeLuminance(hex: string): number {
  const clean = normalizeHex(hex).slice(1);
  const channels = [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16) / 255);
  const linear = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
}

/** WCAG contrast ratio between two opaque hex colours. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Picks `#FFFFFF` or ink `#11161A` for text/glyphs placed on `hex`, whichever has the
 * higher contrast ratio. Returns a hex value (not an rgba string).
 */
export function pickInk(hex: string): string {
  return contrastRatio(hex, INK_LIGHT) >= contrastRatio(hex, INK_DARK) ? INK_LIGHT : INK_DARK;
}

/** Converts a hex colour into an `rgba(...)` string with the given alpha (0..1). */
export function withAlpha(hex: string, alpha: number): string {
  const clean = normalizeHex(hex).slice(1);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/** Linear sRGB mix between two hex colours (`t` = 0 → a, 1 → b). Returns a hex string. */
export function mixHex(a: string, b: string, t: number): string {
  const aa = normalizeHex(a).slice(1);
  const bb = normalizeHex(b).slice(1);
  const clamped = Math.max(0, Math.min(1, t));
  const channels = [0, 2, 4].map((i) => {
    const av = parseInt(aa.slice(i, i + 2), 16);
    const bv = parseInt(bb.slice(i, i + 2), 16);
    return Math.round(av + (bv - av) * clamped);
  });
  return `#${channels.map((c) => c.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

/**
 * Curated 10-group ramps. Same hue family for a group in both themes; the value shifts for
 * dark (Modern) vs parchment (Vintage). Every band passes auto-ink >= 4.5 and band-vs-tile
 * >= 3.0 against its theme's tile surfaces.
 */
export const GROUP_RAMPS: Record<ThemeKey, Record<PropertyGroupId, string>> = {
  modern: {
    supermarkets: "#C98A3C",
    apparel: "#62BDE8",
    cafes: "#EE6FA6",
    social: "#F08A3C",
    airlines: "#DD5A52",
    marketplaces: "#F2C14E",
    automotive: "#48C774",
    technology: "#5B8DEF",
    finance: "#7C93C4",
    industry: "#9AA08F",
  },
  vintage: {
    supermarkets: "#8A5A24",
    apparel: "#2F6F93",
    cafes: "#B23A6B",
    social: "#B2571A",
    airlines: "#A3221D",
    marketplaces: "#8F6B10",
    automotive: "#1F7A45",
    technology: "#14657A",
    finance: "#33415C",
    industry: "#5F6357",
  },
};

export interface OwnerSealToken {
  /** Seat number 1-5 (matches player index + 1). */
  seat: number;
  shape: SeatShape;
  /** Colour name used in docs/tests. */
  name: string;
  fill: string;
  /** Auto-ink glyph colour (white or #11161A) for seat numeral/level text. */
  ink: string;
}

const SEAL_FILLS: ReadonlyArray<{ seat: number; shape: SeatShape; name: string; fill: string }> = [
  { seat: 1, shape: "diamond", name: "Ivory", fill: "#F3ECDD" },
  { seat: 2, shape: "star", name: "Brass", fill: "#E8B53A" },
  { seat: 3, shape: "crown", name: "Coral", fill: "#E8604C" },
  { seat: 4, shape: "hex", name: "Jade", fill: "#2FA37A" },
  { seat: 5, shape: "shield", name: "Indigo", fill: "#5A57DA" },
];

/** Owner seal palette: 5 fills + shapes, seat order fixed across both themes and chat. */
export const OWNER_SEALS: readonly OwnerSealToken[] = SEAL_FILLS.map((s) => ({
  ...s,
  ink: pickInk(s.fill),
}));

export function ownerSealForSeat(seat: number): OwnerSealToken {
  const index = ((Math.max(1, Math.round(seat)) - 1) % OWNER_SEALS.length + OWNER_SEALS.length) % OWNER_SEALS.length;
  return OWNER_SEALS[index]!;
}

/** Dual keyline colours used by seals/tokens/owner edges on any surface. */
export const KEYLINE_WHITE = "#FFFFFF";
export const KEYLINE_INK = "#11161A";

/** Typography scale (canvas px at native card sizes). Shared by renderers and tests. */
export const BOARD_TYPE = {
  /** Tile company name: fits at 28-30px Barlow Condensed Bold on one line. */
  nameMax: 30,
  nameMin: 28,
  price: 28,
  pricePillWidth: 112,
  pricePillHeight: 38,
  bandGlyph: 30,
  levelNumeral: 30,
  levelGlyph: 24,
  ownerSeal: 42,
  ownerEdge: 10,
  chanceMark: 48,
  chanceLabel: 27,
  taxHero: 36,
  /** Tax name floor: 27px = 7.09px at 420 (the informational-text floor). */
  taxName: 27,
  taxAmount: 30,
  goHero: 72,
  goSubline: 28,
  jailHero: 44,
  jailSubline: 27,
  casinoHero: 52,
  casinoLabel: 36,
  goToJailHero: 34,
  /** Nominal mortgage pill size (side-tile band + rounds badge); top/bottom band text ≥ 27. */
  mortgagePill: 28,
  mortgageLabelMin: 27,
  mortgageBadge: 28,
  tokenDiameter: 48,
  tokenDiameterDense: 36,
  /** Minimum gap between token anchors: diameter + TOKEN_SPACING_GAP. */
  tokenSpacingGap: 4,
  modeRound: 36,
  turn: 44,
  /** Floor for the centre "NAME'S TURN" line (long names shrink no lower). */
  turnMin: 27,
  wordmarkLive: 64,
  wordmarkBlank: 78,
  /** Decorative brand tagline on the centre plate (exempt from the board text floor). */
  brandTagline: 20,
  rollTotal: 64,
  rollLabel: 32,
  economy: 28,
} as const;

export const CARD_TYPE = {
  deedTitle: 38,
  deedTitleLong: 32,
  deedRowLabel: 18,
  deedRowValue: 20,
  deedStatLabel: 13,
  deedStatValue: 22,
  deedMeta: 15,
  deedFooter: 13,
  slipTitle: 64,
  slipTitleLong: 52,
  slipIdentity: 34,
  slipHeroLabel: 40,
  slipHeroValue: 104,
  slipRowLabel: 34,
  slipRowValue: 40,
  slipFooter: 34,
  slipMeta: 26,
  slipPrice: 36,
  spaceHeadline: 44,
  spaceTitle: 46,
  spaceBody: 22,
  spaceMeta: 16,
  spaceFooter: 13,
} as const;

export interface ThemePalette {
  // Board / table surfaces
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
  // Ink on the table
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  priceBg: string;
  priceText: string;
  // Center brand plate
  bannerBg: string;
  bannerBorder: string;
  bannerText: string;
  bannerSubtext: string;
  // Paper certificate material (deed / spotlight / space cards)
  paper: string;
  paperInk: string;
  paperMuted: string;
  paperRule: string;
  paperTint: string;
  paperHighlight: string;
  tagBg: string;
  tagText: string;
  // Semantic colours on board surfaces
  chanceColor: string;
  chanceBg: string;
  taxColor: string;
  casinoColor: string;
  goColor: string;
  jailColor: string;
  // Semantic inks on paper cards
  cardChance: string;
  cardTax: string;
  cardCasino: string;
  cardGo: string;
  cardJail: string;
  // Brand signal / focus accent
  signal: string;
  activeGlow: string;
  // Dice
  dieBg: string;
  dieBorder: string;
  diePip: string;
  speedDieBg: string;
  speedDieBorder: string;
  speedDieText: string;
  // Building sprite fills (asset sheet / emblems only; board uses level badges)
  branchFill: string;
  branchRoof: string;
  branchStroke: string;
  corpFill: string;
  corpRoof: string;
  corpStroke: string;
  // Misc
  shadowColor: string;
  mortgageOverlay: string;
}

/**
 * Modern: deep navy table, emerald brand, brass signal accent, paper certificates.
 * (Refined from the dark-slate original; no petrol/mint repaint.)
 */
export const MODERN_PALETTE: ThemePalette = {
  outerBg: "#0F172A",
  frameBorder: "#1E293B",
  innerFrameBorder: "#475569",
  centerBgTop: "#1E293B",
  centerBgBottom: "#0F172A",
  centerAccent: "#34D399",
  centerPattern: "rgba(226, 232, 240, 0.08)",
  tileBg: "#1D2B47",
  tileBgAlt: "#243455",
  tileBorder: "#475569",
  cornerBg: "#223150",
  textPrimary: "#FFFFFF",
  textSecondary: "#E2E8F0",
  textMuted: "#CBD5E1",
  priceBg: "#0A1222",
  priceText: "#F8FAFC",
  bannerBg: "#0B1424",
  bannerBorder: "#F2C14E",
  bannerText: "#F7FAF8",
  bannerSubtext: "#34D399",
  paper: "#F7FAF8",
  paperInk: "#11161A",
  paperMuted: "#4A5A5E",
  paperRule: "#8A9A96",
  paperTint: "#E9EFEC",
  paperHighlight: "#FBEBC0",
  tagBg: "#11161A",
  tagText: "#F7FAF8",
  chanceColor: "#F2C14E",
  chanceBg: "#2B2F47",
  taxColor: "#FDA4AF",
  casinoColor: "#C084FC",
  goColor: "#34D399",
  jailColor: "#FDBA74",
  cardChance: "#8A5A00",
  cardTax: "#B4232F",
  cardCasino: "#6B21A8",
  cardGo: "#0E7A5F",
  cardJail: "#9A4A0E",
  signal: "#F2C14E",
  activeGlow: "#F2C14E",
  dieBg: "#F7FAF8",
  dieBorder: "#11161A",
  diePip: "#11161A",
  speedDieBg: "#F2C14E",
  speedDieBorder: "#11161A",
  speedDieText: "#11161A",
  branchFill: "#10B981",
  branchRoof: "#6EE7B7",
  branchStroke: "#064E3B",
  corpFill: "#EF4444",
  corpRoof: "#FDE047",
  corpStroke: "#450A0A",
  shadowColor: "rgba(0, 0, 0, 0.45)",
  mortgageOverlay: "rgba(15, 23, 42, 0.76)",
};

/**
 * Vintage: parchment table, oxblood brand, sage center, paper certificates.
 * Identity preserved from the original heirloom board.
 */
export const VINTAGE_PALETTE: ThemePalette = {
  outerBg: "#2C1E14",
  frameBorder: "#1E1610",
  innerFrameBorder: "#4A3728",
  centerBgTop: "#D9E7C9",
  centerBgBottom: "#C6D8B5",
  centerAccent: "#9A1D18",
  centerPattern: "rgba(62, 47, 35, 0.08)",
  tileBg: "#F3ECD9",
  tileBgAlt: "#ECE2C9",
  tileBorder: "#3A2C21",
  cornerBg: "#E6DAC0",
  textPrimary: "#241A12",
  textSecondary: "#4A382B",
  textMuted: "#6E5A46",
  priceBg: "#241A12",
  priceText: "#F4EAD6",
  bannerBg: "#C1272D",
  bannerBorder: "#1F1610",
  bannerText: "#FFF8EC",
  bannerSubtext: "#FFE9B8",
  paper: "#F4EAD6",
  paperInk: "#241A12",
  paperMuted: "#6E5A46",
  paperRule: "#B9A78A",
  paperTint: "#EADCC0",
  paperHighlight: "#EAD9A9",
  tagBg: "#241A12",
  tagText: "#F4EAD6",
  chanceColor: "#75530E",
  chanceBg: "#EDD8B4",
  taxColor: "#991B1B",
  casinoColor: "#6B21A8",
  goColor: "#B3261E",
  jailColor: "#9A3A0A",
  cardChance: "#75530E",
  cardTax: "#991B1B",
  cardCasino: "#6B21A8",
  cardGo: "#B3261E",
  cardJail: "#9A3A0A",
  signal: "#A3221D",
  activeGlow: "#A3221D",
  dieBg: "#F4EAD6",
  dieBorder: "#241A12",
  diePip: "#241A12",
  speedDieBg: "#E8B53A",
  speedDieBorder: "#241A12",
  speedDieText: "#241A12",
  branchFill: "#2F7D32",
  branchRoof: "#4CAF50",
  branchStroke: "#1B431E",
  corpFill: "#B3261E",
  corpRoof: "#D94338",
  corpStroke: "#4C0F0B",
  shadowColor: "rgba(35, 25, 18, 0.28)",
  mortgageOverlay: "rgba(74, 55, 40, 0.64)",
};

export const THEME_PALETTES: Record<ThemeKey, ThemePalette> = {
  modern: MODERN_PALETTE,
  vintage: VINTAGE_PALETTE,
};
