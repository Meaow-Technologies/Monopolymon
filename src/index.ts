import { Client, Events, GatewayIntentBits } from "discord.js";
import { loadBotConfig, MonopolySessionManager, PlayerProfileStore } from "./discord/index.js";
import { GuildThemeStore } from "./render/index.js";

async function main(): Promise<void> {
  const config = loadBotConfig({ requireToken: true });
  const themeStore = new GuildThemeStore(config.themeStorePath, config.defaultBoardTheme);
  const profileStore = new PlayerProfileStore(config.profileStorePath);

  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
  });

  let shuttingDown = false;
  let sessions: MonopolySessionManager;
  const shutdown = (): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log("Shutting down Monopolymon...");
    sessions.stop();
    client.destroy();
    process.exit(0);
  };

  sessions = new MonopolySessionManager(client, themeStore, config.devUserId, shutdown, profileStore);

  client.once(Events.ClientReady, (readyClient) => {
    console.log(`Monopolymon logged in as ${readyClient.user.tag} (default theme: ${config.defaultBoardTheme})`);
    sessions.start();
  });

  client.on(Events.InteractionCreate, (interaction) => {
    void sessions.handleInteraction(interaction);
  });

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await client.login(config.discordToken);
}

main().catch((err: unknown) => {
  console.error("Failed to start Monopolymon:", err instanceof Error ? err.message : err);
  process.exit(1);
});
