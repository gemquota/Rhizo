/**
 * Headless parameter sweep: run one parameter across values × seeds for a
 * preset and emit final metrics as CSV. Leverages the deterministic seeded
 * engine, so identical arguments always produce identical output.
 *
 * Usage:
 *   npm run sweep -- [--preset=basin] [--param=rainfall]
 *                    [--values=0,25,50,75,100] [--seeds=3 | --seeds=a,b,c]
 *                    [--steps=1800] [--out=results.csv]
 *
 * Defaults: basin, rainfall 0..100 in 25s, 3 seeds, 1800 steps (30
 * sim-seconds) — 15 runs, a few seconds of wall time. CSV goes to stdout
 * unless --out is given; progress notes go to stderr.
 */
import { writeFileSync } from 'node:fs';
import { runSweep, sweepCsv, TREATMENT_PARAM_KEYS, TreatmentParamKey } from '../src/simulation/experiment';
import { PRESETS, PresetId } from '../src/simulation/types';

const args = new Map(
  process.argv.slice(2).map((arg) => {
    const eq = arg.indexOf('=');
    return eq >= 0
      ? ([arg.slice(2, eq), arg.slice(eq + 1)] as const)
      : ([arg.replace(/^--/, ''), 'true'] as const);
  }),
);

function fail(message: string): never {
  console.error(`sweep: ${message}`);
  console.error(
    'usage: npm run sweep -- [--preset=basin] [--param=rainfall] [--values=0,50,100] ' +
      '[--seeds=3|a,b,c] [--steps=1800] [--out=results.csv]',
  );
  process.exit(2);
}

const preset = (args.get('preset') ?? 'basin') as PresetId;
if (!PRESETS.some((p) => p.id === preset)) {
  fail(`unknown preset "${preset}" (expected one of ${PRESETS.map((p) => p.id).join(', ')})`);
}

const param = (args.get('param') ?? 'rainfall') as TreatmentParamKey;
if (!TREATMENT_PARAM_KEYS.includes(param)) {
  fail(`unknown parameter "${param}" (expected one of ${TREATMENT_PARAM_KEYS.join(', ')})`);
}

const values = (args.get('values') ?? '0,25,50,75,100')
  .split(',')
  .map((v) => Number(v.trim()))
  .filter((v) => Number.isFinite(v));
if (values.length === 0) fail('--values must list at least one number');

const seedsArg = args.get('seeds') ?? '3';
const seeds = /^\d+$/.test(seedsArg)
  ? Array.from({ length: Math.max(1, Number(seedsArg)) }, (_, i) => `sweep-${i + 1}`)
  : seedsArg.split(',').map((s) => s.trim()).filter(Boolean);
if (seeds.length === 0) fail('--seeds must be a count or a comma-separated list');

const steps = Math.max(60, Number(args.get('steps') ?? 1800) || 1800);
const out = args.get('out');

console.error(
  `sweep: preset=${preset} param=${param} values=${values.join(',')} ` +
    `seeds=${seeds.join(',')} steps=${steps} (${values.length * seeds.length} runs)`,
);
const started = performance.now();
const rows = runSweep({ preset, param, values, seeds, steps });
const csv = sweepCsv(rows);
if (out) {
  writeFileSync(out, csv);
  console.error(`sweep: wrote ${rows.length} rows to ${out} in ${((performance.now() - started) / 1000).toFixed(1)}s`);
} else {
  process.stdout.write(csv);
  console.error(`sweep: ${rows.length} rows in ${((performance.now() - started) / 1000).toFixed(1)}s`);
}
