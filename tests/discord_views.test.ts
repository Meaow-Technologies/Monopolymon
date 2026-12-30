import { PermissionFlagsBits } from "discord.js";
import { describe, expect, it } from "vitest";
import {
  ALL_PROPERTIES_TARGET,
  buildAuctionMessage,
  buildCompanyEmbed,
  buildGameView,
  buildLobbyView,
  buildManagePortfolioView,
  buildMortgageMenuView,
  buildPortfolioActionButtonsView,
  buildPropertiesDropdownView,
  buildPropertyDeedMessageView,
  buildRentCalcEmbed,
  buildRollLandingMessage,
  buildRulesEmbed,
  buildStatusView,
  buildUpgradeMenuView,
  canManageServerTheme,
  formatAuctionTimerContent,
  formatTurnTimerContent,
  getCommandPayloads,
  isDeveloperUser,
  MonopolySessionManager,
  type ActiveGameSession,
  type LobbyState,
} from "../src/discord/index.js";
import {
  createGame,
  createSeededRng,
  declineProperty,
  getCompany,
  getSetCompletionTips,
  getUpgradableProperties,
  rollDice,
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
    renderSeq: 0,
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

  it("renders ephemeral /status with ONLY private menu buttons (no Roll/Buy/End Turn)", () => {
    const session = makeSession("classic");
    const view = buildStatusView(session, "u1", 1000);
    expect(view.files).toHaveLength(1);
    expect(view.components).toHaveLength(1);
    expect(view.allowedMentions).toEqual({ users: [] });

    const labels = view.components[0]!.toJSON().components.map((c) => ("label" in c ? c.label : ""));
    expect(labels).toEqual(["Trade", "Properties", "Mortgage", "Build / Mortgage"]);

    // Spectators keep the Properties button enabled and default to All Properties view
    const specView = buildStatusView(session, "spectator-1", 1000);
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

  it("renders <@id> mentions for human players and plain names for bots", () => {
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
      renderSeq: 0,
    };

    const view = buildGameView(session, 1000);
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

  it("shows Upgrade button with star-level buttons only when upgradable & surfaces set tips", () => {
    const session = makeSession("classic");
    // No monopolies yet -> no Upgrade button
    expect(getUpgradableProperties(session.state, "u1")).toHaveLength(0);
    let view = buildGameView(session, 1000);
    const noUpgradeLabels = view.components.flatMap((r) =>
      r.toJSON().components.map((c) => ("label" in c ? c.label : "")),
    );
    expect(noUpgradeLabels.some((l) => l?.startsWith("Upgrade"))).toBe(false);

    // Give u1 Lidl (#1) only -> tip for Walmart (#3) appears in Players embed footer!
    session.state.properties[1]!.ownerId = "u1";
    const tips = getSetCompletionTips(session.state, "u1");
    expect(tips.some((t) => t.groupId === "supermarkets" && t.missingPosition === 3)).toBe(true);
    view = buildGameView(session, 1000);
    expect(view.embeds).toHaveLength(2); // Embed 1: Players, Embed 2: Board ONLY
    expect(view.embeds[0]!.data.footer?.text).toContain("Walmart");
    expect(view.content).toContain("<@u1>"); // active human player pinged!

    // Give u1 Walmart (#3) too -> Upgrade (2) button appears on turn!
    session.state.properties[3]!.ownerId = "u1";
    session.state.properties[1]!.buildingLevel = 0;
    session.state.properties[3]!.buildingLevel = 0;
    expect(getUpgradableProperties(session.state, "u1")).toHaveLength(2);

    view = buildGameView(session, 1000);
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
    const liveView = buildGameView(session, 1000);
    const liveIds = liveView.components.flatMap((r) =>
      r.toJSON().components.map((c) => ("custom_id" in c ? c.custom_id : "")),
    );
    expect(liveIds).toContain("mono:game:props_all:g-ui");
    const statusView = buildStatusView(session, "u1", 1000);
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

  it("renders auction buttons with opening bid + [$2, +$10, +$50, +$100] increments", () => {
    const session = makeSession("classic");
    session.state.phase = { kind: "buy_decision", playerId: "u1", position: 1, price: 600 };
    declineProperty(session.state, "u1", 1000);

    const view = buildGameView(session, 1500);
    expect(view.files).toHaveLength(1);
    expect(view.components.length).toBeLessThanOrEqual(5);

    const firstRowLabels = view.components[0]!.toJSON().components.map((c) => ("label" in c ? c.label : ""));
    expect(firstRowLabels).toEqual(["Bid $60", "+$2", "+$10", "+$50", "+$100"]);

    const secondRowLabels = view.components[1]!.toJSON().components.map((c) => ("label" in c ? c.label : ""));
    expect(secondRowLabels).toEqual(["Custom Bid", "Pass"]);
  });

  it("renders casino, debt, speed_bus, speed_triple, and game_over views within Discord limits", () => {
    const session = makeSession("speed");

    // Casino
    session.state.phase = { kind: "casino", playerId: "u1", betAmount: 1000 };
    session.casinoPicks.set("u1", [2, 5]);
    let view = buildGameView(session, 1000);
    expect(view.components.length).toBeLessThanOrEqual(5);

    // Speed BUS
    session.state.phase = { kind: "speed_bus_choice", playerId: "u1", die1: 3, die2: 5 };
    view = buildGameView(session, 1000);
    expect(view.components.length).toBeLessThanOrEqual(5);

    // Speed Triple (2 select menus covering 0-19 and 20-39)
    session.state.phase = { kind: "speed_triple_choice", playerId: "u1" };
    view = buildGameView(session, 1000);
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
    view = buildGameView(session, 1000);
    expect(view.components.length).toBeLessThanOrEqual(5);

    // Game Over
    session.state.phase = { kind: "game_over", winnerIds: ["u1"], winningTeam: null };
    view = buildGameView(session, 1000);
    expect(view.components).toHaveLength(0);
  });

  it("builds company, rent calculator, and rules embeds", () => {
    expect(buildCompanyEmbed(getCompany(39)).data.title).toContain("Microsoft");
    expect(buildRentCalcEmbed(getCompany(12)).data.title).toContain("DHL");
    expect(buildRulesEmbed("auctions").data.description).toContain("+$2");
    expect(buildRulesEmbed("auctions").data.description).toContain("10%");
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
