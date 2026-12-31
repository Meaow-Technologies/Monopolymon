import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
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
 * Stored per session so marathon games keep exact counts regardless of the event log size.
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

const MODE_KEYS: readonly GameMode[] = ["classic", "speed", "showdown", "team2v2", "custom"];

const NUMERIC_PROFILE_FIELDS = [
  "xp",
  "gamesPlayed",
  "wins",
  "losses",
  "winStreak",
  "bestWinStreak",
  "propertiesBought",
  "auctionsWon",
  "bargainAuctionsWon",
  "buildingsBuilt",
  "corporationsBuilt",
  "tradesCompleted",
  "totalRentCollected",
  "totalRentPaid",
  "highestNetWorth",
  "casinoPlays",
  "casinoWins",
  "casinoJackpots",
  "bankruptciesInflicted",
  "timesBankrupted",
  "updatedAtMs",
] as const satisfies readonly (keyof PlayerProfile)[];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

/** Coerces untrusted JSON numbers to finite, non-negative integers; anything else becomes 0. */
function toNonNegativeInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.min(Math.floor(value), Number.MAX_SAFE_INTEGER);
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Validates one loaded profile entry field-by-field. Unknown keys are ignored, malformed
 * numbers default to 0, only known game modes/achievements are kept, and user-visible
 * strings stay bounded.
 */
function normalizeProfileEntry(userId: string, raw: Record<string, unknown>): PlayerProfile {
  const profile = createEmptyProfile(userId, userId, 0);
  const displayName = raw["displayName"];
  profile.displayName =
    typeof displayName === "string" && displayName.length > 0 ? displayName.slice(0, 256) : userId;
  for (const field of NUMERIC_PROFILE_FIELDS) {
    profile[field] = toNonNegativeInt(raw[field]);
  }
  const rawModeWins = isPlainObject(raw["modeWins"]) ? raw["modeWins"] : {};
  for (const mode of MODE_KEYS) {
    profile.modeWins[mode] = toNonNegativeInt(rawModeWins[mode]);
  }
  const rawAchievements = isPlainObject(raw["unlockedAchievements"]) ? raw["unlockedAchievements"] : {};
  const unlockedAchievements: Partial<Record<AchievementId, number>> = {};
  for (const achievement of ACHIEVEMENTS) {
    if (!Object.prototype.hasOwnProperty.call(rawAchievements, achievement.id)) continue;
    const unlockedAt = rawAchievements[achievement.id];
    if (typeof unlockedAt === "number" && Number.isFinite(unlockedAt) && unlockedAt >= 0) {
      unlockedAchievements[achievement.id] = Math.floor(unlockedAt);
    }
  }
  profile.unlockedAchievements = unlockedAchievements;
  return profile;
}

/**
 * JSON-backed persistent store for player stats, XP, levels, and gameplay achievements.
 * Strictly non-cosmetic (no skins, cases, crafting, or shop items).
 */
export class PlayerProfileStore {
  private readonly filePath: string;
  /** Null-prototype map so keys like "constructor"/"toString" never resolve to Object.prototype. */
  private cache: Record<string, PlayerProfile> = Object.create(null) as Record<string, PlayerProfile>;
  /** Corrupt bytes that could not be quarantined yet; must be preserved before the next save. */
  private pendingCorruptBytes: Buffer | null = null;
  private hasUnpreservedCorruptFile = false;

  constructor(filePath: string) {
    this.filePath = filePath;
    this.load();
  }

  private nextCorruptBackupPath(): string {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    let candidate = `${this.filePath}.corrupt-${stamp}`;
    let suffix = 1;
    while (existsSync(candidate)) {
      candidate = `${this.filePath}.corrupt-${stamp}-${suffix++}`;
    }
    return candidate;
  }

  /**
   * Moves (or copies) the unreadable/corrupt profile file aside so a later save can never
   * silently destroy the user's previous data. If preservation fails, the original bytes are
   * kept in memory and the next save refuses to overwrite the file until they are backed up.
   */
  private quarantineCorruptFile(rawBytes: Buffer | null, reason: string): void {
    const backupPath = this.nextCorruptBackupPath();
    try {
      if (existsSync(this.filePath)) {
        renameSync(this.filePath, backupPath);
      } else if (rawBytes) {
        writeFileSync(backupPath, rawBytes, { flag: "wx", mode: 0o600 });
      }
      console.warn(
        `[profileStore] ${this.filePath} is corrupt or unreadable (${reason}); quarantined it to ${backupPath} and starting with an empty cache.`,
      );
      return;
    } catch {
      // Fall through: try copying the bytes we already read before giving up.
    }
    if (rawBytes) {
      try {
        writeFileSync(backupPath, rawBytes, { flag: "wx", mode: 0o600 });
        console.warn(
          `[profileStore] ${this.filePath} is corrupt or unreadable (${reason}); preserved a copy at ${backupPath} and starting with an empty cache.`,
        );
        return;
      } catch {
        // Fall through: bytes cannot be preserved yet; block destructive saves.
      }
    }
    this.pendingCorruptBytes = rawBytes;
    this.hasUnpreservedCorruptFile = true;
    console.warn(
      `[profileStore] ${this.filePath} is corrupt or unreadable (${reason}) and could not be quarantined; keeping the original bytes and blocking saves until they can be preserved.`,
    );
  }

  private load(): void {
    this.cache = Object.create(null) as Record<string, PlayerProfile>;
    this.pendingCorruptBytes = null;
    this.hasUnpreservedCorruptFile = false;
    if (!existsSync(this.filePath)) return;

    let rawBytes: Buffer;
    try {
      rawBytes = readFileSync(this.filePath);
    } catch (error) {
      this.quarantineCorruptFile(null, `read failed: ${describeError(error)}`);
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBytes.toString("utf8"));
    } catch (error) {
      this.quarantineCorruptFile(rawBytes, `invalid JSON: ${describeError(error)}`);
      return;
    }
    if (!isPlainObject(parsed)) {
      this.quarantineCorruptFile(rawBytes, "top-level JSON value is not an object");
      return;
    }

    const loaded = Object.create(null) as Record<string, PlayerProfile>;
    let validEntries = 0;
    for (const [userId, entry] of Object.entries(parsed)) {
      if (!isPlainObject(entry)) continue;
      loaded[userId] = normalizeProfileEntry(userId, entry);
      validEntries++;
    }
    if (validEntries === 0 && Object.keys(parsed).length > 0) {
      this.quarantineCorruptFile(rawBytes, "no valid profile entries");
      return;
    }
    this.cache = loaded;
  }

  /** Ensures any unquarantined corrupt bytes are backed up before a save overwrites the file. */
  private ensureCorruptFilePreserved(): void {
    if (!this.hasUnpreservedCorruptFile) return;
    const backupPath = this.nextCorruptBackupPath();
    let preserved = false;
    if (this.pendingCorruptBytes) {
      try {
        writeFileSync(backupPath, this.pendingCorruptBytes, { flag: "wx", mode: 0o600 });
        preserved = true;
      } catch {
        // Try moving the original below.
      }
    }
    if (!preserved && existsSync(this.filePath)) {
      try {
        renameSync(this.filePath, backupPath);
        preserved = true;
      } catch {
        // Handled below.
      }
    }
    if (!preserved) {
      throw new Error(
        `[profileStore] Refusing to overwrite ${this.filePath}: the corrupt original could not be backed up.`,
      );
    }
    this.hasUnpreservedCorruptFile = false;
    this.pendingCorruptBytes = null;
  }

  /** Writes `cache` atomically (same-directory temp file + rename) and throws on I/O failure. */
  private save(cache: Record<string, PlayerProfile>): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    this.ensureCorruptFilePreserved();
    const tmpPath = `${this.filePath}.${process.pid}.tmp`;
    const payload = `${JSON.stringify(cache, null, 2)}\n`;
    try {
      writeFileSync(tmpPath, payload, { encoding: "utf8", mode: 0o600 });
      renameSync(tmpPath, this.filePath);
    } catch (error) {
      try {
        if (existsSync(tmpPath)) rmSync(tmpPath, { force: true });
      } catch {
        // Best-effort cleanup only; surface the original write error.
      }
      throw error;
    }
  }

  /** Returns an existing profile or a fresh unsaved blank profile. */
  getProfile(userId: string, fallbackName = "Player"): PlayerProfile {
    if (Object.prototype.hasOwnProperty.call(this.cache, userId)) {
      const existing = this.cache[userId];
      if (existing && isPlainObject(existing)) return structuredClone(existing);
    }
    return createEmptyProfile(userId, fallbackName, 0);
  }

  /** True if the user has played at least one recorded game. */
  hasProfile(userId: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.cache, userId);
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
    // Stage mutations on a cloned cache so a failed save leaves in-memory state untouched
    // and a retried recordGameEnd counts the game exactly once.
    const stagedCache = Object.create(null) as Record<string, PlayerProfile>;
    for (const [userId, profile] of Object.entries(this.cache)) {
      stagedCache[userId] = profile;
    }

    for (const player of state.players) {
      if (player.isBot) continue;
      mutated = true;

      const stored = stagedCache[player.id];
      const existing = stored ? structuredClone(stored) : createEmptyProfile(player.id, player.name, nowMs);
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
        // Check presence rather than truthiness so a recorded timestamp of 0 still counts as unlocked.
        if (existing.unlockedAchievements[ach.id] !== undefined) continue;
        if (ach.check(existing)) {
          existing.unlockedAchievements[ach.id] = nowMs;
          unlockedNow.push(ach);
          achievementXp += ach.xpBonus;
        }
      }

      const xpGained = 40 + roundBonus + winBonus + streakBonus + actionXp + achievementXp;
      existing.xp += xpGained;
      existing.updatedAtMs = nowMs;
      stagedCache[player.id] = existing;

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

    if (mutated) {
      this.save(stagedCache);
      this.cache = stagedCache;
    }
    return rewards;
  }
}
