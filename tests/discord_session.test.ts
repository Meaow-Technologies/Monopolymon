import { ChannelType, MessageFlags } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ActiveGameSession, LobbyState } from "../src/discord/types.js";

/**
 * Session-orchestration unit tests.
 *
 * The heavy view builders are replaced with tiny markers (no canvas rendering) so these tests
 * focus purely on routing, locking, retries and state invariants in MonopolySessionManager.
 */
vi.mock("../src/discord/views.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/discord/views.js")>();
  const marker = (content: string, components: unknown[] = []) => ({
    content,
    embeds: [],
    components,
    files: [],
  });
  return {
    ...actual,
    buildGameView: vi.fn(async () => marker("game-view")),
    buildStatusView: vi.fn(async () => marker("status-view")),
    buildRollLandingMessage: vi.fn(async () => marker("roll-landing")),
    buildAuctionMessage: vi.fn(() => marker("auction-view")),
    buildAuctionClosedMessage: vi.fn((_session: unknown, position: number) =>
      marker(`auction-closed:${position}`),
    ),
    buildActionNoticeMessage: vi.fn(
      (_session: unknown, events: unknown[], includeActionButtons = true) =>
        marker(
          `notice:${includeActionButtons}:${events.length}`,
          includeActionButtons ? [{ marker: "trade-buttons" }] : [],
        ),
    ),
    buildActionRows: vi.fn(() => [{ marker: "action-rows" }]),
    buildLobbyView: vi.fn(() => marker("lobby-view")),
    buildTradeBuilderView: vi.fn(() => marker("trade-builder")),
    buildGameRewardsEmbed: vi.fn(() => ({ data: {} })),
  };
});

vi.mock("../src/render/index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/render/index.js")>();
  return {
    ...actual,
    renderBoardPng: () => Buffer.from([0x89, 0x50, 0x4e, 0x47]),
  };
});

import { MonopolySessionManager } from "../src/discord/sessionManager.js";
import {
  buildActionRows,
  buildAuctionMessage,
  buildGameView,
  buildStatusView,
} from "../src/discord/views.js";
import {
  createGame,
  createSeededRng,
  declineProperty,
  type GameMode,
} from "../src/engine/index.js";

type AnyRecord = Record<string, any>;

interface FakeMessage {
  id: string;
  edits: any[];
  deleted: boolean;
  edit: (payload: any) => Promise<FakeMessage>;
  delete: () => Promise<void>;
}

function makeMsg(id: string): FakeMessage {
  const msg: FakeMessage = {
    id,
    edits: [],
    deleted: false,
    edit: async (payload: any) => {
      msg.edits.push(payload);
      return msg;
    },
    delete: async () => {
      msg.deleted = true;
    },
  };
  return msg;
}

interface FakeChannel {
  channel: AnyRecord;
  messages: Record<string, FakeMessage>;
  sends: any[];
}

function makeChannel(id = "chan-1"): FakeChannel {
  const messages: Record<string, FakeMessage> = {};
  const sends: any[] = [];
  const channel: AnyRecord = {
    id,
    type: ChannelType.GuildText,
    isTextBased: () => true,
    send: async (payload: any) => {
      const msg = makeMsg(`sent-${sends.length + 1}`);
      sends.push(payload);
      messages[msg.id] = msg;
      return msg;
    },
    messages: {
      fetch: async (messageId: string) => {
        const msg = messages[messageId];
        if (!msg) {
          const err: any = new Error("Unknown Message");
          err.code = 10008;
          throw err;
        }
        return msg;
      },
    },
    threads: {
      create: async () => {
        throw new Error("Missing Permissions");
      },
    },
  };
  return { channel, messages, sends };
}

function makeManager(
  channels: Record<string, AnyRecord>,
  opts: { profileStore?: AnyRecord; devUserId?: string | null } = {},
) {
  const themeStore = { getThemeId: () => "modern", setTheme: vi.fn() };
  const client = {
    ws: { ping: 1 },
    uptime: 1000,
    channels: { fetch: async (id: string) => channels[id] ?? null },
  };
  const manager = new MonopolySessionManager(
    client as never,
    themeStore as never,
    opts.devUserId ?? null,
    null,
    (opts.profileStore ?? null) as never,
  );
  return { manager, themeStore };
}

function makeSession(
  opts: { id?: string; mode?: GameMode; players?: any[]; channelId?: string } = {},
): ActiveGameSession {
  const id = opts.id ?? "g1";
  const players = opts.players ?? [
    { id: "u1", name: "Alice" },
    { id: "u2", name: "Bob" },
  ];
  const state = createGame({
    id,
    mode: opts.mode ?? "classic",
    players,
    nowMs: 1000,
    rng: createSeededRng(7),
  });
  return {
    id,
    guildId: "guild-1",
    channelId: opts.channelId ?? "chan-1",
    messageId: "msg-board",
    auctionMessageId: null,
    hostId: players[0]!.id,
    state,
    themeId: "modern",
    casinoPicks: new Map(),
    tradeDrafts: new Map(),
    tradeMessageIds: new Map(),
    tradeOfferSnapshots: new Map(),
    lastBotStepAtMs: 0,
    lastTimerEditAtMs: 0,
    busy: false,
  };
}

function makeLobby(overrides: Partial<LobbyState> = {}): LobbyState {
  return {
    id: "m1",
    guildId: "guild-1",
    channelId: "chan-1",
    messageId: "lobby-msg",
    hostId: "u1",
    mode: "classic",
    customRules: {},
    players: [
      { id: "u1", name: "Alice" },
      { id: "u2", name: "Bob" },
    ],
    nextBotSeq: 1,
    createdAtMs: 0,
    ...overrides,
  };
}

function fakeButton(
  customId: string,
  userId: string,
  extra: {
    channelId?: string;
    messageId?: string;
    memberPermissions?: any;
    deferUpdate?: () => Promise<void>;
  } = {},
) {
  const state: AnyRecord = {
    replies: [],
    updates: [],
    edits: [],
    followUps: [],
    deferUpdates: 0,
    modal: null,
  };
  const interaction: AnyRecord = {
    isAutocomplete: () => false,
    isChatInputCommand: () => false,
    isButton: () => true,
    isStringSelectMenu: () => false,
    isModalSubmit: () => false,
    isRepliable: () => true,
    replied: false,
    deferred: false,
    customId,
    user: { id: userId, globalName: userId, username: userId },
    channelId: extra.channelId ?? "chan-1",
    guildId: "guild-1",
    message: { id: extra.messageId ?? "lobby-msg" },
    memberPermissions: extra.memberPermissions ?? null,
    reply: async (payload: any) => {
      state.replies.push(payload);
      interaction.replied = true;
      return payload;
    },
    update: async (payload: any) => {
      state.updates.push(payload);
      interaction.replied = true;
      return payload;
    },
    deferUpdate: async () => {
      state.deferUpdates++;
      interaction.deferred = true;
      if (extra.deferUpdate) await extra.deferUpdate();
    },
    editReply: async (payload: any) => {
      state.edits.push(payload);
      return payload;
    },
    followUp: async (payload: any) => {
      state.followUps.push(payload);
      return payload;
    },
    showModal: async (modal: any) => {
      state.modal = modal;
    },
  };
  return { interaction, state };
}

function fakeModal(customId: string, userId: string, fields: Record<string, string>) {
  const state: AnyRecord = { replies: [], edits: [], followUps: [], updates: [] };
  const interaction: AnyRecord = {
    isAutocomplete: () => false,
    isChatInputCommand: () => false,
    isButton: () => false,
    isStringSelectMenu: () => false,
    isModalSubmit: () => true,
    isRepliable: () => true,
    replied: false,
    deferred: false,
    customId,
    user: { id: userId },
    channelId: "chan-1",
    fields: { getTextInputValue: (key: string) => fields[key] ?? "" },
    isFromMessage: () => true,
    update: async (payload: any) => {
      state.updates.push(payload);
      interaction.replied = true;
      return payload;
    },
    reply: async (payload: any) => {
      state.replies.push(payload);
      interaction.replied = true;
      return payload;
    },
    deferReply: async () => {
      interaction.deferred = true;
    },
    editReply: async (payload: any) => {
      state.edits.push(payload);
      interaction.replied = true;
      return payload;
    },
    followUp: async (payload: any) => {
      state.followUps.push(payload);
      return payload;
    },
  };
  return { interaction, state };
}

function fakeSelect(
  customId: string,
  userId: string,
  values: string[],
  extra: { messageId?: string } = {},
) {
  const state: AnyRecord = {
    replies: [],
    updates: [],
    edits: [],
    followUps: [],
    deferUpdates: 0,
  };
  const interaction: AnyRecord = {
    isAutocomplete: () => false,
    isChatInputCommand: () => false,
    isButton: () => false,
    isStringSelectMenu: () => true,
    isModalSubmit: () => false,
    isRepliable: () => true,
    replied: false,
    deferred: false,
    customId,
    values,
    user: { id: userId, globalName: userId, username: userId },
    channelId: "chan-1",
    guildId: "guild-1",
    message: { id: extra.messageId ?? "msg-board" },
    memberPermissions: null,
    reply: async (payload: any) => {
      state.replies.push(payload);
      interaction.replied = true;
      return payload;
    },
    update: async (payload: any) => {
      state.updates.push(payload);
      interaction.replied = true;
      return payload;
    },
    deferUpdate: async () => {
      state.deferUpdates++;
      interaction.deferred = true;
    },
    editReply: async (payload: any) => {
      state.edits.push(payload);
      return payload;
    },
    followUp: async (payload: any) => {
      state.followUps.push(payload);
      return payload;
    },
  };
  return { interaction, state };
}

function fakeCommand(
  commandName: string,
  userId: string,
  options: AnyRecord,
  channel?: AnyRecord,
  extra: { memberPermissions?: any } = {},
) {
  const state: AnyRecord = { replies: [], edits: [], followUps: [], deferred: false, replied: false };
  const interaction: AnyRecord = {
    commandName,
    user: { id: userId, globalName: userId, username: userId },
    guildId: "guild-1",
    channelId: channel?.id ?? "chan-1",
    channel,
    memberPermissions: extra.memberPermissions ?? null,
    options: {
      getString: (name: string) => (name in options ? options[name] : null),
      getBoolean: (name: string) => (name in options ? options[name] : null),
      getInteger: (name: string) => (name in options ? options[name] : null),
      getUser: (name: string) => (name in options ? options[name] : null),
      getSubcommand: () => options.__sub,
    },
    isAutocomplete: () => false,
    isChatInputCommand: () => true,
    isButton: () => false,
    isStringSelectMenu: () => false,
    isModalSubmit: () => false,
    isRepliable: () => true,
    replied: false,
    deferred: false,
    reply: async (payload: any) => {
      state.replies.push(payload);
      state.replied = true;
      interaction.replied = true;
      return { resource: { message: { id: "reply-msg" } } };
    },
    deferReply: async () => {
      state.deferred = true;
      interaction.deferred = true;
    },
    editReply: async (payload: any) => {
      state.edits.push(payload);
      interaction.replied = true;
      state.replied = true;
      return payload;
    },
    followUp: async (payload: any) => {
      state.followUps.push(payload);
      return payload;
    },
  };
  return { interaction, state };
}

function beginAuction(session: ActiveGameSession, decliner = "u1"): void {
  session.state.phase = { kind: "buy_decision", playerId: decliner, position: 1, price: 600 };
  const res = declineProperty(session.state, decliner, 1000);
  expect(res.ok).toBe(true);
  expect(session.state.phase.kind).toBe("auction");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("custom bid modal routing", () => {
  it("a non-final bid edits the dedicated auction message, not the old board message", async () => {
    const session = makeSession({
      id: "gBid",
      players: [
        { id: "u1", name: "Alice" },
        { id: "u2", name: "Bob" },
        { id: "u3", name: "Carol" },
      ],
    });
    beginAuction(session);
    expect((session.state.phase as any).currentBidderIndex).toBe(0);
    session.messageId = "msg-board";
    session.auctionMessageId = "msg-auction";

    const { channel, messages, sends } = makeChannel();
    messages["msg-board"] = makeMsg("msg-board");
    messages["msg-auction"] = makeMsg("msg-auction");
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);

    const { interaction, state } = fakeModal(`mono:modal:bid:${session.id}`, "u2", { amount: "100" });
    await manager.handleInteraction(interaction as never);

    expect(state.replies[0].content).toContain("Bid placed");
    expect(messages["msg-auction"]!.edits).toHaveLength(1);
    expect(messages["msg-auction"]!.edits[0].content).toBe("auction-view");
    expect(messages["msg-board"]!.edits).toHaveLength(0);
    expect(sends).toHaveLength(0);
    expect(session.auctionMessageId).toBe("msg-auction");
    expect(session.state.phase.kind).toBe("auction");
    expect((session.state.phase as any).currentBid).toBe(100);
  });

  it("a bid that wins the auction closes the auction message and sends a fresh turn message", async () => {
    const session = makeSession({
      id: "gWin",
      players: [
        { id: "u1", name: "Alice" },
        { id: "u2", name: "Bob" },
      ],
    });
    beginAuction(session);
    expect(session.state.phase.kind).toBe("auction");
    expect((session.state.phase as any).eligibleOrder).toEqual(["u2"]);
    session.messageId = "msg-board";
    session.auctionMessageId = "msg-auction";

    const { channel, messages, sends } = makeChannel();
    messages["msg-board"] = makeMsg("msg-board");
    messages["msg-auction"] = makeMsg("msg-auction");
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);

    const { interaction, state } = fakeModal(`mono:modal:bid:${session.id}`, "u2", { amount: "60" });
    await manager.handleInteraction(interaction as never);

    expect(state.replies[0].content).toContain("Bid placed");
    expect(session.state.phase.kind).toBe("post_roll");
    expect(session.state.properties[1]!.ownerId).toBe("u2");
    // Auction message closed with the summary and no buttons, id cleared.
    expect(messages["msg-auction"]!.edits).toHaveLength(1);
    expect(messages["msg-auction"]!.edits[0].content).toBe("auction-closed:1");
    expect(session.auctionMessageId).toBeNull();
    // Old board message is not overwritten; a fresh turn message is sent instead.
    expect(messages["msg-board"]!.edits).toHaveLength(0);
    expect(sends).toHaveLength(1);
    expect(sends[0].content).toBe("game-view");
    expect(session.messageId).toBe("sent-1");
  });
});

describe("tick error isolation", () => {
  it("isolates a throwing session and still steps a later session in the same tick", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { channel } = makeChannel();
    const { manager } = makeManager({ "chan-1": channel });

    const sessionA = makeSession({
      id: "gA",
      players: [
        { id: "u1", name: "Alice" },
        { id: "u2", name: "Bob" },
      ],
    });
    sessionA.state.turnStartedAtMs = Date.now();
    sessionA.lastTimerEditAtMs = 0;

    const sessionB = makeSession({
      id: "gB",
      players: [
        { id: "u1", name: "Alice" },
        { id: "bot-1", name: "Bot 1", isBot: true, botDifficulty: "normal" },
      ],
    });
    sessionB.state.currentPlayerIndex = 1;
    sessionB.state.phase = { kind: "pre_roll" };
    sessionB.state.turnStartedAtMs = Date.now();
    sessionB.lastBotStepAtMs = 0;

    (manager as any).sessions.set(sessionA.id, sessionA);
    (manager as any).sessions.set(sessionB.id, sessionB);
    (manager as any).refreshTimerLine = async () => {
      throw new Error("simulated render failure");
    };

    await expect((manager as any).tick()).resolves.toBeUndefined();
    expect(sessionA.busy).toBe(false);
    expect(sessionB.lastBotStepAtMs).toBeGreaterThan(0);
    expect(sessionB.state.lastRoll).not.toBeNull();
    expect(
      errorSpy.mock.calls.some(
        (call) => String(call[0]).includes("Session tick error") && String(call[0]).includes("gA"),
      ),
    ).toBe(true);
  });

  it("answers a deferred component with an ephemeral follow-up (never overwriting its message)", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const session = makeSession({ id: "gDefer" });
    session.state.phase = { kind: "casino", playerId: "u1", betAmount: 1000 };
    const { channel } = makeChannel();
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);

    // Fail after deferUpdate() has already acknowledged the interaction.
    vi.mocked(buildActionRows).mockImplementationOnce(() => {
      throw new Error("render exploded");
    });
    const { interaction, state } = fakeButton(`mono:casino:pick:2:${session.id}`, "u1");
    await manager.handleInteraction(interaction as never);

    expect(state.deferUpdates).toBe(1);
    // No editReply: the deferredUpdate target is the Roll/Landed/board message and must not be clobbered.
    expect(state.edits).toHaveLength(0);
    expect(state.followUps).toHaveLength(1);
    expect(state.followUps[0].content).toContain("That action couldn't be completed");
    expect(state.followUps[0].flags).toBe(MessageFlags.Ephemeral);
    expect(errorSpy).toHaveBeenCalled();
  });

  it("uses editReply for a deferred slash command that throws", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const session = makeSession({ id: "gStatus" });
    const { channel } = makeChannel();
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);
    vi.mocked(buildStatusView).mockRejectedValueOnce(new Error("status render failed"));

    const { interaction, state } = fakeCommand("mp-status", "u1", {}, channel);
    await manager.handleInteraction(interaction as never);

    expect(state.deferred).toBe(true);
    expect(state.followUps).toHaveLength(0);
    expect(state.edits).toHaveLength(1);
    expect(state.edits[0].content).toContain("That action couldn't be completed");
    expect(errorSpy).toHaveBeenCalled();
  });
});

describe("lobby concurrency", () => {
  it("double-clicking Start creates exactly one session and one game message", async () => {
    const { channel, messages, sends } = makeChannel();
    messages["lobby-msg"] = makeMsg("lobby-msg");
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).lobbies.set("m1", makeLobby({ id: "m1" }));

    let releaseFirst: () => void = () => {};
    let signalParked: () => void = () => {};
    const parked = new Promise<void>((resolve) => {
      signalParked = resolve;
    });
    const click1 = fakeButton("mono:lobby:start:m1", "u1", {
      messageId: "lobby-msg",
      deferUpdate: async () => {
        signalParked();
        await new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
      },
    });
    const click2 = fakeButton("mono:lobby:start:m1", "u1", { messageId: "lobby-msg" });

    const first = manager.handleInteraction(click1.interaction as never);
    await parked;
    // While the first click is parked (after reserving the lobby), the second click arrives.
    await manager.handleInteraction(click2.interaction as never);
    expect(click2.state.replies[0].content).toContain("ended or expired");
    releaseFirst();
    await first;

    const sessions = (manager as any).sessions as Map<string, ActiveGameSession>;
    expect(sessions.size).toBe(1);
    expect((manager as any).lobbies.size).toBe(0);
    expect(sends).toHaveLength(1);
    expect(click1.state.edits).toHaveLength(1);
    expect(click1.state.edits[0].content).toContain("game started");
    expect(sessions.get("m1")!.messageId).toBe("sent-1");
  });

  it("serializes concurrent joins so only one fresh lobby message remains and no orphan is left", async () => {
    const { channel, messages, sends } = makeChannel();
    messages["lobby-msg"] = makeMsg("lobby-msg");
    const { manager } = makeManager({ "chan-1": channel });
    const lobby = makeLobby({
      id: "lobby-1",
      messageId: "lobby-msg",
      players: [{ id: "u1", name: "Alice" }],
    });
    (manager as any).lobbies.set(lobby.id, lobby);

    const join1 = fakeButton("mono:lobby:join:lobby-1", "u2");
    const join2 = fakeButton("mono:lobby:join:lobby-1", "u3");
    await Promise.all([
      manager.handleInteraction(join1.interaction as never),
      manager.handleInteraction(join2.interaction as never),
    ]);

    expect(join1.state.deferUpdates).toBe(1);
    expect(join2.state.deferUpdates).toBe(1);
    expect(lobby.players.map((p) => p.id).sort()).toEqual(["u1", "u2", "u3"]);
    expect(sends).toHaveLength(2);
    expect(messages["lobby-msg"]!.deleted).toBe(true);
    expect(messages["sent-1"]!.deleted).toBe(true);
    expect(messages["sent-2"]!.deleted).toBe(false);
    expect(lobby.messageId).toBe("sent-2");
  });

  it("holds a lobby-start session busy so a tick cannot act before its first board message", async () => {
    const { channel, messages } = makeChannel();
    messages["lobby-msg"] = makeMsg("lobby-msg");
    let manager!: MonopolySessionManager;
    const made = makeManager({ "chan-1": channel });
    manager = made.manager;

    let busyDuringSend: boolean | undefined;
    let lastRollDuringSend: unknown = "not-run";
    const originalSend = channel.send;
    channel.send = async (payload: any) => {
      const sessions = (manager as any).sessions as Map<string, ActiveGameSession>;
      const session = [...sessions.values()][0];
      busyDuringSend = session?.busy;
      await (manager as any).tick();
      lastRollDuringSend = session ? session.state.lastRoll : "no-session";
      return originalSend(payload);
    };

    const lobby = makeLobby({
      id: "m1",
      messageId: "lobby-msg",
      hostId: "u1",
      players: [
        { id: "bot-1", name: "Bot 1", isBot: true, botDifficulty: "normal" },
        { id: "u1", name: "Alice" },
      ],
    });
    (manager as any).lobbies.set(lobby.id, lobby);

    const click = fakeButton("mono:lobby:start:m1", "u1", { messageId: "lobby-msg" });
    await manager.handleInteraction(click.interaction as never);

    expect(busyDuringSend).toBe(true);
    expect(lastRollDuringSend).toBeNull();
    const session = [
      ...((manager as any).sessions as Map<string, ActiveGameSession>).values(),
    ][0]!;
    expect(session.busy).toBe(false);
  });

  it("cleans up a half-initialized lobby-start session when the first board render fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { channel, messages } = makeChannel();
    messages["lobby-msg"] = makeMsg("lobby-msg");
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).lobbies.set("m1", makeLobby({ id: "m1", messageId: "lobby-msg" }));

    let captured: ActiveGameSession | undefined;
    vi.mocked(buildGameView).mockImplementationOnce(async (session) => {
      captured = session;
      throw new Error("render failed");
    });

    const click = fakeButton("mono:lobby:start:m1", "u1", { messageId: "lobby-msg" });
    await manager.handleInteraction(click.interaction as never);

    expect(captured).toBeDefined();
    expect(captured!.busy).toBe(false);
    expect(captured!.stopped).toBe(true);
    expect((manager as any).sessions.size).toBe(0);
    expect((manager as any).channelToId.has("chan-1")).toBe(false);
    expect(errorSpy).toHaveBeenCalled();
  });

  it("cleans up a /mp-dev test session when its initial board render fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { channel } = makeChannel();
    const { manager } = makeManager({ "chan-1": channel }, { devUserId: "dev-1" });

    let captured: ActiveGameSession | undefined;
    vi.mocked(buildGameView).mockImplementationOnce(async (session) => {
      captured = session;
      throw new Error("render failed");
    });

    const cmd = fakeCommand(
      "mp-dev",
      "dev-1",
      { __sub: "test", mode: "classic", include_me: true, bots: 1, thread: false },
      channel,
    );
    await manager.handleInteraction(cmd.interaction as never);

    expect(captured).toBeDefined();
    expect(captured!.busy).toBe(false);
    expect(captured!.stopped).toBe(true);
    expect((manager as any).sessions.size).toBe(0);
    expect((manager as any).channelToId.has("chan-1")).toBe(false);
    expect(errorSpy).toHaveBeenCalled();
  });

  it("cleans up a /mp-dev test session when its first board message cannot be sent", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { channel } = makeChannel();
    const { manager } = makeManager({ "chan-1": channel }, { devUserId: "dev-1" });

    let captured: ActiveGameSession | undefined;
    let busyDuringSend: boolean | undefined;
    channel.send = async () => {
      captured = [...((manager as any).sessions as Map<string, ActiveGameSession>).values()][0];
      busyDuringSend = captured?.busy;
      throw new Error("send failed");
    };

    const cmd = fakeCommand(
      "mp-dev",
      "dev-1",
      { __sub: "test", mode: "classic", include_me: true, bots: 1, thread: false },
      channel,
    );
    await manager.handleInteraction(cmd.interaction as never);

    expect(busyDuringSend).toBe(true);
    expect(captured).toBeDefined();
    expect(captured!.busy).toBe(false);
    expect(captured!.stopped).toBe(true);
    expect((manager as any).sessions.size).toBe(0);
    expect((manager as any).channelToId.has("chan-1")).toBe(false);
    expect(
      errorSpy.mock.calls.some((call) => String(call[0]).includes("send game message failed")),
    ).toBe(true);
  });

  it("holds a /mp-dev test session busy so a tick cannot bot-step before the first board message", async () => {
    const { channel, sends } = makeChannel();
    let manager!: MonopolySessionManager;
    const made = makeManager({ "chan-1": channel }, { devUserId: "dev-1" });
    manager = made.manager;

    let busyDuringSend: boolean | undefined;
    let lastRollDuringSend: unknown = "not-run";
    const originalSend = channel.send;
    channel.send = async (payload: any) => {
      const sessions = (manager as any).sessions as Map<string, ActiveGameSession>;
      const session = [...sessions.values()][0];
      busyDuringSend = session?.busy;
      await (manager as any).tick();
      lastRollDuringSend = session ? session.state.lastRoll : "no-session";
      return originalSend(payload);
    };

    const cmd = fakeCommand(
      "mp-dev",
      "dev-1",
      { __sub: "test", mode: "classic", include_me: false, bots: 2, thread: false },
      channel,
    );
    await manager.handleInteraction(cmd.interaction as never);

    expect(busyDuringSend).toBe(true);
    expect(lastRollDuringSend).toBeNull();
    const session = [
      ...((manager as any).sessions as Map<string, ActiveGameSession>).values(),
    ][0]!;
    expect(session.busy).toBe(false);
    expect(sends.length).toBeGreaterThan(0);
  });
});

describe("message-history invariant", () => {
  it("tb:send posts a dedicated public trade offer message and leaves the turn message active", async () => {
    const session = makeSession({ id: "gTrade" });
    session.state.phase = { kind: "buy_decision", playerId: "u1", position: 1, price: 600 };
    session.messageId = "msg-roll";
    session.tradeDrafts.set("u1", {
      fromPlayerId: "u1",
      toPlayerId: "u2",
      offer: { cash: 100, properties: [] },
      request: { cash: 100, properties: [] },
    });
    const { channel, messages, sends } = makeChannel();
    messages["msg-roll"] = makeMsg("msg-roll");
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);

    const { interaction, state } = fakeButton(`mono:tb:send:${session.id}`, "u1");
    await manager.handleInteraction(interaction as never);

    // The turn message stays live (its buttons are not stripped by proposing a trade).
    expect(messages["msg-roll"]!.edits).toEqual([]);
    expect(sends).toHaveLength(1);
    expect(sends[0].content).toContain("offered you a trade");
    expect(sends[0].content).toContain("<@u2>");
    expect(sends[0].allowedMentions).toEqual({ users: ["u2"] });
    const offerLabels = sends[0].components.flatMap((row: any) =>
      row.toJSON().components.map((c: any) => c.label),
    );
    expect(offerLabels).toEqual(["Accept trade", "Decline", "Withdraw offer"]);
    expect(session.messageId).toBe("msg-roll");
    expect(state.updates[0].content).toContain("Trade offer sent");
    expect(session.tradeDrafts.has("u1")).toBe(false);
    expect(session.state.pendingTrades).toHaveLength(1);
    expect(session.tradeMessageIds!.get(session.state.pendingTrades[0]!.id)).toBe("sent-1");
  });

  it("casino pick edits only components (keeps dice/spotlight history intact)", async () => {
    const session = makeSession({ id: "gCasino" });
    session.state.phase = { kind: "casino", playerId: "u1", betAmount: 1000 };
    session.messageId = "msg-roll";
    const { channel, messages, sends } = makeChannel();
    messages["msg-roll"] = makeMsg("msg-roll");
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);

    const { interaction, state } = fakeButton(`mono:casino:pick:2:${session.id}`, "u1");
    await manager.handleInteraction(interaction as never);

    expect(state.deferUpdates).toBe(1);
    expect(state.edits).toHaveLength(1);
    expect(Object.keys(state.edits[0])).toEqual(["components"]);
    expect(state.edits[0].components).toEqual([{ marker: "action-rows" }]);
    expect(session.casinoPicks.get("u1")).toEqual([2]);
    expect(messages["msg-roll"]!.edits).toHaveLength(0);
    expect(sends).toHaveLength(0);
  });

  it("/mp-theme updates active session themes without rewriting their messages", async () => {
    const { channel, messages } = makeChannel();
    messages["msg-board"] = makeMsg("msg-board");
    const { manager } = makeManager({ "chan-1": channel });
    const session = makeSession({ id: "gTheme" });
    session.themeId = "modern";
    (manager as any).sessions.set(session.id, session);

    const perms = { has: () => true };
    const { interaction, state } = fakeCommand("mp-theme", "mod-1", { style: "vintage" }, channel, {
      memberPermissions: perms,
    });
    await manager.handleInteraction(interaction as never);

    expect(session.themeId).toBe("vintage");
    expect(messages["msg-board"]!.edits).toHaveLength(0);
    expect(state.deferred).toBe(true);
    expect(state.edits[0].content).toContain("Vintage");
  });

  it("updateAuctionMessage resends only for unknown-message errors and keeps the id on transient failures", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { channel, messages, sends } = makeChannel();
    const { manager } = makeManager({ "chan-1": channel });
    const session = makeSession({ id: "gAuc" });
    beginAuction(session);
    session.auctionMessageId = "msg-auction";
    const originalFetch = channel.messages.fetch;

    // Transient failure: no duplicate auction UI, id preserved.
    channel.messages.fetch = async () => {
      const err: any = new Error("Service Unavailable");
      err.code = 0;
      throw err;
    };
    await (manager as any).updateAuctionMessage(session);
    expect(sends).toHaveLength(0);
    expect(session.auctionMessageId).toBe("msg-auction");
    expect(errorSpy).toHaveBeenCalled();

    // Deleted message (10008): recover with exactly one fresh auction message.
    channel.messages.fetch = async () => {
      const err: any = new Error("Unknown Message");
      err.code = 10008;
      throw err;
    };
    await (manager as any).updateAuctionMessage(session);
    expect(sends).toHaveLength(1);
    expect(session.auctionMessageId).toBe("sent-1");

    // Normal update edits the existing auction message in place.
    channel.messages.fetch = originalFetch;
    await (manager as any).updateAuctionMessage(session);
    expect(messages["sent-1"]!.edits).toHaveLength(1);
    expect(messages["sent-1"]!.edits[0].content).toBe("auction-view");
  });
});

describe("lobby permissions & input validation", () => {
  it("rejects non-host bot addition, invalid difficulty, and accepts a valid host request", async () => {
    const { channel } = makeChannel();
    const { manager } = makeManager({ "chan-1": channel });
    const lobby = makeLobby({ id: "m1", messageId: "lobby-msg" });
    (manager as any).lobbies.set(lobby.id, lobby);

    const outsider = fakeButton("mono:botdiff:hard:m1", "u2");
    await manager.handleInteraction(outsider.interaction as never);
    expect(outsider.state.replies[0].content).toContain("Only the host");
    expect(lobby.players).toHaveLength(2);

    const badDifficulty = fakeButton("mono:botdiff:insane:m1", "u1");
    await manager.handleInteraction(badDifficulty.interaction as never);
    expect(badDifficulty.state.replies[0].content).toContain("Invalid bot difficulty");
    expect(lobby.players).toHaveLength(2);

    const host = fakeButton("mono:botdiff:easy:m1", "u1");
    await manager.handleInteraction(host.interaction as never);
    expect(lobby.players).toHaveLength(3);
    expect(lobby.players[2]!.isBot).toBe(true);
    expect(host.state.updates[0].content).toContain("Bot 1");
    expect(host.state.updates[0].content).toContain("easy bot");
  });

  it("requires host and Custom-mode lobby for custom rules modal submissions", async () => {
    const { channel } = makeChannel();
    const { manager } = makeManager({ "chan-1": channel });
    const fields = {
      startingCash: "20000",
      turnTimerSeconds: "90",
      salaryAndTax: "40,55",
      toggles: "y,n,y",
      sellBackAndMortgage: "75,5",
    };

    const customLobby = makeLobby({
      id: "custom-1",
      mode: "custom",
      messageId: "lobby-msg",
    });
    (manager as any).lobbies.set(customLobby.id, customLobby);

    // Non-host cannot change rules.
    const outsider = fakeModal("mono:modal:custom:custom-1", "u2", fields);
    await manager.handleInteraction(outsider.interaction as never);
    expect(outsider.state.replies[0].content).toContain("Only the host");
    expect(customLobby.customRules).toEqual({});

    // Host of a non-Custom lobby cannot submit the custom modal either.
    const classicLobby = makeLobby({ id: "classic-1", mode: "classic", messageId: "lobby-msg" });
    (manager as any).lobbies.set(classicLobby.id, classicLobby);
    const wrongMode = fakeModal("mono:modal:custom:classic-1", "u1", fields);
    await manager.handleInteraction(wrongMode.interaction as never);
    expect(wrongMode.state.replies[0].content).toContain("Custom mode lobby");
    expect(classicLobby.customRules).toEqual({});

    // Host of a Custom lobby succeeds.
    const host = fakeModal("mono:modal:custom:custom-1", "u1", fields);
    await manager.handleInteraction(host.interaction as never);
    expect(host.state.replies[0].content).toContain("Custom rules updated");
    expect(customLobby.customRules).toMatchObject({
      startingCash: 20000,
      turnTimerSeconds: 90,
      buildingSellBackRatio: 0.75,
      mortgageDurationRounds: 5,
    });
  });

  it("spectator Trade click is rejected with a friendly error and no draft is created", async () => {
    const session = makeSession({ id: "gSpec" });
    const { channel } = makeChannel();
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);

    const { interaction, state } = fakeButton(`mono:game:trade:${session.id}`, "spectator");
    await manager.handleInteraction(interaction as never);

    expect(state.replies[0].content).toContain("You must be an active player in this game to trade.");
    expect(session.tradeDrafts.has("spectator")).toBe(false);
  });
});

describe("thread fallback channel mapping", () => {
  it("/mp-create thread:true fallback refuses to clobber an active lobby mapping", async () => {
    const { channel } = makeChannel();
    const { manager } = makeManager({ "chan-1": channel });

    const first = fakeCommand("mp-create", "u1", { mode: "classic", thread: false }, channel);
    await manager.handleInteraction(first.interaction as never);
    const lobbies = (manager as any).lobbies as Map<string, LobbyState>;
    const channelToId = (manager as any).channelToId as Map<string, string>;
    expect(lobbies.size).toBe(1);
    const firstLobbyId = channelToId.get("chan-1");
    expect(firstLobbyId).toBeDefined();

    const second = fakeCommand("mp-create", "u1", { mode: "classic", thread: true }, channel);
    await manager.handleInteraction(second.interaction as never);

    expect(second.state.deferred).toBe(true);
    expect(second.state.edits[0].content).toContain("couldn't create a thread");
    expect(second.state.edits[0].content).toContain("already active");
    expect(lobbies.size).toBe(1);
    expect(channelToId.get("chan-1")).toBe(firstLobbyId);
    expect((manager as any).sessions.size).toBe(0);

    // The original lobby is still reachable for joins.
    const join = fakeCommand("mp-join", "u3", {}, channel);
    await manager.handleInteraction(join.interaction as never);
    expect(join.state.replies[0].content).toContain("joined");
    expect(lobbies.get(firstLobbyId!)!.players.map((p) => p.id)).toEqual(["u1", "u3"]);
    expect(channelToId.get("chan-1")).toBe(firstLobbyId);
  });

  it("/mp-dev test thread:true fallback refuses to clobber an active lobby mapping", async () => {
    const { channel } = makeChannel();
    const { manager } = makeManager({ "chan-1": channel }, { devUserId: "dev-1" });
    const lobby = makeLobby({ id: "l-dev", channelId: "chan-1", hostId: "u1" });
    (manager as any).lobbies.set(lobby.id, lobby);
    (manager as any).channelToId.set("chan-1", lobby.id);

    const cmd = fakeCommand(
      "mp-dev",
      "dev-1",
      { __sub: "test", mode: "classic", thread: true, include_me: true, bots: 1 },
      channel,
    );
    await manager.handleInteraction(cmd.interaction as never);

    expect(cmd.state.deferred).toBe(true);
    expect(cmd.state.edits[0].content).toContain("couldn't create a thread");
    expect((manager as any).lobbies.size).toBe(1);
    expect((manager as any).sessions.size).toBe(0);
    expect((manager as any).channelToId.get("chan-1")).toBe("l-dev");
  });
});

describe("game-end persistence resilience", () => {
  it("keeps a finished session alive for retry when profile recording throws, then cleans up once", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { channel } = makeChannel();
    const recordGameEnd = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error("disk full");
      })
      .mockImplementation(() => []);
    const { manager } = makeManager({ "chan-1": channel }, { profileStore: { recordGameEnd } });

    const session = makeSession({ id: "gEnd", channelId: "chan-1" });
    session.state.phase = { kind: "game_over", winnerIds: ["u1"], winningTeam: null };
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);

    await (manager as any).tick();
    // Recording failed: session/mapping kept, statsRecorded left false for a retry.
    expect((manager as any).sessions.has(session.id)).toBe(true);
    expect((manager as any).channelToId.get("chan-1")).toBe(session.id);
    expect(session.statsRecorded).toBeFalsy();
    expect(recordGameEnd).toHaveBeenCalledTimes(1);
    expect(
      errorSpy.mock.calls.some((call) => String(call[0]).includes("Failed to record game end")),
    ).toBe(true);

    await (manager as any).tick();
    expect(recordGameEnd).toHaveBeenCalledTimes(2);
    expect(session.statsRecorded).toBe(true);
    expect((manager as any).sessions.has(session.id)).toBe(false);
    expect((manager as any).channelToId.has("chan-1")).toBe(false);

    // Repeated cleanup must not record again.
    (manager as any).cleanupIfEnded(session);
    expect(recordGameEnd).toHaveBeenCalledTimes(2);
  });
});

describe("casino picks & stop lifecycle", () => {
  it("clears stale casino picks when the turn timer auto-skips the casino", async () => {
    const session = makeSession({ id: "gSkip" });
    session.state.phase = { kind: "casino", playerId: "u1", betAmount: 1000 };
    session.casinoPicks.set("u1", [2, 5]);
    session.state.turnStartedAtMs = 0; // turn timer expired long ago
    const { channel } = makeChannel();
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);

    await (manager as any).tick();

    expect(session.state.phase.kind).not.toBe("casino");
    expect(session.casinoPicks.get("u1")).toBeUndefined();
    expect(session.casinoPicks.size).toBe(0);
  });

  it("/mp-stop marks the session stopped, disables buttons, and blocks in-flight posting", async () => {
    const session = makeSession({ id: "gStop", channelId: "chan-1" });
    session.messageId = "msg-board";
    session.auctionMessageId = "msg-auction";
    const { channel, messages, sends } = makeChannel();
    messages["msg-board"] = makeMsg("msg-board");
    messages["msg-auction"] = makeMsg("msg-auction");
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);

    const stop = fakeCommand("mp-stop", "u1", {}, channel);
    await manager.handleInteraction(stop.interaction as never);

    expect(session.stopped).toBe(true);
    expect((manager as any).sessions.has(session.id)).toBe(false);
    expect((manager as any).channelToId.has("chan-1")).toBe(false);
    expect(messages["msg-board"]!.edits).toEqual([
      { content: "", components: [], allowedMentions: { parse: [] } },
    ]);
    expect(messages["msg-auction"]!.edits).toEqual([
      { content: "", components: [], allowedMentions: { parse: [] } },
    ]);
    expect(session.auctionMessageId).toBeNull();
    expect(stop.state.replies[0].content).toContain("Stopped the active");

    // In-flight work that resolves after /mp-stop must not post anything new.
    await (manager as any).dispatchSessionTransition(
      session,
      "game",
      "roll",
      { ok: true, events: [] },
      Date.now(),
    );
    await (manager as any).refreshTimerLine(session, Date.now());
    await (manager as any).sendFreshGameMessage(session, {
      content: "late",
      embeds: [],
      components: [],
      files: [],
    });
    expect(sends).toHaveLength(0);
    expect(messages["msg-board"]!.edits).toHaveLength(1);
  });

  it("/mp-stop finalizes pending game-end stats before removing a finished session", async () => {
    const { channel } = makeChannel();
    const recordGameEnd = vi.fn(() => []);
    const { manager } = makeManager({ "chan-1": channel }, { profileStore: { recordGameEnd } });
    const session = makeSession({ id: "gStopEnd", channelId: "chan-1" });
    session.state.phase = { kind: "game_over", winnerIds: ["u1"], winningTeam: null };
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);

    const stop = fakeCommand("mp-stop", "u1", {}, channel);
    await manager.handleInteraction(stop.interaction as never);

    expect(recordGameEnd).toHaveBeenCalledTimes(1);
    expect(session.statsRecorded).toBe(true);
    expect(session.stopped).toBe(true);
    expect((manager as any).sessions.has(session.id)).toBe(false);
    expect((manager as any).channelToId.has("chan-1")).toBe(false);
    expect(stop.state.replies[0].content).toContain("Stopped the active");
  });

  it("/mp-stop still removes the session and logs when pending stats recording fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { channel } = makeChannel();
    const recordGameEnd = vi.fn(() => {
      throw new Error("disk full");
    });
    const { manager } = makeManager({ "chan-1": channel }, { profileStore: { recordGameEnd } });
    const session = makeSession({ id: "gStopFail", channelId: "chan-1" });
    session.state.phase = { kind: "game_over", winnerIds: ["u1"], winningTeam: null };
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);

    const stop = fakeCommand("mp-stop", "u1", {}, channel);
    await manager.handleInteraction(stop.interaction as never);

    expect(recordGameEnd).toHaveBeenCalledTimes(1);
    expect(session.statsRecorded).toBeFalsy();
    expect(session.stopped).toBe(true);
    expect((manager as any).sessions.has(session.id)).toBe(false);
    expect((manager as any).channelToId.has("chan-1")).toBe(false);
    expect(
      errorSpy.mock.calls.some((call) => String(call[0]).includes("Failed to record game end")),
    ).toBe(true);
  });
});

describe("command echo hardening", () => {
  it("/mp-company truncates and neutralizes mention parsing in not-found replies", async () => {
    const { channel } = makeChannel();
    const { manager } = makeManager({ "chan-1": channel });
    const longQuery = `@everyone ${"x".repeat(300)}`;
    const { interaction, state } = fakeCommand("mp-company", "u1", { name: longQuery }, channel);
    await manager.handleInteraction(interaction as never);

    const reply = state.replies[0];
    expect(reply.allowedMentions).toEqual({ parse: [] });
    expect(reply.content).not.toContain(longQuery);
    expect(reply.content.length).toBeLessThan(150);
    expect(reply.content).toContain("…");
  });
});

describe("send/edit failure logging", () => {
  it("logs a concise context line when a fresh game message send fails, without throwing", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const session = makeSession({ id: "gLog" });
    const { channel } = makeChannel();
    channel.send = async () => {
      throw new Error("Discord send failed");
    };
    const { manager } = makeManager({ "chan-1": channel });

    await expect(
      (manager as any).sendFreshGameMessage(session, {
        content: "x",
        embeds: [],
        components: [],
        files: [],
      }),
    ).resolves.toBe(false);

    const call = errorSpy.mock.calls.find((c) =>
      String(c[0]).includes("send game message failed"),
    );
    expect(call).toBeDefined();
    expect(String(call![0])).toContain("channel=chan-1");
    expect(String(call![0])).toContain("session=gLog");
    expect(String(call![1])).toContain("Discord send failed");
  });

  it("does not log expected unknown-message (10008) failures for button cleanup", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { channel } = makeChannel();
    channel.messages.fetch = async () => {
      const err: any = new Error("Unknown Message");
      err.code = 10008;
      throw err;
    };
    const { manager } = makeManager({ "chan-1": channel });

    await (manager as any).disableMessageButtons("chan-1", "gone-msg");
    expect(errorSpy).not.toHaveBeenCalled();
  });
});

describe("UX refresh: rules panel, trade offers, surrender, manage and prompts", () => {
  it("opens the host-only Custom rules panel, applies validated changes, and ignores invalid values", async () => {
    const { channel, messages } = makeChannel();
    messages["lobby-msg"] = makeMsg("lobby-msg");
    const { manager } = makeManager({ "chan-1": channel });
    const customLobby = makeLobby({
      id: "custom-1",
      mode: "custom",
      messageId: "lobby-msg",
      hostId: "u1",
    });
    (manager as any).lobbies.set(customLobby.id, customLobby);

    const open = fakeButton("mono:lobby:custom:custom-1", "u1");
    await manager.handleInteraction(open.interaction as never);
    expect(open.state.replies).toHaveLength(1);
    expect(open.state.replies[0].flags).toBe(MessageFlags.Ephemeral);
    expect(open.state.replies[0].embeds[0].data.title).toBe("Custom rules · Money & time");
    expect(open.state.replies[0].components).toHaveLength(5);
    expect(open.state.modal).toBeNull();

    const outsider = fakeButton("mono:lobby:custom:custom-1", "u2");
    await manager.handleInteraction(outsider.interaction as never);
    expect(outsider.state.replies[0].content).toContain("Only the host (Alice)");
    expect(outsider.state.updates).toHaveLength(0);

    const classicLobby = makeLobby({ id: "classic-2", mode: "classic", messageId: "lobby-msg" });
    (manager as any).lobbies.set(classicLobby.id, classicLobby);
    const wrongMode = fakeButton("mono:lobby:custom:classic-2", "u1");
    await manager.handleInteraction(wrongMode.interaction as never);
    expect(wrongMode.state.replies[0].content).toContain("Custom mode lobby");

    // Valid select: applies immediately, updates ephemeral panel and repaints the lobby.
    const cash = fakeSelect("mono:crules:cash:custom-1", "u1", ["20000"]);
    await manager.handleInteraction(cash.interaction as never);
    expect(customLobby.customRules.startingCash).toBe(20000);
    expect(messages["lobby-msg"]!.edits).toHaveLength(1);
    const cashPanel = cash.state.updates[0];
    expect(cashPanel.embeds[0].data.description).toContain("Starting cash:** $20,000");
    expect(cashPanel.embeds[0].data.description).toContain("Starting cash set to $20,000");

    // Invalid values are rejected with no coercion and no lobby update.
    const badCash = fakeSelect("mono:crules:cash:custom-1", "u1", ["6500"]);
    await manager.handleInteraction(badCash.interaction as never);
    expect(badCash.state.replies[0].content).toContain("Nothing changed");
    expect(customLobby.customRules.startingCash).toBe(20000);
    expect(messages["lobby-msg"]!.edits).toHaveLength(1);

    const badTax = fakeSelect("mono:crules:tax:custom-1", "u1", ["20"]);
    await manager.handleInteraction(badTax.interaction as never);
    expect(badTax.state.replies[0].content).toContain("can't start before salary stops");
    expect(customLobby.customRules.rentTaxStartMinutes).toBeUndefined();

    const salary = fakeSelect("mono:crules:salary:custom-1", "u1", ["70"]);
    await manager.handleInteraction(salary.interaction as never);
    expect(customLobby.customRules.salaryStopMinutes).toBe(70);
    expect(customLobby.customRules.rentTaxStartMinutes).toBe(70);
    expect(salary.state.updates[0].embeds[0].data.description).toContain("rent tax start moved to minute 70");

    const badSell = fakeSelect("mono:crules:sellback:custom-1", "u1", ["0.55"]);
    await manager.handleInteraction(badSell.interaction as never);
    expect(badSell.state.replies[0].content).toContain("must be 50%, 75%, or 100%");
    expect(customLobby.customRules.buildingSellBackRatio).toBeUndefined();

    const page = fakeButton("mono:crules:page:building:custom-1", "u1");
    await manager.handleInteraction(page.interaction as never);
    expect(page.state.updates[0].embeds[0].data.title).toBe("Custom rules · Building & rounds");

    const toggle = fakeButton("mono:crules:toggle:speed:custom-1", "u1");
    await manager.handleInteraction(toggle.interaction as never);
    expect(customLobby.customRules.speedDieEnabled).toBe(true);
    expect(toggle.state.updates[0].embeds[0].data.description).toContain("Speed Die on.");
    expect(toggle.state.updates[0].embeds[0].data.title).toBe("Custom rules · Building & rounds");

    const close = fakeButton("mono:crules:close:custom-1", "u1");
    await manager.handleInteraction(close.interaction as never);
    expect(close.state.updates[0].content).toContain("closed");
  });

  it("serves the lobby Rules summary and names the host in permission denials", async () => {
    const { channel } = makeChannel();
    const { manager } = makeManager({ "chan-1": channel });
    const lobby = makeLobby({ id: "m-rules", hostId: "u1" });
    (manager as any).lobbies.set(lobby.id, lobby);

    const rules = fakeButton("mono:lobby:rules:m-rules", "u2");
    await manager.handleInteraction(rules.interaction as never);
    expect(rules.state.replies[0].embeds[0].data.title).toBe("Classic table rules");
    expect(rules.state.replies[0].embeds[0].data.description).toContain("75-second turns");
    expect(rules.state.replies[0].embeds[0].data.description).toContain("auction opens at **10%**");

    const start = fakeButton("mono:lobby:start:m-rules", "u2");
    await manager.handleInteraction(start.interaction as never);
    expect(start.state.replies[0].content).toContain("Only the host (Alice) can start the game.");

    const addBot = fakeButton("mono:lobby:addbot:m-rules", "u2");
    await manager.handleInteraction(addBot.interaction as never);
    expect(addBot.state.replies[0].content).toContain("Only the host (Alice) can add bots.");

    const cancel = fakeButton("mono:lobby:cancel:m-rules", "u2");
    await manager.handleInteraction(cancel.interaction as never);
    expect(cancel.state.replies[0].content).toContain("Manage Server");
    expect(cancel.state.replies[0].content).toContain("Only the host (Alice)");

    // Difficulty picker uses sentence-case bot labels and never Danger for Hard.
    const picker = fakeButton("mono:lobby:addbot:m-rules", "u1");
    await manager.handleInteraction(picker.interaction as never);
    const pickerButtons = picker.state.replies[0].components[0].toJSON().components;
    expect(pickerButtons.map((b: any) => b.label)).toEqual(["Easy bot", "Normal bot", "Hard bot"]);
    expect(pickerButtons.some((b: any) => b.style === 4)).toBe(false);

    // Invalid legacy Custom modal fields do not silently coerce.
    const customLobby = makeLobby({ id: "m-invalid", mode: "custom", messageId: "lobby-msg" });
    (manager as any).lobbies.set(customLobby.id, customLobby);
    const invalidModal = fakeModal("mono:modal:custom:m-invalid", "u1", {
      startingCash: "20,000",
      turnTimerSeconds: "75",
      salaryAndTax: "46,61",
      toggles: "n,y,y",
      sellBackAndMortgage: "65,7",
    });
    await manager.handleInteraction(invalidModal.interaction as never);
    expect(invalidModal.state.replies[0].content).toContain("were not changed");
    expect(customLobby.customRules).toEqual({});
  });

  it("posts dedicated offer messages for multiple trades, enforces roles, and settles in place", async () => {
    const session = makeSession({
      id: "gTrade2",
      players: [
        { id: "u1", name: "Alice" },
        { id: "u2", name: "Bob" },
        { id: "u3", name: "Carol" },
      ],
    });
    session.state.properties[1]!.ownerId = "u1"; // Lidl
    session.state.properties[3]!.ownerId = "u2"; // Walmart
    session.messageId = "msg-turn";
    const { channel, messages, sends } = makeChannel();
    messages["msg-turn"] = makeMsg("msg-turn");
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);

    session.tradeDrafts.set("u1", {
      fromPlayerId: "u1",
      toPlayerId: "u2",
      offer: { cash: 100, properties: [1] },
      request: { cash: 0, properties: [3] },
    });
    const send1 = fakeButton(`mono:tb:send:${session.id}`, "u1");
    await manager.handleInteraction(send1.interaction as never);
    expect(sends).toHaveLength(1);
    expect(sends[0].content).toContain("<@u2>");
    expect(sends[0].content).toContain("offered you a trade");
    expect(sends[0].embeds[0].data.description).toContain("**Alice gives:** $100 + Lidl (#1, Supermarkets)");
    expect(sends[0].embeds[0].data.description).toContain("**Bob gives:** Walmart (#3, Supermarkets)");
    expect(sends[0].embeds[0].data.description).toContain("Expires:** when **Alice** rolls or ends their turn");
    expect(sends[0].allowedMentions).toEqual({ users: ["u2"] });
    expect(send1.state.updates[0].content).toContain("Trade offer sent to **Bob**");
    const trade1 = session.state.pendingTrades[0]!;
    expect(session.tradeMessageIds!.get(trade1.id)).toBe("sent-1");
    const offer1Labels = sends[0].components[0].toJSON().components.map((c: any) => c.label);
    expect(offer1Labels).toEqual(["Accept trade", "Decline", "Withdraw offer"]);

    // Second pending offer gets its own message and ping target.
    session.tradeDrafts.set("u1", {
      fromPlayerId: "u1",
      toPlayerId: "u3",
      offer: { cash: 50, properties: [] },
      request: { cash: 50, properties: [] },
    });
    const send2 = fakeButton(`mono:tb:send:${session.id}`, "u1");
    await manager.handleInteraction(send2.interaction as never);
    expect(sends).toHaveLength(2);
    expect(sends[1].content).toContain("<@u3>");
    expect(sends[1].allowedMentions).toEqual({ users: ["u3"] });
    expect(session.state.pendingTrades).toHaveLength(2);
    expect(session.tradeMessageIds!.size).toBe(2);
    expect(session.messageId).toBe("msg-turn");
    expect(messages["msg-turn"]!.edits).toHaveLength(0);
    const trade2 = session.state.pendingTrades[1]!;

    // Role guards: proposer cannot accept; non-proposer cannot withdraw.
    const badAccept = fakeButton(`mono:trade:accept:${trade1.id}:${session.id}`, "u1");
    await manager.handleInteraction(badAccept.interaction as never);
    expect(badAccept.state.replies[0].content).toBe("Only Bob can accept this offer.");
    expect(session.state.pendingTrades).toHaveLength(2);

    const badWithdraw = fakeButton(`mono:trade:cancel:${trade2.id}:${session.id}`, "u2");
    await manager.handleInteraction(badWithdraw.interaction as never);
    expect(badWithdraw.state.replies[0].content).toBe("Only Alice can withdraw this offer.");

    // Recipient accepts: offer message updates in place with the actual transferred terms.
    const accept = fakeButton(`mono:trade:accept:${trade1.id}:${session.id}`, "u2");
    await manager.handleInteraction(accept.interaction as never);
    expect(accept.state.updates).toHaveLength(1);
    expect(accept.state.updates[0].content).toBe("Trade accepted by **Bob**.");
    expect(accept.state.updates[0].components).toEqual([]);
    expect(accept.state.updates[0].embeds[0].data.description).toContain(
      "**Alice gives:** $100 + Lidl (#1, Supermarkets)",
    );
    expect(accept.state.updates[0].embeds[0].data.description).toContain(
      "**Bob gives:** Walmart (#3, Supermarkets)",
    );
    expect(accept.state.updates[0].embeds[0].data.description).toContain("Accepted by **Bob**");
    expect(session.state.properties[1]!.ownerId).toBe("u2");
    expect(session.state.properties[3]!.ownerId).toBe("u1");
    expect(session.state.players[0]!.cash).toBe(14900);
    expect(session.state.players[1]!.cash).toBe(15100);
    expect(session.state.pendingTrades.map((t) => t.id)).toEqual([trade2.id]);
    expect(session.tradeMessageIds!.has(trade1.id)).toBe(false);

    // Expiry on end turn updates the remaining offer message and strips its buttons.
    session.state.phase = { kind: "post_roll" };
    const end = fakeButton(`mono:game:end:${session.id}`, "u1");
    await manager.handleInteraction(end.interaction as never);
    const expiryEdit = messages["sent-2"]!.edits.find((e) => e.content?.includes("expired"));
    expect(expiryEdit).toBeDefined();
    expect(expiryEdit.content).toBe("Offer expired when **Alice** ended their turn.");
    expect(expiryEdit.components).toEqual([]);
    expect(expiryEdit.allowedMentions).toEqual({ users: [] });
    expect(session.tradeMessageIds!.size).toBe(0);
    expect(session.state.pendingTrades).toHaveLength(0);
  });

  it("enforces the 3-pending-offer cap before proposing", async () => {
    const session = makeSession({ id: "gCap" });
    for (let i = 0; i < 3; i++) {
      session.state.pendingTrades.push({
        id: `trade-${i}`,
        fromPlayerId: "u2",
        toPlayerId: "u1",
        offer: { cash: 100, properties: [] },
        request: { cash: 100, properties: [] },
        createdAtMs: 1,
      });
    }
    session.tradeDrafts.set("u1", {
      fromPlayerId: "u1",
      toPlayerId: "u2",
      offer: { cash: 100, properties: [] },
      request: { cash: 100, properties: [] },
    });
    const { channel, sends } = makeChannel();
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);
    const click = fakeButton(`mono:tb:send:${session.id}`, "u1");
    await manager.handleInteraction(click.interaction as never);
    expect(click.state.replies[0].content).toContain("already 3 pending offers");
    expect(sends).toHaveLength(0);
    expect(session.state.pendingTrades).toHaveLength(3);
  });

  it("updates the same ephemeral Trade builder when the Set cash modal is submitted", async () => {
    const session = makeSession({ id: "gCash" });
    session.tradeDrafts.set("u1", {
      fromPlayerId: "u1",
      toPlayerId: "u2",
      offer: { cash: 0, properties: [] },
      request: { cash: 0, properties: [] },
    });
    const { channel } = makeChannel();
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);

    const modal = fakeModal(`mono:modal:tradecash:${session.id}`, "u1", {
      offerCash: "$200",
      reqCash: "150",
    });
    await manager.handleInteraction(modal.interaction as never);
    const draft = session.tradeDrafts.get("u1")!;
    expect(draft.offer.cash).toBe(200);
    expect(draft.request.cash).toBe(150);
    expect(modal.state.updates).toHaveLength(1);
    expect(modal.state.updates[0].content).toBe("trade-builder");
    expect(modal.state.replies).toHaveLength(0);

    const bad = fakeModal(`mono:modal:tradecash:${session.id}`, "u1", {
      offerCash: "12.5",
      reqCash: "0",
    });
    await manager.handleInteraction(bad.interaction as never);
    expect(bad.state.replies[0].content).toContain("Nothing changed");
    expect(session.tradeDrafts.get("u1")!.offer.cash).toBe(200);
  });

  it("moves Surrender into the More select with an ephemeral confirmation and cancellation", async () => {
    const session = makeSession({
      id: "gMore",
      players: [
        { id: "u1", name: "Alice" },
        { id: "u2", name: "Bob" },
      ],
    });
    session.messageId = "msg-board";
    const { channel, messages, sends } = makeChannel();
    messages["msg-board"] = makeMsg("msg-board");
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);

    const select = fakeSelect(`mono:more:${session.id}`, "u1", ["surrender"]);
    await manager.handleInteraction(select.interaction as never);
    expect(select.state.replies).toHaveLength(1);
    expect(select.state.replies[0].flags).toBe(MessageFlags.Ephemeral);
    const confirmButtons = select.state.replies[0].components[0].toJSON().components;
    expect(confirmButtons.map((b: any) => b.label)).toEqual([
      "Surrender and go bankrupt",
      "Keep playing",
    ]);
    expect(confirmButtons[0].style).toBe(4); // Danger only on the confirmation
    expect(confirmButtons[1].style).toBe(2);
    expect(session.state.players[0]!.bankrupt).toBe(false);
    expect(sends).toHaveLength(0);

    const spectator = fakeSelect(`mono:more:${session.id}`, "spectator", ["surrender"]);
    await manager.handleInteraction(spectator.interaction as never);
    expect(spectator.state.replies[0].content).toContain("Only an active player");

    const cancel = fakeButton(`mono:surrender:cancel:${session.id}`, "u1");
    await manager.handleInteraction(cancel.interaction as never);
    expect(cancel.state.updates[0].content).toContain("Surrender cancelled");
    expect(session.state.players[0]!.bankrupt).toBe(false);

    const confirm = fakeButton(`mono:surrender:confirm:${session.id}`, "u1");
    await manager.handleInteraction(confirm.interaction as never);
    expect(confirm.state.updates[0].content).toContain("You surrendered");
    expect(session.state.players[0]!.bankrupt).toBe(true);
    expect(sends.some((s) => s.content === "game-view")).toBe(true);
    expect(messages["msg-board"]!.edits[0].content).toBe("");
  });

  it("keeps read-only More actions usable while busy and replies busy to Pause", async () => {
    const session = makeSession({ id: "gMoreBusy" });
    const { channel } = makeChannel();
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);
    session.busy = true;
    const companies = fakeSelect(`mono:more:${session.id}`, "u1", ["companies"]);
    await manager.handleInteraction(companies.interaction as never);
    expect(companies.state.replies[0].embeds[0].data.title).toContain("Your companies");

    const pause = fakeSelect(`mono:more:${session.id}`, "u1", ["pause"]);
    await manager.handleInteraction(pause.interaction as never);
    expect(pause.state.replies[0].content).toContain("⏳");
    session.busy = false;
    expect(session.state.pauseVote).toBeNull();
  });

  it("opens a debt-focused Raise cash hub, supports Sell, and rejects stale Manage clicks", async () => {
    const session = makeSession({ id: "gMgr" });
    session.state.properties[1]!.ownerId = "u1"; // Lidl
    session.state.properties[3]!.ownerId = "u1"; // Walmart
    session.state.properties[1]!.buildingLevel = 2;
    session.state.properties[3]!.buildingLevel = 2;
    session.state.players[0]!.cash = 200;
    session.state.phase = {
      kind: "debt",
      debtorId: "u1",
      creditorId: "u2",
      amountOwed: 5000,
      reason: "Microsoft",
      isRent: true,
      deadlineMs: Date.now() + 60_000,
      onResolved: { type: "post_roll" },
    };
    const { channel } = makeChannel();
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);

    const raise = fakeButton(`mono:game:manage:${session.id}`, "u1");
    await manager.handleInteraction(raise.interaction as never);
    expect(raise.state.replies[0].embeds[0].data.description).toContain(
      "Sell branches or mortgage companies to cover $5,000 (shortfall $4,800).",
    );
    const hubButtons = raise.state.replies[0].components[0].toJSON().components;
    expect(hubButtons.map((b: any) => b.label)).toEqual([
      "Sell (2)",
      "Mortgage (0)",
      "Unmortgage (0)",
      "Build (0)",
    ]);
    expect(hubButtons[0].style).toBe(3);

    const list = fakeButton(`mono:mgr:menu:sell:${session.id}`, "u1");
    await manager.handleInteraction(list.interaction as never);
    expect(list.state.updates[0].embeds[0].data.title).toContain("Sell branches (2 eligible)");
    const sellIds = list.state.updates[0].components
      .flatMap((row: any) => row.toJSON().components)
      .map((c: any) => c.custom_id);
    expect(sellIds).toContain(`mono:mgr:do:sell:1:${session.id}`);

    const doSell = fakeButton(`mono:mgr:do:sell:1:${session.id}`, "u1");
    await manager.handleInteraction(doSell.interaction as never);
    expect(session.state.properties[1]!.buildingLevel).toBe(1);
    expect(session.state.players[0]!.cash).toBeGreaterThan(200);
    expect(doSell.state.updates[0].embeds[0].data.description).toContain("✅ Sold a building on **Lidl**");

    // Non-current player clicking Manage gets a turn-aware denial pointing at Companies/status.
    session.state.phase = { kind: "pre_roll" };
    session.state.currentPlayerIndex = 1;
    const nonActor = fakeButton(`mono:game:manage:${session.id}`, "u1");
    await manager.handleInteraction(nonActor.interaction as never);
    expect(nonActor.state.replies[0].content).toContain("It's Bob's turn");
    expect(nonActor.state.replies[0].content).toContain("Companies");

    // A stale ephemeral Manage menu explains it is from an earlier turn.
    const stale = fakeButton(`mono:mgr:menu:build:${session.id}`, "u1");
    await manager.handleInteraction(stale.interaction as never);
    expect(stale.state.replies[0].content).toContain("from an earlier turn");
    expect(stale.state.replies[0].content).toContain("Bob");
  });

  it("retires the previous prompt/buttons and refreshes timers without mentions or PNGs", async () => {
    const session = makeSession({ id: "gPrompt" });
    session.messageId = "msg-old";
    const { channel, messages, sends } = makeChannel();
    messages["msg-old"] = makeMsg("msg-old");
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);

    const roll = fakeButton(`mono:game:roll:${session.id}`, "u1");
    await manager.handleInteraction(roll.interaction as never);
    expect(messages["msg-old"]!.edits).toEqual([
      { content: "", components: [], allowedMentions: { parse: [] } },
    ]);
    expect(sends).toHaveLength(1);
    expect(sends[0].content).toBe("roll-landing");
    const liveId = session.messageId;
    expect(liveId).toBe("sent-1");

    await (manager as any).refreshTimerLine(session, Date.now());
    const timerEdit = messages[liveId!]!.edits.at(-1);
    expect(timerEdit).toBeDefined();
    expect(Object.keys(timerEdit).sort()).toEqual(["allowedMentions", "content"]);
    expect(timerEdit.allowedMentions).toEqual({ parse: [] });
    expect(timerEdit.content).not.toContain("<@");
    expect(timerEdit.content).toMatch(/[⏱⚠️]/);
    expect(timerEdit.content).toContain("Auto-");
    // The retired message is never edited again by timer refreshes.
    expect(messages["msg-old"]!.edits).toHaveLength(1);
  });

  it("keeps auction edits file-free and its timer refresh mention-free", async () => {
    const session = makeSession({ id: "gAuc2" });
    beginAuction(session);
    session.messageId = "msg-board";
    session.auctionMessageId = "msg-auction";
    const { channel, messages } = makeChannel();
    messages["msg-board"] = makeMsg("msg-board");
    messages["msg-auction"] = makeMsg("msg-auction");
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);

    await (manager as any).updateAuctionMessage(session);
    const edit = messages["msg-auction"]!.edits[0];
    expect(edit.content).toBe("auction-view");
    expect("files" in edit).toBe(false);
    expect(messages["msg-board"]!.edits).toHaveLength(0);

    await (manager as any).refreshTimerLine(session, Date.now());
    const timerEdit = messages["msg-auction"]!.edits.at(-1);
    expect(timerEdit.allowedMentions).toEqual({ parse: [] });
    expect(timerEdit.content).not.toContain("<@");
    expect(Object.keys(timerEdit).sort()).toEqual(["allowedMentions", "content"]);
  });

  it("rewrites /mp-help onboarding, supports /mp-rules topic switching, and names stop permissions", async () => {
    const { channel } = makeChannel();
    const { manager } = makeManager({ "chan-1": channel });
    const help = fakeCommand("mp-help", "u1", {}, channel);
    await manager.handleInteraction(help.interaction as never);
    const helpDesc = help.state.replies[0].embeds[0].data.description as string;
    expect(helpDesc).toContain("**New here?**");
    expect(helpDesc).toContain("**On your turn**");
    expect(helpDesc).toContain("/mp-create");
    expect(helpDesc).toContain("/mp-profile");
    expect(helpDesc).toContain("Manage Server or Administrator");

    const rules = fakeCommand("mp-rules", "u1", { topic: "timeouts" }, channel);
    await manager.handleInteraction(rules.interaction as never);
    expect(rules.state.replies[0].embeds[0].data.title).toBe("Timeouts & auto-play");
    expect(rules.state.replies[0].components[0].toJSON().components[0].custom_id).toBe(
      "mono:rules:topic:0",
    );
    const switchTopic = fakeSelect("mono:rules:topic:0", "u1", ["auctions"]);
    await manager.handleInteraction(switchTopic.interaction as never);
    expect(switchTopic.state.updates[0].embeds[0].data.title).toBe("Auctions & opening bid");
    expect(switchTopic.state.updates[0].embeds[0].data.description).toContain("10% of list price");

    const lobby = makeLobby({ id: "m-stop", hostId: "u1" });
    (manager as any).lobbies.set(lobby.id, lobby);
    (manager as any).channelToId.set("chan-1", lobby.id);
    const stop = fakeCommand("mp-stop", "u2", {}, channel);
    await manager.handleInteraction(stop.interaction as never);
    expect(stop.state.replies[0].content).toContain("Manage Server");
    expect(stop.state.replies[0].content).toContain("Administrator");
    expect((manager as any).lobbies.has(lobby.id)).toBe(true);
  });
});

describe("UX follow-up: pause votes, queued auctions, game-over ordering and trade settlement", () => {
  const queuedAuctionPhase = (position: number) => ({
    kind: "auction" as const,
    position,
    reason: "declined" as const,
    originPlayerId: "u1",
    openingBid: position === 1 ? 60 : 120,
    currentBid: position === 1 ? 60 : 120,
    highestBidderId: null,
    eligibleOrder: ["u2", "u3"],
    currentBidderIndex: 0,
    passedPlayerIds: [],
    increments: [2, 10, 50, 100] as const,
    hasBid: false,
    deadlineMs: 9_000,
    resumePhase: "post_roll" as const,
  });

  it("closes the previous auction and sends a fresh auction message for a queued auction", async () => {
    const session = makeSession({ id: "gQueue" });
    session.state.phase = queuedAuctionPhase(3);
    session.auctionMessageId = "msg-auction";
    session.auctionImage = {
      position: 1,
      buffer: Buffer.from("old-deed"),
      filename: "auction-lidl.png",
    };
    const { channel, messages, sends } = makeChannel();
    messages["msg-auction"] = makeMsg("msg-auction");
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);

    vi.mocked(buildAuctionMessage).mockImplementationOnce((snapshot: any) => ({
      content: "auction-view",
      embeds: [],
      components: [],
      files: [
        {
          attachment: Buffer.from(`deed-${snapshot.state.phase.position}`),
          name: `auction-${snapshot.state.phase.position}.png`,
        },
      ],
    }) as any);
    const res = {
      ok: true,
      events: [
        {
          seq: 1,
          timestampMs: 1,
          round: 1,
          type: "auction_won",
          message: "Alice won Lidl.",
          data: { position: 1 },
        },
        {
          seq: 2,
          timestampMs: 1,
          round: 1,
          type: "auction_started",
          message: "Next auction: Walmart.",
          data: { position: 3 },
        },
      ],
    };
    await (manager as any).dispatchSessionTransition(session, "auc", "bid", res, Date.now());

    expect(messages["msg-auction"]!.edits).toHaveLength(1);
    expect(messages["msg-auction"]!.edits[0].content).toBe("auction-closed:1");
    expect(sends).toHaveLength(1);
    expect(sends[0].content).toBe("auction-view");
    expect(sends[0].files[0].name).toBe("auction-3.png");
    expect(session.auctionMessageId).toBe("sent-1");
    expect(session.auctionImage).toBeNull();
  });

  it("handles a queued auction after a bot/timer step with the same close+fresh routing", async () => {
    const session = makeSession({ id: "gQueueTick" });
    session.state.phase = queuedAuctionPhase(3);
    session.auctionMessageId = "msg-auction";
    session.auctionImage = {
      position: 1,
      buffer: Buffer.from("old-deed"),
      filename: "auction-lidl.png",
    };
    const { channel, messages, sends } = makeChannel();
    messages["msg-auction"] = makeMsg("msg-auction");
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);

    vi.mocked(buildAuctionMessage).mockImplementationOnce((snapshot: any) => ({
      content: "auction-view",
      embeds: [],
      components: [],
      files: [
        {
          attachment: Buffer.from(`deed-${snapshot.state.phase.position}`),
          name: `auction-${snapshot.state.phase.position}.png`,
        },
      ],
    }) as any);
    const res = {
      ok: true,
      events: [
        {
          seq: 1,
          timestampMs: 1,
          round: 1,
          type: "auction_unsold",
          message: "Auction for Lidl had no eligible bidders.",
          data: { position: 1 },
        },
        {
          seq: 2,
          timestampMs: 1,
          round: 1,
          type: "auction_started",
          message: "Next auction: Walmart.",
          data: { position: 3 },
        },
      ],
    };
    await (manager as any).dispatchBotOrTimerTransition(
      session,
      "auction",
      1,
      res,
      Date.now(),
      "Alice",
    );
    expect(messages["msg-auction"]!.edits[0].content).toBe("auction-closed:1");
    expect(sends).toHaveLength(1);
    expect(sends[0].content).toBe("auction-view");
    expect(sends[0].files[0].name).toBe("auction-3.png");
    expect(session.auctionMessageId).toBe("sent-1");
    expect(session.auctionImage).toBeNull();
  });

  it("sends the game-over view instead of roll/landing when a roll or BUS ends the game", async () => {
    const { channel, messages, sends } = makeChannel();
    messages["msg-board"] = makeMsg("msg-board");
    messages["msg-board-2"] = makeMsg("msg-board-2");
    const { manager } = makeManager({ "chan-1": channel });

    const human = makeSession({ id: "gRollOver" });
    human.messageId = "msg-board";
    human.state.phase = { kind: "game_over", winnerIds: ["u1"], winningTeam: null };
    const rollRes = {
      ok: true,
      events: [
        {
          seq: 1,
          timestampMs: 1,
          round: 1,
          type: "dice_rolled",
          message: "Alice rolled 4 + 3.",
          data: { roll: { die1: 4, die2: 3 } },
        },
      ],
    };
    await (manager as any).dispatchSessionTransition(
      human,
      "game",
      "roll",
      rollRes,
      Date.now(),
    );
    expect(sends[sends.length - 1].content).toBe("game-view");
    expect(sends.some((s) => s.content === "roll-landing")).toBe(false);

    const timer = makeSession({ id: "gTimerOver" });
    timer.messageId = "msg-board-2";
    timer.state.phase = { kind: "game_over", winnerIds: ["u1"], winningTeam: null };
    await (manager as any).dispatchBotOrTimerTransition(
      timer,
      "pre_roll",
      null,
      rollRes,
      Date.now(),
      "Alice",
    );
    expect(sends[sends.length - 1].content).toBe("game-view");
    expect(sends.some((s) => s.content === "roll-landing")).toBe(false);
  });

  it("settles and cleans up the offer message when acceptTrade revalidation fails", async () => {
    const session = makeSession({
      id: "gFailTrade",
      players: [
        { id: "u1", name: "Alice" },
        { id: "u2", name: "Bob" },
        { id: "u3", name: "Carol" },
      ],
    });
    session.state.properties[1]!.ownerId = "u1"; // Lidl
    session.messageId = "msg-turn";
    const { channel, messages, sends } = makeChannel();
    messages["msg-turn"] = makeMsg("msg-turn");
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);

    session.tradeDrafts.set("u1", {
      fromPlayerId: "u1",
      toPlayerId: "u2",
      offer: { cash: 0, properties: [1] },
      request: { cash: 600, properties: [] },
    });
    const send = fakeButton(`mono:tb:send:${session.id}`, "u1");
    await manager.handleInteraction(send.interaction as never);
    expect(sends).toHaveLength(1);
    const tradeId = session.state.pendingTrades[0]!.id;
    expect(session.tradeMessageIds!.get(tradeId)).toBe("sent-1");

    // Ownership changes after the offer is posted, so acceptTrade revalidation fails and
    // the engine cancels the trade.
    session.state.properties[1]!.ownerId = "u3";
    const accept = fakeButton(`mono:trade:accept:${tradeId}:${session.id}`, "u2");
    await manager.handleInteraction(accept.interaction as never);

    expect(accept.state.replies[0].content).toContain("no longer owned");
    expect(session.state.pendingTrades).toHaveLength(0);
    expect(session.tradeMessageIds!.has(tradeId)).toBe(false);
    expect(session.tradeOfferSnapshots!.has(tradeId)).toBe(false);
    const edit = messages["sent-1"]!.edits.at(-1);
    expect(edit).toBeDefined();
    expect(edit.content).toContain("Offer no longer valid");
    expect(edit.content).toContain("no longer owned");
    expect(edit.components).toEqual([]);
    expect(edit.embeds[0].data.title).toContain("Trade expired");
    expect(session.state.players[0]!.cash).toBe(15000);
    expect(session.state.players[1]!.cash).toBe(15000);
    expect(session.state.properties[1]!.ownerId).toBe("u3");
  });

  it("settles successful decline and withdraw actions in place and cleans offer state", async () => {
    const session = makeSession({
      id: "gDeclineWithdraw",
      players: [
        { id: "u1", name: "Alice" },
        { id: "u2", name: "Bob" },
        { id: "u3", name: "Carol" },
      ],
    });
    session.messageId = "msg-turn";
    const { channel, messages, sends } = makeChannel();
    messages["msg-turn"] = makeMsg("msg-turn");
    const { manager } = makeManager({ "chan-1": channel });
    (manager as any).sessions.set(session.id, session);
    (manager as any).channelToId.set("chan-1", session.id);

    session.tradeDrafts.set("u1", {
      fromPlayerId: "u1",
      toPlayerId: "u2",
      offer: { cash: 100, properties: [] },
      request: { cash: 100, properties: [] },
    });
    await manager.handleInteraction(fakeButton(`mono:tb:send:${session.id}`, "u1").interaction as never);
    session.tradeDrafts.set("u1", {
      fromPlayerId: "u1",
      toPlayerId: "u3",
      offer: { cash: 50, properties: [] },
      request: { cash: 50, properties: [] },
    });
    await manager.handleInteraction(fakeButton(`mono:tb:send:${session.id}`, "u1").interaction as never);
    expect(sends).toHaveLength(2);
    const trade1 = session.state.pendingTrades[0]!;
    const trade2 = session.state.pendingTrades[1]!;
    expect(trade1.toPlayerId).toBe("u2");
    expect(trade2.toPlayerId).toBe("u3");

    const decline = fakeButton(`mono:trade:decline:${trade1.id}:${session.id}`, "u2");
    await manager.handleInteraction(decline.interaction as never);
    expect(decline.state.updates[0].content).toBe("Trade declined by **Bob**. Offer closed.");
    expect(decline.state.updates[0].components).toEqual([]);
    expect(session.state.pendingTrades.map((t) => t.id)).toEqual([trade2.id]);
    expect(session.tradeMessageIds!.has(trade1.id)).toBe(false);
    expect(session.tradeMessageIds!.get(trade2.id)).toBe("sent-2");
    expect(session.state.players[0]!.cash).toBe(15000);
    expect(session.state.players[1]!.cash).toBe(15000);

    const withdraw = fakeButton(`mono:trade:cancel:${trade2.id}:${session.id}`, "u1");
    await manager.handleInteraction(withdraw.interaction as never);
    expect(withdraw.state.updates[0].content).toBe(
      "Trade withdrawn by **Alice**. Offer closed.",
    );
    expect(withdraw.state.updates[0].components).toEqual([]);
    expect(session.state.pendingTrades).toHaveLength(0);
    expect(session.tradeMessageIds!.size).toBe(0);
    expect(session.tradeOfferSnapshots!.size).toBe(0);
  });
});
