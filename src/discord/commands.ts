import {
  PermissionFlagsBits,
  SlashCommandBuilder,
  type RESTPostAPIChatInputApplicationCommandsJSONBody,
} from "discord.js";

export const RULE_TOPICS = [
  { name: "Overview", value: "overview" },
  { name: "Auctions ($2/$10/$50/$100, 90% off start)", value: "auctions" },
  { name: "Building & Corporations", value: "building" },
  { name: "Mortgages (7-round expiry)", value: "mortgages" },
  { name: "Trading & Balance Rule", value: "trading" },
  { name: "Casino Mini-Game & Jackpot", value: "casino" },
  { name: "Jail", value: "jail" },
  { name: "Dynamic Economy (Salary & Tax)", value: "economy" },
  { name: "Game Modes (Classic/Speed/Showdown/2v2/Custom)", value: "modes" },
  { name: "Speed Die (BUS / M1 / Triples)", value: "speed-die" },
] as const;

export type RuleTopicId = (typeof RULE_TOPICS)[number]["value"];

/** Builds all top-level slash commands with the `mp-` prefix. */
export function buildSlashCommands(): SlashCommandBuilder[] {
  const createCmd = new SlashCommandBuilder()
    .setName("mp-create")
    .setDescription("Open a new Monopolymon game lobby")
    .addStringOption((opt) =>
      opt
        .setName("mode")
        .setDescription("Game mode (default: Classic)")
        .addChoices(
          { name: "Classic (2-5 players, $15,000)", value: "classic" },
          { name: "Speed (2-5 players, $17,500, Speed Die)", value: "speed" },
          { name: "Showdown (3 players, $25,000, pre-dealt board)", value: "showdown" },
          { name: "2v2 Teams (4 players, alternating seats)", value: "team2v2" },
          { name: "Custom (configurable rules)", value: "custom" },
        ),
    )
    .addBooleanOption((opt) =>
      opt
        .setName("thread")
        .setDescription("Run the game in a separate thread instead of this channel (default: false)"),
    ) as SlashCommandBuilder;

  const joinCmd = new SlashCommandBuilder()
    .setName("mp-join")
    .setDescription("Join the active Monopolymon lobby in this channel/thread");

  const leaveCmd = new SlashCommandBuilder()
    .setName("mp-leave")
    .setDescription("Leave the active Monopolymon lobby in this channel/thread");

  const statusCmd = new SlashCommandBuilder()
    .setName("mp-status")
    .setDescription("View the live game board privately with quick trade, properties & mortgage menus");

  const tradeCmd = new SlashCommandBuilder()
    .setName("mp-trade")
    .setDescription("Open the private Trade Builder for the active game");

  const propertiesCmd = new SlashCommandBuilder()
    .setName("mp-properties")
    .setDescription("View your own properties, peek at a player's, or list all 28 companies")
    .addUserOption((opt) =>
      opt
        .setName("player")
        .setDescription("Optional player to inspect (leave empty to view your own)"),
    )
    .addBooleanOption((opt) =>
      opt
        .setName("all")
        .setDescription("Show all 28 properties on the board with ownership (default: false)"),
    ) as SlashCommandBuilder;

  const mortgageCmd = new SlashCommandBuilder()
    .setName("mp-mortgage")
    .setDescription("Mortgage or unmortgage your properties privately");

  const themeCmd = new SlashCommandBuilder()
    .setName("mp-theme")
    .setDescription("Switch this server's board theme (Manage Server or Admin)")
    .addStringOption((opt) =>
      opt
        .setName("style")
        .setDescription("Visual theme for rendered Monopoly boards")
        .setRequired(true)
        .addChoices(
          { name: "Modern (dark-slate, inspired by monopoly-game.io)", value: "modern" },
          { name: "Vintage (classic parchment & sage-mint serif)", value: "vintage" },
        ),
    ) as SlashCommandBuilder;

  const companyCmd = new SlashCommandBuilder()
    .setName("mp-company")
    .setDescription("Inspect a company deed, rent table, and real-world profile")
    .addStringOption((opt) =>
      opt
        .setName("name")
        .setDescription("Company name (e.g. Apple, Tesla, McDonald's, Visa)")
        .setRequired(true)
        .setAutocomplete(true),
    ) as SlashCommandBuilder;

  const calcCmd = new SlashCommandBuilder()
    .setName("mp-calc")
    .setDescription("Calculate rent for a company across all building/group levels")
    .addStringOption((opt) =>
      opt
        .setName("name")
        .setDescription("Company name")
        .setRequired(true)
        .setAutocomplete(true),
    ) as SlashCommandBuilder;

  const rulesCmd = new SlashCommandBuilder()
    .setName("mp-rules")
    .setDescription("View Monopolymon rules")
    .addStringOption((opt) =>
      opt
        .setName("topic")
        .setDescription("Rule topic")
        .addChoices(...RULE_TOPICS),
    ) as SlashCommandBuilder;

  const stopCmd = new SlashCommandBuilder()
    .setName("mp-stop")
    .setDescription("Stop the active lobby or game in this channel/thread (host or moderator)");

  const helpCmd = new SlashCommandBuilder()
    .setName("mp-help")
    .setDescription("Quick overview of all Monopolymon commands & gameplay");

  const pingCmd = new SlashCommandBuilder()
    .setName("mp-ping")
    .setDescription("Check bot latency, WebSocket ping, uptime, and active games");

  const profileCmd = new SlashCommandBuilder()
    .setName("mp-profile")
    .setDescription("View your or another player's XP, level, and gameplay stats")
    .addUserOption((opt) =>
      opt
        .setName("player")
        .setDescription("Player to inspect (leave empty to view your own profile)"),
    ) as SlashCommandBuilder;

  const achievementsCmd = new SlashCommandBuilder()
    .setName("mp-achievements")
    .setDescription("View unlocked and locked gameplay achievements")
    .addUserOption((opt) =>
      opt
        .setName("player")
        .setDescription("Player to inspect (leave empty to view your own achievements)"),
    ) as SlashCommandBuilder;

  const leaderboardCmd = new SlashCommandBuilder()
    .setName("mp-leaderboard")
    .setDescription("View top Monopolymon players by XP, wins, or highest net worth")
    .addStringOption((opt) =>
      opt
        .setName("sort")
        .setDescription("Ranking metric (default: XP / Level)")
        .addChoices(
          { name: "XP & Level", value: "xp" },
          { name: "Wins", value: "wins" },
          { name: "Highest Net Worth", value: "networth" },
        ),
    ) as SlashCommandBuilder;

  const devCmd = new SlashCommandBuilder()
    .setName("mp-dev")
    .setDescription("Developer-only testing commands")
    .setDefaultMemberPermissions(0n)
    .addSubcommand((sub) =>
      sub
        .setName("test")
        .setDescription("Instantly launch a sandbox match with AI bots (developer only)")
        .addBooleanOption((opt) =>
          opt
            .setName("include_me")
            .setDescription("Join seat 1 yourself alongside the bots (default: true)"),
        )
        .addIntegerOption((opt) =>
          opt
            .setName("bots")
            .setDescription("Number of AI bots (1-4, default: 2; auto-adjusted for Showdown/2v2)")
            .setMinValue(1)
            .setMaxValue(4),
        )
        .addStringOption((opt) =>
          opt
            .setName("mode")
            .setDescription("Game mode (default: classic)")
            .addChoices(
              { name: "Classic", value: "classic" },
              { name: "Speed (Speed Die)", value: "speed" },
              { name: "Showdown (3 players)", value: "showdown" },
              { name: "2v2 Teams (4 players)", value: "team2v2" },
            ),
        )
        .addStringOption((opt) =>
          opt
            .setName("difficulty")
            .setDescription("Bot AI difficulty (default: normal)")
            .addChoices(
              { name: "Easy", value: "easy" },
              { name: "Normal", value: "normal" },
              { name: "Hard", value: "hard" },
            ),
        )
        .addBooleanOption((opt) =>
          opt
            .setName("thread")
            .setDescription("Start in a separate thread instead of this channel (default: false)"),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("shutdown")
        .setDescription("Gracefully shut down the bot (developer only)"),
    ) as SlashCommandBuilder;

  return [
    createCmd,
    joinCmd,
    leaveCmd,
    statusCmd,
    tradeCmd,
    propertiesCmd,
    mortgageCmd,
    themeCmd,
    companyCmd,
    calcCmd,
    rulesCmd,
    stopCmd,
    helpCmd,
    pingCmd,
    profileCmd,
    achievementsCmd,
    leaderboardCmd,
    devCmd,
  ];
}

/** Returns JSON payloads ready for Discord REST command registration. */
export function getCommandPayloads(): RESTPostAPIChatInputApplicationCommandsJSONBody[] {
  return buildSlashCommands().map((cmd) => cmd.toJSON());
}

/** Checks whether a user ID matches the configured `DISCORD_DEV_ID`. */
export function isDeveloperUser(
  userId: string,
  devUserId: string | null | undefined,
): boolean {
  return Boolean(devUserId && devUserId.trim() !== "" && userId === devUserId.trim());
}

/** Checks whether a member has permission to toggle server-wide settings (ManageGuild / Admin). */
export function canManageServerTheme(
  permissions: Readonly<{ has(perm: bigint): boolean }> | null | undefined,
): boolean {
  if (!permissions) return false;
  return (
    permissions.has(PermissionFlagsBits.ManageGuild) ||
    permissions.has(PermissionFlagsBits.Administrator)
  );
}
