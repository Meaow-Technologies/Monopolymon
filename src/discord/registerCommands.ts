import { REST, Routes } from "discord.js";
import { getCommandPayloads } from "./commands.js";
import { loadBotConfig } from "./config.js";

async function main(): Promise<void> {
  const config = loadBotConfig({ requireToken: true });
  const rest = new REST({ version: "10" }).setToken(config.discordToken);
  const body = getCommandPayloads();

  if (config.devGuildId) {
    console.log(`Registering ${body.length} slash command(s) to dev guild ${config.devGuildId}...`);
    await rest.put(
      Routes.applicationGuildCommands(config.discordClientId, config.devGuildId),
      { body },
    );
    console.log("Dev guild slash commands registered instantly!");
  } else {
    console.log(`Registering ${body.length} global slash command(s)...`);
    await rest.put(Routes.applicationCommands(config.discordClientId), { body });
    console.log("Global slash commands registered (may take a short while to propagate).");
  }
}

main().catch((err: unknown) => {
  console.error("Failed to deploy slash commands:", err);
  process.exit(1);
});
