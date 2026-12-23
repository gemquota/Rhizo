/**
 * Warm subsystem profile.
 *
 * Usage: npx tsx scripts/profile.ts [-- --warmup=3600] [-- --steps=3600]
 *
 * Warms each preset, then times the stepFixed subsystems by wrapping the
 * engine's delegating methods (instance properties shadow the prototype,
 * and stepFixed dispatches through `this.`, so wrapping is exact; timing
 * overhead is included in the accounted share). Nested entries
 * (updateFungalEconomy, growHyphaeBatch, updateMyceliumField,
 * advancePlant) are sub-parts of their parents and double-count.
 */
import { TerrariumEngine } from '../src/simulation/engine';
import { PRESETS } from '../src/simulation/types';

const args = new Map(
  process.argv.slice(2).map((arg) => {
    const [key, value] = arg.replace(/^--/, '').split('=');
    return [key, value ?? 'true'] as const;
  }),
);
const warmup = Math.max(0, Number(args.get('warmup') ?? 3600) || 0);
const steps = Math.max(60, Number(args.get('steps') ?? 3600) || 3600);

const TOP = [
  'updateRainAndSedimentFlux', 'updateSplashes', 'updateSpores', 'updateFloodCycle',
  'updateHydrology', 'updateBiogeochemistry', 'updateMycelium', 'updatePlants',
  'updateFauna', 'tryNaturalColonization', 'updatePulses',
];
const NESTED = ['updateFungalEconomy', 'growHyphaeBatch', 'updateMyceliumField', 'advancePlant'];

for (const preset of PRESETS) {
  const engine = new TerrariumEngine(preset.id, 'benchmark') as unknown as Record<
    string,
    (...a: unknown[]) => unknown
  > & { advanceFixedSteps(n: number): void };
  engine.advanceFixedSteps(warmup);
  const times = new Map<string, number>();
  for (const name of [...TOP, ...NESTED]) {
    const orig = engine[name].bind(engine);
    engine[name] = (...a: unknown[]) => {
      const t0 = performance.now();
      const r = orig(...a);
      times.set(name, (times.get(name) ?? 0) + performance.now() - t0);
      return r;
    };
  }
  const t0 = performance.now();
  engine.advanceFixedSteps(steps);
  const total = performance.now() - t0;
  const accounted = TOP.reduce((sum, name) => sum + (times.get(name) ?? 0), 0);
  console.log(
    `\n${preset.id}: ${(total / steps).toFixed(3)} ms/step warm ` +
      `(${steps} steps after ${warmup} warmup), accounted ${((100 * accounted) / total).toFixed(1)}%`,
  );
  for (const name of [...TOP, ...NESTED]) {
    const t = times.get(name) ?? 0;
    if (t > 0) {
      console.log(
        `  ${name.padEnd(28)} ${(t / steps).toFixed(4)} ms/step  ${((100 * t) / total).toFixed(1).padStart(5)}%`,
      );
    }
  }
}
