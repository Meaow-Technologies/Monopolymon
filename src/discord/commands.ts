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

/** Builds the `/monopoly` slash command tree. */
export function buildMonopolyCommand(): SlashCommandBuilder {
  return new SlashCommandBuilder()
    .setName("monopoly")
    .setDescription("Play Monopolymon — real-company Monopoly with Modern & Vintage themes")
    .addSubcommand((sub) =>
      sub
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
        ),
    )
    .addSubcommand((sub) =>
      sub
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
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("company")
        .setDescription("Inspect a company deed, rent table, and real-world profile")
        .addStringOption((opt) =>
          opt
            .setName("name")
            .setDescription("Company name (e.g. Apple, Tesla, McDonald's, Visa)")
            .setRequired(true)
            .setAutocomplete(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("calc")
        .setDescription("Calculate rent for a company across all building/group levels")
        .addStringOption((opt) =>
          opt
            .setName("name")
            .setDescription("Company name")
            .setRequired(true)
            .setAutocomplete(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("rules")
        .setDescription("View Monopolymon rules")
        .addStringOption((opt) =>
          opt
            .setName("topic")
            .setDescription("Rule topic")
            .addChoices(...RULE_TOPICS),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("stop")
        .setDescription("Stop the active lobby or game in this channel/thread (host or moderator)"),
    )
    .addSubcommand((sub) =>
      sub.setName("help").setDescription("Quick overview of Monopolymon commands & gameplay"),
    ) as SlashCommandBuilder;
}

/** Returns JSON payload ready for Discord REST command registration. */
export function getCommandPayloads(): RESTPostAPIChatInputApplicationCommandsJSONBody[] {
  return [buildMonopolyCommand().toJSON()];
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
