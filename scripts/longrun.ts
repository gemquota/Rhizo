/**
 * Long-run stability check (kept out of the test suite for runtime;
 * the suite covers 3,600 steps per preset).
 *
 * Usage: npm run longrun [-- --steps=36000] [-- --presets=basin,floodplain]
 *
 * Runs each preset for N fixed steps (default 36,000 = 600 sim-seconds)
 * and asserts: finite metrics, population caps respected, budget closure
 * < 0.1% per resource, plant health/biomass finite, no NaN in soil
 * fields. Exits non-zero on the first violated invariant.
 */
import { TerrariumEngine } from '../src/simulation/engine';
import { PRESETS, type PresetId } from '../src/simulation/types';

const args = new Map(
  process.argv.slice(2).map((arg) => {
    const [key, value] = arg.replace(/^--/, '').split('=');
    return [key, value ?? 'true'] as const;
  }),
);
const steps = Math.max(60, Number(args.get('steps') ?? 36000) || 36000);
const wanted = args.get('presets')?.split(',') as PresetId[] | undefined;
const presets = wanted ? PRESETS.filter((p) => wanted.includes(p.id)) : PRESETS;

let failed = false;
for (const preset of presets) {
  const engine = new TerrariumEngine(preset.id, 'long-run');
  const started = performance.now();
  engine.advanceFixedSteps(steps);
  const elapsed = performance.now() - started;
  const metrics = engine.computeMetrics();
  const problems: string[] = [];
  if (!Number.isFinite(metrics.totalBiomass) || metrics.totalBiomass < 0) problems.push('biomass');
  if (metrics.plantCount > 110) problems.push(`plant cap ${metrics.plantCount}`);
  if (metrics.hyphaCount > 2600) problems.push(`hypha cap ${metrics.hyphaCount}`);
  if (metrics.wormCount > 150) problems.push(`worm cap ${metrics.wormCount}`);
  for (const resource of ['water', 'carbon', 'nitrogen', 'phosphorus', 'biomass'] as const) {
    const budget = metrics.budgets[resource];
    if (!(budget.storage >= 0) || !Number.isFinite(budget.storage)) problems.push(`${resource} storage`);
    if (budget.closureRelative >= 0.001) problems.push(`${resource} closure ${budget.closureRelative}`);
  }
  for (const plant of engine.plants) {
    if (!Number.isFinite(plant.health) || plant.health <= 0 || plant.health > 1) problems.push('plant health');
    if (!Number.isFinite(plant.biomass) || plant.biomass < 0) problems.push('plant biomass');
  }
  for (const field of [engine.moisture, engine.organic, engine.nitrogen, engine.myceliumField]) {
    for (let i = 0; i < field.length; i++) {
      if (!Number.isFinite(field[i])) {
        problems.push('field NaN');
        break;
      }
    }
  }
  const status = problems.length ? `FAIL ${[...new Set(problems)].join(', ')}` : 'ok';
  if (problems.length) failed = true;
  console.log(
    `${preset.id.padEnd(13)} ${steps} steps  ${(elapsed / steps).toFixed(3)} ms/step  ` +
      `plants=${metrics.plantCount} hyphae=${metrics.hyphaCount} worms=${metrics.wormCount} ` +
      `biomass=${metrics.totalBiomass.toFixed(1)} phase=${metrics.ecosystemPhase}  ${status}`,
  );
}
process.exit(failed ? 1 : 0);
