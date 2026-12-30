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

/** Builds all top-level slash commands (no `/monopoly` prefix). */
export function buildSlashCommands(): SlashCommandBuilder[] {
  const createCmd = new SlashCommandBuilder()
    .setName("create")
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
        .setDescription("Run the game in a dedicated thread to keep this channel clean (default: true)"),
    ) as SlashCommandBuilder;

  const joinCmd = new SlashCommandBuilder()
    .setName("join")
    .setDescription("Join the active Monopolymon lobby in this channel/thread");

  const leaveCmd = new SlashCommandBuilder()
    .setName("leave")
    .setDescription("Leave the active Monopolymon lobby in this channel/thread");

  const statusCmd = new SlashCommandBuilder()
    .setName("status")
    .setDescription("View the live game board privately with quick trade, properties & mortgage menus");

  const tradeCmd = new SlashCommandBuilder()
    .setName("trade")
    .setDescription("Open the private Trade Builder for the active game");

  const propertiesCmd = new SlashCommandBuilder()
    .setName("properties")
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
    .setName("mortgage")
    .setDescription("Mortgage or unmortgage your properties privately");

  const themeCmd = new SlashCommandBuilder()
    .setName("theme")
    .setDescription("Switch this server's board theme (Moderators only)")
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
    .setName("company")
    .setDescription("Inspect a company deed, rent table, and real-world profile")
    .addStringOption((opt) =>
      opt
        .setName("name")
        .setDescription("Company name (e.g. Apple, Tesla, McDonald's, Visa)")
        .setRequired(true)
        .setAutocomplete(true),
    ) as SlashCommandBuilder;

  const calcCmd = new SlashCommandBuilder()
    .setName("calc")
    .setDescription("Calculate rent for a company across all building/group levels")
    .addStringOption((opt) =>
      opt
        .setName("name")
        .setDescription("Company name")
        .setRequired(true)
        .setAutocomplete(true),
    ) as SlashCommandBuilder;

  const rulesCmd = new SlashCommandBuilder()
    .setName("rules")
    .setDescription("View Monopolymon rules")
    .addStringOption((opt) =>
      opt
        .setName("topic")
        .setDescription("Rule topic")
        .addChoices(...RULE_TOPICS),
    ) as SlashCommandBuilder;

  const stopCmd = new SlashCommandBuilder()
    .setName("stop")
    .setDescription("Stop the active lobby or game in this channel/thread (host or moderator)");

  const helpCmd = new SlashCommandBuilder()
    .setName("help")
    .setDescription("Quick overview of all Monopolymon commands & gameplay");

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
  ];
}

/** Returns JSON payloads ready for Discord REST command registration. */
export function getCommandPayloads(): RESTPostAPIChatInputApplicationCommandsJSONBody[] {
  return buildSlashCommands().map((cmd) => cmd.toJSON());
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
