import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  type APISelectMenuOption,
} from "discord.js";
import {
  BOARD_SPACES,
  calculateRent,
  CHANCE_CARDS,
  COMPANY_SPACES,
  createRulesConfig,
  evaluateTradeBalance,
  FINANCE_RENT_BY_COUNT,
  formatLevelStars,
  formatRulesSummary,
  getActiveElapsedMinutes,
  getAuctionOpeningBid,
  getCompany,
  getCurrentPlayer,
  getMortgageableProperties,
  getNetWorth,
  getPlayer,
  getRentTaxRate,
  getSetCompletionTips,
  getSpace,
  getUnmortgageableProperties,
  getUnmortgageCost,
  getUpgradableProperties,
  INDUSTRY_MULTIPLIER_BOTH,
  INDUSTRY_MULTIPLIER_ONE,
  isSalaryActive,
  PROPERTY_GROUPS,
  type ChanceCardId,
  type CompanySpace,
  type GameEvent,
  type GameState,
} from "../engine/index.js";
import {
  getBoardTheme,
  renderBoardPngAsync,
  renderBoardSpotlightPng,
  renderDeedCardPng,
  type BoardThemeId,
} from "../render/index.js";
import type { RuleTopicId } from "./commands.js";
import {
  ACHIEVEMENTS,
  computeLevelFromXp,
  type FinalizedPlayerReward,
  type LeaderboardSort,
  type PlayerProfile,
} from "./profileStore.js";
import type { ActiveGameSession, LobbyState, TradeDraft } from "./types.js";

export const TOKEN_EMOJIS = ["◆", "★", "♛", "⬡", "🛡"] as const;

const EMBED_DESCRIPTION_LIMIT = 4096;
const EMBED_FIELD_VALUE_LIMIT = 1024;
const EMBED_TITLE_LIMIT = 256;
const SELECT_OPTION_LABEL_LIMIT = 100;
const SELECT_OPTION_DESCRIPTION_LIMIT = 100;
const BUTTON_LABEL_LIMIT = 80;

export interface RenderedMessage {
  content?: string;
  allowedMentions?: { users: string[] };
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>>;
  files?: AttachmentBuilder[];
}

function formatMoney(n: number): string {
  return `$${n.toLocaleString()}`;
}

/** Truncates display text to a Discord hard limit without splitting a surrogate pair. */
function clipText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  let cut = text.slice(0, Math.max(0, maxLength - 1));
  const lastCode = cut.charCodeAt(cut.length - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) cut = cut.slice(0, -1);
  return `${cut}…`;
}

/**
 * Freezes the mutable game state for the duration of an async view build.
 * Async renders encode the PNG after drawing synchronously, so any embed/component
 * text read after an `await` must come from the same snapshot as the rendered image.
 */
function snapshotSession(session: ActiveGameSession): ActiveGameSession {
  return { ...session, state: structuredClone(session.state) };
}

function formatPlayerMention(player: { id: string; name: string; isBot?: boolean }): string {
  return player.isBot ? `**${player.name}**` : `<@${player.id}>`;
}

function parseHexColor(hex: string): number {
  return parseInt(hex.replace("#", ""), 16);
}

function relativeTimestamp(deadlineMs: number | null): string {
  if (!deadlineMs) return "—";
  return `<t:${Math.floor(deadlineMs / 1000)}:R>`;
}

/** Builds the interactive lobby message before a game starts. */
export function buildLobbyView(lobby: LobbyState, themeId: BoardThemeId): RenderedMessage {
  const rules = createRulesConfig(lobby.mode, lobby.customRules);
  const theme = getBoardTheme(themeId);
  const canStart =
    lobby.players.length >= rules.minPlayers && lobby.players.length <= rules.maxPlayers;

  const lines = lobby.players.map((p, i) => {
    const icon = TOKEN_EMOJIS[i % TOKEN_EMOJIS.length]!;
    const botTag = p.isBot ? ` *(BOT · ${p.botDifficulty ?? "normal"})*` : "";
    const teamTag = rules.teamMode ? ` · **Team ${(p.team ?? i % 2) + 1}**` : "";
    const hostTag = p.id === lobby.hostId ? " 👑" : "";
    return `${icon} ${formatPlayerMention(p)}${hostTag}${botTag}${teamTag}`;
  });

  const embed = new EmbedBuilder()
    .setColor(themeId === "vintage" ? 0xc1272d : 0x10b981)
    .setTitle(`🎲 Monopolymon Lobby — ${rules.mode.toUpperCase()}`)
    .setDescription(
      clipText(
        [
          `Theme: **${theme.displayName}** *(moderators can toggle via \`/mp-theme\`)*`,
          `Rules: \`${formatRulesSummary(rules)}\``,
          "",
          `**Players (${lobby.players.length}/${rules.maxPlayers}, min ${rules.minPlayers}):**`,
          lines.length > 0 ? lines.join("\n") : "_No players yet — click Join!_",
        ].join("\n"),
        EMBED_DESCRIPTION_LIMIT,
      ),
    )
    .setFooter({ text: `Host: click Start when ready · Lobby ID: ${lobby.id}` });

  const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`mono:lobby:join:${lobby.id}`)
      .setLabel("Join")
      .setStyle(ButtonStyle.Success)
      .setDisabled(lobby.players.length >= rules.maxPlayers),
    new ButtonBuilder()
      .setCustomId(`mono:lobby:leave:${lobby.id}`)
      .setLabel("Leave")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`mono:lobby:addbot:${lobby.id}`)
      .setLabel("Add Bot")
      .setStyle(ButtonStyle.Primary)
      .setDisabled(lobby.players.length >= rules.maxPlayers),
    new ButtonBuilder()
      .setCustomId(`mono:lobby:rmbot:${lobby.id}`)
      .setLabel("Remove Bot")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!lobby.players.some((p) => p.isBot)),
  );

  const row2Buttons: ButtonBuilder[] = [
    new ButtonBuilder()
      .setCustomId(`mono:lobby:start:${lobby.id}`)
      .setLabel("Start Game")
      .setStyle(ButtonStyle.Success)
      .setDisabled(!canStart),
  ];
  if (rules.teamMode) {
    row2Buttons.push(
      new ButtonBuilder()
        .setCustomId(`mono:lobby:team:${lobby.id}`)
        .setLabel("Switch Team")
        .setStyle(ButtonStyle.Primary),
    );
  }
  if (lobby.mode === "custom") {
    row2Buttons.push(
      new ButtonBuilder()
        .setCustomId(`mono:lobby:custom:${lobby.id}`)
        .setLabel("Configure Rules")
        .setStyle(ButtonStyle.Primary),
    );
  }
  row2Buttons.push(
    new ButtonBuilder()
      .setCustomId(`mono:lobby:cancel:${lobby.id}`)
      .setLabel("Cancel")
      .setStyle(ButtonStyle.Danger),
  );

  const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(...row2Buttons);
  return { allowedMentions: { users: [] }, embeds: [embed], components: [row1, row2] };
}

/** Builds the Custom Rules modal for Custom mode lobbies. */
export function buildCustomRulesModal(lobby: LobbyState): ModalBuilder {
  const r = createRulesConfig("custom", lobby.customRules);
  return new ModalBuilder()
    .setCustomId(`mono:modal:custom:${lobby.id}`)
    .setTitle("Custom Table Rules")
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("startingCash")
          .setLabel("Starting cash (5000-50000, step 2500)")
          .setStyle(TextInputStyle.Short)
          .setValue(String(r.startingCash))
          .setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("turnTimerSeconds")
          .setLabel("Turn timer seconds (30-120, step 15)")
          .setStyle(TextInputStyle.Short)
          .setValue(String(r.turnTimerSeconds))
          .setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("salaryAndTax")
          .setLabel("Salary stop min, Tax start min (e.g. 30,40)")
          .setStyle(TextInputStyle.Short)
          .setValue(`${r.salaryStopMinutes},${r.rentTaxStartMinutes}`)
          .setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("toggles")
          .setLabel("speedDie,evenBuild,onePerTurn (y/n e.g. y,n,y)")
          .setStyle(TextInputStyle.Short)
          .setValue(
            `${r.speedDieEnabled ? "y" : "n"},${r.buildEvenly ? "y" : "n"},${r.oneBuildPerGroupPerTurn ? "y" : "n"}`,
          )
          .setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("sellBackAndMortgage")
          .setLabel("Sell-back %, Mortgage rounds (e.g. 100,7)")
          .setStyle(TextInputStyle.Short)
          .setValue(`${Math.round(r.buildingSellBackRatio * 100)},${r.mortgageDurationRounds}`)
          .setRequired(true),
      ),
    );
}

/** Builds a crisp 8-block visual countdown bar. */
function timerBar(remainingSec: number, totalSec: number): string {
  const ratio = Math.max(0, Math.min(1, totalSec > 0 ? remainingSec / totalSec : 0));
  const filled = Math.round(ratio * 8);
  return "▰".repeat(filled) + "▱".repeat(8 - filled);
}

/**
 * Formats the live turn countdown line shown in message `content`.
 * Updated every 4s with lightweight content-only edits (never re-uploads PNGs).
 */
export function formatTurnTimerContent(
  session: ActiveGameSession,
  nowMs: number,
  includePing = false,
): string {
  const { state } = session;
  if (state.phase.kind === "game_over") return "🎉 **Game Over!**";
  if (state.paused) return "⏸ **Game Paused**";

  const target =
    state.phase.kind === "debt"
      ? getPlayer(state, state.phase.debtorId) ?? getCurrentPlayer(state)
      : getCurrentPlayer(state);

  const label = includePing && !target.isBot ? `<@${target.id}>` : `**${target.name}**`;
  if (target.isBot) {
    return `${label}'s turn.`;
  }

  const isDebt = state.phase.kind === "debt";
  const totalSec = isDebt ? state.rules.debtTimerSeconds : state.rules.turnTimerSeconds;
  const deadlineMs = state.phase.kind === "debt" && state.phase.deadlineMs !== null
    ? state.phase.deadlineMs
    : state.turnStartedAtMs + state.rules.turnTimerSeconds * 1000;
  const remainingSec = Math.max(0, Math.ceil((deadlineMs - nowMs) / 1000));
  const icon = remainingSec <= 15 ? "⚠️" : "⏱";
  const actionLabel = isDebt ? "debt deadline" : "it's your turn";

  return `${label} — ${actionLabel}! ${icon} **${remainingSec}s** \`${timerBar(remainingSec, totalSec)}\` (<t:${Math.floor(deadlineMs / 1000)}:R>)`;
}

/** Formats the live auction bidder countdown line (updated every 4s). */
export function formatAuctionTimerContent(
  session: ActiveGameSession,
  nowMs: number,
  includePing = false,
): string {
  const { state } = session;
  if (state.phase.kind !== "auction") return "";
  const auction = state.phase;
  const company = getCompany(auction.position);
  const bidderId = auction.eligibleOrder[auction.currentBidderIndex];
  const bidder = bidderId ? getPlayer(state, bidderId) : undefined;
  if (!bidder) return `🔨 Auction for **${company.name}**`;

  const label = includePing && !bidder.isBot ? `<@${bidder.id}>` : `**${bidder.name}**`;
  if (bidder.isBot) {
    return `🔨 ${label} is deciding on **${company.name}**...`;
  }

  const totalSec = state.rules.auctionBidTimerSeconds;
  const deadlineMs = auction.deadlineMs ?? nowMs + totalSec * 1000;
  const remainingSec = Math.max(0, Math.ceil((deadlineMs - nowMs) / 1000));
  const icon = remainingSec <= 8 ? "⚠️" : "⏱";

  return `🔨 ${label} — bid on **${company.name}**! ${icon} **${remainingSec}s** \`${timerBar(remainingSec, totalSec)}\` (<t:${Math.floor(deadlineMs / 1000)}:R>)`;
}

/**
 * Builds the clean, minimalistic 2-embed Turn/Board message:
 * - Embed 1: Players list ONLY (balance & number of properties owned)
 * - Embed 2: Board image ONLY (big, crisp, uncluttered 1600x1600 PNG)
 * Pings the active human player cleanly in message `content` with a live countdown timer.
 */
export async function buildGameView(
  session: ActiveGameSession,
  nowMs = Date.now(),
): Promise<RenderedMessage> {
  return buildGameViewFromSnapshot(snapshotSession(session), nowMs);
}

/** Builds the game view from an already-snapshotted session (no further state reads). */
async function buildGameViewFromSnapshot(
  snapshot: ActiveGameSession,
  nowMs: number,
): Promise<RenderedMessage> {
  const { state, themeId } = snapshot;
  // renderBoardPngAsync draws the board synchronously from the snapshot before awaiting encode.
  const pngPromise = renderBoardPngAsync(themeId, state, nowMs);
  const currentPlayer = getCurrentPlayer(state);

  const playerLines = state.players
    .map((p, idx) => {
      const icon = TOKEN_EMOJIS[idx % TOKEN_EMOJIS.length]!;
      const active =
        idx === state.currentPlayerIndex && !p.bankrupt && state.phase.kind !== "game_over";
      const count = Object.values(state.properties).filter((pr) => pr.ownerId === p.id).length;
      const flags = [
        p.isBot ? "BOT" : "",
        p.team !== null ? `T${p.team + 1}` : "",
        p.inJail ? "JAIL" : "",
        p.bankrupt ? "OUT" : "",
      ]
        .filter(Boolean)
        .join(" · ");
      const name = active
        ? `**▶** ${formatPlayerMention(p)}`
        : p.bankrupt
          ? `~~${formatPlayerMention(p)}~~`
          : formatPlayerMention(p);
      return `${icon} ${name} — **${formatMoney(p.cash)}** · ${count} prop.${flags ? ` · \`${flags}\`` : ""}`;
    })
    .join("\n");

  const accentColor =
    state.phase.kind === "game_over"
      ? 0x10b981
      : themeId === "vintage"
        ? 0xc1272d
        : 0x38bdf8;

  // Embed 1: Players ONLY (clean & minimal)
  const playersEmbed = new EmbedBuilder()
    .setColor(accentColor)
    .setTitle(
      state.phase.kind === "game_over"
        ? "🏆 Final Standings"
        : `Round ${state.round} · ${state.rules.mode.toUpperCase()}`,
    )
    .setDescription(clipText(playerLines || "—", EMBED_DESCRIPTION_LIMIT));

  if (state.phase.kind === "game_over") {
    addPhaseField(playersEmbed, state);
  } else if (state.paused) {
    const needed = state.players.filter((p) => !p.bankrupt && !p.isBot);
    playersEmbed.setFooter({
      text: `⏸ Paused (${state.resumeConfirmations.length}/${needed.length} ready to resume)`,
    });
  } else if (state.pauseVote) {
    playersEmbed.setFooter({ text: "⏸ Pause vote in progress" });
  } else {
    const tips = getSetCompletionTips(state, currentPlayer.id);
    if (tips.length > 0) {
      playersEmbed.setFooter({
        text: clipText(
          `💡 Tip: ${currentPlayer.name} needs ${tips[0]!.missingName} (#${tips[0]!.missingPosition}) to complete ${tips[0]!.groupName}!`,
          2000,
        ),
      });
    }
  }

  // Embed 2: Board image ONLY (big & clear!)
  const boardEmbed = new EmbedBuilder()
    .setColor(accentColor)
    .setImage("attachment://board.png");

  const shouldPing =
    state.phase.kind !== "game_over" &&
    !state.paused &&
    !currentPlayer.isBot &&
    !currentPlayer.bankrupt;

  const content = formatTurnTimerContent(snapshot, nowMs, shouldPing);
  const components = buildActionRows(snapshot);
  const pngBuffer = await pngPromise;
  const file = new AttachmentBuilder(pngBuffer, { name: "board.png" });
  return {
    content,
    allowedMentions: { users: shouldPing ? [currentPlayer.id] : [] },
    embeds: [playersEmbed, boardEmbed],
    components,
    files: [file],
  };
}

/**
 * Builds the NEW separate Roll + Landed Space message (never edits the previous board message!):
 * - Embed 1: Ultra-clean inline Dice fields (Die 1 | Die 2 | optional Speed Die)
 * - Embed 2: Landing summary (with Rent & Level stars if paid) + full Board spotlight PNG
 *   highlighting the landed tile with a glowing frame, arrow, and zoomed-in deed/space card in the center.
 */
export async function buildRollLandingMessage(
  session: ActiveGameSession,
  rollEvents: readonly GameEvent[],
): Promise<RenderedMessage> {
  const snapshot = snapshotSession(session);
  const { state, themeId } = snapshot;
  const nowMs = Date.now();
  const current = getCurrentPlayer(state);
  const embeds: EmbedBuilder[] = [];

  // Embed 1: Compact inline dice readout (keeps vertical height super clean!)
  const rollEmbed = new EmbedBuilder().setColor(themeId === "vintage" ? 0xc1272d : 0x38bdf8);
  if (state.lastRoll) {
    rollEmbed.addFields(
      { name: "🎲 Die 1", value: `**${state.lastRoll.die1}**`, inline: true },
      { name: "🎲 Die 2", value: `**${state.lastRoll.die2}**`, inline: true },
    );
    if (state.lastRoll.speedDie) {
      rollEmbed.addFields({
        name: "⚡ Speed Die",
        value: `**${state.lastRoll.speedDie.toUpperCase()}**`,
        inline: true,
      });
    } else {
      rollEmbed.addFields({
        name: state.lastRoll.isDoubles ? "✨ Doubles" : "Total",
        value: `**${state.lastRoll.total}**`,
        inline: true,
      });
    }
    if (state.lastRoll.isTriple) {
      rollEmbed.setFooter({ text: "TRIPLE! Jump to any space on the board." });
    } else if (state.lastRoll.isDoubles) {
      rollEmbed.setFooter({ text: "Doubles rolled — extra turn granted!" });
    }
  } else {
    rollEmbed.setDescription(
      clipText(`${current.name} moved to **#${current.position}**.`, EMBED_DESCRIPTION_LIMIT),
    );
  }
  embeds.push(rollEmbed);

  // Determine exact space & drawn Chance card (if any) from this action's events
  const chanceEv = rollEvents.find((e) => e.type === "chance_drawn");
  const chanceCardId = chanceEv?.data?.["cardId"] as ChanceCardId | undefined;
  const chanceCard = chanceCardId ? CHANCE_CARDS[chanceCardId] : undefined;
  const chanceLine = chanceCard
    ? `❓ **Chance: ${chanceCard.title}** — ${chanceCard.description}`
    : chanceEv
      ? `❓ ${chanceEv.message}`
      : undefined;
  const rentEv = rollEvents.find((e) => e.type === "rent_paid");
  const landedPos = current.position;
  const space = getSpace(landedPos);

  // Draws synchronously from the snapshot, then awaits only the PNG encode.
  const spotlightPromise = renderBoardSpotlightPng(themeId, state, landedPos, {
    ...(chanceCardId ? { chanceCardId } : {}),
    nowMs,
  });

  // Embed 2: Clean landing header + inline Rent/Level stars (if rent paid) + spotlight board image
  const spaceColor =
    space.kind === "company"
      ? parseHexColor(PROPERTY_GROUPS[space.group].hexColor)
      : space.kind === "go"
        ? 0x10b981
        : space.kind === "casino"
          ? 0xa855f7
          : space.kind === "chance"
            ? 0xf59e0b
            : 0xf43f5e;

  const landEmbed = new EmbedBuilder()
    .setColor(spaceColor)
    .setAuthor({ name: clipText(`${current.name}'s turn`, EMBED_TITLE_LIMIT) })
    .setImage(`attachment://spotlight-${landedPos}.png`)
    .setFooter({
      text: `${getBoardTheme(themeId).displayName} Edition · Round ${state.round} · ${state.rules.mode.toUpperCase()}`,
    });

  let chanceSurfaced = false;
  if (rentEv && space.kind === "company") {
    const creditorId = rentEv.data?.["creditorId"] as string | undefined;
    const creditor = creditorId ? getPlayer(state, creditorId) : undefined;
    const grossRent = Number(rentEv.data?.["grossRent"] ?? 0);
    const taxAmount = Number(rentEv.data?.["taxAmount"] ?? 0);
    const prop = state.properties[space.position]!;
    const levelEmoji =
      space.buildCost === null
        ? PROPERTY_GROUPS[space.group].name
        : prop.buildingLevel === 5
          ? "🏨 Corporation (Lv 5)"
          : prop.buildingLevel > 0
            ? `${"🏠".repeat(prop.buildingLevel)} (Lv ${prop.buildingLevel})`
            : "Bare lot";

    landEmbed
      .setTitle(clipText(`Paid rent to ${creditor?.name ?? "owner"}!`, EMBED_TITLE_LIMIT))
      .setDescription(
        clipText(
          creditor
            ? `<@${current.id}> 🏦 → <@${creditor.id}> 👛${taxAmount > 0 ? `\n*(Bank took **${formatMoney(taxAmount)}** rent tax)*` : ""}`
            : rentEv.message,
          EMBED_DESCRIPTION_LIMIT,
        ),
      )
      .addFields(
        { name: "💵 Property Rent", value: `**${formatMoney(grossRent)}**`, inline: true },
        { name: "🏠 Rent Level", value: levelEmoji, inline: true },
      );
  } else if (space.kind === "company" && state.phase.kind === "buy_decision") {
    const group = PROPERTY_GROUPS[space.group];
    const ownedInGroup = group.positions.filter((pos) => state.properties[pos]?.ownerId === current.id).length;
    landEmbed
      .setTitle(
        clipText(`${space.name} (#${space.position}) is unowned!`, EMBED_TITLE_LIMIT),
      )
      .setDescription(
        clipText(
          `**${group.name}** (${ownedInGroup}/${group.positions.length} owned by ${current.name})`,
          EMBED_DESCRIPTION_LIMIT,
        ),
      )
      .addFields(
        { name: "💰 Price", value: `**${formatMoney(space.price)}**`, inline: true },
        { name: "🔨 Auction Start (10%)", value: `**${formatMoney(getAuctionOpeningBid(space.price, state.rules))}**`, inline: true },
        { name: "🏠 Build Cost", value: space.buildCost !== null ? `**${formatMoney(space.buildCost)}**` : "—", inline: true },
      );
  } else if (space.kind === "casino") {
    landEmbed
      .setTitle("🎰 Landed on Casino!")
      .setDescription("Pick **1–3 numbers (1–6)** and bet **$1,000** — or skip!")
      .addFields(
        { name: "🏆 Jackpot Pool", value: `**${formatMoney(state.casinoJackpot)}**`, inline: true },
        { name: "🎯 Payouts", value: "1# `6×` · 2# `3×` · 3# `2×`", inline: true },
      );
  } else if (space.kind === "tax") {
    landEmbed
      .setTitle(`💸 ${space.name}`)
      .addFields(
        { name: "Amount Paid", value: `**${formatMoney(space.amount)}**`, inline: true },
        { name: "Cash Left", value: `**${formatMoney(current.cash)}**`, inline: true },
      );
  } else if (chanceCardId) {
    chanceSurfaced = true;
    const extraEvents = rollEvents
      .filter(
        (e) =>
          e.type !== "dice_rolled" && e.type !== "player_moved" && e.type !== "chance_drawn",
      )
      .slice(-4)
      .map((e) => `• ${e.message}`);
    landEmbed
      .setTitle(
        clipText(`❓ Chance — ${chanceCard?.title ?? "Card Drawn"}`, EMBED_TITLE_LIMIT),
      )
      .setDescription(
        clipText(
          [chanceLine, ...extraEvents].filter(Boolean).join("\n") || "Resolved!",
          EMBED_DESCRIPTION_LIMIT,
        ),
      );
  } else {
    const extraEvents = rollEvents
      .filter(
        (e) =>
          e.type !== "dice_rolled" &&
          e.type !== "player_moved" &&
          (e.type !== "chance_drawn" || !chanceLine),
      )
      .slice(-3)
      .map((e) => `• ${e.message}`);
    landEmbed.setTitle(clipText(`Landed on ${space.name}!`, EMBED_TITLE_LIMIT));
    if (extraEvents.length > 0) {
      landEmbed.setDescription(clipText(extraEvents.join("\n"), EMBED_DESCRIPTION_LIMIT));
    }
  }

  // A drawn Chance card usually moves the player; always surface the card text even when
  // the destination took one of the rent/buy/casino/tax branches above.
  if (chanceCardId && chanceLine && !chanceSurfaced) {
    const existingDescription = landEmbed.data.description;
    landEmbed.setDescription(
      clipText(
        existingDescription ? `${existingDescription}\n${chanceLine}` : chanceLine,
        EMBED_DESCRIPTION_LIMIT,
      ),
    );
  }

  embeds.push(landEmbed);

  const shouldPing = !current.isBot && !current.bankrupt && state.phase.kind !== "game_over";
  const content = formatTurnTimerContent(snapshot, nowMs, shouldPing);
  const components = buildActionRows(snapshot);
  const spotlightPng = await spotlightPromise;
  return {
    content,
    allowedMentions: { users: shouldPing ? [current.id] : [] },
    embeds,
    components,
    files: [new AttachmentBuilder(spotlightPng, { name: `spotlight-${landedPos}.png` })],
  };
}

/**
 * Builds the BRAND-NEW dedicated Auction message (separate from board & roll messages!).
 * Pings the current human bidder in turn order.
 */
export function buildAuctionMessage(session: ActiveGameSession): RenderedMessage {
  const { state, id, themeId } = session;
  if (state.phase.kind !== "auction") {
    return {
      allowedMentions: { users: [] },
      embeds: [new EmbedBuilder().setColor(0x64748b).setTitle("🔨 Auction closed")],
      components: [],
    };
  }

  const auction = state.phase;
  const company = getCompany(auction.position);
  const bidderId = auction.eligibleOrder[auction.currentBidderIndex];
  const bidder = bidderId ? getPlayer(state, bidderId) : undefined;
  const leader = auction.highestBidderId ? getPlayer(state, auction.highestBidderId) : undefined;
  const queueText = auction.eligibleOrder
    .map((pid) => {
      const p = getPlayer(state, pid);
      return p ? formatPlayerMention(p) : pid;
    })
    .join(" → ");

  const deedPng = renderDeedCardPng(themeId, auction.position, state);
  const file = new AttachmentBuilder(deedPng, { name: `auction-${company.id}.png` });

  const embed = new EmbedBuilder()
    .setColor(0xf59e0b)
    .setTitle(`🔨 Auction: ${company.name} (#${company.position})`)
    .setImage(`attachment://auction-${company.id}.png`)
    .setDescription(
      clipText(
        [
          `Listed: **${formatMoney(company.price)}** · Opening: **${formatMoney(auction.openingBid)}** *(90% off)*`,
          `Current bid: **${formatMoney(auction.currentBid)}**${leader ? ` by ${formatPlayerMention(leader)}` : " *(no bids yet)*"}`,
          `Next bidder: ${bidder ? formatPlayerMention(bidder) : "**—**"} · Timeout ${relativeTimestamp(auction.deadlineMs)}`,
          `Order: ${queueText || "—"}`,
        ].join("\n"),
        EMBED_DESCRIPTION_LIMIT,
      ),
    );

  const shouldPing = Boolean(bidder && !bidder.isBot);
  return {
    content: formatAuctionTimerContent(session, Date.now(), shouldPing),
    allowedMentions: { users: shouldPing ? [bidder!.id] : [] },
    embeds: [embed],
    components: buildActionRows(session),
    files: [file],
  };
}

/** Builds a clean minimal closed-auction summary embed to replace buttons once an auction ends. */
export function buildAuctionClosedMessage(
  session: ActiveGameSession,
  position: number,
  resultText: string,
): RenderedMessage {
  const company = getCompany(position);
  return {
    content: "",
    allowedMentions: { users: [] },
    embeds: [
      new EmbedBuilder()
        .setColor(0x10b981)
        .setTitle(`🔨 Auction Ended: ${company.name} (#${company.position})`)
        .setDescription(clipText(resultText, EMBED_DESCRIPTION_LIMIT)),
    ],
    components: [],
    files: [],
  };
}

/**
 * Builds a crisp, compact new message for game events (property bought, Casino result,
 * Jail escape, debt cleared, trade resolved, surrender, etc.) so previous messages are
 * NEVER overwritten and full game history stays preserved in chat.
 */
export function buildActionNoticeMessage(
  session: ActiveGameSession,
  events: readonly GameEvent[],
  includeActionButtons = true,
): RenderedMessage {
  const { state } = session;
  const current = getCurrentPlayer(state);
  const bought = events.find((e) => e.type === "property_bought");
  const casino = events.find((e) => e.type === "casino_result");
  const bankrupt = events.find((e) => e.type === "player_bankrupt");
  const debtCleared = events.find((e) => e.type === "debt_cleared");
  const tradeDone = events.find((e) => e.type === "trade_accepted");

  let color = 0x38bdf8;
  let title = "Game Update";
  if (bought) {
    color = 0x10b981;
    title = "🏢 Property Purchased";
  } else if (casino) {
    color = 0xa855f7;
    title = "🎰 Casino Result";
  } else if (bankrupt) {
    color = 0xef4444;
    title = "💥 Player Eliminated";
  } else if (debtCleared) {
    color = 0x10b981;
    title = "✅ Debt Cleared";
  } else if (tradeDone) {
    color = 0x10b981;
    title = "🤝 Trade Completed";
  }

  const lines = events.slice(-5).map((e) => `• ${e.message}`);
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .setDescription(clipText(lines.join("\n") || "Action completed.", EMBED_DESCRIPTION_LIMIT))
    .setFooter({
      text: clipText(
        `${current.name} · Cash: ${formatMoney(current.cash)} · Round ${state.round}`,
        2000,
      ),
    });

  return {
    content: includeActionButtons ? formatTurnTimerContent(session, Date.now(), false) : "",
    allowedMentions: { users: [] },
    embeds: [embed],
    components: includeActionButtons ? buildActionRows(session) : [],
  };
}

function addPhaseField(embed: EmbedBuilder, state: GameState): void {
  const current = getCurrentPlayer(state);
  const p = state.phase;

  switch (p.kind) {
    case "pre_roll":
      embed.addFields({
        name: `Turn: ${current.name}`,
        value: `Roll the dice, build upgrades, manage mortgages, or propose a trade.`,
        inline: false,
      });
      return;
    case "jail_turn":
      embed.addFields({
        name: `🔒 ${current.name} is in Jail (attempt ${current.jailAttempts + 1}/3)`,
        value: `Roll doubles to escape free, pay **${formatMoney(state.rules.jailFine)}**, or use a Get Out of Jail Free card.`,
        inline: false,
      });
      return;
    case "buy_decision": {
      const c = getCompany(p.position);
      const openBid = getAuctionOpeningBid(c.price, state.rules);
      embed.addFields({
        name: `🏢 Buy ${c.name}?`,
        value: `Price: **${formatMoney(p.price)}** (${PROPERTY_GROUPS[c.group].name})\nDeclining starts a round-robin auction opening at **${formatMoney(openBid)}** (90% off).`,
        inline: false,
      });
      return;
    }
    case "auction": {
      const c = getCompany(p.position);
      const bidderId = p.eligibleOrder[p.currentBidderIndex];
      const bidder = bidderId ? getPlayer(state, bidderId) : undefined;
      const leader = p.highestBidderId ? getPlayer(state, p.highestBidderId) : undefined;
      const orderText = p.eligibleOrder.map((id) => getPlayer(state, id)?.name ?? id).join(" → ");
      embed.addFields({
        name: clipText(`🔨 Auction: ${c.name} (Listed ${formatMoney(c.price)})`, EMBED_TITLE_LIMIT),
        value: clipText(
          [
            `Opening: **${formatMoney(p.openingBid)}** · Current: **${formatMoney(p.currentBid)}**${leader ? ` by **${leader.name}**` : " *(no bids yet)*"}`,
            `Up next: **${bidder?.name ?? "—"}** · Timeout ${relativeTimestamp(p.deadlineMs)}`,
            `Queue: ${orderText || "—"}`,
          ].join("\n"),
          EMBED_FIELD_VALUE_LIMIT,
        ),
        inline: false,
      });
      return;
    }
    case "casino":
      embed.addFields({
        name: `🎰 Casino Mini-Game (${current.name})`,
        value: `Bet **${formatMoney(p.betAmount)}** and pick **1–3 numbers** (1–6).\n1# → **6×** · 2# → **3×** · 3# → **2×** + independent **1-in-20** jackpot (**${formatMoney(state.casinoJackpot)}**)!`,
        inline: false,
      });
      return;
    case "speed_bus_choice":
      embed.addFields({
        name: `🚌 Speed Die: BUS (${current.name})`,
        value: `Choose how far to move: **${p.die1}**, **${p.die2}**, or **${p.die1 + p.die2}**!`,
        inline: false,
      });
      return;
    case "speed_triple_choice":
      embed.addFields({
        name: `⚡ Speed Die: TRIPLE! (${current.name})`,
        value: `Jump to **any square** on the board (does not count as doubles)!`,
        inline: false,
      });
      return;
    case "debt": {
      const debtor = getPlayer(state, p.debtorId);
      const shortfall = Math.max(0, p.amountOwed - (debtor?.cash ?? 0));
      embed.addFields({
        name: `🚨 Debt Resolution: ${debtor?.name ?? "Player"}`,
        value: clipText(
          `Owes **${formatMoney(p.amountOwed)}** (${p.reason}) · Shortfall: **${formatMoney(shortfall)}** · Deadline ${relativeTimestamp(p.deadlineMs)}.`,
          EMBED_FIELD_VALUE_LIMIT,
        ),
        inline: false,
      });
      return;
    }
    case "post_roll":
      embed.addFields({
        name: `Turn: ${current.name}`,
        value: state.extraTurnGranted
          ? `Doubles rolled! Click **Roll Again (Doubles)** or manage mortgages.`
          : `Click **End Turn** when finished.`,
        inline: false,
      });
      return;
    case "game_over": {
      const ranked = state.players
        .slice()
        .sort((a, b) => {
          if (a.bankrupt !== b.bankrupt) return a.bankrupt ? 1 : -1;
          if (!a.bankrupt) return getNetWorth(b, state.properties) - getNetWorth(a, state.properties);
          return (b.eliminatedOrder ?? 0) - (a.eliminatedOrder ?? 0);
        })
        .map((pl, idx) => {
          const badge = idx === 0 ? "🥇" : idx === 1 ? "🥈" : idx === 2 ? "🥉" : `#${idx + 1}`;
          return `${badge} ${formatPlayerMention(pl)} — ${pl.bankrupt ? "Bankrupt" : `Net worth ${formatMoney(getNetWorth(pl, state.properties))}`}`;
        })
        .join("\n");
      embed.addFields({
        name: "Final Standings",
        value: clipText(ranked, EMBED_FIELD_VALUE_LIMIT),
        inline: false,
      });
      return;
    }
  }
}

export function buildActionRows(
  session: ActiveGameSession,
): Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>> {
  const { state, id } = session;
  const rows: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>> = [];

  if (state.phase.kind === "game_over") {
    return rows;
  }

  if (state.paused) {
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`mono:game:resume:${id}`)
          .setLabel("Confirm Resume")
          .setStyle(ButtonStyle.Success),
      ),
    );
    return rows;
  }

  if (state.pauseVote) {
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`mono:game:pauseyes:${id}`)
          .setLabel("Approve Pause")
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(`mono:game:pauseno:${id}`)
          .setLabel("Decline Pause")
          .setStyle(ButtonStyle.Danger),
      ),
    );
  }

  const current = getCurrentPlayer(state);

  switch (state.phase.kind) {
    case "pre_roll": {
      const upgradable = getUpgradableProperties(state, current.id);
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(`mono:game:roll:${id}`)
            .setLabel("Roll Dice")
            .setStyle(ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId(`mono:game:manage:${id}`)
            .setLabel("Build / Mortgage")
            .setStyle(ButtonStyle.Primary),
          new ButtonBuilder()
            .setCustomId(`mono:game:trade:${id}`)
            .setLabel("Trade")
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId(`mono:game:pause:${id}`)
            .setLabel("Pause")
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId(`mono:game:surrender:${id}`)
            .setLabel("Surrender")
            .setStyle(ButtonStyle.Danger),
        ),
      );
      if (upgradable.length > 0) {
        rows.push(
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
              .setCustomId(`mono:upg:open:${id}`)
              .setLabel(`Upgrade (${upgradable.length})`)
              .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
              .setCustomId(`mono:game:props_all:${id}`)
              .setLabel("Properties")
              .setStyle(ButtonStyle.Secondary),
          ),
        );
      } else {
        rows.push(
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
              .setCustomId(`mono:game:props_all:${id}`)
              .setLabel("Properties")
              .setStyle(ButtonStyle.Secondary),
          ),
        );
      }
      break;
    }

    case "jail_turn": {
      const upgradable = getUpgradableProperties(state, current.id);
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`mono:game:roll:${id}`)
          .setLabel("Roll Doubles")
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(`mono:game:jailfine:${id}`)
          .setLabel(`Pay ${formatMoney(state.rules.jailFine)}`)
          .setStyle(ButtonStyle.Success),
      );
      if (current.getOutOfJailFreeCards > 0) {
        row.addComponents(
          new ButtonBuilder()
            .setCustomId(`mono:game:jailcard:${id}`)
            .setLabel("Use Free Card")
            .setStyle(ButtonStyle.Success),
        );
      }
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`mono:game:manage:${id}`)
          .setLabel("Build / Mortgage")
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`mono:game:trade:${id}`)
          .setLabel("Trade")
          .setStyle(ButtonStyle.Secondary),
      );
      rows.push(row);
      const secondaryRow = new ActionRowBuilder<ButtonBuilder>();
      if (upgradable.length > 0) {
        secondaryRow.addComponents(
          new ButtonBuilder()
            .setCustomId(`mono:upg:open:${id}`)
            .setLabel(`Upgrade (${upgradable.length})`)
            .setStyle(ButtonStyle.Success),
        );
      }
      secondaryRow.addComponents(
        new ButtonBuilder()
          .setCustomId(`mono:game:props_all:${id}`)
          .setLabel("Properties")
          .setStyle(ButtonStyle.Secondary),
      );
      rows.push(secondaryRow);
      break;
    }

    case "buy_decision":
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(`mono:game:buy:${id}`)
            .setLabel(`Buy (${formatMoney(state.phase.price)})`)
            .setStyle(ButtonStyle.Success)
            .setDisabled(current.cash < state.phase.price),
          new ButtonBuilder()
            .setCustomId(`mono:game:decline:${id}`)
            .setLabel("Decline → Auction")
            .setStyle(ButtonStyle.Danger),
          new ButtonBuilder()
            .setCustomId(`mono:game:trade:${id}`)
            .setLabel("Trade")
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId(`mono:game:surrender:${id}`)
            .setLabel("Surrender")
            .setStyle(ButtonStyle.Secondary),
        ),
      );
      break;

    case "auction": {
      const auction = state.phase;
      const bidButtons: ButtonBuilder[] = [];
      if (!auction.hasBid) {
        bidButtons.push(
          new ButtonBuilder()
            .setCustomId(`mono:auc:open:${id}`)
            .setLabel(`Bid ${formatMoney(auction.openingBid)}`)
            .setStyle(ButtonStyle.Success),
        );
      }
      for (const inc of auction.increments) {
        bidButtons.push(
          new ButtonBuilder()
            .setCustomId(`mono:auc:inc:${inc}:${id}`)
            .setLabel(`+$${inc}`)
            .setStyle(ButtonStyle.Primary),
        );
      }
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(...bidButtons.slice(0, 5)));
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(`mono:auc:custom:${id}`)
            .setLabel("Custom Bid")
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId(`mono:auc:pass:${id}`)
            .setLabel("Pass")
            .setStyle(ButtonStyle.Danger),
        ),
      );
      break;
    }

    case "casino": {
      const picks = session.casinoPicks.get(state.phase.playerId) ?? [];
      const row1 = new ActionRowBuilder<ButtonBuilder>();
      const row2 = new ActionRowBuilder<ButtonBuilder>();
      for (let n = 1; n <= 3; n++) {
        row1.addComponents(
          new ButtonBuilder()
            .setCustomId(`mono:casino:pick:${n}:${id}`)
            .setLabel(String(n))
            .setStyle(picks.includes(n) ? ButtonStyle.Success : ButtonStyle.Secondary),
        );
      }
      for (let n = 4; n <= 6; n++) {
        row2.addComponents(
          new ButtonBuilder()
            .setCustomId(`mono:casino:pick:${n}:${id}`)
            .setLabel(String(n))
            .setStyle(picks.includes(n) ? ButtonStyle.Success : ButtonStyle.Secondary),
        );
      }
      const mult = picks.length > 0 ? `${6 / picks.length}×` : "—";
      const row3 = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`mono:casino:bet:${id}`)
          .setLabel(`Bet ${formatMoney(state.phase.betAmount)} (${mult})`)
          .setStyle(ButtonStyle.Primary)
          .setDisabled(picks.length === 0 || current.cash < state.phase.betAmount),
        new ButtonBuilder()
          .setCustomId(`mono:casino:skip:${id}`)
          .setLabel("Skip Casino")
          .setStyle(ButtonStyle.Secondary),
      );
      rows.push(row1, row2, row3);
      break;
    }

    case "speed_bus_choice":
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(`mono:bus:die1:${id}`)
            .setLabel(`Move ${state.phase.die1}`)
            .setStyle(ButtonStyle.Primary),
          new ButtonBuilder()
            .setCustomId(`mono:bus:die2:${id}`)
            .setLabel(`Move ${state.phase.die2}`)
            .setStyle(ButtonStyle.Primary),
          new ButtonBuilder()
            .setCustomId(`mono:bus:sum:${id}`)
            .setLabel(`Move ${state.phase.die1 + state.phase.die2}`)
            .setStyle(ButtonStyle.Success),
        ),
      );
      break;

    case "speed_triple_choice": {
      const firstHalf = BOARD_SPACES.slice(0, 20).map((s) => ({
        label: `#${s.position} ${s.name}`,
        value: String(s.position),
      }));
      const secondHalf = BOARD_SPACES.slice(20, 40).map((s) => ({
        label: `#${s.position} ${s.name}`,
        value: String(s.position),
      }));
      rows.push(
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(`mono:triple:a:${id}`)
            .setPlaceholder("Jump to space #0 – #19")
            .addOptions(firstHalf),
        ),
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(`mono:triple:b:${id}`)
            .setPlaceholder("Jump to space #20 – #39")
            .addOptions(secondHalf),
        ),
      );
      break;
    }

    case "debt": {
      const debtor = getPlayer(state, state.phase.debtorId);
      const canPay = (debtor?.cash ?? 0) >= state.phase.amountOwed;
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(`mono:debt:pay:${id}`)
            .setLabel(`Pay ${formatMoney(state.phase.amountOwed)}`)
            .setStyle(ButtonStyle.Success)
            .setDisabled(!canPay),
          new ButtonBuilder()
            .setCustomId(`mono:game:manage:${id}`)
            .setLabel("Sell / Mortgage")
            .setStyle(ButtonStyle.Primary),
          new ButtonBuilder()
            .setCustomId(`mono:game:trade:${id}`)
            .setLabel("Trade")
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId(`mono:game:surrender:${id}`)
            .setLabel("Surrender")
            .setStyle(ButtonStyle.Danger),
        ),
      );
      break;
    }

    case "post_roll":
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(`mono:game:end:${id}`)
            .setLabel(state.extraTurnGranted ? "Roll Again (Doubles)" : "End Turn")
            .setStyle(ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId(`mono:game:manage:${id}`)
            .setLabel("Sell / Mortgage")
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId(`mono:game:pause:${id}`)
            .setLabel("Pause")
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId(`mono:game:surrender:${id}`)
            .setLabel("Surrender")
            .setStyle(ButtonStyle.Danger),
        ),
      );
      break;
  }

  // Show pending trade offer accept/decline row if space allows (<= 5 rows)
  const pending = state.pendingTrades[0];
  if (pending && rows.length < 5) {
    const from = getPlayer(state, pending.fromPlayerId)?.name ?? "Someone";
    const to = getPlayer(state, pending.toPlayerId)?.name ?? "Someone";
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`mono:trade:accept:${pending.id}:${id}`)
          .setLabel(clipText(`Accept ${from}→${to} Trade`, BUTTON_LABEL_LIMIT))
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(`mono:trade:decline:${pending.id}:${id}`)
          .setLabel("Decline")
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(`mono:trade:cancel:${pending.id}:${id}`)
          .setLabel("Cancel")
          .setStyle(ButtonStyle.Secondary),
      ),
    );
  }

  return rows.slice(0, 5);
}

/**
 * Builds the ephemeral `/status` live view showing the board PNG + game summary,
 * with ONLY private menu buttons (Trade, Properties, Mortgage, Build / Sell).
 */
export async function buildStatusView(
  session: ActiveGameSession,
  viewerId: string,
  nowMs = Date.now(),
): Promise<RenderedMessage> {
  // One snapshot feeds both the board render and the private footer/tips/menu.
  const snapshot = snapshotSession(session);
  const { state } = snapshot;
  const full = await buildGameViewFromSnapshot(snapshot, nowMs);
  const viewer = getPlayer(state, viewerId);
  const embed = full.embeds[0]!;
  const elapsedMin = getActiveElapsedMinutes(state, nowMs);
  const salaryOn = isSalaryActive(state, nowMs);
  const taxPct = Math.round(getRentTaxRate(state.rules, elapsedMin) * 100);

  embed.setFooter({
    text: viewer
      ? `Private view · Cash ${formatMoney(viewer.cash)} · Salary ${salaryOn ? "ON" : "OFF"} · Tax ${taxPct}% · Jackpot ${formatMoney(state.casinoJackpot)}`
      : `Spectator view · Salary ${salaryOn ? "ON" : "OFF"} · Tax ${taxPct}%`,
  });

  if (viewer && !viewer.bankrupt && state.phase.kind !== "game_over") {
    const viewerTips = getSetCompletionTips(state, viewer.id);
    if (viewerTips.length > 0) {
      embed.addFields({
        name: "💡 Your Set Tips",
        value: viewerTips
          .slice(0, 3)
          .map((t) => `• ${t.message}`)
          .join("\n")
          .slice(0, 1024),
        inline: false,
      });
    }
  }

  const { id } = snapshot;
  const menuRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`mono:game:trade:${id}`)
      .setLabel("Trade")
      .setStyle(ButtonStyle.Primary)
      .setDisabled(!viewer || viewer.bankrupt),
    new ButtonBuilder()
      .setCustomId(`mono:game:props:${id}`)
      .setLabel("Properties")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`mono:game:mortmenu:${id}`)
      .setLabel("Mortgage")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!viewer || viewer.bankrupt),
    new ButtonBuilder()
      .setCustomId(`mono:game:manage:${id}`)
      .setLabel("Build / Mortgage")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!viewer || viewer.bankrupt),
  );

  return {
    allowedMentions: { users: [] },
    embeds: full.embeds,
    components: state.phase.kind === "game_over" ? [] : [menuRow],
    ...(full.files ? { files: full.files } : {}),
  };
}

export const ALL_PROPERTIES_TARGET = "__all__";

/**
 * Builds the ephemeral `/properties [player] [all]` view showing either:
 * - all 28 properties on the board (when `targetPlayerId === ALL_PROPERTIES_TARGET`), with
 *   "(unowned)" or "(owned by <player>)" directly under each dropdown option; or
 * - a grouped list of any specific player's properties (yours by default, or any opponent/bot).
 * Always includes a 1-click player switcher dropdown (with "All Properties (28)").
 * Selecting a property opens a SEPARATE full PNG deed card message (`buildPropertyDeedMessageView`).
 */
export function buildPropertiesDropdownView(
  session: ActiveGameSession,
  viewerId: string,
  targetPlayerId?: string,
): RenderedMessage {
  const { state, id } = session;
  const viewerIsPlayer = state.players.some((p) => p.id === viewerId);
  const isAll =
    targetPlayerId === ALL_PROPERTIES_TARGET || (targetPlayerId === undefined && !viewerIsPlayer);

  const buildSwitcherRow = (activeValue: string) => {
    const options: APISelectMenuOption[] = [
      {
        label: "🌐 All Properties (28)",
        description: "View every company on the board with ownership",
        value: ALL_PROPERTIES_TARGET,
        default: activeValue === ALL_PROPERTIES_TARGET,
      },
      ...state.players.map((p, idx) => {
        const count = Object.values(state.properties).filter((pr) => pr.ownerId === p.id).length;
        return {
          label: clipText(
            `${TOKEN_EMOJIS[idx % TOKEN_EMOJIS.length]} ${p.name}${p.id === viewerId ? " (You)" : ""}`,
            SELECT_OPTION_LABEL_LIMIT,
          ),
          description: clipText(
            `${count} company(s) · ${formatMoney(p.cash)}${p.bankrupt ? " · OUT" : ""}`,
            SELECT_OPTION_DESCRIPTION_LIMIT,
          ),
          value: p.id,
          default: p.id === activeValue,
        };
      }),
    ];
    return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`mono:prop:owner:${id}`)
        .setPlaceholder("Switch view: All Properties or any player...")
        .addOptions(options),
    );
  };

  if (isAll) {
    const ownedCount = COMPANY_SPACES.filter((c) => state.properties[c.position]?.ownerId !== null).length;
    const groupLines: string[] = [];
    for (const group of Object.values(PROPERTY_GROUPS)) {
      const items = group.positions.map((pos) => {
        const c = getCompany(pos);
        const prop = state.properties[pos]!;
        const owner = prop.ownerId ? getPlayer(state, prop.ownerId) : undefined;
        const ownerTag = owner ? `**${owner.name}**` : "_unowned_";
        const extra = prop.mortgaged
          ? ` · M:${prop.mortgageRoundsLeft ?? 0}r`
          : prop.buildingLevel > 0
            ? ` · ${formatLevelStars(prop.buildingLevel)}`
            : "";
        return `${c.name} (${ownerTag}${extra})`;
      });
      groupLines.push(`• **${group.name}:** ${items.join(", ")}`);
    }

    const embed = new EmbedBuilder()
      .setColor(0x10b981)
      .setTitle(`🌐 All Properties (${ownedCount}/${COMPANY_SPACES.length} owned)`)
      .setDescription(
        clipText(
          [
            ...groupLines,
            "",
            "_Select any company from the dropdowns below to open its full deed card image & rent table in a separate message._",
          ].join("\n"),
          EMBED_DESCRIPTION_LIMIT,
        ),
      );

    const formatOption = (c: CompanySpace): APISelectMenuOption => {
      const prop = state.properties[c.position]!;
      const owner = prop.ownerId ? getPlayer(state, prop.ownerId) : undefined;
      const baseDesc = owner ? `(owned by ${owner.name})` : "(unowned)";
      const extra = prop.mortgaged
        ? ` · M:${prop.mortgageRoundsLeft ?? 0}r`
        : prop.buildingLevel > 0
          ? ` · ${formatLevelStars(prop.buildingLevel)}`
          : "";
      return {
        label: clipText(
          `#${c.position} ${c.name} (${formatMoney(c.price)})`,
          SELECT_OPTION_LABEL_LIMIT,
        ),
        description: clipText(
          `${baseDesc}${extra}`,
          SELECT_OPTION_DESCRIPTION_LIMIT,
        ),
        value: String(c.position),
      };
    };

    // Split 28 companies into 2 balanced dropdowns (Discord limit: 25 options per select menu)
    const firstHalf = COMPANY_SPACES.slice(0, 14).map(formatOption);
    const secondHalf = COMPANY_SPACES.slice(14).map(formatOption);

    const rows = [
      buildSwitcherRow(ALL_PROPERTIES_TARGET),
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`mono:prop:select:a:${id}`)
          .setPlaceholder("Companies #1 – #19 (click to inspect)...")
          .addOptions(firstHalf),
      ),
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`mono:prop:select:b:${id}`)
          .setPlaceholder("Companies #21 – #39 (click to inspect)...")
          .addOptions(secondHalf),
      ),
    ];

    return { allowedMentions: { users: [] }, embeds: [embed], components: rows };
  }

  const resolvedTargetId = targetPlayerId ?? viewerId;
  const target = getPlayer(state, resolvedTargetId) ?? state.players[0]!;
  const isSelf = target.id === viewerId;
  const owned = Object.values(state.properties)
    .filter((p) => p.ownerId === target.id)
    .sort((a, b) => a.position - b.position);

  const mortgagedCount = owned.filter((p) => p.mortgaged).length;
  const netWorth = getNetWorth(target, state.properties);
  const ownedGroups = new Map<string, typeof owned>();
  for (const prop of owned) {
    const c = getCompany(prop.position);
    const list = ownedGroups.get(c.group) ?? [];
    list.push(prop);
    ownedGroups.set(c.group, list);
  }

  const groupLines: string[] = [];
  for (const [groupId, props] of ownedGroups.entries()) {
    const info = PROPERTY_GROUPS[groupId as keyof typeof PROPERTY_GROUPS];
    const isFullSet = props.length === info.positions.length;
    const itemText = props
      .map((p) => {
        const c = getCompany(p.position);
        const badge = p.mortgaged
          ? `M:${p.mortgageRoundsLeft ?? 0}r`
          : c.buildCost !== null
            ? p.buildingLevel > 0
              ? formatLevelStars(p.buildingLevel)
              : "0★"
            : "";
        return badge ? `**${c.name}** (#${c.position}, ${badge})` : `**${c.name}** (#${c.position})`;
      })
      .join(", ");
    groupLines.push(`${isFullSet ? "✅" : "•"} **${info.name}** (${props.length}/${info.positions.length}): ${itemText}`);
  }

  const summaryHeader = [
    `💵 Cash: **${formatMoney(target.cash)}** · 🧾 Net Worth: **${formatMoney(netWorth)}**`,
    `🏢 Companies: **${owned.length}** · ⚠️ Mortgaged: **${mortgagedCount}**${target.inJail ? " · 🔒 **In Jail**" : ""}${target.bankrupt ? " · **Bankrupt**" : ""}`,
  ].join("\n");

  const embed = new EmbedBuilder()
    .setColor(isSelf ? 0x38bdf8 : 0xa855f7)
    .setTitle(
      clipText(
        isSelf
          ? `🏢 Your Properties (${owned.length})`
          : `🔍 ${target.name}'s Properties (${owned.length})`,
        EMBED_TITLE_LIMIT,
      ),
    )
    .setDescription(
      clipText(
        owned.length === 0
          ? `${summaryHeader}\n\n_${isSelf ? "You don't" : `${target.name} doesn't`} own any companies yet._`
          : [
              summaryHeader,
              "",
              ...groupLines,
              "",
              "_Pick a company below to open its full deed card image & rent table in a separate message._",
            ].join("\n"),
        EMBED_DESCRIPTION_LIMIT,
      ),
    );

  const tips = getSetCompletionTips(state, target.id);
  if (tips.length > 0) {
    embed.addFields({
      name: clipText(
        isSelf ? "💡 Your Set Tips" : `💡 ${target.name} Is Close To`,
        EMBED_TITLE_LIMIT,
      ),
      value: clipText(
        tips.slice(0, 3).map((t) => `• ${t.message}`).join("\n"),
        EMBED_FIELD_VALUE_LIMIT,
      ),
      inline: false,
    });
  }

  if (owned.length > 25) {
    embed.addFields({
      name: "ℹ️ Showing First 25",
      value: clipText(
        `Only the first 25 of ${owned.length} owned companies are listed in the dropdown.`,
        EMBED_FIELD_VALUE_LIMIT,
      ),
      inline: false,
    });
  }

  const rows: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>> = [
    buildSwitcherRow(target.id),
  ];

  if (owned.length > 0) {
    rows.push(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`mono:prop:select:${id}`)
          .setPlaceholder(
            clipText(
              `Inspect one of ${isSelf ? "your" : `${target.name}'s`} deed cards...`,
              100,
            ),
          )
          .addOptions(
            owned.slice(0, 25).map((p) => {
              const c = getCompany(p.position);
              const extra = p.mortgaged
                ? ` · M:${p.mortgageRoundsLeft ?? 0}r`
                : c.buildCost !== null && p.buildingLevel > 0
                  ? ` · ${formatLevelStars(p.buildingLevel)}`
                  : "";
              return {
                label: clipText(`#${c.position} ${c.name}`, SELECT_OPTION_LABEL_LIMIT),
                description: clipText(
                  `(owned by ${target.name})${extra}`,
                  SELECT_OPTION_DESCRIPTION_LIMIT,
                ),
                value: String(p.position),
              };
            }),
          ),
      ),
    );
  }

  return { allowedMentions: { users: [] }, embeds: [embed], components: rows };
}

/**
 * Builds the SEPARATE detailed deed card message shown after selecting a property in `/properties`.
 * Includes a freshly rendered PNG deed card image, full rent table, mortgage details, profile, and action buttons.
 */
export function buildPropertyDeedMessageView(
  session: ActiveGameSession,
  playerId: string,
  position: number,
): RenderedMessage {
  const { state, id, themeId } = session;
  const company = getCompany(position);
  const group = PROPERTY_GROUPS[company.group];
  const prop = state.properties[position]!;
  const owner = prop.ownerId ? getPlayer(state, prop.ownerId) : undefined;
  const isOwner = prop.ownerId === playerId;
  const rentAssumesRoll = company.group === "industry" && !state.lastRoll;
  const liveRent = prop.mortgaged
    ? 0
    : calculateRent(position, state.properties, state.lastRoll?.total ?? 7);

  const deedBuffer = renderDeedCardPng(themeId, position, state);
  const file = new AttachmentBuilder(deedBuffer, { name: `deed-${company.id}.png` });

  const statusText = prop.mortgaged
    ? `⚠️ Mortgaged (${prop.mortgageRoundsLeft ?? 0} round(s) left before forced auction)`
    : company.buildCost !== null
      ? `${formatLevelStars(prop.buildingLevel)} ${prop.buildingLevel === 5 ? "(Corporation)" : prop.buildingLevel > 0 ? `(${prop.buildingLevel} branch${prop.buildingLevel === 1 ? "" : "es"})` : "(Bare lot)"}`
      : "Non-buildable sector";

  const embed = new EmbedBuilder()
    .setColor(parseHexColor(group.hexColor))
    .setTitle(`🏢 ${company.name} (#${company.position}) — Full Deed Card`)
    .setImage(`attachment://deed-${company.id}.png`)
    .setDescription(
      clipText(
        [
          `**Sector:** ${group.name}`,
          `**Owner:** ${owner ? owner.name : "Unowned"}`,
          `**Status:** ${statusText}`,
          `**Current Rent${rentAssumesRoll ? " (assumes roll 7)" : ""}:** ${formatMoney(liveRent)}`,
          `**Founded:** ${company.profile.founded} · **HQ:** ${company.profile.headquarters} · **Industry:** ${company.profile.sector}`,
        ].join("\n"),
        EMBED_DESCRIPTION_LIMIT,
      ),
    )
    .addFields(
      { name: "Purchase Price", value: formatMoney(company.price), inline: true },
      { name: "Mortgage (50%)", value: formatMoney(company.mortgageValue), inline: true },
      { name: "Unmortgage (60%)", value: formatMoney(getUnmortgageCost(company)), inline: true },
    );

  if (company.rentTable && company.buildCost !== null) {
    const t = company.rentTable;
    embed.addFields(
      { name: "Build Cost", value: `${formatMoney(company.buildCost)} / level`, inline: true },
      { name: "Opening Auction (10%)", value: formatMoney(getAuctionOpeningBid(company.price, state.rules)), inline: true },
      {
        name: "Full Rent Table",
        value: [
          `• Bare: **${formatMoney(t[0])}** · Full Set (2×): **${formatMoney(t[0] * 2)}**`,
          `• ★☆☆☆☆ (1 branch): **${formatMoney(t[1])}**`,
          `• ★★☆☆☆ (2 branches): **${formatMoney(t[2])}**`,
          `• ★★★☆☆ (3 branches): **${formatMoney(t[3])}**`,
          `• ★★★★☆ (4 branches): **${formatMoney(t[4])}**`,
          `• ★★★★★ (Corporation): **${formatMoney(t[5])}**`,
        ].join("\n"),
        inline: false,
      },
    );
  } else if (company.group === "finance") {
    embed.addFields({
      name: "Full Rent Table (unmortgaged Finance owned)",
      value: `1: **${formatMoney(FINANCE_RENT_BY_COUNT[1])}** · 2: **${formatMoney(FINANCE_RENT_BY_COUNT[2])}** · 3: **${formatMoney(FINANCE_RENT_BY_COUNT[3])}** · 4: **${formatMoney(FINANCE_RENT_BY_COUNT[4])}**`,
      inline: false,
    });
  } else {
    embed.addFields({
      name: "Full Rent Table (dice multiplier)",
      value: `1 unmortgaged: **${INDUSTRY_MULTIPLIER_ONE}× dice** · Both unmortgaged: **${INDUSTRY_MULTIPLIER_BOTH}× dice**`,
      inline: false,
    });
  }

  const groupTips = getSetCompletionTips(state, playerId).filter((t) => t.groupId === company.group);
  if (groupTips.length > 0) {
    embed.addFields({
      name: "💡 Tip",
      value: clipText(groupTips[0]!.message, EMBED_FIELD_VALUE_LIMIT),
      inline: false,
    });
  }

  const components: Array<ActionRowBuilder<ButtonBuilder>> = [];
  if (isOwner) {
    const buttons = new ActionRowBuilder<ButtonBuilder>();
    if (company.buildCost !== null) {
      buttons.addComponents(
        new ButtonBuilder()
          .setCustomId(`mono:prop:build:${company.position}:${id}`)
          .setLabel(`Build (${formatMoney(company.buildCost)})`)
          .setStyle(ButtonStyle.Success)
          .setDisabled(prop.mortgaged || prop.buildingLevel >= 5),
        new ButtonBuilder()
          .setCustomId(`mono:prop:sell:${company.position}:${id}`)
          .setLabel("Sell Building")
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(prop.buildingLevel === 0),
      );
    }
    if (prop.mortgaged) {
      buttons.addComponents(
        new ButtonBuilder()
          .setCustomId(`mono:prop:unmort:${company.position}:${id}`)
          .setLabel(`Unmortgage (-${formatMoney(getUnmortgageCost(company))})`)
          .setStyle(ButtonStyle.Primary),
      );
    } else {
      buttons.addComponents(
        new ButtonBuilder()
          .setCustomId(`mono:prop:mort:${company.position}:${id}`)
          .setLabel(`Mortgage (+${formatMoney(company.mortgageValue)})`)
          .setStyle(ButtonStyle.Danger),
      );
    }
    components.push(buttons);
  }

  return { allowedMentions: { users: [] }, embeds: [embed], components, files: [file] };
}

/**
 * Builds the ephemeral Upgrade menu showing one button per currently upgradable property
 * with its star level. Clicking any button immediately upgrades that property.
 */
export function buildUpgradeMenuView(
  session: ActiveGameSession,
  playerId: string,
  notice?: string,
): RenderedMessage {
  const { state, id } = session;
  const upgradable = getUpgradableProperties(state, playerId);
  const player = getPlayer(state, playerId);

  const lines: string[] = [];
  if (notice) lines.push(notice, "");

  if (upgradable.length === 0) {
    lines.push("No properties can be upgraded right now.");
    return {
      allowedMentions: { users: [] },
      embeds: [
        new EmbedBuilder()
          .setColor(0x64748b)
          .setTitle("⬆️ Upgrade Properties")
          .setDescription(clipText(lines.join("\n"), EMBED_DESCRIPTION_LIMIT)),
      ],
      components: [],
    };
  }

  lines.push(
    `Cash available: **${formatMoney(player?.cash ?? 0)}** — click a company below to upgrade immediately!`,
    "",
    ...upgradable.map(
      (u) =>
        `• **${u.name}** (${PROPERTY_GROUPS[u.group].name}): ${formatLevelStars(u.currentLevel)} → ${formatLevelStars(u.nextLevel)} — **${formatMoney(u.cost)}**`,
    ),
  );
  if (upgradable.length > 25) {
    lines.push("", `_Showing first 25 of ${upgradable.length} upgradable companies._`);
  }

  const embed = new EmbedBuilder()
    .setColor(0x10b981)
    .setTitle(`⬆️ Upgrade Properties (${upgradable.length} available)`)
    .setDescription(clipText(lines.join("\n"), EMBED_DESCRIPTION_LIMIT));

  const rows: Array<ActionRowBuilder<ButtonBuilder>> = [];
  for (let i = 0; i < Math.min(upgradable.length, 25); i += 5) {
    const slice = upgradable.slice(i, i + 5);
    const row = new ActionRowBuilder<ButtonBuilder>();
    for (const u of slice) {
      const label = clipText(
        `${u.name} ${formatLevelStars(u.currentLevel)} ($${u.cost.toLocaleString()})`,
        BUTTON_LABEL_LIMIT,
      );
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`mono:upg:do:${u.position}:${id}`)
          .setLabel(label)
          .setStyle(ButtonStyle.Success),
      );
    }
    rows.push(row);
  }

  return { allowedMentions: { users: [] }, embeds: [embed], components: rows };
}

export type PortfolioActionMode = "build" | "mortgage" | "unmortgage";

/**
 * Builds the ephemeral `/mortgage` view offering button-based Mortgage & Unmortgage actions
 * (clicking either opens one button per eligible property).
 */
export function buildMortgageMenuView(
  session: ActiveGameSession,
  playerId: string,
): RenderedMessage {
  const { state, id } = session;
  const owned = Object.values(state.properties)
    .filter((p) => p.ownerId === playerId)
    .sort((a, b) => a.position - b.position);

  if (owned.length === 0) {
    return {
      allowedMentions: { users: [] },
      embeds: [
        new EmbedBuilder()
          .setColor(0x64748b)
          .setTitle("🏦 Mortgage Manager")
          .setDescription("You don't own any companies to mortgage or unmortgage."),
      ],
      components: [],
    };
  }

  const mortgageable = getMortgageableProperties(state, playerId);
  const unmortgageable = getUnmortgageableProperties(state, playerId);
  const mortgaged = owned.filter((p) => p.mortgaged);

  const embed = new EmbedBuilder()
    .setColor(0xf59e0b)
    .setTitle("🏦 Mortgage Manager")
    .setDescription(
      clipText(
        [
          `Mortgage gives **50%** of listed price. Unmortgaging costs **60%** (50% + 10% fee).`,
          `Unredeemed mortgages expire after **${state.rules.mortgageDurationRounds} rounds** and go to forced auction.`,
          "",
          `**Active Mortgages (${mortgaged.length}):**`,
          mortgaged.length > 0
            ? mortgaged
                .map((p) => {
                  const c = getCompany(p.position);
                  return `• **${c.name}** — ${p.mortgageRoundsLeft ?? 0}r left · payoff **${formatMoney(getUnmortgageCost(c))}**`;
                })
                .join("\n")
            : "_None_",
        ].join("\n"),
        EMBED_DESCRIPTION_LIMIT,
      ),
    );

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`mono:mgr:menu:mortgage:${id}`)
      .setLabel(`Mortgage (${mortgageable.length})`)
      .setStyle(ButtonStyle.Danger)
      .setDisabled(mortgageable.length === 0),
    new ButtonBuilder()
      .setCustomId(`mono:mgr:menu:unmortgage:${id}`)
      .setLabel(`Unmortgage (${unmortgageable.length})`)
      .setStyle(ButtonStyle.Primary)
      .setDisabled(unmortgageable.length === 0),
  );

  return { allowedMentions: { users: [] }, embeds: [embed], components: [row] };
}

/**
 * Builds the ephemeral Build / Mortgage hub message with buttons for Build, Mortgage,
 * and Unmortgage. Clicking any button opens a message with one button per eligible property.
 */
export function buildManagePortfolioView(
  session: ActiveGameSession,
  playerId: string,
): RenderedMessage {
  const { state, id } = session;
  const player = getPlayer(state, playerId);
  const owned = Object.values(state.properties)
    .filter((p) => p.ownerId === playerId)
    .sort((a, b) => a.position - b.position);

  if (owned.length === 0) {
    return {
      allowedMentions: { users: [] },
      embeds: [
        new EmbedBuilder()
          .setColor(0x64748b)
          .setTitle("🏢 Build / Mortgage")
          .setDescription("You don't own any companies yet."),
      ],
      components: [],
    };
  }

  const upgradable = getUpgradableProperties(state, playerId);
  const mortgageable = getMortgageableProperties(state, playerId);
  const unmortgageable = getUnmortgageableProperties(state, playerId);

  const lines = owned.map((p) => {
    const c = getCompany(p.position);
    const status = p.mortgaged
      ? `Mortgaged (${p.mortgageRoundsLeft ?? 0}r left, unmort ${formatMoney(getUnmortgageCost(c))})`
      : p.buildingLevel === 5
        ? `Corporation (${formatLevelStars(5)})`
        : p.buildingLevel > 0
          ? `${p.buildingLevel} branch(es) (${formatLevelStars(p.buildingLevel)})`
          : "Bare";
    return `• **#${c.position} ${c.name}** — ${status}`;
  });

  const embed = new EmbedBuilder()
    .setColor(0x38bdf8)
    .setTitle("🏢 Build / Mortgage")
    .setDescription(
      clipText(
        [
          `💵 Cash: **${formatMoney(player?.cash ?? 0)}** — choose an action below to see eligible companies as buttons:`,
          "",
          ...lines,
        ].join("\n"),
        EMBED_DESCRIPTION_LIMIT,
      ),
    );

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`mono:mgr:menu:build:${id}`)
      .setLabel(`Build (${upgradable.length})`)
      .setStyle(ButtonStyle.Success)
      .setDisabled(upgradable.length === 0),
    new ButtonBuilder()
      .setCustomId(`mono:mgr:menu:mortgage:${id}`)
      .setLabel(`Mortgage (${mortgageable.length})`)
      .setStyle(ButtonStyle.Danger)
      .setDisabled(mortgageable.length === 0),
    new ButtonBuilder()
      .setCustomId(`mono:mgr:menu:unmortgage:${id}`)
      .setLabel(`Unmortgage (${unmortgageable.length})`)
      .setStyle(ButtonStyle.Primary)
      .setDisabled(unmortgageable.length === 0),
  );

  return { allowedMentions: { users: [] }, embeds: [embed], components: [row] };
}

/**
 * Builds the ephemeral per-property button message for Build, Mortgage, or Unmortgage.
 * Renders up to 20 property buttons (4 rows × 5) plus a Back button row (<= 5 rows total).
 */
export function buildPortfolioActionButtonsView(
  session: ActiveGameSession,
  playerId: string,
  mode: PortfolioActionMode,
  notice?: string,
): RenderedMessage {
  const { state, id } = session;
  const player = getPlayer(state, playerId);
  const cashLine = `Cash available: **${formatMoney(player?.cash ?? 0)}**`;
  const lines: string[] = [];
  if (notice) lines.push(notice, "");

  let title: string;
  let color: number;
  const buttons: ButtonBuilder[] = [];

  if (mode === "build") {
    const items = getUpgradableProperties(state, playerId);
    title = `⬆️ Build (${items.length} eligible)`;
    color = 0x10b981;
    if (items.length === 0) {
      lines.push("No companies can be upgraded right now.");
    } else {
      lines.push(
        `${cashLine} — click a company below to build immediately:`,
        "",
        ...items.map(
          (u) =>
            `• **${u.name}** (${PROPERTY_GROUPS[u.group].name}): ${formatLevelStars(u.currentLevel)} → ${formatLevelStars(u.nextLevel)} — **${formatMoney(u.cost)}**`,
        ),
      );
      for (const u of items.slice(0, 20)) {
        buttons.push(
          new ButtonBuilder()
            .setCustomId(`mono:mgr:do:build:${u.position}:${id}`)
            .setLabel(
              clipText(
                `${u.name} ${formatLevelStars(u.currentLevel)} (-$${u.cost.toLocaleString()})`,
                BUTTON_LABEL_LIMIT,
              ),
            )
            .setStyle(ButtonStyle.Success),
        );
      }
      if (items.length > 20) {
        lines.push("", `_Showing first 20 of ${items.length} eligible companies._`);
      }
    }
  } else if (mode === "mortgage") {
    const items = getMortgageableProperties(state, playerId);
    title = `🏦 Mortgage (${items.length} eligible)`;
    color = 0xef4444;
    if (items.length === 0) {
      lines.push("No companies can be mortgaged right now.");
    } else {
      lines.push(
        `${cashLine} — click a company below to mortgage for **50%** cash:`,
        "",
        ...items.map(
          (m) => `• **${m.name}** (${PROPERTY_GROUPS[m.group].name}) — **+${formatMoney(m.mortgageValue)}**`,
        ),
      );
      for (const m of items.slice(0, 20)) {
        buttons.push(
          new ButtonBuilder()
            .setCustomId(`mono:mgr:do:mortgage:${m.position}:${id}`)
            .setLabel(
              clipText(
                `${m.name} (+$${m.mortgageValue.toLocaleString()})`,
                BUTTON_LABEL_LIMIT,
              ),
            )
            .setStyle(ButtonStyle.Danger),
        );
      }
      if (items.length > 20) {
        lines.push("", `_Showing first 20 of ${items.length} eligible companies._`);
      }
    }
  } else {
    const items = getUnmortgageableProperties(state, playerId);
    title = `🔓 Unmortgage (${items.length} eligible)`;
    color = 0x3b82f6;
    if (items.length === 0) {
      lines.push("No mortgaged companies can be unmortgaged right now.");
    } else {
      lines.push(
        `${cashLine} — click a company below to unmortgage for **60%**:`,
        "",
        ...items.map(
          (u) =>
            `• **${u.name}** (${u.roundsLeft}r left) — **-${formatMoney(u.cost)}**${u.affordable ? "" : " *(need cash)*"}`,
        ),
      );
      for (const u of items.slice(0, 20)) {
        buttons.push(
          new ButtonBuilder()
            .setCustomId(`mono:mgr:do:unmortgage:${u.position}:${id}`)
            .setLabel(
              clipText(`${u.name} (-$${u.cost.toLocaleString()})`, BUTTON_LABEL_LIMIT),
            )
            .setStyle(ButtonStyle.Primary)
            .setDisabled(!u.affordable),
        );
      }
      if (items.length > 20) {
        lines.push("", `_Showing first 20 of ${items.length} eligible companies._`);
      }
    }
  }

  const rows: Array<ActionRowBuilder<ButtonBuilder>> = [];
  for (let i = 0; i < buttons.length; i += 5) {
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons.slice(i, i + 5)));
  }
  rows.push(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`mono:mgr:back:${id}`)
        .setLabel("← Back")
        .setStyle(ButtonStyle.Secondary),
    ),
  );

  return {
    allowedMentions: { users: [] },
    embeds: [
      new EmbedBuilder()
        .setColor(color)
        .setTitle(clipText(title, EMBED_TITLE_LIMIT))
        .setDescription(clipText(lines.join("\n"), EMBED_DESCRIPTION_LIMIT)),
    ],
    components: rows,
  };
}

/** Builds an ephemeral interactive Trade Builder view. */
export function buildTradeBuilderView(
  session: ActiveGameSession,
  draft: TradeDraft,
): RenderedMessage {
  const { state, id } = session;
  const from = getPlayer(state, draft.fromPlayerId);
  if (!from) {
    return {
      allowedMentions: { users: [] },
      embeds: [
        new EmbedBuilder()
          .setColor(0xef4444)
          .setTitle("❌ Trade Unavailable")
          .setDescription("You must be an active player in this game to trade."),
      ],
      components: [],
    };
  }
  const others = state.players.filter((p) => !p.bankrupt && p.id !== from.id);
  const partner = draft.toPlayerId ? getPlayer(state, draft.toPlayerId) : undefined;

  const balance = evaluateTradeBalance(draft.offer, draft.request, state.properties);
  const offerNames = draft.offer.properties.map((p) => getCompany(p).name).join(", ") || "none";
  const reqNames = draft.request.properties.map((p) => getCompany(p).name).join(", ") || "none";

  const descriptionLines = [
    `**Partner:** ${partner ? partner.name : "_Select a player below_"}`,
    `**You offer:** ${formatMoney(draft.offer.cash)} + [${offerNames}] (Value: ${formatMoney(balance.offerValue)})`,
    `**You request:** ${formatMoney(draft.request.cash)} + [${reqNames}] (Value: ${formatMoney(balance.requestValue)})`,
    `**Fairness:** ${balance.valid ? "✅ Balanced" : `⚠️ ${balance.reason ?? "Unbalanced"}`}`,
  ];

  const rows: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>> = [];

  if (others.length > 0) {
    const partnerOptions: APISelectMenuOption[] = others.map((p) => ({
      label: clipText(p.name, SELECT_OPTION_LABEL_LIMIT),
      description: clipText(`Cash: ${formatMoney(p.cash)}`, SELECT_OPTION_DESCRIPTION_LIMIT),
      value: p.id,
      default: p.id === draft.toPlayerId,
    }));
    rows.push(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`mono:tb:partner:${id}`)
          .setPlaceholder(
            clipText(partner ? `Partner: ${partner.name}` : "Choose trade partner...", 100),
          )
          .addOptions(partnerOptions),
      ),
    );
  }

  const myAllProps = Object.values(state.properties).filter((p) => p.ownerId === from.id);
  const myProps = myAllProps.slice(0, 25);
  if (myProps.length > 0) {
    const myOptions: APISelectMenuOption[] = myProps.map((p) => {
      const c = getCompany(p.position);
      return {
        label: clipText(c.name, SELECT_OPTION_LABEL_LIMIT),
        description: clipText(
          `${formatMoney(c.price)}${p.mortgaged ? " (Mortgaged)" : ""}`,
          SELECT_OPTION_DESCRIPTION_LIMIT,
        ),
        value: String(p.position),
        default: draft.offer.properties.includes(p.position),
      };
    });
    rows.push(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`mono:tb:offerprops:${id}`)
          .setPlaceholder("Select properties you offer")
          .setMinValues(0)
          .setMaxValues(myProps.length)
          .addOptions(myOptions),
      ),
    );
    if (myAllProps.length > 25) {
      descriptionLines.push(
        `_Showing first 25 of ${myAllProps.length} properties you own in the offer list._`,
      );
    }
  }

  if (partner) {
    const theirAllProps = Object.values(state.properties).filter((p) => p.ownerId === partner.id);
    const theirProps = theirAllProps.slice(0, 25);
    if (theirProps.length > 0) {
      const theirOptions: APISelectMenuOption[] = theirProps.map((p) => {
        const c = getCompany(p.position);
        return {
          label: clipText(c.name, SELECT_OPTION_LABEL_LIMIT),
          description: clipText(
            `${formatMoney(c.price)}${p.mortgaged ? " (Mortgaged)" : ""}`,
            SELECT_OPTION_DESCRIPTION_LIMIT,
          ),
          value: String(p.position),
          default: draft.request.properties.includes(p.position),
        };
      });
      rows.push(
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(`mono:tb:reqprops:${id}`)
            .setPlaceholder(
              clipText(`Select properties from ${partner.name}`, 100),
            )
            .setMinValues(0)
            .setMaxValues(theirProps.length)
            .addOptions(theirOptions),
        ),
      );
      if (theirAllProps.length > 25) {
        descriptionLines.push(
          `_Showing first 25 of ${theirAllProps.length} properties ${partner.name} owns in the request list._`,
        );
      }
    }
  }

  const embed = new EmbedBuilder()
    .setColor(balance.valid ? 0x10b981 : 0xf59e0b)
    .setTitle("🤝 Trade Builder")
    .setDescription(clipText(descriptionLines.join("\n"), EMBED_DESCRIPTION_LIMIT));

  rows.push(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`mono:tb:cash:${id}`)
        .setLabel("Set Cash Amounts")
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`mono:tb:send:${id}`)
        .setLabel("Send Trade Offer")
        .setStyle(ButtonStyle.Success)
        .setDisabled(!partner),
    ),
  );

  return { allowedMentions: { users: [] }, embeds: [embed], components: rows.slice(0, 5) };
}

/** Builds a company deed embed for `/monopoly company`. */
export function buildCompanyEmbed(company: CompanySpace): EmbedBuilder {
  const group = PROPERTY_GROUPS[company.group];
  const embed = new EmbedBuilder()
    .setColor(parseHexColor(group.hexColor))
    .setTitle(`${company.name} (#${company.position})`)
    .setDescription(
      `**Sector Group:** ${group.name}\n**Founded:** ${company.profile.founded} · **HQ:** ${company.profile.headquarters}\n**Industry:** ${company.profile.sector}`,
    )
    .addFields(
      { name: "Price", value: formatMoney(company.price), inline: true },
      { name: "Mortgage", value: formatMoney(company.mortgageValue), inline: true },
      { name: "Unmortgage (60%)", value: formatMoney(getUnmortgageCost(company)), inline: true },
    );

  if (company.rentTable && company.buildCost !== null) {
    embed.addFields(
      { name: "Build Cost", value: `${formatMoney(company.buildCost)} / level`, inline: true },
      { name: "Opening Auction (10%)", value: formatMoney(Math.max(1, Math.round(company.price * 0.1))), inline: true },
      {
        name: "Rent Table",
        value: [
          `Base: **${formatMoney(company.rentTable[0])}** (Full set: **${formatMoney(company.rentTable[0] * 2)}**)`,
          `1 branch: **${formatMoney(company.rentTable[1])}** · 2 branches: **${formatMoney(company.rentTable[2])}**`,
          `3 branches: **${formatMoney(company.rentTable[3])}** · 4 branches: **${formatMoney(company.rentTable[4])}**`,
          `Corporation (Lv 5): **${formatMoney(company.rentTable[5])}**`,
        ].join("\n"),
        inline: false,
      },
    );
  } else if (company.group === "finance") {
    embed.addFields({
      name: "Finance Rent (unmortgaged owned)",
      value: `1: **${formatMoney(FINANCE_RENT_BY_COUNT[1])}** · 2: **${formatMoney(FINANCE_RENT_BY_COUNT[2])}** · 3: **${formatMoney(FINANCE_RENT_BY_COUNT[3])}** · 4: **${formatMoney(FINANCE_RENT_BY_COUNT[4])}**`,
      inline: false,
    });
  } else {
    embed.addFields({
      name: "Industry Rent (dice multiplier)",
      value: `1 unmortgaged: **${INDUSTRY_MULTIPLIER_ONE}× dice**\nBoth unmortgaged: **${INDUSTRY_MULTIPLIER_BOTH}× dice**`,
      inline: false,
    });
  }

  return embed;
}

/** Builds a quick rent calculator embed for `/monopoly calc`. */
export function buildRentCalcEmbed(company: CompanySpace): EmbedBuilder {
  const group = PROPERTY_GROUPS[company.group];
  const embed = new EmbedBuilder()
    .setColor(parseHexColor(group.hexColor))
    .setTitle(`📊 Rent Calculator — ${company.name}`);

  if (company.rentTable) {
    const t = company.rentTable;
    const cost = company.buildCost ?? 0;
    embed.setDescription(
      [
        `• Bare lot: **${formatMoney(t[0])}**`,
        `• Full set (no buildings): **${formatMoney(t[0] * 2)}**`,
        `• 1 branch (+${formatMoney(cost)}): **${formatMoney(t[1])}**`,
        `• 2 branches (+${formatMoney(cost * 2)}): **${formatMoney(t[2])}**`,
        `• 3 branches (+${formatMoney(cost * 3)}): **${formatMoney(t[3])}**`,
        `• 4 branches (+${formatMoney(cost * 4)}): **${formatMoney(t[4])}**`,
        `• Corporation (+${formatMoney(cost * 5)}): **${formatMoney(t[5])}**`,
      ].join("\n"),
    );
  } else if (company.group === "finance") {
    embed.setDescription(
      ([1, 2, 3, 4] as const)
        .map((n) => `• ${n} Finance owned: **${formatMoney(FINANCE_RENT_BY_COUNT[n])}**`)
        .join("\n"),
    );
  } else {
    const rolls = [2, 5, 7, 10, 12];
    embed.setDescription(
      rolls
        .map(
          (r) =>
            `• Roll **${r}**: 1 owned = **${formatMoney(r * INDUSTRY_MULTIPLIER_ONE)}** · both = **${formatMoney(r * INDUSTRY_MULTIPLIER_BOTH)}**`,
        )
        .join("\n"),
    );
  }
  return embed;
}

/** Builds a crisp rules reference embed for `/monopoly rules`. */
export function buildRulesEmbed(topic: RuleTopicId = "overview"): EmbedBuilder {
  const content: Record<RuleTopicId, { title: string; body: string }> = {
    overview: {
      title: "Monopolymon — Overview",
      body: "40 spaces, 28 real companies across 10 industry sectors (10× money scale). Buy companies, build branches & Corporations, trade fairly, play the Casino corner, and bankrupt your opponents!\n\nUse `/mp-rules topic:<name>` for details on **auctions**, **building**, **mortgages**, **trading**, **casino**, **jail**, **economy**, **modes**, or **speed-die**.",
    },
    auctions: {
      title: "Auctions (Custom Monopolymon Rules)",
      body: "• Declining to buy starts a round-robin auction (decliner excluded by default).\n• **Opening bid: 10% of listed price** (90% off — e.g. `$600` Lidl → `$60`, `$4,000` Microsoft → `$400`).\n• Players bid **one by one** with **`+$2`**, **`+$10`**, **`+$50`**, **`+$100`** increment buttons (or Custom Bid modal).\n• 20s per bid; timeout auto-passes. If everyone passes, it remains unowned.",
    },
    building: {
      title: "Building Branches & Corporations",
      body: "• Own the full color group with **no mortgaged properties** in it.\n• Build **before rolling** — 1–4 branches, level 5 = **Corporation** (no inventory cap!).\n• Even building is ON in Classic/2v2, OFF in Speed/Showdown.\n• Sell-back: **100%** (Classic/Speed/2v2), **75%** (Showdown).",
    },
    mortgages: {
      title: "Mortgages & 7-Round Expiry",
      body: "• Receive **50%** of listed price. Sell all buildings in the group first.\n• Mortgaged properties collect **$0** and break double rent for their color group (and reduce Finance/Industry count).\n• Unmortgage for **60%** (50% + 10% fee).\n• Unredeemed after **7 rounds** → forced auction (anyone including former owner may bid).",
    },
    trading: {
      title: "Trading & Balance Rule",
      body: "• Propose trades before rolling, during buy decisions, or in debt resolution (max **3/turn**).\n• Value difference cannot exceed **50%** of the larger side (`max ≤ 2× min`).\n• Groups with buildings are locked. Mortgaged properties can only be traded between **2v2 teammates**.",
    },
    casino: {
      title: "Casino Corner (#20)",
      body: "• Bet **$1,000** and pick **1–3 numbers** (1–6).\n• Match pays `1000 × (6 / K)`: **6×** (1#), **3×** (2#), or **2×** (3#).\n• Independent **1-in-20** chance to win the entire jackpot pool (+**$500** bank-funded per bet placed).",
    },
    jail: {
      title: "Jail Rules",
      body: "• Land on Go To Jail, draw Go to Jail Chance, or roll 3 doubles in a row.\n• Escape via doubles (3 attempts, no extra turn), voluntary **$500** fine, or Get Out of Jail Free card.\n• **Jailed owners collect $0 rent** while inside Jail.",
    },
    economy: {
      title: "Dynamic Economy",
      body: "• **Classic / 2v2:** GO salary stops at **min 46**; rent tax starts at **min 61**.\n• **Speed / Showdown:** salary stops at **min 30**; rent tax starts at **min 40**.\n• Rent tax starts at **50%**, +10% every 5 min (capped at **99%**); payer still pays full rent.",
    },
    modes: {
      title: "Game Modes",
      body: "• **Classic** (2–5p, $15k, 75s turns)\n• **Speed** (2–5p, $17.5k, 45s turns, uneven build, Speed Die r8+)\n• **Showdown** (3p, $25k, pre-dealt board, unlimited build until sell, 75% sell-back, instant mortgage auction, +Field Destruction card)\n• **2v2** (4p, alternating seats, no teammate rent, unrestricted teammate trades, teammate inherits on bank debt)\n• **Custom** (9 configurable table settings)",
    },
    "speed-die": {
      title: "Speed Die (Round 8+)",
      body: "Faces: `1`, `2`, `3`, `BUS`, `BUS`, `M1`.\n• `1/2/3`: add to your roll.\n• `BUS`: choose die 1, die 2, or sum.\n• `M1`: move normally, then jump to nearest unowned (or opponent-owned) company.\n• **Triples**: jump to **any square** on the board (not doubles).",
    },
  };
  const info = content[topic];
  return new EmbedBuilder().setColor(0x10b981).setTitle(info.title).setDescription(info.body);
}

function progressBar(pct: number, blocks = 10): string {
  const filled = Math.max(0, Math.min(blocks, Math.round((pct / 100) * blocks)));
  return "▰".repeat(filled) + "▱".repeat(blocks - filled);
}

/** Builds a clean, non-cosmetic profile embed showing Level, XP, W/L, streaks, and lifetime stats. */
export function buildProfileEmbed(profile: PlayerProfile, avatarUrl?: string | null): EmbedBuilder {
  const lvl = computeLevelFromXp(profile.xp);
  const winRate =
    profile.gamesPlayed > 0 ? Math.round((profile.wins / profile.gamesPlayed) * 100) : 0;
  const unlockedCount = Object.keys(profile.unlockedAchievements).length;
  const modeSummary = [
    profile.modeWins.classic > 0 ? `Classic: **${profile.modeWins.classic}**` : "",
    profile.modeWins.speed > 0 ? `Speed: **${profile.modeWins.speed}**` : "",
    profile.modeWins.showdown > 0 ? `Showdown: **${profile.modeWins.showdown}**` : "",
    profile.modeWins.team2v2 > 0 ? `2v2: **${profile.modeWins.team2v2}**` : "",
    profile.modeWins.custom > 0 ? `Custom: **${profile.modeWins.custom}**` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const embed = new EmbedBuilder()
    .setColor(0x38bdf8)
    .setTitle(clipText(`📊 ${profile.displayName}'s Profile`, EMBED_TITLE_LIMIT))
    .setDescription(
      clipText(
        [
          `**Level ${lvl.level}** · **${profile.xp.toLocaleString()} XP** total`,
          `\`${progressBar(lvl.progressPct)}\` **${lvl.currentLevelXp.toLocaleString()} / ${lvl.nextLevelXp.toLocaleString()} XP** (${lvl.progressPct}%)`,
          `🏅 Achievements: **${unlockedCount}/${ACHIEVEMENTS.length}**`,
        ].join("\n"),
        EMBED_DESCRIPTION_LIMIT,
      ),
    )
    .addFields(
      {
        name: "Record",
        value: `**${profile.gamesPlayed}** played · **${profile.wins}W / ${profile.losses}L** (**${winRate}%**)`,
        inline: true,
      },
      {
        name: "Win Streak",
        value: `Current: **${profile.winStreak}** · Best: **${profile.bestWinStreak}**`,
        inline: true,
      },
      {
        name: "Best Net Worth",
        value: `**${formatMoney(profile.highestNetWorth)}**`,
        inline: true,
      },
      {
        name: "Board Stats",
        value: [
          `Companies bought: **${profile.propertiesBought}**`,
          `Auctions won: **${profile.auctionsWon}** (${profile.bargainAuctionsWon} bargain)`,
          `Buildings: **${profile.buildingsBuilt}** (${profile.corporationsBuilt} Corp.)`,
        ].join("\n"),
        inline: true,
      },
      {
        name: "Economy & Casino",
        value: [
          `Rent collected: **${formatMoney(profile.totalRentCollected)}**`,
          `Rent paid: **${formatMoney(profile.totalRentPaid)}**`,
          `Trades: **${profile.tradesCompleted}** · Bankruptcies: **${profile.bankruptciesInflicted}** / ${profile.timesBankrupted} self`,
          `Casino: **${profile.casinoWins}/${profile.casinoPlays}** wins (${profile.casinoJackpots} jackpot)`,
        ].join("\n"),
        inline: true,
      },
    );

  if (modeSummary) {
    embed.addFields({ name: "Wins by Mode", value: modeSummary, inline: false });
  }
  if (avatarUrl) {
    embed.setThumbnail(avatarUrl);
  }
  return embed;
}

/** Builds the `/achievements` embed listing unlocked and locked gameplay achievements. */
export function buildAchievementsEmbed(profile: PlayerProfile): EmbedBuilder {
  const unlockedCount = Object.keys(profile.unlockedAchievements).length;
  const lines = ACHIEVEMENTS.map((ach) => {
    const unlockedAt = profile.unlockedAchievements[ach.id];
    if (unlockedAt !== undefined) {
      return `✅ ${ach.emoji} **${ach.name}** *(+${ach.xpBonus} XP)* — ${ach.description} · <t:${Math.floor(unlockedAt / 1000)}:d>`;
    }
    return `🔒 ${ach.emoji} **${ach.name}** *(+${ach.xpBonus} XP)* — ${ach.description}`;
  });

  return new EmbedBuilder()
    .setColor(0xf59e0b)
    .setTitle(
      clipText(
        `🏅 ${profile.displayName}'s Achievements (${unlockedCount}/${ACHIEVEMENTS.length})`,
        EMBED_TITLE_LIMIT,
      ),
    )
    .setDescription(clipText(lines.join("\n"), EMBED_DESCRIPTION_LIMIT));
}

/** Builds the `/leaderboard` embed ranking players by XP, wins, or highest net worth. */
export function buildLeaderboardEmbed(
  profiles: PlayerProfile[],
  sort: LeaderboardSort,
): EmbedBuilder {
  const label =
    sort === "wins" ? "Most Wins" : sort === "networth" ? "Highest Net Worth" : "XP & Level";

  if (profiles.length === 0) {
    return new EmbedBuilder()
      .setColor(0x64748b)
      .setTitle(`🏆 Leaderboard — ${label}`)
      .setDescription("No completed games recorded yet. Finish a match to climb the board!");
  }

  const lines = profiles.map((p, idx) => {
    const medal = idx === 0 ? "🥇" : idx === 1 ? "🥈" : idx === 2 ? "🥉" : `#${idx + 1}`;
    const lvl = computeLevelFromXp(p.xp).level;
    const metric =
      sort === "wins"
        ? `**${p.wins}W** (${p.losses}L) · Lv ${lvl}`
        : sort === "networth"
          ? `**${formatMoney(p.highestNetWorth)}** · Lv ${lvl}`
          : `**Lv ${lvl}** (${p.xp.toLocaleString()} XP) · ${p.wins}W`;
    return `${medal} <@${p.userId}> — ${metric}`;
  });

  return new EmbedBuilder()
    .setColor(0x10b981)
    .setTitle(`🏆 Leaderboard — ${label}`)
    .setDescription(clipText(lines.join("\n"), EMBED_DESCRIPTION_LIMIT));
}

/** Builds the compact end-of-game XP & Achievements summary embed. */
export function buildGameRewardsEmbed(rewards: FinalizedPlayerReward[]): EmbedBuilder {
  const lines = rewards.map((r) => {
    const levelText =
      r.newLevel > r.previousLevel
        ? ` · 🎉 **LEVEL UP! Lv ${r.previousLevel} → Lv ${r.newLevel}**`
        : ` · Lv ${r.newLevel}`;
    const achText =
      r.unlockedAchievements.length > 0
        ? `\n  ↳ Unlocked: ${r.unlockedAchievements.map((a) => `${a.emoji} **${a.name}** (+${a.xpBonus} XP)`).join(", ")}`
        : "";
    return `${r.won ? "🏆" : "🎮"} <@${r.userId}> — **+${r.xpGained} XP**${levelText}${achText}`;
  });

  return new EmbedBuilder()
    .setColor(0x10b981)
    .setTitle("📊 XP & Achievements Earned")
    .setDescription(
      clipText(lines.join("\n") || "No human players recorded.", EMBED_DESCRIPTION_LIMIT),
    );
}
