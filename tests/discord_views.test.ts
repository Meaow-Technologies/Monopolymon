import { PermissionFlagsBits } from "discord.js";
import { describe, expect, it } from "vitest";
import {
  buildCompanyEmbed,
  buildGameView,
  buildLobbyView,
  buildMortgageMenuView,
  buildPropertiesDropdownView,
  buildRentCalcEmbed,
  buildRulesEmbed,
  buildStatusView,
  canManageServerTheme,
  getCommandPayloads,
  type ActiveGameSession,
  type LobbyState,
} from "../src/discord/index.js";
import { createGame, createSeededRng, declineProperty, getCompany } from "../src/engine/index.js";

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
    hostId: "u1",
    state,
    themeId: "modern",
    casinoPicks: new Map(),
    tradeDrafts: new Map(),
    lastBotStepAtMs: 0,
    busy: false,
    renderSeq: 0,
  };
}

describe("Discord commands & permission checks", () => {
  it("exports all 13 top-level slash commands without /monopoly prefix", () => {
    const names = getCommandPayloads().map((c) => c.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "create",
        "join",
        "leave",
        "status",
        "trade",
        "properties",
        "mortgage",
        "theme",
        "company",
        "calc",
        "rules",
        "stop",
        "help",
      ]),
    );
    expect(names).not.toContain("monopoly");
  });

  it("renders ephemeral /status with ONLY private menu buttons (no Roll/Buy/End Turn)", () => {
    const session = makeSession("classic");
    const view = buildStatusView(session, "u1", 1000);
    expect(view.files).toHaveLength(1);
    expect(view.components).toHaveLength(1);

    const labels = view.components[0]!.toJSON().components.map((c) => ("label" in c ? c.label : ""));
    expect(labels).toEqual(["Trade", "Properties", "Mortgage", "Build / Sell"]);
  });

  it("renders /properties dropdown and /mortgage dropdowns cleanly", () => {
    const session = makeSession("classic");
    session.state.properties[1]!.ownerId = "u1"; // Lidl
    session.state.properties[3]!.ownerId = "u1"; // Walmart
    session.state.properties[3]!.mortgaged = true;
    session.state.properties[3]!.mortgageRoundsLeft = 5;

    const propsView = buildPropertiesDropdownView(session, "u1", 1);
    expect(propsView.embeds[0]!.data.title).toContain("Lidl");
    expect(propsView.components).toHaveLength(2); // dropdown + action buttons

    const mortView = buildMortgageMenuView(session, "u1");
    expect(mortView.embeds[0]!.data.title).toContain("Mortgage");
    expect(mortView.components).toHaveLength(2); // mortgage dropdown + unmortgage dropdown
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
});
