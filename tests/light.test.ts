import assert from 'node:assert/strict';
import test from 'node:test';
import { TerrariumEngine } from '../src/simulation/engine';
import { lightResponse, lightStress } from '../src/simulation/light';
import { PLANT_GROWTH_RATE_SCALE, SPECIES_TRAITS } from '../src/simulation/constants';
import { PRESETS } from '../src/simulation/types';
import {
  advanceDisplayedSurface,
  ghostRemaining,
  hyphaGrowthProgress,
  smoothedSurfaceHeight,
  smoothedSurfaceProfile,
} from '../src/simulation/smoothing';

test('shade tolerance direction: tolerant species win low light, demanders need sun', () => {
  const fern = SPECIES_TRAITS.fern.shadeTolerance;
  const moss = SPECIES_TRAITS.moss.shadeTolerance;
  const oak = SPECIES_TRAITS.oak.shadeTolerance;
  const pine = SPECIES_TRAITS.pine.shadeTolerance;
  const agave = SPECIES_TRAITS.agave.shadeTolerance;
  assert.ok(fern > oak && oak > pine && pine > agave, 'trait ordering');
  // At deep-shade light, tolerant species keep a far higher photosynthetic
  // response and lower stress than light-demanders.
  assert.ok(lightResponse(0.15, fern) > lightResponse(0.15, oak));
  assert.ok(lightResponse(0.15, oak) > lightResponse(0.15, pine));
  assert.ok(lightResponse(0.15, moss) > lightResponse(0.15, agave) * 2);
  assert.ok(lightStress(0.15, 0.6, fern) < lightStress(0.15, 0.6, pine));
  assert.ok(lightStress(0.15, 0.6, moss) < lightStress(0.15, 0.6, agave));
  // Response is monotonic in light for every tolerance.
  for (const tol of [0.15, 0.55, 0.92]) {
    assert.ok(lightResponse(0.1, tol) < lightResponse(0.4, tol));
    assert.ok(lightResponse(0.4, tol) < lightResponse(1.0, tol));
    assert.ok(lightStress(0.1, 0.6, tol) > lightStress(0.8, 0.6, tol));
  }
});

test('canopy light field: taller plants intercept first, ground light falls as canopy closes', () => {
  const engine = new TerrariumEngine('oldgrowth', 'light-field');
  const initial = engine.computeMetrics();
  assert.ok(initial.avgGroundLight > 0.95, 'seedlings start in open light');
  engine.advanceFixedSteps(18000); // 300 sim-seconds
  const metrics = engine.computeMetrics();
  assert.ok(
    metrics.avgGroundLight < initial.avgGroundLight - 0.15,
    `ground light falls under developing canopy (${initial.avgGroundLight} -> ${metrics.avgGroundLight})`,
  );
  const trees = engine.plants.filter((p) =>
    ['oak', 'birch', 'pine', 'willow', 'aspen'].includes(p.species),
  );
  const understory = engine.plants.filter((p) =>
    ['fern', 'moss', 'grass', 'wildflower'].includes(p.species),
  );
  assert.ok(trees.length > 0 && understory.length > 0);
  const avg = (plants: typeof trees) =>
    plants.reduce((s, p) => s + p.interceptedLight, 0) / plants.length;
  assert.ok(
    avg(trees) > avg(understory),
    `asymmetric competition: trees intercept ${avg(trees)} > understory ${avg(understory)}`,
  );
  // Probe readout exposes light.
  const probe = engine.probeAt(160, engine.surfaceY[160]);
  assert.ok(probe.light >= 0 && probe.light <= 130, 'probe light percent sane');
});

test('every preset starts fungi as spores: no hyphae, links or mushrooms at t=0', () => {
  for (const preset of PRESETS) {
    const engine = new TerrariumEngine(preset.id, 'spore-start');
    const metrics = engine.computeMetrics();
    assert.equal(metrics.hyphaCount, 0, `${preset.id}: no pre-grown hyphae`);
    assert.equal(metrics.mycorrhizalLinks, 0, `${preset.id}: no pre-made links`);
    assert.equal(metrics.mushroomCount, 0, `${preset.id}: no fruiting bodies`);
    assert.equal(metrics.genetCount, 0, `${preset.id}: no established genets`);
    if (preset.id === 'barren' || preset.id === 'empty') {
      assert.equal(engine.genets.length, 0, `${preset.id}: fungus-free until spore brush`);
    } else {
      assert.ok(metrics.sporeCount >= 3, `${preset.id}: spores seeded (${metrics.sporeCount})`);
      assert.ok(engine.genets.every((g) => g.stage === 'spore' && g.nodeCount === 0));
    }
  }
});

test('spores germinate in suitable soil and build a network alongside seedlings', () => {
  const engine = new TerrariumEngine('basin', 'spore-germination');
  engine.advanceFixedSteps(3600); // 60 sim-seconds
  const metrics = engine.computeMetrics();
  assert.ok(metrics.genetCount >= 3, `genets established (${metrics.genetCount})`);
  assert.ok(metrics.hyphaCount > 200, `network growing (${metrics.hyphaCount} hyphae)`);
  assert.ok(metrics.mycorrhizalLinks > 0, 'mycorrhizal links form after germination');
});

test('spores wait when mycelium activity is off; spore brush drops spores, not colonies', () => {
  const off = new TerrariumEngine('basin', 'spore-off');
  off.params.myceliumActivity = 0;
  off.advanceFixedSteps(3600);
  assert.equal(off.computeMetrics().hyphaCount, 0, 'no free network with activity off');
  assert.ok(off.genets.every((g) => g.stage !== 'established'));

  const brushed = new TerrariumEngine('empty', 'spore-brush');
  const x = 160;
  brushed.applyBrush('spore', x, brushed.surfaceY[x] + 4, 'oak', true);
  assert.ok(brushed.genets.length >= 1, 'brush creates spore genets');
  assert.equal(brushed.hyphae.length, 0, 'brush creates no instant hyphae');
  assert.ok(brushed.genets.every((g) => g.stage === 'spore'));
});

test('spore state survives clone and snapshot; pre-spore snapshots migrate', () => {
  const engine = new TerrariumEngine('terrace', 'spore-persistence');
  engine.advanceFixedSteps(900); // mid-germination / early establishment
  const clone = engine.clone();
  assert.deepEqual(
    clone.genets.map((g) => [g.stage, g.germination, g.sporeX, g.sporeY]),
    engine.genets.map((g) => [g.stage, g.germination, g.sporeX, g.sporeY]),
    'clone preserves spore state',
  );
  clone.advanceFixedSteps(600);
  engine.advanceFixedSteps(600);
  assert.deepEqual(clone.genets, engine.genets, 'clone stays bit-identical');

  const snapshot = engine.serializeSnapshot();
  const restored = new TerrariumEngine('empty', 'unrelated');
  restored.restoreSnapshot(JSON.stringify(snapshot));
  assert.deepEqual(
    restored.genets.map((g) => g.stage),
    engine.genets.map((g) => g.stage),
    'snapshot preserves genet stages',
  );

  // Simulate a pre-tranche-6 snapshot: genets without stage fields.
  const old = JSON.parse(JSON.stringify(snapshot)) as {
    entities: { genets: Record<string, unknown>[] };
  };
  for (const g of old.entities.genets) {
    delete g.stage;
    delete g.germination;
    delete g.sporeX;
    delete g.sporeY;
  }
  const migrated = new TerrariumEngine('empty', 'also-unrelated');
  migrated.restoreSnapshot(JSON.stringify(old));
  assert.ok(
    migrated.genets.every((g) => typeof g.stage === 'string' && Number.isFinite(g.germination)),
    'pre-spore genets migrate to a stage',
  );
  migrated.advanceFixedSteps(600);
  // Snapshot restore carries a small pre-existing ledger offset
  // (~3-6e-3, present before tranche 6); migration must not worsen it.
  assert.ok(migrated.computeMetrics().budgets.carbon.closureRelative < 0.01);
});

test('smooth hypha growth: progress bounded, monotonic, old snapshots fully grown', () => {
  assert.equal(hyphaGrowthProgress(undefined, 100, 0.5), 1, 'missing bornAt = fully grown');
  assert.equal(hyphaGrowthProgress(10, 10, 0), 0, 'newborn segment starts at parent');
  assert.equal(hyphaGrowthProgress(10, 11, 0), 1, 'full length after grow duration');
  let previous = -1;
  for (let t = 0; t <= 1.2; t += 0.05) {
    const p = hyphaGrowthProgress(10, 10 + t, 0.5);
    assert.ok(p >= 0 && p <= 1, 'progress within bounds');
    assert.ok(p >= previous, 'progress monotonic in time');
    previous = p;
  }
  // Render alpha interpolates within the current step, never beyond it.
  assert.ok(hyphaGrowthProgress(10, 10.45, 1) > hyphaGrowthProgress(10, 10.45, 0));
  assert.ok(hyphaGrowthProgress(10, 10.45, 5) <= 1, 'alpha clamped');

  assert.equal(ghostRemaining(10, 11.6, 10, 0), 1);
  assert.equal(ghostRemaining(10, 11.6, 12, 0), 0);
  const mid = ghostRemaining(10, 11.6, 10.8, 0);
  assert.ok(mid > 0.4 && mid < 0.6, 'ghost fades linearly');
});

test('terrain smoothing: flat stays flat, slopes interpolate, cliffs stay sharp', () => {
  const flat = new Int32Array(320).fill(209);
  const flatProfile = smoothedSurfaceProfile(flat);
  assert.ok(
    Array.from(flatProfile).every((h) => h === 209),
    'floodplain-flat surface renders exactly flat',
  );

  const slope = Int32Array.from({ length: 32 }, (_, x) => 200 + Math.floor(x / 4));
  const slopeProfile = smoothedSurfaceProfile(slope);
  for (let x = 1; x < slope.length; x++) {
    assert.ok(slopeProfile[x] >= slopeProfile[x - 1] - 1e-6, 'smoothed slope monotonic');
  }
  assert.ok(
    Math.abs(smoothedSurfaceHeight(slope, 8) - slope[8]) < 1,
    'gentle slope stays near true height',
  );

  const cliff = new Int32Array(32).fill(200);
  for (let x = 16; x < 32; x++) cliff[x] = 214;
  const cliffProfile = smoothedSurfaceProfile(cliff);
  assert.ok(cliffProfile[15] < 203, `cliff top edge stays sharp (${cliffProfile[15]})`);
  assert.ok(cliffProfile[16] > 211, `cliff bottom edge stays sharp (${cliffProfile[16]})`);

  // Displayed profile eases small changes and snaps large ones.
  const displayed = new Float32Array([200, 200, 200]);
  advanceDisplayedSurface(displayed, new Float32Array([201, 210, 200]));
  assert.ok(displayed[0] > 200 && displayed[0] < 201, 'small change eases');
  assert.equal(displayed[1], 210, 'large change snaps');
  assert.equal(displayed[2], 200, 'unchanged stays');
});

test('plants grow half as fast: 0.5x scale halves maturity/biomass progress', () => {
  assert.equal(PLANT_GROWTH_RATE_SCALE, 0.5);
  const half = new TerrariumEngine('basin', 'half-growth');
  assert.equal(half.plantGrowthScale, 0.5, 'default scale is half rate');
  const full = half.clone();
  full.plantGrowthScale = 1.0; // pre-tranche-6 rate, identical conditions
  const startBiomass = half.computeMetrics().totalBiomass;
  const startNodes = half.plants.reduce((s, p) => s + p.nodes.length, 0);
  half.advanceFixedSteps(7200); // 120 sim-seconds (before nutrient-replete biomass saturation masks the rate)
  full.advanceFixedSteps(7200);
  const halfGain = half.computeMetrics().totalBiomass - startBiomass;
  const fullGain = full.computeMetrics().totalBiomass - startBiomass;
  const halfNodes = half.plants.reduce((s, p) => s + p.nodes.length, 0) - startNodes;
  const fullNodes = full.plants.reduce((s, p) => s + p.nodes.length, 0) - startNodes;
  assert.ok(fullGain > 0 && halfGain > 0, 'both grow');
  const biomassRatio = halfGain / fullGain;
  const nodeRatio = halfNodes / Math.max(1, fullNodes);
  assert.ok(
    biomassRatio > 0.3 && biomassRatio < 0.75,
    `biomass gain ratio ${biomassRatio.toFixed(2)} ≈ half`,
  );
  assert.ok(nodeRatio > 0.3 && nodeRatio < 0.8, `node gain ratio ${nodeRatio.toFixed(2)} ≈ half`);
});
