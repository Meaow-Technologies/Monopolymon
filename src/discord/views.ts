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
  tradePhaseError,
  validateTrade,
  type ChanceCardId,
  type CompanySpace,
  type GameEvent,
  type GameState,
  type PlayerState,
  type PropertyGroupId,
  type RulesConfig,
  type TradeOffer,
  type TradeOfferSide,
} from "../engine/index.js";
import {
  getBoardTheme,
  renderBoardPngAsync,
  renderBoardSpotlightPng,
  renderDeedCardPng,
  type BoardThemeId,
} from "../render/index.js";
import { RULE_TOPICS, type RuleTopicId } from "./commands.js";
import {
  ACHIEVEMENTS,
  computeLevelFromXp,
  type FinalizedPlayerReward,
  type LeaderboardSort,
  type PlayerProfile,
} from "./profileStore.js";
import type { ActiveGameSession, LobbyState, TradeDraft, TradeOfferSnapshot } from "./types.js";

export const TOKEN_EMOJIS = ["◆", "★", "♛", "⬡", "🛡"] as const;

const EMBED_DESCRIPTION_LIMIT = 4096;
const EMBED_FIELD_VALUE_LIMIT = 1024;
const EMBED_TITLE_LIMIT = 256;
const SELECT_OPTION_LABEL_LIMIT = 100;
const SELECT_OPTION_DESCRIPTION_LIMIT = 100;
const BUTTON_LABEL_LIMIT = 80;
const ATTACHMENT_DESCRIPTION_LIMIT = 1024;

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

/** Human-readable game mode name (never the raw all-caps mode id). */
export function formatModeName(mode: string): string {
  switch (mode) {
    case "classic":
      return "Classic";
    case "speed":
      return "Speed";
    case "showdown":
      return "Showdown";
    case "team2v2":
      return "2v2 Teams";
    case "custom":
      return "Custom";
    default:
      return mode;
  }
}

function capitalizeWord(value: string): string {
  return value.length > 0 ? value[0]!.toUpperCase() + value.slice(1) : value;
}

/** Theme-derived group stripe color (keeps embeds aligned with the active board theme). */
function groupStripeColor(themeId: BoardThemeId, group: PropertyGroupId): number {
  return parseHexColor(getBoardTheme(themeId).groups[group]);
}

function themeAccentColor(themeId: BoardThemeId): number {
  return parseHexColor(getBoardTheme(themeId).palette.centerAccent);
}

function formatSeconds(seconds: number): string {
  return `${seconds} second${seconds === 1 ? "" : "s"}`;
}

function formatMinutes(minutes: number): string {
  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

function formatRounds(rounds: number): string {
  return `${rounds} round${rounds === 1 ? "" : "s"}`;
}

/** Player-facing location text used in player lists and attachment alt text. */
function formatPlayerLocation(state: GameState, player: PlayerState): string {
  if (player.bankrupt) return "Bankrupt";
  if (player.inJail) return "In jail";
  const space = getSpace(player.position);
  return `at #${space.position} ${space.name}`;
}

function ownedCompanyNames(state: GameState, playerId: string): string[] {
  return Object.values(state.properties)
    .filter((p) => p.ownerId === playerId)
    .sort((a, b) => a.position - b.position)
    .map((p) => {
      const c = getCompany(p.position);
      const badge = p.mortgaged
        ? " (mortgaged)"
        : p.buildingLevel > 0
          ? p.buildingLevel === 5
            ? " (Corporation)"
            : ` (${p.buildingLevel} branch${p.buildingLevel === 1 ? "" : "es"})`
          : "";
      return `${c.name} (#${c.position})${badge}`;
    });
}

function playerAltSummary(state: GameState, player: PlayerState): string {
  const owned = ownedCompanyNames(state, player.id);
  const flags = [
    player.isBot ? "bot" : "",
    player.team !== null ? `Team ${player.team + 1}` : "",
    player.inJail && !player.bankrupt ? "in jail" : "",
    player.bankrupt ? "bankrupt" : "",
  ]
    .filter(Boolean)
    .join(", ");
  const companiesText = owned.length > 0 ? `owns ${owned.join(", ")}` : "owns no companies";
  return `${player.name} (${formatMoney(player.cash)}) ${formatPlayerLocation(state, player)}, ${companiesText}${flags ? ` [${flags}]` : ""}`;
}

function buildBoardAltText(state: GameState): string {
  const current = getCurrentPlayer(state);
  const mode = formatModeName(state.rules.mode);
  const turn = state.phase.kind === "game_over" ? "Game over." : `${current.name}'s turn.`;
  return clipText(
    `Monopolymon board, Round ${state.round} ${mode}. ${turn} ${state.players
      .map((p) => playerAltSummary(state, p))
      .join("; ")}`,
    ATTACHMENT_DESCRIPTION_LIMIT,
  );
}

function buildDeedAltText(state: GameState, position: number, themeId: BoardThemeId): string {
  const company = getCompany(position);
  const group = PROPERTY_GROUPS[company.group];
  const prop = state.properties[position]!;
  const owner = prop.ownerId ? getPlayer(state, prop.ownerId) : undefined;
  const status = prop.mortgaged
    ? `mortgaged, ${formatRounds(prop.mortgageRoundsLeft ?? 0)} left`
    : prop.buildingLevel === 5
      ? "Corporation"
      : prop.buildingLevel > 0
        ? `${prop.buildingLevel} branch${prop.buildingLevel === 1 ? "" : "es"}`
        : "bare";
  return clipText(
    `Deed card for ${company.name} (#${company.position}), ${group.name} group, price ${formatMoney(company.price)}. Owner: ${owner ? owner.name : "unowned"}. Status: ${status}. Rent table and build cost shown on the ${getBoardTheme(themeId).displayName} deed.`,
    ATTACHMENT_DESCRIPTION_LIMIT,
  );
}

function buildAuctionAltText(state: GameState, auction: Extract<GameState["phase"], { kind: "auction" }>, themeId: BoardThemeId): string {
  const company = getCompany(auction.position);
  const leader = auction.highestBidderId ? getPlayer(state, auction.highestBidderId) : undefined;
  return clipText(
    `Auction deed for ${company.name} (#${company.position}), listed ${formatMoney(company.price)}, opening bid ${formatMoney(auction.openingBid)} (${Math.round(state.rules.auctionOpeningPriceRatio * 100)}% of list). Current bid ${formatMoney(auction.currentBid)}${leader ? ` by ${leader.name}` : " with no bids yet"}. ${getBoardTheme(themeId).displayName} deed card.`,
    ATTACHMENT_DESCRIPTION_LIMIT,
  );
}

function buildTextBoardLines(state: GameState): string[] {
  const lines: string[] = [];
  for (const group of Object.values(PROPERTY_GROUPS)) {
    const entries = group.positions.map((pos) => {
      const c = getCompany(pos);
      const prop = state.properties[pos]!;
      const owner = prop.ownerId ? getPlayer(state, prop.ownerId) : undefined;
      const badge = prop.mortgaged
        ? " (mortgaged)"
        : prop.buildingLevel === 5
          ? " (Corporation)"
          : prop.buildingLevel > 0
            ? ` (${prop.buildingLevel} branch${prop.buildingLevel === 1 ? "" : "es"})`
            : "";
      // Clip owner names so all 10 groups stay readable inside Discord's field limits.
      const ownerName = owner ? clipText(owner.name, 24) : "unowned";
      return `#${c.position} ${c.name}:${ownerName}${badge}`;
    });
    lines.push(`**${group.name}:** ${entries.join("; ")}`);
  }
  return lines;
}

/** Compact single-string text alternative for the board state. */
export function buildTextBoard(state: GameState): string {
  return buildTextBoardLines(state).join("\n") || "No companies on the board.";
}

/**
 * Packs the text board into as many <=1024-character embed fields as needed so no group is
 * ever dropped by the field limit. The first field is named "Text board".
 */
export function buildTextBoardFields(
  state: GameState,
): Array<{ name: string; value: string }> {
  const chunks: string[][] = [];
  let current: string[] = [];
  for (const line of buildTextBoardLines(state)) {
    const clippedLine = clipText(line, EMBED_FIELD_VALUE_LIMIT);
    const candidate = current.length > 0 ? `${current.join("\n")}\n${clippedLine}` : clippedLine;
    if (current.length > 0 && candidate.length > EMBED_FIELD_VALUE_LIMIT) {
      chunks.push(current);
      current = [clippedLine];
    } else {
      current.push(clippedLine);
    }
  }
  if (current.length > 0) chunks.push(current);
  if (chunks.length === 0) {
    return [{ name: "Text board", value: "No companies on the board." }];
  }
  return chunks.map((chunk, index) => ({
    name: index === 0 ? "Text board" : `Text board (${index + 1}/${chunks.length})`,
    value: clipText(chunk.join("\n"), EMBED_FIELD_VALUE_LIMIT),
  }));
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

function auctionOpeningPercent(rules: RulesConfig): number {
  return Math.round(rules.auctionOpeningPriceRatio * 100);
}

function sellBackPercent(rules: RulesConfig): number {
  return Math.round(rules.buildingSellBackRatio * 100);
}

/** One human-readable line describing the table's rules (no config-dump formatting). */
export function formatLobbyRulesLine(rules: RulesConfig): string {
  const parts = [
    formatModeName(rules.mode),
    `${formatMoney(rules.startingCash)} start`,
    `${rules.turnTimerSeconds}-second turns`,
    `auction opens at ${auctionOpeningPercent(rules)}% of list`,
  ];
  if (rules.mode === "custom") {
    const base = createRulesConfig(rules.baseMode);
    if (rules.salaryStopMinutes !== base.salaryStopMinutes) {
      parts.push(`salary stops at ${formatMinutes(rules.salaryStopMinutes)}`);
    }
    if (rules.rentTaxStartMinutes !== base.rentTaxStartMinutes) {
      parts.push(`rent tax starts at ${formatMinutes(rules.rentTaxStartMinutes)}`);
    }
    if (rules.mortgageDurationRounds !== base.mortgageDurationRounds) {
      parts.push(`mortgages expire after ${formatRounds(rules.mortgageDurationRounds)}`);
    }
    if (rules.buildingSellBackRatio !== base.buildingSellBackRatio) {
      parts.push(`sell-back ${sellBackPercent(rules)}%`);
    }
    if (rules.buildEvenly !== base.buildEvenly) {
      parts.push(rules.buildEvenly ? "even building on" : "even building off");
    }
    if (rules.oneBuildPerGroupPerTurn !== base.oneBuildPerGroupPerTurn) {
      parts.push(
        rules.oneBuildPerGroupPerTurn
          ? "one build per group per turn"
          : "unlimited builds per group per turn",
      );
    }
    if (rules.speedDieEnabled !== base.speedDieEnabled) {
      parts.push(rules.speedDieEnabled ? "Speed Die on" : "Speed Die off");
    }
  }
  return parts.join(" · ");
}

function lobbyStatusLine(lobby: LobbyState, rules: RulesConfig): string {
  const count = lobby.players.length;
  const needed = Math.max(0, rules.minPlayers - count);
  if (needed > 0) {
    return `**Players ${count} of ${rules.maxPlayers}** — need ${needed} more to start, or add a bot.`;
  }
  if (count >= rules.maxPlayers) {
    return `**Players ${count} of ${rules.maxPlayers}** — full and ready when the host starts.`;
  }
  return `**Players ${count} of ${rules.maxPlayers}** — ready when the host starts.`;
}

/** Builds a polished ephemeral rules summary for the lobby (derived from RulesConfig). */
export function buildLobbyRulesView(lobby: LobbyState): RenderedMessage {
  const rules = createRulesConfig(lobby.mode, lobby.customRules);
  const lines = [
    `Start **${formatMoney(rules.startingCash)}** · **${rules.turnTimerSeconds}-second turns** · auction opens at **${auctionOpeningPercent(rules)}%** of list price`,
    `Salary stops at **minute ${rules.salaryStopMinutes}** · rent tax starts at **minute ${rules.rentTaxStartMinutes}**`,
    `Mortgages expire after **${formatRounds(rules.mortgageDurationRounds)}** · sell-back **${sellBackPercent(rules)}%**`,
    `Even building **${rules.buildEvenly ? "on" : "off"}** · **${rules.oneBuildPerGroupPerTurn ? "1 build per group per turn" : "unlimited builds per group per turn"}** · Speed Die **${rules.speedDieEnabled ? `on from round ${rules.speedDieJoinRound}` : "off"}**`,
  ];
  if (rules.teamMode) lines.push("Teams are rebalanced to 2–2 at start.");
  if (rules.auctionOwnMortgage) {
    lines.push("Mortgaging your own company sends it straight to auction (Showdown).");
  }
  if (rules.fieldDestructionCard) lines.push("The Field Destruction Chance card is in the deck.");
  if (rules.dealBoardAtStart) lines.push("All 28 companies are dealt out before round 1.");
  lines.push("", "Full reference: `/mp-rules`");
  return {
    allowedMentions: { users: [] },
    embeds: [
      new EmbedBuilder()
        .setColor(0x10b981)
        .setTitle(`${formatModeName(rules.mode)} table rules`)
        .setDescription(clipText(lines.join("\n"), EMBED_DESCRIPTION_LIMIT)),
    ],
    components: [],
  };
}

/** Builds the interactive lobby message before a game starts. */
export function buildLobbyView(lobby: LobbyState, themeId: BoardThemeId): RenderedMessage {
  const rules = createRulesConfig(lobby.mode, lobby.customRules);
  const canStart =
    lobby.players.length >= rules.minPlayers && lobby.players.length <= rules.maxPlayers;
  const hostName = lobby.players.find((p) => p.id === lobby.hostId)?.name ?? "the host";

  const playerLines = lobby.players.map((p, i) => {
    const icon = TOKEN_EMOJIS[i % TOKEN_EMOJIS.length]!;
    const botTag = p.isBot
      ? ` · ${capitalizeWord(p.botDifficulty ?? "normal")} bot`
      : "";
    const teamTag = rules.teamMode ? ` · Team ${(p.team ?? i % 2) + 1}` : "";
    const hostTag = p.id === lobby.hostId ? " 👑" : "";
    return `${icon} ${formatPlayerMention(p)}${hostTag}${botTag}${teamTag}`;
  });

  const status = lobbyStatusLine(lobby, rules);
  const descriptionLines = [
    status,
    playerLines.length > 0 ? playerLines.join("\n") : "_Waiting for players — click Join._",
    "",
    formatLobbyRulesLine(rules),
  ];
  if (rules.teamMode) descriptionLines.push("Teams are rebalanced to 2–2 at start.");
  descriptionLines.push(`Host: **${hostName}**`);

  const footer = canStart
    ? `Ready when ${hostName} starts the game.`
    : `Start unlocks at ${rules.minPlayers} players — ${Math.max(0, rules.minPlayers - lobby.players.length)} more needed.`;

  const embed = new EmbedBuilder()
    .setColor(themeId === "vintage" ? 0xc1272d : 0x10b981)
    .setTitle(`🎲 Monopolymon Lobby · ${formatModeName(rules.mode)}`)
    .setDescription(clipText(descriptionLines.join("\n"), EMBED_DESCRIPTION_LIMIT))
    .setFooter({ text: clipText(footer, 2048) });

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
      .setCustomId(`mono:lobby:rules:${lobby.id}`)
      .setLabel("Rules")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`mono:lobby:start:${lobby.id}`)
      .setLabel("Start Game")
      .setStyle(ButtonStyle.Success)
      .setDisabled(!canStart),
  );

  const row2Buttons: ButtonBuilder[] = [
    new ButtonBuilder()
      .setCustomId(`mono:lobby:addbot:${lobby.id}`)
      .setLabel("Add Bot")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(lobby.players.length >= rules.maxPlayers),
    new ButtonBuilder()
      .setCustomId(`mono:lobby:rmbot:${lobby.id}`)
      .setLabel("Remove Bot")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!lobby.players.some((p) => p.isBot)),
  ];
  if (lobby.mode === "custom") {
    row2Buttons.push(
      new ButtonBuilder()
        .setCustomId(`mono:lobby:custom:${lobby.id}`)
        .setLabel("Configure Rules")
        .setStyle(ButtonStyle.Primary),
    );
  }
  if (rules.teamMode) {
    row2Buttons.push(
      new ButtonBuilder()
        .setCustomId(`mono:lobby:team:${lobby.id}`)
        .setLabel("Switch Team")
        .setStyle(ButtonStyle.Primary),
    );
  }
  row2Buttons.push(
    new ButtonBuilder()
      .setCustomId(`mono:lobby:cancel:${lobby.id}`)
      .setLabel("Cancel lobby")
      .setStyle(ButtonStyle.Danger),
  );

  const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(...row2Buttons.slice(0, 5));
  return { allowedMentions: { users: [] }, embeds: [embed], components: [row1, row2] };
}

export type CustomRulesPage = "money" | "building";

function rangeOptions(min: number, max: number, step: number): number[] {
  const values: number[] = [];
  for (let value = min; value <= max; value += step) values.push(value);
  return values;
}

function withCurrentValue(values: number[], current: number, min: number, max: number): number[] {
  const set = new Set(values);
  if (current >= min && current <= max) set.add(current);
  return [...set].sort((a, b) => a - b);
}

const CUSTOM_CASH_OPTIONS = rangeOptions(5000, 50000, 2500);
const CUSTOM_TIMER_OPTIONS = rangeOptions(30, 120, 15);
const CUSTOM_MORTGAGE_OPTIONS = rangeOptions(3, 15, 1);

function customRulesSelect(
  lobbyId: string,
  field: string,
  placeholder: string,
  options: Array<{ label: string; value: string; default?: boolean }>,
): ActionRowBuilder<StringSelectMenuBuilder> {
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`mono:crules:${field}:${lobbyId}`)
      .setPlaceholder(clipText(placeholder, 100))
      .addOptions(
        options.slice(0, 25).map((o) => ({
          label: clipText(o.label, SELECT_OPTION_LABEL_LIMIT),
          value: o.value,
          ...(o.default ? { default: true } : {}),
        })),
      ),
  );
}

/**
 * Host-only ephemeral structured settings panel for Custom lobbies.
 * Selects/buttons only (no free-text modal), current values shown, changes apply immediately.
 */
export function buildCustomRulesPanel(
  lobby: LobbyState,
  page: CustomRulesPage = "money",
  notice?: string,
): RenderedMessage {
  const r = createRulesConfig("custom", lobby.customRules);
  const hostName = lobby.players.find((p) => p.id === lobby.hostId)?.name ?? "the host";
  const components: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>> = [];
  const lines: string[] = [];
  if (notice) lines.push(notice, "");

  if (page === "money") {
    lines.push(`**Starting cash:** ${formatMoney(r.startingCash)}`);
    lines.push(`**Turn timer:** ${formatSeconds(r.turnTimerSeconds)}`);
    lines.push(`**Salary stops at:** minute ${r.salaryStopMinutes}`);
    lines.push(`**Rent tax starts at:** minute ${r.rentTaxStartMinutes}`);
    lines.push("", "Pick a value below — changes apply to the lobby immediately.");

    components.push(
      customRulesSelect(
        lobby.id,
        "cash",
        `Starting cash: ${formatMoney(r.startingCash)}`,
        CUSTOM_CASH_OPTIONS.map((n) => ({
          label: formatMoney(n),
          value: String(n),
          default: n === r.startingCash,
        })),
      ),
      customRulesSelect(
        lobby.id,
        "timer",
        `Turn timer: ${formatSeconds(r.turnTimerSeconds)}`,
        CUSTOM_TIMER_OPTIONS.map((n) => ({
          label: formatSeconds(n),
          value: String(n),
          default: n === r.turnTimerSeconds,
        })),
      ),
      customRulesSelect(
        lobby.id,
        "salary",
        `Salary stops at: ${formatMinutes(r.salaryStopMinutes)}`,
        withCurrentValue(rangeOptions(10, 120, 10), r.salaryStopMinutes, 10, 120).map((n) => ({
          label: formatMinutes(n),
          value: String(n),
          default: n === r.salaryStopMinutes,
        })),
      ),
      customRulesSelect(
        lobby.id,
        "tax",
        `Rent tax starts at: ${formatMinutes(r.rentTaxStartMinutes)}`,
        withCurrentValue(rangeOptions(10, 150, 10), r.rentTaxStartMinutes, 10, 150).map((n) => ({
          label: formatMinutes(n),
          value: String(n),
          default: n === r.rentTaxStartMinutes,
        })),
      ),
    );
  } else {
    lines.push(`**Sell-back:** ${sellBackPercent(r)}% of build cost`);
    lines.push(`**Mortgages expire after:** ${formatRounds(r.mortgageDurationRounds)}`);
    lines.push(`**Speed Die:** ${r.speedDieEnabled ? `on from round ${r.speedDieJoinRound}` : "off"}`);
    lines.push(`**Even building:** ${r.buildEvenly ? "on" : "off"}`);
    lines.push(`**Build limit:** ${r.oneBuildPerGroupPerTurn ? "1 build per group per turn" : "unlimited builds per group per turn"}`);
    lines.push("", "Pick a value or toggle below — changes apply to the lobby immediately.");

    components.push(
      customRulesSelect(
        lobby.id,
        "sellback",
        `Sell-back: ${sellBackPercent(r)}%`,
        [0.5, 0.75, 1].map((ratio) => ({
          label: `${Math.round(ratio * 100)}% of build cost`,
          value: String(ratio),
          default: ratio === r.buildingSellBackRatio,
        })),
      ),
      customRulesSelect(
        lobby.id,
        "mortgage",
        `Mortgages expire after: ${formatRounds(r.mortgageDurationRounds)}`,
        CUSTOM_MORTGAGE_OPTIONS.map((n) => ({
          label: formatRounds(n),
          value: String(n),
          default: n === r.mortgageDurationRounds,
        })),
      ),
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`mono:crules:toggle:speed:${lobby.id}`)
          .setLabel(`Speed Die: ${r.speedDieEnabled ? "On" : "Off"}`)
          .setStyle(r.speedDieEnabled ? ButtonStyle.Primary : ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`mono:crules:toggle:even:${lobby.id}`)
          .setLabel(`Even build: ${r.buildEvenly ? "On" : "Off"}`)
          .setStyle(r.buildEvenly ? ButtonStyle.Primary : ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`mono:crules:toggle:one:${lobby.id}`)
          .setLabel(`One build/group: ${r.oneBuildPerGroupPerTurn ? "On" : "Off"}`)
          .setStyle(r.oneBuildPerGroupPerTurn ? ButtonStyle.Primary : ButtonStyle.Secondary),
      ),
    );
  }

  const nav = new ActionRowBuilder<ButtonBuilder>().addComponents(
    page === "money"
      ? new ButtonBuilder()
          .setCustomId(`mono:crules:page:building:${lobby.id}`)
          .setLabel("Next: Building & rounds")
          .setStyle(ButtonStyle.Secondary)
      : new ButtonBuilder()
          .setCustomId(`mono:crules:page:money:${lobby.id}`)
          .setLabel("← Back")
          .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`mono:crules:close:${lobby.id}`)
      .setLabel("Close")
      .setStyle(ButtonStyle.Secondary),
  );
  components.push(nav);

  return {
    allowedMentions: { users: [] },
    embeds: [
      new EmbedBuilder()
        .setColor(0x10b981)
        .setTitle(
          `Custom rules · ${page === "money" ? "Money & time" : "Building & rounds"}`,
        )
        .setDescription(clipText(lines.join("\n"), EMBED_DESCRIPTION_LIMIT))
        .setFooter({ text: `Host only (${hostName}) · Changes apply immediately` }),
    ],
    components: components.slice(0, 5),
  };
}

/**
 * Legacy Custom Rules modal, kept for compatibility and fixed to satisfy Discord's
 * 45-character title/label limits. The structured `buildCustomRulesPanel` is the primary UI.
 */
export function buildCustomRulesModal(lobby: LobbyState): ModalBuilder {
  const r = createRulesConfig("custom", lobby.customRules);
  return new ModalBuilder()
    .setCustomId(`mono:modal:custom:${lobby.id}`)
    .setTitle("Custom table rules")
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
          .setLabel("Salary stop, tax start in minutes")
          .setStyle(TextInputStyle.Short)
          .setValue(`${r.salaryStopMinutes},${r.rentTaxStartMinutes}`)
          .setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("toggles")
          .setLabel("speedDie, evenBuild, onePerTurn (y/n)")
          .setStyle(TextInputStyle.Short)
          .setValue(
            `${r.speedDieEnabled ? "y" : "n"},${r.buildEvenly ? "y" : "n"},${r.oneBuildPerGroupPerTurn ? "y" : "n"}`,
          )
          .setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("sellBackAndMortgage")
          .setLabel("Sell-back %, mortgage rounds")
          .setStyle(TextInputStyle.Short)
          .setValue(`${sellBackPercent(r)},${r.mortgageDurationRounds}`)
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

function formatTimerSuffix(
  remainingSec: number,
  totalSec: number,
  lowThreshold: number,
): string {
  const icon = remainingSec <= lowThreshold ? "⚠️" : "⏱";
  return `${icon} **${remainingSec}s** \`${timerBar(remainingSec, totalSec)}\``;
}

function nextAuctionMinimum(auction: Extract<GameState["phase"], { kind: "auction" }>): number {
  const minInc = auction.increments.length > 0 ? Math.min(...auction.increments) : 1;
  return auction.hasBid ? auction.currentBid + minInc : auction.openingBid;
}

/**
 * Phase-specific guidance line with consequences and a single timer representation
 * (numeric seconds + 8-block bar). No native relative timestamp is repeated here.
 */
function formatPhasePrompt(
  session: ActiveGameSession,
  target: PlayerState,
  label: string,
  nowMs: number,
): string {
  const { state } = session;
  const p = state.phase;
  let prompt: string;

  switch (p.kind) {
    case "pre_roll":
      prompt = `${label} — your turn. Roll to move, or manage/trade first. Auto-rolls at 0.`;
      break;
    case "jail_turn":
      prompt = `${label} — in Jail (attempt ${target.jailAttempts + 1}/3). Roll doubles, pay ${formatMoney(state.rules.jailFine)}, or use a free card. Auto-rolls at 0.`;
      break;
    case "buy_decision": {
      const company = getCompany(p.position);
      const opening = getAuctionOpeningBid(company.price, state.rules);
      prompt = `${label} — buy ${company.name} for ${formatMoney(p.price)}, or decline → auction (opens at ${formatMoney(opening)}). Auto-declines at 0.`;
      break;
    }
    case "auction": {
      const company = getCompany(p.position);
      prompt = auctionPromptText(company.name, p).replace("{label}", label);
      break;
    }
    case "casino": {
      const picks = session.casinoPicks.get(p.playerId) ?? [];
      prompt = `${label} — pick 1–3 numbers for a ${formatMoney(p.betAmount)} bet, or skip. Selected: ${picks.length > 0 ? picks.join(", ") : "none"}. Auto-skips at 0.`;
      break;
    }
    case "speed_bus_choice": {
      const sum = p.die1 + p.die2;
      prompt = `${label} — BUS! Move ${p.die1}, ${p.die2}, or ${sum}. Auto-moves ${sum} at 0.`;
      break;
    }
    case "speed_triple_choice":
      prompt = `${label} — Triple! Jump to any space (no extra turn). Auto-jumps to GO at 0.`;
      break;
    case "debt": {
      const debtor = getPlayer(state, p.debtorId) ?? target;
      const shortfall = Math.max(0, p.amountOwed - debtor.cash);
      prompt =
        shortfall > 0
          ? `${label} — owe ${formatMoney(p.amountOwed)} (${p.reason}). Short ${formatMoney(shortfall)} — sell branches or mortgage companies. Auto-bankrupt at 0.`
          : `${label} — pay ${formatMoney(p.amountOwed)} (${p.reason}). Auto-pays at 0.`;
      break;
    }
    case "post_roll":
      prompt = state.extraTurnGranted
        ? `${label} — roll again, or End Turn when done. Auto-ends at 0.`
        : `${label} — End Turn when you're done. Auto-ends at 0.`;
      break;
    default:
      prompt = `${label} — your turn.`;
  }

  if (target.consecutiveTimeouts > 0) {
    prompt += ` Missed turns: ${target.consecutiveTimeouts}/${state.rules.maxConsecutiveTimeouts}.`;
  }
  return prompt;
}

function auctionPromptText(
  companyName: string,
  auction: Extract<GameState["phase"], { kind: "auction" }>,
): string {
  if (!auction.hasBid) {
    return `🔨 {label} — bid on **${companyName}** · opening bid ${formatMoney(auction.openingBid)} · Auto-passes at 0.`;
  }
  return `🔨 {label} — bid on **${companyName}** · current ${formatMoney(auction.currentBid)} · minimum ${formatMoney(nextAuctionMinimum(auction))} · Auto-passes at 0.`;
}

/**
 * Formats the live phase prompt + countdown line shown in message `content`.
 * Updated every 4s with lightweight content-only edits (never re-uploads PNGs or re-pings).
 */
export function formatTurnTimerContent(
  session: ActiveGameSession,
  nowMs: number,
  includePing = false,
): string {
  const { state } = session;
  if (state.phase.kind === "game_over") return "🎉 **Game over!** Final standings below.";
  if (state.paused) return "⏸ **Game paused** — Confirm Resume when everyone is ready.";

  if (state.pauseVote) {
    const totalSec = state.rules.pauseVoteTimerSeconds;
    const deadlineMs = state.pauseVote.deadlineMs;
    const remainingSec = Math.max(0, Math.ceil((deadlineMs - nowMs) / 1000));
    const requester = getPlayer(state, state.pauseVote.requestedBy);
    return `⏸ **Pause vote** (requested by ${requester?.name ?? "a player"}) — approve to pause, decline to keep playing. Declines at 0. · ${formatTimerSuffix(remainingSec, totalSec, 8)}`;
  }

  const p = state.phase;
  if (p.kind === "auction") return formatAuctionTimerContent(session, nowMs, includePing);

  const target =
    p.kind === "debt"
      ? getPlayer(state, p.debtorId) ?? getCurrentPlayer(state)
      : getCurrentPlayer(state);
  const label = includePing && !target.isBot ? `<@${target.id}>` : `**${target.name}**`;
  if (target.isBot) return `${label}'s turn.`;

  const isDebt = p.kind === "debt";
  const totalSec = isDebt ? state.rules.debtTimerSeconds : state.rules.turnTimerSeconds;
  const deadlineMs =
    isDebt && p.deadlineMs !== null
      ? p.deadlineMs
      : state.turnStartedAtMs + state.rules.turnTimerSeconds * 1000;
  const remainingSec = Math.max(0, Math.ceil((deadlineMs - nowMs) / 1000));
  const prompt = formatPhasePrompt(session, target, label, nowMs);
  return `${prompt} · ${formatTimerSuffix(remainingSec, totalSec, 15)}`;
}

/** Formats the live auction bidder prompt + countdown line (updated every 4s). */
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
  const prompt = auctionPromptText(company.name, auction).replace("{label}", label);
  return `${prompt} · ${formatTimerSuffix(remainingSec, totalSec, 8)}`;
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
        p.isBot ? "Bot" : "",
        p.team !== null ? `Team ${p.team + 1}` : "",
        p.bankrupt ? "Bankrupt" : "",
      ]
        .filter(Boolean)
        .join(" · ");
      const name = active
        ? `**▶** ${formatPlayerMention(p)}`
        : p.bankrupt
          ? `~~${formatPlayerMention(p)}~~`
          : formatPlayerMention(p);
      const location = formatPlayerLocation(state, p);
      const companyWord = count === 1 ? "company" : "companies";
      return `${icon} ${name} — **${formatMoney(p.cash)}** · ${count} ${companyWord} · ${location}${flags ? ` · ${flags}` : ""}`;
    })
    .join("\n");

  const accentColor =
    state.phase.kind === "game_over"
      ? themeAccentColor(themeId)
      : themeAccentColor(themeId);

  // Embed 1: Players ONLY (clean & minimal)
  const playersEmbed = new EmbedBuilder()
    .setColor(accentColor)
    .setTitle(
      state.phase.kind === "game_over"
        ? "🏆 Final standings"
        : `Round ${state.round} · ${formatModeName(state.rules.mode)}`,
    )
    .setDescription(clipText(playerLines || "—", EMBED_DESCRIPTION_LIMIT));

  if (state.phase.kind === "game_over") {
    addPhaseField(playersEmbed, state);
    playersEmbed.setFooter({ text: "Rematch: /mp-create · Track your stats: /mp-profile" });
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
  const file = new AttachmentBuilder(pngBuffer, {
    name: "board.png",
    description: buildBoardAltText(state),
  });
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
/**
 * Picks the spotlight origin/frame for a landing. If a Chance card moved the player, the
 * Chance tile where it was drawn stays in the centre (so the image shows the card) and the
 * frame/arrow point at the resolved destination. Otherwise the landing tile is the target.
 */
export function resolveSpotlightTarget(
  rollEvents: readonly GameEvent[],
  landedPos: number,
): { position: number; destinationPosition?: number } {
  const chanceEv = rollEvents.find((e) => e.type === "chance_drawn");
  const originRaw = chanceEv?.data?.["position"];
  if (
    typeof originRaw === "number" &&
    Number.isInteger(originRaw) &&
    originRaw >= 0 &&
    originRaw < BOARD_SPACES.length &&
    originRaw !== landedPos &&
    BOARD_SPACES[originRaw]?.kind === "chance"
  ) {
    return { position: originRaw, destinationPosition: landedPos };
  }
  return { position: landedPos };
}

export async function buildRollLandingMessage(
  session: ActiveGameSession,
  rollEvents: readonly GameEvent[],
): Promise<RenderedMessage> {
  const snapshot = snapshotSession(session);
  const { state, themeId } = snapshot;
  const nowMs = Date.now();
  const current = getCurrentPlayer(state);
  const roll = state.lastRoll;
  const rollLine = roll
    ? `🎲 ${roll.die1} + ${roll.die2}${roll.speedDie ? ` + ⚡${roll.speedDie.toUpperCase()}` : ""} = **${roll.total}**${
        roll.isTriple
          ? " · Triple — jump to any space"
          : roll.isDoubles
            ? " · Doubles — extra turn"
            : ""
      }`
    : `${current.name} moved to **#${current.position}**.`;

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
  const spotlightTarget = resolveSpotlightTarget(rollEvents, landedPos);
  const spotlightPromise = renderBoardSpotlightPng(themeId, state, spotlightTarget.position, {
    ...(chanceCardId ? { chanceCardId } : {}),
    ...(spotlightTarget.destinationPosition !== undefined
      ? { destinationPosition: spotlightTarget.destinationPosition }
      : {}),
    nowMs,
  });

  // One landing embed: roll line + landing facts + spotlight image.
  const spaceColor =
    space.kind === "company"
      ? groupStripeColor(themeId, space.group)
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
      text: `${getBoardTheme(themeId).displayName} board · Round ${state.round} · ${formatModeName(state.rules.mode)}`,
    });

  let chanceSurfaced = false;
  let outcomeSummary = "";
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
          ? "Corporation (Level 5)"
          : prop.buildingLevel > 0
            ? `${prop.buildingLevel} branch${prop.buildingLevel === 1 ? "" : "es"} (Level ${prop.buildingLevel})`
            : "Bare";
    outcomeSummary = `paid ${formatMoney(grossRent)} rent to ${creditor?.name ?? "the owner"}`;

    landEmbed
      .setTitle(clipText(`Paid rent to ${creditor?.name ?? "owner"}!`, EMBED_TITLE_LIMIT))
      .setDescription(
        clipText(
          creditor
            ? `**${current.name}** paid **${creditor.name}**${taxAmount > 0 ? `\n*(Bank took **${formatMoney(taxAmount)}** rent tax)*` : ""}`
            : rentEv.message,
          EMBED_DESCRIPTION_LIMIT,
        ),
      )
      .addFields(
        { name: "Rent", value: `**${formatMoney(grossRent)}**`, inline: true },
        { name: "Rent level", value: levelEmoji, inline: true },
      );
  } else if (space.kind === "company" && state.phase.kind === "buy_decision") {
    const group = PROPERTY_GROUPS[space.group];
    const ownedInGroup = group.positions.filter((pos) => state.properties[pos]?.ownerId === current.id).length;
    outcomeSummary = `can buy for ${formatMoney(space.price)} or send to auction`;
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
        { name: "Price", value: `**${formatMoney(space.price)}**`, inline: true },
        {
          name: `Auction opening (${auctionOpeningPercent(state.rules)}%)`,
          value: `**${formatMoney(getAuctionOpeningBid(space.price, state.rules))}**`,
          inline: true,
        },
        {
          name: "Build cost",
          value: space.buildCost !== null ? `**${formatMoney(space.buildCost)}**` : "—",
          inline: true,
        },
      );
  } else if (space.kind === "casino") {
    outcomeSummary = "can play the Casino or skip";
    landEmbed
      .setTitle("🎰 Landed on Casino!")
      .setDescription(
        `Pick **1–3 numbers (1–6)** and bet **${formatMoney(state.rules.casinoBetAmount)}** — or skip!`,
      )
      .addFields(
        { name: "Jackpot pool", value: `**${formatMoney(state.casinoJackpot)}**`, inline: true },
        { name: "Payouts", value: "1 pick `6×` · 2 picks `3×` · 3 picks `2×`", inline: true },
      );
  } else if (space.kind === "tax") {
    const debt =
      state.phase.kind === "debt" && state.phase.debtorId === current.id
        ? state.phase
        : undefined;
    if (debt || rollEvents.some((e) => e.type === "debt_opened")) {
      const openedEv = rollEvents.find((e) => e.type === "debt_opened");
      const owed =
        debt?.amountOwed ??
        (openedEv?.data?.["amountOwed"] as number | undefined) ??
        space.amount;
      const shortfall = Math.max(0, owed - current.cash);
      const deadlineMs =
        debt?.deadlineMs ??
        (current.cash < owed ? nowMs + state.rules.debtTimerSeconds * 1000 : null);
      outcomeSummary = `could not pay ${formatMoney(owed)} yet; debt resolution opened`;
      landEmbed
        .setTitle(`💸 ${space.name} — not paid yet`)
        .setDescription(
          clipText(
            `You owe **${formatMoney(owed)}** and are short **${formatMoney(shortfall)}**. Sell branches or mortgage companies from **Manage** to raise cash, then pay the debt from the prompt.`,
            EMBED_DESCRIPTION_LIMIT,
          ),
        )
        .addFields(
          { name: "Owed", value: `**${formatMoney(owed)}**`, inline: true },
          { name: "Shortfall", value: `**${formatMoney(shortfall)}**`, inline: true },
          {
            name: "Deadline",
            value: deadlineMs ? relativeTimestamp(deadlineMs) : `${formatSeconds(state.rules.debtTimerSeconds)}`,
            inline: true,
          },
        );
    } else {
      outcomeSummary = `paid ${formatMoney(space.amount)}`;
      landEmbed
        .setTitle(`💸 ${space.name}`)
        .setDescription(`Paid **${formatMoney(space.amount)}** — **${formatMoney(current.cash)}** cash left.`)
        .addFields(
          { name: "Amount paid", value: `**${formatMoney(space.amount)}**`, inline: true },
          { name: "Cash left", value: `**${formatMoney(current.cash)}**`, inline: true },
        );
    }
  } else if (chanceCardId) {
    chanceSurfaced = true;
    outcomeSummary = `drew Chance: ${chanceCard?.title ?? "card"}`;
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
    outcomeSummary = `landed on ${space.name}`;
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
    outcomeSummary = `drew Chance: ${chanceCard?.title ?? "card"}`;
  }
  const descriptionParts = [
    rollLine,
    landEmbed.data.description,
    chanceCardId && chanceLine && !chanceSurfaced ? chanceLine : undefined,
  ].filter((line): line is string => Boolean(line));
  landEmbed.setDescription(clipText(descriptionParts.join("\n"), EMBED_DESCRIPTION_LIMIT));

  // The roller just clicked; never ping them again on the roll/landing message.
  const content = formatTurnTimerContent(snapshot, nowMs, false);
  const components = buildActionRows(snapshot);
  const spotlightPng = await spotlightPromise;
  const altText = clipText(
    `Monopolymon spotlight: ${current.name} landed on ${space.name} (#${space.position})${outcomeSummary ? ` and ${outcomeSummary}` : ""}. Round ${state.round} ${formatModeName(state.rules.mode)}. ${current.name} has ${formatMoney(current.cash)}.`,
    ATTACHMENT_DESCRIPTION_LIMIT,
  );
  return {
    content,
    allowedMentions: { users: [] },
    embeds: [landEmbed],
    components,
    files: [
      new AttachmentBuilder(spotlightPng, {
        name: `spotlight-${landedPos}.png`,
        description: altText,
      }),
    ],
  };
}

/**
 * Builds the BRAND-NEW dedicated Auction message (separate from board & roll messages!).
 * Pings the current human bidder in turn order.
 */
export function buildAuctionMessage(
  session: ActiveGameSession,
  options: { ping?: boolean } = {},
): RenderedMessage {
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

  // Render the deed once per auction and reuse its bytes across every bid update.
  let cached = session.auctionImage;
  if (!cached || cached.position !== auction.position) {
    cached = {
      position: auction.position,
      buffer: renderDeedCardPng(themeId, auction.position, state),
      filename: `auction-${company.id}.png`,
    };
    session.auctionImage = cached;
  }
  const file = new AttachmentBuilder(cached.buffer, {
    name: cached.filename,
    description: buildAuctionAltText(state, auction, themeId),
  });
  const nextMinimum = nextAuctionMinimum(auction);
  const openingPct = auctionOpeningPercent(state.rules);
  const leaderLine = auction.hasBid
    ? `Current bid: **${formatMoney(auction.currentBid)}**${leader ? ` · ${formatPlayerMention(leader)}` : ""}`
    : "Current bid: none yet";

  const embed = new EmbedBuilder()
    .setColor(0xf59e0b)
    .setTitle(`🔨 Auction: ${company.name} (#${company.position})`)
    .setImage(`attachment://${cached.filename}`)
    .setDescription(
      clipText(
        [
          `Listed **${formatMoney(company.price)}** · Opening bid **${formatMoney(auction.openingBid)}** (${openingPct}% of list)`,
          leaderLine,
          `Next minimum: **${formatMoney(nextMinimum)}**`,
          `Order: ${queueText || "—"}`,
        ].join("\n"),
        EMBED_DESCRIPTION_LIMIT,
      ),
    );

  const shouldPing = options.ping !== false && Boolean(bidder && !bidder.isBot);
  return {
    content: formatAuctionTimerContent(session, Date.now(), shouldPing),
    allowedMentions: { users: shouldPing && bidder ? [bidder.id] : [] },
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
  const tradeDeclined = events.find((e) => e.type === "trade_declined");
  const tradeCancelled = events.find((e) => e.type === "trade_cancelled");

  let color = themeAccentColor(session.themeId);
  let title = "Game update";
  if (bought) {
    color = 0x10b981;
    const boughtPos = bought.data?.["position"];
    const boughtName =
      typeof boughtPos === "number" ? getCompany(boughtPos).name : undefined;
    title = boughtName ? `🏢 ${boughtName} purchased` : "🏢 Company purchased";
  } else if (casino) {
    color = 0xa855f7;
    title = "🎰 Casino result";
  } else if (bankrupt) {
    color = 0xef4444;
    title = "💥 Player eliminated";
  } else if (debtCleared) {
    color = 0x10b981;
    title = "✅ Debt cleared";
  } else if (tradeDone) {
    color = 0x10b981;
    title = "🤝 Trade accepted";
  } else if (tradeDeclined) {
    color = 0x64748b;
    title = "🤝 Trade declined";
  } else if (tradeCancelled) {
    color = 0x64748b;
    title = "🤝 Trade closed";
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
        value: `Price: **${formatMoney(p.price)}** (${PROPERTY_GROUPS[c.group].name})\nDeclining starts a round-robin auction opening at **${formatMoney(openBid)}** (${auctionOpeningPercent(state.rules)}% of list price).`,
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
        name: `🎰 Casino mini-game (${current.name})`,
        value: `Bet **${formatMoney(p.betAmount)}** and pick **1–3 numbers** (1–6).\n1 pick → **6×** · 2 picks → **3×** · 3 picks → **2×** + independent **1-in-${state.rules.casinoJackpotOdds}** jackpot (**${formatMoney(state.casinoJackpot)}**)!`,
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

export type MoreActionValue = "pause" | "manage" | "trade" | "companies" | "surrender" | "rules";

/** Ephemeral confirmation shown before a player surrenders (state changes only on confirm). */
export function buildSurrenderConfirmView(
  session: ActiveGameSession,
  userId: string,
): RenderedMessage {
  const player = getPlayer(session.state, userId);
  const name = player?.name ?? "Player";
  return {
    allowedMentions: { users: [] },
    embeds: [
      new EmbedBuilder()
        .setColor(0xef4444)
        .setTitle("🏳 Surrender and go bankrupt?")
        .setDescription(
          clipText(
            `**${name}** — surrendering eliminates you from this game and moves your companies to the bank or your creditor. This cannot be undone.\n\nNothing changes until you confirm. Choose **Keep playing** to return to the game.`,
            EMBED_DESCRIPTION_LIMIT,
          ),
        ),
    ],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`mono:surrender:confirm:${session.id}`)
          .setLabel("Surrender and go bankrupt")
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(`mono:surrender:cancel:${session.id}`)
          .setLabel("Keep playing")
          .setStyle(ButtonStyle.Secondary),
      ),
    ],
  };
}

const MORE_ACTION_OPTION_LABELS: Record<MoreActionValue, { label: string; description: string }> = {
  pause: { label: "Pause", description: "Vote to pause the game" },
  manage: { label: "Manage", description: "Build, sell, mortgage, or unmortgage" },
  trade: { label: "Trade", description: "Propose a trade" },
  companies: { label: "Companies", description: "View companies, deeds, and ownership" },
  surrender: { label: "Surrender", description: "Eliminates you from this game" },
  rules: { label: "Rules & help", description: "Open the rules reference" },
};

function buildMoreActionsRow(
  session: ActiveGameSession,
  values: readonly MoreActionValue[],
): ActionRowBuilder<StringSelectMenuBuilder> {
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`mono:more:${session.id}`)
      .setPlaceholder("More actions…")
      .addOptions(
        values.slice(0, 25).map((value) => ({
          label: MORE_ACTION_OPTION_LABELS[value].label,
          description: MORE_ACTION_OPTION_LABELS[value].description,
          value,
        })),
      ),
  );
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
    rows.push(buildMoreActionsRow(session, ["companies", "surrender", "rules"]));
    return rows;
  }

  const turnClockFrozenPhase =
    state.phase.kind === "pre_roll" ||
    state.phase.kind === "jail_turn" ||
    state.phase.kind === "buy_decision" ||
    state.phase.kind === "casino" ||
    state.phase.kind === "speed_bus_choice" ||
    state.phase.kind === "speed_triple_choice" ||
    state.phase.kind === "post_roll";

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
          .setStyle(ButtonStyle.Secondary),
      ),
    );
    if (turnClockFrozenPhase) {
      rows.push(buildMoreActionsRow(session, ["companies", "surrender", "rules"]));
      return rows;
    }
    // Auctions and debt resolutions keep their own deadlines running during a vote:
    // keep the phase controls below the vote row so the bidder/debtor can still act.
  }

  const current = getCurrentPlayer(state);

  switch (state.phase.kind) {
    case "pre_roll": {
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(`mono:game:roll:${id}`)
            .setLabel("Roll Dice")
            .setStyle(ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId(`mono:game:manage:${id}`)
            .setLabel("Manage")
            .setStyle(ButtonStyle.Primary),
          new ButtonBuilder()
            .setCustomId(`mono:game:trade:${id}`)
            .setLabel("Trade")
            .setStyle(ButtonStyle.Secondary),
        ),
      );
      rows.push(buildMoreActionsRow(session, ["pause", "companies", "surrender", "rules"]));
      break;
    }

    case "jail_turn": {
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`mono:game:roll:${id}`)
          .setLabel("Roll Doubles")
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(`mono:game:jailfine:${id}`)
          .setLabel(`Pay ${formatMoney(state.rules.jailFine)}`)
          .setStyle(ButtonStyle.Primary),
      );
      if (current.getOutOfJailFreeCards > 0) {
        row.addComponents(
          new ButtonBuilder()
            .setCustomId(`mono:game:jailcard:${id}`)
            .setLabel("Use Free Card")
            .setStyle(ButtonStyle.Secondary),
        );
      }
      rows.push(row);
      rows.push(
        buildMoreActionsRow(session, [
          "manage",
          "trade",
          "pause",
          "companies",
          "surrender",
          "rules",
        ]),
      );
      break;
    }

    case "buy_decision":
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(`mono:game:buy:${id}`)
            .setLabel(`Buy ${formatMoney(state.phase.price)}`)
            .setStyle(ButtonStyle.Success)
            .setDisabled(current.cash < state.phase.price),
          new ButtonBuilder()
            .setCustomId(`mono:game:decline:${id}`)
            .setLabel("Decline → Auction")
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId(`mono:game:trade:${id}`)
            .setLabel("Trade")
            .setStyle(ButtonStyle.Secondary),
        ),
      );
      rows.push(
        buildMoreActionsRow(session, ["manage", "pause", "companies", "surrender", "rules"]),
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
      const increments = auction.increments.slice(0, auction.hasBid ? 5 : 4);
      increments.forEach((inc, index) => {
        const isMinimum = auction.hasBid && index === 0;
        bidButtons.push(
          new ButtonBuilder()
            .setCustomId(`mono:auc:inc:${inc}:${id}`)
            .setLabel(`Bid ${formatMoney(auction.currentBid + inc)}`)
            .setStyle(isMinimum ? ButtonStyle.Success : ButtonStyle.Secondary),
        );
      });
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(...bidButtons.slice(0, 5)));
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(`mono:auc:custom:${id}`)
            .setLabel("Custom bid…")
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId(`mono:auc:pass:${id}`)
            .setLabel("Pass")
            .setStyle(ButtonStyle.Secondary),
        ),
      );
      rows.push(buildMoreActionsRow(session, ["companies", "surrender", "rules"]));
      break;
    }

    case "casino": {
      const picks = session.casinoPicks.get(state.phase.playerId) ?? [];
      const row1 = new ActionRowBuilder<ButtonBuilder>();
      const row2 = new ActionRowBuilder<ButtonBuilder>();
      const labelFor = (n: number) => `${n}${picks.includes(n) ? " ✓" : ""}`;
      for (let n = 1; n <= 3; n++) {
        const picked = picks.includes(n);
        row1.addComponents(
          new ButtonBuilder()
            .setCustomId(`mono:casino:pick:${n}:${id}`)
            .setLabel(labelFor(n))
            .setStyle(picked ? ButtonStyle.Primary : ButtonStyle.Secondary)
            .setDisabled(!picked && picks.length >= 3),
        );
      }
      for (let n = 4; n <= 6; n++) {
        const picked = picks.includes(n);
        row2.addComponents(
          new ButtonBuilder()
            .setCustomId(`mono:casino:pick:${n}:${id}`)
            .setLabel(labelFor(n))
            .setStyle(picked ? ButtonStyle.Primary : ButtonStyle.Secondary)
            .setDisabled(!picked && picks.length >= 3),
        );
      }
      const mult = picks.length > 0 ? ` (${6 / picks.length}×)` : "";
      const row3 = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`mono:casino:bet:${id}`)
          .setLabel(`Bet ${formatMoney(state.phase.betAmount)}${mult}`)
          .setStyle(ButtonStyle.Success)
          .setDisabled(picks.length === 0 || current.cash < state.phase.betAmount),
        new ButtonBuilder()
          .setCustomId(`mono:casino:skip:${id}`)
          .setLabel("Skip Casino")
          .setStyle(ButtonStyle.Secondary),
      );
      rows.push(row1, row2, row3);
      rows.push(buildMoreActionsRow(session, ["companies", "surrender", "rules"]));
      break;
    }

    case "speed_bus_choice":
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(`mono:bus:die1:${id}`)
            .setLabel(`Move ${state.phase.die1}`)
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId(`mono:bus:die2:${id}`)
            .setLabel(`Move ${state.phase.die2}`)
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId(`mono:bus:sum:${id}`)
            .setLabel(`Move ${state.phase.die1 + state.phase.die2}`)
            .setStyle(ButtonStyle.Success),
        ),
      );
      rows.push(buildMoreActionsRow(session, ["companies", "surrender", "rules"]));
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
      rows.push(buildMoreActionsRow(session, ["companies", "surrender", "rules"]));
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
            .setLabel("Raise cash")
            .setStyle(ButtonStyle.Primary),
          new ButtonBuilder()
            .setCustomId(`mono:game:trade:${id}`)
            .setLabel("Trade")
            .setStyle(ButtonStyle.Secondary),
        ),
      );
      rows.push(
        buildMoreActionsRow(session, ["pause", "companies", "surrender", "rules"]),
      );
      break;
    }

    case "post_roll":
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(`mono:game:end:${id}`)
            .setLabel(state.extraTurnGranted ? "Roll Again" : "End Turn")
            .setStyle(ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId(`mono:game:manage:${id}`)
            .setLabel("Manage")
            .setStyle(ButtonStyle.Primary),
        ),
      );
      rows.push(
        buildMoreActionsRow(session, ["pause", "companies", "surrender", "rules"]),
      );
      break;
  }

  return rows.slice(0, 5);
}

/**
 * Builds the ephemeral `/status` live view showing the board PNG + game summary,
 * with ONLY private menu buttons (Trade, Companies, Manage).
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

  const privateFooter = viewer
    ? `Private view · Cash ${formatMoney(viewer.cash)} · Salary ${salaryOn ? "on" : "off"} · Rent tax ${taxPct}% · Jackpot ${formatMoney(state.casinoJackpot)} · Full board: /mp-properties all`
    : `Spectator view · Salary ${salaryOn ? "on" : "off"} · Rent tax ${taxPct}% · Full board: /mp-properties all`;
  const previousFooter = embed.data.footer?.text;
  if (state.phase.kind === "game_over") {
    // Keep the rematch/profile footer call-to-action.
  } else if ((state.paused || state.pauseVote) && previousFooter) {
    embed.setFooter({ text: clipText(`${previousFooter} · ${privateFooter}`, 2048) });
  } else {
    embed.setFooter({ text: clipText(privateFooter, 2048) });
  }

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

  embed.addFields(
    ...buildTextBoardFields(state).map((field) => ({
      name: field.name,
      value: field.value,
      inline: false,
    })),
  );

  const { id } = snapshot;
  const menuRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`mono:game:trade:${id}`)
      .setLabel("Trade")
      .setStyle(ButtonStyle.Primary)
      .setDisabled(!viewer || viewer.bankrupt),
    new ButtonBuilder()
      .setCustomId(`mono:game:props:${id}`)
      .setLabel("Companies")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`mono:game:manage:${id}`)
      .setLabel("Manage")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!viewer || viewer.bankrupt),
  );

  return {
    content: formatTurnTimerContent(snapshot, nowMs, false),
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
        label: "🌐 All companies (28)",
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
            `${count} compan${count === 1 ? "y" : "ies"} · ${formatMoney(p.cash)}${p.bankrupt ? " · Bankrupt" : ""}${p.inJail ? " · In jail" : ""}`,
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
        .setPlaceholder("Switch view: all companies or any player…")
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
          ? ` · mortgaged, ${formatRounds(prop.mortgageRoundsLeft ?? 0)} left`
          : prop.buildingLevel > 0
            ? ` · ${formatLevelStars(prop.buildingLevel)}`
            : "";
        return `${c.name} (${ownerTag}${extra})`;
      });
      groupLines.push(`• **${group.name}:** ${items.join(", ")}`);
    }

    const embed = new EmbedBuilder()
      .setColor(0x10b981)
      .setTitle(`🌐 All companies (${ownedCount}/${COMPANY_SPACES.length} owned)`)
      .setDescription(
        clipText(
          [
            ...groupLines,
            "",
            "_Select any company from the dropdowns below to open its full deed card and rent table in a separate message._",
          ].join("\n"),
          EMBED_DESCRIPTION_LIMIT,
        ),
      );

    const formatOption = (c: CompanySpace): APISelectMenuOption => {
      const prop = state.properties[c.position]!;
      const owner = prop.ownerId ? getPlayer(state, prop.ownerId) : undefined;
      const baseDesc = owner ? `(owned by ${owner.name})` : "(unowned)";
      const extra = prop.mortgaged
        ? ` · mortgaged, ${formatRounds(prop.mortgageRoundsLeft ?? 0)} left`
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
          ? `mortgaged, ${formatRounds(p.mortgageRoundsLeft ?? 0)} left`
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
    `🏢 Companies: **${owned.length}** · ⚠️ Mortgaged: **${mortgagedCount}**${target.inJail ? " · 🔒 **In jail**" : ""}${target.bankrupt ? " · **Bankrupt**" : ""}`,
  ].join("\n");

  const embed = new EmbedBuilder()
    .setColor(isSelf ? 0x38bdf8 : 0xa855f7)
    .setTitle(
      clipText(
        isSelf
          ? `🏢 Your companies (${owned.length})`
          : `🔍 ${target.name}'s companies (${owned.length})`,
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
              "_Pick a company below to open its full deed card and rent table in a separate message._",
            ].join("\n"),
        EMBED_DESCRIPTION_LIMIT,
      ),
    );

  const tips = getSetCompletionTips(state, target.id);
  if (tips.length > 0) {
    embed.addFields({
      name: clipText(
          isSelf ? "💡 Your set tips" : `💡 ${target.name} is close to`,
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
                ? ` · mortgaged, ${formatRounds(p.mortgageRoundsLeft ?? 0)} left`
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

export interface SellablePropertyInfo {
  position: number;
  name: string;
  group: PropertyGroupId;
  currentLevel: 1 | 2 | 3 | 4 | 5;
  nextLevel: 0 | 1 | 2 | 3 | 4;
  refund: number;
  cost: number;
}

/**
 * Returns all companies whose branch/Corporation can legally be sold right now.
 * Mirrors `sellBuilding` in the engine (own turn or debtor resolution, even-build highest first).
 */
export function getSellableProperties(
  state: GameState,
  playerId: string,
): SellablePropertyInfo[] {
  if (state.paused || state.phase.kind === "game_over") return [];
  const player = getPlayer(state, playerId);
  if (!player || player.bankrupt) return [];
  const allowedInDebt = state.phase.kind === "debt" && state.phase.debtorId === playerId;
  const allowedOwnTurn =
    getCurrentPlayer(state).id === playerId &&
    (state.phase.kind === "pre_roll" ||
      state.phase.kind === "jail_turn" ||
      state.phase.kind === "post_roll");
  if (!allowedInDebt && !allowedOwnTurn) return [];

  const result: SellablePropertyInfo[] = [];
  for (const prop of Object.values(state.properties)) {
    if (prop.ownerId !== playerId || prop.buildingLevel === 0) continue;
    const company = getCompany(prop.position);
    if (company.buildCost === null) continue;
    if (state.rules.buildEvenly) {
      const maxLevel = Math.max(
        ...PROPERTY_GROUPS[company.group].positions.map(
          (pos) => state.properties[pos]!.buildingLevel,
        ),
      );
      if (prop.buildingLevel < maxLevel) continue;
    }
    result.push({
      position: prop.position,
      name: company.name,
      group: company.group,
      currentLevel: prop.buildingLevel as 1 | 2 | 3 | 4 | 5,
      nextLevel: (prop.buildingLevel - 1) as 0 | 1 | 2 | 3 | 4,
      refund: Math.floor(company.buildCost * state.rules.buildingSellBackRatio),
      cost: company.buildCost,
    });
  }
  return result.sort((a, b) => a.position - b.position);
}

function shareGroup(state: GameState, group: PropertyGroupId, playerId: string): boolean {
  return PROPERTY_GROUPS[group].positions.every(
    (pos) => state.properties[pos]?.ownerId === playerId,
  );
}

/**
 * Builds the SEPARATE detailed deed card message shown after selecting a company in `/properties`.
 * Includes a freshly rendered PNG deed card image, full rent table, eligibility-aware actions, and alt text.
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
  const viewer = getPlayer(state, playerId);
  const current = getCurrentPlayer(state);
  const rentAssumesRoll = company.group === "industry" && !state.lastRoll;
  const liveRent = prop.mortgaged
    ? 0
    : calculateRent(position, state.properties, state.lastRoll?.total ?? 7);

  const deedBuffer = renderDeedCardPng(themeId, position, state);
  const file = new AttachmentBuilder(deedBuffer, {
    name: `deed-${company.id}.png`,
    description: buildDeedAltText(state, position, themeId),
  });

  const statusText = prop.mortgaged
    ? `⚠️ Mortgaged (${formatRounds(prop.mortgageRoundsLeft ?? 0)} left before forced auction)`
    : company.buildCost !== null
      ? prop.buildingLevel === 5
        ? "Corporation (Level 5)"
        : prop.buildingLevel > 0
          ? `${prop.buildingLevel} branch${prop.buildingLevel === 1 ? "" : "es"} (Level ${prop.buildingLevel})`
          : "Bare"
      : "Non-buildable group";

  const descriptionLines = [
    `**Group:** ${group.name}`,
    `**Owner:** ${owner ? owner.name : "Unowned"}`,
    `**Status:** ${statusText}`,
    `**Current rent${rentAssumesRoll ? " (assumes roll 7)" : ""}:** ${formatMoney(liveRent)}`,
    `**Founded:** ${company.profile.founded} · **HQ:** ${company.profile.headquarters} · **Industry:** ${company.profile.sector}`,
  ];

  const components: Array<ActionRowBuilder<ButtonBuilder>> = [];
  const disabledReasons: string[] = [];

  if (isOwner) {
    const activeOwnTurn =
      current.id === playerId &&
      (state.phase.kind === "pre_roll" ||
        state.phase.kind === "jail_turn" ||
        state.phase.kind === "post_roll");
    const inDebt = state.phase.kind === "debt" && state.phase.debtorId === playerId;
    const canAct = activeOwnTurn || inDebt;
    const actorReason = state.paused
      ? "the game is paused"
      : !activeOwnTurn
        ? `it's ${current.name}'s turn`
        : undefined;

    const buttons = new ActionRowBuilder<ButtonBuilder>();
    if (company.buildCost !== null) {
      const buildEligible = getUpgradableProperties(state, playerId).some(
        (u) => u.position === position,
      );
      const ownGroup = shareGroup(state, company.group, playerId);
      const groupMortgaged = PROPERTY_GROUPS[company.group].positions.some(
        (pos) => state.properties[pos]!.mortgaged,
      );
      const groupLevels = PROPERTY_GROUPS[company.group].positions.map(
        (pos) => state.properties[pos]!.buildingLevel,
      );
      const minLevel = Math.min(...groupLevels);
      let buildReason: string | undefined;
      if (!buildEligible) {
        if (state.paused || state.phase.kind === "game_over") buildReason = "the game is paused";
        else if (!activeOwnTurn) buildReason = actorReason ?? `it's ${current.name}'s turn`;
        else if (prop.mortgaged) buildReason = "unmortgage it first";
        else if (prop.buildingLevel >= 5) buildReason = "already a Corporation (max level)";
        else if (!ownGroup) buildReason = `own the full ${group.name} group first`;
        else if (groupMortgaged) buildReason = `unmortgage every company in ${group.name} first`;
        else if ((viewer?.cash ?? 0) < company.buildCost) {
          buildReason = `need ${formatMoney(company.buildCost)} cash`;
        } else if (state.rules.buildEvenly && prop.buildingLevel > minLevel) {
          buildReason = `build the lowest-level company in ${group.name} first`;
        } else if (
          state.rules.oneBuildPerGroupPerTurn &&
          current.builtGroupsThisTurn.includes(company.group)
        ) {
          buildReason = `already built in ${group.name} this turn`;
        } else if (state.rules.mode === "showdown" && current.soldBuildingThisTurn) {
          buildReason = "you sold a branch this turn";
        } else {
          buildReason = "not eligible right now";
        }
      }
      if (buildReason) disabledReasons.push(`Build — ${buildReason}`);
      buttons.addComponents(
        new ButtonBuilder()
          .setCustomId(`mono:prop:build:${company.position}:${id}`)
          .setLabel(`Build (${formatMoney(company.buildCost)})`)
          .setStyle(ButtonStyle.Success)
          .setDisabled(!buildEligible),
      );

      const sellable = getSellableProperties(state, playerId).find(
        (s) => s.position === position,
      );
      const maxLevel = Math.max(...groupLevels);
      const sellReason = sellable
        ? undefined
        : state.paused || state.phase.kind === "game_over"
          ? "the game is paused"
          : !canAct
            ? actorReason ?? `it's ${current.name}'s turn`
            : prop.buildingLevel === 0
              ? "no branches to sell"
              : state.rules.buildEvenly && prop.buildingLevel < maxLevel
                ? `sell from the highest-level company in ${group.name} first`
                : "not eligible right now";
      if (sellReason) disabledReasons.push(`Sell — ${sellReason}`);
      const refund = sellable?.refund ?? Math.floor(company.buildCost * state.rules.buildingSellBackRatio);
      const sellLabel =
        prop.buildingLevel === 5
          ? `Sell Corporation (+${formatMoney(refund)})`
          : `Sell branch (+${formatMoney(refund)})`;
      buttons.addComponents(
        new ButtonBuilder()
          .setCustomId(`mono:prop:sell:${company.position}:${id}`)
          .setLabel(sellLabel)
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(!sellable),
      );
    }

    if (prop.mortgaged) {
      const unmortEligible = getUnmortgageableProperties(state, playerId).some(
        (u) => u.position === position,
      );
      const cost = getUnmortgageCost(company);
      const unmortReason = unmortEligible
        ? undefined
        : state.paused || state.phase.kind === "game_over"
          ? "the game is paused"
          : !activeOwnTurn
            ? actorReason ?? `it's ${current.name}'s turn`
            : (viewer?.cash ?? 0) < cost
              ? `need ${formatMoney(cost)} cash`
              : "not eligible right now";
      if (unmortReason) disabledReasons.push(`Unmortgage — ${unmortReason}`);
      buttons.addComponents(
        new ButtonBuilder()
          .setCustomId(`mono:prop:unmort:${company.position}:${id}`)
          .setLabel(`Unmortgage (-${formatMoney(cost)})`)
          .setStyle(ButtonStyle.Primary)
          .setDisabled(!unmortEligible),
      );
    } else {
      const mortgageEligible = getMortgageableProperties(state, playerId).some(
        (m) => m.position === position,
      );
      const groupHasBuildings = company.buildCost !== null && PROPERTY_GROUPS[company.group].positions.some(
        (pos) => state.properties[pos]!.buildingLevel > 0,
      );
      const mortgageReason = mortgageEligible
        ? undefined
        : state.paused || state.phase.kind === "game_over"
          ? "the game is paused"
          : !canAct
            ? actorReason ?? `it's ${current.name}'s turn`
            : groupHasBuildings
              ? `sell all branches in ${group.name} first`
              : "not eligible right now";
      if (mortgageReason) disabledReasons.push(`Mortgage — ${mortgageReason}`);
      buttons.addComponents(
        new ButtonBuilder()
          .setCustomId(`mono:prop:mort:${company.position}:${id}`)
          .setLabel(`Mortgage (+${formatMoney(company.mortgageValue)})`)
          .setStyle(ButtonStyle.Primary)
          .setDisabled(!mortgageEligible),
      );
    }
    components.push(buttons);
  }

  if (disabledReasons.length > 0) {
    descriptionLines.push(
      "",
      `**Unavailable:** ${disabledReasons.join("; ")}`,
    );
  }

  const embed = new EmbedBuilder()
    .setColor(groupStripeColor(themeId, company.group))
    .setTitle(`🏢 ${company.name} (#${company.position}) — Full deed card`)
    .setImage(`attachment://deed-${company.id}.png`)
    .setDescription(clipText(descriptionLines.join("\n"), EMBED_DESCRIPTION_LIMIT))
    .addFields(
      { name: "Purchase price", value: formatMoney(company.price), inline: true },
      { name: "Mortgage (50%)", value: formatMoney(company.mortgageValue), inline: true },
      { name: "Unmortgage (60%)", value: formatMoney(getUnmortgageCost(company)), inline: true },
    );

  if (company.rentTable && company.buildCost !== null) {
    const t = company.rentTable;
    embed.addFields(
      { name: "Build cost", value: `${formatMoney(company.buildCost)} / level`, inline: true },
      {
        name: `Opening auction (${auctionOpeningPercent(state.rules)}%)`,
        value: formatMoney(getAuctionOpeningBid(company.price, state.rules)),
        inline: true,
      },
      {
        name: "Full rent table",
        value: [
          `• Bare: **${formatMoney(t[0])}** · Full group (2×): **${formatMoney(t[0] * 2)}**`,
          `• 1 branch: **${formatMoney(t[1])}**`,
          `• 2 branches: **${formatMoney(t[2])}**`,
          `• 3 branches: **${formatMoney(t[3])}**`,
          `• 4 branches: **${formatMoney(t[4])}**`,
          `• Corporation (Level 5): **${formatMoney(t[5])}**`,
        ].join("\n"),
        inline: false,
      },
    );
  } else if (company.group === "finance") {
    embed.addFields({
      name: "Full rent table (unmortgaged Finance owned)",
      value: `1: **${formatMoney(FINANCE_RENT_BY_COUNT[1])}** · 2: **${formatMoney(FINANCE_RENT_BY_COUNT[2])}** · 3: **${formatMoney(FINANCE_RENT_BY_COUNT[3])}** · 4: **${formatMoney(FINANCE_RENT_BY_COUNT[4])}**`,
      inline: false,
    });
  } else {
    embed.addFields({
      name: "Full rent table (dice multiplier)",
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

  return { allowedMentions: { users: [] }, embeds: [embed], components, files: [file] };
}

/**
 * Builds the ephemeral Build menu showing one button per currently buildable company.
 * Clicking a button builds a branch or Corporation immediately.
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
    lines.push("No companies can be built right now.");
    return {
      allowedMentions: { users: [] },
      embeds: [
        new EmbedBuilder()
          .setColor(0x64748b)
          .setTitle("🏗 Build branches & Corporations")
          .setDescription(clipText(lines.join("\n"), EMBED_DESCRIPTION_LIMIT)),
      ],
      components: [],
    };
  }

  lines.push(
    `Cash available: **${formatMoney(player?.cash ?? 0)}** — click a company below to build immediately.`,
    "",
    ...upgradable.map(
      (u) =>
        `• **${u.name}** (${PROPERTY_GROUPS[u.group].name}): ${formatLevelStars(u.currentLevel)} → ${formatLevelStars(u.nextLevel)} — **${formatMoney(u.cost)}**`,
    ),
  );
  if (upgradable.length > 25) {
    lines.push("", `_Showing first 25 of ${upgradable.length} buildable companies._`);
  }

  const embed = new EmbedBuilder()
    .setColor(0x10b981)
    .setTitle(`🏗 Build branches & Corporations (${upgradable.length} available)`)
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
          .setStyle(ButtonStyle.Primary),
      );
    }
    rows.push(row);
  }

  return { allowedMentions: { users: [] }, embeds: [embed], components: rows };
}

export type PortfolioActionMode = "build" | "sell" | "mortgage" | "unmortgage";

/**
 * Builds the ephemeral `/mortgage` view offering button-based Mortgage & Unmortgage actions
 * (clicking either opens one button per eligible company).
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
          .setTitle("🏦 Mortgage manager")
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
    .setTitle("🏦 Mortgage manager")
    .setDescription(
      clipText(
        [
          "Mortgage gives **50%** of listed price. Unmortgaging costs **60%** (50% + 10% fee).",
          `Unredeemed mortgages expire after **${formatRounds(state.rules.mortgageDurationRounds)}** and go to forced auction.`,
          "",
          `**Active mortgages (${mortgaged.length}):**`,
          mortgaged.length > 0
            ? mortgaged
                .map((p) => {
                  const c = getCompany(p.position);
                  return `• **${c.name}** — ${formatRounds(p.mortgageRoundsLeft ?? 0)} left · payoff **${formatMoney(getUnmortgageCost(c))}**`;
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
      .setStyle(ButtonStyle.Primary)
      .setDisabled(mortgageable.length === 0),
    new ButtonBuilder()
      .setCustomId(`mono:mgr:menu:unmortgage:${id}`)
      .setLabel(`Unmortgage (${unmortgageable.length})`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(unmortgageable.length === 0),
  );

  return { allowedMentions: { users: [] }, embeds: [embed], components: [row] };
}

/**
 * Builds the ephemeral Manage hub: Build, Sell, Mortgage, and Unmortgage counts with a
 * debt-focused ordering ("Raise cash") when the viewer is resolving a debt.
 */
export function buildManagePortfolioView(
  session: ActiveGameSession,
  playerId: string,
  options: { debtMode?: boolean } = {},
): RenderedMessage {
  const { state, id } = session;
  const player = getPlayer(state, playerId);
  const owned = Object.values(state.properties)
    .filter((p) => p.ownerId === playerId)
    .sort((a, b) => a.position - b.position);
  const debtPhase =
    state.phase.kind === "debt" && state.phase.debtorId === playerId ? state.phase : undefined;
  const debtMode = options.debtMode === true || Boolean(debtPhase);

  if (owned.length === 0) {
    return {
      allowedMentions: { users: [] },
      embeds: [
        new EmbedBuilder()
          .setColor(0x64748b)
          .setTitle("🏢 Manage companies")
          .setDescription("You don't own any companies yet."),
      ],
      components: [],
    };
  }

  const upgradable = getUpgradableProperties(state, playerId);
  const sellable = getSellableProperties(state, playerId);
  const mortgageable = getMortgageableProperties(state, playerId);
  const unmortgageable = getUnmortgageableProperties(state, playerId);

  const lines = owned.map((p) => {
    const c = getCompany(p.position);
    const status = p.mortgaged
      ? `Mortgaged (${formatRounds(p.mortgageRoundsLeft ?? 0)} left, unmortgage ${formatMoney(getUnmortgageCost(c))})`
      : p.buildingLevel === 5
        ? "Corporation (Level 5)"
        : p.buildingLevel > 0
          ? `${p.buildingLevel} branch${p.buildingLevel === 1 ? "" : "es"} (Level ${p.buildingLevel})`
          : "Bare";
    return `• **#${c.position} ${c.name}** — ${status}`;
  });

  const description: string[] = [];
  if (debtMode && debtPhase) {
    const shortfall = Math.max(0, debtPhase.amountOwed - (player?.cash ?? 0));
    description.push(
      `**Sell branches or mortgage companies to cover ${formatMoney(debtPhase.amountOwed)} (shortfall ${formatMoney(shortfall)}).**`,
      "",
    );
  }
  description.push(
    `💵 Cash: **${formatMoney(player?.cash ?? 0)}** — choose an action below to see eligible companies as buttons:`,
    "",
    ...lines,
  );

  const embed = new EmbedBuilder()
    .setColor(themeAccentColor(session.themeId))
    .setTitle("🏢 Manage companies")
    .setDescription(clipText(description.join("\n"), EMBED_DESCRIPTION_LIMIT));

  const modeButton = (
    mode: PortfolioActionMode,
    label: string,
    count: number,
    style: ButtonStyle,
  ) =>
    new ButtonBuilder()
      .setCustomId(`mono:mgr:menu:${mode}:${id}`)
      .setLabel(`${label} (${count})`)
      .setStyle(style)
      .setDisabled(count === 0);

  const row = debtMode
    ? new ActionRowBuilder<ButtonBuilder>().addComponents(
        modeButton("sell", "Sell", sellable.length, ButtonStyle.Success),
        modeButton("mortgage", "Mortgage", mortgageable.length, ButtonStyle.Primary),
        modeButton("unmortgage", "Unmortgage", unmortgageable.length, ButtonStyle.Secondary),
        modeButton("build", "Build", upgradable.length, ButtonStyle.Secondary),
      )
    : new ActionRowBuilder<ButtonBuilder>().addComponents(
        modeButton("build", "Build", upgradable.length, ButtonStyle.Success),
        modeButton("sell", "Sell", sellable.length, ButtonStyle.Primary),
        modeButton("mortgage", "Mortgage", mortgageable.length, ButtonStyle.Secondary),
        modeButton("unmortgage", "Unmortgage", unmortgageable.length, ButtonStyle.Secondary),
      );

  return { allowedMentions: { users: [] }, embeds: [embed], components: [row] };
}

/**
 * Builds the ephemeral per-company button message for Build, Sell, Mortgage, or Unmortgage.
 * Renders up to 20 company buttons (4 rows × 5) plus a Back button row (<= 5 rows total).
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
    title = `🏗 Build (${items.length} eligible)`;
    color = themeAccentColor(session.themeId);
    if (items.length === 0) {
      lines.push("No companies can be built right now.");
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
            .setStyle(ButtonStyle.Primary),
        );
      }
      if (items.length > 20) {
        lines.push("", `_Showing first 20 of ${items.length} eligible companies._`);
      }
    }
  } else if (mode === "sell") {
    const items = getSellableProperties(state, playerId);
    title = `💸 Sell branches (${items.length} eligible)`;
    color = themeAccentColor(session.themeId);
    if (items.length === 0) {
      lines.push("No branches or Corporations can be sold right now.");
    } else {
      lines.push(
        `${cashLine} — click a company below to sell one building level for **${sellBackPercent(state.rules)}%** of build cost:`,
        "",
        ...items.map(
          (s) =>
            `• **${s.name}** (${PROPERTY_GROUPS[s.group].name}): Level ${s.currentLevel} → ${s.nextLevel} — **+${formatMoney(s.refund)}**`,
        ),
      );
      for (const s of items.slice(0, 20)) {
        buttons.push(
          new ButtonBuilder()
            .setCustomId(`mono:mgr:do:sell:${s.position}:${id}`)
            .setLabel(
              clipText(
                `${s.name} (+$${s.refund.toLocaleString()})`,
                BUTTON_LABEL_LIMIT,
              ),
            )
            .setStyle(ButtonStyle.Primary),
        );
      }
      if (items.length > 20) {
        lines.push("", `_Showing first 20 of ${items.length} eligible companies._`);
      }
    }
  } else if (mode === "mortgage") {
    const items = getMortgageableProperties(state, playerId);
    title = `🏦 Mortgage (${items.length} eligible)`;
    color = 0xf59e0b;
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
            .setStyle(ButtonStyle.Primary),
        );
      }
      if (items.length > 20) {
        lines.push("", `_Showing first 20 of ${items.length} eligible companies._`);
      }
    }
  } else {
    const items = getUnmortgageableProperties(state, playerId);
    title = `🔓 Unmortgage (${items.length} eligible)`;
    color = themeAccentColor(session.themeId);
    if (items.length === 0) {
      lines.push("No mortgaged companies can be unmortgaged right now.");
    } else {
      lines.push(
        `${cashLine} — click a company below to unmortgage for **60%**:`,
        "",
        ...items.map(
          (u) =>
            `• **${u.name}** (${formatRounds(u.roundsLeft)} left) — **-${formatMoney(u.cost)}**${u.affordable ? "" : " *(need cash)*"}`,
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

export type TradeSettlementStatus = "accepted" | "declined" | "withdrawn" | "expired";

type TradeTerms = Pick<TradeOffer, "id" | "fromPlayerId" | "toPlayerId" | "offer" | "request">;

function formatTradeSide(state: GameState, side: TradeOfferSide): string {
  const pieces: string[] = [];
  if (side.cash > 0) pieces.push(formatMoney(side.cash));
  for (const pos of side.properties) {
    const c = getCompany(pos);
    const group = PROPERTY_GROUPS[c.group];
    const prop = state.properties[pos];
    const extras: string[] = [];
    if (prop?.buildingLevel === 5) extras.push("Corporation");
    else if (prop && prop.buildingLevel > 0) {
      extras.push(`${prop.buildingLevel} branch${prop.buildingLevel === 1 ? "" : "es"}`);
    }
    if (prop?.mortgaged) extras.push("mortgaged");
    pieces.push(
      `${c.name} (#${c.position}, ${group.name}${extras.length > 0 ? `, ${extras.join(", ")}` : ""})`,
    );
  }
  return pieces.length > 0 ? pieces.join(" + ") : "nothing";
}

function formatTradeTermsLines(state: GameState, trade: TradeTerms): string[] {
  const from = getPlayer(state, trade.fromPlayerId);
  const to = getPlayer(state, trade.toPlayerId);
  return [
    `**${from?.name ?? "Proposer"} gives:** ${formatTradeSide(state, trade.offer)}`,
    `**${to?.name ?? "Recipient"} gives:** ${formatTradeSide(state, trade.request)}`,
  ];
}

function formatTradeFairnessLine(state: GameState, trade: TradeTerms): string {
  const balance = evaluateTradeBalance(trade.offer, trade.request, state.properties);
  if (balance.valid) {
    return `Balanced — ${formatMoney(balance.offerValue)} offered vs ${formatMoney(balance.requestValue)} requested`;
  }
  return `⚠️ ${balance.reason ?? "Unbalanced offer"}`;
}

function tradeMessageLink(session: ActiveGameSession, tradeId: string, label: string): string {
  const messageId = session.tradeMessageIds?.get(tradeId);
  if (!messageId) return label;
  return `[${label}](https://discord.com/channels/${session.guildId ?? "@me"}/${session.channelId}/${messageId})`;
}

function viewerOpenTradeLines(session: ActiveGameSession, viewerId: string): string[] {
  const { state } = session;
  const incoming = state.pendingTrades.filter((t) => t.toPlayerId === viewerId);
  const outgoing = state.pendingTrades.filter((t) => t.fromPlayerId === viewerId);
  if (incoming.length === 0 && outgoing.length === 0) return [];
  const lines = ["", "**Your open offers:**"];
  for (const t of incoming) {
    const from = getPlayer(state, t.fromPlayerId)?.name ?? "someone";
    lines.push(
      `• Incoming from **${from}**: ${formatTradeSide(state, t.offer)} ↔ ${formatTradeSide(state, t.request)} — ${tradeMessageLink(session, t.id, "accept or decline on the offer message")}`,
    );
  }
  for (const t of outgoing) {
    const to = getPlayer(state, t.toPlayerId)?.name ?? "someone";
    lines.push(
      `• Pending to **${to}**: ${formatTradeSide(state, t.offer)} ↔ ${formatTradeSide(state, t.request)} — ${tradeMessageLink(session, t.id, "withdraw on the offer message")}`,
    );
  }
  return lines;
}

/**
 * Dedicated public trade offer message addressed to the recipient.
 * One row with role actions; handlers enforce recipient/proposer permissions.
 */
export function buildTradeOfferMessage(
  session: ActiveGameSession,
  trade: TradeOffer | TradeOfferSnapshot,
): RenderedMessage {
  const { state, id } = session;
  const from = getPlayer(state, trade.fromPlayerId);
  const to = getPlayer(state, trade.toPlayerId);
  const fromName = from?.name ?? "the proposer";
  const toName = to?.name ?? "the recipient";
  const description = [
    ...formatTradeTermsLines(state, trade),
    `**Fairness:** ${formatTradeFairnessLine(state, trade)}`,
    `**Expires:** when **${fromName}** rolls or ends their turn.`,
    `**Who can act:** **${toName}** can accept or decline; **${fromName}** can withdraw.`,
    "",
    "Only those two players can act on this offer.",
  ].join("\n");

  const embed = new EmbedBuilder()
    .setColor(0xf59e0b)
    .setTitle(clipText(`🤝 Trade offer · ${fromName} → ${toName}`, EMBED_TITLE_LIMIT))
    .setDescription(clipText(description, EMBED_DESCRIPTION_LIMIT));

  const recipient = to;
  const shouldPing = Boolean(recipient && !recipient.isBot);
  const content = `${recipient ? formatPlayerMention(recipient) : "**Player**"} — **${fromName}** offered you a trade.`;
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`mono:trade:accept:${trade.id}:${id}`)
      .setLabel("Accept trade")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`mono:trade:decline:${trade.id}:${id}`)
      .setLabel("Decline")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`mono:trade:cancel:${trade.id}:${id}`)
      .setLabel("Withdraw offer")
      .setStyle(ButtonStyle.Secondary),
  );

  return {
    content,
    allowedMentions: { users: shouldPing && recipient ? [recipient.id] : [] },
    embeds: [embed],
    components: [row],
  };
}

/** Settled/expired summary for a trade offer message (keeps terms, strips buttons). */
export function buildTradeOfferSettledView(
  session: ActiveGameSession,
  trade: TradeOffer | TradeOfferSnapshot,
  status: TradeSettlementStatus,
  options: { actorName?: string; expiryReason?: string } = {},
): RenderedMessage {
  const { state } = session;
  const from = getPlayer(state, trade.fromPlayerId);
  const to = getPlayer(state, trade.toPlayerId);
  const fromName = from?.name ?? "the proposer";
  const toName = to?.name ?? "the recipient";
  const actor = options.actorName ?? (status === "accepted" || status === "declined" ? toName : fromName);

  let title: string;
  let content: string;
  let statusLine: string;
  let color: number;
  switch (status) {
    case "accepted":
      title = `🤝 Trade accepted · ${fromName} → ${toName}`;
      content = `Trade accepted by **${actor}**.`;
      statusLine = `**Status:** Accepted by **${actor}**. The cash and companies above transferred as listed.`;
      color = 0x10b981;
      break;
    case "declined":
      title = `🤝 Trade declined · ${fromName} → ${toName}`;
      content = `Trade declined by **${actor}**. Offer closed.`;
      statusLine = `**Status:** Declined by **${actor}**. Nothing changed hands.`;
      color = 0x64748b;
      break;
    case "withdrawn":
      title = `🤝 Trade withdrawn · ${fromName} → ${toName}`;
      content = `Trade withdrawn by **${actor}**. Offer closed.`;
      statusLine = `**Status:** Withdrawn by **${actor}**. Nothing changed hands.`;
      color = 0x64748b;
      break;
    default:
      title = `🤝 Trade expired · ${fromName} → ${toName}`;
      content = options.expiryReason ?? `Offer expired when **${fromName}** rolled or ended their turn.`;
      statusLine = `**Status:** Expired. ${options.expiryReason ?? `The offer expired when ${fromName} rolled or ended their turn.`}`;
      color = 0x64748b;
      break;
  }

  const description = [
    ...formatTradeTermsLines(state, trade),
    `**Fairness:** ${formatTradeFairnessLine(state, trade)}`,
    statusLine,
  ].join("\n");

  return {
    content,
    allowedMentions: { users: [] },
    embeds: [
      new EmbedBuilder()
        .setColor(color)
        .setTitle(clipText(title, EMBED_TITLE_LIMIT))
        .setDescription(clipText(description, EMBED_DESCRIPTION_LIMIT)),
    ],
    components: [],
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
          .setTitle("❌ Trade unavailable")
          .setDescription("You must be an active player in this game to trade."),
      ],
      components: [],
    };
  }

  const openTradeLines = viewerOpenTradeLines(session, from.id);
  const phaseErr = tradePhaseError(state, from.id);
  if (phaseErr) {
    const description = [
      phaseErr,
      "",
      "Trading opens on your turn before you roll (including while in Jail), while deciding to buy, or while you resolve a debt.",
      ...openTradeLines,
    ].join("\n");
    return {
      allowedMentions: { users: [] },
      embeds: [
        new EmbedBuilder()
          .setColor(0xf59e0b)
          .setTitle("🤝 Trading unavailable right now")
          .setDescription(clipText(description, EMBED_DESCRIPTION_LIMIT)),
      ],
      components: [],
    };
  }

  const others = state.players.filter((p) => !p.bankrupt && p.id !== from.id);
  const partner = draft.toPlayerId ? getPlayer(state, draft.toPlayerId) : undefined;

  const balance = evaluateTradeBalance(draft.offer, draft.request, state.properties);
  const pendingCount = state.pendingTrades.length;
  let sendError: string | null = null;
  if (pendingCount >= 3) {
    sendError = "There are already 3 pending offers on the table — wait for one to resolve.";
  } else if (!partner) {
    sendError = "Select a trade partner first.";
  } else {
    sendError = validateTrade(state, from.id, partner.id, draft.offer, draft.request);
  }

  const descriptionLines = [
    `**Partner:** ${partner ? `**${partner.name}**` : "choose below"}`,
    `**You give:** ${formatTradeSide(state, draft.offer)} — value ${formatMoney(balance.offerValue)}`,
    `**You get:** ${formatTradeSide(state, draft.request)} — value ${formatMoney(balance.requestValue)}`,
    `**Fairness:** ${balance.valid ? `Balanced — ${formatMoney(balance.offerValue)} offered vs ${formatMoney(balance.requestValue)} requested` : `⚠️ ${balance.reason ?? "Unbalanced"}`}`,
    `**Who can accept:** ${partner ? `**${partner.name}** can accept or decline. You can withdraw the offer until then.` : "Select a partner first."}`,
    "**Expires:** when you roll or end your turn.",
    `**Send:** ${sendError ? `Can't send yet — ${sendError}` : "Ready to send."}`,
    ...openTradeLines,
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
            clipText(partner ? `Partner: ${partner.name}` : "Choose trade partner…", 100),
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
          `${formatMoney(c.price)}${p.mortgaged ? " (mortgaged)" : ""}`,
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
          .setPlaceholder("Select companies you give")
          .setMinValues(0)
          .setMaxValues(myProps.length)
          .addOptions(myOptions),
      ),
    );
    if (myAllProps.length > 25) {
      descriptionLines.push(
        `_Showing first 25 of ${myAllProps.length} companies you own in the offer list._`,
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
            `${formatMoney(c.price)}${p.mortgaged ? " (mortgaged)" : ""}`,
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
              clipText(`Select companies from ${partner.name}`, 100),
            )
            .setMinValues(0)
            .setMaxValues(theirProps.length)
            .addOptions(theirOptions),
        ),
      );
      if (theirAllProps.length > 25) {
        descriptionLines.push(
          `_Showing first 25 of ${theirAllProps.length} companies ${partner.name} owns in the request list._`,
        );
      }
    }
  }

  const embed = new EmbedBuilder()
    .setColor(!sendError ? 0x10b981 : 0xf59e0b)
    .setTitle("🤝 Trade builder")
    .setDescription(clipText(descriptionLines.join("\n"), EMBED_DESCRIPTION_LIMIT));

  rows.push(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`mono:tb:cash:${id}`)
        .setLabel("Set cash")
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`mono:tb:send:${id}`)
        .setLabel("Send offer")
        .setStyle(ButtonStyle.Success)
        .setDisabled(Boolean(sendError)),
    ),
  );

  return { allowedMentions: { users: [] }, embeds: [embed], components: rows.slice(0, 5) };
}

/** Builds a company deed embed for `/monopoly company`. */
export function buildCompanyEmbed(company: CompanySpace): EmbedBuilder {
  const group = PROPERTY_GROUPS[company.group];
  const defaultRules = createRulesConfig("classic");
  const embed = new EmbedBuilder()
    .setColor(groupStripeColor("modern", company.group))
    .setTitle(`${company.name} (#${company.position})`)
    .setDescription(
      `**Group:** ${group.name}\n**Founded:** ${company.profile.founded} · **HQ:** ${company.profile.headquarters}\n**Industry:** ${company.profile.sector}`,
    )
    .addFields(
      { name: "Purchase price", value: formatMoney(company.price), inline: true },
      { name: "Mortgage (50%)", value: formatMoney(company.mortgageValue), inline: true },
      { name: "Unmortgage (60%)", value: formatMoney(getUnmortgageCost(company)), inline: true },
    );

  if (company.rentTable && company.buildCost !== null) {
    embed.addFields(
      { name: "Build cost", value: `${formatMoney(company.buildCost)} / level`, inline: true },
      {
        name: "Opening auction (10% of list)",
        value: formatMoney(getAuctionOpeningBid(company.price, defaultRules)),
        inline: true,
      },
      {
        name: "Rent table",
        value: [
          `Bare: **${formatMoney(company.rentTable[0])}** · Full group: **${formatMoney(company.rentTable[0] * 2)}**`,
          `1 branch: **${formatMoney(company.rentTable[1])}** · 2 branches: **${formatMoney(company.rentTable[2])}**`,
          `3 branches: **${formatMoney(company.rentTable[3])}** · 4 branches: **${formatMoney(company.rentTable[4])}**`,
          `Corporation (Level 5): **${formatMoney(company.rentTable[5])}**`,
        ].join("\n"),
        inline: false,
      },
    );
  } else if (company.group === "finance") {
    embed.addFields({
      name: "Finance rent (unmortgaged owned)",
      value: `1: **${formatMoney(FINANCE_RENT_BY_COUNT[1])}** · 2: **${formatMoney(FINANCE_RENT_BY_COUNT[2])}** · 3: **${formatMoney(FINANCE_RENT_BY_COUNT[3])}** · 4: **${formatMoney(FINANCE_RENT_BY_COUNT[4])}**`,
      inline: false,
    });
  } else {
    embed.addFields({
      name: "Industry rent (dice multiplier)",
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
    .setColor(groupStripeColor("modern", company.group))
    .setTitle(`📊 Rent calculator — ${company.name}`);

  if (company.rentTable) {
    const t = company.rentTable;
    const cost = company.buildCost ?? 0;
    embed.setDescription(
      [
        `• Bare: **${formatMoney(t[0])}**`,
        `• Full group (no buildings): **${formatMoney(t[0] * 2)}**`,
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

/** Builds a top-level topic dropdown for rules embeds. */
export function buildRulesTopicRow(
  currentTopic: RuleTopicId,
  sessionId?: string | null,
): ActionRowBuilder<StringSelectMenuBuilder> {
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`mono:rules:topic:${sessionId ?? "0"}`)
      .setPlaceholder("Choose a rules topic…")
      .addOptions(
        RULE_TOPICS.map((topic) => ({
          label: clipText(topic.name, SELECT_OPTION_LABEL_LIMIT),
          value: topic.value,
          default: topic.value === currentTopic,
        })),
      ),
  );
}

/** Builds a crisp rules reference embed for `/mp-rules` and `/mp-help`. */
export function buildRulesEmbed(
  topic: RuleTopicId = "overview",
  rules: RulesConfig = createRulesConfig("classic"),
): EmbedBuilder {
  const openingPct = auctionOpeningPercent(rules);
  const increments = rules.auctionIncrements.map((n) => `\`+$${n}\``).join(", ");
  const sellBack = sellBackPercent(rules);
  const content: Record<RuleTopicId, { title: string; body: string }> = {
    overview: {
      title: "Monopolymon — Overview",
      body: `40 spaces, 28 real companies across 10 industry groups. Buy companies, build branches & Corporations, trade fairly, play the Casino corner, and bankrupt your opponents!\n\nUse \`/mp-rules topic:<name>\` for details on **auctions**, **building**, **mortgages**, **trading**, **casino**, **jail**, **economy**, **modes**, **speed-die**, or **timeouts**.`,
    },
    auctions: {
      title: "Auctions & opening bid",
      body: [
        "• Declining to buy sends the company to a round-robin auction (the decliner is excluded by default).",
        `• Opening bid: **${openingPct}% of list price** (e.g. \`$600\` Lidl → \`$${getAuctionOpeningBid(600, rules).toLocaleString()}\`).`,
        `• Players bid one at a time with ${increments} increment buttons (labels show the resulting total) or Custom bid.`,
        `• ${formatSeconds(rules.auctionBidTimerSeconds)} per bid; timeout auto-passes. If everyone passes, the company stays unowned.`,
      ].join("\n"),
    },
    building: {
      title: "Building branches & Corporations",
      body: [
        "• Own the full group with **no mortgaged companies** in it.",
        "• Build **before rolling** (including while in Jail) — 1–4 branches, Level 5 = **Corporation** (no inventory cap).",
        `• Even building is **${rules.buildEvenly ? "on" : "off"}**; **${rules.oneBuildPerGroupPerTurn ? "1 build per group per turn" : "unlimited builds per group per turn"}**.`,
        `• Sell-back: **${sellBack}%** of build cost.`,
      ].join("\n"),
    },
    mortgages: {
      title: "Mortgages & expiry",
      body: [
        "• Receive **50%** of listed price. Sell all branches in the group first.",
        "• Mortgaged companies collect **$0**, break double rent for their group, and reduce Finance/Industry counts.",
        "• Unmortgage for **60%** (50% + 10% fee).",
        `• Unredeemed after **${formatRounds(rules.mortgageDurationRounds)}** → forced auction (anyone, including the former owner, may bid).`,
        ...(rules.auctionOwnMortgage
          ? ["• Showdown: mortgaging your own company outside debt resolution sends it straight to auction."]
          : []),
      ].join("\n"),
    },
    trading: {
      title: "Trading & balance rule",
      body: [
        `• Propose trades before rolling (including while in Jail), during buy decisions, or while resolving a debt (max **${rules.maxTradesPerTurn} per turn**; up to 3 pending offers on the table).`,
        "• Each offer is its own message with full terms; the recipient accepts or declines and the proposer can withdraw. Offers expire when the proposer rolls or ends their turn.",
        "• Value difference cannot exceed **50%** of the larger side (`max ≤ 2× min`).",
        "• Groups with buildings are locked. Mortgaged companies can only be traded between **2v2 teammates**.",
      ].join("\n"),
    },
    casino: {
      title: "Casino corner",
      body: [
        `• Bet **${formatMoney(rules.casinoBetAmount)}** and pick **1–3 numbers** (1–6).`,
        "• Match pays `bet × (6 / picks)`: **6×** (1 pick), **3×** (2 picks), or **2×** (3 picks).",
        `• Independent **1-in-${rules.casinoJackpotOdds}** chance to win the entire jackpot pool (+**${formatMoney(rules.casinoJackpotContribution)}** bank-funded per bet placed).`,
      ].join("\n"),
    },
    jail: {
      title: "Jail rules",
      body: [
        "• Land on Go To Jail, draw Go to Jail Chance, or roll 3 doubles in a row.",
        `• Escape via doubles (3 attempts, no extra turn), voluntary **${formatMoney(rules.jailFine)}** fine, or a Get Out of Jail Free card.`,
        "• **Jailed owners collect $0 rent** while inside Jail.",
      ].join("\n"),
    },
    economy: {
      title: "Salary & rent tax",
      body: [
        `• This table: GO salary stops at **minute ${rules.salaryStopMinutes}**; rent tax starts at **minute ${rules.rentTaxStartMinutes}**.`,
        "• **Classic / 2v2 defaults:** GO salary stops at minute 46; rent tax starts at minute 61.",
        "• **Speed / Showdown defaults:** GO salary stops at minute 30; rent tax starts at minute 40.",
        "• Rent tax starts at **50%**, rises 10% every 5 minutes (capped at **99%**); the payer still pays full rent.",
      ].join("\n"),
    },
    modes: {
      title: "Game modes",
      body: [
        "• **Classic** (2–5 players, $15,000 start, 75-second turns)",
        "• **Speed** (2–5 players, $17,500 start, 45-second turns, uneven build, Speed Die from round 8)",
        "• **Showdown** (3 players, $25,000 start, pre-dealt board, unlimited build until sell, 75% sell-back, instant own-mortgage auction, Field Destruction card)",
        "• **2v2 Teams** (4 players, alternating seats, no teammate rent, unrestricted teammate trades, teammate inherits on bank debt)",
        "• **Custom** (9 configurable table settings: cash, timer, salary/tax minutes, sell-back, mortgage rounds, toggles)",
      ].join("\n"),
    },
    "speed-die": {
      title: "Speed Die (Round 8+)",
      body: "Faces: `1`, `2`, `3`, `BUS`, `BUS`, `M1`.\n• `1/2/3`: add to your roll.\n• `BUS`: choose die 1, die 2, or the sum.\n• `M1`: move normally, then jump to the nearest unowned (or opponent-owned) company.\n• **Triples**: jump to **any square** on the board (not doubles).",
    },
    timeouts: {
      title: "Timeouts & auto-play",
      body: [
        `• Turn timers are **${formatSeconds(rules.turnTimerSeconds)}**; auction bids **${formatSeconds(rules.auctionBidTimerSeconds)}**; debt resolution **${formatSeconds(rules.debtTimerSeconds)}**.`,
        `• Pause votes last **${formatSeconds(rules.pauseVoteTimerSeconds)}** and freeze the turn clock while they run. A paused game waits for everyone to Confirm Resume.`,
        "• At 0 seconds the default action plays automatically: pre-roll and Jail auto-roll; buy declines to auction; Casino auto-skips; BUS moves the sum; Triple jumps to GO; post-roll ends the turn.",
        "• Buy, Casino, BUS, Triple, and post-roll inherit the same turn deadline — they do not get a fresh clock.",
        `• A timeout charges one strike for that turn. **${rules.maxConsecutiveTimeouts} consecutive missed turns bankrupt** that player.`,
        `• Trades: up to **${rules.maxTradesPerTurn} proposals per turn**; offers expire when the proposer rolls or ends their turn.`,
      ].join("\n"),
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
