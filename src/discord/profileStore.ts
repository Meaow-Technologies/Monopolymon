import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { getCompany, getNetWorth, type GameEvent, type GameMode, type GameState } from "../engine/index.js";

export type AchievementId =
  | "first_game"
  | "first_win"
  | "veteran_10"
  | "streak_3"
  | "tycoon"
  | "auction_sniper"
  | "auctioneer_5"
  | "builder_corp"
  | "trader_5"
  | "rent_mogul"
  | "casino_winner"
  | "jackpot_hunter";

export interface AchievementDef {
  id: AchievementId;
  emoji: string;
  name: string;
  description: string;
  xpBonus: number;
  check: (profile: PlayerProfile) => boolean;
}

export interface PlayerGameStatsDelta {
  propertiesBought: number;
  auctionsWon: number;
  bargainAuctionsWon: number;
  buildingsBuilt: number;
  corporationsBuilt: number;
  tradesCompleted: number;
  totalRentCollected: number;
  totalRentPaid: number;
  casinoPlays: number;
  casinoWins: number;
  casinoJackpots: number;
  bankruptciesInflicted: number;
}

export interface PlayerProfile {
  userId: string;
  displayName: string;
  xp: number;
  gamesPlayed: number;
  wins: number;
  losses: number;
  winStreak: number;
  bestWinStreak: number;
  modeWins: Record<GameMode, number>;
  propertiesBought: number;
  auctionsWon: number;
  bargainAuctionsWon: number;
  buildingsBuilt: number;
  corporationsBuilt: number;
  tradesCompleted: number;
  totalRentCollected: number;
  totalRentPaid: number;
  highestNetWorth: number;
  casinoPlays: number;
  casinoWins: number;
  casinoJackpots: number;
  bankruptciesInflicted: number;
  timesBankrupted: number;
  unlockedAchievements: Partial<Record<AchievementId, number>>;
  updatedAtMs: number;
}

export interface LevelProgress {
  level: number;
  currentLevelXp: number;
  nextLevelXp: number;
  progressPct: number;
}

export interface FinalizedPlayerReward {
  userId: string;
  displayName: string;
  won: boolean;
  xpGained: number;
  actionXp: number;
  achievementXp: number;
  previousLevel: number;
  newLevel: number;
  totalXp: number;
  unlockedAchievements: AchievementDef[];
}

export const ACHIEVEMENTS: readonly AchievementDef[] = [
  {
    id: "first_game",
    emoji: "🎮",
    name: "First Steps",
    description: "Finish your first game.",
    xpBonus: 25,
    check: (p) => p.gamesPlayed >= 1,
  },
  {
    id: "first_win",
    emoji: "🏆",
    name: "First Monopoly",
    description: "Win your first game.",
    xpBonus: 50,
    check: (p) => p.wins >= 1,
  },
  {
    id: "veteran_10",
    emoji: "🧭",
    name: "Seasoned Player",
    description: "Play 10 games.",
    xpBonus: 75,
    check: (p) => p.gamesPlayed >= 10,
  },
  {
    id: "streak_3",
    emoji: "🔥",
    name: "Hot Streak",
    description: "Win 3 games in a row.",
    xpBonus: 100,
    check: (p) => p.bestWinStreak >= 3,
  },
  {
    id: "tycoon",
    emoji: "💰",
    name: "Tycoon",
    description: "Finish a game with $30,000+ net worth.",
    xpBonus: 75,
    check: (p) => p.highestNetWorth >= 30_000,
  },
  {
    id: "auction_sniper",
    emoji: "🔨",
    name: "Bargain Hunter",
    description: "Win an auction for 50% or less of listed price.",
    xpBonus: 50,
    check: (p) => p.bargainAuctionsWon >= 1,
  },
  {
    id: "auctioneer_5",
    emoji: "📢",
    name: "Auction Regular",
    description: "Win 5 auctions.",
    xpBonus: 75,
    check: (p) => p.auctionsWon >= 5,
  },
  {
    id: "builder_corp",
    emoji: "🏢",
    name: "Corporate Giant",
    description: "Build a level-5 Corporation.",
    xpBonus: 60,
    check: (p) => p.corporationsBuilt >= 1,
  },
  {
    id: "trader_5",
    emoji: "🤝",
    name: "Deal Maker",
    description: "Complete 5 trades.",
    xpBonus: 60,
    check: (p) => p.tradesCompleted >= 5,
  },
  {
    id: "rent_mogul",
    emoji: "🏦",
    name: "Rent Mogul",
    description: "Collect $25,000+ in lifetime rent.",
    xpBonus: 80,
    check: (p) => p.totalRentCollected >= 25_000,
  },
  {
    id: "casino_winner",
    emoji: "🎲",
    name: "Lucky Roll",
    description: "Win a Casino corner bet.",
    xpBonus: 40,
    check: (p) => p.casinoWins >= 1,
  },
  {
    id: "jackpot_hunter",
    emoji: "🎰",
    name: "Jackpot Winner",
    description: "Hit the 1-in-20 Casino jackpot.",
    xpBonus: 150,
    check: (p) => p.casinoJackpots >= 1,
  },
] as const;

export function emptyStatsDelta(): PlayerGameStatsDelta {
  return {
    propertiesBought: 0,
    auctionsWon: 0,
    bargainAuctionsWon: 0,
    buildingsBuilt: 0,
    corporationsBuilt: 0,
    tradesCompleted: 0,
    totalRentCollected: 0,
    totalRentPaid: 0,
    casinoPlays: 0,
    casinoWins: 0,
    casinoJackpots: 0,
    bankruptciesInflicted: 0,
  };
}

/** XP required to advance from `level` to `level + 1`. */
export function xpRequiredForLevel(level: number): number {
  const safeLevel = Math.max(1, Math.floor(level));
  return 150 + (safeLevel - 1) * 100;
}

/** Computes level & progress inside the current level from total XP. */
export function computeLevelFromXp(xp: number): LevelProgress {
  let remaining = Math.max(0, Math.floor(xp));
  let level = 1;
  while (remaining >= xpRequiredForLevel(level)) {
    remaining -= xpRequiredForLevel(level);
    level++;
  }
  const nextLevelXp = xpRequiredForLevel(level);
  const progressPct = nextLevelXp > 0 ? Math.min(100, Math.round((remaining / nextLevelXp) * 100)) : 0;
  return { level, currentLevelXp: remaining, nextLevelXp, progressPct };
}

/** Creates a blank default profile for a Discord user. */
export function createEmptyProfile(userId: string, displayName: string, nowMs = Date.now()): PlayerProfile {
  return {
    userId,
    displayName,
    xp: 0,
    gamesPlayed: 0,
    wins: 0,
    losses: 0,
    winStreak: 0,
    bestWinStreak: 0,
    modeWins: { classic: 0, speed: 0, showdown: 0, team2v2: 0, custom: 0 },
    propertiesBought: 0,
    auctionsWon: 0,
    bargainAuctionsWon: 0,
    buildingsBuilt: 0,
    corporationsBuilt: 0,
    tradesCompleted: 0,
    totalRentCollected: 0,
    totalRentPaid: 0,
    highestNetWorth: 0,
    casinoPlays: 0,
    casinoWins: 0,
    casinoJackpots: 0,
    bankruptciesInflicted: 0,
    timesBankrupted: 0,
    unlockedAchievements: {},
    updatedAtMs: nowMs,
  };
}

/**
 * Records per-game action deltas from newly emitted `GameEvent`s for human players only.
 * Stored per session so even marathon games (>200 rolling events) keep exact counts.
 */
export function applyEventsToSessionStats(
  tracker: Map<string, PlayerGameStatsDelta>,
  state: GameState,
  events: readonly GameEvent[],
): void {
  const isHuman = (pid: string | undefined): pid is string => {
    if (!pid) return false;
    const p = state.players.find((pl) => pl.id === pid);
    return Boolean(p && !p.isBot);
  };
  const getDelta = (pid: string): PlayerGameStatsDelta => {
    let d = tracker.get(pid);
    if (!d) {
      d = emptyStatsDelta();
      tracker.set(pid, d);
    }
    return d;
  };

  for (const ev of events) {
    switch (ev.type) {
      case "property_bought": {
        if (isHuman(ev.playerId)) getDelta(ev.playerId).propertiesBought++;
        break;
      }
      case "auction_won": {
        if (isHuman(ev.playerId)) {
          const d = getDelta(ev.playerId);
          d.auctionsWon++;
          const pos = ev.data?.["position"];
          const amount = Number(ev.data?.["amount"] ?? 0);
          if (typeof pos === "number") {
            const company = getCompany(pos);
            if (amount > 0 && amount <= company.price * 0.5) {
              d.bargainAuctionsWon++;
            }
          }
        }
        break;
      }
      case "building_built": {
        if (isHuman(ev.playerId)) {
          const d = getDelta(ev.playerId);
          d.buildingsBuilt++;
          if (Number(ev.data?.["buildingLevel"] ?? 0) === 5) {
            d.corporationsBuilt++;
          }
        }
        break;
      }
      case "trade_accepted": {
        const fromId = ev.data?.["fromPlayerId"] as string | undefined;
        if (isHuman(ev.playerId)) getDelta(ev.playerId).tradesCompleted++;
        if (isHuman(fromId)) getDelta(fromId).tradesCompleted++;
        break;
      }
      case "rent_paid": {
        const grossRent = Number(ev.data?.["grossRent"] ?? 0);
        const creditorId = ev.data?.["creditorId"] as string | undefined;
        if (isHuman(ev.playerId)) getDelta(ev.playerId).totalRentPaid += grossRent;
        if (isHuman(creditorId)) getDelta(creditorId).totalRentCollected += grossRent;
        break;
      }
      case "casino_result": {
        if (isHuman(ev.playerId)) {
          const d = getDelta(ev.playerId);
          d.casinoPlays++;
          if (ev.data?.["wonDie"]) d.casinoWins++;
          if (ev.data?.["wonJackpot"]) d.casinoJackpots++;
        }
        break;
      }
      case "player_bankrupt": {
        const creditorId = ev.data?.["creditorId"] as string | undefined;
        const inherited = Boolean(ev.data?.["inherited"]);
        if (!inherited && isHuman(creditorId) && creditorId !== ev.playerId) {
          getDelta(creditorId).bankruptciesInflicted++;
        }
        break;
      }
      default:
        break;
    }
  }
}

function computeActionXp(d: PlayerGameStatsDelta): number {
  return (
    d.propertiesBought * 10 +
    d.auctionsWon * 20 +
    d.buildingsBuilt * 10 +
    d.corporationsBuilt * 15 +
    d.tradesCompleted * 15 +
    d.casinoJackpots * 60
  );
}

export type LeaderboardSort = "xp" | "wins" | "networth";

/**
 * JSON-backed persistent store for player stats, XP, levels, and gameplay achievements.
 * Strictly non-cosmetic (no skins, cases, crafting, or shop items).
 */
export class PlayerProfileStore {
  private readonly filePath: string;
  private cache: Record<string, PlayerProfile> = {};

  constructor(filePath: string) {
    this.filePath = filePath;
    this.load();
  }

  private load(): void {
    try {
      if (!existsSync(this.filePath)) return;
      const raw = JSON.parse(readFileSync(this.filePath, "utf8")) as Record<string, Partial<PlayerProfile>>;
      const loaded: Record<string, PlayerProfile> = {};
      for (const [userId, entry] of Object.entries(raw)) {
        if (!entry || typeof entry !== "object") continue;
        const base = createEmptyProfile(userId, typeof entry.displayName === "string" ? entry.displayName : userId, 0);
        loaded[userId] = {
          ...base,
          ...entry,
          userId,
          modeWins: { ...base.modeWins, ...(entry.modeWins ?? {}) },
          unlockedAchievements: { ...(entry.unlockedAchievements ?? {}) },
        };
      }
      this.cache = loaded;
    } catch {
      this.cache = {};
    }
  }

  private save(): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    writeFileSync(this.filePath, JSON.stringify(this.cache, null, 2) + "\n", "utf8");
  }

  /** Returns an existing profile or a fresh unsaved blank profile. */
  getProfile(userId: string, fallbackName = "Player"): PlayerProfile {
    const existing = this.cache[userId];
    return existing ? structuredClone(existing) : createEmptyProfile(userId, fallbackName, 0);
  }

  /** True if the user has played at least one recorded game. */
  hasProfile(userId: string): boolean {
    return userId in this.cache;
  }

  /** Returns top profiles sorted by XP, wins, or highest net worth. */
  getLeaderboard(sort: LeaderboardSort = "xp", limit = 10): PlayerProfile[] {
    const list = Object.values(this.cache).filter((p) => p.gamesPlayed > 0 || p.xp > 0);
    list.sort((a, b) => {
      if (sort === "wins") return b.wins - a.wins || b.xp - a.xp;
      if (sort === "networth") return b.highestNetWorth - a.highestNetWorth || b.xp - a.xp;
      return b.xp - a.xp || b.wins - a.wins;
    });
    return list.slice(0, limit).map((p) => structuredClone(p));
  }

  /**
   * Finalizes a finished game (`phase.kind === "game_over"`), persists stats/XP/achievements
   * for all human players, and returns reward summaries for posting in Discord.
   */
  recordGameEnd(
    state: GameState,
    tracker: Map<string, PlayerGameStatsDelta>,
    nowMs = Date.now(),
  ): FinalizedPlayerReward[] {
    if (state.phase.kind !== "game_over") return [];

    const winnerIds = new Set(state.phase.winnerIds);
    const mode = state.rules.mode;
    const roundBonus = Math.min(60, state.round * 3);
    const rewards: FinalizedPlayerReward[] = [];
    let mutated = false;

    for (const player of state.players) {
      if (player.isBot) continue;
      mutated = true;

      const existing = this.cache[player.id] ?? createEmptyProfile(player.id, player.name, nowMs);
      const prevLevel = computeLevelFromXp(existing.xp).level;
      const won = winnerIds.has(player.id);
      const delta = tracker.get(player.id) ?? emptyStatsDelta();

      existing.displayName = player.name;
      existing.gamesPlayed++;
      if (won) {
        existing.wins++;
        existing.winStreak++;
        if (existing.winStreak > existing.bestWinStreak) {
          existing.bestWinStreak = existing.winStreak;
        }
        existing.modeWins[mode] = (existing.modeWins[mode] ?? 0) + 1;
      } else {
        existing.losses++;
        existing.winStreak = 0;
      }

      if (player.bankrupt) existing.timesBankrupted++;
      existing.propertiesBought += delta.propertiesBought;
      existing.auctionsWon += delta.auctionsWon;
      existing.bargainAuctionsWon += delta.bargainAuctionsWon;
      existing.buildingsBuilt += delta.buildingsBuilt;
      existing.corporationsBuilt += delta.corporationsBuilt;
      existing.tradesCompleted += delta.tradesCompleted;
      existing.totalRentCollected += delta.totalRentCollected;
      existing.totalRentPaid += delta.totalRentPaid;
      existing.casinoPlays += delta.casinoPlays;
      existing.casinoWins += delta.casinoWins;
      existing.casinoJackpots += delta.casinoJackpots;
      existing.bankruptciesInflicted += delta.bankruptciesInflicted;

      const finalNetWorth = player.bankrupt ? 0 : getNetWorth(player, state.properties);
      if (finalNetWorth > existing.highestNetWorth) {
        existing.highestNetWorth = finalNetWorth;
      }

      const winBonus = won ? (state.rules.teamMode ? 80 : 120) : 0;
      const streakBonus = won ? Math.min(50, Math.max(0, existing.winStreak - 1) * 15) : 0;
      const actionXp = computeActionXp(delta);

      // Evaluate achievement unlocks before saving final XP
      const unlockedNow: AchievementDef[] = [];
      let achievementXp = 0;
      for (const ach of ACHIEVEMENTS) {
        if (existing.unlockedAchievements[ach.id]) continue;
        if (ach.check(existing)) {
          existing.unlockedAchievements[ach.id] = nowMs;
          unlockedNow.push(ach);
          achievementXp += ach.xpBonus;
        }
      }

      const xpGained = 40 + roundBonus + winBonus + streakBonus + actionXp + achievementXp;
      existing.xp += xpGained;
      existing.updatedAtMs = nowMs;
      this.cache[player.id] = existing;

      const newLevel = computeLevelFromXp(existing.xp).level;
      rewards.push({
        userId: player.id,
        displayName: player.name,
        won,
        xpGained,
        actionXp,
        achievementXp,
        previousLevel: prevLevel,
        newLevel,
        totalXp: existing.xp,
        unlockedAchievements: unlockedNow,
      });
    }

    if (mutated) this.save();
    return rewards;
  }
}
