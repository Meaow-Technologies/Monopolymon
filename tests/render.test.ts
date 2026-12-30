import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createGame, createSeededRng } from "../src/engine/index.js";
import { BOARD_THEME_IDS, GuildThemeStore, renderBoardPng } from "../src/render/index.js";

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe("board renderer & guild theme store", () => {
  it("renders valid PNG buffers for both modern and vintage themes (blank & live state)", () => {
    const state = createGame({
      id: "render-test",
      mode: "speed",
      players: [
        { id: "p1", name: "Alice" },
        { id: "p2", name: "Bob" },
      ],
      rng: createSeededRng(1),
    });

    for (const themeId of BOARD_THEME_IDS) {
      const blank = renderBoardPng(themeId);
      const live = renderBoardPng(themeId, state, 1000);
      expect(blank.subarray(0, 8)).toEqual(PNG_MAGIC);
      expect(live.subarray(0, 8)).toEqual(PNG_MAGIC);
      expect(live.length).toBeGreaterThan(50_000);
    }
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
});
