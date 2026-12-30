import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ACHIEVEMENTS,
  applyEventsToSessionStats,
  buildAchievementsEmbed,
  buildGameRewardsEmbed,
  buildLeaderboardEmbed,
  buildProfileEmbed,
  computeLevelFromXp,
  emptyStatsDelta,
  PlayerProfileStore,
  xpRequiredForLevel,
  type PlayerGameStatsDelta,
} from "../src/discord/index.js";
import { createGame, createSeededRng } from "../src/engine/index.js";

const tempDirs: string[] = [];

function makeTempStorePath(): string {
  const dir = mkdtempSync(join(tmpdir(), "monopolymon-profile-"));
  tempDirs.push(dir);
  return join(dir, "profiles.json");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("XP & level progression", () => {
  it("calculates progressive level thresholds and remaining XP cleanly", () => {
    expect(xpRequiredForLevel(1)).toBe(150);
    expect(xpRequiredForLevel(2)).toBe(250);
    expect(computeLevelFromXp(0)).toEqual({
      level: 1,
      currentLevelXp: 0,
      nextLevelXp: 150,
      progressPct: 0,
    });
    expect(computeLevelFromXp(150)).toEqual({
      level: 2,
      currentLevelXp: 0,
      nextLevelXp: 250,
      progressPct: 0,
    });
    expect(computeLevelFromXp(275)).toEqual({
      level: 2,
      currentLevelXp: 125,
      nextLevelXp: 250,
      progressPct: 50,
    });
  });
});

describe("PlayerProfileStore & achievement unlocks", () => {
  it("tracks human event deltas, ignores bots, persists across reload, and unlocks achievements", () => {
    const filePath = makeTempStorePath();
    const store = new PlayerProfileStore(filePath);

    const state = createGame({
      id: "g-stats",
      mode: "classic",
      players: [
        { id: "u1", name: "Alice" },
        { id: "u2", name: "Bob" },
        { id: "bot-1", name: "Bot 1", isBot: true, botDifficulty: "normal" },
      ],
      nowMs: 1000,
      rng: createSeededRng(7),
    });

    const tracker = new Map<string, PlayerGameStatsDelta>();
    applyEventsToSessionStats(tracker, state, [
      { seq: 1, timestampMs: 1000, round: 2, type: "property_bought", message: "", playerId: "u1", data: { position: 1, price: 600 } },
      { seq: 2, timestampMs: 1000, round: 2, type: "auction_won", message: "", playerId: "u1", data: { position: 39, amount: 1200 } }, // 30% of $4,000 -> bargain!
      { seq: 3, timestampMs: 1000, round: 2, type: "building_built", message: "", playerId: "u1", data: { position: 1, buildingLevel: 5 } },
      { seq: 4, timestampMs: 1000, round: 3, type: "rent_paid", message: "", playerId: "u2", data: { creditorId: "u1", grossRent: 26000 } },
      { seq: 5, timestampMs: 1000, round: 3, type: "casino_result", message: "", playerId: "u1", data: { wonDie: true, wonJackpot: true } },
      { seq: 6, timestampMs: 1000, round: 3, type: "trade_accepted", message: "", playerId: "u2", data: { fromPlayerId: "u1" } },
      { seq: 7, timestampMs: 1000, round: 4, type: "player_bankrupt", message: "", playerId: "u2", data: { creditorId: "u1" } },
      { seq: 8, timestampMs: 1000, round: 4, type: "property_bought", message: "", playerId: "bot-1", data: { position: 6, price: 1000 } },
    ]);

    expect(tracker.has("bot-1")).toBe(false);
    expect(tracker.get("u1")?.bargainAuctionsWon).toBe(1);
    expect(tracker.get("u1")?.corporationsBuilt).toBe(1);
    expect(tracker.get("u1")?.totalRentCollected).toBe(26000);
    expect(tracker.get("u1")?.casinoJackpots).toBe(1);
    expect(tracker.get("u1")?.tradesCompleted).toBe(1);
    expect(tracker.get("u2")?.tradesCompleted).toBe(1);
    expect(tracker.get("u2")?.totalRentPaid).toBe(26000);
    expect(tracker.get("u1")?.bankruptciesInflicted).toBe(1);

    state.players[0]!.cash = 35_000; // >= $30,000 -> Tycoon
    state.players[1]!.bankrupt = true;
    state.round = 10;
    state.phase = { kind: "game_over", winnerIds: ["u1"], winningTeam: null };

    const rewards = store.recordGameEnd(state, tracker, 50_000);
    expect(rewards).toHaveLength(2); // bots excluded!

    const aliceReward = rewards.find((r) => r.userId === "u1")!;
    expect(aliceReward.won).toBe(true);
    expect(aliceReward.newLevel).toBeGreaterThan(1);
    const unlockedIds = aliceReward.unlockedAchievements.map((a) => a.id);
    expect(unlockedIds).toEqual(
      expect.arrayContaining([
        "first_game",
        "first_win",
        "tycoon",
        "auction_sniper",
        "builder_corp",
        "rent_mogul",
        "casino_winner",
        "jackpot_hunter",
      ]),
    );

    // Reload from disk and verify persistence
    const reloaded = new PlayerProfileStore(filePath);
    const alice = reloaded.getProfile("u1");
    const bob = reloaded.getProfile("u2");
    expect(alice.wins).toBe(1);
    expect(alice.winStreak).toBe(1);
    expect(alice.modeWins.classic).toBe(1);
    expect(alice.highestNetWorth).toBeGreaterThanOrEqual(35_000);
    expect(bob.losses).toBe(1);
    expect(bob.timesBankrupted).toBe(1);

    // Leaderboard sorts properly
    expect(reloaded.getLeaderboard("xp")[0]?.userId).toBe("u1");
    expect(reloaded.getLeaderboard("wins")[0]?.userId).toBe("u1");
    expect(reloaded.getLeaderboard("networth")[0]?.userId).toBe("u1");

    // Embeds render cleanly
    const profileEmbed = buildProfileEmbed(alice);
    expect(profileEmbed.data.title).toContain("Alice");
    expect(profileEmbed.data.description).toContain(`/${ACHIEVEMENTS.length}`);

    const achEmbed = buildAchievementsEmbed(alice);
    expect(achEmbed.data.title).toContain("Achievements");
    expect(achEmbed.data.description).toContain("Bargain Hunter");

    const lbEmbed = buildLeaderboardEmbed(reloaded.getLeaderboard("xp"), "xp");
    expect(lbEmbed.data.description).toContain("<@u1>");

    const rewardEmbed = buildGameRewardsEmbed(rewards);
    expect(rewardEmbed.data.description).toContain("LEVEL UP");
  });

  it("tracks 3-game win streaks and resets streak on loss", () => {
    const store = new PlayerProfileStore(makeTempStorePath());
    const runMatch = (winnerId: string) => {
      const st = createGame({
        id: `m-${winnerId}-${Math.random()}`,
        mode: "speed",
        players: [
          { id: "u1", name: "Alice" },
          { id: "u2", name: "Bob" },
        ],
        rng: createSeededRng(1),
      });
      st.phase = { kind: "game_over", winnerIds: [winnerId], winningTeam: null };
      store.recordGameEnd(st, new Map([["u1", emptyStatsDelta()]]), Date.now());
    };

    runMatch("u1");
    runMatch("u1");
    runMatch("u1");
    let alice = store.getProfile("u1");
    expect(alice.winStreak).toBe(3);
    expect(alice.bestWinStreak).toBe(3);
    expect(alice.unlockedAchievements.streak_3).toBeDefined();

    runMatch("u2");
    alice = store.getProfile("u1");
    expect(alice.winStreak).toBe(0);
    expect(alice.bestWinStreak).toBe(3);
  });
});

function makeFinishedGame(winnerId = "u1") {
  const state = createGame({
    id: `g-finish-${Math.random()}`,
    mode: "classic",
    players: [
      { id: "u1", name: "Alice" },
      { id: "u2", name: "Bob" },
    ],
    nowMs: 1000,
    rng: createSeededRng(1),
  });
  state.phase = { kind: "game_over", winnerIds: [winnerId], winningTeam: null };
  return state;
}

function corruptBackupsFor(filePath: string): string[] {
  return readdirSync(dirname(filePath)).filter((name) => name.startsWith("profiles.json.corrupt-"));
}

describe("PlayerProfileStore persistence hardening", () => {
  it("quarantines a corrupt profile file and keeps the original bytes across later saves", () => {
    const filePath = makeTempStorePath();
    const corrupt = '{"u1": {"xp": 100';
    writeFileSync(filePath, corrupt, "utf8");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      const store = new PlayerProfileStore(filePath);
      expect(store.hasProfile("u1")).toBe(false);
      expect(warn).toHaveBeenCalled();
      const backups = corruptBackupsFor(filePath);
      expect(backups).toHaveLength(1);
      const backupPath = join(dirname(filePath), backups[0]!);
      expect(readFileSync(backupPath, "utf8")).toBe(corrupt);

      // A later save must write fresh valid data without destroying the quarantine backup.
      store.recordGameEnd(makeFinishedGame(), new Map(), 50_000);
      const saved = JSON.parse(readFileSync(filePath, "utf8")) as Record<string, { xp: number }>;
      expect(saved.u1?.xp).toBeGreaterThan(0);
      expect(readFileSync(backupPath, "utf8")).toBe(corrupt);
    } finally {
      warn.mockRestore();
    }
  });

  it("quarantines schema-invalid top-level JSON instead of silently resetting", () => {
    const filePath = makeTempStorePath();
    writeFileSync(filePath, "[1,2,3]", "utf8");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const store = new PlayerProfileStore(filePath);
      expect(store.getLeaderboard()).toEqual([]);
      expect(corruptBackupsFor(filePath)).toHaveLength(1);
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("quarantines a file whose entries are all schema-invalid so its bytes are preserved", () => {
    const filePath = makeTempStorePath();
    const garbage = JSON.stringify({ u1: "not-a-profile", u2: 42 });
    writeFileSync(filePath, garbage, "utf8");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const store = new PlayerProfileStore(filePath);
      expect(store.getLeaderboard()).toEqual([]);
      const backups = corruptBackupsFor(filePath);
      expect(backups).toHaveLength(1);
      expect(readFileSync(join(dirname(filePath), backups[0]!), "utf8")).toBe(garbage);
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("normalizes malformed field types on load and keeps numeric invariants", () => {
    const filePath = makeTempStorePath();
    writeFileSync(
      filePath,
      JSON.stringify({
        u1: {
          displayName: 42,
          xp: "100",
          gamesPlayed: "abc",
          wins: null,
          losses: -5,
          highestNetWorth: "1e9",
          modeWins: { classic: "5", speed: 3.9, bogus: 9 },
          unlockedAchievements: { first_game: "yesterday", first_win: 12345, bogus_ach: 1 },
          updatedAtMs: "Infinity",
        },
        u2: {
          displayName: "Bob",
          xp: 42.9,
          modeWins: [],
          unlockedAchievements: ["first_game", "bogus"],
        },
        u3: "not-a-profile",
      }),
      "utf8",
    );

    const store = new PlayerProfileStore(filePath);
    const u1 = store.getProfile("u1");
    expect(u1.displayName).toBe("u1");
    expect(u1.xp).toBe(0);
    expect(u1.gamesPlayed).toBe(0);
    expect(u1.wins).toBe(0);
    expect(u1.losses).toBe(0);
    expect(u1.highestNetWorth).toBe(0);
    expect(u1.updatedAtMs).toBe(0);
    expect(u1.modeWins).toEqual({ classic: 0, speed: 3, showdown: 0, team2v2: 0, custom: 0 });
    expect(u1.unlockedAchievements).toEqual({ first_win: 12345 });

    const u2 = store.getProfile("u2");
    expect(u2.displayName).toBe("Bob");
    expect(u2.xp).toBe(42);
    expect(u2.modeWins).toEqual({ classic: 0, speed: 0, showdown: 0, team2v2: 0, custom: 0 });
    expect(u2.unlockedAchievements).toEqual({});
    expect(store.hasProfile("u3")).toBe(false);

    // XP must remain numeric after a game end (no string concatenation) and persist as a number.
    const rewards = store.recordGameEnd(makeFinishedGame(), new Map(), 60_000);
    expect(rewards[0]?.totalXp).toBeGreaterThan(0);
    const saved = JSON.parse(readFileSync(filePath, "utf8")) as Record<string, { xp: unknown }>;
    expect(typeof saved.u1?.xp).toBe("number");
    expect(typeof saved.u2?.xp).toBe("number");
  });

  it("handles prototype-like keys safely and ignores unknown achievements", () => {
    const filePath = makeTempStorePath();
    writeFileSync(
      filePath,
      '{"__proto__":{"xp":999,"displayName":"Proto"},"constructor":{"xp":7,"displayName":"Ctor"},"toString":"nope"}',
      "utf8",
    );
    const store = new PlayerProfileStore(filePath);

    expect(store.hasProfile("hasOwnProperty")).toBe(false);
    expect(store.hasProfile("valueOf")).toBe(false);
    expect(store.hasProfile("toString")).toBe(false);
    expect(store.getProfile("toString").xp).toBe(0);

    const ctor = store.getProfile("constructor");
    expect(ctor.xp).toBe(7);
    expect(ctor.displayName).toBe("Ctor");
    const proto = store.getProfile("__proto__");
    expect(proto.xp).toBe(999);
    expect(Object.keys(proto.unlockedAchievements).length).toBeLessThanOrEqual(ACHIEVEMENTS.length);
    expect(({} as Record<string, unknown>)["xp"]).toBeUndefined();
    expect(() => store.getLeaderboard()).not.toThrow();
  });

  it("keeps unknown achievement ids out so counts never exceed the known set", () => {
    const filePath = makeTempStorePath();
    const unlocked: Record<string, unknown> = {
      first_game: 1000,
      bogus: 2000,
      toString: 3000,
      constructor: 4000,
      __proto__: 5000,
    };
    writeFileSync(filePath, JSON.stringify({ u1: { displayName: "Alice", unlockedAchievements: unlocked } }), "utf8");
    const store = new PlayerProfileStore(filePath);
    const profile = store.getProfile("u1");
    expect(profile.unlockedAchievements).toEqual({ first_game: 1000 });
    expect(Object.keys(profile.unlockedAchievements).length).toBeLessThanOrEqual(ACHIEVEMENTS.length);
  });

  it("writes profiles atomically as valid JSON and leaves no temp files behind", () => {
    const filePath = makeTempStorePath();
    const store = new PlayerProfileStore(filePath);
    store.recordGameEnd(makeFinishedGame(), new Map(), 50_000);

    const files = readdirSync(dirname(filePath));
    expect(files).toEqual(["profiles.json"]);
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as Record<string, { xp: number; gamesPlayed: number }>;
    expect(parsed.u1?.gamesPlayed).toBe(1);
    expect(parsed.u1?.xp).toBeGreaterThan(0);
    expect(store.getProfile("u1").gamesPlayed).toBe(1);
  });

  it("leaves cache and disk unchanged when save fails so a retry does not double count", () => {
    const filePath = makeTempStorePath();
    const store = new PlayerProfileStore(filePath);
    store.recordGameEnd(makeFinishedGame(), new Map(), 50_000);
    const before = readFileSync(filePath, "utf8");
    const beforeProfile = store.getProfile("u1");

    // Make the next atomic save fail by placing a directory at the temp-file path.
    const tmpPath = `${filePath}.${process.pid}.tmp`;
    mkdirSync(tmpPath, { recursive: true });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(() => store.recordGameEnd(makeFinishedGame(), new Map(), 60_000)).toThrow();
      expect(readFileSync(filePath, "utf8")).toBe(before);
      expect(store.getProfile("u1")).toEqual(beforeProfile);
    } finally {
      warn.mockRestore();
      rmSync(tmpPath, { recursive: true, force: true });
    }

    // Retry now succeeds and counts the game exactly once.
    store.recordGameEnd(makeFinishedGame(), new Map(), 60_000);
    expect(store.getProfile("u1").gamesPlayed).toBe(beforeProfile.gamesPlayed + 1);
  });

  it("does not re-unlock or re-award an achievement stored with timestamp 0", () => {
    const filePath = makeTempStorePath();
    writeFileSync(
      filePath,
      JSON.stringify({ u1: { displayName: "Alice", unlockedAchievements: { first_game: 0 } } }),
      "utf8",
    );
    const store = new PlayerProfileStore(filePath);
    // u1 loses; only first_game (gamesPlayed >= 1) could trigger for u1 this game.
    const state = makeFinishedGame("u2");
    const rewards = store.recordGameEnd(state, new Map(), 50_000);
    const alice = rewards.find((r) => r.userId === "u1")!;
    expect(alice.achievementXp).toBe(0);
    expect(alice.unlockedAchievements).toEqual([]);
    expect(alice.xpGained).toBe(40 + Math.min(60, state.round * 3));
    expect(store.getProfile("u1").unlockedAchievements).toEqual({ first_game: 0 });
  });
});
