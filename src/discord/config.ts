import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isBoardThemeId, type BoardThemeId } from "../render/index.js";

export interface BotConfig {
  discordToken: string;
  discordClientId: string;
  devGuildId: string | null;
  devUserId: string | null;
  defaultBoardTheme: BoardThemeId;
  themeStorePath: string;
  profileStorePath: string;
  logLevel: "debug" | "info" | "warn" | "error";
}

/**
 * Loads key=value pairs from a local `.env` file into `process.env` without overriding
 * variables already set in the environment. Zero external dependencies required.
 */
export function loadDotEnv(envPath = resolve(process.cwd(), ".env")): void {
  if (!existsSync(envPath)) return;
  const content = readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    if (!key || key in process.env) continue;
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

/** Parses and validates bot configuration from environment variables. */
export function loadBotConfig(options?: { requireToken?: boolean }): BotConfig {
  loadDotEnv();
  const requireToken = options?.requireToken ?? true;
  const discordToken = (process.env["DISCORD_TOKEN"] ?? "").trim();
  const discordClientId = (process.env["DISCORD_CLIENT_ID"] ?? "").trim();
  const devGuildIdRaw = (process.env["DISCORD_DEV_GUILD_ID"] ?? "").trim();
  const devUserIdRaw = (process.env["DISCORD_DEV_ID"] ?? "").trim();
  const themeRaw = (process.env["DEFAULT_BOARD_THEME"] ?? "modern").trim().toLowerCase();
  const logRaw = (process.env["LOG_LEVEL"] ?? "info").trim().toLowerCase();

  if (requireToken && !discordToken) {
    throw new Error(
      "Missing DISCORD_TOKEN. Copy .env.example to .env and paste your Discord bot token.",
    );
  }
  if (requireToken && !discordClientId) {
    throw new Error(
      "Missing DISCORD_CLIENT_ID. Add your Discord application client ID to .env.",
    );
  }

  const defaultBoardTheme: BoardThemeId = isBoardThemeId(themeRaw) ? themeRaw : "modern";
  const logLevel =
    logRaw === "debug" || logRaw === "info" || logRaw === "warn" || logRaw === "error"
      ? logRaw
      : "info";

  return {
    discordToken,
    discordClientId,
    devGuildId: devGuildIdRaw || null,
    devUserId: devUserIdRaw || null,
    defaultBoardTheme,
    themeStorePath: resolve(process.cwd(), "data/guild-themes.json"),
    profileStorePath: resolve(process.cwd(), "data/profiles.json"),
    logLevel,
  };
}
