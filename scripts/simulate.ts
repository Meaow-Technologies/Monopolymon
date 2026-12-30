/**
 * Headless AI-vs-AI simulation harness verifying that games across all modes
 * run cleanly to completion with zero deadlocks, NaNs, or invalid states.
 */
import {
  createGame,
  createSeededRng,
  runBotStep,
  type GameMode,
  type PlayerCreateInput,
} from "../dist/engine/index.js";

const MODES: Array<{ mode: GameMode; players: PlayerCreateInput[]; runs: number }> = [
  {
    mode: "classic",
    runs: 25,
    players: [
      { id: "b1", name: "Bot-Alpha", isBot: true, botDifficulty: "hard" },
      { id: "b2", name: "Bot-Beta", isBot: true, botDifficulty: "normal" },
      { id: "b3", name: "Bot-Gamma", isBot: true, botDifficulty: "easy" },
      { id: "b4", name: "Bot-Delta", isBot: true, botDifficulty: "normal" },
    ],
  },
  {
    mode: "speed",
    runs: 25,
    players: [
      { id: "b1", name: "Bot-1", isBot: true, botDifficulty: "hard" },
      { id: "b2", name: "Bot-2", isBot: true, botDifficulty: "normal" },
      { id: "b3", name: "Bot-3", isBot: true, botDifficulty: "hard" },
    ],
  },
  {
    mode: "showdown",
    runs: 25,
    players: [
      { id: "b1", name: "Shark-1", isBot: true, botDifficulty: "hard" },
      { id: "b2", name: "Shark-2", isBot: true, botDifficulty: "normal" },
      { id: "b3", name: "Shark-3", isBot: true, botDifficulty: "hard" },
    ],
  },
  {
    mode: "team2v2",
    runs: 25,
    players: [
      { id: "a1", name: "Blue-1", isBot: true, botDifficulty: "hard", team: 0 },
      { id: "a2", name: "Blue-2", isBot: true, botDifficulty: "normal", team: 0 },
      { id: "b1", name: "Red-1", isBot: true, botDifficulty: "normal", team: 1 },
      { id: "b2", name: "Red-2", isBot: true, botDifficulty: "easy", team: 1 },
    ],
  },
];

let totalGames = 0;
let finishedGames = 0;

for (const cfg of MODES) {
  let modeFinished = 0;
  let totalRounds = 0;
  let totalSteps = 0;

  for (let i = 0; i < cfg.runs; i++) {
    totalGames++;
    const rng = createSeededRng(1000 + totalGames * 37);
    let nowMs = 0;
    const state = createGame({
      id: `sim-${cfg.mode}-${i}`,
      mode: cfg.mode,
      players: cfg.players,
      nowMs,
      rng,
    });

    const maxSteps = 5000;
    let steps = 0;
    while (state.phase.kind !== "game_over" && steps < maxSteps) {
      // Simulate realistic game clock (~15 seconds per bot action) so economy escalates properly
      nowMs += 15_000;
      const res = runBotStep(state, nowMs, rng);
      if (!res || !res.ok) {
        throw new Error(
          `Simulation failed in ${cfg.mode}#${i} step=${steps} phase=${state.phase.kind}: ${res?.error ?? "null action"}`,
        );
      }
      for (const p of state.players) {
        if (!Number.isFinite(p.cash) || p.cash < 0) {
          throw new Error(`Invalid cash ${p.cash} for ${p.name} in ${cfg.mode}#${i}`);
        }
      }
      steps++;
    }

    totalSteps += steps;
    totalRounds += state.round;
    if (state.phase.kind === "game_over") {
      modeFinished++;
      finishedGames++;
    }
  }

  console.log(
    `[${cfg.mode.toUpperCase().padEnd(8)}] ${modeFinished}/${cfg.runs} finished | avg rounds: ${(totalRounds / cfg.runs).toFixed(1)} | avg steps: ${(totalSteps / cfg.runs).toFixed(0)}`,
  );
}

if (finishedGames !== totalGames) {
  console.error(`Only ${finishedGames}/${totalGames} games finished!`);
  process.exit(1);
}
console.log(`\nAll ${finishedGames} simulated games completed cleanly with zero errors!`);
