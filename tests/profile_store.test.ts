import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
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
