import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GlobalFonts, loadImage } from "@napi-rs/canvas";
import { describe, expect, it, vi } from "vitest";
import {
  BOARD_SPACES,
  PROPERTY_GROUPS,
  createGame,
  createSeededRng,
  type ChanceCardId,
  type GameState,
} from "../src/engine/index.js";
import {
  BOARD_THEME_IDS,
  BUNDLED_FONTS,
  BUNDLED_FONT_LICENSES,
  GuildThemeStore,
  ensureFontsRegistered,
  getActiveRentTier,
  getBoardTheme,
  missingFontFiles,
  renderBoardPng,
  renderBoardPngAsync,
  renderBoardSpotlightPng,
  renderBrandAvatarPng,
  renderDeedCardPng,
  renderDiceRollPng,
  renderSpaceCardPng,
  resolveFontDir,
  type BoardThemeId,
} from "../src/render/index.js";

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function createRenderTestState(): GameState {
  return createGame({
    id: "render-test",
    mode: "speed",
    players: [
      { id: "p1", name: "Alice" },
      { id: "p2", name: "Bob" },
    ],
    rng: createSeededRng(1),
  });
}

async function imageDimensions(png: Buffer): Promise<{ width: number; height: number }> {
  const image = await loadImage(png);
  return { width: image.width, height: image.height };
}

describe("board renderer & guild theme store", () => {
  it("renders valid PNG buffers for both modern and vintage themes (blank & live state)", async () => {
    const state = createRenderTestState();

    for (const themeId of BOARD_THEME_IDS) {
      const blank = renderBoardPng(themeId);
      const live = renderBoardPng(themeId, state, 1000);
      expect(blank.subarray(0, 8)).toEqual(PNG_MAGIC);
      expect(live.subarray(0, 8)).toEqual(PNG_MAGIC);
      expect(live.length).toBeGreaterThan(50_000);
      await expect(imageDimensions(blank)).resolves.toEqual({ width: 1600, height: 1600 });
      await expect(imageDimensions(live)).resolves.toEqual({ width: 1600, height: 1600 });
    }
  });

  it("renders deed, space, dice, and spotlight PNGs with documented dimensions in both themes", async () => {
    const state = createRenderTestState();
    const roll = { die1: 5, die2: 3, speedDie: null, isDoubles: false, isTriple: false, total: 8 };

    for (const themeId of BOARD_THEME_IDS) {
      const deed = renderDeedCardPng(themeId, 18, state);
      const space = renderSpaceCardPng(themeId, 0, { state });
      const dice = renderDiceRollPng(themeId, roll, "Alice");
      const spotlight = await renderBoardSpotlightPng(themeId, state, 18, { nowMs: 1000 });

      for (const png of [deed, space, dice, spotlight]) {
        expect(png.subarray(0, 8)).toEqual(PNG_MAGIC);
      }
      await expect(imageDimensions(deed)).resolves.toEqual({ width: 560, height: 700 });
      await expect(imageDimensions(space)).resolves.toEqual({ width: 560, height: 460 });
      await expect(imageDimensions(dice)).resolves.toEqual({ width: 680, height: 220 });
      await expect(imageDimensions(spotlight)).resolves.toEqual({ width: 1600, height: 1600 });
    }
  });

  it("renders the bot emblem avatar from its SVG source at 512 and Discord sizes", async () => {
    for (const size of [512, 64, 48, 32]) {
      const png = renderBrandAvatarPng(size);
      expect(png.subarray(0, 8)).toEqual(PNG_MAGIC);
      await expect(imageDimensions(png)).resolves.toEqual({ width: size, height: size });
    }
  });

  it("highlights a Chance card's destination tile without changing the Chance card overlay", async () => {
    const state = createRenderTestState();
    const chance = BOARD_SPACES.find((space) => space.kind === "chance")!;
    const chanceOnly = await renderBoardSpotlightPng("modern", state, chance.position, {
      nowMs: 1000,
      chanceCardId: "advance_to_tesla",
    });
    const withDestination = await renderBoardSpotlightPng("modern", state, chance.position, {
      nowMs: 1000,
      chanceCardId: "advance_to_tesla",
      destinationPosition: 31,
    });
    expect(withDestination.subarray(0, 8)).toEqual(PNG_MAGIC);
    await expect(imageDimensions(withDestination)).resolves.toEqual({ width: 1600, height: 1600 });
    expect(withDestination.equals(chanceOnly)).toBe(false);
  });

  it("renders spotlight overlays for companies, corners, jail, and Chance cards", async () => {
    const state = createRenderTestState();
    const chancePosition = BOARD_SPACES.find((space) => space.kind === "chance")!.position;
    const cases: Array<{
      label: string;
      position: number;
      options: { nowMs: number; chanceCardId?: ChanceCardId };
    }> = [
      { label: "company", position: 18, options: { nowMs: 1000 } },
      { label: "corner", position: 0, options: { nowMs: 1000 } },
      { label: "jail", position: 10, options: { nowMs: 1000 } },
      {
        label: "chance",
        position: chancePosition,
        options: { nowMs: 1000, chanceCardId: "advance_to_tesla" },
      },
    ];

    const outputs = new Map<string, Buffer>();
    for (const entry of cases) {
      const png = await renderBoardSpotlightPng("modern", state, entry.position, entry.options);
      expect(png.subarray(0, 8)).toEqual(PNG_MAGIC);
      await expect(imageDimensions(png)).resolves.toEqual({ width: 1600, height: 1600 });
      outputs.set(entry.label, png);
    }

    expect(outputs.get("company")!.equals(outputs.get("corner")!)).toBe(false);
    expect(outputs.get("jail")!.equals(outputs.get("chance")!)).toBe(false);
  });

  it("renders the board asynchronously, yields to the event loop, and matches sync bytes", async () => {
    const state = createRenderTestState();
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
    }, 5);
    const asyncPng = await renderBoardPngAsync("modern", state, 1000).finally(() =>
      clearInterval(timer),
    );

    expect(asyncPng.subarray(0, 8)).toEqual(PNG_MAGIC);
    await expect(imageDimensions(asyncPng)).resolves.toEqual({ width: 1600, height: 1600 });
    expect(ticks).toBeGreaterThan(0);

    const syncPng = renderBoardPng("modern", state, 1000);
    expect(asyncPng.equals(syncPng)).toBe(true);
  });

  it("uses the current time for the live HUD when nowMs is omitted, while honoring explicit nowMs", async () => {
    const state = createRenderTestState();
    state.createdAtMs = 0;
    state.clockStartedAtMs = 0;
    state.elapsedActiveMs = 0;
    state.turnStartedAtMs = 0;
    state.paused = false;
    const farFuture = 1_000_000_000_000;

    const fresh = renderBoardPng("modern", state);
    const explicitFarFuture = renderBoardPng("modern", state, farFuture);
    const stale = renderBoardPng("modern", state, 0);
    expect(fresh.equals(explicitFarFuture)).toBe(true);
    expect(fresh.equals(stale)).toBe(false);

    // A jail spotlight without a card overlay leaves the center HUD visible.
    const spotlightFresh = await renderBoardSpotlightPng("modern", state, 10, {
      overlayCard: false,
    });
    const spotlightFarFuture = await renderBoardSpotlightPng("modern", state, 10, {
      overlayCard: false,
      nowMs: farFuture,
    });
    const spotlightStale = await renderBoardSpotlightPng("modern", state, 10, {
      overlayCard: false,
      nowMs: 0,
    });
    expect(spotlightFresh.equals(spotlightFarFuture)).toBe(true);
    expect(spotlightFresh.equals(spotlightStale)).toBe(false);
  });

  it("persists per-guild theme toggles for server moderators", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "monopolymon-themes-"));
    try {
      const storePath = join(tempDir, "themes.json");
      const store = new GuildThemeStore(storePath, "modern");
      expect(store.getThemeId("guild-1")).toBe("modern");

      store.setTheme("guild-1", "vintage");
      expect(store.getThemeId("guild-1")).toBe("vintage");
      expect(store.getThemeId("guild-2")).toBe("modern");

      // Reload from disk to confirm persistence
      const reloaded = new GuildThemeStore(storePath, "modern");
      expect(reloaded.getThemeId("guild-1")).toBe("vintage");
      expect(reloaded.getTheme("guild-1").id).toBe("vintage");
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("saves atomically and leaves no temp files behind", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "monopolymon-themes-"));
    try {
      const storePath = join(tempDir, "themes.json");
      const store = new GuildThemeStore(storePath, "modern");
      store.setTheme("guild-1", "vintage");
      store.setTheme("guild-2", "modern");

      expect(readdirSync(tempDir)).toEqual(["themes.json"]);
      expect(JSON.parse(readFileSync(storePath, "utf8"))).toEqual({
        "guild-1": "vintage",
        "guild-2": "modern",
      });
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("keeps the previous cache when a theme save fails", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "monopolymon-themes-"));
    try {
      // A regular file in place of a directory makes mkdir/write fail.
      const blocker = join(tempDir, "blocker");
      writeFileSync(blocker, "not a directory", "utf8");
      const store = new GuildThemeStore(join(blocker, "themes.json"), "modern");

      expect(store.getThemeId("guild-1")).toBe("modern");
      expect(() => store.setTheme("guild-1", "vintage")).toThrow();
      expect(store.getThemeId("guild-1")).toBe("modern");
      expect(readdirSync(tempDir)).toEqual(["blocker"]);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("ignores invalid theme entries while keeping valid ones and warns", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "monopolymon-themes-"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const storePath = join(tempDir, "themes.json");
      writeFileSync(
        storePath,
        JSON.stringify({ "guild-1": "vintage", "guild-2": "neon", "guild-3": 7 }),
        "utf8",
      );

      const store = new GuildThemeStore(storePath, "modern");
      expect(store.getThemeId("guild-1")).toBe("vintage");
      expect(store.getThemeId("guild-2")).toBe("modern");
      expect(store.getThemeId("guild-3")).toBe("modern");
      expect(warn).toHaveBeenCalled();
      // Valid JSON is edited in place, not quarantined.
      expect(existsSync(storePath)).toBe(true);
      expect(readdirSync(tempDir).filter((name) => name.includes(".corrupt-"))).toEqual([]);

      expect(() => store.setTheme("guild-1", "neon" as BoardThemeId)).toThrow(/Unknown board theme/);
      expect(store.getThemeId("guild-1")).toBe("vintage");
    } finally {
      warn.mockRestore();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("quarantines a corrupt theme file, warns, and starts from defaults", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "monopolymon-themes-"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const storePath = join(tempDir, "themes.json");
      const corruptContents = "{ definitely not json";
      writeFileSync(storePath, corruptContents, "utf8");

      const store = new GuildThemeStore(storePath, "modern");
      expect(store.getThemeId("guild-1")).toBe("modern");
      expect(warn).toHaveBeenCalled();
      expect(existsSync(storePath)).toBe(false);

      const quarantined = readdirSync(tempDir).filter((name) =>
        name.startsWith("themes.json.corrupt-"),
      );
      expect(quarantined).toHaveLength(1);
      expect(readFileSync(join(tempDir, quarantined[0]!), "utf8")).toBe(corruptContents);

      store.setTheme("guild-1", "vintage");
      expect(JSON.parse(readFileSync(storePath, "utf8"))).toEqual({ "guild-1": "vintage" });
      expect(readdirSync(tempDir)).toHaveLength(2);
    } finally {
      warn.mockRestore();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe("getActiveRentTier (rent highlight rules)", () => {
  const buildablePosition = PROPERTY_GROUPS.supermarkets.positions[0]!;
  const buildableSibling = PROPERTY_GROUPS.supermarkets.positions[1]!;
  const financePositions = PROPERTY_GROUPS.finance.positions;
  const industryPositions = PROPERTY_GROUPS.industry.positions;

  function ownedBuildableState(): GameState {
    const state = createRenderTestState();
    state.properties[buildablePosition]!.ownerId = "p1";
    return state;
  }

  it("returns null for every unowned company", () => {
    const state = createRenderTestState();
    for (const space of BOARD_SPACES) {
      if (space.kind !== "company") continue;
      expect(getActiveRentTier(state, space.position)).toBeNull();
    }
  });

  it("highlights base rent for an owned bare company", () => {
    const state = ownedBuildableState();
    expect(getActiveRentTier(state, buildablePosition)).toEqual({ kind: "base" });
  });

  it("highlights full-group rent only with the whole group owned and unmortgaged", () => {
    const state = ownedBuildableState();
    state.properties[buildableSibling]!.ownerId = "p1";
    expect(getActiveRentTier(state, buildablePosition)).toEqual({ kind: "full-group" });

    // A sibling mortgage breaks double rent for the whole group.
    state.properties[buildableSibling]!.mortgaged = true;
    expect(getActiveRentTier(state, buildablePosition)).toEqual({ kind: "base" });

    // A sibling owned by someone else is not a full group either.
    state.properties[buildableSibling]!.mortgaged = false;
    state.properties[buildableSibling]!.ownerId = "p2";
    expect(getActiveRentTier(state, buildablePosition)).toEqual({ kind: "base" });
  });

  it("returns null for a mortgaged company", () => {
    const state = ownedBuildableState();
    state.properties[buildableSibling]!.ownerId = "p1";
    state.properties[buildablePosition]!.mortgaged = true;
    expect(getActiveRentTier(state, buildablePosition)).toBeNull();
  });

  it("returns null when the owner is in Jail, even with a full group or buildings", () => {
    const state = ownedBuildableState();
    state.properties[buildableSibling]!.ownerId = "p1";
    state.properties[buildablePosition]!.buildingLevel = 2;
    expect(getActiveRentTier(state, buildablePosition)).toEqual({ kind: "building", level: 2 });

    state.players.find((player) => player.id === "p1")!.inJail = true;
    expect(getActiveRentTier(state, buildablePosition)).toBeNull();
    state.properties[buildablePosition]!.buildingLevel = 0;
    expect(getActiveRentTier(state, buildablePosition)).toBeNull();
  });

  it("highlights the active building level and returns null when mortgaged", () => {
    const state = ownedBuildableState();
    state.properties[buildableSibling]!.ownerId = "p1";
    for (const level of [1, 2, 3, 4, 5] as const) {
      state.properties[buildablePosition]!.buildingLevel = level;
      expect(getActiveRentTier(state, buildablePosition)).toEqual({ kind: "building", level });
    }
    state.properties[buildablePosition]!.mortgaged = true;
    expect(getActiveRentTier(state, buildablePosition)).toBeNull();
  });

  it("returns null when the recorded owner is not a player in the game", () => {
    const state = ownedBuildableState();
    state.properties[buildablePosition]!.ownerId = "missing-player";
    expect(getActiveRentTier(state, buildablePosition)).toBeNull();
  });

  it("tracks Finance tiers by the owner's unmortgaged Finance count", () => {
    const state = ownedBuildableState();
    const [first, second] = financePositions;
    expect(getActiveRentTier(state, first!)).toBeNull();

    state.properties[first!]!.ownerId = "p1";
    expect(getActiveRentTier(state, first!)).toEqual({ kind: "finance", count: 1 });

    state.properties[second!]!.ownerId = "p1";
    expect(getActiveRentTier(state, first!)).toEqual({ kind: "finance", count: 2 });

    state.properties[second!]!.mortgaged = true;
    expect(getActiveRentTier(state, first!)).toEqual({ kind: "finance", count: 1 });
    expect(getActiveRentTier(state, second!)).toBeNull();

    state.properties[second!]!.mortgaged = false;
    state.properties[first!]!.mortgaged = true;
    expect(getActiveRentTier(state, first!)).toBeNull();

    state.properties[first!]!.mortgaged = false;
    state.players.find((player) => player.id === "p1")!.inJail = true;
    expect(getActiveRentTier(state, first!)).toBeNull();
  });

  it("tracks Industry tiers by the owner's unmortgaged Industry count", () => {
    const state = ownedBuildableState();
    const [first, second] = industryPositions;
    expect(getActiveRentTier(state, first!)).toBeNull();

    state.properties[first!]!.ownerId = "p1";
    expect(getActiveRentTier(state, first!)).toEqual({ kind: "industry", count: 1 });

    state.properties[second!]!.ownerId = "p1";
    expect(getActiveRentTier(state, first!)).toEqual({ kind: "industry", count: 2 });
    expect(getActiveRentTier(state, second!)).toEqual({ kind: "industry", count: 2 });

    state.properties[second!]!.mortgaged = true;
    expect(getActiveRentTier(state, first!)).toEqual({ kind: "industry", count: 1 });
    expect(getActiveRentTier(state, second!)).toBeNull();

    state.players.find((player) => player.id === "p1")!.inJail = true;
    expect(getActiveRentTier(state, first!)).toBeNull();
  });
});

describe("bundled fonts (no host lookup)", () => {
  it("registers every bundled face from assets/fonts and ships its OFL license", () => {
    ensureFontsRegistered();
    const dir = resolveFontDir();
    expect(dir.endsWith(join("assets", "fonts"))).toBe(true);
    for (const face of BUNDLED_FONTS) {
      expect(existsSync(join(dir, face.file))).toBe(true);
      expect(GlobalFonts.has(face.alias)).toBe(true);
    }
    for (const license of BUNDLED_FONT_LICENSES) {
      expect(existsSync(join(dir, license))).toBe(true);
    }
    // Both themes reference only bundled aliases (no host families).
    const aliases = new Set(BUNDLED_FONTS.map((face) => face.alias));
    for (const themeId of BOARD_THEME_IDS) {
      const theme = getBoardTheme(themeId);
      for (const alias of Object.values(theme.fonts)) {
        expect(aliases.has(alias)).toBe(true);
      }
    }
  });

  it("resolves the repo font directory and honors MONOPOLYMON_FONT_DIR with a clear error", () => {
    const original = process.env["MONOPOLYMON_FONT_DIR"];
    const tempDir = mkdtempSync(join(tmpdir(), "monopolymon-fonts-"));
    try {
      delete process.env["MONOPOLYMON_FONT_DIR"];
      expect(resolveFontDir()).toBe(join(process.cwd(), "assets", "fonts"));

      process.env["MONOPOLYMON_FONT_DIR"] = tempDir;
      expect(() => resolveFontDir()).toThrow(/missing bundled font file/i);
      expect(missingFontFiles(tempDir)).toEqual(BUNDLED_FONTS.map((face) => face.file));
    } finally {
      if (original === undefined) delete process.env["MONOPOLYMON_FONT_DIR"];
      else process.env["MONOPOLYMON_FONT_DIR"] = original;
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("never calls fc-match or spawns child processes from fonts.ts", () => {
    const source = readFileSync(new URL("../src/render/fonts.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/node:child_process|execFileSync|execFile\(/);
    expect(source).not.toMatch(/RETRY_|nextRetryAtMs|warnedAliases/);
  });
});
