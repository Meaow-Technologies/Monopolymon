/**
 * Injectable random number generator interface for deterministic tests and simulations.
 */
export interface Rng {
  /** Returns a floating-point number in [0, 1). */
  next(): number;
}

/** Default cryptographically adequate Math.random-backed RNG. */
export const defaultRng: Rng = {
  next: () => Math.random(),
};

/**
 * Deterministic Mulberry32 PRNG for reproducible tests and headless simulations.
 */
export function createSeededRng(seed: number): Rng {
  let state = seed >>> 0;
  return {
    next(): number {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

/** Returns an integer in [min, max] inclusive. */
export function randomInt(rng: Rng, min: number, max: number): number {
  return min + Math.floor(rng.next() * (max - min + 1));
}

/** Returns a shuffled copy of an array using Fisher-Yates. */
export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    const tmp = result[i]!;
    result[i] = result[j]!;
    result[j] = tmp;
  }
  return result;
}
