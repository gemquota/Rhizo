import assert from 'node:assert/strict';
import test from 'node:test';
import { TerrariumEngine } from '../src/simulation/engine';
import {
  diffRows,
  ExperimentSession,
  experimentCsv,
  runSweep,
  shannonDiversity,
  sweepCsv,
  treatmentSummary,
  TREATMENT_PARAM_KEYS,
} from '../src/simulation/experiment';

test('clone is bit-identical and independent of the original', () => {
  const engine = new TerrariumEngine('oldgrowth', 'clone-check');
  engine.advanceFixedSteps(300);
  const copy = engine.clone();
  assert.deepEqual(copy.computeMetrics(), engine.computeMetrics());
  assert.deepEqual(Array.from(copy.moisture.slice(0, 500)), Array.from(engine.moisture.slice(0, 500)));
  // Hypha lookup maps point at the cloned nodes, not the originals.
  for (const h of copy.hyphae.slice(0, 20)) {
    assert.equal(copy.hyphaMap.get(h.id), h);
  }
  // Mutating/stepping the clone does not touch the original.
  const before = engine.computeMetrics();
  copy.advanceFixedSteps(120);
  copy.applyBrush('excavate', 160, 200, 'oak', true);
  assert.deepEqual(engine.computeMetrics(), before);
});

test('fork identity: A and B identical at fork and stay identical with identical params', () => {
  const engine = new TerrariumEngine('basin', 'fork-identity');
  engine.advanceFixedSteps(240);
  const session = new ExperimentSession(engine);
  assert.equal(session.a, engine, 'A is the original engine (identity preserved)');
  assert.deepEqual(session.b.computeMetrics(), session.a.computeMetrics());
  assert.equal(session.treatmentDiffs().length, 0);
  session.advanceFixedSteps(600);
  assert.deepEqual(session.b.computeMetrics(), session.a.computeMetrics());
  const latest = session.latest();
  assert.ok(latest);
  assert.deepEqual(latest.b, latest.a);
});

test('treatment divergence: no-rain B ends drier than control A', () => {
  const engine = new TerrariumEngine('floodplain', 'treatment-divergence');
  engine.advanceFixedSteps(300);
  const session = new ExperimentSession(engine);
  session.setTreatment('rainfall', 0);
  assert.equal(treatmentSummary(session), 'rainfall 78->0');
  session.advanceFixedSteps(3600);
  const latest = session.latest();
  assert.ok(latest);
  assert.ok(
    latest.b.waterStorage < latest.a.waterStorage,
    `B water storage ${latest.b.waterStorage} should be below A ${latest.a.waterStorage}`,
  );
  assert.ok(latest.b.surfaceWater <= latest.a.surfaceWater);
  const rows = diffRows(latest);
  const water = rows.find((r) => r.key === 'waterStorage');
  assert.ok(water && water.delta < 0 && water.deltaPct !== null && water.deltaPct < 0);
});

test('treatment applies to B only and resets cleanly', () => {
  const engine = new TerrariumEngine('basin', 'treatment-scope');
  const session = new ExperimentSession(engine);
  const aRain = session.a.params.rainfall;
  session.setTreatment('rainfall', 5);
  session.setTreatment('sunlight', 100);
  assert.equal(session.a.params.rainfall, aRain, 'A rainfall untouched');
  assert.equal(session.b.params.rainfall, 5);
  assert.equal(session.treatmentDiffs().length, 2);
  session.resetTreatment();
  assert.equal(session.treatmentDiffs().length, 0);
  assert.equal(session.b.params.rainfall, aRain);
  // Out-of-range treatment values are clamped to slider ranges.
  session.setTreatment('wind', 999);
  assert.equal(session.b.params.wind, 100);
  session.setTreatment('targetPh', 10);
  assert.equal(session.b.params.targetPh, 40);
});

test('history is bounded, monotonic, and sampled about every sim-second', () => {
  const engine = new TerrariumEngine('terrace', 'history-check');
  const session = new ExperimentSession(engine, { sampleInterval: 1, capacity: 10 });
  session.advanceFixedSteps(60 * 30);
  assert.ok(session.samples.length <= 10, `samples bounded by capacity, got ${session.samples.length}`);
  for (let i = 1; i < session.samples.length; i++) {
    assert.ok(session.samples[i].t > session.samples[i - 1].t, 'sample times strictly increase');
    const gap = session.samples[i].t - session.samples[i - 1].t;
    assert.ok(gap > 0.9 && gap < 1.1, `sample gap ~1s, got ${gap}`);
  }
  assert.ok(Math.abs(session.elapsed - 30) < 0.1);
});

test('experiment CSV is tidy, deterministic, and self-describing', () => {
  const run = () => {
    const engine = new TerrariumEngine('basin', 'csv-check');
    const session = new ExperimentSession(engine);
    session.setTreatment('rainfall', 100);
    session.advanceFixedSteps(180);
    return experimentCsv(session.samples, {
      preset: 'basin',
      seed: 'csv-check',
      forkTime: session.forkTime,
      treatment: treatmentSummary(session),
    });
  };
  const csv = run();
  assert.equal(csv, run(), 'same run produces identical CSV');
  const lines = csv.trimEnd().split('\n');
  assert.match(lines[0], /^t_sim_s,elapsed_s,world,preset,seed,treatment,ecosystem_phase,plants,trees,biomass,diversity,/);
  // Header + 2 rows (A/B) per sample; fork sample + 3 one-second samples.
  assert.equal(lines.length, 1 + 2 * 4);
  assert.ok(lines[1].includes(',A_control,basin,csv-check,rainfall 44->100,'));
  assert.ok(lines[2].includes(',B_treatment,basin,csv-check,rainfall 44->100,'));
  const cols = lines[0].split(',').length;
  for (const line of lines) assert.equal(line.split(',').length, cols);
});

test('shannon diversity is sane', () => {
  assert.equal(shannonDiversity({ oak: 0, pine: 0 }), 0);
  assert.equal(shannonDiversity({ oak: 10 }), 0);
  const even = shannonDiversity({ oak: 5, pine: 5, birch: 5, willow: 5 });
  assert.ok(Math.abs(even - Math.log(4)) < 1e-9);
  assert.ok(shannonDiversity({ oak: 9, pine: 1 }) < even);
});

test('sweep core runs values x seeds and summarises final metrics', () => {
  const rows = runSweep({
    preset: 'basin',
    param: 'rainfall',
    values: [0, 100],
    seeds: ['sweep-a', 'sweep-b'],
    steps: 300,
  });
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((r) => [r.value, r.seed]), [
    [0, 'sweep-a'],
    [0, 'sweep-b'],
    [100, 'sweep-a'],
    [100, 'sweep-b'],
  ]);
  for (const row of rows) {
    assert.ok(Math.abs(row.simTime - 5) < 1e-6);
    assert.ok(Number.isFinite(row.metrics.biomass));
    assert.ok(row.metrics.plants > 0);
    assert.ok(row.metrics.closure < 1e-4, 'budgets close in sweep runs');
  }
  // Deterministic: rerunning gives identical rows.
  const again = runSweep({ preset: 'basin', param: 'rainfall', values: [0], seeds: ['sweep-a'], steps: 300 });
  assert.deepEqual(again[0].metrics, rows[0].metrics);
  const csv = sweepCsv(rows);
  const lines = csv.trimEnd().split('\n');
  assert.equal(lines.length, 5);
  assert.match(lines[0], /^preset,seed,param,value,steps,sim_time_s,ecosystem_phase,/);
  assert.ok(lines[1].startsWith('basin,sweep-a,rainfall,0,300,'));
});

test('every drawer parameter is available as a treatment', () => {
  assert.equal(TREATMENT_PARAM_KEYS.length, 30);
  assert.ok(!TREATMENT_PARAM_KEYS.includes('timeScale' as never));
});
