/**
 * Headless simulation benchmark.
 *
 * Usage: npm run benchmark [-- --steps=1800] [-- --seed=my-seed]
 *
 * Runs each preset for a fixed number of fixed timesteps and reports
 * wall time per step plus entity counts, so performance changes can be
 * compared across commits on the same machine.
 */
import { TerrariumEngine } from '../src/simulation/engine';
import { PRESETS } from '../src/simulation/types';

const args = new Map(
  process.argv.slice(2).map((arg) => {
    const [key, value] = arg.replace(/^--/, '').split('=');
    return [key, value ?? 'true'] as const;
  }),
);
const steps = Math.max(60, Number(args.get('steps') ?? 1800) || 1800);
const seed = args.get('seed') ?? 'benchmark';

console.log(`Rhizosphere benchmark: ${steps} fixed steps per preset, seed "${seed}"`);
console.log('preset        total ms   ms/step   plants  hyphae  fauna  step-EMA ms');

for (const preset of PRESETS) {
  const engine = new TerrariumEngine(preset.id, seed);
  const started = performance.now();
  engine.advanceFixedSteps(steps);
  const totalMs = performance.now() - started;
  const metrics = engine.computeMetrics();
  const fauna =
    metrics.wormCount +
    metrics.slugCount +
    metrics.snailCount +
    metrics.springtailCount +
    metrics.frogCount +
    metrics.robinCount +
    Object.values(metrics.arthropodCounts).reduce((a, b) => a + b, 0) +
    Object.values(metrics.mammalCounts).reduce((a, b) => a + b, 0);
  console.log(
    `${preset.id.padEnd(13)} ${totalMs.toFixed(1).padStart(8)} ${(totalMs / steps).toFixed(3).padStart(9)} ` +
      `${String(metrics.plantCount).padStart(8)} ${String(metrics.hyphaCount).padStart(7)} ` +
      `${String(fauna).padStart(6)} ${engine.getPerformanceStats().stepMs.toFixed(3).padStart(11)}`,
  );
}
