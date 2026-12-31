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
  getCurrentPlayer,
  getPlayer,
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
  type TradeOffer,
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
import type {
  ActiveGameSession,
  LobbyState,
  TradeDraft,
  TradeOfferSnapshot,
} from "./types.js";
import {
  ALL_PROPERTIES_TARGET,
  buildActionRows,
  buildAchievementsEmbed,
  buildActionNoticeMessage,
  buildAuctionClosedMessage,
  buildAuctionMessage,
  buildCompanyEmbed,
  buildCustomRulesPanel,
  buildCustomRulesModal,
  buildGameRewardsEmbed,
  buildGameView,
  buildLeaderboardEmbed,
  buildLobbyRulesView,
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
  buildRulesTopicRow,
  buildStatusView,
  buildSurrenderConfirmView,
  buildTradeBuilderView,
  buildTradeOfferMessage,
  buildTradeOfferSettledView,
  buildUpgradeMenuView,
  formatAuctionTimerContent,
  formatModeName,
  formatTurnTimerContent,
  type CustomRulesPage,
  type PortfolioActionMode,
  type RenderedMessage,
  type TradeSettlementStatus,
} from "./views.js";

const BOT_STEP_INTERVAL_MS = 1200;
const TIMER_EDIT_INTERVAL_MS = 4000;
const TICK_INTERVAL_MS = 1000;
const GENERIC_ACTION_ERROR =
  "That action couldn't be completed. Please try again — if it keeps happening, use /mp-status or ask the host to restart the game.";
const MAX_PENDING_TRADES = 3;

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
            content: GENERIC_ACTION_ERROR,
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
              content: GENERIC_ACTION_ERROR,
              flags: MessageFlags.Ephemeral,
            }).catch((followErr: unknown) => {
              console.error("Failed to send interaction error follow-up:", this.errorMessage(followErr));
            });
          } else {
            await interaction.editReply({
              content: GENERIC_ACTION_ERROR,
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
            buildRulesEmbed("overview").setTitle("🎲 Monopolymon help").setDescription(
              [
                "**New here?**",
                "1. `/mp-create` — open a lobby, pick a mode, then share the channel. Others `/mp-join` (or press **Join**); add a bot if you need a seat.",
                "2. The host presses **Start Game**. Each turn message shows what to do; **More actions…** holds Manage, Trade, Companies, Pause, Surrender and Rules.",
                "3. Roll Dice to move. Buy a company or decline to auction it. Timers auto-play at 0; 3 missed turns in a row bankrupt a player.",
                "",
                "**On your turn**",
                "• **Roll Dice / Roll Doubles** moves you. **Manage** builds branches & Corporations, sells, mortgages, or unmortgages. **Trade** proposes a deal.",
                "• **Buy** buys the company; **Decline → Auction** sends it to a round-robin auction.",
                "• **Raise cash** during debt opens Sell & Mortgage first. **More actions… → Surrender** asks for confirmation first.",
                "",
                "**Commands**",
                "**Play:** `/mp-create [mode] [thread]` · `/mp-join` · `/mp-leave` · `/mp-status` · `/mp-stop`",
                "**Table:** `/mp-trade` · `/mp-properties [player] [all]` · `/mp-mortgage` · `/mp-rules [topic]`",
                "**Reference:** `/mp-company <name>` · `/mp-calc <name>` · `/mp-theme <modern|vintage>` (Manage Server or Administrator)",
                "**Profile:** `/mp-profile [player]` · `/mp-achievements [player]` · `/mp-leaderboard [sort]`",
                "**Other:** `/mp-ping` · `/mp-help`",
                "",
                "Game over? Run a rematch with `/mp-create` and track your progress with `/mp-profile`.",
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
            content: `✅ You joined the **${formatModeName(lobby.mode)}** lobby.`,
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
            content: "There is no active game in this channel/thread. Start one with `/mp-create`.",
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
            content: "There is no active game in this channel/thread. Start one with `/mp-create`.",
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
            content: "There is no active game in this channel/thread. Start one with `/mp-create`.",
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
            content: "There is no active game in this channel/thread. Start one with `/mp-create`.",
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
        const session = this.getActiveSession(interaction.channelId);
        await interaction.reply({
          embeds: [buildRulesEmbed(topic, session?.state.rules)],
          components: [buildRulesTopicRow(topic, session?.id ?? null)],
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      case "mp-company": {
        const query = interaction.options.getString("name", true);
        const company = findCompany(query);
        if (!company) {
          const shown = query.length > 80 ? `${query.slice(0, 80)}…` : query;
          await interaction.reply({
            content: `No company found matching "${shown}". Try a name like Apple, Tesla, or Visa.`,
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
            content: `No company found matching "${shown}". Try a name like Apple, Tesla, or Visa.`,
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
            content:
              "You need the **Manage Server** or **Administrator** permission to change the board theme. Ask a server admin to update it.",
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
            content:
              "Only the game host or someone with **Manage Server** or **Administrator** permission can stop this game.",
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
          session.auctionImage = null;
          session.tradeMessageIds?.clear();
          session.tradeOfferSnapshots?.clear();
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
          let threadFallback = false;
          if (useThread && interaction.channel && interaction.channel.type === ChannelType.GuildText) {
            try {
              targetChannel = await interaction.channel.threads.create({
                name: `dev-test-${mode}-${sessionId}`,
                autoArchiveDuration: 1440,
              });
              threadCreated = true;
            } catch {
              targetChannel = interaction.channel;
              threadFallback = true;
            }
          }

          // If thread creation failed (or could not be attempted) and we fell back to the current
          // channel, never clobber an existing lobby/session mapping.
          if (!threadCreated && targetChannel && targetChannel.id === interaction.channelId) {
            if (this.isChannelOccupied(targetChannel.id)) {
              await interaction.editReply({
                content: useThread
                  ? "I couldn't create a thread (check the bot's Create Public Threads permission), and a lobby or game is already active in this channel. Use `/mp-stop` first or run it in this channel."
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
            tradeMessageIds: new Map(),
            tradeOfferSnapshots: new Map(),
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
              content: `🧪 Started **${formatModeName(mode)}** dev test (${includeMe ? "you + " : ""}${botCount} ${difficulty} bot${botCount === 1 ? "" : "s"})${targetChannel.id !== interaction.channelId ? ` in <#${targetChannel.id}>` : ""}.${threadFallback ? " I couldn't create a thread, so this test is running in this channel instead." : ""}`,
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
        let threadFallback = false;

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
            threadFallback = true;
          }
        }

        if (!threadCreated && this.isChannelOccupied(interaction.channelId)) {
          const content = useThread
            ? "I couldn't create a thread (check the bot's Create Public Threads permission), and a lobby or game is already active in this channel. Use `/mp-stop` first or run it in this channel."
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
                ? `Created a **${formatModeName(mode)}** lobby in this channel.${threadFallback ? " I couldn't create a thread, so the lobby is here instead." : ""}`
                : `Created a **${formatModeName(mode)}** lobby in <#${targetChannel.id}>.`,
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

    if (scope === "crules") {
      await this.handleCustomRulesButton(interaction, parts);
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
      scope === "mgr" ||
      scope === "surrender"
    ) {
      const sessionId = parts[parts.length - 1]!;
      const session = this.sessions.get(sessionId);
      if (!session || session.stopped) {
        await interaction.reply({
          content: "This game has ended or expired. Start a new one with `/mp-create`.",
          flags: MessageFlags.Ephemeral,
        });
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
        (scope === "tb" && action === "cash") ||
        (scope === "surrender" && action === "cancel");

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

  private lobbyHostName(lobby: LobbyState): string {
    return lobby.players.find((p) => p.id === lobby.hostId)?.name ?? "the host";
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
        await interaction.reply({
          content: "This lobby has ended or expired. Start a new one with `/mp-create`.",
          flags: MessageFlags.Ephemeral,
        });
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
            await interaction.reply({
              content: "Join the lobby first to pick a team.",
              flags: MessageFlags.Ephemeral,
            });
            return;
          }
          player.team = player.team === 0 ? 1 : 0;
          await interaction.update(buildLobbyView(lobby, themeId));
          return;
        }

        case "addbot": {
          if (interaction.user.id !== lobby.hostId) {
            await interaction.reply({
              content: `Only the host (${this.lobbyHostName(lobby)}) can add bots.`,
              flags: MessageFlags.Ephemeral,
            });
            return;
          }
          const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
              .setCustomId(`mono:botdiff:easy:${lobby.id}`)
              .setLabel("Easy bot")
              .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
              .setCustomId(`mono:botdiff:normal:${lobby.id}`)
              .setLabel("Normal bot")
              .setStyle(ButtonStyle.Primary),
            new ButtonBuilder()
              .setCustomId(`mono:botdiff:hard:${lobby.id}`)
              .setLabel("Hard bot")
              .setStyle(ButtonStyle.Secondary),
          );
          await interaction.reply({
            content: "Choose a difficulty for the new bot:",
            components: [row],
            flags: MessageFlags.Ephemeral,
          });
          return;
        }

        case "rmbot": {
          if (interaction.user.id !== lobby.hostId) {
            await interaction.reply({
              content: `Only the host (${this.lobbyHostName(lobby)}) can remove bots.`,
              flags: MessageFlags.Ephemeral,
            });
            return;
          }
          let removedName: string | null = null;
          for (let i = lobby.players.length - 1; i >= 0; i--) {
            if (lobby.players[i]!.isBot) {
              removedName = lobby.players[i]!.name;
              lobby.players.splice(i, 1);
              break;
            }
          }
          if (!removedName) {
            await interaction.reply({ content: "There is no bot to remove.", flags: MessageFlags.Ephemeral });
            return;
          }
          await interaction.reply({
            content: `Removed **${removedName}** from the lobby.`,
            flags: MessageFlags.Ephemeral,
          });
          await this.updateLobbyMessage(lobby);
          return;
        }

        case "custom": {
          if (interaction.user.id !== lobby.hostId) {
            await interaction.reply({
              content: `Only the host (${this.lobbyHostName(lobby)}) can configure rules.`,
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
          await interaction.reply({
            ...buildCustomRulesPanel(lobby, "money"),
            flags: MessageFlags.Ephemeral,
          });
          return;
        }

        case "rules": {
          await interaction.reply({
            ...buildLobbyRulesView(lobby),
            flags: MessageFlags.Ephemeral,
          });
          return;
        }

        case "cancel": {
          if (interaction.user.id !== lobby.hostId && !canManageServerTheme(interaction.memberPermissions)) {
            await interaction.reply({
              content: `Only the host (${this.lobbyHostName(lobby)}) or someone with **Manage Server** or **Administrator** permission can cancel this lobby.`,
              flags: MessageFlags.Ephemeral,
            });
            return;
          }
          this.lobbies.delete(lobby.id);
          this.deleteChannelMapping(lobby.channelId, lobby.id);
          await interaction.update({ content: "Lobby cancelled.", embeds: [], components: [] });
          return;
        }

        default: {
          await interaction.reply({
            content: "That lobby button is from an older lobby. Use the latest lobby message or `/mp-create` to start a new one.",
            flags: MessageFlags.Ephemeral,
          });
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
      await interaction.reply({
        content: "This lobby has ended or expired. Start a new one with `/mp-create`.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (interaction.user.id !== lobby.hostId) {
      await interaction.reply({
        content: `Only the host (${this.lobbyHostName(lobby)}) can start the game.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const rules = createRulesConfig(lobby.mode, lobby.customRules);
    if (lobby.players.length < rules.minPlayers || lobby.players.length > rules.maxPlayers) {
      const needed = Math.max(0, rules.minPlayers - lobby.players.length);
      await interaction.reply({
        content: `${formatModeName(lobby.mode)} needs ${rules.minPlayers}–${rules.maxPlayers} players — ${needed} more needed (or add a bot).`,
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
      tradeMessageIds: new Map(),
      tradeOfferSnapshots: new Map(),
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
          content: `🎮 **${formatModeName(lobby.mode)}** game started!`,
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
          content: `🎮 **${formatModeName(lobby.mode)}** game started!`,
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
      await interaction.reply({
        content: "This lobby has ended or expired. Start a new one with `/mp-create`.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (interaction.user.id !== lobby.hostId) {
      await interaction.reply({
        content: `Only the host (${this.lobbyHostName(lobby)}) can add bots.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (difficulty !== "easy" && difficulty !== "normal" && difficulty !== "hard") {
      await interaction.reply({
        content: "Invalid bot difficulty. Choose Easy bot, Normal bot, or Hard bot.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const rules = createRulesConfig(lobby.mode, lobby.customRules);
    if (lobby.players.length >= rules.maxPlayers) {
      await interaction.update({
        content: `This lobby is already full (${rules.maxPlayers} of ${rules.maxPlayers} players).`,
        components: [],
      });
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
    await interaction.update({
      content: `Added **${lobby.players[lobby.players.length - 1]!.name}** (${difficulty} bot) to the lobby.`,
      components: [],
    });
    await this.updateLobbyMessage(lobby);
  }

  private isManageActor(state: ActiveGameSession["state"], userId: string): boolean {
    if (state.phase.kind === "debt") {
      return state.phase.debtorId === userId || getCurrentPlayer(state).id === userId;
    }
    return getCurrentPlayer(state).id === userId;
  }

  private manageDenialText(session: ActiveGameSession, userId: string): string | null {
    const { state } = session;
    if (this.isManageActor(state, userId)) return null;
    const current = getCurrentPlayer(state);
    return `It's ${current.name}'s turn — only ${current.name} can manage companies right now. Use **Companies** to view yours, or /mp-status.`;
  }

  private staleMenuText(session: ActiveGameSession): string {
    const current = getCurrentPlayer(session.state);
    return `That menu is from an earlier turn — it's ${current.name}'s turn now. Reopen **Manage** or **Companies**.`;
  }

  private async replySurrenderConfirm(
    interaction: ButtonInteraction | StringSelectMenuInteraction,
    session: ActiveGameSession,
    userId: string,
  ): Promise<void> {
    const player = getPlayer(session.state, userId);
    if (!player || player.bankrupt) {
      await interaction.reply({
        content: "Only an active player in this game can surrender.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (session.state.phase.kind === "game_over") {
      await interaction.reply({ content: "The game is already over.", flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.reply({
      ...buildSurrenderConfirmView(session, userId),
      flags: MessageFlags.Ephemeral,
    });
  }

  private async handleCustomRulesButton(
    interaction: ButtonInteraction,
    parts: string[],
  ): Promise<void> {
    const action = parts[2]!;
    const lobbyId = parts[parts.length - 1]!;
    await this.enqueueLobby(lobbyId, async () => {
      const lobby = this.lobbies.get(lobbyId);
      if (!lobby) {
        await interaction.reply({
          content: "This lobby has ended or expired. Start a new one with `/mp-create`.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      if (interaction.user.id !== lobby.hostId) {
        await interaction.reply({
          content: `Only the host (${this.lobbyHostName(lobby)}) can configure rules.`,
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
      if (action === "close") {
        await interaction.update({
          content: "Rules panel closed. Changes already applied to the lobby.",
          embeds: [],
          components: [],
        });
        return;
      }
      if (action === "page") {
        const target: CustomRulesPage = parts[3] === "building" ? "building" : "money";
        await interaction.update(buildCustomRulesPanel(lobby, target));
        return;
      }
      if (action === "toggle") {
        const field = parts[3];
        const current = createRulesConfig("custom", lobby.customRules);
        let notice: string;
        if (field === "speed") {
          const next = !current.speedDieEnabled;
          lobby.customRules = { ...lobby.customRules, speedDieEnabled: next };
          notice = `✅ Speed Die ${next ? "on" : "off"}.`;
        } else if (field === "even") {
          const next = !current.buildEvenly;
          lobby.customRules = { ...lobby.customRules, buildEvenly: next };
          notice = `✅ Even building ${next ? "on" : "off"}.`;
        } else if (field === "one") {
          const next = !current.oneBuildPerGroupPerTurn;
          lobby.customRules = { ...lobby.customRules, oneBuildPerGroupPerTurn: next };
          notice = `✅ One build per group per turn ${next ? "on" : "off"}.`;
        } else {
          await interaction.reply({
            content: "That rules toggle isn't available. Reopen Configure Rules.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        await this.updateLobbyMessage(lobby);
        await interaction.update(buildCustomRulesPanel(lobby, "building", notice));
        return;
      }
      await interaction.reply({
        content: "That rules button is from an older panel. Reopen Configure Rules from the lobby.",
        flags: MessageFlags.Ephemeral,
      });
    });
  }

  private async handleCustomRulesSelect(interaction: StringSelectMenuInteraction): Promise<void> {
    const parts = interaction.customId.split(":");
    const field = parts[2]!;
    const lobbyId = parts[parts.length - 1]!;
    const rawValue = interaction.values[0] ?? "";
    await this.enqueueLobby(lobbyId, async () => {
      const lobby = this.lobbies.get(lobbyId);
      if (!lobby) {
        await interaction.reply({
          content: "This lobby has ended or expired. Start a new one with `/mp-create`.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      if (interaction.user.id !== lobby.hostId) {
        await interaction.reply({
          content: `Only the host (${this.lobbyHostName(lobby)}) can configure rules.`,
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
      const current = createRulesConfig("custom", lobby.customRules);
      const value = Number(rawValue);
      let page: CustomRulesPage = field === "sellback" || field === "mortgage" ? "building" : "money";
      let notice: string;
      let nextCustom = { ...lobby.customRules };

      if (field === "cash") {
        if (!Number.isInteger(value) || value < 5000 || value > 50000 || value % 2500 !== 0) {
          await interaction.reply({
            content: "Starting cash must be between $5,000 and $50,000 in $2,500 steps. Nothing changed.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        nextCustom = { ...nextCustom, startingCash: value };
        notice = `✅ Starting cash set to ${value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })}.`;
      } else if (field === "timer") {
        if (!Number.isInteger(value) || value < 30 || value > 120 || value % 15 !== 0) {
          await interaction.reply({
            content: "Turn timer must be between 30 and 120 seconds in 15-second steps. Nothing changed.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        nextCustom = { ...nextCustom, turnTimerSeconds: value };
        notice = `✅ Turn timer set to ${value} seconds.`;
      } else if (field === "salary") {
        if (!Number.isInteger(value) || value < 10 || value > 120) {
          await interaction.reply({
            content: "Salary stop must be between 10 and 120 minutes. Nothing changed.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        nextCustom = { ...nextCustom, salaryStopMinutes: value };
        if (current.rentTaxStartMinutes < value) {
          nextCustom.rentTaxStartMinutes = value;
          notice = `✅ Salary now stops at minute ${value}; rent tax start moved to minute ${value} so it isn't before salary stops.`;
        } else {
          notice = `✅ Salary stop set to minute ${value}.`;
        }
      } else if (field === "tax") {
        if (!Number.isInteger(value) || value < 10 || value > 150) {
          await interaction.reply({
            content: "Rent tax start must be between 10 and 150 minutes. Nothing changed.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        if (value < current.salaryStopMinutes) {
          await interaction.reply({
            content: `Rent tax can't start before salary stops (minute ${current.salaryStopMinutes}). Pick minute ${current.salaryStopMinutes} or later. Nothing changed.`,
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        nextCustom = { ...nextCustom, rentTaxStartMinutes: value };
        notice = `✅ Rent tax start set to minute ${value}.`;
      } else if (field === "sellback") {
        if (value !== 0.5 && value !== 0.75 && value !== 1) {
          await interaction.reply({
            content: "Sell-back must be 50%, 75%, or 100%. Nothing changed.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        nextCustom = { ...nextCustom, buildingSellBackRatio: value as 0.5 | 0.75 | 1 };
        notice = `✅ Sell-back set to ${Math.round(value * 100)}%.`;
      } else if (field === "mortgage") {
        if (!Number.isInteger(value) || value < 3 || value > 15) {
          await interaction.reply({
            content: "Mortgage expiry must be between 3 and 15 rounds. Nothing changed.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        nextCustom = { ...nextCustom, mortgageDurationRounds: value };
        notice = `✅ Mortgages expire after ${value} rounds.`;
      } else {
        await interaction.reply({
          content: "That rules control isn't available. Reopen Configure Rules from the lobby.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      lobby.customRules = nextCustom;
      await this.updateLobbyMessage(lobby);
      await interaction.update(buildCustomRulesPanel(lobby, page, notice));
    });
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
    const priorActorName = getCurrentPlayer(state).name;
    let res: ActionResult | null = null;

    if (scope === "surrender") {
      const action = parts[2]!;
      if (action === "cancel") {
        await interaction.update({
          content: "Surrender cancelled. You're still in the game.",
          embeds: [],
          components: [],
        });
        return;
      }
      if (action === "confirm") {
        const player = getPlayer(state, userId);
        if (!player || player.bankrupt) {
          await interaction.reply({
            content: "Only an active player in this game can surrender.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        const priorActorName = getCurrentPlayer(state).name;
        const surrRes = surrender(state, userId, nowMs);
        if (!surrRes.ok) {
          await interaction.update({
            content: `⚠️ ${surrRes.error ?? "Surrender failed."}`,
            embeds: [],
            components: [],
          });
          return;
        }
        await interaction.update({
          content: "You surrendered and are now bankrupt.",
          embeds: [],
          components: [],
        });
        await this.dispatchSessionTransition(session, "game", "surrender", surrRes, nowMs, {
          priorActorName,
        });
        this.cleanupIfEnded(session);
        return;
      }
      await interaction.reply({
        content: "That surrender prompt has expired. Choose Surrender again from More actions.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (scope === "game") {
      const action = parts[2]!;
      if (action === "manage") {
        const denial = this.manageDenialText(session, userId);
        if (denial) {
          await interaction.reply({ content: denial, flags: MessageFlags.Ephemeral });
          return;
        }
        const debtMode = state.phase.kind === "debt" && state.phase.debtorId === userId;
        await interaction.reply({
          ...buildManagePortfolioView(session, userId, { debtMode }),
          flags: MessageFlags.Ephemeral,
        });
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
      else if (action === "surrender") {
        await this.replySurrenderConfirm(interaction, session, userId);
        return;
      }
    } else if (scope === "auc") {
      const action = parts[2]!;
      if (action === "custom") {
        if (state.phase.kind !== "auction") {
          await interaction.reply({ content: "No auction is active.", flags: MessageFlags.Ephemeral });
          return;
        }
        const bidLabel = `Bid amount (current $${state.phase.currentBid.toLocaleString()})`.slice(0, 45);
        const modal = new ModalBuilder()
          .setCustomId(`mono:modal:bid:${session.id}`)
          .setTitle("Custom auction bid")
          .addComponents(
            new ActionRowBuilder<TextInputBuilder>().addComponents(
              new TextInputBuilder()
                .setCustomId("amount")
                .setLabel(bidLabel)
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
      const trade = state.pendingTrades.find((t) => t.id === tradeId);
      if (!trade) {
        const staleSnapshot = session.tradeOfferSnapshots?.get(tradeId);
        await interaction.reply({
          content: "That trade offer has already closed — nothing to do.",
          flags: MessageFlags.Ephemeral,
        });
        if (staleSnapshot) {
          await this.settleInvalidTradeOffer(
            session,
            tradeId,
            staleSnapshot,
            "it already closed",
          );
        } else {
          session.tradeMessageIds?.delete(tradeId);
          session.tradeOfferSnapshots?.delete(tradeId);
        }
        return;
      }
      const proposer = getPlayer(state, trade.fromPlayerId);
      const recipient = getPlayer(state, trade.toPlayerId);
      if (action === "accept" || action === "decline") {
        if (userId !== trade.toPlayerId) {
          await interaction.reply({
            content: `Only ${recipient?.name ?? "the recipient"} can ${action} this offer.`,
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
      } else if (action === "cancel") {
        if (userId !== trade.fromPlayerId) {
          await interaction.reply({
            content: `Only ${proposer?.name ?? "the proposer"} can withdraw this offer.`,
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
      } else {
        await interaction.reply({
          content: "That trade button is no longer available.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const snapshot: TradeOfferSnapshot = {
        id: trade.id,
        fromPlayerId: trade.fromPlayerId,
        toPlayerId: trade.toPlayerId,
        offer: { cash: trade.offer.cash, properties: trade.offer.properties.slice() },
        request: { cash: trade.request.cash, properties: trade.request.properties.slice() },
      };
      const tradeRes =
        action === "accept"
          ? acceptTrade(state, userId, tradeId, nowMs)
          : action === "decline"
            ? declineTrade(state, userId, tradeId, nowMs)
            : cancelTrade(state, userId, tradeId, nowMs);
      if (!tradeRes.ok) {
        await interaction.reply({
          content: `⚠️ ${tradeRes.error ?? "That trade action failed."}`,
          flags: MessageFlags.Ephemeral,
        });
        this.recordSessionEvents(session, tradeRes.events);
        const stillPending = state.pendingTrades.some((t) => t.id === tradeId);
        if (!stillPending) {
          await this.settleInvalidTradeOffer(
            session,
            tradeId,
            snapshot,
            tradeRes.error ?? "the terms changed",
          );
        }
        return;
      }
      this.recordSessionEvents(session, tradeRes.events);
      const status: TradeSettlementStatus =
        action === "accept" ? "accepted" : action === "decline" ? "declined" : "withdrawn";
      const actorName = getPlayer(state, userId)?.name;
      await interaction.update(
        buildTradeOfferSettledView(session, snapshot, status, actorName ? { actorName } : {}),
      );
      session.tradeMessageIds?.delete(tradeId);
      session.tradeOfferSnapshots?.delete(tradeId);
      return;
    } else if (scope === "mgr") {
      const action = parts[2]!;
      if (action === "back") {
        if (!this.isManageActor(state, userId)) {
          await interaction.reply({ content: this.staleMenuText(session), flags: MessageFlags.Ephemeral });
          return;
        }
        await interaction.update(buildManagePortfolioView(session, userId));
        return;
      }
      if (action === "menu") {
        const mode = parts[3] as PortfolioActionMode;
        if (!["build", "sell", "mortgage", "unmortgage"].includes(mode)) {
          await interaction.reply({
            content: "That Manage button is from an older menu. Reopen Manage.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        if (!this.isManageActor(state, userId)) {
          await interaction.reply({ content: this.staleMenuText(session), flags: MessageFlags.Ephemeral });
          return;
        }
        await interaction.update(buildPortfolioActionButtonsView(session, userId, mode));
        return;
      }
      if (action === "do") {
        const mode = parts[3] as PortfolioActionMode;
        const pos = Number(parts[4]);
        if (!["build", "sell", "mortgage", "unmortgage"].includes(mode)) {
          await interaction.reply({
            content: "That Manage button is from an older menu. Reopen Manage.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        if (!this.isManageActor(state, userId)) {
          await interaction.reply({ content: this.staleMenuText(session), flags: MessageFlags.Ephemeral });
          return;
        }
        if (!this.isValidPropertyPosition(session, pos)) {
          await interaction.reply({ content: "⚠️ Invalid property selection.", flags: MessageFlags.Ephemeral });
          return;
        }
        const comp = getCompany(pos);
        let mgrRes: ActionResult;
        if (mode === "build") {
          mgrRes = buildUpgrade(state, userId, pos, nowMs);
        } else if (mode === "sell") {
          mgrRes = sellBuilding(state, userId, pos, nowMs);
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
            : mode === "sell"
              ? `✅ Sold a building on **${comp.name}**.`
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
        if (!this.isManageActor(state, userId)) {
          await interaction.reply({ content: this.manageDenialText(session, userId) ?? this.staleMenuText(session), flags: MessageFlags.Ephemeral });
          return;
        }
        await interaction.reply({
          ...buildUpgradeMenuView(session, userId),
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      if (action === "do") {
        const pos = Number(parts[3]);
        if (!this.isManageActor(state, userId)) {
          await interaction.reply({ content: this.staleMenuText(session), flags: MessageFlags.Ephemeral });
          return;
        }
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
            `✅ Built on **${comp.name}** — now ${formatLevelStars(newLvl)}!`,
          ),
        );
        // Post a clean new notice without overwriting previous board/roll history
        await this.postInfoNotice(session, upgRes.events);
        return;
      }
    } else if (scope === "prop") {
      const action = parts[2]!;
      const pos = Number(parts[3]);
      if (!["build", "sell", "mort", "unmort"].includes(action)) {
        await interaction.reply({
          content: "That deed button is from an older menu. Reopen Companies.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      if (!this.isManageActor(state, userId)) {
        await interaction.reply({ content: this.staleMenuText(session), flags: MessageFlags.Ephemeral });
        return;
      }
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
          .setTitle("Trade cash amounts")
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
        if (state.pendingTrades.length >= MAX_PENDING_TRADES) {
          await interaction.reply({
            content: "There are already 3 pending offers on the table — wait for one to be accepted, declined, or withdrawn.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        const partner = getPlayer(state, draft.toPlayerId);
        const proposed = proposeTrade(state, userId, draft.toPlayerId, draft.offer, draft.request, nowMs);
        if (!proposed.ok) {
          await interaction.reply({ content: `⚠️ ${proposed.error}`, flags: MessageFlags.Ephemeral });
          return;
        }
        session.tradeDrafts.delete(userId);
        const proposedEv = proposed.events.find((e) => e.type === "trade_proposed");
        const tradeId = String(proposedEv?.data?.["tradeId"] ?? "");
        const trade =
          state.pendingTrades.find((t) => t.id === tradeId) ??
          state.pendingTrades[state.pendingTrades.length - 1];
        await interaction.update({
          content: `✅ Trade offer sent to **${partner?.name ?? "the table"}** — they can accept or decline on the offer message.`,
          embeds: [],
          components: [],
        });
        this.recordSessionEvents(session, proposed.events);
        if (trade) await this.sendTradeOfferMessage(session, trade);
        this.cleanupIfEnded(session);
        return;
      }
    }

    if (!res) {
      if (!interaction.replied && !interaction.deferred) {
        await interaction.reply({
          content:
            "That action isn't available right now. Reopen the game message with /mp-status or start a fresh game with /mp-create.",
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
    await this.dispatchSessionTransition(session, scope, parts[2] ?? "", res, nowMs, {
      priorActorName,
    });
    this.cleanupIfEnded(session);
  }

  private async handleSelectMenu(interaction: StringSelectMenuInteraction): Promise<void> {
    const parts = interaction.customId.split(":");
    if (parts[0] !== "mono") return;
    const scope = parts[1]!;
    const action = parts[2]!;
    const sessionId = parts[parts.length - 1]!;

    if (scope === "crules") {
      await this.handleCustomRulesSelect(interaction);
      return;
    }
    if (scope === "rules") {
      const topic = interaction.values[0] as RuleTopicId;
      const session = sessionId !== "0" ? this.sessions.get(parts[3] ?? "") : undefined;
      await interaction.update({
        embeds: [buildRulesEmbed(topic, session?.state.rules)],
        components: [buildRulesTopicRow(topic, session?.id ?? null)],
      });
      return;
    }
    if (scope === "more") {
      await this.handleMoreSelect(interaction, sessionId);
      return;
    }

    const session = this.sessions.get(sessionId);
    if (!session || session.stopped) {
      await interaction.reply({
        content: "This game has ended or expired. Start a new one with `/mp-create`.",
        flags: MessageFlags.Ephemeral,
      });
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
        await this.expireTradeOffers(
          session,
          res.events,
          getCurrentPlayer(session.state).name,
          "bus",
          "triple",
        );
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
        if (!this.isManageActor(session.state, userId)) {
          await interaction.reply({ content: this.staleMenuText(session), flags: MessageFlags.Ephemeral });
          return;
        }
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
          await interaction.reply({
            content: "Trade builder expired — reopen it from **Trade** or `/mp-trade`.",
            flags: MessageFlags.Ephemeral,
          });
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

  private async handleMoreSelect(
    interaction: StringSelectMenuInteraction,
    sessionId: string,
  ): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session || session.stopped) {
      await interaction.reply({
        content: "This game has ended or expired. Start a new one with `/mp-create`.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const value = interaction.values[0] ?? "";
    const userId = interaction.user.id;
    const { state } = session;

    if (value === "companies") {
      await interaction.reply({
        ...buildPropertiesDropdownView(session, userId),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (value === "rules") {
      await interaction.reply({
        embeds: [buildRulesEmbed("overview", state.rules)],
        components: [buildRulesTopicRow("overview", session.id)],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (value === "manage") {
      const denial = this.manageDenialText(session, userId);
      if (denial) {
        await interaction.reply({ content: denial, flags: MessageFlags.Ephemeral });
        return;
      }
      await interaction.reply({
        ...buildManagePortfolioView(session, userId, {
          debtMode: state.phase.kind === "debt" && state.phase.debtorId === userId,
        }),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (value === "trade") {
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
      await interaction.reply({
        ...buildTradeBuilderView(session, draft),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (value === "surrender") {
      await this.replySurrenderConfirm(interaction, session, userId);
      return;
    }
    if (value === "pause") {
      const ran = await this.withSessionLock(session, async () => {
        const res = requestPause(state, userId, Date.now());
        if (!res.ok) {
          await interaction.reply({
            content: `⚠️ ${res.error ?? "Could not request a pause."}`,
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        const priorActorName = getCurrentPlayer(state).name;
        await interaction.deferUpdate();
        await this.dispatchSessionTransition(session, "game", "pause", res, Date.now(), {
          priorActorName,
        });
        this.cleanupIfEnded(session);
      });
      if (!ran && !interaction.replied && !interaction.deferred) {
        await interaction.reply({
          content: "⏳ Updating the board — please try Pause again in a second.",
          flags: MessageFlags.Ephemeral,
        });
      }
      return;
    }
    await interaction.reply({
      content: "That More action isn't available. Pick another option or reopen the game message.",
      flags: MessageFlags.Ephemeral,
    });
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
          await interaction.reply({
            content: "This lobby has ended or expired. Start a new one with `/mp-create`.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        if (interaction.user.id !== lobby.hostId) {
          await interaction.reply({
            content: `Only the host (${this.lobbyHostName(lobby)}) can configure rules.`,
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
        const startingCash = Number(interaction.fields.getTextInputValue("startingCash").trim());
        const turnTimerSeconds = Number(interaction.fields.getTextInputValue("turnTimerSeconds").trim());
        const salaryTaxParts = interaction.fields.getTextInputValue("salaryAndTax").split(",");
        const toggles = interaction.fields.getTextInputValue("toggles").trim().toLowerCase().split(",");
        const sellMortParts = interaction.fields.getTextInputValue("sellBackAndMortgage").split(",");
        const salaryStop = Number(salaryTaxParts[0]?.trim());
        const taxStart = Number(salaryTaxParts[1]?.trim());
        const sellPct = Number(sellMortParts[0]?.trim());
        const mortgageRounds = Number(sellMortParts[1]?.trim());
        const toggleValues = toggles.map((t) => t.trim());
        const problems: string[] = [];
        if (!Number.isInteger(startingCash) || startingCash < 5000 || startingCash > 50000 || startingCash % 2500 !== 0) {
          problems.push("starting cash must be $5,000–$50,000 in $2,500 steps");
        }
        if (!Number.isInteger(turnTimerSeconds) || turnTimerSeconds < 30 || turnTimerSeconds > 120 || turnTimerSeconds % 15 !== 0) {
          problems.push("turn timer must be 30–120 seconds in 15-second steps");
        }
        if (!Number.isInteger(salaryStop) || salaryStop < 10 || salaryStop > 120) {
          problems.push("salary stop must be 10–120 minutes");
        }
        if (!Number.isInteger(taxStart) || taxStart < 10 || taxStart > 150) {
          problems.push("rent tax start must be 10–150 minutes");
        } else if (Number.isInteger(salaryStop) && taxStart < salaryStop) {
          problems.push("rent tax start cannot be before salary stop");
        }
        if (sellPct !== 50 && sellPct !== 75 && sellPct !== 100) {
          problems.push("sell-back must be 50, 75, or 100");
        }
        if (!Number.isInteger(mortgageRounds) || mortgageRounds < 3 || mortgageRounds > 15) {
          problems.push("mortgage rounds must be an integer from 3 to 15");
        }
        if (
          toggleValues.length !== 3 ||
          toggleValues.some((v) => v !== "y" && v !== "n")
        ) {
          problems.push("toggles must be three y/n values (speedDie, evenBuild, onePerTurn)");
        }
        if (problems.length > 0) {
          await interaction.reply({
            content: `⚠️ Custom rules were not changed: ${problems.join("; ")}.`,
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        lobby.customRules = {
          startingCash,
          turnTimerSeconds,
          salaryStopMinutes: salaryStop,
          rentTaxStartMinutes: taxStart,
          speedDieEnabled: toggleValues[0] === "y",
          buildEvenly: toggleValues[1] === "y",
          oneBuildPerGroupPerTurn: toggleValues[2] === "y",
          buildingSellBackRatio: sellPct === 50 ? 0.5 : sellPct === 75 ? 0.75 : 1,
          mortgageDurationRounds: mortgageRounds,
        };
        await interaction.reply({ content: "✅ Custom rules updated!", flags: MessageFlags.Ephemeral });
        await this.updateLobbyMessage(lobby);
      });
      return;
    }

    const session = this.sessions.get(id);
    if (!session || session.stopped) {
      await interaction.reply({
        content: "This game has ended or expired. Start a new one with `/mp-create`.",
        flags: MessageFlags.Ephemeral,
      });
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
          await interaction.reply({
            content: "Trade builder expired — reopen it from **Trade** or `/mp-trade`.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        const parseCash = (raw: string): number | null => {
          const cleaned = raw.replace(/[$,\s]/g, "");
          if (!/^\d+$/.test(cleaned)) return null;
          const n = Number(cleaned);
          return Number.isSafeInteger(n) && n >= 0 ? n : null;
        };
        const offerCash = parseCash(interaction.fields.getTextInputValue("offerCash"));
        const reqCash = parseCash(interaction.fields.getTextInputValue("reqCash"));
        if (offerCash === null || reqCash === null) {
          await interaction.reply({
            content: "Cash amounts must be whole dollar amounts (0 or more). Nothing changed.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        draft.offer.cash = offerCash;
        draft.request.cash = reqCash;
        const view = buildTradeBuilderView(session, draft);
        if (interaction.isFromMessage()) {
          await interaction.update(view);
        } else {
          await interaction.reply({ ...view, flags: MessageFlags.Ephemeral });
        }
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
          const actorBeforeTimeout = getCurrentPlayer(session.state).name;
          const timeoutRes = handleTimeout(session.state, nowMs);
          if (timeoutRes.events.length > 0) {
            changed = true;
            await this.dispatchBotOrTimerTransition(
              session,
              prevPhase,
              prevAucPos,
              timeoutRes,
              nowMs,
              actorBeforeTimeout,
            );
          }
          // The timeout auto-skip leaves stale casino picks behind unless we clear them.
          if (prevCasinoPlayer && session.state.phase.kind !== "casino") {
            session.casinoPicks.delete(prevCasinoPlayer);
          }

          // 2. Step AI bot if it's currently a bot's turn/bid/debt
          if (!changed && nowMs - session.lastBotStepAtMs >= BOT_STEP_INTERVAL_MS) {
            const bPrevPhase = session.state.phase.kind;
            const bPrevAucPos = session.state.phase.kind === "auction" ? session.state.phase.position : null;
            const actorBeforeBot = getCurrentPlayer(session.state).name;
            const botRes = runBotStep(session.state, nowMs);
            if (botRes) {
              session.lastBotStepAtMs = nowMs;
              changed = true;
              await this.dispatchBotOrTimerTransition(
                session,
                bPrevPhase,
                bPrevAucPos,
                botRes,
                nowMs,
                actorBeforeBot,
              );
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
      ? formatAuctionTimerContent(session, nowMs, false)
      : formatTurnTimerContent(session, nowMs, false);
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

  /**
   * Retires a previous message's transient prompt/buttons while keeping embeds and
   * attachments intact as the permanent game history.
   */
  private async disableMessageButtons(channelId: string, messageId: string | null): Promise<void> {
    if (!messageId) return;
    const channel = await this.fetchChannel(channelId);
    if (!channel) return;
    const msg = await channel.messages.fetch(messageId).catch((err: unknown) => {
      this.logDiscordFailure("disable message buttons (fetch)", null, channelId, messageId, err);
      return null;
    });
    if (!msg) return;
    await msg.edit({
      content: "",
      components: [],
      allowedMentions: { parse: [] },
    }).catch((err: unknown) => {
      this.logDiscordFailure("disable message buttons (edit)", null, channelId, messageId, err);
    });
  }

  private async editChannelMessage(
    channelId: string,
    messageId: string,
    payload: RenderedMessage,
  ): Promise<void> {
    const channel = await this.fetchChannel(channelId);
    if (!channel) return;
    const msg = await channel.messages.fetch(messageId).catch((err: unknown) => {
      this.logDiscordFailure("edit channel message (fetch)", null, channelId, messageId, err);
      return null;
    });
    if (!msg) return;
    await (msg.edit as (v: unknown) => Promise<unknown>)(payload).catch((err: unknown) => {
      this.logDiscordFailure("edit channel message (edit)", null, channelId, messageId, err);
    });
  }

  /** Expires tracked public trade offers that are no longer pending and strips their buttons. */
  private async expireTradeOffers(
    session: ActiveGameSession,
    events: ActionResult["events"],
    priorActorName: string | undefined,
    scope: string,
    action: string,
  ): Promise<void> {
    const tracked = session.tradeMessageIds;
    const snapshots = session.tradeOfferSnapshots;
    if (!tracked || tracked.size === 0) return;
    const pendingIds = new Set(session.state.pendingTrades.map((t) => t.id));
    let reason: string;
    if (scope === "game" && action === "end") {
      reason = `Offer expired when **${priorActorName ?? "the proposer"}** ended their turn.`;
    } else if ((scope === "game" && action === "roll") || scope === "bus") {
      reason = `Offer expired when **${priorActorName ?? "the proposer"}** rolled.`;
    } else {
      reason = "Offer expired — the trade window closed.";
    }
    for (const [tradeId, messageId] of [...tracked.entries()]) {
      if (pendingIds.has(tradeId)) continue;
      const snapshot = snapshots?.get(tradeId);
      tracked.delete(tradeId);
      snapshots?.delete(tradeId);
      if (!snapshot) continue;
      const settled = buildTradeOfferSettledView(session, snapshot, "expired", {
        expiryReason: reason,
      });
      await this.editChannelMessage(session.channelId, messageId, settled);
    }
  }

  /**
   * Settles an offer message whose trade action failed and is no longer pending
   * (e.g. acceptTrade revalidation cancelled the trade). Keeps message and maps in sync.
   */
  private async settleInvalidTradeOffer(
    session: ActiveGameSession,
    tradeId: string,
    snapshot: TradeOfferSnapshot,
    reason: string,
  ): Promise<void> {
    const messageId = session.tradeMessageIds?.get(tradeId);
    session.tradeMessageIds?.delete(tradeId);
    session.tradeOfferSnapshots?.delete(tradeId);
    if (!messageId) return;
    const cleanReason = reason.replace(/\.+$/, "");
    const settled = buildTradeOfferSettledView(session, snapshot, "expired", {
      expiryReason: `Offer no longer valid — ${cleanReason}. Nothing changed hands.`,
    });
    await this.editChannelMessage(session.channelId, messageId, settled);
  }

  /** Sends a dedicated public trade-offer message and records its message ID + terms snapshot. */
  private async sendTradeOfferMessage(
    session: ActiveGameSession,
    trade: TradeOffer,
  ): Promise<void> {
    if (session.stopped) return;
    const channel = await this.fetchChannel(session.channelId);
    if (!channel) {
      console.error(
        `Send trade offer failed channel=${session.channelId} session=${session.id}: channel unavailable.`,
      );
      return;
    }
    const msg = await (channel.send as (v: RenderedMessage) => Promise<{ id: string }>)(
      buildTradeOfferMessage(session, trade),
    ).catch((err: unknown) => {
      this.logDiscordFailure("send trade offer message", session, session.channelId, null, err);
      return null;
    });
    if (!msg) return;
    if (!session.tradeMessageIds) session.tradeMessageIds = new Map();
    if (!session.tradeOfferSnapshots) session.tradeOfferSnapshots = new Map();
    session.tradeMessageIds.set(trade.id, msg.id);
    session.tradeOfferSnapshots.set(trade.id, {
      id: trade.id,
      fromPlayerId: trade.fromPlayerId,
      toPlayerId: trade.toPlayerId,
      offer: { cash: trade.offer.cash, properties: trade.offer.properties.slice() },
      request: { cash: trade.request.cash, properties: trade.request.properties.slice() },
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
    // Each new auction session renders its deed once and reuses the bytes for bid updates.
    session.auctionImage = null;
    const channel = await this.fetchChannel(session.channelId);
    if (!channel) {
      console.error(
        `Send auction message failed channel=${session.channelId} session=${session.id}: channel unavailable.`,
      );
      return;
    }
    const msg = await (channel.send as (v: RenderedMessage) => Promise<{ id: string }>)(
      buildAuctionMessage(session, { ping: true }),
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
      // No `files` on edit: the existing attachment stays and no PNG is re-uploaded.
      const view = buildAuctionMessage(session, { ping: false });
      const editPayload = {
        content: view.content ?? "",
        embeds: view.embeds,
        components: view.components,
        ...(view.allowedMentions ? { allowedMentions: view.allowedMentions } : {}),
      };
      await msg.edit(editPayload).catch((err: unknown) => {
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
    session.auctionImage = null;
  }

  /** Posts a lightweight permanent notice message without overwriting or deleting history. */
  private async postInfoNotice(session: ActiveGameSession, events: ActionResult["events"]): Promise<void> {
    if (session.stopped) return;
    if (events.length === 0) return;
    this.recordSessionEvents(session, events);
    await this.expireTradeOffers(
      session,
      events,
      getCurrentPlayer(session.state).name,
      "other",
      "other",
    );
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
   * Routes a transition whose new phase is an auction. A queued/back-to-back auction keeps
   * phase.kind === "auction" while switching position: close the previous auction message
   * (posting its won/unsold result) and send a fresh message with the new auction's deed.
   */
  private async routeToAuctionPhase(
    session: ActiveGameSession,
    res: ActionResult,
    options: { prevAuctionPosition?: number | null; fromAuctionScope?: boolean } = {},
  ): Promise<void> {
    const phase = session.state.phase;
    if (phase.kind !== "auction") return;
    const resultEvent = res.events.find(
      (e) => e.type === "auction_won" || e.type === "auction_unsold",
    );
    const resultPosRaw = resultEvent?.data?.["position"];
    const resultPos = typeof resultPosRaw === "number" ? resultPosRaw : undefined;
    const oldPosition = options.prevAuctionPosition ?? resultPos;
    const auctionChanged =
      Boolean(resultEvent) ||
      (oldPosition !== undefined && oldPosition !== phase.position);
    const hasAuctionMessage = Boolean(session.auctionMessageId);

    if (auctionChanged && hasAuctionMessage) {
      await this.closeAuctionMessage(session, oldPosition ?? resultPos ?? 0, res);
      await this.sendFreshAuctionMessage(session);
      return;
    }
    if (hasAuctionMessage) {
      await this.updateAuctionMessage(session);
      return;
    }
    if (!options.fromAuctionScope) {
      await this.disableMessageButtons(session.channelId, session.messageId);
    }
    await this.sendFreshAuctionMessage(session);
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
    context: { priorActorName?: string } = {},
  ): Promise<void> {
    if (session.stopped) return;
    this.recordSessionEvents(session, res.events);
    const newPhase = session.state.phase.kind;
    this.syncCasinoPicks(session);
    await this.expireTradeOffers(session, res.events, context.priorActorName, scope, action);

    if (scope === "auc") {
      if (newPhase === "auction") {
        await this.routeToAuctionPhase(session, res, { fromAuctionScope: true });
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
      await this.routeToAuctionPhase(session, res);
      return;
    }

    if (newPhase === "game_over") {
      await this.disableMessageButtons(session.channelId, session.messageId);
      await this.sendFreshGameMessage(session, await buildGameView(session, nowMs));
      return;
    }

    if ((scope === "game" && action === "roll") || scope === "bus") {
      await this.disableMessageButtons(session.channelId, session.messageId);
      await this.sendFreshGameMessage(session, await buildRollLandingMessage(session, res.events));
      return;
    }

    if (scope === "game" && action === "end") {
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
    priorActorName?: string,
  ): Promise<void> {
    if (session.stopped) return;
    this.recordSessionEvents(session, res.events);
    const newPhase = session.state.phase.kind;
    this.syncCasinoPicks(session);
    await this.expireTradeOffers(session, res.events, priorActorName, "tick", "timeout");

    if (prevPhase === "auction") {
      if (newPhase === "auction") {
        await this.routeToAuctionPhase(session, res, {
          prevAuctionPosition: prevAucPos,
          fromAuctionScope: true,
        });
      } else {
        await this.closeAuctionMessage(session, prevAucPos ?? 0, res);
        await this.sendFreshGameMessage(session, await buildGameView(session, nowMs));
      }
      return;
    }

    if (newPhase === "auction") {
      await this.routeToAuctionPhase(session, res);
      return;
    }

    if (newPhase === "game_over") {
      await this.disableMessageButtons(session.channelId, session.messageId);
      await this.sendFreshGameMessage(session, await buildGameView(session, nowMs));
      return;
    }

    const rolled = res.events.some((e) => e.type === "dice_rolled" || e.type === "player_moved");
    const turnChanged = res.events.some((e) => e.type === "turn_started");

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
