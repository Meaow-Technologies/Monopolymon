import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type Interaction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
  type TextBasedChannel,
} from "discord.js";
import {
  acceptTrade,
  buildUpgrade,
  buyProperty,
  cancelTrade,
  chooseSpeedBusMove,
  chooseSpeedTripleTarget,
  COMPANY_SPACES,
  confirmResume,
  createGame,
  createRulesConfig,
  declineProperty,
  declineTrade,
  endTurn,
  findCompany,
  formatLevelStars,
  getCompany,
  handleTimeout,
  mortgageProperty,
  passAuction,
  payDebt,
  payJailFine,
  placeAuctionBid,
  playCasino,
  proposeTrade,
  requestPause,
  rollDice,
  runBotStep,
  sellBuilding,
  skipCasino,
  surrender,
  unmortgageProperty,
  useJailFreeCard,
  votePause,
  type ActionResult,
  type BotDifficulty,
  type GameMode,
  type PlayerCreateInput,
} from "../engine/index.js";
import { GuildThemeStore, isBoardThemeId, renderBoardPng } from "../render/index.js";
import {
  canManageServerTheme,
  isDeveloperUser,
  type RuleTopicId,
} from "./commands.js";
import {
  applyEventsToSessionStats,
  type LeaderboardSort,
  type PlayerProfileStore,
} from "./profileStore.js";
import type { ActiveGameSession, LobbyState, TradeDraft } from "./types.js";
import {
  ALL_PROPERTIES_TARGET,
  buildActionRows,
  buildAchievementsEmbed,
  buildActionNoticeMessage,
  buildAuctionClosedMessage,
  buildAuctionMessage,
  buildCompanyEmbed,
  buildCustomRulesModal,
  buildGameRewardsEmbed,
  buildGameView,
  buildLeaderboardEmbed,
  buildLobbyView,
  buildManagePortfolioView,
  buildMortgageMenuView,
  buildPortfolioActionButtonsView,
  buildProfileEmbed,
  buildPropertiesDropdownView,
  buildPropertyDeedMessageView,
  buildRentCalcEmbed,
  buildRollLandingMessage,
  buildRulesEmbed,
  buildStatusView,
  buildTradeBuilderView,
  buildUpgradeMenuView,
  formatAuctionTimerContent,
  formatTurnTimerContent,
  type PortfolioActionMode,
  type RenderedMessage,
} from "./views.js";

const BOT_STEP_INTERVAL_MS = 1200;
const TIMER_EDIT_INTERVAL_MS = 4000;
const TICK_INTERVAL_MS = 1000;

/**
 * Coordinates active Discord lobbies, live games, timers, AI bot stepping,
 * and per-guild board theme preferences.
 */
export class MonopolySessionManager {
  private readonly client: Client;
  private readonly themeStore: GuildThemeStore;
  private readonly devUserId: string | null;
  private readonly onShutdown: (() => void) | null;
  private readonly profileStore: PlayerProfileStore | null;
  private readonly lobbies = new Map<string, LobbyState>();
  private readonly sessions = new Map<string, ActiveGameSession>();
  private readonly channelToId = new Map<string, string>();
  /** Serializes mutations for a single lobby so reposts/joins/leaves cannot interleave. */
  private readonly lobbyQueues = new Map<string, Promise<void>>();
  private nextId = 1;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    client: Client,
    themeStore: GuildThemeStore,
    devUserId: string | null = null,
    onShutdown: (() => void) | null = null,
    profileStore: PlayerProfileStore | null = null,
  ) {
    this.client = client;
    this.themeStore = themeStore;
    this.devUserId = devUserId;
    this.onShutdown = onShutdown;
    this.profileStore = profileStore;
  }

  /** Starts the background timer loop (bot turns & turn/auction/debt/pause timeouts). */
  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick().catch((err: unknown) => {
        console.error("Monopolymon tick error:", err instanceof Error ? err.message : err);
      });
    }, TICK_INTERVAL_MS);
  }

  /** Stops the background timer loop cleanly on shutdown. */
  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Central interaction router registered on `client.on("interactionCreate")`. */
  async handleInteraction(interaction: Interaction): Promise<void> {
    try {
      if (interaction.isAutocomplete()) {
        await this.handleAutocomplete(interaction);
      } else if (interaction.isChatInputCommand()) {
        await this.handleCommand(interaction);
      } else if (interaction.isButton()) {
        await this.handleButton(interaction);
      } else if (interaction.isStringSelectMenu()) {
        await this.handleSelectMenu(interaction);
      } else if (interaction.isModalSubmit()) {
        await this.handleModal(interaction);
      }
    } catch (err) {
      console.error("Interaction handler error:", err);
      if (interaction.isRepliable()) {
        if (!interaction.replied && !interaction.deferred) {
          await interaction.reply({
            content: "Something went wrong while handling that action.",
            flags: MessageFlags.Ephemeral,
          }).catch((replyErr: unknown) => {
            console.error("Failed to send interaction error reply:", this.errorMessage(replyErr));
          });
        } else if (interaction.deferred && !interaction.replied) {
          // Acknowledged but never answered. Component interactions defer by UPDATING the
          // original Roll/Landed/board message, so never editReply here (that would overwrite
          // game history). Send an ephemeral follow-up instead; deferred slash commands have no
          // original message to clobber, so editReply is safe and keeps the reply ephemeral.
          const isComponent =
            interaction.isButton() || interaction.isStringSelectMenu() || interaction.isModalSubmit();
          if (isComponent) {
            await interaction.followUp({
              content: "Something went wrong while handling that action.",
              flags: MessageFlags.Ephemeral,
            }).catch((followErr: unknown) => {
              console.error("Failed to send interaction error follow-up:", this.errorMessage(followErr));
            });
          } else {
            await interaction.editReply({
              content: "Something went wrong while handling that action.",
            }).catch((editErr: unknown) => {
              console.error("Failed to send interaction error follow-up:", this.errorMessage(editErr));
            });
          }
        }
      }
    }
  }

  private async handleAutocomplete(interaction: AutocompleteInteraction): Promise<void> {
    if (interaction.commandName !== "mp-company" && interaction.commandName !== "mp-calc") return;
    const focused = interaction.options.getFocused().trim().toLowerCase();
    const matches = COMPANY_SPACES.filter(
      (c) =>
        !focused ||
        c.name.toLowerCase().includes(focused) ||
        c.id.includes(focused),
    )
      .slice(0, 25)
      .map((c) => ({ name: `${c.name} (#${c.position}, $${c.price.toLocaleString()})`, value: c.id }));
    await interaction.respond(matches);
  }

  private getActiveLobby(channelId: string): LobbyState | undefined {
    const id = this.channelToId.get(channelId);
    return id ? this.lobbies.get(id) : undefined;
  }

  private getActiveSession(channelId: string): ActiveGameSession | undefined {
    const id = this.channelToId.get(channelId);
    return id ? this.sessions.get(id) : undefined;
  }

  /** Deletes a channel mapping only when it still points at the expected lobby/session. */
  private deleteChannelMapping(channelId: string, expectedId: string): void {
    if (this.channelToId.get(channelId) === expectedId) {
      this.channelToId.delete(channelId);
    }
  }

  /** True when the channel is mapped to a live lobby or session (cleans dangling mappings). */
  private isChannelOccupied(channelId: string): boolean {
    const id = this.channelToId.get(channelId);
    if (!id) return false;
    if (this.lobbies.has(id) || this.sessions.has(id)) return true;
    this.channelToId.delete(channelId);
    return false;
  }

  /** Runs `fn` after all previously queued mutations for the same lobby have settled. */
  private enqueueLobby(lobbyId: string, fn: () => Promise<void>): Promise<void> {
    const previous = this.lobbyQueues.get(lobbyId) ?? Promise.resolve();
    const run = previous.then(fn, fn);
    const settled = run.then(
      () => undefined,
      () => undefined,
    );
    this.lobbyQueues.set(lobbyId, settled);
    void settled.finally(() => {
      if (this.lobbyQueues.get(lobbyId) === settled) this.lobbyQueues.delete(lobbyId);
    });
    return run;
  }

  /** Clears stale casino number picks whenever the game is no longer in that player's casino turn. */
  private syncCasinoPicks(session: ActiveGameSession): void {
    const phase = session.state.phase;
    if (phase.kind !== "casino") {
      if (session.casinoPicks.size > 0) session.casinoPicks.clear();
      return;
    }
    for (const key of [...session.casinoPicks.keys()]) {
      if (key !== phase.playerId) session.casinoPicks.delete(key);
    }
  }

  /** True for a valid integer board position that holds a company in this game. */
  private isValidPropertyPosition(session: ActiveGameSession, pos: number): boolean {
    return Number.isInteger(pos) && pos >= 0 && pos < 40 && session.state.properties[pos] !== undefined;
  }

  private isUnknownMessageError(err: unknown): boolean {
    return typeof err === "object" && err !== null && (err as { code?: unknown }).code === 10008;
  }

  private errorMessage(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
  }

  /**
   * Logs a concise failure for a Discord send/edit without leaking message content or secrets.
   * Unknown-message (10008) failures are expected when a message was deleted, so they are skipped.
   */
  private logDiscordFailure(
    action: string,
    session: ActiveGameSession | null,
    channelId: string,
    messageId: string | null,
    err: unknown,
  ): void {
    if (this.isUnknownMessageError(err)) return;
    const parts = [`${action} failed`, `channel=${channelId}`];
    if (session) parts.push(`session=${session.id}`);
    if (messageId) parts.push(`message=${messageId}`);
    console.error(`${parts.join(" ")}:`, this.errorMessage(err));
  }

  private async handleCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    const cmd = interaction.commandName;

    switch (cmd) {
      case "mp-ping": {
        const wsPing = this.client.ws?.ping ?? -1;
        const wsLabel = wsPing >= 0 ? `${Math.round(wsPing)} ms` : "measuring...";
        const roundTrip = Math.max(0, Date.now() - interaction.createdTimestamp);
        const uptimeSec = Math.floor((this.client.uptime ?? 0) / 1000);
        const hrs = Math.floor(uptimeSec / 3600);
        const mins = Math.floor((uptimeSec % 3600) / 60);
        const secs = uptimeSec % 60;
        const uptimeLabel = hrs > 0 ? `${hrs}h ${mins}m ${secs}s` : mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
        await interaction.reply({
          content: [
            `🏓 **Pong!**`,
            `• Bot Latency: **${roundTrip} ms**`,
            `• WebSocket Ping: **${wsLabel}**`,
            `• Uptime: **${uptimeLabel}**`,
            `• Active Games: **${this.sessions.size}** · Lobbies: **${this.lobbies.size}**`,
          ].join("\n"),
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      case "mp-help": {
        await interaction.reply({
          embeds: [
            buildRulesEmbed("overview").setTitle("🎲 Monopolymon Commands").setDescription(
              [
                "• `/mp-create [mode] [thread]` — Open a game lobby (Classic, Speed, Showdown, 2v2, Custom)",
                "• `/mp-join` — Join the active lobby in this channel/thread",
                "• `/mp-leave` — Leave the active lobby in this channel/thread",
                "• `/mp-status` — View the live board privately with Trade, Properties & Mortgage menus",
                "• `/mp-trade` — Open the private Trade Builder",
                "• `/mp-properties [player] [all]` — Peek at your own or any player's property list & deed cards",
                "• `/mp-mortgage` — Mortgage or unmortgage your properties privately",
                "• `/mp-theme <modern|vintage>` — Switch this server's board theme *(Manage Server or Admin)*",
                "• `/mp-company <name>` — Inspect any company deed & rent table",
                "• `/mp-calc <name>` — Quick rent calculator",
                "• `/mp-rules [topic]` — Read rules (including custom auctions!)",
                "• `/mp-stop` — Stop the active lobby/game in this channel",
                "• `/mp-ping` — Check bot latency, WebSocket ping & uptime",
                "• `/mp-profile [player]` — View XP, level, win rate & lifetime stats",
                "• `/mp-achievements [player]` — View unlocked & locked gameplay achievements",
                "• `/mp-leaderboard [sort]` — Top players by XP, wins, or net worth",
              ].join("\n"),
            ),
          ],
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      case "mp-profile": {
        if (!this.profileStore) {
          await interaction.reply({ content: "Profile tracking is not configured.", flags: MessageFlags.Ephemeral });
          return;
        }
        const target = interaction.options.getUser("player") ?? interaction.user;
        const profile = this.profileStore.getProfile(
          target.id,
          target.globalName ?? target.username,
        );
        await interaction.reply({
          embeds: [buildProfileEmbed(profile, target.displayAvatarURL())],
          allowedMentions: { parse: [] },
        });
        return;
      }

      case "mp-achievements": {
        if (!this.profileStore) {
          await interaction.reply({ content: "Profile tracking is not configured.", flags: MessageFlags.Ephemeral });
          return;
        }
        const target = interaction.options.getUser("player") ?? interaction.user;
        const profile = this.profileStore.getProfile(
          target.id,
          target.globalName ?? target.username,
        );
        await interaction.reply({
          embeds: [buildAchievementsEmbed(profile)],
          allowedMentions: { parse: [] },
        });
        return;
      }

      case "mp-leaderboard": {
        if (!this.profileStore) {
          await interaction.reply({ content: "Profile tracking is not configured.", flags: MessageFlags.Ephemeral });
          return;
        }
        const sort = (interaction.options.getString("sort") ?? "xp") as LeaderboardSort;
        const top = this.profileStore.getLeaderboard(sort, 10);
        await interaction.reply({
          embeds: [buildLeaderboardEmbed(top, sort)],
          allowedMentions: { parse: [] },
        });
        return;
      }

      case "mp-join": {
        const initialLobby = this.getActiveLobby(interaction.channelId);
        if (!initialLobby) {
          await interaction.reply({
            content: "There is no active lobby in this channel/thread. Start one with `/mp-create`!",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        await this.enqueueLobby(initialLobby.id, async () => {
          const lobby = this.getActiveLobby(interaction.channelId);
          if (!lobby) {
            await interaction.reply({
              content: "There is no active lobby in this channel/thread. Start one with `/mp-create`!",
              flags: MessageFlags.Ephemeral,
            });
            return;
          }
          const error = this.tryJoinLobby(
            lobby,
            interaction.user.id,
            interaction.user.globalName ?? interaction.user.username,
          );
          if (error) {
            await interaction.reply({ content: error, flags: MessageFlags.Ephemeral });
            return;
          }
          await interaction.reply({
            content: `✅ You joined the **${lobby.mode.toUpperCase()}** lobby!`,
            flags: MessageFlags.Ephemeral,
          });
          await this.repostLobbyMessage(lobby);
        });
        return;
      }

      case "mp-leave": {
        const initialLobby = this.getActiveLobby(interaction.channelId);
        if (!initialLobby) {
          await interaction.reply({
            content: "There is no active lobby in this channel/thread.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        await this.enqueueLobby(initialLobby.id, async () => {
          const lobby = this.getActiveLobby(interaction.channelId);
          if (!lobby) {
            await interaction.reply({
              content: "There is no active lobby in this channel/thread.",
              flags: MessageFlags.Ephemeral,
            });
            return;
          }
          const outcome = this.tryLeaveLobby(lobby, interaction.user.id);
          if (outcome === "not_in_lobby") {
            await interaction.reply({ content: "You are not in this lobby.", flags: MessageFlags.Ephemeral });
            return;
          }
          if (outcome === "cancelled") {
            await this.deleteLobbyMessage(lobby);
            await interaction.reply({ content: "Left the lobby. No human players remained, so the lobby was cancelled." });
            return;
          }
          await interaction.reply({ content: "You left the lobby.", flags: MessageFlags.Ephemeral });
          await this.repostLobbyMessage(lobby);
        });
        return;
      }

      case "mp-status": {
        const session = this.getActiveSession(interaction.channelId);
        if (!session) {
          await interaction.reply({
            content: "There is no active game in this channel/thread.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        await interaction.editReply(await buildStatusView(session, interaction.user.id));
        return;
      }

      case "mp-trade": {
        const session = this.getActiveSession(interaction.channelId);
        if (!session) {
          await interaction.reply({
            content: "There is no active game in this channel/thread.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        const player = session.state.players.find((p) => p.id === interaction.user.id && !p.bankrupt);
        if (!player) {
          await interaction.reply({
            content: "You must be an active player in this game to trade.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        const draft: TradeDraft = {
          fromPlayerId: interaction.user.id,
          toPlayerId: null,
          offer: { cash: 0, properties: [] },
          request: { cash: 0, properties: [] },
        };
        session.tradeDrafts.set(interaction.user.id, draft);
        await interaction.reply({
          ...buildTradeBuilderView(session, draft),
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      case "mp-properties": {
        const session = this.getActiveSession(interaction.channelId);
        if (!session) {
          await interaction.reply({
            content: "There is no active game in this channel/thread.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        const showAll = interaction.options.getBoolean("all") ?? false;
        const targetUser = interaction.options.getUser("player");
        if (showAll) {
          await interaction.reply({
            ...buildPropertiesDropdownView(session, interaction.user.id, ALL_PROPERTIES_TARGET),
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        const targetId = targetUser?.id ?? interaction.user.id;
        if (targetUser && !session.state.players.some((p) => p.id === targetId)) {
          await interaction.reply({
            content: `**${targetUser.username}** is not a player in this game.`,
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        await interaction.reply({
          ...buildPropertiesDropdownView(session, interaction.user.id, targetId),
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      case "mp-mortgage": {
        const session = this.getActiveSession(interaction.channelId);
        if (!session) {
          await interaction.reply({
            content: "There is no active game in this channel/thread.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        await interaction.reply({
          ...buildMortgageMenuView(session, interaction.user.id),
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      case "mp-rules": {
        const topic = (interaction.options.getString("topic") ?? "overview") as RuleTopicId;
        await interaction.reply({ embeds: [buildRulesEmbed(topic)], flags: MessageFlags.Ephemeral });
        return;
      }

      case "mp-company": {
        const query = interaction.options.getString("name", true);
        const company = findCompany(query);
        if (!company) {
          const shown = query.length > 80 ? `${query.slice(0, 80)}…` : query;
          await interaction.reply({
            content: `No company found matching "${shown}".`,
            flags: MessageFlags.Ephemeral,
            allowedMentions: { parse: [] },
          });
          return;
        }
        await interaction.reply({ embeds: [buildCompanyEmbed(company)] });
        return;
      }

      case "mp-calc": {
        const query = interaction.options.getString("name", true);
        const company = findCompany(query);
        if (!company) {
          const shown = query.length > 80 ? `${query.slice(0, 80)}…` : query;
          await interaction.reply({
            content: `No company found matching "${shown}".`,
            flags: MessageFlags.Ephemeral,
            allowedMentions: { parse: [] },
          });
          return;
        }
        await interaction.reply({ embeds: [buildRentCalcEmbed(company)], flags: MessageFlags.Ephemeral });
        return;
      }

      case "mp-theme": {
        if (!interaction.guildId) {
          await interaction.reply({
            content: "Board themes are configured per Discord server.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        if (!canManageServerTheme(interaction.memberPermissions)) {
          await interaction.reply({
            content: "Only server moderators with **Manage Server** or **Administrator** permission can change the board theme.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        const style = interaction.options.getString("style", true);
        if (!isBoardThemeId(style)) {
          await interaction.reply({ content: "Invalid theme style.", flags: MessageFlags.Ephemeral });
          return;
        }
        await interaction.deferReply();
        this.themeStore.setTheme(interaction.guildId, style);
        // Reflect the new theme on active sessions; new messages rendered by the game will use it.
        // Do not rewrite the latest Roll/Landed/Auction message in place (that would overwrite game
        // history and could re-enable stale buttons); history stays untouched.
        for (const s of this.sessions.values()) {
          if (s.guildId === interaction.guildId) {
            s.themeId = style;
          }
        }
        const preview = renderBoardPng(style);
        await interaction.editReply({
          content: `Board theme updated to **${style === "vintage" ? "Vintage" : "Modern"}** for this server!`,
          files: [{ attachment: preview, name: `monopolymon-${style}.png` }],
        });
        return;
      }

      case "mp-stop": {
        const existingId = this.channelToId.get(interaction.channelId);
        if (!existingId) {
          await interaction.reply({ content: "There is no active lobby or game in this channel.", flags: MessageFlags.Ephemeral });
          return;
        }
        const lobby = this.lobbies.get(existingId);
        const session = this.sessions.get(existingId);
        const hostId = lobby?.hostId ?? session?.hostId;
        const isAllowed =
          interaction.user.id === hostId || canManageServerTheme(interaction.memberPermissions);
        if (!isAllowed) {
          await interaction.reply({
            content: "Only the game host or a server moderator can stop this game.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        if (session) {
          // If the game already finished but profile persistence failed (pending tick retry),
          // attempt to finalize it now before the session is removed by /mp-stop.
          if (session.state.phase.kind === "game_over" && !session.statsRecorded) {
            this.cleanupIfEnded(session);
          }
          session.stopped = true;
          await Promise.all([
            this.disableMessageButtons(session.channelId, session.messageId),
            this.disableMessageButtons(session.channelId, session.auctionMessageId),
          ]);
          session.auctionMessageId = null;
        }
        if (lobby) {
          await this.disableMessageButtons(lobby.channelId, lobby.messageId);
        }
        this.lobbies.delete(existingId);
        this.sessions.delete(existingId);
        if (lobby) this.deleteChannelMapping(lobby.channelId, existingId);
        if (session) this.deleteChannelMapping(session.channelId, existingId);
        this.deleteChannelMapping(interaction.channelId, existingId);
        await interaction.reply({ content: "Stopped the active Monopolymon lobby/game in this channel." });
        return;
      }

      case "mp-dev": {
        const sub = interaction.options.getSubcommand();
        if (!isDeveloperUser(interaction.user.id, this.devUserId)) {
          await interaction.reply({
            content: "⛔ This command is restricted to the bot developer (`DISCORD_DEV_ID`).",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        if (sub === "shutdown") {
          await interaction.reply({
            content: "🛑 Shutting down Monopolymon...",
            flags: MessageFlags.Ephemeral,
          });
          this.stop();
          const cb = this.onShutdown;
          if (cb) {
            setTimeout(() => cb(), 150);
          }
          return;
        }
        if (sub === "test") {
          // Acknowledge immediately so thread creation / rendering never misses Discord's 3s window.
          await interaction.deferReply({ flags: MessageFlags.Ephemeral });
          const includeMe = interaction.options.getBoolean("include_me") ?? true;
          const requestedBots = interaction.options.getInteger("bots") ?? 2;
          const mode = (interaction.options.getString("mode") ?? "classic") as GameMode;
          const difficulty = (interaction.options.getString("difficulty") ?? "normal") as BotDifficulty;
          const useThread = interaction.options.getBoolean("thread") ?? false;

          const rules = createRulesConfig(mode);
          const humanCount = includeMe ? 1 : 0;
          const minBots = Math.max(1, rules.minPlayers - humanCount);
          const maxBots = Math.max(minBots, rules.maxPlayers - humanCount);
          const botCount = Math.min(maxBots, Math.max(minBots, requestedBots));

          const sessionId = `dev${this.nextId++}`;
          let targetChannel: TextBasedChannel | null = interaction.channel;

          if (!useThread && this.isChannelOccupied(interaction.channelId)) {
            await interaction.editReply({
              content: "A lobby or game is already active in this channel. Use `/mp-stop` first or pass `thread:true`.",
            });
            return;
          }

          let threadCreated = false;
          if (useThread && interaction.channel && interaction.channel.type === ChannelType.GuildText) {
            try {
              targetChannel = await interaction.channel.threads.create({
                name: `dev-test-${mode}-${sessionId}`,
                autoArchiveDuration: 1440,
              });
              threadCreated = true;
            } catch {
              targetChannel = interaction.channel;
            }
          }

          // If thread creation failed (or could not be attempted) and we fell back to the current
          // channel, never clobber an existing lobby/session mapping.
          if (!threadCreated && targetChannel && targetChannel.id === interaction.channelId) {
            if (this.isChannelOccupied(targetChannel.id)) {
              await interaction.editReply({
                content: useThread
                  ? "Could not create a thread, and a lobby or game is already active in this channel. Use `/mp-stop` first."
                  : "A lobby or game is already active in this channel. Use `/mp-stop` first or pass `thread:true`.",
              });
              return;
            }
          }

          if (!targetChannel || !("send" in targetChannel)) {
            await interaction.editReply({
              content: "Cannot start a test match in this channel type.",
            });
            return;
          }

          const players: PlayerCreateInput[] = [];
          if (includeMe) {
            players.push({
              id: interaction.user.id,
              name: interaction.user.globalName ?? interaction.user.username,
              ...(rules.teamMode ? { team: 0 as const } : {}),
            });
          }
          for (let i = 1; i <= botCount; i++) {
            const seatIdx = players.length;
            players.push({
              id: `bot-${sessionId}-${i}`,
              name: `Bot ${i}`,
              isBot: true,
              botDifficulty: difficulty,
              ...(rules.teamMode ? { team: (seatIdx % 2) as 0 | 1 } : {}),
            });
          }

          const nowMs = Date.now();
          const state = createGame({ id: sessionId, mode, players, nowMs });
          const session: ActiveGameSession = {
            id: sessionId,
            guildId: interaction.guildId,
            channelId: targetChannel.id,
            messageId: null,
            auctionMessageId: null,
            hostId: interaction.user.id,
            state,
            themeId: this.themeStore.getThemeId(interaction.guildId),
            casinoPicks: new Map(),
            tradeDrafts: new Map(),
            lastBotStepAtMs: 0,
            lastTimerEditAtMs: nowMs,
            // Hold the session lock until the first board message is sent so a tick cannot
            // bot-step (or time out) the game before players ever see it.
            busy: true,
          };

          this.sessions.set(session.id, session);
          this.channelToId.set(session.channelId, session.id);

          try {
            await interaction.editReply({
              content: `🧪 Started **${mode.toUpperCase()}** dev test (${includeMe ? "you + " : ""}${botCount} ${difficulty.toUpperCase()} bot${botCount === 1 ? "" : "s"})${targetChannel.id !== interaction.channelId ? ` in <#${targetChannel.id}>` : ""}!`,
            });
            const published = await this.sendFreshGameMessage(session, await buildGameView(session, nowMs));
            if (!published) throw new Error("Failed to send initial game board message");
          } catch (err) {
            // Initial publish failed: don't leave a half-initialized session registered.
            session.stopped = true;
            this.sessions.delete(session.id);
            this.deleteChannelMapping(session.channelId, session.id);
            throw err;
          } finally {
            session.busy = false;
          }
        }
        return;
      }

      case "mp-create": {
        const mode = (interaction.options.getString("mode") ?? "classic") as GameMode;
        const useThread = interaction.options.getBoolean("thread") ?? false;
        const lobbyId = `m${this.nextId++}`;
        let targetChannel: TextBasedChannel | null = interaction.channel;
        let threadCreated = false;

        // Thread creation can exceed Discord's 3s acknowledgement window; defer when threading.
        if (useThread) {
          await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        }

        if (!useThread && this.isChannelOccupied(interaction.channelId)) {
          await interaction.reply({
            content: "A lobby or game is already active in this channel. Use `/mp-stop` first or enable `thread:true`.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }

        if (
          useThread &&
          interaction.channel &&
          interaction.channel.type === ChannelType.GuildText
        ) {
          try {
            const thread = await interaction.channel.threads.create({
              name: `monopolymon-${mode}-${lobbyId}`,
              autoArchiveDuration: 1440,
            });
            targetChannel = thread;
            threadCreated = true;
          } catch {
            // Fall back to current channel if bot lacks CreatePublicThreads permission
            targetChannel = interaction.channel;
          }
        }

        if (!threadCreated && this.isChannelOccupied(interaction.channelId)) {
          const content = useThread
            ? "Could not create a thread, and a lobby or game is already active in this channel. Use `/mp-stop` first."
            : "A lobby or game is already active in this channel. Use `/mp-stop` first or enable `thread:true`.";
          if (useThread) {
            await interaction.editReply({ content });
          } else {
            await interaction.reply({ content, flags: MessageFlags.Ephemeral });
          }
          return;
        }

        if (!targetChannel || !("send" in targetChannel)) {
          const content = "Cannot create a lobby in this channel type.";
          if (useThread) {
            await interaction.editReply({ content });
          } else {
            await interaction.reply({ content, flags: MessageFlags.Ephemeral });
          }
          return;
        }

        const themeId = this.themeStore.getThemeId(interaction.guildId);
        const lobby: LobbyState = {
          id: lobbyId,
          guildId: interaction.guildId,
          channelId: targetChannel.id,
          messageId: null,
          hostId: interaction.user.id,
          mode,
          customRules: {},
          players: [
            {
              id: interaction.user.id,
              name: interaction.user.globalName ?? interaction.user.username,
              ...(mode === "team2v2" ? { team: 0 as const } : {}),
            },
          ],
          nextBotSeq: 1,
          createdAtMs: Date.now(),
        };

        this.lobbies.set(lobbyId, lobby);
        this.channelToId.set(targetChannel.id, lobbyId);

        const view = buildLobbyView(lobby, themeId);
        if (!useThread) {
          const response = await interaction.reply({ ...view, withResponse: true });
          lobby.messageId = response.resource?.message?.id ?? null;
        } else {
          const msg = await targetChannel.send(view);
          lobby.messageId = msg.id;
          await interaction.editReply({
            content:
              targetChannel.id === interaction.channelId
                ? `Created a **${mode.toUpperCase()}** lobby in this channel!`
                : `Created a **${mode.toUpperCase()}** lobby in <#${targetChannel.id}>!`,
          });
        }
        return;
      }
    }
  }

  private async handleButton(interaction: ButtonInteraction): Promise<void> {
    const parts = interaction.customId.split(":");
    if (parts[0] !== "mono") return;
    const scope = parts[1];

    if (scope === "lobby") {
      await this.handleLobbyButton(interaction, parts[2]!, parts[3]!);
      return;
    }

    if (scope === "botdiff") {
      const lobbyId = parts[3]!;
      const difficulty = parts[2] as BotDifficulty;
      await this.enqueueLobby(lobbyId, async () => {
        await this.addBotToLobby(interaction, lobbyId, difficulty);
      });
      return;
    }

    if (
      scope === "game" ||
      scope === "auc" ||
      scope === "casino" ||
      scope === "bus" ||
      scope === "debt" ||
      scope === "trade" ||
      scope === "tb" ||
      scope === "prop" ||
      scope === "upg" ||
      scope === "mgr"
    ) {
      const sessionId = parts[parts.length - 1]!;
      const session = this.sessions.get(sessionId);
      if (!session || session.stopped) {
        await interaction.reply({ content: "This game has ended or expired.", flags: MessageFlags.Ephemeral });
        return;
      }

      const action = parts[2]!;
      const isReadOnlyMenu =
        (scope === "game" &&
          (action === "props" ||
            action === "props_all" ||
            action === "manage" ||
            action === "mortmenu" ||
            action === "trade")) ||
        (scope === "upg" && action === "open") ||
        (scope === "mgr" && (action === "menu" || action === "back")) ||
        (scope === "auc" && action === "custom") ||
        (scope === "tb" && action === "cash");

      if (isReadOnlyMenu) {
        await this.handleSessionButton(interaction, session, scope, parts);
        return;
      }

      const ran = await this.withSessionLock(session, async () => {
        await this.handleSessionButton(interaction, session, scope, parts);
      });
      if (!ran && !interaction.replied && !interaction.deferred) {
        await interaction.reply({
          content: "⏳ Updating the board — please tap again in a second.",
          flags: MessageFlags.Ephemeral,
        });
      }
    }
  }

  private tryJoinLobby(lobby: LobbyState, userId: string, displayName: string): string | null {
    const rules = createRulesConfig(lobby.mode, lobby.customRules);
    if (lobby.players.some((p) => p.id === userId)) {
      return "You are already in this lobby.";
    }
    if (lobby.players.length >= rules.maxPlayers) {
      return "This lobby is full.";
    }
    const team0Count = lobby.players.filter((p) => p.team === 0).length;
    const team1Count = lobby.players.filter((p) => p.team === 1).length;
    lobby.players.push({
      id: userId,
      name: displayName,
      ...(rules.teamMode ? { team: team0Count <= team1Count ? (0 as const) : (1 as const) } : {}),
    });
    return null;
  }

  private tryLeaveLobby(lobby: LobbyState, userId: string): "not_in_lobby" | "left" | "cancelled" {
    const idx = lobby.players.findIndex((p) => p.id === userId);
    if (idx === -1) return "not_in_lobby";
    lobby.players.splice(idx, 1);
    if (lobby.hostId === userId) {
      const nextHuman = lobby.players.find((p) => !p.isBot);
      if (nextHuman) {
        lobby.hostId = nextHuman.id;
      } else {
        this.lobbies.delete(lobby.id);
        this.deleteChannelMapping(lobby.channelId, lobby.id);
        return "cancelled";
      }
    }
    return "left";
  }

  private async handleLobbyButton(
    interaction: ButtonInteraction,
    action: string,
    lobbyId: string,
  ): Promise<void> {
    if (action === "start") {
      await this.handleLobbyStart(interaction, lobbyId);
      return;
    }
    // Serialize lobby mutations per lobby (queue is released when the interaction completes).
    await this.enqueueLobby(lobbyId, async () => {
      const lobby = this.lobbies.get(lobbyId);
      if (!lobby) {
        await interaction.reply({ content: "This lobby is no longer active.", flags: MessageFlags.Ephemeral });
        return;
      }
      const themeId = this.themeStore.getThemeId(lobby.guildId);

      switch (action) {
        case "join": {
          const error = this.tryJoinLobby(
            lobby,
            interaction.user.id,
            interaction.user.globalName ?? interaction.user.username,
          );
          if (error) {
            await interaction.reply({ content: error, flags: MessageFlags.Ephemeral });
            return;
          }
          // Delete previous lobby message and send a fresh one at the bottom
          await interaction.deferUpdate();
          await this.repostLobbyMessage(lobby);
          return;
        }

        case "leave": {
          const outcome = this.tryLeaveLobby(lobby, interaction.user.id);
          if (outcome === "not_in_lobby") {
            await interaction.reply({ content: "You are not in this lobby.", flags: MessageFlags.Ephemeral });
            return;
          }
          if (outcome === "cancelled") {
            await interaction.update({ content: "Lobby cancelled (host left).", embeds: [], components: [] });
            return;
          }
          // Delete previous lobby message and send a fresh one at the bottom
          await interaction.deferUpdate();
          await this.repostLobbyMessage(lobby);
          return;
        }

        case "team": {
          const player = lobby.players.find((p) => p.id === interaction.user.id);
          if (!player) {
            await interaction.reply({ content: "Join the lobby first to pick a team.", flags: MessageFlags.Ephemeral });
            return;
          }
          player.team = player.team === 0 ? 1 : 0;
          await interaction.update(buildLobbyView(lobby, themeId));
          return;
        }

        case "addbot": {
          if (interaction.user.id !== lobby.hostId) {
            await interaction.reply({ content: "Only the host can add bots.", flags: MessageFlags.Ephemeral });
            return;
          }
          const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId(`mono:botdiff:easy:${lobby.id}`).setLabel("Easy Bot").setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId(`mono:botdiff:normal:${lobby.id}`).setLabel("Normal Bot").setStyle(ButtonStyle.Primary),
            new ButtonBuilder().setCustomId(`mono:botdiff:hard:${lobby.id}`).setLabel("Hard Bot").setStyle(ButtonStyle.Danger),
          );
          await interaction.reply({
            content: "Choose AI difficulty for the bot seat:",
            components: [row],
            flags: MessageFlags.Ephemeral,
          });
          return;
        }

        case "rmbot": {
          if (interaction.user.id !== lobby.hostId) {
            await interaction.reply({ content: "Only the host can remove bots.", flags: MessageFlags.Ephemeral });
            return;
          }
          for (let i = lobby.players.length - 1; i >= 0; i--) {
            if (lobby.players[i]!.isBot) {
              lobby.players.splice(i, 1);
              break;
            }
          }
          await interaction.update(buildLobbyView(lobby, themeId));
          return;
        }

        case "custom": {
          if (interaction.user.id !== lobby.hostId) {
            await interaction.reply({ content: "Only the host can configure custom rules.", flags: MessageFlags.Ephemeral });
            return;
          }
          await interaction.showModal(buildCustomRulesModal(lobby));
          return;
        }

        case "cancel": {
          if (interaction.user.id !== lobby.hostId && !canManageServerTheme(interaction.memberPermissions)) {
            await interaction.reply({ content: "Only the host or a moderator can cancel the lobby.", flags: MessageFlags.Ephemeral });
            return;
          }
          this.lobbies.delete(lobby.id);
          this.deleteChannelMapping(lobby.channelId, lobby.id);
          await interaction.update({ content: "Lobby cancelled.", embeds: [], components: [] });
          return;
        }

        default: {
          await interaction.reply({ content: "That lobby action is not available right now.", flags: MessageFlags.Ephemeral });
          return;
        }
      }
    });
  }

  /**
   * Starts a lobby exactly once. The lobby is claimed synchronously before the first `await`
   * (deferUpdate / render / send), so a double-clicked Start always creates a single session.
   */
  private async handleLobbyStart(
    interaction: ButtonInteraction,
    lobbyId: string,
  ): Promise<void> {
    const lobby = this.lobbies.get(lobbyId);
    if (!lobby) {
      await interaction.reply({ content: "This lobby is no longer active.", flags: MessageFlags.Ephemeral });
      return;
    }
    if (interaction.user.id !== lobby.hostId) {
      await interaction.reply({ content: "Only the host can start the game.", flags: MessageFlags.Ephemeral });
      return;
    }
    const rules = createRulesConfig(lobby.mode, lobby.customRules);
    if (lobby.players.length < rules.minPlayers || lobby.players.length > rules.maxPlayers) {
      await interaction.reply({
        content: `${lobby.mode.toUpperCase()} requires ${rules.minPlayers}-${rules.maxPlayers} players.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    // Claim the lobby synchronously (no await before this) so concurrent Start clicks cannot
    // create a second session; any later click sees the lobby is gone.
    const clickedMessageId = interaction.message?.id ?? null;
    const themeId = this.themeStore.getThemeId(lobby.guildId);
    const state = createGame({
      id: lobby.id,
      mode: lobby.mode,
      players: lobby.players,
      customRules: lobby.customRules,
      nowMs: Date.now(),
    });
    const session: ActiveGameSession = {
      id: lobby.id,
      guildId: lobby.guildId,
      channelId: lobby.channelId,
      messageId: clickedMessageId,
      auctionMessageId: null,
      hostId: lobby.hostId,
      state,
      themeId,
      casinoPicks: new Map(),
      tradeDrafts: new Map(),
      lastBotStepAtMs: 0,
      lastTimerEditAtMs: Date.now(),
      // Hold the session lock until the initial board message is sent so a tick cannot act
      // before the game is actually visible in the channel.
      busy: true,
    };
    this.lobbies.delete(lobby.id);
    this.sessions.set(session.id, session);
    this.channelToId.set(session.channelId, session.id);

    try {
      // A concurrent join repost may have deleted the clicked lobby message; acknowledge either way.
      let acknowledged = true;
      try {
        await interaction.deferUpdate();
      } catch {
        acknowledged = false;
      }
      if (acknowledged) {
        await interaction.editReply({
          content: `🎮 **${lobby.mode.toUpperCase()}** game started!`,
          embeds: [],
          components: [],
        }).catch((err: unknown) => {
          this.logDiscordFailure(
            "edit lobby start reply",
            session,
            session.channelId,
            clickedMessageId,
            err,
          );
        });
      } else {
        await interaction.reply({
          content: `🎮 **${lobby.mode.toUpperCase()}** game started!`,
          flags: MessageFlags.Ephemeral,
        }).catch((err: unknown) => {
          this.logDiscordFailure("send lobby start reply", session, session.channelId, null, err);
        });
      }
      if (lobby.messageId && lobby.messageId !== clickedMessageId) {
        // Disable buttons on a lobby message that was reposted while Start was in flight.
        await this.disableMessageButtons(lobby.channelId, lobby.messageId);
      }
      const published = await this.sendFreshGameMessage(session, await buildGameView(session));
      if (!published) throw new Error("Failed to send initial game board message");
    } catch (err) {
      // Initial publish failed: remove the half-initialized session/mapping and release the lock.
      session.stopped = true;
      this.sessions.delete(session.id);
      this.deleteChannelMapping(session.channelId, session.id);
      throw err;
    } finally {
      session.busy = false;
    }
  }

  private async addBotToLobby(
    interaction: ButtonInteraction,
    lobbyId: string,
    difficulty: BotDifficulty,
  ): Promise<void> {
    const lobby = this.lobbies.get(lobbyId);
    if (!lobby) {
      await interaction.reply({ content: "Lobby no longer active.", flags: MessageFlags.Ephemeral });
      return;
    }
    if (interaction.user.id !== lobby.hostId) {
      await interaction.reply({ content: "Only the host can add bots.", flags: MessageFlags.Ephemeral });
      return;
    }
    if (difficulty !== "easy" && difficulty !== "normal" && difficulty !== "hard") {
      await interaction.reply({ content: "Invalid bot difficulty.", flags: MessageFlags.Ephemeral });
      return;
    }
    const rules = createRulesConfig(lobby.mode, lobby.customRules);
    if (lobby.players.length >= rules.maxPlayers) {
      await interaction.update({ content: "Lobby is already full.", components: [] });
      return;
    }
    const num = lobby.nextBotSeq++;
    const team0Count = lobby.players.filter((p) => p.team === 0).length;
    const team1Count = lobby.players.filter((p) => p.team === 1).length;
    lobby.players.push({
      id: `bot-${lobby.id}-${num}`,
      name: `Bot ${num}`,
      isBot: true,
      botDifficulty: difficulty,
      ...(rules.teamMode ? { team: team0Count <= team1Count ? (0 as const) : (1 as const) } : {}),
    });
    await interaction.update({ content: `Added **${difficulty.toUpperCase()} Bot ${num}** to the lobby!`, components: [] });
    await this.updateLobbyMessage(lobby);
  }

  private async handleSessionButton(
    interaction: ButtonInteraction,
    session: ActiveGameSession,
    scope: string,
    parts: string[],
  ): Promise<void> {
    if (session.stopped) {
      await interaction.reply({ content: "This game has been stopped.", flags: MessageFlags.Ephemeral });
      return;
    }
    const { state } = session;
    const userId = interaction.user.id;
    const nowMs = Date.now();
    let res: ActionResult | null = null;

    if (scope === "game") {
      const action = parts[2]!;
      if (action === "manage") {
        await interaction.reply({ ...buildManagePortfolioView(session, userId), flags: MessageFlags.Ephemeral });
        return;
      }
      if (action === "props") {
        await interaction.reply({ ...buildPropertiesDropdownView(session, userId), flags: MessageFlags.Ephemeral });
        return;
      }
      if (action === "props_all") {
        await interaction.reply({
          ...buildPropertiesDropdownView(session, userId, ALL_PROPERTIES_TARGET),
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      if (action === "mortmenu") {
        await interaction.reply({ ...buildMortgageMenuView(session, userId), flags: MessageFlags.Ephemeral });
        return;
      }
      if (action === "trade") {
        const player = state.players.find((p) => p.id === userId && !p.bankrupt);
        if (!player) {
          await interaction.reply({
            content: "You must be an active player in this game to trade.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        const draft: TradeDraft = {
          fromPlayerId: userId,
          toPlayerId: null,
          offer: { cash: 0, properties: [] },
          request: { cash: 0, properties: [] },
        };
        session.tradeDrafts.set(userId, draft);
        await interaction.reply({ ...buildTradeBuilderView(session, draft), flags: MessageFlags.Ephemeral });
        return;
      }
      if (action === "roll") res = rollDice(state, userId, nowMs);
      else if (action === "buy") res = buyProperty(state, userId, nowMs);
      else if (action === "decline") res = declineProperty(state, userId, nowMs);
      else if (action === "end") res = endTurn(state, userId, nowMs);
      else if (action === "jailfine") res = payJailFine(state, userId, nowMs);
      else if (action === "jailcard") res = useJailFreeCard(state, userId, nowMs);
      else if (action === "pause") res = requestPause(state, userId, nowMs);
      else if (action === "pauseyes") res = votePause(state, userId, true, nowMs);
      else if (action === "pauseno") res = votePause(state, userId, false, nowMs);
      else if (action === "resume") res = confirmResume(state, userId, nowMs);
      else if (action === "surrender") res = surrender(state, userId, nowMs);
    } else if (scope === "auc") {
      const action = parts[2]!;
      if (action === "custom") {
        if (state.phase.kind !== "auction") {
          await interaction.reply({ content: "No auction is active.", flags: MessageFlags.Ephemeral });
          return;
        }
        const modal = new ModalBuilder()
          .setCustomId(`mono:modal:bid:${session.id}`)
          .setTitle("Custom Auction Bid")
          .addComponents(
            new ActionRowBuilder<TextInputBuilder>().addComponents(
              new TextInputBuilder()
                .setCustomId("amount")
                .setLabel(`Bid amount (current $${state.phase.currentBid.toLocaleString()})`)
                .setStyle(TextInputStyle.Short)
                .setRequired(true),
            ),
          );
        await interaction.showModal(modal);
        return;
      }
      if (action === "open" && state.phase.kind === "auction") {
        res = placeAuctionBid(state, userId, { amount: state.phase.openingBid }, nowMs);
      } else if (action === "inc") {
        const inc = Number(parts[3]);
        res = placeAuctionBid(state, userId, { increment: inc }, nowMs);
      } else if (action === "pass") {
        res = passAuction(state, userId, nowMs);
      }
    } else if (scope === "casino") {
      const action = parts[2]!;
      if (action === "pick") {
        const num = Number(parts[3]);
        if (!Number.isInteger(num) || num < 1 || num > 6) {
          await interaction.reply({ content: "Invalid Casino pick.", flags: MessageFlags.Ephemeral });
          return;
        }
        const picks = (session.casinoPicks.get(userId) ?? []).slice();
        if (state.phase.kind !== "casino" || state.phase.playerId !== userId) {
          await interaction.reply({ content: "It is not your Casino turn.", flags: MessageFlags.Ephemeral });
          return;
        }
        const idx = picks.indexOf(num);
        if (idx !== -1) picks.splice(idx, 1);
        else if (picks.length < 3) picks.push(num);
        picks.sort((a, b) => a - b);
        session.casinoPicks.set(userId, picks);
        await interaction.deferUpdate();
        // Edit ONLY the action rows so the Roll/Casino landing history (dice, spotlight) stays intact.
        await interaction.editReply({ components: await buildActionRows(session) });
        return;
      }
      if (action === "bet") {
        const picks = session.casinoPicks.get(userId) ?? [];
        res = playCasino(state, userId, picks, nowMs);
        if (res.ok) session.casinoPicks.delete(userId);
      } else if (action === "skip") {
        session.casinoPicks.delete(userId);
        res = skipCasino(state, userId, nowMs);
      }
    } else if (scope === "bus") {
      const choice = parts[2] as "die1" | "die2" | "sum";
      res = chooseSpeedBusMove(state, userId, choice, nowMs);
    } else if (scope === "debt") {
      res = payDebt(state, userId, nowMs);
    } else if (scope === "trade") {
      const action = parts[2]!;
      const tradeId = parts[3]!;
      if (action === "accept") res = acceptTrade(state, userId, tradeId, nowMs);
      else if (action === "decline") res = declineTrade(state, userId, tradeId, nowMs);
      else if (action === "cancel") res = cancelTrade(state, userId, tradeId, nowMs);
    } else if (scope === "mgr") {
      const action = parts[2]!;
      if (action === "back") {
        await interaction.update(buildManagePortfolioView(session, userId));
        return;
      }
      if (action === "menu") {
        const mode = parts[3] as PortfolioActionMode;
        await interaction.update(buildPortfolioActionButtonsView(session, userId, mode));
        return;
      }
      if (action === "do") {
        const mode = parts[3] as PortfolioActionMode;
        const pos = Number(parts[4]);
        if (!this.isValidPropertyPosition(session, pos)) {
          await interaction.reply({ content: "⚠️ Invalid property selection.", flags: MessageFlags.Ephemeral });
          return;
        }
        const comp = getCompany(pos);
        let mgrRes: ActionResult;
        if (mode === "build") {
          mgrRes = buildUpgrade(state, userId, pos, nowMs);
        } else if (mode === "mortgage") {
          mgrRes = mortgageProperty(state, userId, pos, nowMs);
        } else {
          mgrRes = unmortgageProperty(state, userId, pos, nowMs);
        }
        if (!mgrRes.ok) {
          await interaction.reply({ content: `⚠️ ${mgrRes.error}`, flags: MessageFlags.Ephemeral });
          return;
        }
        const notice =
          mode === "build"
            ? `✅ Built on **${comp.name}** (${formatLevelStars(state.properties[pos]!.buildingLevel)})!`
            : mode === "mortgage"
              ? `✅ Mortgaged **${comp.name}** (+$${comp.mortgageValue.toLocaleString()})!`
              : `✅ Unmortgaged **${comp.name}**!`;
        await interaction.update(buildPortfolioActionButtonsView(session, userId, mode, notice));
        if (state.phase.kind === "auction") {
          await this.disableMessageButtons(session.channelId, session.messageId);
          await this.sendFreshAuctionMessage(session);
        } else {
          await this.postInfoNotice(session, mgrRes.events);
        }
        return;
      }
    } else if (scope === "upg") {
      const action = parts[2]!;
      if (action === "open") {
        await interaction.reply({
          ...buildUpgradeMenuView(session, userId),
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      if (action === "do") {
        const pos = Number(parts[3]);
        if (!this.isValidPropertyPosition(session, pos)) {
          await interaction.reply({ content: "⚠️ Invalid property selection.", flags: MessageFlags.Ephemeral });
          return;
        }
        const upgRes = buildUpgrade(state, userId, pos, nowMs);
        if (!upgRes.ok) {
          await interaction.reply({ content: `⚠️ ${upgRes.error}`, flags: MessageFlags.Ephemeral });
          return;
        }
        const comp = getCompany(pos);
        const newLvl = state.properties[pos]!.buildingLevel;
        await interaction.update(
          buildUpgradeMenuView(
            session,
            userId,
            `✅ Upgraded **${comp.name}** to ${formatLevelStars(newLvl)}!`,
          ),
        );
        // Post a clean new notice without overwriting previous board/roll history
        await this.postInfoNotice(session, upgRes.events);
        return;
      }
    } else if (scope === "prop") {
      const action = parts[2]!;
      const pos = Number(parts[3]);
      if (!this.isValidPropertyPosition(session, pos)) {
        await interaction.reply({ content: "⚠️ Invalid property selection.", flags: MessageFlags.Ephemeral });
        return;
      }
      let propRes: ActionResult;
      if (action === "build") propRes = buildUpgrade(state, userId, pos, nowMs);
      else if (action === "sell") propRes = sellBuilding(state, userId, pos, nowMs);
      else if (action === "mort") propRes = mortgageProperty(state, userId, pos, nowMs);
      else propRes = unmortgageProperty(state, userId, pos, nowMs);

      if (!propRes.ok) {
        await interaction.reply({ content: `⚠️ ${propRes.error}`, flags: MessageFlags.Ephemeral });
        return;
      }
      await interaction.update(buildPropertyDeedMessageView(session, userId, pos));
      if (state.phase.kind === "auction") {
        await this.disableMessageButtons(session.channelId, session.messageId);
        await this.sendFreshAuctionMessage(session);
      } else {
        await this.postInfoNotice(session, propRes.events);
      }
      return;
    } else if (scope === "tb") {
      const action = parts[2]!;
      const draft = session.tradeDrafts.get(userId);
      if (!draft) {
        await interaction.reply({ content: "Start a new trade using the **Trade** button.", flags: MessageFlags.Ephemeral });
        return;
      }
      if (action === "cash") {
        const modal = new ModalBuilder()
          .setCustomId(`mono:modal:tradecash:${session.id}`)
          .setTitle("Trade Cash Amounts")
          .addComponents(
            new ActionRowBuilder<TextInputBuilder>().addComponents(
              new TextInputBuilder()
                .setCustomId("offerCash")
                .setLabel("Cash you offer")
                .setStyle(TextInputStyle.Short)
                .setValue(String(draft.offer.cash))
                .setRequired(true),
            ),
            new ActionRowBuilder<TextInputBuilder>().addComponents(
              new TextInputBuilder()
                .setCustomId("reqCash")
                .setLabel("Cash you request")
                .setStyle(TextInputStyle.Short)
                .setValue(String(draft.request.cash))
                .setRequired(true),
            ),
          );
        await interaction.showModal(modal);
        return;
      }
      if (action === "send") {
        if (!draft.toPlayerId) {
          await interaction.reply({ content: "Select a trade partner first.", flags: MessageFlags.Ephemeral });
          return;
        }
        const proposed = proposeTrade(state, userId, draft.toPlayerId, draft.offer, draft.request, nowMs);
        if (!proposed.ok) {
          await interaction.reply({ content: `⚠️ ${proposed.error}`, flags: MessageFlags.Ephemeral });
          return;
        }
        session.tradeDrafts.delete(userId);
        await interaction.update({ content: "✅ Trade offer sent to the table!", embeds: [], components: [] });
        // Preserve the Roll/Landed message: disable its buttons and post a fresh notice that
        // carries the pending trade's Accept/Decline buttons (events recorded once in dispatch).
        await this.dispatchSessionTransition(session, "tb", "send", proposed, nowMs);
        this.cleanupIfEnded(session);
        return;
      }
    }

    if (!res) {
      if (!interaction.replied && !interaction.deferred) {
        await interaction.reply({
          content: "That action is not available right now.",
          flags: MessageFlags.Ephemeral,
        });
      }
      return;
    }
    if (!res.ok) {
      await interaction.reply({ content: `⚠️ ${res.error ?? "Invalid action."}`, flags: MessageFlags.Ephemeral });
      return;
    }

    await interaction.deferUpdate();
    await this.dispatchSessionTransition(session, scope, parts[2] ?? "", res, nowMs);
    this.cleanupIfEnded(session);
  }

  private async handleSelectMenu(interaction: StringSelectMenuInteraction): Promise<void> {
    const parts = interaction.customId.split(":");
    if (parts[0] !== "mono") return;
    const scope = parts[1]!;
    const action = parts[2]!;
    const sessionId = parts[parts.length - 1]!;
    const session = this.sessions.get(sessionId);
    if (!session || session.stopped) {
      await interaction.reply({ content: "This game has ended.", flags: MessageFlags.Ephemeral });
      return;
    }

    const isReadOnlySelect = scope === "prop" && (action === "owner" || action === "select");
    if (isReadOnlySelect) {
      const userId = interaction.user.id;
      if (action === "owner") {
        const targetId = interaction.values[0]!;
        await interaction.update(buildPropertiesDropdownView(session, userId, targetId));
        return;
      }
      const pos = Number(interaction.values[0]);
      if (!this.isValidPropertyPosition(session, pos)) {
        await interaction.reply({ content: "⚠️ Invalid property selection.", flags: MessageFlags.Ephemeral });
        return;
      }
      await interaction.reply({
        ...buildPropertyDeedMessageView(session, userId, pos),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const ran = await this.withSessionLock(session, async () => {
      const userId = interaction.user.id;
      const nowMs = Date.now();

      if (scope === "triple") {
        const target = Number(interaction.values[0]);
        if (!Number.isInteger(target) || target < 0 || target > 39) {
          await interaction.reply({ content: "⚠️ Invalid property selection.", flags: MessageFlags.Ephemeral });
          return;
        }
        const res = chooseSpeedTripleTarget(session.state, userId, target, nowMs);
        if (!res.ok) {
          await interaction.reply({ content: `⚠️ ${res.error}`, flags: MessageFlags.Ephemeral });
          return;
        }
        await interaction.deferUpdate();
        this.recordSessionEvents(session, res.events);
        await this.disableMessageButtons(session.channelId, session.messageId);
        await this.sendFreshGameMessage(session, await buildRollLandingMessage(session, res.events));
        this.cleanupIfEnded(session);
        return;
      }

      if (scope === "mm") {
        const pos = Number(interaction.values[0]);
        if (!this.isValidPropertyPosition(session, pos)) {
          await interaction.reply({ content: "⚠️ Invalid property selection.", flags: MessageFlags.Ephemeral });
          return;
        }
        const res =
          action === "mort"
            ? mortgageProperty(session.state, userId, pos, nowMs)
            : unmortgageProperty(session.state, userId, pos, nowMs);
        if (!res.ok) {
          await interaction.reply({ content: `⚠️ ${res.error}`, flags: MessageFlags.Ephemeral });
          return;
        }
        await interaction.update(buildMortgageMenuView(session, userId));
        if (session.state.phase.kind === "auction") {
          await this.disableMessageButtons(session.channelId, session.messageId);
          await this.sendFreshAuctionMessage(session);
        } else {
          await this.postInfoNotice(session, res.events);
        }
        return;
      }

      if (scope === "mgr") {
        const pos = Number(interaction.values[0]);
        if (!this.isValidPropertyPosition(session, pos)) {
          await interaction.reply({ content: "⚠️ Invalid property selection.", flags: MessageFlags.Ephemeral });
          return;
        }
        let res: ActionResult;
        if (action === "build") res = buildUpgrade(session.state, userId, pos, nowMs);
        else if (action === "sell") res = sellBuilding(session.state, userId, pos, nowMs);
        else if (action === "mortgage") res = mortgageProperty(session.state, userId, pos, nowMs);
        else res = unmortgageProperty(session.state, userId, pos, nowMs);

        if (!res.ok) {
          await interaction.reply({ content: `⚠️ ${res.error}`, flags: MessageFlags.Ephemeral });
          return;
        }
        await interaction.update(buildManagePortfolioView(session, userId));
        if (session.state.phase.kind === "auction") {
          await this.disableMessageButtons(session.channelId, session.messageId);
          await this.sendFreshAuctionMessage(session);
        } else {
          await this.postInfoNotice(session, res.events);
        }
        return;
      }

      if (scope === "tb") {
        const draft = session.tradeDrafts.get(userId);
        if (!draft) {
          await interaction.reply({ content: "Trade builder expired — reopen it.", flags: MessageFlags.Ephemeral });
          return;
        }
        if (action === "partner") {
          draft.toPlayerId = interaction.values[0] ?? null;
          draft.request.properties = [];
        } else if (action === "offerprops") {
          draft.offer.properties = interaction.values.map(Number);
        } else if (action === "reqprops") {
          draft.request.properties = interaction.values.map(Number);
        }
        await interaction.update(buildTradeBuilderView(session, draft));
      }
    });
    if (!ran && !interaction.replied && !interaction.deferred) {
      await interaction.reply({
        content: "⏳ Updating the board — please tap again in a second.",
        flags: MessageFlags.Ephemeral,
      });
    }
  }

  private async handleModal(interaction: ModalSubmitInteraction): Promise<void> {
    const parts = interaction.customId.split(":");
    if (parts[0] !== "mono" || parts[1] !== "modal") return;
    const action = parts[2]!;
    const id = parts[3]!;

    if (action === "custom") {
      await this.enqueueLobby(id, async () => {
        const lobby = this.lobbies.get(id);
        if (!lobby) {
          await interaction.reply({ content: "Lobby no longer active.", flags: MessageFlags.Ephemeral });
          return;
        }
        if (interaction.user.id !== lobby.hostId) {
          await interaction.reply({
            content: "Only the host can configure custom rules.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        if (lobby.mode !== "custom") {
          await interaction.reply({
            content: "Custom rules can only be edited for a Custom mode lobby.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        const startingCash = Number(interaction.fields.getTextInputValue("startingCash"));
        const turnTimerSeconds = Number(interaction.fields.getTextInputValue("turnTimerSeconds"));
        const [salaryStr, taxStr] = interaction.fields.getTextInputValue("salaryAndTax").split(",");
        const [speedStr, evenStr, oneStr] = interaction.fields.getTextInputValue("toggles").toLowerCase().split(",");
        const [sellStr, mortStr] = interaction.fields.getTextInputValue("sellBackAndMortgage").split(",");

        const sellNum = Number(sellStr);
        lobby.customRules = {
          startingCash: Number.isFinite(startingCash) ? startingCash : 15000,
          turnTimerSeconds: Number.isFinite(turnTimerSeconds) ? turnTimerSeconds : 75,
          salaryStopMinutes: Number.isFinite(Number(salaryStr)) ? Number(salaryStr) : 46,
          rentTaxStartMinutes: Number.isFinite(Number(taxStr)) ? Number(taxStr) : 61,
          speedDieEnabled: speedStr?.trim() === "y",
          buildEvenly: evenStr?.trim() === "y",
          oneBuildPerGroupPerTurn: oneStr?.trim() === "y",
          buildingSellBackRatio: sellNum === 50 ? 0.5 : sellNum === 75 ? 0.75 : 1,
          mortgageDurationRounds: Number.isFinite(Number(mortStr)) ? Number(mortStr) : 7,
        };
        await interaction.reply({ content: "✅ Custom rules updated!", flags: MessageFlags.Ephemeral });
        await this.updateLobbyMessage(lobby);
      });
      return;
    }

    const session = this.sessions.get(id);
    if (!session || session.stopped) {
      await interaction.reply({ content: "Game no longer active.", flags: MessageFlags.Ephemeral });
      return;
    }

    const ran = await this.withSessionLock(session, async () => {
      if (action === "bid") {
        const raw = interaction.fields.getTextInputValue("amount").replace(/[$,\s]/g, "");
        const amount = Number(raw);
        const nowMs = Date.now();
        const res = placeAuctionBid(session.state, interaction.user.id, { amount }, nowMs);
        if (!res.ok) {
          await interaction.reply({ content: `⚠️ ${res.error}`, flags: MessageFlags.Ephemeral });
          return;
        }
        await interaction.reply({ content: `✅ Bid placed: $${amount.toLocaleString()}`, flags: MessageFlags.Ephemeral });
        // Same routing as quick bids: update the dedicated auction message in place, or close it
        // and post the fresh board/turn message when this bid ended the auction.
        await this.dispatchSessionTransition(session, "auc", "bid", res, nowMs);
        this.cleanupIfEnded(session);
        return;
      }

      if (action === "tradecash") {
        const draft = session.tradeDrafts.get(interaction.user.id);
        if (!draft) {
          await interaction.reply({ content: "Trade draft expired.", flags: MessageFlags.Ephemeral });
          return;
        }
        const offerCash = Math.max(0, Math.floor(Number(interaction.fields.getTextInputValue("offerCash").replace(/[$,\s]/g, "")) || 0));
        const reqCash = Math.max(0, Math.floor(Number(interaction.fields.getTextInputValue("reqCash").replace(/[$,\s]/g, "")) || 0));
        draft.offer.cash = offerCash;
        draft.request.cash = reqCash;
        await interaction.reply({ ...buildTradeBuilderView(session, draft), flags: MessageFlags.Ephemeral });
      }
    });
    if (!ran && !interaction.replied && !interaction.deferred) {
      await interaction.reply({
        content: "⏳ Updating the board — please tap again in a second.",
        flags: MessageFlags.Ephemeral,
      });
    }
  }

  private async tick(): Promise<void> {
    const nowMs = Date.now();
    for (const session of [...this.sessions.values()]) {
      if (session.busy || session.stopped) continue;
      try {
        await this.withSessionLock(session, async () => {
          if (session.stopped) return;
          if (session.state.phase.kind === "game_over") {
            this.cleanupIfEnded(session);
            return;
          }

          let changed = false;

          // 1. Check timers (turn, auction 20s, debt 60s, pause vote 30s)
          const prevPhase = session.state.phase.kind;
          const prevAucPos = session.state.phase.kind === "auction" ? session.state.phase.position : null;
          const prevCasinoPlayer = session.state.phase.kind === "casino" ? session.state.phase.playerId : null;
          const timeoutRes = handleTimeout(session.state, nowMs);
          if (timeoutRes.events.length > 0) {
            changed = true;
            await this.dispatchBotOrTimerTransition(session, prevPhase, prevAucPos, timeoutRes, nowMs);
          }
          // The timeout auto-skip leaves stale casino picks behind unless we clear them.
          if (prevCasinoPlayer && session.state.phase.kind !== "casino") {
            session.casinoPicks.delete(prevCasinoPlayer);
          }

          // 2. Step AI bot if it's currently a bot's turn/bid/debt
          if (!changed && nowMs - session.lastBotStepAtMs >= BOT_STEP_INTERVAL_MS) {
            const bPrevPhase = session.state.phase.kind;
            const bPrevAucPos = session.state.phase.kind === "auction" ? session.state.phase.position : null;
            const botRes = runBotStep(session.state, nowMs);
            if (botRes) {
              session.lastBotStepAtMs = nowMs;
              changed = true;
              await this.dispatchBotOrTimerTransition(session, bPrevPhase, bPrevAucPos, botRes, nowMs);
            }
          }

          // Never keep stale Casino selections once the phase has moved on.
          if (session.state.phase.kind !== "casino" && session.casinoPicks.size > 0) {
            session.casinoPicks.clear();
          }

          if (changed) {
            session.lastTimerEditAtMs = nowMs;
            this.cleanupIfEnded(session);
          } else if (!session.state.paused && nowMs - session.lastTimerEditAtMs >= TIMER_EDIT_INTERVAL_MS) {
            // Lightweight content-only edit every 4s (never re-uploads PNGs, never re-pings users)
            session.lastTimerEditAtMs = nowMs;
            await this.refreshTimerLine(session, nowMs);
          }
        });
      } catch (err) {
        // Isolate failures per session: one bad session must never stall the others or crash the bot.
        console.error(
          `Session tick error (session=${session.id}, channel=${session.channelId}):`,
          err instanceof Error ? err.message : err,
        );
      }
    }
  }

  private async withSessionLock(session: ActiveGameSession, fn: () => Promise<void>): Promise<boolean> {
    if (session.busy) return false;
    session.busy = true;
    try {
      await fn();
      return true;
    } finally {
      session.busy = false;
    }
  }

  private recordSessionEvents(
    session: ActiveGameSession,
    events: ActionResult["events"],
  ): void {
    if (events.length === 0) return;
    if (!session.statsTracker) session.statsTracker = new Map();
    applyEventsToSessionStats(session.statsTracker, session.state, events);
  }

  private cleanupIfEnded(session: ActiveGameSession): void {
    if (session.state.phase.kind !== "game_over") return;
    if (session.stopped) {
      this.sessions.delete(session.id);
      this.deleteChannelMapping(session.channelId, session.id);
      return;
    }
    if (!session.statsRecorded) {
      if (this.profileStore) {
        try {
          const rewards = this.profileStore.recordGameEnd(
            session.state,
            session.statsTracker ?? new Map(),
          );
          session.statsRecorded = true;
          if (rewards.length > 0) {
            void this.postRewardsEmbed(session.channelId, rewards).catch((err: unknown) => {
              console.error(
                `Failed to post rewards embed (session=${session.id}, channel=${session.channelId}):`,
                err instanceof Error ? err.message : err,
              );
            });
          }
        } catch (err) {
          // Keep the session alive so a later tick retries; only delete after a successful record.
          console.error(
            `Failed to record game end (session=${session.id}, channel=${session.channelId}); will retry:`,
            err instanceof Error ? err.message : err,
          );
          return;
        }
      } else {
        session.statsRecorded = true;
      }
    }
    this.sessions.delete(session.id);
    this.deleteChannelMapping(session.channelId, session.id);
  }

  private async postRewardsEmbed(
    channelId: string,
    rewards: ReturnType<PlayerProfileStore["recordGameEnd"]>,
  ): Promise<void> {
    const channel = await this.fetchChannel(channelId);
    if (!channel) {
      console.error(`Send rewards embed failed channel=${channelId}: channel unavailable.`);
      return;
    }
    await (channel.send as (v: unknown) => Promise<unknown>)({
      embeds: [buildGameRewardsEmbed(rewards)],
      allowedMentions: { parse: [] },
    }).catch((err: unknown) => {
      this.logDiscordFailure("send rewards embed", null, channelId, null, err);
    });
  }

  private async deleteLobbyMessage(lobby: LobbyState): Promise<void> {
    const messageId = lobby.messageId;
    if (!messageId) return;
    // Capture and clear locally before awaiting so concurrent reposts cannot delete twice.
    lobby.messageId = null;
    const channel = await this.client.channels.fetch(lobby.channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) return;
    const msg = await channel.messages.fetch(messageId).catch(() => null);
    if (msg) {
      await msg.delete().catch(() => {});
    }
  }

  /** Deletes the last lobby message and sends a fresh one at the bottom of the channel. */
  private async repostLobbyMessage(lobby: LobbyState): Promise<void> {
    if (this.lobbies.get(lobby.id) !== lobby) return;
    const oldMessageId = lobby.messageId;
    lobby.messageId = null;
    const channel = await this.client.channels.fetch(lobby.channelId).catch(() => null);
    if (!channel || !channel.isTextBased() || !("send" in channel)) return;
    if (oldMessageId) {
      const oldMsg = await channel.messages.fetch(oldMessageId).catch((err: unknown) => {
        this.logDiscordFailure("repost lobby message (fetch old)", null, lobby.channelId, oldMessageId, err);
        return null;
      });
      if (oldMsg) {
        await oldMsg.delete().catch((err: unknown) => {
          this.logDiscordFailure("repost lobby message (delete old)", null, lobby.channelId, oldMessageId, err);
        });
      }
    }
    // The lobby may have started/been cancelled while we were deleting the old message.
    if (this.lobbies.get(lobby.id) !== lobby) return;
    const themeId = this.themeStore.getThemeId(lobby.guildId);
    const newMsg = await channel.send(buildLobbyView(lobby, themeId)).catch((err: unknown) => {
      this.logDiscordFailure("send lobby message", null, lobby.channelId, null, err);
      return null;
    });
    if (newMsg) {
      if (this.lobbies.get(lobby.id) !== lobby) {
        // Don't orphan a live lobby message if the lobby vanished mid-send.
        await newMsg.delete().catch((err: unknown) => {
          this.logDiscordFailure("delete orphan lobby message", null, lobby.channelId, newMsg.id, err);
        });
        return;
      }
      lobby.messageId = newMsg.id;
    }
  }

  private async updateLobbyMessage(lobby: LobbyState): Promise<void> {
    const messageId = lobby.messageId;
    if (!messageId) return;
    if (this.lobbies.get(lobby.id) !== lobby) return;
    const channel = await this.client.channels.fetch(lobby.channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) return;
    if (this.lobbies.get(lobby.id) !== lobby) return;
    const msg = await channel.messages.fetch(messageId).catch((err: unknown) => {
      this.logDiscordFailure("edit lobby message (fetch)", null, lobby.channelId, messageId, err);
      return null;
    });
    if (!msg) return;
    const themeId = this.themeStore.getThemeId(lobby.guildId);
    await msg.edit(buildLobbyView(lobby, themeId)).catch((err: unknown) => {
      this.logDiscordFailure("edit lobby message", null, lobby.channelId, messageId, err);
    });
  }

  private async fetchChannel(channelId: string): Promise<(TextBasedChannel & { send: Function }) | null> {
    const channel = await this.client.channels.fetch(channelId).catch(() => null);
    if (!channel || !channel.isTextBased() || !("send" in channel)) return null;
    return channel as TextBasedChannel & { send: Function };
  }

  /**
   * Edits only the `content` line of the active turn or auction message every 4s
   * to keep the countdown seconds & progress bar ticking smoothly with zero image flicker.
   */
  private async refreshTimerLine(session: ActiveGameSession, nowMs: number): Promise<void> {
    if (session.stopped) return;
    const isAuction = session.state.phase.kind === "auction";
    const targetMsgId = isAuction ? session.auctionMessageId : session.messageId;
    if (!targetMsgId) return;

    const currentPlayer = session.state.players[session.state.currentPlayerIndex];
    if (!isAuction && session.state.phase.kind !== "debt" && currentPlayer?.isBot) return;
    if (isAuction && session.state.phase.kind === "auction") {
      const bidderId = session.state.phase.eligibleOrder[session.state.phase.currentBidderIndex];
      const bidder = session.state.players.find((p) => p.id === bidderId);
      if (!bidder || bidder.isBot) return;
    }

    const content = isAuction
      ? formatAuctionTimerContent(session, nowMs, true)
      : formatTurnTimerContent(session, nowMs, true);
    if (!content) return;

    const channel = await this.fetchChannel(session.channelId);
    if (!channel) return;
    const msg = await channel.messages.fetch(targetMsgId).catch((err: unknown) => {
      this.logDiscordFailure("refresh timer line (fetch)", session, session.channelId, targetMsgId, err);
      return null;
    });
    if (!msg) return;
    await msg.edit({ content, allowedMentions: { parse: [] } }).catch((err: unknown) => {
      this.logDiscordFailure("refresh timer line (edit)", session, session.channelId, targetMsgId, err);
    });
  }

  /** Strips interactive buttons from a previous message (keeps history intact & clean). */
  private async disableMessageButtons(channelId: string, messageId: string | null): Promise<void> {
    if (!messageId) return;
    const channel = await this.fetchChannel(channelId);
    if (!channel) return;
    const msg = await channel.messages.fetch(messageId).catch((err: unknown) => {
      this.logDiscordFailure("disable message buttons (fetch)", null, channelId, messageId, err);
      return null;
    });
    if (!msg) return;
    await msg.edit({ components: [] }).catch((err: unknown) => {
      this.logDiscordFailure("disable message buttons (edit)", null, channelId, messageId, err);
    });
  }

  /** Sends a fresh message for a game turn/roll/auction and records its ID. Returns true on success. */
  private async sendFreshGameMessage(session: ActiveGameSession, view: RenderedMessage): Promise<boolean> {
    if (session.stopped) return false;
    const channel = await this.fetchChannel(session.channelId);
    if (!channel) {
      console.error(
        `Send game message failed channel=${session.channelId} session=${session.id}: channel unavailable.`,
      );
      return false;
    }
    const msg = await (channel.send as (v: RenderedMessage) => Promise<{ id: string }>)(view).catch(
      (err: unknown) => {
        this.logDiscordFailure("send game message", session, session.channelId, null, err);
        return null;
      },
    );
    if (msg) {
      session.messageId = msg.id;
      session.lastTimerEditAtMs = Date.now();
      return true;
    }
    return false;
  }

  /** Sends a dedicated fresh Auction message and stores `auctionMessageId`. */
  private async sendFreshAuctionMessage(session: ActiveGameSession): Promise<void> {
    if (session.stopped) return;
    // Never leave an old auction message with live Bid/Pass buttons behind.
    const previousAuctionId = session.auctionMessageId;
    session.auctionMessageId = null;
    if (previousAuctionId) {
      await this.disableMessageButtons(session.channelId, previousAuctionId);
    }
    const channel = await this.fetchChannel(session.channelId);
    if (!channel) {
      console.error(
        `Send auction message failed channel=${session.channelId} session=${session.id}: channel unavailable.`,
      );
      return;
    }
    const msg = await (channel.send as (v: RenderedMessage) => Promise<{ id: string }>)(
      buildAuctionMessage(session),
    ).catch((err: unknown) => {
      this.logDiscordFailure("send auction message", session, session.channelId, null, err);
      return null;
    });
    if (msg) {
      session.auctionMessageId = msg.id;
      session.lastTimerEditAtMs = Date.now();
    }
  }

  /** Updates the dedicated Auction message in place. */
  private async updateAuctionMessage(session: ActiveGameSession): Promise<void> {
    if (session.stopped) return;
    if (!session.auctionMessageId) {
      await this.sendFreshAuctionMessage(session);
      return;
    }
    const channel = await this.fetchChannel(session.channelId);
    if (!channel) return;
    const auctionMessageId = session.auctionMessageId;
    try {
      const msg = await channel.messages.fetch(auctionMessageId);
      await msg.edit(buildAuctionMessage(session)).catch((err: unknown) => {
        this.logDiscordFailure("edit auction message", session, session.channelId, auctionMessageId, err);
      });
    } catch (err) {
      if (this.isUnknownMessageError(err)) {
        // The auction message was deleted by a moderator/cleanup: recover with a fresh one.
        if (session.stopped) return;
        session.auctionMessageId = null;
        await this.sendFreshAuctionMessage(session);
      } else {
        // Transient REST/rate-limit failure: keep the existing auction message id and do NOT
        // post a duplicate live auction UI.
        this.logDiscordFailure("fetch auction message", session, session.channelId, auctionMessageId, err);
      }
    }
  }

  /** Closes the dedicated Auction message with a clean summary and removes buttons. */
  private async closeAuctionMessage(
    session: ActiveGameSession,
    position: number,
    res: ActionResult,
  ): Promise<void> {
    if (!session.auctionMessageId) return;
    const auctionMessageId = session.auctionMessageId;
    const summaryEv =
      res.events.find((e) => e.type === "auction_won") ??
      res.events.find((e) => e.type === "auction_unsold");
    const channel = await this.fetchChannel(session.channelId);
    if (channel) {
      const msg = await channel.messages.fetch(auctionMessageId).catch((err: unknown) => {
        this.logDiscordFailure("close auction message (fetch)", session, session.channelId, auctionMessageId, err);
        return null;
      });
      if (msg) {
        await msg
          .edit(buildAuctionClosedMessage(session, position, summaryEv?.message ?? "Auction finished."))
          .catch((err: unknown) => {
            this.logDiscordFailure("close auction message (edit)", session, session.channelId, auctionMessageId, err);
          });
      }
    } else {
      console.error(
        `Close auction message failed channel=${session.channelId} session=${session.id} message=${auctionMessageId}: channel unavailable.`,
      );
    }
    session.auctionMessageId = null;
  }

  /** Posts a lightweight permanent notice message without overwriting or deleting history. */
  private async postInfoNotice(session: ActiveGameSession, events: ActionResult["events"]): Promise<void> {
    if (session.stopped) return;
    if (events.length === 0) return;
    this.recordSessionEvents(session, events);
    const channel = await this.fetchChannel(session.channelId);
    if (!channel) {
      console.error(
        `Send action notice failed channel=${session.channelId} session=${session.id}: channel unavailable.`,
      );
      return;
    }
    await (channel.send as (v: RenderedMessage) => Promise<{ id: string }>)(
      buildActionNoticeMessage(session, events, false),
    ).catch((err: unknown) => {
      this.logDiscordFailure("send action notice", session, session.channelId, null, err);
    });
  }

  /**
   * Routes human actions to the right message WITHOUT overwriting or deleting game history:
   * - `roll` / `bus` -> clears old buttons, sends NEW Roll + Landed Space spotlight message!
   * - `end` / `game_over` -> clears old buttons, sends NEW 2-embed Turn/Board message (pinging next player)!
   * - `decline` (auction start) -> clears old buttons, sends NEW dedicated Auction message!
   * - `auc` bid/pass -> updates dedicated Auction message; when closed, posts summary + fresh Turn/Board message!
   * - `buy`, `casino`, `jailfine`, `jailcard`, `debt`, `trade`, `surrender` -> clears old buttons, sends NEW notice message!
   */
  private async dispatchSessionTransition(
    session: ActiveGameSession,
    scope: string,
    action: string,
    res: ActionResult,
    nowMs: number,
  ): Promise<void> {
    if (session.stopped) return;
    this.recordSessionEvents(session, res.events);
    const newPhase = session.state.phase.kind;
    this.syncCasinoPicks(session);

    if (scope === "auc") {
      if (newPhase === "auction") {
        await this.updateAuctionMessage(session);
      } else {
        const closedPos =
          (res.events.find((e) => e.type === "auction_won" || e.type === "auction_unsold")?.data?.["position"] as
            | number
            | undefined) ?? 0;
        await this.closeAuctionMessage(session, closedPos, res);
        await this.sendFreshGameMessage(session, await buildGameView(session, nowMs));
      }
      return;
    }

    if (newPhase === "auction") {
      await this.disableMessageButtons(session.channelId, session.messageId);
      await this.sendFreshAuctionMessage(session);
      return;
    }

    if ((scope === "game" && action === "roll") || scope === "bus") {
      await this.disableMessageButtons(session.channelId, session.messageId);
      await this.sendFreshGameMessage(session, await buildRollLandingMessage(session, res.events));
      return;
    }

    if ((scope === "game" && action === "end") || newPhase === "game_over") {
      await this.disableMessageButtons(session.channelId, session.messageId);
      await this.sendFreshGameMessage(session, await buildGameView(session, nowMs));
      return;
    }

    // Never overwrite Roll/Landed/Buy/Casino/Jail/Debt/Trade messages — preserve history and send a new message!
    await this.disableMessageButtons(session.channelId, session.messageId);
    await this.sendFreshGameMessage(session, buildActionNoticeMessage(session, res.events, true));
  }

  /** Routes bot/timer transitions using the exact same history-preserving message flow. */
  private async dispatchBotOrTimerTransition(
    session: ActiveGameSession,
    prevPhase: string,
    prevAucPos: number | null,
    res: ActionResult,
    nowMs: number,
  ): Promise<void> {
    if (session.stopped) return;
    this.recordSessionEvents(session, res.events);
    const newPhase = session.state.phase.kind;
    this.syncCasinoPicks(session);

    if (prevPhase === "auction") {
      if (newPhase === "auction") {
        await this.updateAuctionMessage(session);
      } else {
        await this.closeAuctionMessage(session, prevAucPos ?? 0, res);
        await this.sendFreshGameMessage(session, await buildGameView(session, nowMs));
      }
      return;
    }

    if (newPhase === "auction") {
      await this.disableMessageButtons(session.channelId, session.messageId);
      await this.sendFreshAuctionMessage(session);
      return;
    }

    const rolled = res.events.some((e) => e.type === "dice_rolled" || e.type === "player_moved");
    const turnChanged = res.events.some((e) => e.type === "turn_started") || newPhase === "game_over";

    if (rolled) {
      await this.disableMessageButtons(session.channelId, session.messageId);
      await this.sendFreshGameMessage(session, await buildRollLandingMessage(session, res.events));
      return;
    }

    if (turnChanged) {
      await this.disableMessageButtons(session.channelId, session.messageId);
      await this.sendFreshGameMessage(session, await buildGameView(session, nowMs));
      return;
    }

    // Preserve previous Roll / Landed message (e.g., when a bot buys a property!) — post a new notice message
    await this.disableMessageButtons(session.channelId, session.messageId);
    await this.sendFreshGameMessage(session, buildActionNoticeMessage(session, res.events, true));
  }
}
