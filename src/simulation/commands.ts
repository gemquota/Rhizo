/**
 * Serialisable engine command/query boundary — the preparatory refactor
 * for a future Web Worker migration (tranche 5 assessment).
 *
 * Why the simulation does not run in a worker yet (measured 2026-12-23,
 * Basin after 3,600 steps):
 * - The renderer reads the live world every frame: ~5.3 MB of typed-array
 *   fields plus entity graphs (69 plants with node/root trees, ~1,500
 *   hyphae, fauna). structuredClone of just five of those fields took
 *   ~9.5 ms — over half a 60 fps frame — and the JSON snapshot is
 *   ~2.5 MB. Posting render state per frame would cost more than the
 *   simulation step it offloads (~0.4-0.6 ms/step warm; 8 steps/frame
 *   at 8x).
 * - Brushes, probe, metrics, experiment A/B lockstep, save/load and seed
 *   codes are all synchronous against the live engine in App.tsx today.
 *   Making them async changes interaction semantics, and none of it can
 *   be verified to the byte-identical standard headlessly.
 * - The Rhizo Space build is a single-page adaptation with in-Space
 *   saved worlds; a worker chunk changes its packaging.
 *
 * What a real migration needs, in order:
 * 1. Transferable double-buffered render state (ArrayBuffers posted with
 *    transfer, renderer reads the front buffer, worker refills the back),
 *    or OffscreenCanvas rendering inside the worker.
 * 2. This command protocol as the only main->worker channel (brushes,
 *    params, preset, step), with queries (probe/metrics/snapshot)
 *    becoming request/response with ids.
 * 3. Experiment mode as two worker engines (or one worker, two worlds)
 *    stepped by the same command stream.
 * 4. A main-thread fallback using applyEngineCommand directly, which is
 *    exactly what the tests pin as behaviour-identical today.
 *
 * Every command/query below is JSON-safe (no functions, no class
 * instances), so it can cross postMessage unchanged.
 */
import type { TerrariumEngine } from './engine';
import type { WorldSnapshot } from './snapshot';
import type {
  BrushTool,
  FaunaBrushId,
  PlantSpecies,
  PresetId,
  ProbeReading,
  SimMetrics,
  SimParams,
} from './types';

export type EngineCommand =
  | { type: 'step'; rawDt: number }
  | { type: 'advanceFixedSteps'; count: number }
  | { type: 'stepOnce' }
  | { type: 'loadPreset'; preset: PresetId; seed?: string }
  | { type: 'setParams'; params: Partial<SimParams> }
  | { type: 'applyBrush'; tool: BrushTool; gx: number; gy: number; species: PlantSpecies; isClick?: boolean }
  | { type: 'setActiveFaunaBrush'; brush: FaunaBrushId }
  | { type: 'restoreSnapshot'; snapshot: string };

export type EngineQuery =
  | { type: 'metrics' }
  | { type: 'probe'; gx: number; gy: number }
  | { type: 'snapshot' }
  | { type: 'performance' };

export type EngineResponse =
  | { type: 'ok' }
  | { type: 'metrics'; metrics: SimMetrics }
  | { type: 'probe'; probe: ProbeReading }
  | { type: 'snapshot'; snapshot: WorldSnapshot }
  | { type: 'performance'; stepMs: number; fixedSteps: number; simTime: number };

/** Apply one serialisable command to an engine (main-thread fallback path). */
export function applyEngineCommand(engine: TerrariumEngine, command: EngineCommand): EngineResponse {
  switch (command.type) {
    case 'step':
      engine.step(command.rawDt);
      return { type: 'ok' };
    case 'advanceFixedSteps':
      engine.advanceFixedSteps(command.count);
      return { type: 'ok' };
    case 'stepOnce':
      engine.stepOnce();
      return { type: 'ok' };
    case 'loadPreset':
      engine.loadPreset(command.preset, command.seed);
      return { type: 'ok' };
    case 'setParams':
      Object.assign(engine.params, command.params);
      return { type: 'ok' };
    case 'applyBrush':
      engine.applyBrush(command.tool, command.gx, command.gy, command.species, command.isClick ?? false);
      return { type: 'ok' };
    case 'setActiveFaunaBrush':
      engine.activeFaunaBrush = command.brush;
      return { type: 'ok' };
    case 'restoreSnapshot':
      engine.restoreSnapshot(command.snapshot);
      return { type: 'ok' };
  }
}

/** Answer one serialisable query from an engine. */
export function queryEngine(engine: TerrariumEngine, query: EngineQuery): EngineResponse {
  switch (query.type) {
    case 'metrics':
      return { type: 'metrics', metrics: engine.computeMetrics() };
    case 'probe':
      return { type: 'probe', probe: engine.probeAt(query.gx, query.gy) };
    case 'snapshot':
      return { type: 'snapshot', snapshot: engine.serializeSnapshot() };
    case 'performance': {
      const stats = engine.getPerformanceStats();
      return { type: 'performance', ...stats };
    }
  }
}
