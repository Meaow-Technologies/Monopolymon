import { createCanvas, loadImage } from "@napi-rs/canvas";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BOARD_SPACES,
  CHANCE_CARDS,
  PROPERTY_GROUPS,
  createGame,
  createSeededRng,
  type GameState,
  type PropertyGroupId,
} from "../src/engine/index.js";
import {
  BOARD_CANVAS_SIZE,
  BOARD_THEME_IDS,
  BOARD_TYPE,
  BUNDLED_FONTS,
  BUNDLED_FONT_LICENSES,
  CARD_TYPE,
  CHANCE_CARD_DESTINATIONS,
  GROUP_IDS,
  GROUP_RAMPS,
  INK_DARK,
  INK_LIGHT,
  KEYLINE_WHITE,
  OWNER_SEALS,
  SEAT_GLYPHS,
  SEAT_SHAPES,
  THEME_PALETTES,
  boardCompanyName,
  buildSlipModel,
  chanceCardExtra,
  chanceCardTitle,
  contrastRatio,
  deedRentRows,
  ensureFontsRegistered,
  formatMoney,
  getBoardTheme,
  getCompanyTileLayout,
  getSpecialTileLayout,
  getTileGeometry,
  getTokenAnchors,
  getTokenDiameter,
  getTokenExclusionRects,
  mortgageBanner,
  mortgagePill,
  nextRentTier,
  pickInk,
  rentLadder,
  resolveFontDir,
  tierKey,
  tierLabel,
  type RentLadderRow,
} from "../src/render/index.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function baseState(): GameState {
  return createGame({
    id: "tokens-test",
    mode: "speed",
    players: [
      { id: "p1", name: "Alice" },
      { id: "p2", name: "Bob" },
      { id: "p3", name: "Carol" },
    ],
    rng: createSeededRng(7),
    nowMs: 0,
  });
}

const GROUP_EXPECTED: Record<PropertyGroupId, string[]> = {
  supermarkets: ["Lidl", "Walmart"],
  apparel: ["Nike", "Zara", "Adidas"],
  cafes: ["McDonald's", "Starbucks", "KFC"],
  social: ["Instagram", "TikTok", "YouTube"],
  airlines: ["Qatar Airways", "Ryanair", "Turkish Airlines"],
  marketplaces: ["Amazon", "AliExpress", "eBay"],
  automotive: ["Tesla", "BMW", "Toyota"],
  technology: ["Apple", "Microsoft"],
  finance: ["Visa", "Mastercard", "PayPal", "Revolut"],
  industry: ["DHL", "FedEx"],
};

function measureWidth(text: string, alias: string, size: number, weight = 700): number {
  const ctx = createCanvas(8, 8).getContext("2d");
  ctx.font = `${weight} ${size}px ${alias}`;
  return ctx.measureText(text).width;
}

/** Largest integer size in [minSize, maxSize] whose single-line width fits maxWidth. */
function fittedSize(text: string, alias: string, maxWidth: number, maxSize: number, minSize: number, weight = 700): number {
  for (let size = maxSize; size >= minSize; size -= 1) {
    if (measureWidth(text, alias, size, weight) <= maxWidth) return size;
  }
  return minSize;
}

// ---------------------------------------------------------------------------
// Colour + contrast
// ---------------------------------------------------------------------------

describe("pickInk + contrast utilities", () => {
  it("picks the higher-contrast of white and ink for any fill", () => {
    for (const fill of ["#F2C14E", "#11161A", "#FFFFFF", "#7C93C4", "#C33B36", "#5A57DA", "#F3ECDD", "#2FA37A"]) {
      const ink = pickInk(fill);
      expect([INK_LIGHT, INK_DARK]).toContain(ink);
      const other = ink === INK_LIGHT ? INK_DARK : INK_LIGHT;
      expect(contrastRatio(fill, ink)).toBeGreaterThanOrEqual(contrastRatio(fill, other));
    }
    expect(pickInk("#F2C14E")).toBe(INK_DARK);
    expect(pickInk("#5A57DA")).toBe(INK_LIGHT);
  });

  it("computes known WCAG ratios (black/white = 21, identical = 1)", () => {
    expect(contrastRatio("#FFFFFF", "#000000")).toBeCloseTo(21, 5);
    expect(contrastRatio("#123456", "#123456")).toBeCloseTo(1, 5);
  });
});

describe("group ramps (10 groups × 2 themes)", () => {
  it("uses the curated ramp for each theme and exposes all 10 groups", () => {
    for (const themeId of BOARD_THEME_IDS) {
      const theme = getBoardTheme(themeId);
      expect(Object.keys(theme.groups).sort()).toEqual([...GROUP_IDS].sort());
      for (const group of GROUP_IDS) {
        expect(theme.groups[group]).toBe(GROUP_RAMPS[themeId][group]);
      }
    }
  });

  it("auto-ink on every band passes 4.5:1 in both themes (20 pairs)", () => {
    for (const themeId of BOARD_THEME_IDS) {
      const theme = getBoardTheme(themeId);
      for (const group of GROUP_IDS) {
        const band = theme.groups[group];
        const ink = pickInk(band);
        expect(contrastRatio(band, ink), `${themeId}/${group} auto-ink`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("keeps band vs tile contrast ≥ 3.0 for both tile surfaces in both themes", () => {
    for (const themeId of BOARD_THEME_IDS) {
      const theme = getBoardTheme(themeId);
      for (const group of GROUP_IDS) {
        const band = theme.groups[group];
        const primary = contrastRatio(band, theme.palette.tileBg);
        const alt = contrastRatio(band, theme.palette.tileBgAlt);
        expect(primary, `${themeId}/${group} vs tileBg`).toBeGreaterThanOrEqual(3.0);
        expect(alt, `${themeId}/${group} vs tileBgAlt`).toBeGreaterThanOrEqual(3.0);
      }
    }
  });
});

describe("owner seals + palette text roles", () => {
  it("owner seals use the 5 fills with auto-ink ≥ 4.5 and fixed shape order", () => {
    expect(OWNER_SEALS.map((seal) => seal.shape)).toEqual([...SEAT_SHAPES]);
    expect(OWNER_SEALS.map((seal) => seal.seat)).toEqual([1, 2, 3, 4, 5]);
    for (const seal of OWNER_SEALS) {
      expect(seal.ink).toBe(pickInk(seal.fill));
      expect(contrastRatio(seal.fill, seal.ink), `${seal.name} seal ink`).toBeGreaterThanOrEqual(4.5);
    }
    expect(OWNER_SEALS.map((seal) => seal.fill)).toEqual([
      "#F3ECDD",
      "#E8B53A",
      "#E8604C",
      "#2FA37A",
      "#5A57DA",
    ]);
  });

  it("both themes share token shape order, seat fills and indices (chat ◆ ★ ♛ ⬡ 🛡 parity)", async () => {
    for (const themeId of BOARD_THEME_IDS) {
      const theme = getBoardTheme(themeId);
      expect(theme.tokens.map((token) => token.shape)).toEqual([...SEAT_SHAPES]);
      expect(theme.tokens.map((token) => token.index)).toEqual([0, 1, 2, 3, 4]);
      expect(theme.tokens.map((token) => token.fill)).toEqual(OWNER_SEALS.map((seal) => seal.fill));
      expect(theme.tokens.map((token) => token.accent)).toEqual(OWNER_SEALS.map((seal) => seal.ink));
      expect(theme.tokens.map((token) => token.stroke)).toEqual(
        Array.from({ length: 5 }, () => KEYLINE_WHITE),
      );
    }
    const modern = getBoardTheme("modern").tokens.map((t) => [t.shape, t.fill]);
    const vintage = getBoardTheme("vintage").tokens.map((t) => [t.shape, t.fill]);
    expect(vintage).toEqual(modern);

    // Shared shape→glyph pairs and the actual Discord chat glyph order must match
    // SEAT_SHAPES / OWNER_SEALS seat order (seat 1 ◆ … seat 5 🛡).
    expect(SEAT_SHAPES.map((shape) => SEAT_GLYPHS[shape])).toEqual(["◆", "★", "♛", "⬡", "🛡"]);
    const { TOKEN_EMOJIS } = await import("../src/discord/views.js");
    expect(TOKEN_EMOJIS).toEqual(SEAT_SHAPES.map((shape) => SEAT_GLYPHS[shape]));
    expect(TOKEN_EMOJIS).toHaveLength(SEAT_SHAPES.length);
    expect(TOKEN_EMOJIS).toHaveLength(OWNER_SEALS.length);
  });

  it("board/table text roles pass 4.5:1 on every surface where they are used", () => {
    for (const themeId of BOARD_THEME_IDS) {
      const p = getBoardTheme(themeId).palette;
      const surfaces = [p.tileBg, p.tileBgAlt, p.cornerBg];
      for (const bg of surfaces) {
        expect(contrastRatio(p.textPrimary, bg), `${themeId} primary ${bg}`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.textSecondary, bg), `${themeId} secondary ${bg}`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.textMuted, bg), `${themeId} muted ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(p.textPrimary, p.centerBgTop)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.textPrimary, p.centerBgBottom)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.textSecondary, p.centerBgTop)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.textSecondary, p.centerBgBottom)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.centerAccent, p.centerBgTop)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.centerAccent, p.centerBgBottom)).toBeGreaterThanOrEqual(4.5);
      // Price pill + brand plate.
      expect(contrastRatio(p.priceText, p.priceBg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.bannerText, p.bannerBg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.bannerSubtext, p.bannerBg)).toBeGreaterThanOrEqual(4.5);
      // Chance tile label + mark.
      expect(contrastRatio(p.chanceColor, p.chanceBg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.textPrimary, p.chanceBg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("semantic board colours pass 4.5:1 in every board context used", () => {
    for (const themeId of BOARD_THEME_IDS) {
      const p = getBoardTheme(themeId).palette;
      const boardSurfaces = [p.tileBg, p.tileBgAlt, p.cornerBg];
      for (const bg of boardSurfaces) {
        expect(contrastRatio(p.chanceColor, bg), `${themeId} chance ${bg}`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.taxColor, bg), `${themeId} tax ${bg}`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.casinoColor, bg), `${themeId} casino ${bg}`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.goColor, bg), `${themeId} go ${bg}`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.jailColor, bg), `${themeId} jail ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("paper certificate text + semantic card inks pass 4.5:1 on their theme paper", () => {
    for (const themeId of BOARD_THEME_IDS) {
      const p = getBoardTheme(themeId).palette;
      for (const bg of [p.paper, p.paperTint, p.paperHighlight]) {
        expect(contrastRatio(p.paperInk, bg), `${themeId} paperInk ${bg}`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.paperMuted, bg), `${themeId} paperMuted ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(p.tagText, p.tagBg)).toBeGreaterThanOrEqual(4.5);
      for (const [name, ink] of [
        ["chance", p.cardChance],
        ["tax", p.cardTax],
        ["casino", p.cardCasino],
        ["go", p.cardGo],
        ["jail", p.cardJail],
      ] as const) {
        expect(contrastRatio(ink, p.paper), `${themeId} ${name} card ink`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("modern keeps its navy/emerald base + brass signal (no petrol/mint repaint)", () => {
    const modern = THEME_PALETTES.modern;
    expect(modern.outerBg).toBe("#0F172A");
    expect(modern.centerAccent).toBe("#34D399");
    expect(modern.signal).toBe("#F2C14E");
    const vintage = THEME_PALETTES.vintage;
    expect(vintage.outerBg).toBe("#2C1E14");
    expect(vintage.bannerBg).toBe("#C1272D");
    expect(vintage.paper).toBe("#F4EAD6");
    expect(modern.paper).toBe("#F7FAF8");
    expect(modern.paperInk).toBe("#11161A");
    expect(modern.paperMuted).toBe("#4A5A5E");
    expect(vintage.paperInk).toBe("#241A12");
    expect(vintage.paperMuted).toBe("#6E5A46");
  });
});

// ---------------------------------------------------------------------------
// Typography + bundled fonts
// ---------------------------------------------------------------------------

describe("typography + bundled OFL fonts", () => {
  it("bundles the approved families and weight roles", () => {
    const families = new Set(BUNDLED_FONTS.map((face) => face.family));
    expect(families).toEqual(new Set(["Bitter", "Archivo", "Barlow Condensed", "IBM Plex Mono"]));
    const has = (family: string, weight: number): boolean =>
      BUNDLED_FONTS.some((face) => face.family === family && face.weight === weight);
    expect(has("Bitter", 700)).toBe(true);
    expect(has("Bitter", 900)).toBe(true);
    expect(has("Archivo", 400)).toBe(true);
    expect(has("Archivo", 500)).toBe(true);
    expect(has("Archivo", 600)).toBe(true);
    expect(has("Archivo", 700)).toBe(true);
    expect(has("Barlow Condensed", 600)).toBe(true);
    expect(has("Barlow Condensed", 700)).toBe(true);
    expect(has("IBM Plex Mono", 600)).toBe(true);
    expect(has("IBM Plex Mono", 700)).toBe(true);
    // Display weight is reserved for the wordmark/hero display role.
    const displayBlack = BUNDLED_FONTS.find((face) => face.weight === 900);
    expect(displayBlack?.role).toMatch(/display only/);
  });

  it("ships font files + OFL licenses and registers every alias from the repo", () => {
    ensureFontsRegistered();
    const dir = resolveFontDir();
    expect(dir).toBe(join(process.cwd(), "assets", "fonts"));
    for (const face of BUNDLED_FONTS) {
      expect(existsSync(join(dir, face.file)), face.file).toBe(true);
    }
    for (const license of BUNDLED_FONT_LICENSES) {
      const text = readFileSync(join(dir, license), "utf8");
      expect(text).toMatch(/SIL OPEN FONT LICENSE/);
    }
    // Source note lists upstream provenance and RFN handling.
    const source = readFileSync(join(dir, "SOURCE.md"), "utf8");
    expect(source).toMatch(/fontTools\.varLib\.instancer/);
    expect(source).toMatch(/Reserved Font Name/i);
    expect(source).toMatch(/Bitter/);
    expect(source).toMatch(/IBM Plex Mono/);
  });

  it("keeps the type scale invariants (board + cards)", () => {
    expect(BOARD_TYPE.nameMax).toBeGreaterThanOrEqual(28);
    expect(BOARD_TYPE.nameMax).toBeLessThanOrEqual(30);
    expect(BOARD_TYPE.nameMin).toBeGreaterThanOrEqual(28);
    expect(BOARD_TYPE.price).toBeGreaterThanOrEqual(26);
    expect(BOARD_TYPE.price).toBeLessThanOrEqual(28);
    expect(BOARD_TYPE.pricePillWidth).toBe(112);
    expect(BOARD_TYPE.pricePillHeight).toBeGreaterThanOrEqual(38);
    expect(BOARD_TYPE.pricePillHeight).toBeLessThanOrEqual(40);
    expect(BOARD_TYPE.ownerSeal).toBeGreaterThanOrEqual(40);
    expect(BOARD_TYPE.ownerSeal).toBeLessThanOrEqual(44);
    expect(BOARD_TYPE.ownerEdge).toBeGreaterThanOrEqual(8);
    expect(BOARD_TYPE.ownerEdge).toBeLessThanOrEqual(10);
    expect(BOARD_TYPE.tokenDiameter).toBe(48);
    expect(BOARD_TYPE.tokenDiameterDense).toBe(36);
    expect(BOARD_TYPE.tokenSpacingGap).toBe(4);
    expect(BOARD_TYPE.chanceMark).toBe(48);
    expect(BOARD_TYPE.chanceLabel).toBeGreaterThanOrEqual(26);
    expect(BOARD_TYPE.chanceLabel).toBeLessThanOrEqual(28);
    expect(BOARD_TYPE.taxHero).toBe(36);
    expect(BOARD_TYPE.taxName).toBe(27);
    expect(BOARD_TYPE.taxAmount).toBe(30);
    expect(BOARD_TYPE.goHero).toBe(72);
    expect(BOARD_TYPE.goSubline).toBe(28);
    expect(BOARD_TYPE.jailHero).toBe(44);
    expect(BOARD_TYPE.jailSubline).toBe(27);
    expect(BOARD_TYPE.casinoHero).toBe(52);
    expect(BOARD_TYPE.casinoLabel).toBe(36);
    expect(BOARD_TYPE.goToJailHero).toBe(34);
    expect(BOARD_TYPE.mortgagePill).toBe(28);
    expect(BOARD_TYPE.mortgageLabelMin).toBe(27);
    expect(BOARD_TYPE.mortgageBadge).toBe(28);
    expect(BOARD_TYPE.modeRound).toBe(36);
    expect(BOARD_TYPE.turn).toBe(44);
    expect(BOARD_TYPE.turnMin).toBe(27);
    expect(BOARD_TYPE.wordmarkLive).toBe(64);
    expect(BOARD_TYPE.wordmarkBlank).toBe(78);
    expect(BOARD_TYPE.rollTotal).toBe(64);
    expect(BOARD_TYPE.rollLabel).toBe(32);
    expect(BOARD_TYPE.economy).toBe(28);
    expect(CARD_TYPE.slipTitle).toBe(64);
    expect(CARD_TYPE.slipTitleLong).toBe(52);
    expect(CARD_TYPE.slipIdentity).toBe(34);
    expect(CARD_TYPE.slipHeroLabel).toBe(40);
    expect(CARD_TYPE.slipHeroValue).toBe(104);
    expect(CARD_TYPE.slipFooter).toBe(34);
  });

  it("no hard-coded hex colours outside tokens.ts / themes.ts in src/render", () => {
    const renderDir = join(process.cwd(), "src", "render");
    const offenders: string[] = [];
    for (const file of readdirSync(renderDir)) {
      if (!file.endsWith(".ts")) continue;
      if (file === "tokens.ts" || file === "themes.ts") continue;
      const source = readFileSync(join(renderDir, file), "utf8");
      // Catch 3/4/6/8-digit hex literals (CSS-style shorthands included).
      const matches = source.match(/#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g);
      if (matches) offenders.push(`${file}: ${matches.join(", ")}`);
    }
    expect(offenders).toEqual([]);
  });

  it("no font fallback / child-process spawning in the renderer", () => {
    const renderDir = join(process.cwd(), "src", "render");
    for (const file of readdirSync(renderDir)) {
      if (!file.endsWith(".ts")) continue;
      const source = readFileSync(join(renderDir, file), "utf8");
      expect(source, file).not.toMatch(/child_process|execFileSync|execFile\(/);
    }
  });
});

// ---------------------------------------------------------------------------
// Fit tests (bundled fonts, real measureText)
// ---------------------------------------------------------------------------

describe("text fit (all 28 company names at final sizes)", () => {
  ensureFontsRegistered();
  const modern = getBoardTheme("modern");
  const verticalMaxWidth = getCompanyTileLayout(getTileGeometry(21), 1).name.maxWidth;
  const sideMaxWidth = getCompanyTileLayout(getTileGeometry(11), 1).name.maxWidth;

  it("all 28 names fit their board tile on one line at 28-30px Barlow Condensed Bold", () => {
    for (const space of BOARD_SPACES) {
      if (space.kind !== "company") continue;
      const verticalLabel = boardCompanyName(space);
      const verticalSize = fittedSize(verticalLabel, modern.fonts.condensedBold, verticalMaxWidth, 30, 28);
      expect(verticalSize, `${space.name} vertical size`).toBeGreaterThanOrEqual(28);
      expect(measureWidth(verticalLabel, modern.fonts.condensedBold, verticalSize, 700)).toBeLessThanOrEqual(
        verticalMaxWidth,
      );

      const sideSize = fittedSize(space.name, modern.fonts.condensedBold, sideMaxWidth, 30, 28);
      expect(sideSize, `${space.name} side size`).toBeGreaterThanOrEqual(28);
      expect(measureWidth(space.name, modern.fonts.condensedBold, sideSize, 700)).toBeLessThanOrEqual(sideMaxWidth);
    }
  });

  it("only the two top-row long names need board aliases (all other names keep their full name)", () => {
    for (const space of BOARD_SPACES) {
      if (space.kind !== "company") continue;
      const aliased = boardCompanyName(space) !== space.name;
      const fullNameFitsVertical =
        fittedSize(space.name, modern.fonts.condensedBold, verticalMaxWidth, 30, 28) >= 28 &&
        measureWidth(space.name, modern.fonts.condensedBold, 28, 700) <= verticalMaxWidth;
      expect(aliased, space.name).toBe(!fullNameFitsVertical);
    }
    const aliasedIds = BOARD_SPACES.filter((s) => s.kind === "company" && boardCompanyName(s) !== s.name).map(
      (s) => (s as Extract<(typeof BOARD_SPACES)[number], { kind: "company" }>).id,
    );
    expect(aliasedIds.sort()).toEqual(["qatar-airways", "turkish-airlines"]);
  });

  it("every price fits the 112px mono pill at 28px", () => {
    for (const space of BOARD_SPACES) {
      if (space.kind !== "company") continue;
      const width = measureWidth(formatMoney(space.price), modern.fonts.monoBold, BOARD_TYPE.price, 700);
      expect(width, `${space.name} ${formatMoney(space.price)}`).toBeLessThanOrEqual(BOARD_TYPE.pricePillWidth - 4);
    }
  });

  it("all 28 names fit the spotlight title (64px / 52px for long names) and the deed title", () => {
    for (const space of BOARD_SPACES) {
      if (space.kind !== "company") continue;
      const slipSize = space.name.length > 12 ? CARD_TYPE.slipTitleLong : CARD_TYPE.slipTitle;
      expect(measureWidth(space.name, modern.fonts.displayBlack, slipSize, 900), `${space.name} slip`).toBeLessThanOrEqual(800);
      expect(measureWidth(space.name, modern.fonts.displayBlack, CARD_TYPE.deedTitle, 900), `${space.name} deed`).toBeLessThanOrEqual(512 - 44);
    }
  });

  it("tax names + amounts fit their tile boxes at the floor sizes for every token count 0-5", () => {
    for (const position of [4, 38]) {
      const space = BOARD_SPACES[position]!;
      if (space.kind !== "tax") throw new Error("expected tax space");
      for (let count = 0; count <= 5; count += 1) {
        const layout = getSpecialTileLayout(getTileGeometry(position), count);
        const nameSize = fittedSize(
          space.name,
          modern.fonts.condensedBold,
          layout.label.box.w,
          BOARD_TYPE.taxName,
          BOARD_TYPE.taxName,
        );
        expect(nameSize, `#${position} name @${count} tokens`).toBe(BOARD_TYPE.taxName);
        expect(measureWidth(space.name, modern.fonts.condensedBold, nameSize, 700)).toBeLessThanOrEqual(
          layout.label.box.w,
        );
        const amount = formatMoney(space.amount);
        const amountSize = fittedSize(
          amount,
          modern.fonts.monoBold,
          layout.amount!.box.w,
          BOARD_TYPE.taxAmount,
          BOARD_TYPE.taxName,
        );
        expect(amountSize, `#${position} amount @${count} tokens`).toBe(BOARD_TYPE.taxAmount);
        expect(measureWidth(amount, modern.fonts.monoBold, amountSize, 700)).toBeLessThanOrEqual(
          layout.amount!.box.w,
        );
      }
    }
  });

  it("all Chance card titles fit the 560px card headline; corner copy fits its lanes", () => {
    for (const card of Object.values(CHANCE_CARDS)) {
      const size = fittedSize(card.title, modern.fonts.displayBlack, 560 - 92, 44, 28, 900);
      expect(size, card.title).toBeGreaterThanOrEqual(28);
      expect(measureWidth(card.title, modern.fonts.displayBlack, size, 900)).toBeLessThanOrEqual(560 - 92);
    }
    expect(measureWidth("COLLECT $2,000", modern.fonts.condensedBold, BOARD_TYPE.goSubline, 700)).toBeLessThanOrEqual(200);
    expect(measureWidth("JUST VISITING", modern.fonts.condensedBold, BOARD_TYPE.jailSubline, 700)).toBeLessThanOrEqual(200);
    expect(measureWidth("CASINO", modern.fonts.displayBlack, BOARD_TYPE.casinoLabel, 900)).toBeLessThanOrEqual(166);
    expect(measureWidth("GO TO", modern.fonts.displayBlack, BOARD_TYPE.goToJailHero, 900)).toBeLessThanOrEqual(162);
  });

  it("board alias 'Turkish Air' fits at 28px and 'Qatar Air' at 30px", () => {
    expect(measureWidth("Turkish Air", modern.fonts.condensedBold, 28, 700)).toBeLessThanOrEqual(verticalMaxWidth);
    expect(measureWidth("Qatar Air", modern.fonts.condensedBold, 30, 700)).toBeLessThanOrEqual(verticalMaxWidth);
    expect(verticalMaxWidth).toBeGreaterThan(110);
    expect(sideMaxWidth).toBeGreaterThan(160);
  });
});

// ---------------------------------------------------------------------------
// Token anchors: spacing, containment, no label/graphic overlap
// ---------------------------------------------------------------------------

function circleIntersectsRect(
  cx: number,
  cy: number,
  r: number,
  rect: { x: number; y: number; w: number; h: number },
): boolean {
  const nx = Math.max(rect.x, Math.min(cx, rect.x + rect.w));
  const ny = Math.max(rect.y, Math.min(cy, rect.y + rect.h));
  return Math.hypot(cx - nx, cy - ny) < r - 0.01;
}

describe("token anchors (all 40 tiles × 1-5 tokens)", () => {
  it("returns count anchors with spacing ≥ diameter + 4 and keeps tokens inside the tile", () => {
    for (const space of BOARD_SPACES) {
      const geom = getTileGeometry(space.position);
      for (let count = 1; count <= 5; count += 1) {
        const anchors = getTokenAnchors(geom, count);
        const diameter = getTokenDiameter(count);
        const radius = diameter / 2;
        expect(anchors, `#${space.position} count ${count}`).toHaveLength(count);
        for (let i = 0; i < anchors.length; i += 1) {
          const a = anchors[i]!;
          expect(a.x - radius, `#${space.position}/${count} left`).toBeGreaterThanOrEqual(geom.rect.x - 0.05);
          expect(a.x + radius, `#${space.position}/${count} right`).toBeLessThanOrEqual(
            geom.rect.x + geom.rect.w + 0.05,
          );
          expect(a.y - radius, `#${space.position}/${count} top`).toBeGreaterThanOrEqual(geom.rect.y - 0.05);
          expect(a.y + radius, `#${space.position}/${count} bottom`).toBeLessThanOrEqual(
            geom.rect.y + geom.rect.h + 0.05,
          );
          for (let j = i + 1; j < anchors.length; j += 1) {
            const b = anchors[j]!;
            const distance = Math.hypot(a.x - b.x, a.y - b.y);
            expect(distance, `#${space.position}/${count} spacing`).toBeGreaterThanOrEqual(diameter + 4 - 0.01);
          }
        }
      }
    }
  });

  it("tokens never overlap names, prices, seals, corner copy, chance/tax labels or jail bars", () => {
    for (const space of BOARD_SPACES) {
      const geom = getTileGeometry(space.position);
      for (let count = 1; count <= 5; count += 1) {
        const anchors = getTokenAnchors(geom, count);
        const radius = getTokenDiameter(count) / 2;
        const exclusions = getTokenExclusionRects(geom, count);
        expect(exclusions.length, `#${space.position} has exclusion boxes`).toBeGreaterThan(0);
        for (const anchor of anchors) {
          for (const rect of exclusions) {
            expect(
              circleIntersectsRect(anchor.x, anchor.y, radius, rect),
              `#${space.position} (${space.kind}) token at ${anchor.x.toFixed(1)},${anchor.y.toFixed(1)} overlaps box ${JSON.stringify(rect)}`,
            ).toBe(false);
          }
        }
      }
    }
  });

  it("tokens use 48px diameter for 1-3 players and 36px for 4-5", () => {
    expect([1, 2, 3].map(getTokenDiameter)).toEqual([48, 48, 48]);
    expect([4, 5].map(getTokenDiameter)).toEqual([36, 36]);
  });
});

// ---------------------------------------------------------------------------
// Board text floor (7px at 420) + side Chance/Tax layout
// ---------------------------------------------------------------------------

describe("board text floor (≥ 7px at 420) and side Chance/Tax layout", () => {
  const SCALE = 420 / BOARD_CANVAS_SIZE;
  const FLOOR = 7;

  it("every informational board text role is at least 7px at 420", () => {
    const roles: Array<[string, number]> = [
      ["tile company name (min)", BOARD_TYPE.nameMin],
      ["tile price", BOARD_TYPE.price],
      ["band level numeral", BOARD_TYPE.levelNumeral],
      ["mortgage band label (min)", BOARD_TYPE.mortgageLabelMin],
      ["mortgage rounds badge", BOARD_TYPE.mortgageBadge],
      ["side mortgage band text (nominal)", BOARD_TYPE.mortgagePill],
      ["Chance mark", BOARD_TYPE.chanceMark],
      ["Chance word", BOARD_TYPE.chanceLabel],
      ["Tax word", BOARD_TYPE.taxHero],
      ["Tax name", BOARD_TYPE.taxName],
      ["Tax amount", BOARD_TYPE.taxAmount],
      ["GO hero", BOARD_TYPE.goHero],
      ["GO subline", BOARD_TYPE.goSubline],
      ["JAIL word", BOARD_TYPE.jailHero],
      ["JUST VISITING", BOARD_TYPE.jailSubline],
      ["CASINO hero", BOARD_TYPE.casinoHero],
      ["CASINO word", BOARD_TYPE.casinoLabel],
      ["GO TO JAIL word", BOARD_TYPE.goToJailHero],
      ["centre mode/round", BOARD_TYPE.modeRound],
      ["centre turn (min)", BOARD_TYPE.turnMin],
      ["centre roll total", BOARD_TYPE.rollTotal],
      ["centre roll label", BOARD_TYPE.rollLabel],
      ["centre economy line", BOARD_TYPE.economy],
      ["centre wordmark (live)", BOARD_TYPE.wordmarkLive],
      ["centre wordmark (template)", BOARD_TYPE.wordmarkBlank],
    ];
    for (const [role, size] of roles) {
      expect(size * SCALE, `${role} = ${size}px canvas`).toBeGreaterThanOrEqual(FLOOR - 1e-9);
    }
  });

  it("exempts only explicitly decorative board text (and non-text glyphs)", () => {
    // The centre brand tagline is brand flavour, not game information.
    expect(BOARD_TYPE.brandTagline * SCALE).toBeLessThan(FLOOR);
    // Level/branch glyphs are iconography, not text; owner seal numerals are a redundant
    // ornament (the shape + edge + fill carry ownership).
    const sealNumeralSize = (BOARD_TYPE.ownerSeal / 2) * 1.02;
    expect(sealNumeralSize * SCALE).toBeLessThan(FLOOR);
  });

  it("side Chance/Tax copy is centred with no tokens and sized to the token count otherwise", () => {
    for (const position of [17, 33, 36, 38]) {
      const geom = getTileGeometry(position);
      const kind = BOARD_SPACES[position]!.kind;
      expect(kind).toBe(position === 38 ? "tax" : "chance");
      expect(geom.side).toBe(position === 17 ? "left" : "right");
      const zero = getSpecialTileLayout(geom, 0);
      expect(zero.tokens.anchors).toHaveLength(0);
      expect(zero.label.cx).toBeCloseTo(geom.rect.x + geom.rect.w / 2, 5);
      expect(zero.label.box.x).toBeCloseTo(geom.rect.x + 4, 5);
      expect(zero.label.box.w).toBeGreaterThan(200);

      for (let count = 1; count <= 5; count += 1) {
        const layout = getSpecialTileLayout(geom, count);
        const diameter = getTokenDiameter(count);
        expect(layout.tokens.anchors).toHaveLength(count);
        // Copy column and token lane never overlap (≥ 4px gap).
        const leftmostTokenEdge = Math.min(...layout.tokens.anchors.map((a) => a.x)) - diameter / 2;
        expect(layout.label.box.x + layout.label.box.w).toBeLessThanOrEqual(leftmostTokenEdge - 3.9);
        expect(layout.label.box.w).toBeGreaterThanOrEqual(110);
      }
    }
  });

  it("side Tax name stays at 27px (7.09px @420) for every token count", () => {
    for (let count = 0; count <= 5; count += 1) {
      const layout = getSpecialTileLayout(getTileGeometry(38), count);
      expect(layout.label.box.w).toBeGreaterThanOrEqual(110);
      const width = measureWidth("Luxury Tax", getBoardTheme("modern").fonts.condensedBold, BOARD_TYPE.taxName, 700);
      expect(width).toBeLessThanOrEqual(layout.label.box.w);
    }
  });

  it("documents the band overlap policy: only dense clusters may sit on company bands", () => {
    for (const space of BOARD_SPACES) {
      if (space.kind !== "company") continue;
      const geom = getTileGeometry(space.position);
      const band = geom.bandRect!;
      const vertical = geom.side === "top" || geom.side === "bottom";
      for (let count = 1; count <= 5; count += 1) {
        const radius = getTokenDiameter(count) / 2;
        const anchors = getTokenAnchors(geom, count);
        const touchesBand = anchors.some((a) => circleIntersectsRect(a.x, a.y, radius, band));
        const expected = vertical ? count >= 3 : count >= 5;
        expect(touchesBand, `#${space.position} ${geom.side} count ${count}`).toBe(expected);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Shared vocabulary (labels.ts)
// ---------------------------------------------------------------------------

describe("shared labels + rent ladder", () => {
  it("uses one tier vocabulary across deed, slip and tests", () => {
    const space = BOARD_SPACES.find((s) => s.kind === "company" && s.id === "instagram")!;
    if (space.kind !== "company") throw new Error("expected company");
    expect(rentLadder(space).map((row: RentLadderRow) => row.label)).toEqual([
      "Base rent",
      "Full group · 2×",
      "1 branch",
      "2 branches",
      "3 branches",
      "4 branches",
      "Corporation",
    ]);
    expect(rentLadder(space).map((row) => row.value)).toEqual([
      "$140",
      "$280",
      "$700",
      "$2,000",
      "$5,500",
      "$7,500",
      "$9,500",
    ]);
    expect(deedRentRows(space)).toHaveLength(7);
    expect(tierLabel({ kind: "building", level: 5 })).toBe("Corporation");
    expect(tierLabel({ kind: "finance", count: 3 })).toBe("3 finance owned");
    expect(tierLabel({ kind: "industry", count: 2 })).toBe("2 industries owned");
    expect(tierKey({ kind: "full-group" })).toBe("full-group");
    expect(nextRentTier(space, { kind: "base" })).toEqual({ kind: "full-group" });
    expect(nextRentTier(space, { kind: "building", level: 5 })).toBeNull();
  });

  it("finance and industry ladders use canonical labels + worked examples", () => {
    const visa = BOARD_SPACES.find((s) => s.kind === "company" && s.id === "visa")!;
    if (visa.kind !== "company") throw new Error("expected company");
    const financeRows = deedRentRows(visa);
    expect(financeRows.map((row) => row.label)).toEqual([
      "1 finance owned",
      "2 finance owned",
      "3 finance owned",
      "4 finance owned",
    ]);
    expect(financeRows.map((row) => row.value)).toEqual(["$250", "$500", "$1,000", "$2,000"]);
    expect(financeRows.some((row) => row.example)).toBe(false);

    const dhl = BOARD_SPACES.find((s) => s.kind === "company" && s.id === "dhl")!;
    if (dhl.kind !== "company") throw new Error("expected company");
    const industryRows = deedRentRows(dhl);
    expect(industryRows.slice(0, 2).map((row) => row.label)).toEqual([
      "1 industry owned",
      "2 industries owned",
    ]);
    expect(industryRows.slice(0, 2).map((row) => row.value)).toEqual(["100× dice roll", "250× dice roll"]);
    expect(industryRows.filter((row) => row.example).map((row) => row.value)).toEqual(["$700", "$1,750"]);
    expect(rentLadder(dhl)).toHaveLength(2);
  });

  it("group names come from the engine and money is full $N,NNN everywhere", () => {
    for (const group of GROUP_IDS) {
      expect(PROPERTY_GROUPS[group].name.length).toBeGreaterThan(0);
    }
    expect(formatMoney(1800)).toBe("$1,800");
    expect(formatMoney(0)).toBe("$0");
    expect(formatMoney(11250)).toBe("$11,250");
    expect(formatMoney(999)).toBe("$999");
    for (const space of BOARD_SPACES) {
      if (space.kind !== "company") continue;
      const labels = [
        ...rentLadder(space).map((row) => row.label),
        ...rentLadder(space).map((row) => row.value),
        formatMoney(space.price),
      ];
      for (const label of labels) {
        expect(label, space.name).not.toMatch(/\$\d+K\b|r LEFT|\bM:\d|BARE LOT|\bPOT\b/);
      }
    }
  });

  it("mortgage copy uses words (banner) and a compact pill (board)", () => {
    expect(mortgageBanner(4)).toBe("Mortgaged · forced auction in 4 rounds");
    expect(mortgageBanner(1)).toBe("Mortgaged · forced auction in 1 round");
    expect(mortgageBanner(null)).toBe("Mortgaged · no rent");
    expect(mortgagePill(4)).toBe("MORTGAGED · 4r");
    expect(mortgagePill(null)).toBe("MORTGAGED");
    expect(mortgageBanner(4)).not.toMatch(/r LEFT/);
  });

  it("Chance cards: title = action, body = only the extra clause", () => {
    expect(chanceCardTitle("advance_to_tesla")).toBe("Advance to Tesla");
    expect(chanceCardExtra("advance_to_tesla")).toBe("Collect salary if you pass GO.");
    expect(chanceCardExtra("advance_to_tesla")).not.toContain("Advance to Tesla");
    expect(chanceCardExtra("casino_trip")).toBe("Collect salary if you pass GO.");
    expect(chanceCardExtra("advance_to_amazon")).toBe("Collect salary if you pass GO.");
    expect(chanceCardExtra("advance_to_mcdonalds")).toBe("Collect salary if you pass GO.");
    expect(chanceCardExtra("advance_to_go")).not.toContain("Move straight to GO");
    expect(chanceCardExtra("go_to_jail")).toBe("Do not pass GO, do not collect salary.");
    for (const id of Object.keys(CHANCE_CARDS)) {
      expect(chanceCardExtra(id as keyof typeof CHANCE_CARDS).length).toBeGreaterThan(0);
    }
    expect(CHANCE_CARD_DESTINATIONS.advance_to_tesla).toBe(31);
    expect(CHANCE_CARD_DESTINATIONS.casino_trip).toBe(20);
  });
});

// ---------------------------------------------------------------------------
// Landing-slip hero state derivation
// ---------------------------------------------------------------------------

describe("buildSlipModel hero states", () => {
  it("unowned company → PRICE with auction opening at 10%", () => {
    const state = baseState();
    const model = buildSlipModel(5, state); // Visa (unowned)
    expect(model.hero.kind).toBe("price");
    expect(model.hero.label).toBe("PRICE");
    expect(model.hero.value).toBe("$2,000");
    expect(model.hero.subline).toBe("Auction opens at $200");
    expect(model.identity).toContain("Unowned");
    expect(model.ownerSeal).toBeNull();
    expect(model.current.tag).toBe("IF OWNED");
    expect(model.current.label).toBe("1 finance owned");
    expect(model.next?.label).toBe("2 finance owned");
  });

  it("current player's company → YOUR COMPANY + current rent", () => {
    const state = baseState();
    state.properties[18]!.ownerId = "p1";
    state.properties[16]!.ownerId = "p1";
    state.properties[19]!.ownerId = "p1";
    state.properties[18]!.buildingLevel = 4;
    state.players[0]!.position = 18;
    state.players[0]!.inJail = false;
    state.phase = { kind: "post_roll" };
    const model = buildSlipModel(18, state);
    expect(model.hero.kind).toBe("your-company");
    expect(model.hero.label).toBe("YOUR COMPANY");
    expect(model.hero.value).toBe("$7,500");
    expect(model.hero.subline).toBe("Current rent · 4 branches");
    expect(model.current.label).toBe("4 branches");
    expect(model.next?.label).toBe("Corporation");
    expect(model.current.value).toBe("$7,500");
    expect(model.next?.value).toBe("$9,500");
    expect(model.ownerSeal?.shape).toBe("diamond");
    expect(model.ownerSeal?.seat).toBe(1);
    expect(model.identity).toBe("Social Networks · Owned by Alice");
    expect(model.footer).toBe("Build $1,000 · Mortgage $900 · Unmortgage $1,080");
  });

  it("mortgaged company → MORTGAGED / NO RENT with forced-auction countdown", () => {
    const state = baseState();
    state.properties[3]!.ownerId = "p2";
    state.properties[3]!.mortgaged = true;
    state.properties[3]!.mortgageRoundsLeft = 4;
    state.players[0]!.position = 3;
    state.phase = { kind: "post_roll" };
    const model = buildSlipModel(3, state);
    expect(model.hero.kind).toBe("mortgaged");
    expect(model.hero.label).toBe("MORTGAGED");
    expect(model.hero.value).toBe("NO RENT");
    expect(model.hero.subline).toBe("Forced auction in 4 rounds");
    expect(model.mortgaged).toBe(true);
    expect(model.mortgageBanner).toBe("Mortgaged · forced auction in 4 rounds");
    // No rent is collectable while mortgaged: never show a CURRENT tier row.
    expect(model.current.tag).toBe("WHEN UNMORTGAGED");
    expect(model.current.label).toBe("Base rent");
    expect(model.next?.tag).toBe("NEXT");
    expect(model.next?.label).toBe("Full group · 2×");
  });

  it("other owner + rent debt phase → RENT DUE (gross rent)", () => {
    const state = baseState();
    state.properties[18]!.ownerId = "p2";
    state.players[0]!.position = 18;
    state.players[1]!.inJail = false;
    state.phase = {
      kind: "debt",
      debtorId: "p1",
      creditorId: "p2",
      amountOwed: 140,
      reason: "rent",
      isRent: true,
      deadlineMs: null,
      onResolved: { type: "post_roll" },
    };
    const model = buildSlipModel(18, state);
    expect(model.hero.kind).toBe("rent-due");
    expect(model.hero.label).toBe("RENT DUE");
    expect(model.hero.value).toBe("$140");
    expect(model.hero.subline).toBe("Gross rent · Base rent · paid to Bob");
  });

  it("other owner after landing → RENT PAID; viewed from elsewhere → RENT DUE", () => {
    const state = baseState();
    state.properties[18]!.ownerId = "p2";
    state.players[0]!.position = 18;
    state.players[1]!.inJail = false;
    state.phase = { kind: "post_roll" };
    const paid = buildSlipModel(18, state);
    expect(paid.hero.kind).toBe("rent-paid");
    expect(paid.hero.label).toBe("RENT PAID");
    expect(paid.hero.value).toBe("$140");

    state.players[0]!.position = 0;
    const viewed = buildSlipModel(18, state);
    expect(viewed.hero.kind).toBe("rent-due");
    expect(viewed.hero.label).toBe("RENT DUE");
    expect(viewed.hero.subline).toContain("Rent if landed");
  });

  it("owner in Jail → NO RENT (or YOUR COMPANY $0 when the viewer owns it)", () => {
    const state = baseState();
    state.properties[18]!.ownerId = "p2";
    state.players[1]!.inJail = true;
    state.players[0]!.position = 18;
    state.phase = { kind: "post_roll" };
    const other = buildSlipModel(18, state);
    expect(other.hero.kind).toBe("no-rent");
    expect(other.hero.label).toBe("NO RENT");
    expect(other.hero.value).toBe("$0");
    expect(other.hero.subline).toBe("Bob is in Jail · no rent collected");

    state.properties[18]!.ownerId = "p1";
    state.players[0]!.inJail = true;
    const own = buildSlipModel(18, state);
    expect(own.hero.kind).toBe("no-rent");
    expect(own.hero.label).toBe("YOUR COMPANY");
    expect(own.hero.value).toBe("$0");
    expect(other.current.tag).toBe("WHEN OUT OF JAIL");
    expect(own.current.tag).toBe("WHEN OUT OF JAIL");
    expect(other.current.tag).not.toBe("CURRENT");
    expect(own.current.tag).not.toBe("CURRENT");
  });

  it("never tags a tier CURRENT when no rent is collectable (mortgaged / owner in Jail / unowned)", () => {
    const state = baseState();
    // Unowned (PRICE hero).
    const unowned = buildSlipModel(5, state);
    expect(unowned.hero.kind).toBe("price");
    expect([unowned.current.tag, unowned.next?.tag].filter(Boolean)).not.toContain("CURRENT");

    // Mortgaged, owner not in Jail.
    state.properties[3]!.ownerId = "p2";
    state.properties[3]!.mortgaged = true;
    state.properties[3]!.mortgageRoundsLeft = 4;
    state.phase = { kind: "post_roll" };
    const mortgaged = buildSlipModel(3, state);
    expect(mortgaged.hero.kind).toBe("mortgaged");
    expect([mortgaged.current.tag, mortgaged.next?.tag].filter(Boolean)).not.toContain("CURRENT");

    // Mortgaged + owner in Jail.
    state.players[1]!.inJail = true;
    const mortgagedJailed = buildSlipModel(3, state);
    expect(mortgagedJailed.hero.kind).toBe("mortgaged");
    expect(mortgagedJailed.current.tag).toBe("WHEN RENTABLE");
    expect([mortgagedJailed.current.tag, mortgagedJailed.next?.tag].filter(Boolean)).not.toContain("CURRENT");

    // Owner in Jail, not mortgaged.
    state.properties[3]!.mortgaged = false;
    state.properties[3]!.mortgageRoundsLeft = null;
    const jailed = buildSlipModel(3, state);
    expect(jailed.hero.kind).toBe("no-rent");
    expect(jailed.current.tag).toBe("WHEN OUT OF JAIL");
    expect([jailed.current.tag, jailed.next?.tag].filter(Boolean)).not.toContain("CURRENT");
  });

  it("keeps CURRENT on rent-collectable states (your company / rent due / rent paid)", () => {
    const state = baseState();
    state.properties[16]!.ownerId = "p2";
    state.properties[18]!.ownerId = "p2";
    state.players[1]!.inJail = false;
    state.phase = { kind: "post_roll" };
    state.players[0]!.position = 18;
    expect(buildSlipModel(18, state).current.tag).toBe("CURRENT"); // RENT PAID

    state.phase = {
      kind: "debt",
      debtorId: "p1",
      creditorId: "p2",
      amountOwed: 140,
      reason: "rent",
      isRent: true,
      deadlineMs: null,
      onResolved: { type: "post_roll" },
    };
    expect(buildSlipModel(18, state).current.tag).toBe("CURRENT"); // RENT DUE

    state.phase = { kind: "post_roll" };
    state.properties[16]!.ownerId = "p1";
    state.players[0]!.position = 16;
    const own = buildSlipModel(16, state);
    expect(own.hero.kind).toBe("your-company");
    expect(own.current.tag).toBe("CURRENT");
  });

  it("unowned / no-state models are identical (static spotlight preview = PRICE)", () => {
    const state = baseState();
    const withState = buildSlipModel(18, state);
    const staticModel = buildSlipModel(18);
    expect(staticModel.hero.kind).toBe("price");
    expect(withState.hero.kind).toBe("price");
    expect(withState.hero.value).toBe("$1,800");
    expect(withState.hero.subline).toBe("Auction opens at $180");
    expect(staticModel.hero.subline).toBe("Auction opens at $180");
    expect(staticModel.identity).toBe("Social Networks · Unowned");
  });

  it("industry hero uses the actual dice roll for its cash value", () => {
    const state = baseState();
    state.properties[12]!.ownerId = "p1"; // DHL
    state.players[0]!.inJail = false;
    state.players[0]!.position = 12;
    state.properties[28]!.ownerId = "p1"; // FedEx -> both industries
    state.lastRoll = { die1: 3, die2: 4, speedDie: null, isDoubles: false, isTriple: false, total: 7 };
    state.phase = { kind: "post_roll" };
    const model = buildSlipModel(12, state);
    expect(model.hero.kind).toBe("your-company");
    expect(model.hero.value).toBe("$1,750");
    expect(model.current.label).toBe("2 industries owned");
    expect(model.current.value).toBe("$1,750");
    expect(model.next).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Brand avatar
// ---------------------------------------------------------------------------

describe("bot emblem avatar", () => {
  it("rasterizes the SVG emblem at 512/64/48/32 with transparent corners", async () => {
    const { renderBrandAvatarPng, resolveBrandLogoPath } = await import("../src/render/index.js");
    expect(resolveBrandLogoPath().endsWith("assets/branding/bot-logo.svg")).toBe(true);
    const png = renderBrandAvatarPng(512);
    const image = await loadImage(png);
    expect(image.width).toBe(512);
    expect(image.height).toBe(512);
    const canvas = createCanvas(512, 512);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0);
    const data = ctx.getImageData(0, 0, 512, 512).data;
    let opaque = 0;
    let transparent = 0;
    let gold = 0;
    let darkGreen = 0;
    let teal = 0;
    let red = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i]!;
      const g = data[i + 1]!;
      const b = data[i + 2]!;
      const a = data[i + 3]!;
      if (a === 255) opaque += 1;
      else if (a === 0) transparent += 1;
      if (a > 200 && r > 200 && g > 140 && b < 150) gold += 1;
      if (a > 200 && g > 50 && g < 150 && r < 80 && b < 110 && g > r) darkGreen += 1;
      if (a > 200 && g > 170 && r < 150 && b > 120 && b < 235) teal += 1;
      if (a > 200 && r > 140 && g < 90 && b < 100) red += 1;
    }
    // The badge is a circle: opaque field, transparent corners, gold coin ring, emerald core.
    expect(opaque).toBeGreaterThan(160_000);
    expect(transparent).toBeGreaterThan(70_000);
    expect(gold).toBeGreaterThan(15_000);
    expect(darkGreen).toBeGreaterThan(35_000);
    expect(teal).toBeGreaterThan(800);
    expect(red).toBeGreaterThan(3_000);
    const corner = ctx.getImageData(0, 0, 1, 1).data;
    expect(corner[3]).toBe(0);
    const center = ctx.getImageData(256, 256, 1, 1).data;
    expect(center[3]).toBe(255);
    for (const size of [128, 64, 48, 32]) {
      const small = await loadImage(renderBrandAvatarPng(size));
      expect(small.width).toBe(size);
      expect(small.height).toBe(size);
    }
    // The committed avatar is generated from the SVG, byte for byte.
    expect(readFileSync(join(process.cwd(), "assets", "branding", "bot-pfp.png")).equals(png)).toBe(true);
    expect(existsSync(join(process.cwd(), "assets", "branding", "bot-logo.svg"))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Preview inventory (generated by scripts/generate-assets.ts)
// ---------------------------------------------------------------------------

describe("committed preview inventory", () => {
  it("has the full preview set generated by the asset script", () => {
    const previewDir = join(process.cwd(), "assets", "previews");
    for (const file of [
      "modern-showcase.png",
      "vintage-showcase.png",
      "spotlight-modern-company.png",
      "spotlight-vintage-company.png",
      "spotlight-modern-visa.png",
      "spotlight-modern-chance.png",
      "spotlight-vintage-jail.png",
      "spotlight-modern-casino.png",
      "deed-modern-tiktok.png",
      "deed-vintage-microsoft.png",
      "deed-modern-walmart-mortgaged.png",
      "deed-vintage-walmart-mortgaged.png",
      "chance-modern-tesla.png",
      "space-modern-casino.png",
      "system-sheet.png",
      "dice-modern-preview.png",
    ]) {
      expect(existsSync(join(previewDir, file)), file).toBe(true);
    }
    expect(existsSync(join(process.cwd(), "assets", "branding", "bot-pfp.png"))).toBe(true);
    expect(existsSync(join(process.cwd(), "assets", "modern", "board.png"))).toBe(true);
    expect(existsSync(join(process.cwd(), "assets", "vintage", "board.png"))).toBe(true);
  });

  it("system sheet has the documented size", async () => {
    const buffer = readFileSync(join(process.cwd(), "assets", "previews", "system-sheet.png"));
    const image = await loadImage(buffer);
    expect({ width: image.width, height: image.height }).toEqual({ width: 1400, height: 1000 });
  });

  it("brand avatar file is 512x512", async () => {
    const buffer = readFileSync(join(process.cwd(), "assets", "branding", "bot-pfp.png"));
    const image = await loadImage(buffer);
    expect({ width: image.width, height: image.height }).toEqual({ width: 512, height: 512 });
  });
});
