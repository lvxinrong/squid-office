/**
 * Deterministic pseudo random numbers for the pixel world.
 *
 * The world deliberately never calls Math.random(): every random choice is
 * driven by an explicit, serialisable number. `nextRandom` advances that
 * number; the caller stores the returned state. This keeps replays and tests
 * reproducible without touching global state.
 */

// Chosen so the bundled demo shows all seven cat states inside 60 seconds.
// Callers that need reproducible output can pass any seed explicitly.
export const DEFAULT_WORLD_SEED = 130;

/** Turn any caller-supplied seed into a valid unsigned 32 bit integer. */
export function normalizeSeed(
  seed: number | undefined,
  fallback: number = DEFAULT_WORLD_SEED
): number {
  if (seed === undefined || !Number.isFinite(seed)) {
    return fallback >>> 0;
  }
  return seed >>> 0;
}

/** Mix a seed with a subsystem salt so independent streams stay independent. */
export function mixSeed(seed: number, salt: number): number {
  let hash = (seed ^ Math.imul(salt | 0, 0x9e3779b1)) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
}

export interface RandomStep {
  /** The cursor to store for the next draw. */
  readonly state: number;
  /** A uniformly distributed float in [0, 1). */
  readonly value: number;
}

/**
 * Mulberry32-style generator. One call advances the cursor by one draw.
 * `state` is an ordinary uint32, so it can live inside immutable state objects.
 */
export function nextRandom(state: number): RandomStep {
  const nextState = (state + 0x6d2b79f5) >>> 0;
  let scrambled = nextState;
  scrambled = Math.imul(scrambled ^ (scrambled >>> 15), scrambled | 1);
  scrambled ^= scrambled + Math.imul(scrambled ^ (scrambled >>> 7), scrambled | 61);
  const value = ((scrambled ^ (scrambled >>> 14)) >>> 0) / 0x1_0000_0000;
  return { state: nextState, value };
}

export interface RandomIntegerStep extends RandomStep {
  readonly value: number;
}

/** Draw an integer in [min, max], both inclusive. */
export function nextRandomInteger(
  state: number,
  min: number,
  max: number
): RandomIntegerStep {
  const low = Math.min(min, max);
  const high = Math.max(min, max);
  const step = nextRandom(state);
  const span = high - low + 1;
  return { state: step.state, value: low + Math.floor(step.value * span) };
}

export interface RandomChanceStep {
  readonly state: number;
  readonly hit: boolean;
}

/** Draw a boolean that is true with probability `probability`. */
export function nextRandomChance(state: number, probability: number): RandomChanceStep {
  const step = nextRandom(state);
  return { state: step.state, hit: step.value < probability };
}

export interface RandomIndexStep {
  readonly state: number;
  readonly index: number;
}

/** Draw a valid index for an array of the supplied length. */
export function nextRandomIndex(state: number, length: number): RandomIndexStep {
  if (length <= 0) {
    return { state, index: -1 };
  }
  const step = nextRandomInteger(state, 0, length - 1);
  return { state: step.state, index: step.value };
}
