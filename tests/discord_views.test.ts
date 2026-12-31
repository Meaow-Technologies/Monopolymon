import { ButtonStyle, PermissionFlagsBits } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import {
  ALL_PROPERTIES_TARGET,
  buildActionNoticeMessage,
  buildActionRows,
  buildAchievementsEmbed,
  buildAuctionMessage,
  buildAuctionClosedMessage,
  buildCompanyEmbed,
  buildCustomRulesPanel,
  buildCustomRulesModal,
  buildGameView,
  buildLobbyView,
  buildLobbyRulesView,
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
  buildSurrenderConfirmView,
  buildTradeBuilderView,
  buildTradeOfferMessage,
  buildTradeOfferSettledView,
  buildUpgradeMenuView,
  canManageServerTheme,
  createEmptyProfile,
  formatAuctionTimerContent,
  formatTurnTimerContent,
  getSellableProperties,
  getCommandPayloads,
  isDeveloperUser,
  MonopolySessionManager,
  resolveSpotlightTarget,
  RULE_TOPICS,
  TOKEN_EMOJIS,
  type ActiveGameSession,
  type LobbyState,
  type TradeDraft,
} from "../src/discord/index.js";
import {
  COMPANY_SPACES,
  createGame,
  createRulesConfig,
  createSeededRng,
  declineProperty,
  PROPERTY_GROUPS,
  getCompany,
  getSetCompletionTips,
  getUpgradableProperties,
  rollDice,
  type GameEvent,
} from "../src/engine/index.js";
import { renderBoardSpotlightPng, renderDeedCardPng, SEAT_SHAPES } from "../src/render/index.js";

function makeSession(mode: "classic" | "speed" = "classic"): ActiveGameSession {
  const state = createGame({
    id: "g-ui",
    mode,
    players: [
      { id: "u1", name: "Alice" },
      { id: "u2", name: "Bob" },
      { id: "u3", name: "Carol" },
    ],
    nowMs: 1000,
    rng: createSeededRng(10),
  });
  return {
    id: "g-ui",
    guildId: "guild-1",
    channelId: "chan-1",
    messageId: "msg-1",
    auctionMessageId: null,
    hostId: "u1",
    state,
    themeId: "modern",
    casinoPicks: new Map(),
    tradeDrafts: new Map(),
    lastBotStepAtMs: 0,
    lastTimerEditAtMs: 0,
    busy: false,
  };
}

describe("Discord commands & permission checks", () => {
  it("exports all 18 top-level mp-* slash commands including /mp-ping, profile/stats & developer-only /mp-dev", () => {
    const names = getCommandPayloads().map((c) => c.name);
    expect(names).toHaveLength(18);
    expect(names).toEqual(
      expect.arrayContaining([
        "mp-create",
        "mp-join",
        "mp-leave",
        "mp-status",
        "mp-trade",
        "mp-properties",
        "mp-mortgage",
        "mp-theme",
        "mp-company",
        "mp-calc",
        "mp-rules",
        "mp-stop",
        "mp-help",
        "mp-ping",
        "mp-profile",
        "mp-achievements",
        "mp-leaderboard",
        "mp-dev",
      ]),
    );
    expect(names.every((n) => n.startsWith("mp-"))).toBe(true);

    const devCmd = getCommandPayloads().find((c) => c.name === "mp-dev");
    expect(devCmd?.default_member_permissions).toBe("0");
    expect(devCmd?.options?.map((o) => o.name)).toEqual(expect.arrayContaining(["test", "shutdown"]));

    expect(isDeveloperUser("123456", "123456")).toBe(true);
    expect(isDeveloperUser("999999", "123456")).toBe(false);
    expect(isDeveloperUser("123456", null)).toBe(false);
    expect(isDeveloperUser("123456", "")).toBe(false);
  });

  it("handles /mp-ping with latency, ws ping, uptime, and active game counts", async () => {
    const manager = new MonopolySessionManager(
      { ws: { ping: 42 }, uptime: 3_665_000 } as never,
      { getThemeId: () => "modern" } as never,
    );
    let replyPayload: unknown = null;
    await manager.handleInteraction({
      isAutocomplete: () => false,
      isChatInputCommand: () => true,
      isButton: () => false,
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      isRepliable: () => true,
      replied: false,
      deferred: false,
      commandName: "mp-ping",
      createdTimestamp: Date.now() - 12,
      reply: async (payload: unknown) => {
        replyPayload = payload;
      },
    } as never);
    const content = (replyPayload as { content?: string } | null)?.content ?? "";
    expect(content).toContain("Pong!");
    expect(content).toContain("42 ms");
    expect(content).toContain("1h 1m 5s");
  });

  it("restricts /mp-dev shutdown strictly to DISCORD_DEV_ID and invokes shutdown callback", async () => {
    let shutDownCalls = 0;
    const manager = new MonopolySessionManager(
      {} as never,
      { getThemeId: () => "modern" } as never,
      "dev-user-1",
      () => {
        shutDownCalls++;
      },
    );

    const makeCmd = (userId: string) => {
      let replyPayload: unknown = null;
      const interaction = {
        isAutocomplete: () => false,
        isChatInputCommand: () => true,
        isButton: () => false,
        isStringSelectMenu: () => false,
        isModalSubmit: () => false,
        isRepliable: () => true,
        replied: false,
        deferred: false,
        commandName: "mp-dev",
        user: { id: userId },
        options: { getSubcommand: () => "shutdown" },
        reply: async (payload: unknown) => {
          replyPayload = payload;
        },
      };
      return { interaction, getReply: () => replyPayload as { content?: string } | null };
    };

    const outsider = makeCmd("random-admin");
    await manager.handleInteraction(outsider.interaction as never);
    expect(outsider.getReply()?.content).toContain("restricted");
    expect(shutDownCalls).toBe(0);

    const dev = makeCmd("dev-user-1");
    await manager.handleInteraction(dev.interaction as never);
    expect(dev.getReply()?.content).toContain("Shutting down");
    await new Promise((r) => setTimeout(r, 200));
    expect(shutDownCalls).toBe(1);
  });

  it("renders ephemeral /status with ONLY private menu buttons (no Roll/Buy/End Turn)", async () => {
    const session = makeSession("classic");
    const view = await buildStatusView(session, "u1", 1000);
    expect(view.files).toHaveLength(1);
    expect(view.components).toHaveLength(1);
    expect(view.allowedMentions).toEqual({ users: [] });
    expect(view.content).toContain("Alice");
    expect(view.embeds[0]!.data.fields?.some((f) => f.name === "Text board")).toBe(true);
    expect(view.embeds[0]!.data.footer?.text).toContain("Full board: /mp-properties all");
    expect(view.files?.[0]?.description).toContain("Monopolymon board, Round 1 Classic");
    expect(view.files?.[0]?.description?.length).toBeLessThanOrEqual(1024);

    const labels = view.components[0]!.toJSON().components.map((c) => ("label" in c ? c.label : ""));
    expect(labels).toEqual(["Trade", "Companies", "Manage"]);

    // Spectators keep the Properties button enabled and default to All Properties view
    const specView = await buildStatusView(session, "spectator-1", 1000);
    const specBtns = specView.components[0]!.toJSON().components;
    const propsBtn = specBtns.find((c) => "custom_id" in c && c.custom_id === "mono:game:props:g-ui");
    expect(propsBtn && "disabled" in propsBtn ? propsBtn.disabled : false).toBeFalsy();
    const specProps = buildPropertiesDropdownView(session, "spectator-1");
    expect(specProps.embeds[0]!.data.title).toContain("All companies");
  });

  it("renders /properties dropdown and /mortgage dropdowns cleanly", () => {
    const session = makeSession("classic");
    session.state.properties[1]!.ownerId = "u1"; // Lidl
    session.state.properties[3]!.ownerId = "u1"; // Walmart
    session.state.properties[3]!.mortgaged = true;
    session.state.properties[3]!.mortgageRoundsLeft = 5;

    const propsView = buildPropertiesDropdownView(session, "u1");
    expect(propsView.embeds[0]!.data.title).toContain("Your companies");
    expect(propsView.components).toHaveLength(2); // player switcher + deed dropdown

    // Peeking at another player (u2) works and shows read-only deed card when inspected
    session.state.properties[39]!.ownerId = "u2"; // Microsoft
    const peekView = buildPropertiesDropdownView(session, "u1", "u2");
    expect(peekView.embeds[0]!.data.title).toContain("Bob's companies");
    expect(peekView.embeds[0]!.data.description).toContain("Microsoft");
    const bobDeedView = buildPropertyDeedMessageView(session, "u1", 39);
    expect(bobDeedView.components).toHaveLength(0); // read-only for non-owner!

    const deedView = buildPropertyDeedMessageView(session, "u1", 1);
    expect(deedView.files).toHaveLength(1);
    expect(deedView.embeds[0]!.data.title).toContain("Lidl");
    expect(deedView.embeds[0]!.data.image?.url).toContain("deed-lidl.png");
    expect(deedView.components).toHaveLength(1);

    const mortView = buildMortgageMenuView(session, "u1");
    expect(mortView.embeds[0]!.data.title).toContain("Mortgage");
    expect(mortView.components).toHaveLength(1);
    const mortBtnLabels = mortView.components[0]!.toJSON().components.map((c) =>
      "label" in c ? c.label : "",
    );
    expect(mortBtnLabels).toEqual(["Mortgage (1)", "Unmortgage (1)"]);
  });

  it("renders <@id> mentions for human players and plain names for bots", async () => {
    const state = createGame({
      id: "g-ping",
      mode: "classic",
      players: [
        { id: "u1", name: "Alice" },
        { id: "bot-1", name: "Bot 1", isBot: true, botDifficulty: "normal" },
      ],
      nowMs: 1000,
      rng: createSeededRng(10),
    });
    const session: ActiveGameSession = {
      id: "g-ping",
      guildId: "guild-1",
      channelId: "chan-1",
      messageId: "msg-1",
      auctionMessageId: null,
      hostId: "u1",
      state,
      themeId: "modern",
      casinoPicks: new Map(),
      tradeDrafts: new Map(),
      lastBotStepAtMs: 0,
      lastTimerEditAtMs: 0,
      busy: false,
    };

    const view = await buildGameView(session, 1000);
    const desc = view.embeds[0]!.data.description ?? "";
    expect(desc).toContain("<@u1>");
    expect(desc).toContain("**Bot 1**");
    expect(desc).not.toContain("<@bot-1>");
    // Only the active turn's player is actually pinged in allowedMentions
    expect(view.allowedMentions).toEqual({ users: ["u1"] });

    const lobby: LobbyState = {
      id: "l-ping",
      guildId: "guild-1",
      channelId: "chan-1",
      messageId: null,
      hostId: "u1",
      mode: "classic",
      customRules: {},
      players: [
        { id: "u1", name: "Alice" },
        { id: "bot-1", name: "Bot 1", isBot: true, botDifficulty: "easy" },
      ],
      nextBotSeq: 2,
      createdAtMs: 0,
    };
    const lobbyView = buildLobbyView(lobby, "modern");
    expect(lobbyView.embeds[0]!.data.description).toContain("<@u1>");
    expect(lobbyView.embeds[0]!.data.description).not.toContain("<@bot-1>");
    expect(lobbyView.allowedMentions).toEqual({ users: [] });
  });

  it("renders button-based Build / Mortgage / Unmortgage hub and per-property button views", () => {
    const session = makeSession("classic");
    session.state.properties[1]!.ownerId = "u1"; // Lidl (full set with Walmart)
    session.state.properties[3]!.ownerId = "u1"; // Walmart
    session.state.properties[6]!.ownerId = "u1"; // Adidas (mortgaged)
    session.state.properties[6]!.mortgaged = true;
    session.state.properties[6]!.mortgageRoundsLeft = 4;

    const hub = buildManagePortfolioView(session, "u1");
    expect(hub.components).toHaveLength(1);
    const hubLabels = hub.components[0]!.toJSON().components.map((c) => ("label" in c ? c.label : ""));
    expect(hubLabels).toEqual(["Build (2)", "Sell (0)", "Mortgage (2)", "Unmortgage (1)"]);

    const buildView = buildPortfolioActionButtonsView(session, "u1", "build");
    expect(buildView.components.length).toBeLessThanOrEqual(5);
    const buildIds = buildView.components.flatMap((r) =>
      r.toJSON().components.map((c) => ("custom_id" in c ? c.custom_id : "")),
    );
    expect(buildIds).toContain("mono:mgr:do:build:1:g-ui");
    expect(buildIds).toContain("mono:mgr:do:build:3:g-ui");
    expect(buildIds).toContain("mono:mgr:back:g-ui");

    const mortView = buildPortfolioActionButtonsView(session, "u1", "mortgage");
    const mortIds = mortView.components.flatMap((r) =>
      r.toJSON().components.map((c) => ("custom_id" in c ? c.custom_id : "")),
    );
    expect(mortIds).toContain("mono:mgr:do:mortgage:1:g-ui");
    expect(mortIds).toContain("mono:mgr:do:mortgage:3:g-ui");

    // Unaffordable unmortgage button is disabled
    session.state.players[0]!.cash = 100;
    const unmortView = buildPortfolioActionButtonsView(session, "u1", "unmortgage");
    const unmortBtn = unmortView.components[0]!.toJSON().components[0]!;
    expect("custom_id" in unmortBtn ? unmortBtn.custom_id : "").toBe("mono:mgr:do:unmortgage:6:g-ui");
    expect("disabled" in unmortBtn ? unmortBtn.disabled : false).toBe(true);
  });

  it("responds to /status Properties button even while session.busy is true", async () => {
    const session = makeSession("classic");
    session.busy = true;
    const manager = new MonopolySessionManager({} as never, { getThemeId: () => "modern" } as never);
    (manager as unknown as { sessions: Map<string, ActiveGameSession> }).sessions.set(session.id, session);

    let replyPayload: unknown = null;
    const fakeInteraction = {
      isAutocomplete: () => false,
      isChatInputCommand: () => false,
      isButton: () => true,
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      isRepliable: () => true,
      replied: false,
      deferred: false,
      customId: `mono:game:props:${session.id}`,
      user: { id: "u1" },
      reply: async (payload: unknown) => {
        replyPayload = payload;
      },
    };

    await manager.handleInteraction(fakeInteraction as never);
    expect(replyPayload).not.toBeNull();
    expect((replyPayload as { embeds: Array<{ data: { title?: string } }> }).embeds[0]!.data.title).toContain(
      "Your companies",
    );
  });

  it("shows Upgrade button with star-level buttons only when upgradable & surfaces set tips", async () => {
    const session = makeSession("classic");
    // No monopolies yet -> no Upgrade button
    expect(getUpgradableProperties(session.state, "u1")).toHaveLength(0);
    let view = await buildGameView(session, 1000);
    const noUpgradeLabels = view.components.flatMap((r) =>
      r.toJSON().components.map((c) => ("label" in c ? c.label : "")),
    );
    expect(noUpgradeLabels.some((l) => l?.startsWith("Upgrade"))).toBe(false);

    // Give u1 Lidl (#1) only -> tip for Walmart (#3) appears in Players embed footer!
    session.state.properties[1]!.ownerId = "u1";
    const tips = getSetCompletionTips(session.state, "u1");
    expect(tips.some((t) => t.groupId === "supermarkets" && t.missingPosition === 3)).toBe(true);
    view = await buildGameView(session, 1000);
    expect(view.embeds).toHaveLength(2); // Embed 1: Players, Embed 2: Board ONLY
    expect(view.embeds[0]!.data.footer?.text).toContain("Walmart");
    expect(view.content).toContain("<@u1>"); // active human player pinged!

    // Give u1 Walmart (#3) too -> Upgrade (2) button appears on turn!
    session.state.properties[3]!.ownerId = "u1";
    session.state.properties[1]!.buildingLevel = 0;
    session.state.properties[3]!.buildingLevel = 0;
    expect(getUpgradableProperties(session.state, "u1")).toHaveLength(2);

    view = await buildGameView(session, 1000);
    const withUpgradeLabels = view.components.flatMap((r) =>
      r.toJSON().components.map((c) => ("label" in c ? c.label : "")),
    );
    expect(withUpgradeLabels).not.toContain("Upgrade (2)");
    expect(withUpgradeLabels).toContain("Manage");
    const manageHub = buildManagePortfolioView(session, "u1");
    const manageLabels = manageHub.components[0]!.toJSON().components.map((c) =>
      "label" in c ? c.label : "",
    );
    expect(manageLabels).toContain("Build (2)");

    const upgMenu = buildUpgradeMenuView(session, "u1");
    const upgLabels = upgMenu.components[0]!.toJSON().components.map((c) =>
      "label" in c ? c.label : "",
    );
    expect(upgLabels.some((l) => l?.includes("Lidl") && l?.includes("☆☆☆☆☆"))).toBe(true);
    expect(upgLabels.some((l) => l?.includes("Walmart") && l?.includes("☆☆☆☆☆"))).toBe(true);

    // Verify All Properties view lists all 28 companies across 2 dropdowns with (unowned) / (owned by <name>)
    session.state.properties[39]!.ownerId = "u2"; // Microsoft owned by Bob
    const allView = buildPropertiesDropdownView(session, "u1", ALL_PROPERTIES_TARGET);
    expect(allView.embeds[0]!.data.title).toContain("All companies");
    expect(allView.components).toHaveLength(3); // switcher + 2 dropdowns (14 + 14 = 28)
    const dd1 = allView.components[1]!.toJSON();
    const dd2 = allView.components[2]!.toJSON();
    const allOptions = [
      ...("options" in dd1.components[0]! ? dd1.components[0].options : []),
      ...("options" in dd2.components[0]! ? dd2.components[0].options : []),
    ];
    expect(allOptions).toHaveLength(28);
    expect(allOptions.find((o) => o.value === "1")?.description).toContain("(owned by Alice)");
    expect(allOptions.find((o) => o.value === "39")?.description).toContain("(owned by Bob)");
    expect(allOptions.find((o) => o.value === "6")?.description).toBe("(unowned)");

    // Verify /mp-properties slash command has optional `player` and optional `all`
    const propCmd = getCommandPayloads().find((c) => c.name === "mp-properties");
    const playerOpt = propCmd?.options?.find((o) => o.name === "player");
    const allOpt = propCmd?.options?.find((o) => o.name === "all");
    expect(playerOpt?.required).toBeFalsy();
    expect(allOpt?.required).toBeFalsy();

    // Verify game message has Properties button wired to All Properties, while /status stays wired to personal view
    const liveView = await buildGameView(session, 1000);
    const liveIds = liveView.components.flatMap((r) =>
      r.toJSON().components.map((c) => ("custom_id" in c ? c.custom_id : "")),
    );
    expect(liveIds).toContain("mono:more:g-ui");
    const statusView = await buildStatusView(session, "u1", 1000);
    const statusIds = statusView.components.flatMap((r) =>
      r.toJSON().components.map((c) => ("custom_id" in c ? c.custom_id : "")),
    );
    expect(statusIds).toContain("mono:game:props:g-ui");

    // Verify deed PNG magic header
    const png = renderDeedCardPng("vintage", 39, session.state);
    expect(png.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  });

  it("restricts /monopoly theme to ManageGuild or Administrator", () => {
    expect(canManageServerTheme({ has: (p) => p === PermissionFlagsBits.ManageGuild })).toBe(true);
    expect(canManageServerTheme({ has: (p) => p === PermissionFlagsBits.Administrator })).toBe(true);
    expect(canManageServerTheme({ has: () => false })).toBe(false);
    expect(canManageServerTheme(null)).toBe(false);
  });
});

function buttonJson(row: { toJSON: () => any }) {
  return row.toJSON().components as Array<{
    label?: string;
    style?: number;
    disabled?: boolean;
    custom_id?: string;
  }>;
}

function selectJson(row: { toJSON: () => any }) {
  return row.toJSON().components[0] as {
    custom_id: string;
    placeholder?: string;
    options?: Array<{ label: string; value: string; default?: boolean; description?: string }>;
  };
}

function makeLobby(overrides: Partial<LobbyState> = {}): LobbyState {
  return {
    id: "l1",
    guildId: "guild-1",
    channelId: "chan-1",
    messageId: null,
    hostId: "u1",
    mode: "classic",
    customRules: {},
    players: [{ id: "u1", name: "Alice" }],
    nextBotSeq: 1,
    createdAtMs: 0,
    ...overrides,
  };
}

describe("UX refresh: prompts, buttons, panels, offers, and accessibility", () => {
  it("builds phase-specific prompts with consequences and one timer representation", () => {
    const session = makeSession("classic");
    session.state.turnStartedAtMs = 1000;
    session.state.players[0]!.consecutiveTimeouts = 1;
    const preRoll = formatTurnTimerContent(session, 16_000, true);
    expect(preRoll).toContain("your turn");
    expect(preRoll).toContain("Auto-rolls at 0.");
    expect(preRoll).toContain("Missed turns: 1/3.");
    expect(preRoll).not.toContain("<t:");
    expect(preRoll.match(/⏱|⚠️/g)).toHaveLength(1);
    expect(preRoll).toContain("▰");

    session.state.phase = { kind: "jail_turn" };
    const jail = formatTurnTimerContent(session, 16_000, false);
    expect(jail).toContain("in Jail (attempt 1/3)");
    expect(jail).toContain("Auto-rolls at 0.");
    expect(jail).not.toContain("<@u1>");

    session.state.phase = { kind: "buy_decision", playerId: "u1", position: 1, price: 600 };
    const buy = formatTurnTimerContent(session, 16_000, false);
    expect(buy).toContain("buy Lidl for $600");
    expect(buy).toContain("decline → auction (opens at $60)");
    expect(buy).toContain("Auto-declines at 0.");

    session.state.phase = { kind: "casino", playerId: "u1", betAmount: 1000 };
    session.casinoPicks.set("u1", [2, 5]);
    const casino = formatTurnTimerContent(session, 16_000, false);
    expect(casino).toContain("Selected: 2, 5");
    expect(casino).toContain("Auto-skips at 0.");

    session.state.phase = { kind: "speed_bus_choice", playerId: "u1", die1: 3, die2: 5 };
    expect(formatTurnTimerContent(session, 16_000, false)).toContain("Auto-moves 8 at 0.");
    session.state.phase = { kind: "speed_triple_choice", playerId: "u1" };
    expect(formatTurnTimerContent(session, 16_000, false)).toContain("Auto-jumps to GO at 0.");

    session.state.phase = {
      kind: "debt",
      debtorId: "u1",
      creditorId: "u2",
      amountOwed: 5000,
      reason: "Microsoft",
      isRent: true,
      deadlineMs: 61_000,
      onResolved: { type: "post_roll" },
    };
    session.state.players[0]!.cash = 1000;
    const debt = formatTurnTimerContent(session, 16_000, false);
    expect(debt).toContain("Short $4,000");
    expect(debt).toContain("Auto-bankrupt at 0.");
    session.state.players[0]!.cash = 6000;
    const coverDebt = formatTurnTimerContent(session, 16_000, false);
    expect(coverDebt).toContain("Auto-pays at 0.");

    session.state.phase = { kind: "post_roll" };
    expect(formatTurnTimerContent(session, 16_000, false)).toContain("Auto-ends at 0.");
    session.state.extraTurnGranted = true;
    expect(formatTurnTimerContent(session, 16_000, false)).toContain("roll again");
  });

  it("renders the lobby with status first, human summary, host controls, and no config dump", () => {
    const one = buildLobbyView(makeLobby(), "modern");
    const title = one.embeds[0]!.data.title ?? "";
    const desc = one.embeds[0]!.data.description ?? "";
    expect(title).toBe("🎲 Monopolymon Lobby · Classic");
    expect(desc.startsWith("**Players 1 of 5** — need 1 more to start, or add a bot.")).toBe(true);
    expect(desc).toContain("$15,000 start · 75-second turns · auction opens at 10% of list");
    expect(desc).toContain("Host: **Alice**");
    expect(desc).not.toContain("Lobby ID");
    expect(desc).not.toContain("Theme:");
    expect(desc).not.toContain("moderators");
    expect(desc).not.toContain("No players yet");
    expect(desc).not.toContain("Rules: `");
    expect(one.allowedMentions).toEqual({ users: [] });
    expect(one.components).toHaveLength(2);
    expect(buttonJson(one.components[0]!).map((b) => b.label)).toEqual([
      "Join",
      "Leave",
      "Rules",
      "Start Game",
    ]);
    expect(buttonJson(one.components[0]!).map((b) => b.style)).toEqual([
      ButtonStyle.Success,
      ButtonStyle.Secondary,
      ButtonStyle.Secondary,
      ButtonStyle.Success,
    ]);
    expect(buttonJson(one.components[0]!)[3]!.disabled).toBe(true);
    expect(buttonJson(one.components[1]!).map((b) => b.label)).toEqual([
      "Add Bot",
      "Remove Bot",
      "Cancel lobby",
    ]);
    expect(one.embeds[0]!.data.footer?.text).toContain("Start unlocks at 2 players");

    const two = buildLobbyView(
      makeLobby({
        players: [
          { id: "u1", name: "Alice" },
          { id: "bot-1", name: "Bot 1", isBot: true, botDifficulty: "normal" },
        ],
      }),
      "modern",
    );
    expect(two.embeds[0]!.data.description).toContain("ready when the host starts");
    expect(two.embeds[0]!.data.description).toContain("Normal bot");
    expect(two.embeds[0]!.data.description).not.toContain("BOT");
    expect(two.embeds[0]!.data.footer?.text).toContain("Ready when Alice starts the game.");
    expect(buttonJson(two.components[0]!)[3]!.disabled).toBe(false);

    const custom = buildLobbyView(
      makeLobby({
        mode: "custom",
        players: [
          { id: "u1", name: "Alice" },
          { id: "u2", name: "Bob" },
        ],
        customRules: { startingCash: 20000, buildingSellBackRatio: 0.75 },
      }),
      "vintage",
    );
    expect(custom.embeds[0]!.data.description).toContain("Custom · $20,000 start");
    expect(custom.embeds[0]!.data.description).toContain("sell-back 75%");
    expect(buttonJson(custom.components[1]!).map((b) => b.label)).toContain("Configure Rules");

    const team = buildLobbyView(
      makeLobby({
        mode: "team2v2",
        players: [
          { id: "u1", name: "Alice", team: 0 },
          { id: "u2", name: "Bob", team: 1 },
          { id: "u3", name: "Cara", team: 0 },
          { id: "u4", name: "Dan", team: 1 },
        ],
      }),
      "modern",
    );
    expect(team.embeds[0]!.data.description).toContain("Teams are rebalanced to 2–2 at start.");
    expect(team.embeds[0]!.data.description).toContain("Team 1");
    expect(buttonJson(team.components[1]!).map((b) => b.label)).toContain("Switch Team");

    const rules = buildLobbyRulesView(makeLobby({ mode: "custom", customRules: { startingCash: 20000 } }));
    const rulesDesc = rules.embeds[0]!.data.description ?? "";
    expect(rules.embeds[0]!.data.title).toBe("Custom table rules");
    expect(rulesDesc).toContain("Start **$20,000**");
    expect(rulesDesc).toContain("Full reference: `/mp-rules`");
    expect(rules.allowedMentions).toEqual({ users: [] });
  });

  it("builds the two-page structured Custom rules panel within Discord limits", () => {
    const lobby = makeLobby({ mode: "custom" });
    const money = buildCustomRulesPanel(lobby, "money");
    expect(money.components).toHaveLength(5); // 4 selects + nav
    expect(money.embeds[0]!.data.title).toBe("Custom rules · Money & time");
    expect(money.embeds[0]!.data.description).toContain("Starting cash:** $15,000");
    expect(money.embeds[0]!.data.description).toContain("Turn timer:** 75 seconds");
    for (const row of money.components) {
      const json = row.toJSON();
      if ("components" in json && "options" in json.components[0]!) {
        const options = (json.components[0] as any).options as Array<{ value: string; default?: boolean }>;
        expect(options.length).toBeGreaterThan(0);
        expect(options.length).toBeLessThanOrEqual(25);
        expect(options.filter((o) => o.default).length).toBe(1);
      }
    }
    const cashSelect = selectJson(money.components[0]!);
    expect(cashSelect.custom_id).toBe("mono:crules:cash:l1");
    expect(cashSelect.options!.map((o) => o.value)).toEqual(
      expect.arrayContaining(["5000", "15000", "50000"]),
    );
    const salarySelect = selectJson(money.components[2]!);
    expect(salarySelect.options!.map((o) => o.value)).toContain("46");
    const taxSelect = selectJson(money.components[3]!);
    expect(taxSelect.options!.map((o) => o.value)).toContain("61");
    expect(buttonJson(money.components[4]!).map((b) => b.label)).toEqual([
      "Next: Building & rounds",
      "Close",
    ]);

    const building = buildCustomRulesPanel(lobby, "building", "✅ Sell-back set to 75%.");
    expect(building.components).toHaveLength(4); // 2 selects + toggles + nav
    expect(building.embeds[0]!.data.title).toBe("Custom rules · Building & rounds");
    expect(building.embeds[0]!.data.description).toContain("Sell-back:** 100%");
    expect(building.embeds[0]!.data.description).toContain("✅ Sell-back set to 75%.");
    const sellSelect = selectJson(building.components[0]!);
    expect(sellSelect.options!.map((o) => o.value)).toEqual(["0.5", "0.75", "1"]);
    const mortgageSelect = selectJson(building.components[1]!);
    expect(mortgageSelect.options!.map((o) => o.value)).toEqual(
      Array.from({ length: 13 }, (_, i) => String(i + 3)),
    );
    expect(buttonJson(building.components[2]!).map((b) => b.label)).toEqual([
      "Speed Die: Off",
      "Even build: On",
      "One build/group: On",
    ]);
    expect(buttonJson(building.components[3]!).map((b) => b.label)).toEqual(["← Back", "Close"]);

    // Compatibility modal stays within Discord's 45-character title/label limits.
    const modal = buildCustomRulesModal(makeLobby({ mode: "custom" })).toJSON() as any;
    expect(modal.title.length).toBeLessThanOrEqual(45);
    const inputIds: string[] = [];
    for (const row of modal.components) {
      for (const component of row.components) {
        inputIds.push(component.custom_id);
        expect(component.label.length).toBeLessThanOrEqual(45);
      }
    }
    expect(inputIds).toEqual([
      "startingCash",
      "turnTimerSeconds",
      "salaryAndTax",
      "toggles",
      "sellBackAndMortgage",
    ]);
  });

  it("renders dedicated trade offer messages with terms, fairness, expiry, and role actions", () => {
    const session = makeSession("classic");
    session.state.properties[1]!.ownerId = "u1"; // Lidl
    session.state.properties[3]!.ownerId = "u2"; // Walmart
    session.state.properties[1]!.buildingLevel = 0;
    const trade = {
      id: "trade-1",
      fromPlayerId: "u1",
      toPlayerId: "u2",
      offer: { cash: 100, properties: [1] },
      request: { cash: 0, properties: [3] },
      createdAtMs: 1000,
    };
    const view = buildTradeOfferMessage(session, trade);
    const desc = view.embeds[0]!.data.description ?? "";
    expect(view.embeds[0]!.data.title).toBe("🤝 Trade offer · Alice → Bob");
    expect(desc).toContain("**Alice gives:** $100 + Lidl (#1, Supermarkets)");
    expect(desc).toContain("**Bob gives:** Walmart (#3, Supermarkets)");
    expect(desc).toContain("**Fairness:** Balanced");
    expect(desc).toContain("when **Alice** rolls or ends their turn");
    expect(desc).toContain("**Bob** can accept or decline; **Alice** can withdraw");
    expect(view.content).toContain("<@u2>");
    expect(view.allowedMentions).toEqual({ users: ["u2"] });
    expect(view.components).toHaveLength(1);
    expect(buttonJson(view.components[0]!).map((b) => [b.label, b.style])).toEqual([
      ["Accept trade", ButtonStyle.Success],
      ["Decline", ButtonStyle.Secondary],
      ["Withdraw offer", ButtonStyle.Secondary],
    ]);

    const accepted = buildTradeOfferSettledView(session, trade, "accepted", { actorName: "Bob" });
    expect(accepted.content).toBe("Trade accepted by **Bob**.");
    expect(accepted.components).toEqual([]);
    expect(accepted.embeds[0]!.data.description).toContain("Accepted by **Bob**");
    expect(accepted.embeds[0]!.data.description).toContain("Alice gives:** $100 + Lidl");
    expect(accepted.embeds[0]!.data.description).toContain("Bob gives:** Walmart");

    const expired = buildTradeOfferSettledView(session, trade, "expired", {
      expiryReason: "Offer expired when **Alice** rolled.",
    });
    expect(expired.content).toBe("Offer expired when **Alice** rolled.");
    expect(expired.components).toEqual([]);
    expect(expired.allowedMentions).toEqual({ users: [] });

    // Two pending offers each get their own message addressed to their own recipient.
    const trade2 = { ...trade, id: "trade-2", toPlayerId: "u3", request: { cash: 0, properties: [] } };
    session.state.players[2]!.cash = 5000;
    const view2 = buildTradeOfferMessage(session, trade2);
    expect(view2.content).toContain("<@u3>");
    expect(view2.allowedMentions).toEqual({ users: ["u3"] });
  });

  it("shows read-only trade explanations and disables Send with visible reasons", () => {
    const session = makeSession("classic");
    const draft: TradeDraft = {
      fromPlayerId: "u1",
      toPlayerId: null,
      offer: { cash: 0, properties: [] },
      request: { cash: 0, properties: [] },
    };
    const noPartner = buildTradeBuilderView(session, draft);
    expect(noPartner.embeds[0]!.data.description).toContain("Can't send yet — Select a trade partner first.");
    const noPartnerButtons = buttonJson(noPartner.components[noPartner.components.length - 1]!);
    expect(noPartnerButtons.find((b) => b.label === "Send offer")?.disabled).toBe(true);

    const empty = buildTradeBuilderView(session, { ...draft, toPlayerId: "u2" });
    expect(empty.embeds[0]!.data.description).toContain("Can't send yet");
    expect(empty.embeds[0]!.data.description).toContain("Trade cannot be completely empty");
    const emptyButtons = buttonJson(empty.components[empty.components.length - 1]!);
    expect(emptyButtons.find((b) => b.label === "Send offer")?.disabled).toBe(true);

    const unbalanced = buildTradeBuilderView(session, {
      ...draft,
      toPlayerId: "u2",
      offer: { cash: 100, properties: [] },
      request: { cash: 0, properties: [] },
    });
    expect(unbalanced.embeds[0]!.data.description).toContain("Can't send yet");
    const unbalancedButtons = buttonJson(unbalanced.components[unbalanced.components.length - 1]!);
    expect(unbalancedButtons.find((b) => b.label === "Send offer")?.disabled).toBe(true);

    const valid = buildTradeBuilderView(session, {
      ...draft,
      toPlayerId: "u2",
      offer: { cash: 100, properties: [] },
      request: { cash: 100, properties: [] },
    });
    expect(valid.embeds[0]!.data.description).toContain("Ready to send.");
    expect(buttonJson(valid.components[valid.components.length - 1]!).find((b) => b.label === "Send offer")?.disabled).toBe(false);

    // Open incoming/outgoing offers are listed with a link to their public offer message.
    session.state.pendingTrades.push({
      id: "trade-9",
      fromPlayerId: "u2",
      toPlayerId: "u1",
      offer: { cash: 100, properties: [] },
      request: { cash: 100, properties: [] },
      createdAtMs: 1,
    });
    session.tradeMessageIds = new Map([["trade-9", "msg-9"]]);
    const withOffers = buildTradeBuilderView(session, draft);
    const offersDesc = withOffers.embeds[0]!.data.description ?? "";
    expect(offersDesc).toContain("Your open offers:");
    expect(offersDesc).toContain("Incoming from **Bob**");
    expect(offersDesc).toContain("discord.com/channels/guild-1/chan-1/msg-9");

    session.state.phase = { kind: "post_roll" };
    const readOnly = buildTradeBuilderView(session, draft);
    expect(readOnly.components).toEqual([]);
    expect(readOnly.embeds[0]!.data.title).toContain("Trading unavailable");
    expect(readOnly.embeds[0]!.data.description).toContain("Trades can only be proposed");
    expect(readOnly.embeds[0]!.data.description).toContain("Trading opens on your turn");
  });

  it("applies one-green button grammar and the More actions select across phases", () => {
    const session = makeSession("classic");
    const moreOptions = (rows: any[]) => selectJson(rows[rows.length - 1]!).options!.map((o) => o.value);

    let rows = buildActionRows(session);
    expect(rows.length).toBeLessThanOrEqual(5);
    expect(buttonJson(rows[0]!).map((b) => [b.label, b.style])).toEqual([
      ["Roll Dice", ButtonStyle.Success],
      ["Manage", ButtonStyle.Primary],
      ["Trade", ButtonStyle.Secondary],
    ]);
    expect(moreOptions(rows)).toEqual(["pause", "companies", "surrender", "rules"]);
    expect(selectJson(rows[1]!).custom_id).toBe("mono:more:g-ui");
    const allButtons = rows
      .flatMap((r: any) => r.toJSON().components as any[])
      .filter((c: any) => "style" in c);
    expect(allButtons.some((b: any) => b.style === ButtonStyle.Danger)).toBe(false);
    expect(allButtons.filter((b: any) => b.style === ButtonStyle.Success)).toHaveLength(1);

    session.state.phase = { kind: "jail_turn" };
    session.state.players[0]!.getOutOfJailFreeCards = 1;
    rows = buildActionRows(session);
    expect(buttonJson(rows[0]!).map((b) => [b.label, b.style])).toEqual([
      ["Roll Doubles", ButtonStyle.Success],
      ["Pay $500", ButtonStyle.Primary],
      ["Use Free Card", ButtonStyle.Secondary],
    ]);
    expect(moreOptions(rows)).toEqual(["manage", "trade", "pause", "companies", "surrender", "rules"]);

    session.state.phase = { kind: "buy_decision", playerId: "u1", position: 39, price: 4000 };
    session.state.players[0]!.cash = 100;
    rows = buildActionRows(session);
    const buyRow = buttonJson(rows[0]!);
    expect(buyRow.map((b) => [b.label, b.style])).toEqual([
      ["Buy $4,000", ButtonStyle.Success],
      ["Decline → Auction", ButtonStyle.Secondary],
      ["Trade", ButtonStyle.Secondary],
    ]);
    expect(buyRow[0]!.disabled).toBe(true);
    expect(buyRow.some((b) => b.style === ButtonStyle.Danger)).toBe(false);

    session.state.phase = { kind: "post_roll" };
    session.state.extraTurnGranted = false;
    rows = buildActionRows(session);
    expect(buttonJson(rows[0]!).map((b) => [b.label, b.style])).toEqual([
      ["End Turn", ButtonStyle.Success],
      ["Manage", ButtonStyle.Primary],
    ]);
    expect(moreOptions(rows)).toEqual(["pause", "companies", "surrender", "rules"]);
    session.state.extraTurnGranted = true;
    expect(buttonJson(buildActionRows(session)[0]!)[0]!.label).toBe("Roll Again");

    session.state.phase = {
      kind: "debt",
      debtorId: "u1",
      creditorId: "u2",
      amountOwed: 5000,
      reason: "Microsoft",
      isRent: true,
      deadlineMs: 61_000,
      onResolved: { type: "post_roll" },
    };
    session.state.players[0]!.cash = 100;
    rows = buildActionRows(session);
    const debtRow = buttonJson(rows[0]!);
    expect(debtRow.map((b) => [b.label, b.style])).toEqual([
      ["Pay $5,000", ButtonStyle.Success],
      ["Raise cash", ButtonStyle.Primary],
      ["Trade", ButtonStyle.Secondary],
    ]);
    expect(debtRow[0]!.disabled).toBe(true);
    expect(moreOptions(rows)).toEqual(["pause", "companies", "surrender", "rules"]);
  });

  it("labels auction increments by resulting total and passes neutrally", () => {
    const session = makeSession("classic");
    session.state.phase = { kind: "buy_decision", playerId: "u1", position: 1, price: 600 };
    declineProperty(session.state, "u1", 1000);
    const auction = session.state.phase as any;
    if (auction.kind !== "auction") throw new Error("expected auction");
    auction.hasBid = true;
    auction.currentBid = 700;
    auction.highestBidderId = "u2";
    auction.eligibleOrder = ["u2", "u3"];
    auction.currentBidderIndex = 1;
    auction.deadlineMs = Date.now() + 15_000;
    session.auctionImage = null;
    const view = buildAuctionMessage(session);
    expect(buttonJson(view.components[0]!).map((b) => [b.label, b.style])).toEqual([
      ["Bid $702", ButtonStyle.Success],
      ["Bid $710", ButtonStyle.Secondary],
      ["Bid $750", ButtonStyle.Secondary],
      ["Bid $800", ButtonStyle.Secondary],
    ]);
    expect(buttonJson(view.components[1]!).map((b) => [b.label, b.style])).toEqual([
      ["Custom bid…", ButtonStyle.Secondary],
      ["Pass", ButtonStyle.Secondary],
    ]);
    expect(selectJson(view.components[2]!).custom_id).toBe("mono:more:g-ui");
    const content = view.content ?? "";
    expect(content).toContain("<@u3>");
    expect(content).toContain("current $700");
    expect(content).toContain("minimum $702");
    expect(content).toContain("Auto-passes at 0.");
    const desc = view.embeds[0]!.data.description ?? "";
    expect(desc).toContain("Current bid: **$700** · <@u2>");
    expect(desc).toContain("Next minimum: **$702**");
    expect(desc).not.toContain("Next bidder");
    expect(desc).not.toContain("Timeout");
    expect(desc).not.toContain("90% off");

    // The deed PNG is rendered once per auction and reused across bid updates.
    const firstBuffer = view.files![0]!.attachment;
    const second = buildAuctionMessage(session, { ping: false });
    expect(second.files![0]!.attachment).toBe(firstBuffer);
    expect(second.content).not.toContain("<@");
    expect(second.content).toContain("Carol");
  });

  it("renders casino pick states as text, disables extra picks at 3, and uses neutral Pass/skip", () => {
    const session = makeSession("classic");
    session.state.phase = { kind: "casino", playerId: "u1", betAmount: 1000 };
    session.casinoPicks.set("u1", [2, 5]);
    let rows = buildActionRows(session);
    expect(buttonJson(rows[0]!).map((b) => b.label)).toEqual(["1", "2 ✓", "3"]);
    expect(buttonJson(rows[0]!)[1]!.style).toBe(ButtonStyle.Primary);
    expect(buttonJson(rows[0]!)[0]!.style).toBe(ButtonStyle.Secondary);
    expect(buttonJson(rows[1]!).map((b) => b.label)).toEqual(["4", "5 ✓", "6"]);
    expect(buttonJson(rows[2]!).map((b) => [b.label, b.style])).toEqual([
      ["Bet $1,000 (3×)", ButtonStyle.Success],
      ["Skip Casino", ButtonStyle.Secondary],
    ]);
    session.casinoPicks.set("u1", [2, 4, 5]);
    rows = buildActionRows(session);
    const buttons = [...buttonJson(rows[0]!), ...buttonJson(rows[1]!)];
    expect(buttons.find((b) => b.label === "1")?.disabled).toBe(true);
    expect(buttons.find((b) => b.label === "2 ✓")?.disabled).toBe(false);
    expect(buttons.find((b) => b.label === "6")?.disabled).toBe(true);
  });

  it("renders paused and pause-vote rows with one primary and neutral decline", () => {
    const session = makeSession("classic");
    session.state.paused = true;
    let rows = buildActionRows(session);
    expect(buttonJson(rows[0]!).map((b) => [b.label, b.style])).toEqual([
      ["Confirm Resume", ButtonStyle.Success],
    ]);
    expect(rows.length).toBeLessThanOrEqual(5);
    session.state.paused = false;
    session.state.pauseVote = {
      requestedBy: "u1",
      approvals: ["u1"],
      startedAtMs: 1000,
      deadlineMs: 31_000,
    };
    rows = buildActionRows(session);
    expect(buttonJson(rows[0]!).map((b) => [b.label, b.style])).toEqual([
      ["Approve Pause", ButtonStyle.Success],
      ["Decline Pause", ButtonStyle.Secondary],
    ]);
    // Turn-clock-frozen phases only show the vote row + More (no phase actions).
    expect(rows).toHaveLength(2);
    expect(buttonJson(rows[1]!).map((b) => b.label)).not.toContain("Roll Dice");
    const content = formatTurnTimerContent(session, 11_000, false);
    expect(content).toContain("Pause vote");
    expect(content).toContain("Declines at 0.");

    // Auctions keep their deadline during a pause vote: bid/pass controls stay available.
    session.state.phase = {
      kind: "auction",
      position: 1,
      reason: "declined",
      originPlayerId: "u1",
      openingBid: 60,
      currentBid: 60,
      highestBidderId: null,
      eligibleOrder: ["u2", "u3"],
      currentBidderIndex: 0,
      passedPlayerIds: [],
      increments: [2, 10, 50, 100],
      hasBid: false,
      deadlineMs: 31_000,
      resumePhase: "post_roll",
    };
    rows = buildActionRows(session);
    expect(rows).toHaveLength(4); // vote + bid row + custom/pass row + More
    expect(buttonJson(rows[0]!).map((b) => b.label)).toEqual(["Approve Pause", "Decline Pause"]);
    expect(buttonJson(rows[1]!).map((b) => b.label)).toEqual([
      "Bid $60",
      "Bid $62",
      "Bid $70",
      "Bid $110",
      "Bid $160",
    ]);
    expect(buttonJson(rows[2]!).map((b) => b.label)).toEqual(["Custom bid…", "Pass"]);
    expect(selectJson(rows[3]!).custom_id).toBe("mono:more:g-ui");

    // Debts also keep their own deadline: Pay/Raise cash/Trade remain visible.
    session.state.phase = {
      kind: "debt",
      debtorId: "u1",
      creditorId: "u2",
      amountOwed: 5000,
      reason: "Microsoft",
      isRent: true,
      deadlineMs: 31_000,
      onResolved: { type: "post_roll" },
    };
    rows = buildActionRows(session);
    expect(rows).toHaveLength(3); // vote + pay/raise/trade row + More
    expect(buttonJson(rows[0]!).map((b) => b.label)).toEqual(["Approve Pause", "Decline Pause"]);
    expect(buttonJson(rows[1]!).map((b) => b.label)).toEqual([
      "Pay $5,000",
      "Raise cash",
      "Trade",
    ]);
    expect(rows.every((r) => r.toJSON().components.length <= 5)).toBe(true);
  });

  it("offers Sell in the Manage hub and opens a debt-focused Raise cash hub", () => {
    const session = makeSession("classic");
    session.state.properties[1]!.ownerId = "u1"; // Lidl
    session.state.properties[3]!.ownerId = "u1"; // Walmart
    session.state.properties[1]!.buildingLevel = 2;
    session.state.properties[3]!.buildingLevel = 2;
    // Even build: both at level 2 are sellable.
    expect(getSellableProperties(session.state, "u1").map((s) => s.position)).toEqual([1, 3]);
    session.state.properties[1]!.buildingLevel = 1;
    expect(getSellableProperties(session.state, "u1").map((s) => s.position)).toEqual([3]);

    session.state.properties[1]!.buildingLevel = 2;
    const hub = buildManagePortfolioView(session, "u1");
    expect(hub.embeds[0]!.data.title).toBe("🏢 Manage companies");
    expect(buttonJson(hub.components[0]!).map((b) => [b.label, b.style])).toEqual([
      ["Build (2)", ButtonStyle.Success],
      ["Sell (2)", ButtonStyle.Primary],
      ["Mortgage (0)", ButtonStyle.Secondary],
      ["Unmortgage (0)", ButtonStyle.Secondary],
    ]);
    const sellList = buildPortfolioActionButtonsView(session, "u1", "sell");
    const sellIds = sellList.components.flatMap((row) =>
      row.toJSON().components.map((c: any) => c.custom_id ?? ""),
    );
    expect(sellIds).toContain("mono:mgr:do:sell:1:g-ui");
    expect(sellIds).toContain("mono:mgr:do:sell:3:g-ui");
    expect(buttonJson(sellList.components[0]!)).toHaveLength(2);
    expect(buttonJson(sellList.components[0]!).every((b) => b.style !== ButtonStyle.Danger)).toBe(true);

    // Debt mode: Raise cash hub puts Sell and Mortgage first with an explicit shortfall line.
    session.state.players[0]!.cash = 200;
    session.state.phase = {
      kind: "debt",
      debtorId: "u1",
      creditorId: "u2",
      amountOwed: 5000,
      reason: "Microsoft",
      isRent: true,
      deadlineMs: 61_000,
      onResolved: { type: "post_roll" },
    };
    const debtHub = buildManagePortfolioView(session, "u1", { debtMode: true });
    expect(debtHub.embeds[0]!.data.description).toContain(
      "Sell branches or mortgage companies to cover $5,000 (shortfall $4,800).",
    );
    const debtLabels = buttonJson(debtHub.components[0]!);
    expect(debtLabels.map((b) => b.label)).toEqual([
      "Sell (2)",
      "Mortgage (0)",
      "Unmortgage (0)",
      "Build (0)",
    ]);
    expect(debtLabels[0]!.style).toBe(ButtonStyle.Success);
    expect(debtLabels[1]!.style).toBe(ButtonStyle.Primary);
  });

  it("disables deed actions with visible reasons when the owner cannot act", () => {
    const session = makeSession("classic");
    session.state.properties[1]!.ownerId = "u1";
    session.state.properties[3]!.ownerId = "u1";
    // It is Alice's turn and she owns the full group: build enabled.
    let deed = buildPropertyDeedMessageView(session, "u1", 1);
    let buttons = buttonJson(deed.components[0]!);
    expect(buttons.find((b) => b.label?.startsWith("Build"))?.disabled).toBe(false);
    expect(buttons.find((b) => b.label?.startsWith("Mortgage"))?.disabled).toBe(false);
    expect(buttons.find((b) => b.label?.startsWith("Sell"))?.disabled).toBe(true);
    expect(deed.embeds[0]!.data.description).toContain("Unavailable:");
    expect(deed.embeds[0]!.data.description).toContain("Sell — no branches to sell");
    expect(deed.files?.[0]?.description).toContain("Deed card for Lidl (#1)");
    expect(deed.files?.[0]?.description?.length).toBeLessThanOrEqual(1024);

    // Bob's turn: Alice's build/mortgage are disabled with the turn reason.
    session.state.currentPlayerIndex = 1;
    deed = buildPropertyDeedMessageView(session, "u1", 1);
    buttons = buttonJson(deed.components[0]!);
    expect(buttons.find((b) => b.label?.startsWith("Build"))?.disabled).toBe(true);
    expect(buttons.find((b) => b.label?.startsWith("Mortgage"))?.disabled).toBe(true);
    expect(deed.embeds[0]!.data.description).toContain("it's Bob's turn");
    for (const button of buttons) expect(button.style).not.toBe(ButtonStyle.Danger);
  });

  it("shows tax debt details when payment opened a debt and paid details when covered", async () => {
    const session = makeSession("classic");
    session.state.players[0]!.position = 4; // Income Tax
    session.state.players[0]!.cash = 500;
    session.state.phase = {
      kind: "debt",
      debtorId: "u1",
      creditorId: null,
      amountOwed: 2000,
      reason: "Income Tax",
      isRent: false,
      deadlineMs: Date.now() + 60_000,
      onResolved: { type: "post_roll" },
    };
    const debtView = await buildRollLandingMessage(session, [
      {
        seq: 1,
        timestampMs: 1000,
        round: 1,
        type: "debt_opened",
        message: "Alice owes $2,000 (Income Tax).",
        playerId: "u1",
        data: { amountOwed: 2000, shortfall: 1500, creditorId: null },
      },
    ]);
    const debtEmbed = debtView.embeds[0]!;
    expect(debtEmbed.data.title).toContain("Income Tax — not paid yet");
    const debtFields = Object.fromEntries((debtEmbed.data.fields ?? []).map((f) => [f.name, f.value]));
    expect(debtFields["Owed"]).toBe("**$2,000**");
    expect(debtFields["Shortfall"]).toBe("**$1,500**");
    expect(debtFields["Deadline"]).toBeTruthy();
    expect(debtFields["Amount paid"]).toBeUndefined();
    expect(debtEmbed.data.description).toContain("Sell branches or mortgage companies");
    expect(debtEmbed.data.description).toContain("raise cash");

    session.state.phase = { kind: "post_roll" };
    session.state.players[0]!.cash = 13_000;
    const paidView = await buildRollLandingMessage(session, []);
    const paidEmbed = paidView.embeds[0]!;
    const paidFields = Object.fromEntries((paidEmbed.data.fields ?? []).map((f) => [f.name, f.value]));
    expect(paidFields["Amount paid"]).toBe("**$2,000**");
    expect(paidFields["Cash left"]).toBe("**$13,000**");
    expect(paidFields["Owed"]).toBeUndefined();
  });

  it("adds state-generated alt text, a Text board field, and accessible status content", async () => {
    const session = makeSession("classic");
    session.state.properties[1]!.ownerId = "u1";
    session.state.properties[3]!.ownerId = "u1";
    session.state.properties[3]!.buildingLevel = 2;
    session.state.players[0]!.inJail = true;
    const game = await buildGameView(session, 1000);
    const boardAlt = game.files?.[0]?.description ?? "";
    expect(boardAlt).toContain("Monopolymon board, Round 1 Classic");
    expect(boardAlt).toContain("Alice's turn");
    expect(boardAlt).toContain("In jail");
    expect(boardAlt).toContain("owns Lidl (#1), Walmart (#3) (2 branches)");
    expect(boardAlt).toContain("Bob ($15,000) at #0 GO");
    expect(boardAlt.length).toBeLessThanOrEqual(1024);
    const playersDesc = game.embeds[0]!.data.description ?? "";
    expect(playersDesc).toContain("companies");
    expect(playersDesc).not.toContain("prop.");
    expect(playersDesc).toContain("In jail");
    expect(game.embeds[0]!.data.title).toBe("Round 1 · Classic");

    const status = await buildStatusView(session, "u2", 1000);
    expect(status.content).toContain("Alice");
    const textBoardFields =
      status.embeds[0]!.data.fields?.filter((f) => f.name?.startsWith("Text board")) ?? [];
    expect(textBoardFields.length).toBeGreaterThanOrEqual(1);
    for (const field of textBoardFields) expect(field.value.length).toBeLessThanOrEqual(1024);
    const textBoard = textBoardFields.map((f) => f.value).join("\n");
    expect(textBoard).toContain("Supermarkets:");
    expect(textBoard).toContain("#1 Lidl:Alice");
    expect(textBoard).toContain("#3 Walmart:Alice (2 branches)");
    expect(textBoard).toContain("#5 Visa:unowned");
    expect(textBoard).toContain("#25 PayPal:unowned");
    expect(status.embeds[0]!.data.fields!.length).toBeLessThanOrEqual(25);
  });

  it("packs the Text board into bounded fields without dropping groups under long player names", async () => {
    const session = makeSession("classic");
    session.state.players[0]!.name = `Alice-${"A".repeat(32)}`;
    session.state.players[1]!.name = `Bob-${"B".repeat(32)}`;
    session.state.players[2]!.name = `Carol-${"C".repeat(32)}`;
    const positions = Object.keys(session.state.properties).map(Number);
    positions.forEach((pos, index) => {
      const prop = session.state.properties[pos]!;
      prop.ownerId = index % 2 === 0 ? "u1" : "u2";
      prop.mortgaged = index % 7 === 0;
      prop.buildingLevel = index % 5 === 0 ? 2 : 0;
    });
    const status = await buildStatusView(session, "u1", 1000);
    const fields = (status.embeds[0]!.data.fields ?? []).filter((f) =>
      f.name?.startsWith("Text board"),
    );
    expect(fields.length).toBeGreaterThanOrEqual(1);
    for (const field of fields) expect(field.value.length).toBeLessThanOrEqual(1024);
    expect(status.embeds[0]!.data.fields!.length).toBeLessThanOrEqual(25);
    const combined = fields.map((f) => f.value).join("\n");
    for (const group of Object.values(PROPERTY_GROUPS)) {
      expect(combined).toContain(`**${group.name}:**`);
    }
    for (const company of COMPANY_SPACES) {
      expect(combined).toContain(`#${company.position} ${company.name}:`);
    }
  });

  it("adds a Timeouts & auto-play rules topic and updates rules wording", () => {
    expect(RULE_TOPICS.map((t) => t.name)).toContain("Timeouts & auto-play");
    expect(RULE_TOPICS.map((t) => t.name)).toContain("Auctions & opening bid");
    expect(RULE_TOPICS.map((t) => t.name)).toContain("Mortgages & expiry");
    const timeoutBody = buildRulesEmbed("timeouts").data.description ?? "";
    expect(timeoutBody).toContain("3 consecutive missed turns bankrupt");
    expect(timeoutBody).toContain("pre-roll and Jail auto-roll");
    expect(timeoutBody).toContain("buy declines to auction");
    expect(timeoutBody).toContain("Casino auto-skips");
    expect(timeoutBody).toContain("Triple jumps to GO");
    expect(timeoutBody).toContain("inherit the same turn deadline");
    expect(timeoutBody).toContain("proposals per turn");
    const tradingBody = buildRulesEmbed("trading").data.description ?? "";
    expect(tradingBody).toContain("including while in Jail");
    expect(tradingBody).toContain("up to 3 pending offers");
    const auctionsBody = buildRulesEmbed("auctions").data.description ?? "";
    expect(auctionsBody).toContain("10% of list price");
    expect(auctionsBody).not.toContain("90% off");
    expect(auctionsBody).toContain("+$2");
    const mortgagesBody = buildRulesEmbed("mortgages").data.description ?? "";
    expect(mortgagesBody).toContain("7 rounds");
    const customTimeoutBody =
      buildRulesEmbed(
        "timeouts",
        createRulesConfig("custom", { turnTimerSeconds: 30 }),
      ).data.description ?? "";
    expect(customTimeoutBody).toContain("30 seconds");
    expect(customTimeoutBody).not.toContain("75 seconds");
    const rulesCmd = getCommandPayloads().find((c) => c.name === "mp-rules");
    expect((rulesCmd?.options?.[0] as any)?.choices?.map((c: any) => c.value)).toContain("timeouts");
  });

  it("applies terminology and full-dollar copy across core views", async () => {
    const session = makeSession("classic");
    session.state.players[0]!.position = 37;
    session.state.players[0]!.inJail = false;
    const game = await buildGameView(session, 1000);
    const desc = game.embeds[0]!.data.description ?? "";
    expect(desc).toContain("at #37");
    expect(desc).toContain("0 companies");
    expect(desc).not.toContain("prop.");
    expect(desc).not.toContain("BOT");
    const companyEmbed = buildCompanyEmbed(getCompany(39));
    expect(companyEmbed.data.description).toContain("Group:");
    expect(companyEmbed.data.fields?.find((f) => f.name === "Opening auction (10% of list)")?.value).toBe("$400");
    expect(companyEmbed.data.fields?.some((f) => f.name?.includes("10%"))).toBe(true);
    expect(buildCompanyEmbed(getCompany(39)).data.title).toContain("Microsoft");
    const notice = buildActionNoticeMessage(session, [
      { seq: 1, timestampMs: 1, round: 1, type: "property_bought", message: "Alice bought Apple.", data: { position: 37 } },
    ]);
    expect(notice.embeds[0]!.data.title).toBe("🏢 Apple purchased");
    expect(notice.content).not.toContain("<@");
    expect(notice.allowedMentions).toEqual({ users: [] });
  });

  it("preserves paused and game-over footers in /status and shows the rematch CTA", async () => {
    const session = makeSession("classic");
    session.state.paused = true;
    session.state.resumeConfirmations = ["u2"];
    const pausedStatus = await buildStatusView(session, "u1", 1000);
    const pausedFooter = pausedStatus.embeds[0]!.data.footer?.text ?? "";
    expect(pausedFooter).toContain("Paused");
    expect(pausedFooter).toContain("Private view");
    expect(pausedStatus.content).toContain("Game paused");

    session.state.paused = false;
    session.state.phase = { kind: "game_over", winnerIds: ["u1"], winningTeam: null };
    const game = await buildGameView(session, 1000);
    const cta = game.embeds[0]!.data.footer?.text ?? "";
    expect(cta).toContain("/mp-create");
    expect(cta).toContain("/mp-profile");
    const overStatus = await buildStatusView(session, "u1", 1000);
    expect(overStatus.embeds[0]!.data.footer?.text).toContain("/mp-create");
    expect(overStatus.components).toEqual([]);
  });
});

describe("Discord views & component limits", () => {
  it("builds valid lobby view within Discord limits", () => {
    const lobby: LobbyState = {
      id: "l1",
      guildId: "guild-1",
      channelId: "chan-1",
      messageId: null,
      hostId: "u1",
      mode: "team2v2",
      customRules: {},
      players: [{ id: "u1", name: "Alice", team: 0 }],
      nextBotSeq: 1,
      createdAtMs: 0,
    };
    const view = buildLobbyView(lobby, "vintage");
    expect(view.embeds).toHaveLength(1);
    expect(view.components.length).toBeLessThanOrEqual(5);
    for (const row of view.components) {
      expect(row.components.length).toBeLessThanOrEqual(5);
    }
  });

  it("builds separate Roll + Landed Space message and separate Auction message with pings", async () => {
    const session = makeSession("classic");
    const rolled = rollDice(session.state, "u1", 1000, createSeededRng(7));
    expect(rolled.ok).toBe(true);

    const rollMsg = await buildRollLandingMessage(session, rolled.events);
    expect(rollMsg.embeds).toHaveLength(1); // Merged landing embed: roll line + destination + spotlight
    expect(rollMsg.files).toHaveLength(1); // single crisp spotlight PNG combining board + arrow + zoomed card!
    // The roller just clicked: roll/landing never re-pings them.
    expect(rollMsg.content).toContain("Alice");
    expect(rollMsg.content).not.toContain("<@u1>");
    expect(rollMsg.allowedMentions).toEqual({ users: [] });
    expect(rollMsg.embeds[0]!.data.description).toContain("🎲");
    expect(rollMsg.files?.[0]?.description).toContain("Monopolymon spotlight");
    expect(rollMsg.files?.[0]?.description?.length).toBeLessThanOrEqual(1024);

    session.state.phase = { kind: "buy_decision", playerId: "u1", position: 1, price: 600 };
    declineProperty(session.state, "u1", 1100);
    const aucMsg = buildAuctionMessage(session);
    expect(aucMsg.content).toContain("<@u2>"); // pings next bidder!
    expect(aucMsg.files).toHaveLength(1);
    expect(aucMsg.components[0]!.toJSON().components.map((c) => ("label" in c ? c.label : ""))).toEqual([
      "Bid $60",
      "Bid $62",
      "Bid $70",
      "Bid $110",
      "Bid $160",
    ]);
    expect(aucMsg.embeds[0]!.data.description).toContain("10% of list");
    expect(aucMsg.embeds[0]!.data.description).not.toContain("90% off");
    expect(aucMsg.embeds[0]!.data.description).not.toContain("Timeout");
    expect(aucMsg.files?.[0]?.description).toContain("Auction deed for Lidl");
  });

  it("renders auction buttons with opening bid + [$2, +$10, +$50, +$100] increments", async () => {
    const session = makeSession("classic");
    session.state.phase = { kind: "buy_decision", playerId: "u1", position: 1, price: 600 };
    declineProperty(session.state, "u1", 1000);

    const view = await buildGameView(session, 1500);
    expect(view.files).toHaveLength(1);
    expect(view.components.length).toBeLessThanOrEqual(5);

    const firstRowLabels = view.components[0]!.toJSON().components.map((c) => ("label" in c ? c.label : ""));
    expect(firstRowLabels).toEqual(["Bid $60", "Bid $62", "Bid $70", "Bid $110", "Bid $160"]);

    const secondRowLabels = view.components[1]!.toJSON().components.map((c) => ("label" in c ? c.label : ""));
    expect(secondRowLabels).toEqual(["Custom bid…", "Pass"]);
  });

  it("renders casino, debt, speed_bus, speed_triple, and game_over views within Discord limits", async () => {
    const session = makeSession("speed");

    // Casino
    session.state.phase = { kind: "casino", playerId: "u1", betAmount: 1000 };
    session.casinoPicks.set("u1", [2, 5]);
    let view = await buildGameView(session, 1000);
    expect(view.components.length).toBeLessThanOrEqual(5);

    // Speed BUS
    session.state.phase = { kind: "speed_bus_choice", playerId: "u1", die1: 3, die2: 5 };
    view = await buildGameView(session, 1000);
    expect(view.components.length).toBeLessThanOrEqual(5);

    // Speed Triple (2 select menus covering 0-19 and 20-39)
    session.state.phase = { kind: "speed_triple_choice", playerId: "u1" };
    view = await buildGameView(session, 1000);
    expect(view.components).toHaveLength(3); // two selects + More actions

    // Debt
    session.state.phase = {
      kind: "debt",
      debtorId: "u1",
      creditorId: "u2",
      amountOwed: 5000,
      reason: "Microsoft",
      isRent: true,
      deadlineMs: 61_000,
      onResolved: { type: "post_roll" },
    };
    view = await buildGameView(session, 1000);
    expect(view.components.length).toBeLessThanOrEqual(5);

    // Game Over
    session.state.phase = { kind: "game_over", winnerIds: ["u1"], winningTeam: null };
    view = await buildGameView(session, 1000);
    expect(view.components).toHaveLength(0);
  });

  it("builds company, rent calculator, and rules embeds", () => {
    expect(buildCompanyEmbed(getCompany(39)).data.title).toContain("Microsoft");
    expect(buildRentCalcEmbed(getCompany(12)).data.title).toContain("DHL");
    expect(buildRulesEmbed("auctions").data.description).toContain("+$2");
    expect(buildRulesEmbed("auctions").data.description).toContain("10%");
    const modesBody = buildRulesEmbed("modes").data.description ?? "";
    expect(modesBody).toContain("9 configurable table settings");
    expect(modesBody).not.toContain("12 configurable");
  });

  it("formats live turn & auction countdown timer lines with progress bar and low-time warning", () => {
    const session = makeSession("classic");
    session.state.turnStartedAtMs = 0;

    const plenty = formatTurnTimerContent(session, 15_000, true);
    expect(plenty).toContain("<@u1>");
    expect(plenty).toContain("60s");
    expect(plenty).toContain("⏱");
    expect(plenty).toContain("Roll to move");
    expect(plenty).not.toContain("<t:");

    const urgent = formatTurnTimerContent(session, 65_000, true);
    expect(urgent).toContain("10s");
    expect(urgent).toContain("⚠️");

    session.state.phase = { kind: "buy_decision", playerId: "u1", position: 1, price: 600 };
    declineProperty(session.state, "u1", 10_000);
    const aucTimer = formatAuctionTimerContent(session, 14_000, true);
    expect(aucTimer).toContain("<@u2>");
    expect(aucTimer).toContain("16s");
    expect(aucTimer).toContain("Lidl");
    expect(aucTimer).not.toContain("<t:");
  });
});

describe("View hardening & regression tests", () => {
  it("calculates Finance rent correctly for 1-4 owned Finance companies", () => {
    const financePositions = [5, 15, 25, 35];
    for (const position of financePositions) {
      const company = getCompany(position);
      expect(company.group).toBe("finance");
      const desc = buildRentCalcEmbed(company).data.description ?? "";
      expect(desc).toContain("1 Finance owned: **$250**");
      expect(desc).toContain("2 Finance owned: **$500**");
      expect(desc).toContain("3 Finance owned: **$1,000**");
      expect(desc).toContain("4 Finance owned: **$2,000**");
    }
  });

  function chanceDrawnEvent(
    cardId: string,
    title: string,
    description: string,
    position = 7,
  ): GameEvent {
    return {
      seq: 1,
      timestampMs: 1000,
      round: 1,
      type: "chance_drawn",
      message: `Alice drew Chance: ${title} — ${description}`,
      playerId: "u1",
      data: { cardId, position },
    };
  }

  it("surfaces a moving Chance card in the landing embed at a company destination", async () => {
    const session = makeSession("classic");
    const tesla = getCompany(31);
    session.state.players[0]!.position = 31;
    session.state.properties[31]!.ownerId = null;
    session.state.phase = { kind: "buy_decision", playerId: "u1", position: 31, price: tesla.price };
    const description = "Advance to Tesla (#31). Collect salary if you pass GO.";
    const events: GameEvent[] = [
      chanceDrawnEvent("advance_to_tesla", "Advance to Tesla", description),
      {
        seq: 2,
        timestampMs: 1000,
        round: 1,
        type: "player_moved",
        message: "Alice moved to Tesla (#31).",
        playerId: "u1",
        data: { position: 31 },
      },
    ];

    const view = await buildRollLandingMessage(session, events);
    const landEmbed = view.embeds[0]!;
    expect(landEmbed.data.description).toContain("Chance: Advance to Tesla");
    expect(landEmbed.data.description).toContain(description);
    expect(landEmbed.data.title).toContain("is unowned");
    expect(view.files).toHaveLength(1);
  });

  it("frames the Chance tile and arrows to the destination in the landing spotlight", async () => {
    const session = makeSession("classic");
    const tesla = getCompany(31);
    session.state.players[0]!.position = 31;
    session.state.properties[31]!.ownerId = null;
    session.state.phase = { kind: "buy_decision", playerId: "u1", position: 31, price: tesla.price };
    const events: GameEvent[] = [
      chanceDrawnEvent(
        "advance_to_tesla",
        "Advance to Tesla",
        "Advance to Tesla (#31). Collect salary if you pass GO.",
        7,
      ),
    ];
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(1000);
    try {
      const view = await buildRollLandingMessage(session, events);
      const png = view.files?.[0]?.attachment as Buffer;
      expect(Buffer.isBuffer(png)).toBe(true);
      // Same bytes as rendering the Chance card at #7 with the destination (#31) framed.
      const reference = await renderBoardSpotlightPng("modern", session.state, 7, {
        chanceCardId: "advance_to_tesla",
        destinationPosition: 31,
        nowMs: 1000,
      });
      expect(png.equals(reference)).toBe(true);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("surfaces a moving Chance card in the rent branch of the landing embed", async () => {
    const session = makeSession("classic");
    session.state.players[0]!.position = 15; // Mastercard
    session.state.properties[15]!.ownerId = "u2";
    session.state.phase = { kind: "post_roll" };
    const description =
      "Advance to the next Finance company (Visa, Mastercard, PayPal, or Revolut). Pay normal rent if owned.";
    const events: GameEvent[] = [
      chanceDrawnEvent("nearest_finance", "Nearest Finance", description),
      {
        seq: 2,
        timestampMs: 1000,
        round: 1,
        type: "rent_paid",
        message: "Alice paid $250 rent to Bob.",
        playerId: "u1",
        data: { creditorId: "u2", grossRent: 250, taxAmount: 0 },
      },
    ];

    const view = await buildRollLandingMessage(session, events);
    const landEmbed = view.embeds[0]!;
    expect(landEmbed.data.title).toContain("Paid rent to Bob");
    expect(landEmbed.data.description).toContain("Chance: Nearest Finance");
    expect(landEmbed.data.description).toContain(description);
  });

  it("shows the drawn Chance card when the player stays on a Chance space", async () => {
    const session = makeSession("classic");
    session.state.players[0]!.position = 7; // Chance
    session.state.phase = { kind: "post_roll" };
    const events: GameEvent[] = [chanceDrawnEvent("bank_error", "Bank Error", "Collect $1,000 from the bank.")];

    const view = await buildRollLandingMessage(session, events);
    const landEmbed = view.embeds[0]!;
    expect(landEmbed.data.title).toContain("Chance — Bank Error");
    expect(landEmbed.data.description).toContain("Chance: Bank Error");
    expect(landEmbed.data.description).toContain("Collect $1,000 from the bank.");
  });

  it("surfaces a Chance card that moves the player to GO exactly once", async () => {
    const session = makeSession("classic");
    session.state.players[0]!.position = 0; // GO
    session.state.phase = { kind: "post_roll" };
    const events: GameEvent[] = [
      chanceDrawnEvent(
        "advance_to_go",
        "Advance to GO",
        "Move straight to GO. Collect $2,000 salary plus $1,000 landing bonus ($3,000 if salary is active).",
      ),
      {
        seq: 2,
        timestampMs: 1000,
        round: 1,
        type: "player_moved",
        message: "Alice moved to GO.",
        playerId: "u1",
        data: { position: 0 },
      },
    ];

    const view = await buildRollLandingMessage(session, events);
    const landEmbed = view.embeds[0]!;
    const description = landEmbed.data.description ?? "";
    expect(landEmbed.data.title).toContain("Chance — Advance to GO");
    expect(description).toContain("Chance: Advance to GO");
    expect(description.match(/Chance: Advance to GO/g)).toHaveLength(1);
  });

  it("returns a friendly error view when a spectator opens the Trade builder", () => {
    const session = makeSession("classic");
    const draft: TradeDraft = {
      fromPlayerId: "spectator-1",
      toPlayerId: null,
      offer: { cash: 0, properties: [] },
      request: { cash: 0, properties: [] },
    };

    const view = buildTradeBuilderView(session, draft);
    expect(view.components).toHaveLength(0);
    expect(view.allowedMentions).toEqual({ users: [] });
    expect(view.embeds[0]!.data.description).toContain("active player");
  });

  it("sets controlled allowedMentions on every rendered view builder", async () => {
    const session = makeSession("classic");
    session.state.properties[1]!.ownerId = "u1";
    session.state.properties[3]!.ownerId = "u1";
    const rolled = rollDice(session.state, "u1", 1000, createSeededRng(7));
    expect(rolled.ok).toBe(true);

    const lobby: LobbyState = {
      id: "l-meta",
      guildId: "guild-1",
      channelId: "chan-1",
      messageId: null,
      hostId: "u1",
      mode: "classic",
      customRules: {},
      players: [
        { id: "u1", name: "Alice" },
        { id: "u2", name: "Bob" },
      ],
      nextBotSeq: 2,
      createdAtMs: 0,
    };
    const validDraft: TradeDraft = {
      fromPlayerId: "u1",
      toPlayerId: "u2",
      offer: { cash: 0, properties: [] },
      request: { cash: 0, properties: [] },
    };
    const views = [
      buildLobbyView(lobby, "modern"),
      await buildGameView(session, 1000),
      await buildRollLandingMessage(session, rolled.events),
      buildAuctionMessage(session),
      buildAuctionClosedMessage(session, 1, "Sold"),
      buildActionNoticeMessage(session, rolled.events),
      await buildStatusView(session, "spectator-1", 1000),
      buildPropertiesDropdownView(session, "u1"),
      buildPropertiesDropdownView(session, "u1", ALL_PROPERTIES_TARGET),
      buildPropertyDeedMessageView(session, "u1", 1),
      buildUpgradeMenuView(session, "u1"),
      buildUpgradeMenuView(session, "u2"),
      buildMortgageMenuView(session, "u1"),
      buildMortgageMenuView(session, "u2"),
      buildManagePortfolioView(session, "u1"),
      buildManagePortfolioView(session, "u2"),
      buildPortfolioActionButtonsView(session, "u1", "build"),
      buildPortfolioActionButtonsView(session, "u1", "mortgage"),
      buildPortfolioActionButtonsView(session, "u1", "unmortgage"),
      buildTradeBuilderView(session, validDraft),
      buildTradeBuilderView(session, { ...validDraft, fromPlayerId: "ghost" }),
    ];

    for (const view of views) {
      expect(view.allowedMentions).toBeDefined();
      expect(Array.isArray(view.allowedMentions?.users)).toBe(true);
    }
  });

  it("does not add pending-trade rows to game messages and clips offer/builder labels", async () => {
    const session = makeSession("classic");
    const longName = "😀".repeat(32);
    session.state.players[1]!.name = longName;
    session.state.players[2]!.name = longName;
    const pendingTrade = {
      id: "trade-1",
      fromPlayerId: "u1",
      toPlayerId: "u2",
      offer: { cash: 100, properties: [] },
      request: { cash: 0, properties: [] },
      createdAtMs: 1000,
    };
    session.state.pendingTrades.push(pendingTrade);

    const rows = buildActionRows(session);
    expect(Array.isArray(rows)).toBe(true);
    const actionLabels = rows.flatMap((row) =>
      row.toJSON().components.map((c) => ("label" in c ? c.label ?? "" : "")),
    );
    expect(actionLabels.some((l) => l.includes("Accept"))).toBe(false);
    expect(actionLabels.some((l) => l.includes("Surrender"))).toBe(false);
    const moreRow = rows[rows.length - 1]!.toJSON();
    expect(moreRow.components[0]).toMatchObject({ custom_id: "mono:more:g-ui" });

    const offer = buildTradeOfferMessage(session, pendingTrade);
    expect(offer.embeds[0]!.data.title).toContain("😀");
    expect(offer.embeds[0]!.data.title!.length).toBeLessThanOrEqual(256);
    expect(offer.content).toContain("<@u2>");
    expect(offer.allowedMentions).toEqual({ users: ["u2"] });
    const offerLabels = offer.components.flatMap((row) =>
      row.toJSON().components.map((c) => ("label" in c ? c.label ?? "" : "")),
    );
    expect(offerLabels).toEqual(["Accept trade", "Decline", "Withdraw offer"]);
    for (const label of offerLabels) expect(label.length).toBeLessThanOrEqual(80);

    const draft: TradeDraft = {
      fromPlayerId: "u1",
      toPlayerId: "u2",
      offer: { cash: 0, properties: [] },
      request: { cash: 0, properties: [] },
    };
    const tradeView = buildTradeBuilderView(session, draft);
    expect(tradeView.embeds[0]!.data.description!.length).toBeLessThanOrEqual(4096);
    for (const view of [tradeView, buildPropertiesDropdownView(session, "u1")]) {
      for (const row of view.components) {
        const json = row.toJSON();
        if (!("components" in json)) continue;
        for (const component of json.components) {
          if (!("options" in component) || !component.options) continue;
          for (const option of component.options) {
            expect((option.label ?? "").length).toBeLessThanOrEqual(100);
            expect((option.description ?? "").length).toBeLessThanOrEqual(100);
          }
        }
      }
    }
  });

  it("keeps embeds, fields, and component labels within Discord limits for pathological names", async () => {
    const session = makeSession("classic");
    const hugeName = "x".repeat(5000);
    session.state.players[0]!.name = hugeName;
    session.state.players[1]!.name = hugeName;
    session.state.properties[1]!.ownerId = "u1";
    session.state.properties[3]!.ownerId = "u1";
    const rolled = rollDice(session.state, "u1", 1000, createSeededRng(7));
    expect(rolled.ok).toBe(true);
    const lobby: LobbyState = {
      id: "l-huge",
      guildId: "guild-1",
      channelId: "chan-1",
      messageId: null,
      hostId: "u1",
      mode: "classic",
      customRules: {},
      players: [
        { id: "u1", name: hugeName },
        { id: "u2", name: hugeName },
      ],
      nextBotSeq: 2,
      createdAtMs: 0,
    };
    const draft: TradeDraft = {
      fromPlayerId: "u1",
      toPlayerId: "u2",
      offer: { cash: 0, properties: [] },
      request: { cash: 0, properties: [] },
    };
    const longNotice = "notice ".repeat(1000);
    const views = [
      buildLobbyView(lobby, "modern"),
      await buildGameView(session, 1000),
      await buildRollLandingMessage(session, rolled.events),
      buildPropertiesDropdownView(session, "u1"),
      buildPropertiesDropdownView(session, "u1", ALL_PROPERTIES_TARGET),
      buildPropertyDeedMessageView(session, "u2", 1),
      buildUpgradeMenuView(session, "u1", longNotice),
      buildMortgageMenuView(session, "u1"),
      buildManagePortfolioView(session, "u1"),
      buildPortfolioActionButtonsView(session, "u1", "build", longNotice),
      buildTradeBuilderView(session, draft),
      buildActionNoticeMessage(session, rolled.events),
    ];

    for (const view of views) {
      for (const embed of view.embeds) {
        const data = embed.data;
        if (data.title) expect(data.title.length).toBeLessThanOrEqual(256);
        if (data.description) expect(data.description.length).toBeLessThanOrEqual(4096);
        if (data.author?.name) expect(data.author.name.length).toBeLessThanOrEqual(256);
        if (data.footer?.text) expect(data.footer.text.length).toBeLessThanOrEqual(2048);
        for (const field of data.fields ?? []) {
          expect((field.name ?? "").length).toBeLessThanOrEqual(256);
          expect((field.value ?? "").length).toBeLessThanOrEqual(1024);
        }
      }
      for (const row of view.components) {
        const json = row.toJSON();
        if (!("components" in json)) continue;
        for (const component of json.components) {
          if ("options" in component && component.options) {
            for (const option of component.options) {
              expect((option.label ?? "").length).toBeLessThanOrEqual(100);
              expect((option.description ?? "").length).toBeLessThanOrEqual(100);
            }
          } else if ("label" in component && typeof component.label === "string") {
            expect(component.label.length).toBeLessThanOrEqual(80);
          }
        }
      }
    }

    const hugeProfile = createEmptyProfile("u1", hugeName, 1000);
    const profileEmbed = buildProfileEmbed(hugeProfile);
    expect(profileEmbed.data.title!.length).toBeLessThanOrEqual(256);
    expect(profileEmbed.data.description!.length).toBeLessThanOrEqual(4096);
    const achievementsEmbed = buildAchievementsEmbed(hugeProfile);
    expect(achievementsEmbed.data.title!.length).toBeLessThanOrEqual(256);
    expect(achievementsEmbed.data.description!.length).toBeLessThanOrEqual(4096);
  });

  it("shows an achievement recorded at timestamp 0 as unlocked", () => {
    const profile = createEmptyProfile("u1", "Alice", 1000);
    profile.unlockedAchievements = { first_game: 0 };
    const embed = buildAchievementsEmbed(profile);
    const description = embed.data.description ?? "";
    expect(description).toContain("✅ 🎮 **First Steps**");
    expect(description).toContain("<t:0:d>");
    expect(embed.data.title).toContain("(1/12)");
  });

  it("buildGameView snapshots state before awaiting the board PNG encode", async () => {
    const session = makeSession("classic");
    session.state.properties[1]!.ownerId = "u1"; // Lidl
    session.state.properties[3]!.ownerId = "u1"; // Walmart (full set -> Upgrade button)
    const preState = structuredClone(session.state);
    const viewPromise = buildGameView(session, 1000);
    // Mutate the live session immediately, while the async PNG encode is still pending.
    session.state.players[0]!.cash = 999_999;
    session.state.players[1]!.name = "Mutated Bob";
    session.state.properties[1]!.ownerId = "u2";
    session.state.properties[3]!.ownerId = "u2";
    const view = await viewPromise;

    const reference: ActiveGameSession = { ...session, state: preState };
    const refView = await buildGameView(reference, 1000);

    expect(view.embeds[0]!.data.description).toBe(refView.embeds[0]!.data.description);
    expect(view.embeds[0]!.data.description).toContain("$15,000");
    expect(view.embeds[0]!.data.description).not.toContain("$999,999");
    expect(view.embeds[0]!.data.description).not.toContain("Mutated Bob");
    expect(view.content).toBe(refView.content);
    expect(view.components.map((row) => row.toJSON())).toEqual(
      refView.components.map((row) => row.toJSON()),
    );
    const viewLabels = view.components.flatMap((row) =>
      row.toJSON().components.map((c) => ("label" in c ? c.label ?? "" : "")),
    );
    expect(viewLabels).toContain("Manage");
    expect(viewLabels).not.toContain("Upgrade (2)");
    const viewPng = view.files?.[0]?.attachment;
    const refPng = refView.files?.[0]?.attachment;
    expect(Buffer.isBuffer(viewPng)).toBe(true);
    expect(Buffer.isBuffer(refPng)).toBe(true);
    expect((viewPng as Buffer).equals(refPng as Buffer)).toBe(true);
    expect(session.state.players[0]!.cash).toBe(999_999);
  });

  it("buildStatusView uses one snapshot for the PNG, private footer, tips, and buttons", async () => {
    const session = makeSession("classic");
    session.state.properties[1]!.ownerId = "u1";
    session.state.properties[3]!.ownerId = "u1";
    const preState = structuredClone(session.state);
    const viewPromise = buildStatusView(session, "u1", 1000);
    session.state.players[0]!.cash = 123;
    session.state.casinoJackpot = 999_999;
    session.state.properties[1]!.ownerId = "u2";
    session.state.properties[3]!.ownerId = "u2";
    const view = await viewPromise;

    const reference: ActiveGameSession = { ...session, state: preState };
    const refView = await buildStatusView(reference, "u1", 1000);

    expect(view.embeds[0]!.data.footer?.text).toBe(refView.embeds[0]!.data.footer?.text);
    expect(view.embeds[0]!.data.footer?.text).toContain("Cash $15,000");
    expect(view.embeds[0]!.data.footer?.text).not.toContain("$123");
    expect(view.embeds[0]!.data.footer?.text).not.toContain("$999,999");
    expect(view.embeds[0]!.data.description).toBe(refView.embeds[0]!.data.description);
    expect(view.components.map((row) => row.toJSON())).toEqual(
      refView.components.map((row) => row.toJSON()),
    );
    const viewPng = view.files?.[0]?.attachment;
    const refPng = refView.files?.[0]?.attachment;
    expect(Buffer.isBuffer(viewPng)).toBe(true);
    expect(Buffer.isBuffer(refPng)).toBe(true);
    expect((viewPng as Buffer).equals(refPng as Buffer)).toBe(true);
  });

  it("buildRollLandingMessage snapshots state before awaiting the spotlight encode", async () => {
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(5000);
    try {
      const session = makeSession("classic");
      session.state.lastRoll = {
        die1: 2,
        die2: 2,
        speedDie: null,
        isDoubles: true,
        isTriple: false,
        total: 4,
      };
      session.state.players[0]!.position = 4; // Income Tax
      session.state.phase = { kind: "post_roll" };
      const events: GameEvent[] = [];
      const preState = structuredClone(session.state);
      const viewPromise = buildRollLandingMessage(session, events);
      // Mutate the live session immediately, while the async spotlight encode is pending.
      session.state.lastRoll = {
        die1: 6,
        die2: 6,
        speedDie: null,
        isDoubles: true,
        isTriple: false,
        total: 12,
      };
      session.state.players[0]!.name = "Mutated Alice";
      session.state.players[0]!.cash = 999_999;
      session.state.phase = { kind: "pre_roll" };
      const view = await viewPromise;

      const reference: ActiveGameSession = { ...session, state: preState };
      const refView = await buildRollLandingMessage(reference, events);

      expect(view.embeds).toHaveLength(1);
      expect(view.embeds[0]!.data.description).toContain("🎲 2 + 2 = **4**");
      expect(view.embeds[0]!.data.author?.name).toBe("Alice's turn");
      expect(view.embeds[0]!.data.author?.name).not.toContain("Mutated");
      const cashLeft = view.embeds[0]!.data.fields?.find((f) => f.name === "Cash left");
      expect(cashLeft?.value).toBe("**$15,000**");
      expect(view.embeds[0]!.data.description).toBe(refView.embeds[0]!.data.description);
      expect(view.content).toBe(refView.content);
      expect(view.components.map((row) => row.toJSON())).toEqual(
        refView.components.map((row) => row.toJSON()),
      );
      const viewPng = view.files?.[0]?.attachment;
      const refPng = refView.files?.[0]?.attachment;
      expect(Buffer.isBuffer(viewPng)).toBe(true);
      expect(Buffer.isBuffer(refPng)).toBe(true);
      expect((viewPng as Buffer).equals(refPng as Buffer)).toBe(true);
    } finally {
      nowSpy.mockRestore();
    }
  });
});

describe("spotlight target selection & chat glyph parity", () => {
  const chanceEv = (data: Record<string, unknown>): GameEvent => ({
    seq: 1,
    timestampMs: 1000,
    round: 1,
    type: "chance_drawn",
    message: "Alice drew Chance",
    playerId: "u1",
    data,
  });

  it("targets the Chance tile with the destination framed only for a movement card", () => {
    expect(resolveSpotlightTarget([chanceEv({ cardId: "advance_to_tesla", position: 7 })], 31)).toEqual({
      position: 7,
      destinationPosition: 31,
    });
    // Non-moving Chance draw: origin === destination.
    expect(resolveSpotlightTarget([chanceEv({ cardId: "advance_to_tesla", position: 7 })], 7)).toEqual({
      position: 7,
    });
    // Missing/invalid origin, non-Chance origin, or no Chance event: target the landing tile.
    expect(resolveSpotlightTarget([chanceEv({ cardId: "advance_to_tesla" })], 31)).toEqual({ position: 31 });
    expect(resolveSpotlightTarget([chanceEv({ cardId: "advance_to_tesla", position: 3 })], 31)).toEqual({
      position: 31,
    });
    expect(resolveSpotlightTarget([chanceEv({ cardId: "advance_to_tesla", position: 31 })], 31)).toEqual({
      position: 31,
    });
    expect(resolveSpotlightTarget([chanceEv({ cardId: "advance_to_tesla", position: -1 })], 31)).toEqual({
      position: 31,
    });
    expect(resolveSpotlightTarget([], 31)).toEqual({ position: 31 });
  });

  it("keeps chat token glyphs in the same seat order as board/card shapes", () => {
    expect(SEAT_SHAPES).toEqual(["diamond", "star", "crown", "hex", "shield"]);
    expect(TOKEN_EMOJIS).toEqual(["◆", "★", "♛", "⬡", "🛡"]);
  });
});
