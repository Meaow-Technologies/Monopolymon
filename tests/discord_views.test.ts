import { PermissionFlagsBits } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import {
  ALL_PROPERTIES_TARGET,
  buildActionNoticeMessage,
  buildActionRows,
  buildAchievementsEmbed,
  buildAuctionMessage,
  buildAuctionClosedMessage,
  buildCompanyEmbed,
  buildGameView,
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
  canManageServerTheme,
  createEmptyProfile,
  formatAuctionTimerContent,
  formatTurnTimerContent,
  getCommandPayloads,
  isDeveloperUser,
  MonopolySessionManager,
  type ActiveGameSession,
  type LobbyState,
  type TradeDraft,
} from "../src/discord/index.js";
import {
  createGame,
  createSeededRng,
  declineProperty,
  getCompany,
  getSetCompletionTips,
  getUpgradableProperties,
  rollDice,
  type GameEvent,
} from "../src/engine/index.js";
import { renderDeedCardPng } from "../src/render/index.js";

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

    const labels = view.components[0]!.toJSON().components.map((c) => ("label" in c ? c.label : ""));
    expect(labels).toEqual(["Trade", "Properties", "Mortgage", "Build / Mortgage"]);

    // Spectators keep the Properties button enabled and default to All Properties view
    const specView = await buildStatusView(session, "spectator-1", 1000);
    const specBtns = specView.components[0]!.toJSON().components;
    const propsBtn = specBtns.find((c) => "custom_id" in c && c.custom_id === "mono:game:props:g-ui");
    expect(propsBtn && "disabled" in propsBtn ? propsBtn.disabled : false).toBeFalsy();
    const specProps = buildPropertiesDropdownView(session, "spectator-1");
    expect(specProps.embeds[0]!.data.title).toContain("All Properties");
  });

  it("renders /properties dropdown and /mortgage dropdowns cleanly", () => {
    const session = makeSession("classic");
    session.state.properties[1]!.ownerId = "u1"; // Lidl
    session.state.properties[3]!.ownerId = "u1"; // Walmart
    session.state.properties[3]!.mortgaged = true;
    session.state.properties[3]!.mortgageRoundsLeft = 5;

    const propsView = buildPropertiesDropdownView(session, "u1");
    expect(propsView.embeds[0]!.data.title).toContain("Your Properties");
    expect(propsView.components).toHaveLength(2); // player switcher + deed dropdown

    // Peeking at another player (u2) works and shows read-only deed card when inspected
    session.state.properties[39]!.ownerId = "u2"; // Microsoft
    const peekView = buildPropertiesDropdownView(session, "u1", "u2");
    expect(peekView.embeds[0]!.data.title).toContain("Bob's Properties");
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
    expect(hubLabels).toEqual(["Build (2)", "Mortgage (2)", "Unmortgage (1)"]);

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
      "Your Properties",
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
    expect(withUpgradeLabels).toContain("Upgrade (2)");

    const upgMenu = buildUpgradeMenuView(session, "u1");
    const upgLabels = upgMenu.components[0]!.toJSON().components.map((c) =>
      "label" in c ? c.label : "",
    );
    expect(upgLabels.some((l) => l?.includes("Lidl") && l?.includes("☆☆☆☆☆"))).toBe(true);
    expect(upgLabels.some((l) => l?.includes("Walmart") && l?.includes("☆☆☆☆☆"))).toBe(true);

    // Verify All Properties view lists all 28 companies across 2 dropdowns with (unowned) / (owned by <name>)
    session.state.properties[39]!.ownerId = "u2"; // Microsoft owned by Bob
    const allView = buildPropertiesDropdownView(session, "u1", ALL_PROPERTIES_TARGET);
    expect(allView.embeds[0]!.data.title).toContain("All Properties");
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
    expect(liveIds).toContain("mono:game:props_all:g-ui");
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
    expect(rollMsg.embeds).toHaveLength(2); // Embed 1: inline Dice fields, Embed 2: Landed space + spotlight board
    expect(rollMsg.files).toHaveLength(1); // single crisp spotlight PNG combining board + arrow + zoomed card!
    expect(rollMsg.content).toContain("<@u1>");

    session.state.phase = { kind: "buy_decision", playerId: "u1", position: 1, price: 600 };
    declineProperty(session.state, "u1", 1100);
    const aucMsg = buildAuctionMessage(session);
    expect(aucMsg.content).toContain("<@u2>"); // pings next bidder!
    expect(aucMsg.files).toHaveLength(1);
    expect(aucMsg.components[0]!.toJSON().components.map((c) => ("label" in c ? c.label : ""))).toEqual([
      "Bid $60",
      "+$2",
      "+$10",
      "+$50",
      "+$100",
    ]);
  });

  it("renders auction buttons with opening bid + [$2, +$10, +$50, +$100] increments", async () => {
    const session = makeSession("classic");
    session.state.phase = { kind: "buy_decision", playerId: "u1", position: 1, price: 600 };
    declineProperty(session.state, "u1", 1000);

    const view = await buildGameView(session, 1500);
    expect(view.files).toHaveLength(1);
    expect(view.components.length).toBeLessThanOrEqual(5);

    const firstRowLabels = view.components[0]!.toJSON().components.map((c) => ("label" in c ? c.label : ""));
    expect(firstRowLabels).toEqual(["Bid $60", "+$2", "+$10", "+$50", "+$100"]);

    const secondRowLabels = view.components[1]!.toJSON().components.map((c) => ("label" in c ? c.label : ""));
    expect(secondRowLabels).toEqual(["Custom Bid", "Pass"]);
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
    expect(view.components).toHaveLength(2);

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
    expect(plenty).toContain("<t:75:R>");

    const urgent = formatTurnTimerContent(session, 65_000, true);
    expect(urgent).toContain("10s");
    expect(urgent).toContain("⚠️");

    session.state.phase = { kind: "buy_decision", playerId: "u1", position: 1, price: 600 };
    declineProperty(session.state, "u1", 10_000);
    const aucTimer = formatAuctionTimerContent(session, 14_000, true);
    expect(aucTimer).toContain("<@u2>");
    expect(aucTimer).toContain("16s");
    expect(aucTimer).toContain("Lidl");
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

  function chanceDrawnEvent(cardId: string, title: string, description: string): GameEvent {
    return {
      seq: 1,
      timestampMs: 1000,
      round: 1,
      type: "chance_drawn",
      message: `Alice drew Chance: ${title} — ${description}`,
      playerId: "u1",
      data: { cardId },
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
    const landEmbed = view.embeds[1]!;
    expect(landEmbed.data.description).toContain("Chance: Advance to Tesla");
    expect(landEmbed.data.description).toContain(description);
    expect(landEmbed.data.title).toContain("is unowned");
    expect(view.files).toHaveLength(1);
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
    const landEmbed = view.embeds[1]!;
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
    const landEmbed = view.embeds[1]!;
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
    const landEmbed = view.embeds[1]!;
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

  it("clips long player names in pending-trade button labels and select options", async () => {
    const session = makeSession("classic");
    const longName = "😀".repeat(32);
    session.state.players[1]!.name = longName;
    session.state.players[2]!.name = longName;
    session.state.pendingTrades.push({
      id: "trade-1",
      fromPlayerId: "u1",
      toPlayerId: "u2",
      offer: { cash: 100, properties: [] },
      request: { cash: 0, properties: [] },
      createdAtMs: 1000,
    });

    const rows = buildActionRows(session);
    expect(Array.isArray(rows)).toBe(true);
    const pendingRow = rows[rows.length - 1]!.toJSON();
    const acceptButton = pendingRow.components[0]!;
    const acceptLabel = "label" in acceptButton ? acceptButton.label ?? "" : "";
    expect(acceptLabel).toContain("Accept");
    expect(acceptLabel.length).toBeLessThanOrEqual(80);
    for (const component of pendingRow.components) {
      if ("label" in component && component.label) expect(component.label.length).toBeLessThanOrEqual(80);
    }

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
    expect(viewLabels).toContain("Upgrade (2)");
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

      const die1 = view.embeds[0]!.data.fields?.find((f) => f.name?.includes("Die 1"));
      expect(die1?.value).toBe("**2**");
      expect(view.embeds[1]!.data.author?.name).toBe("Alice's turn");
      expect(view.embeds[1]!.data.author?.name).not.toContain("Mutated");
      const cashLeft = view.embeds[1]!.data.fields?.find((f) => f.name === "Cash Left");
      expect(cashLeft?.value).toBe("**$15,000**");
      expect(view.embeds[1]!.data.description).toBe(refView.embeds[1]!.data.description);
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
