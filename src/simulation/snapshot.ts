import type { RngStreamStates } from './rng';
import type { BudgetLedgerState, PresetId, SimParams } from './types';

/**
 * Versioned world snapshot format.
 *
 * Grid fields are quantised to one byte per cell and base64-encoded; a
 * full 640x680 world (v4) is around 6.4 MB of JSON. v1-v3 snapshots
 * (320x340 grid) are upsampled 2x2 on restore — entity coordinates are
 * world units in every version, so only the fields change resolution.
 * Quantisation precision is
 * 1/255 for 0..1 fields, so a restored world continues deterministically
 * from the restored state but is not bit-identical to the pre-save floats.
 * Entities (plants, hyphae, fauna, particles) are stored as plain JSON.
 */

export const SNAPSHOT_VERSION = 4;
/** Oldest snapshot version this build can still restore (migrated on load). */
export const MIN_SNAPSHOT_VERSION = 1;
export const SNAPSHOT_KIND = 'rhizosphere-snapshot';

export interface WorldSnapshot {
  kind: typeof SNAPSHOT_KIND;
  version: number;
  savedAt: string;
  seed: string;
  preset: PresetId;
  params: SimParams;
  simTime: number;
  strataClock: number;
  rngStates: RngStreamStates;
  counters: {
    nextHyphaId: number;
    nextColonyId: number;
    nextMushroomId: number;
    nextPlantId: number;
    nextFaunaId: number;
    initialSolidCells: number;
    solidCells: number;
  };
  timers: {
    sedAccumulator: number;
    rainAccumulator: number;
    hydroTimer: number;
    bioTimer: number;
    plantTimer: number;
    mycoTimer: number;
    fungalEconomyTimer?: number;
    fungalSampleOffset?: number;
    faunaTimer: number;
    seedRainTimer: number;
    windPhase: number;
    hydroRowCursor: number;
  };
  activeFaunaBrush: string;
  width: number;
  height: number;
  /** Base64-encoded grid fields, one byte per cell. */
  fields: {
    material: string;
    moisture: string;
    organic: string;
    /** Legacy combined nutrients (v1/v2); split 72:28 into N/P on restore. */
    nutrients?: string;
    nitrogen?: string;
    phosphorus?: string;
    compaction: string;
    ph: string;
    oxygen: string;
    mycelium: string;
    burrow: string;
    strata: string;
    /** Optional: grain is deterministic from coordinates and regenerated if absent. */
    grain?: string;
  };
  surfaceWater: number[];
  rootStabilization: number[];
  entities: Record<string, unknown[]>;
  /** Resource-budget ledger (v2+). Absent in v1 snapshots, which are
   * migrated by starting a fresh ledger from the restored storage. */
  ledger?: BudgetLedgerState;
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

export function encodeBytes(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function decodeBytes(encoded: unknown, expectedLength: number, label: string): Uint8Array {
  if (typeof encoded !== 'string' || encoded.length === 0) {
    throw new SnapshotError(`Snapshot field "${label}" is missing`);
  }
  let binary: string;
  try {
    binary = atob(encoded);
  } catch {
    throw new SnapshotError(`Snapshot field "${label}" is not valid base64`);
  }
  if (binary.length !== expectedLength) {
    throw new SnapshotError(
      `Snapshot field "${label}" has ${binary.length} cells, expected ${expectedLength} (incompatible world size)`,
    );
  }
  const bytes = new Uint8Array(expectedLength);
  for (let i = 0; i < expectedLength; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Quantise a 0..1 float field to bytes. */
export function quantise01(field: Float32Array): Uint8Array {
  const bytes = new Uint8Array(field.length);
  for (let i = 0; i < field.length; i++) {
    const v = field[i];
    bytes[i] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
  }
  return bytes;
}

export function dequantise01(bytes: Uint8Array, target: Float32Array): void {
  for (let i = 0; i < bytes.length; i++) target[i] = bytes[i] / 255;
}

/** pH is stored over the range 4.0..8.5. */
export function quantisePh(field: Float32Array): Uint8Array {
  const bytes = new Uint8Array(field.length);
  for (let i = 0; i < field.length; i++) {
    const t = (field[i] - 4.0) / 4.5;
    bytes[i] = t <= 0 ? 0 : t >= 1 ? 255 : Math.round(t * 255);
  }
  return bytes;
}

export function dequantisePh(bytes: Uint8Array, target: Float32Array): void {
  for (let i = 0; i < bytes.length; i++) target[i] = 4.0 + (bytes[i] / 255) * 4.5;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireFiniteNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new SnapshotError(`Snapshot value "${label}" is missing or not a finite number`);
  }
  return value;
}

/**
 * Parse and structurally validate a snapshot from JSON text or an object.
 * Throws SnapshotError with a human-readable reason on corrupt or
 * incompatible data; never partially applies anything.
 */
export function parseSnapshot(input: string | unknown): WorldSnapshot {
  let data: unknown = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch {
      throw new SnapshotError('Snapshot is not valid JSON');
    }
  }
  if (!isRecord(data)) throw new SnapshotError('Snapshot is not an object');
  if (data.kind !== SNAPSHOT_KIND) throw new SnapshotError('File is not a Rhizosphere snapshot');
  if (
    typeof data.version !== 'number' ||
    data.version < MIN_SNAPSHOT_VERSION ||
    data.version > SNAPSHOT_VERSION
  ) {
    throw new SnapshotError(
      `Unsupported snapshot version ${String(data.version)} (expected ${MIN_SNAPSHOT_VERSION}..${SNAPSHOT_VERSION})`,
    );
  }
  if (data.ledger !== undefined) {
    if (!isRecord(data.ledger)) throw new SnapshotError('Snapshot budget ledger is corrupt');
    for (const section of ['initial', 'inputs', 'outputs', 'fluxes', 'plantDeathsByCause'] as const) {
      const record = data.ledger[section];
      if (!isRecord(record)) throw new SnapshotError(`Snapshot budget ledger "${section}" is corrupt`);
      for (const [key, value] of Object.entries(record)) {
        requireFiniteNumber(value, `ledger.${section}.${key}`);
      }
    }
  }
  if (typeof data.seed !== 'string') throw new SnapshotError('Snapshot seed is missing');
  if (typeof data.preset !== 'string') throw new SnapshotError('Snapshot preset is missing');
  if (!isRecord(data.params)) throw new SnapshotError('Snapshot params are missing');
  for (const [key, value] of Object.entries(data.params)) {
    requireFiniteNumber(value, `params.${key}`);
  }
  requireFiniteNumber(data.simTime, 'simTime');
  requireFiniteNumber(data.width, 'width');
  requireFiniteNumber(data.height, 'height');
  if (!isRecord(data.rngStates)) throw new SnapshotError('Snapshot RNG state is missing');
  if (!isRecord(data.counters)) throw new SnapshotError('Snapshot counters are missing');
  if (!isRecord(data.timers)) throw new SnapshotError('Snapshot timers are missing');
  if (!isRecord(data.fields)) throw new SnapshotError('Snapshot grid fields are missing');
  if (!isRecord(data.entities)) throw new SnapshotError('Snapshot entities are missing');
  for (const [key, value] of Object.entries(data.entities)) {
    if (!Array.isArray(value)) throw new SnapshotError(`Snapshot entities "${key}" are not a list`);
    for (const item of value) {
      if (!isRecord(item)) throw new SnapshotError(`Snapshot entity in "${key}" is corrupt`);
    }
  }
  if (!Array.isArray(data.surfaceWater) || !Array.isArray(data.rootStabilization)) {
    throw new SnapshotError('Snapshot surface data is missing');
  }
  return data as unknown as WorldSnapshot;
}
