/**
 * Deterministic seeded random number generation for the simulation.
 *
 * Each subsystem gets its own stream derived from the world seed, so adding
 * a random draw in (say) the weather system does not reshuffle every plant
 * and animal in the world. Stream states are plain uint32s and are stored in
 * snapshots, which makes save/load continue the exact same sequence.
 */

export type RngStreamName = 'weather' | 'ecology' | 'fungi' | 'plants' | 'fauna';

export const RNG_STREAM_NAMES: RngStreamName[] = ['weather', 'ecology', 'fungi', 'plants', 'fauna'];

export type RngStreams = Record<RngStreamName, SeededRng>;
export type RngStreamStates = Record<RngStreamName, number>;

export const DEFAULT_SEED = 'rhizosphere';

/** FNV-1a style string hash -> uint32. Stable across runs and platforms. */
export function hashSeed(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
    // Extra avalanche so similar seeds ("seed-1", "seed-2") diverge strongly.
    h ^= h >>> 13;
    h = Math.imul(h, 0x5bd1e995);
    h ^= h >>> 15;
  }
  return h >>> 0;
}

export class SeededRng {
  private state: number;

  constructor(seed: string | number) {
    this.state = (typeof seed === 'number' ? seed >>> 0 : hashSeed(seed)) || 0x9e3779b9;
  }

  /** Current uint32 state, for snapshots. */
  getState(): number {
    return this.state >>> 0;
  }

  setState(state: number): void {
    if (!Number.isFinite(state)) throw new Error('Invalid RNG state');
    this.state = (state >>> 0) || 0x9e3779b9;
  }

  /** Next float in [0, 1). SplitMix32: fast, deterministic, decent quality. */
  next(): number {
    this.state = (this.state + 0x9e3779b9) >>> 0;
    let z = this.state;
    z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
    z ^= z >>> 15;
    return (z >>> 0) / 4294967296;
  }

  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  int(maxExclusive: number): number {
    return Math.floor(this.next() * maxExclusive);
  }

  chance(probability: number): boolean {
    return this.next() < probability;
  }

  pick<T>(items: readonly T[]): T {
    return items[this.int(items.length)];
  }
}

export function createRngStreams(seed: string, preset: string): RngStreams {
  const streams = {} as RngStreams;
  for (const name of RNG_STREAM_NAMES) {
    streams[name] = new SeededRng(`${seed}::${preset}::${name}`);
  }
  return streams;
}

export function rngStreamStates(streams: RngStreams): RngStreamStates {
  const states = {} as RngStreamStates;
  for (const name of RNG_STREAM_NAMES) states[name] = streams[name].getState();
  return states;
}

export function restoreRngStreams(streams: RngStreams, states: Partial<RngStreamStates>): void {
  for (const name of RNG_STREAM_NAMES) {
    const value = states[name];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`Snapshot is missing RNG state for stream "${name}"`);
    }
    streams[name].setState(value);
  }
}

/** Normalise user-entered seeds: trim, cap length, fall back to the default. */
export function normaliseSeed(raw: string | null | undefined): string {
  const seed = (raw ?? '').trim().slice(0, 64);
  return seed.length > 0 ? seed : DEFAULT_SEED;
}
