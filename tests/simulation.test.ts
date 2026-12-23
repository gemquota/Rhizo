import assert from 'node:assert/strict';
import test from 'node:test';
import { FLOOD_CYCLE, TerrariumEngine } from '../src/simulation/engine';
import { SeededRng } from '../src/simulation/rng';
import { SnapshotError } from '../src/simulation/snapshot';
import { PRESETS } from '../src/simulation/types';

/** Compact fingerprint of world state for determinism comparisons. */
function fingerprint(engine: TerrariumEngine): string {
  let hash = 2166136261;
  const mix = (value: number) => {
    hash ^= Math.round(value * 1e6) & 0xffffffff;
    hash = Math.imul(hash, 16777619);
  };
  mix(engine.simTime);
  for (let i = 0; i < engine.size; i += 97) {
    mix(engine.material[i]);
    mix(engine.moisture[i]);
    mix(engine.organic[i]);
    mix(engine.nitrogen[i]);
    mix(engine.phosphorus[i]);
    mix(engine.phField[i]);
    mix(engine.myceliumField[i]);
  }
  for (let x = 0; x < engine.width; x += 7) mix(engine.surfaceWater[x]);
  mix(engine.plants.length);
  for (const p of engine.plants) {
    mix(p.baseX);
    mix(p.maturity);
    mix(p.nodes.length);
    mix(p.roots.length);
  }
  mix(engine.hyphae.length);
  mix(engine.worms.length);
  mix(engine.arthropods.length);
  mix(engine.mammals.length);
  for (const stream of Object.values(engine.rng)) mix(stream.getState());
  return (hash >>> 0).toString(16);
}

test('SeededRng is deterministic and state can be restored', () => {
  const a = new SeededRng('fern-123');
  const b = new SeededRng('fern-123');
  const seqA = Array.from({ length: 20 }, () => a.next());
  const seqB = Array.from({ length: 20 }, () => b.next());
  assert.deepEqual(seqA, seqB);
  assert.ok(seqA.every((v) => v >= 0 && v < 1));

  const state = a.getState();
  const next = a.next();
  const c = new SeededRng('other');
  c.setState(state);
  assert.equal(c.next(), next);
});

test('same seed + preset + fixed steps produces the same world', () => {
  const a = new TerrariumEngine('basin', 'determinism-check');
  const b = new TerrariumEngine('basin', 'determinism-check');
  a.advanceFixedSteps(600);
  b.advanceFixedSteps(600);
  assert.equal(fingerprint(a), fingerprint(b));
  assert.deepEqual(a.computeMetrics(), b.computeMetrics());
});

test('golden trajectory fingerprints match the calibrated model', () => {
  // Deliberately updated for tranche 8 (sim grid doubled to 640x680
  // half-unit cells, root crown + deeper branching, quarter-size
  // flatworms; previously 59ee6da4 / ae2189cd from tranche 7):
  // resolution and structure intentionally change trajectories.
  // Any further change here means simulation outcomes moved, not just
  // speed: update only alongside an intentional behaviour change.
  const basin = new TerrariumEngine('basin', 'determinism-check');
  basin.advanceFixedSteps(600);
  assert.equal(fingerprint(basin), 'd205d324');
  const oldgrowth = new TerrariumEngine('oldgrowth', 'determinism-check');
  oldgrowth.advanceFixedSteps(600);
  assert.equal(fingerprint(oldgrowth), '3f7f3e8b');
});

test('different seeds diverge', () => {
  const a = new TerrariumEngine('basin', 'seed-alpha');
  const b = new TerrariumEngine('basin', 'seed-beta');
  a.advanceFixedSteps(300);
  b.advanceFixedSteps(300);
  assert.notEqual(fingerprint(a), fingerprint(b));
});

test('fixed timestep result does not depend on frame chunking', () => {
  const fine = new TerrariumEngine('terrace', 'chunking');
  const coarse = new TerrariumEngine('terrace', 'chunking');
  const chunky = new TerrariumEngine('terrace', 'chunking');
  for (let i = 0; i < 120; i++) fine.step(1 / 60);
  for (let i = 0; i < 60; i++) coarse.step(1 / 30);
  for (let i = 0; i < 20; i++) chunky.step(0.1);
  assert.equal(fingerprint(fine), fingerprint(coarse));
  assert.equal(fingerprint(fine), fingerprint(chunky));
});

test('pause, speed and step-once behaviour are preserved', () => {
  const engine = new TerrariumEngine('basin', 'playback');
  engine.params.timeScale = 0;
  const before = fingerprint(engine);
  engine.step(1 / 60);
  assert.equal(fingerprint(engine), before, 'paused step() must not advance');
  engine.stepOnce();
  assert.notEqual(fingerprint(engine), before, 'stepOnce must advance even when paused');
  assert.ok(Math.abs(engine.simTime - 3 / 60) < 1e-9);

  const fast = new TerrariumEngine('basin', 'playback');
  fast.params.timeScale = 8;
  fast.step(1 / 60);
  assert.ok(Math.abs(fast.simTime - 8 / 60) < 1e-9, '8x should run 8 fixed steps per 60fps frame');
});

test('all presets load and step with finite, bounded fields', () => {
  for (const preset of PRESETS) {
    const engine = new TerrariumEngine(preset.id, 'preset-smoke');
    engine.advanceFixedSteps(300);
    const bounded01 = [
      engine.moisture,
      engine.organic,
      engine.nitrogen,
      engine.compaction,
      engine.oxygenField,
      engine.myceliumField,
      engine.burrowField,
    ];
    for (const field of bounded01) {
      for (let i = 0; i < field.length; i += 13) {
        assert.ok(Number.isFinite(field[i]), `${preset.id} field not finite at ${i}`);
        assert.ok(field[i] >= -0.001 && field[i] <= 1.001, `${preset.id} field out of bounds at ${i}: ${field[i]}`);
      }
    }
    for (let i = 0; i < engine.phField.length; i += 13) {
      assert.ok(engine.phField[i] >= 3.9 && engine.phField[i] <= 8.6, `${preset.id} pH out of range`);
    }
    for (const value of engine.surfaceWater) {
      assert.ok(Number.isFinite(value) && value >= 0, `${preset.id} surface water invalid`);
    }
    const metrics = engine.computeMetrics();
    assert.ok(Number.isFinite(metrics.avgMoisture));
    assert.ok(Number.isFinite(metrics.avgPh));
  }
});

test('snapshot round-trips and restored worlds continue deterministically', () => {
  const original = new TerrariumEngine('oldgrowth', 'snapshot-check');
  original.params.rainfall = 63;
  original.advanceFixedSteps(240);
  const json = JSON.stringify(original.serializeSnapshot());
  assert.ok(json.length < 8_000_000, // v4 fields are 640x680 (tranche 8)
     `snapshot unexpectedly large: ${json.length} bytes`);

  const restoredA = new TerrariumEngine('empty', 'unrelated');
  const restoredB = new TerrariumEngine('barren', 'also-unrelated');
  restoredA.restoreSnapshot(json);
  restoredB.restoreSnapshot(json);

  assert.equal(restoredA.seed, 'snapshot-check');
  assert.equal(restoredA.preset, 'oldgrowth');
  assert.equal(restoredA.params.rainfall, 63);
  assert.equal(restoredA.plants.length, original.plants.length);
  assert.equal(restoredA.hyphae.length, original.hyphae.length);
  assert.equal(restoredA.worms.length, original.worms.length);
  assert.ok(Math.abs(restoredA.computeMetrics().avgMoisture - original.computeMetrics().avgMoisture) <= 1);

  restoredA.advanceFixedSteps(180);
  restoredB.advanceFixedSteps(180);
  assert.equal(fingerprint(restoredA), fingerprint(restoredB));
});

test('corrupt or incompatible snapshots are rejected without mutating the world', () => {
  const engine = new TerrariumEngine('basin', 'corrupt-check');
  engine.advanceFixedSteps(60);
  const before = fingerprint(engine);

  assert.throws(() => engine.restoreSnapshot('not json at all'), SnapshotError);
  assert.throws(() => engine.restoreSnapshot('{"kind":"something-else","version":1}'), SnapshotError);

  const snapshot = engine.serializeSnapshot() as unknown as Record<string, unknown>;
  assert.throws(
    () => engine.restoreSnapshot(JSON.stringify({ ...snapshot, version: 999 })),
    SnapshotError,
  );
  const fields = { ...(snapshot.fields as Record<string, string>), moisture: 'AAAA' };
  assert.throws(
    () => engine.restoreSnapshot(JSON.stringify({ ...snapshot, fields })),
    SnapshotError,
  );
  const entities = { ...(snapshot.entities as Record<string, unknown>) };
  delete entities.plants;
  assert.throws(
    () => engine.restoreSnapshot(JSON.stringify({ ...snapshot, entities })),
    SnapshotError,
  );

  assert.equal(fingerprint(engine), before, 'failed restore must leave the world untouched');
});

test('entity scale calibration keeps the size hierarchy smaller overall', () => {
  const engine = new TerrariumEngine('empty', 'scale-check');
  // Give the empty world some soil surface plants can root in via a preset instead.
  const basin = new TerrariumEngine('basin', 'scale-check');
  const oak = basin.plants.find((p) => p.species === 'oak');
  const grass = basin.plants.find((p) => p.species === 'grass');
  assert.ok(oak && grass);
  assert.ok(oak.scale > 1.0, `oak scale ${oak.scale} reflects larger trees (was ~0.89)`);
  assert.ok(grass.scale < oak.scale, 'grass should be smaller than oak');
  assert.ok(basin.worms.every((w) => w.thickness < 1.4), 'worms should be thinner than before');
  assert.ok(basin.arthropods.every((a) => a.size < 0.8), 'arthropods should be smaller than before');
  assert.ok(basin.mushrooms.every((m) => m.capRadius < 3.2), 'mushroom caps should be smaller');
  void engine;
});

import { SCALE } from '../src/simulation/scale';
import { DEFAULT_PARAMS, EMPTY_WORLD_PARAMS, FLOODPLAIN_PARAMS, Material, presetParams } from '../src/simulation/types';

function soilCells(engine: TerrariumEngine): number {
  let count = 0;
  for (let i = 0; i < engine.size; i++) {
    if (engine.material[i] !== Material.Air && engine.material[i] !== Material.Bedrock) count++;
  }
  return count;
}

test('resource budgets close over a run with named fluxes', () => {
  const engine = new TerrariumEngine('basin', 'budget-check');
  engine.advanceFixedSteps(1800);
  const metrics = engine.computeMetrics();
  for (const resource of ['water', 'carbon', 'nitrogen', 'phosphorus', 'biomass'] as const) {
    const budget = metrics.budgets[resource];
    assert.ok(budget.storage > 0, `${resource} storage should be positive`);
    assert.ok(
      budget.closureRelative < 0.001,
      `${resource} budget should close, relative error ${budget.closureRelative}`,
    );
  }
  // The main couplings are present as named, accounted fluxes.
  assert.ok((metrics.budgetFluxes['water.rain'] ?? 0) > 0);
  assert.ok((metrics.budgetFluxes['water.transpiration'] ?? 0) > 0);
  assert.ok((metrics.budgetFluxes['water.rootUptake'] ?? 0) > 0);
  assert.ok((metrics.budgetFluxes['nitrogen.rootUptake'] ?? 0) > 0);
  assert.ok((metrics.budgetFluxes['carbon.photosynthesis'] ?? 0) > 0);
  assert.ok((metrics.budgetFluxes['carbon.decompositionRespired'] ?? 0) > 0);
  assert.ok((metrics.budgetFluxes['nitrogen.decomposition'] ?? 0) > 0);
  assert.ok((metrics.budgetFluxes['carbon.sedimentInput'] ?? 0) > 0);
});

test('root uptake depletes soil and decomposition consumes organic matter', () => {
  const engine = new TerrariumEngine('empty', 'decomposition-check');
  // A block of wet, organic loam with mycelium, no external inputs.
  for (let x = 140; x < 180; x++) {
    for (let y = engine.surfaceY[x] - 6; y < engine.surfaceY[x]; y++) {
      const i = engine.idx(x, y);
      engine.material[i] = Material.Loam;
      engine.organic[i] = 0.9;
      engine.moisture[i] = 0.85;
      engine.nitrogen[i] = 0.1;
      engine.myceliumField[i] = 0.6;
    }
  }
  engine.recomputeSurfaceHeights();
  engine.params.rainfall = 0;
  engine.params.sedimentFlux = 0;
  engine.params.evaporation = 0;
  engine.params.decompositionRate = 100;
  engine.params.humusDecay = 100;
  engine.resetLedger();
  const organicBefore = engine.budgetStorage().carbon;
  const nutrientsBefore = engine.budgetStorage().nitrogen + engine.budgetStorage().phosphorus;
  engine.advanceFixedSteps(1200);
  assert.ok(engine.budgetStorage().carbon < organicBefore, 'decomposition must consume organic carbon');
  assert.ok(engine.budgetStorage().nitrogen + engine.budgetStorage().phosphorus > nutrientsBefore, 'decomposition must release nutrients');
  assert.ok(engine.computeMetrics().budgets.carbon.closureRelative < 0.001);
});

test('plants die under sustained drought but survive benign presets', () => {
  const drought = new TerrariumEngine('empty', 'drought-check');
  drought.params.rainfall = 0;
  drought.params.sedimentFlux = 0;
  drought.params.evaporation = 100;
  drought.params.sunlight = 100;
  drought.params.temperature = 100;
  const oak = drought.spawnPlant(160, 'oak', 0.8);
  assert.ok(oak);
  drought.advanceFixedSteps(14400);
  const droughtMetrics = drought.computeMetrics();
  assert.ok(droughtMetrics.plantDeaths > 0, 'sustained drought should kill plants');
  assert.ok(droughtMetrics.plantDeathsByCause.drought > 0, 'death should be attributed to drought');
  assert.ok(!drought.plants.some((p) => p.id === oak.id), 'dead plant should be removed');

  const benign = new TerrariumEngine('basin', 'benign-check');
  benign.advanceFixedSteps(3600);
  const benignMetrics = benign.computeMetrics();
  assert.equal(benignMetrics.plantDeaths, 0, 'default basin should not suffer mortality in 60 sim-seconds');
  assert.ok(benignMetrics.avgPlantHealth > 0.8);
  assert.ok(benignMetrics.plantCount >= 50);
});

test('long runs keep invariants across presets', () => {
  for (const preset of PRESETS) {
    const engine = new TerrariumEngine(preset.id, 'long-run');
    engine.advanceFixedSteps(3600);
    const metrics = engine.computeMetrics();
    assert.ok(Number.isFinite(metrics.totalBiomass) && metrics.totalBiomass >= 0);
    assert.ok(metrics.plantCount <= 110, `${preset.id} plant cap respected`);
    for (const resource of ['water', 'carbon', 'nitrogen', 'phosphorus', 'biomass'] as const) {
      assert.ok(metrics.budgets[resource].storage >= 0, `${preset.id} ${resource} storage negative`);
      assert.ok(
        metrics.budgets[resource].closureRelative < 0.001,
        `${preset.id} ${resource} closure ${metrics.budgets[resource].closureRelative}`,
      );
    }
    if (preset.id !== 'empty' && preset.id !== 'barren') {
      assert.ok(metrics.plantCount > 10, `${preset.id} plants should not all die`);
    }
    for (const plant of engine.plants) {
      assert.ok(Number.isFinite(plant.health) && plant.health > 0 && plant.health <= 1);
      assert.ok(Number.isFinite(plant.biomass) && plant.biomass >= 0);
    }
  }
});

test('snapshot v4 persists the ledger and v1 snapshots migrate', () => {
  const original = new TerrariumEngine('terrace', 'ledger-snapshot');
  original.advanceFixedSteps(600);
  const snapshot = original.serializeSnapshot();
  assert.equal(snapshot.version, 4);
  assert.ok(snapshot.ledger);

  const restored = new TerrariumEngine('empty', 'unrelated');
  restored.restoreSnapshot(JSON.stringify(snapshot));
  assert.deepEqual(restored.ledger, original.ledger);
  assert.ok(restored.plants.every((p) => Number.isFinite(p.biomass) && Number.isFinite(p.lifespan)));

  // Simulate a v1 snapshot: no ledger, plants without the new fields.
  const v1 = JSON.parse(JSON.stringify(snapshot)) as Record<string, unknown>;
  v1.version = 1;
  delete v1.ledger;
  const entities = v1.entities as Record<string, Array<Record<string, unknown>>>;
  for (const plant of entities.plants) {
    delete plant.biomass;
    delete plant.nutrientStore;
    delete plant.lifespan;
    delete plant.stress;
    delete plant.stressExposure;
  }
  const migrated = new TerrariumEngine('basin', 'also-unrelated');
  migrated.restoreSnapshot(JSON.stringify(v1));
  assert.ok(migrated.plants.length > 0);
  assert.ok(migrated.plants.every((p) => Number.isFinite(p.biomass) && p.biomass > 0));
  assert.ok(migrated.plants.every((p) => Number.isFinite(p.lifespan) && p.stressExposure));
  const metrics = migrated.computeMetrics();
  for (const resource of ['water', 'carbon', 'nitrogen', 'phosphorus', 'biomass'] as const) {
    assert.ok(Math.abs(metrics.budgets[resource].closureError) < 0.01, 'fresh ledger starts closed');
  }
  migrated.advanceFixedSteps(300);
  assert.ok(migrated.computeMetrics().budgets.water.closureRelative < 0.001);
});

test('empty world defaults maximise substrate creation and preset switching restores defaults', () => {
  const engine = new TerrariumEngine('empty', 'empty-defaults');
  assert.deepEqual({ ...engine.params, timeScale: 1 }, { ...EMPTY_WORLD_PARAMS, timeScale: 1 });
  assert.deepEqual(presetParams('empty'), EMPTY_WORLD_PARAMS);
  assert.deepEqual(presetParams('basin'), DEFAULT_PARAMS);

  // User slider changes survive until a preset (re)selection...
  engine.params.rainfall = 12;
  engine.loadPreset('basin', 'empty-defaults');
  assert.equal(engine.params.rainfall, DEFAULT_PARAMS.rainfall, 'leaving Empty restores global defaults');
  assert.equal(engine.params.sedimentFlux, DEFAULT_PARAMS.sedimentFlux);
  engine.loadPreset('empty', 'empty-defaults');
  assert.equal(engine.params.rainfall, EMPTY_WORLD_PARAMS.rainfall, 'reselecting Empty restores tuned defaults');
  assert.equal(engine.params.sedimentFlux, 100);

  // Substrate accrual: tuned defaults vs global defaults vs old inert empty.
  for (const seed of ['substrate-a', 'substrate-b']) {
    const tuned = new TerrariumEngine('empty', seed);
    tuned.advanceFixedSteps(1200);
    const global = new TerrariumEngine('empty', seed);
    Object.assign(global.params, DEFAULT_PARAMS);
    global.advanceFixedSteps(1200);
    const inert = new TerrariumEngine('empty', seed);
    Object.assign(inert.params, { ...DEFAULT_PARAMS, rainfall: 0, sedimentFlux: 0 });
    inert.advanceFixedSteps(1200);
    assert.equal(soilCells(inert), 0, 'old inert empty creates no substrate');
    assert.ok(
      soilCells(tuned) > soilCells(global) * 2.5,
      `tuned empty (${soilCells(tuned)}) should far outpace global defaults (${soilCells(global)})`,
    );
    // Sediment/rain in Empty are accounted external inputs.
    const fluxes = tuned.computeMetrics().budgetFluxes;
    assert.ok((fluxes['carbon.sedimentInput'] ?? 0) > 0);
    assert.ok((fluxes['water.rain'] ?? 0) > 0);
  }
});

test('worms are smaller and more plentiful; trees grow larger for longer', () => {
  assert.ok(SCALE.worm < 0.72, 'worm scale decreased from 0.72');
  assert.ok(SCALE.tree > 0.72, 'tree scale increased from 0.72');

  const basin = new TerrariumEngine('basin', 'worm-tree-check');
  assert.ok(basin.worms.length >= 35, `basin worms ${basin.worms.length} (was 10)`);
  const terrace = new TerrariumEngine('terrace', 'worm-tree-check');
  assert.ok(terrace.worms.length >= 20, `terrace worms ${terrace.worms.length} (was 3)`);
  const oldgrowth = new TerrariumEngine('oldgrowth', 'worm-tree-check');
  assert.ok(oldgrowth.worms.length >= 38, `oldgrowth worms ${oldgrowth.worms.length} (was 6)`);

  const bySpecies = (species: string) =>
    basin.worms.filter((w) => w.species === species).map((w) => w.thickness);
  const night = bySpecies('nightcrawler');
  const red = bySpecies('red_wiggler');
  const pot = bySpecies('pot_worm');
  assert.ok(night.length > 0 && red.length > 0 && pot.length > 0);
  assert.ok(Math.max(...night) < 1.0, 'nightcrawlers are thinner than before');
  assert.ok(Math.min(...night) > Math.max(...red), 'species size hierarchy preserved');
  assert.ok(Math.min(...red) > Math.max(...pot), 'species size hierarchy preserved');

  const oak = oldgrowth.plants.find((p) => p.species === 'oak');
  const pine = oldgrowth.plants.find((p) => p.species === 'pine');
  const willow = oldgrowth.plants.find((p) => p.species === 'willow');
  assert.ok(oak && pine && willow);
  assert.ok(oak.maxNodes > 78 && pine.maxNodes > 68 && willow.maxNodes > 76, 'tree node budgets raised');
  const oakNodesBefore = oak.nodes.length;
  assert.ok(oak.maturity < 0.22, 'oak starts as a seedling');
  // From a seedling start the oak needs a few minutes to pass the old cap
  // (600 sim-seconds since tranche 6 halved plant growth rate).
  oldgrowth.advanceFixedSteps(36000);
  const oakAfter = oldgrowth.plants.find((p) => p.id === oak.id);
  assert.ok(oakAfter, 'oak survives a benign run');
  assert.ok(oakAfter.nodes.length > oakNodesBefore, 'oak keeps growing');
  assert.ok(
    oakAfter.nodes.length > 78,
    `oak nodes ${oakAfter.nodes.length} exceed the old 78-node cap`,
  );
  const trunk = Math.max(...oakAfter.nodes.filter((n) => n.kind === 'stem').map((n) => n.thickness));
  assert.ok(trunk > 3, 'trunk thickens with age');
});

test('flat fertile flooding preset: flat thin rich soil, all trees, flood cycle', () => {
  const engine = new TerrariumEngine('floodplain', 'flood-check');

  // Constant sun and rain preset defaults.
  assert.deepEqual(presetParams('floodplain'), FLOODPLAIN_PARAMS);
  assert.equal(engine.params.sunlight, 100);
  assert.ok(engine.params.rainfall >= 70, 'steady substantial rain');
  assert.ok(engine.params.cloudCover <= 25, 'low cloud so sun reads as constant');
  assert.ok(engine.params.erosionStrength <= 10, 'flat fertile layer is not stripped');

  // Genuinely flat: identical surface height in every column.
  const surfaces = [...engine.surfaceY];
  assert.equal(Math.max(...surfaces) - Math.min(...surfaces), 0, 'surface is dead flat');

  // Thin rich layer: 1 unit litter + 6 units loam (2 + 12 half-unit
  // rows since tranche 8) over sand/clay/bedrock.
  const layers = new Map<Material, number>();
  for (let y = 0; y < engine.height; y++) {
    const mat = engine.material[engine.idx(160, y)] as Material;
    if (mat !== Material.Air) layers.set(mat, (layers.get(mat) ?? 0) + 1);
  }
  assert.equal(layers.get(Material.Litter), 2);
  assert.equal(layers.get(Material.Loam), 12, 'rich loam layer is thin');
  assert.ok((layers.get(Material.Clay) ?? 0) > (layers.get(Material.Loam) ?? 0));
  const loam = engine.idx(320, engine.surfaceY[320] + 2);
  const clay = engine.idx(320, engine.surfaceY[320] + 40);
  assert.ok(engine.organic[loam] > 0.85 && engine.nitrogen[loam] + engine.phosphorus[loam] > 0.75, 'topsoil is fertile');
  assert.ok(engine.organic[loam] > engine.organic[clay] * 4, 'fertility concentrated in thin layer');
  assert.ok(engine.moisture[loam] > 0.7, 'topsoil starts moist');

  // All tree types plus associated forest ecology.
  const metrics = engine.computeMetrics();
  for (const tree of ['oak', 'birch', 'pine', 'willow', 'aspen'] as const) {
    assert.ok(metrics.speciesCounts[tree] >= 2, `${tree} present`);
  }
  for (const species of ['shrub', 'bush', 'fern', 'wildflower', 'vine', 'grass', 'moss', 'reed', 'anubias', 'lily'] as const) {
    assert.ok(metrics.speciesCounts[species] > 0, `${species} present`);
  }
  // Tranche 6: fungi start as spores — no pre-grown network, links or
  // fruiting bodies at load; the network establishes alongside seedlings.
  assert.equal(metrics.hyphaCount, 0, 'no pre-grown hyphae at load');
  assert.equal(metrics.mycorrhizalLinks, 0, 'no pre-made mycorrhizal links at load');
  assert.ok(metrics.sporeCount >= 4, 'fungal spores seeded');
  assert.equal(metrics.mushroomCount, 0, 'mushrooms fruit later from surplus');
  assert.ok(metrics.wormCount >= 30, 'plentiful worms');
  assert.ok(metrics.frogCount > 0 && metrics.robinCount > 0 && metrics.pondCount > 0 && metrics.pollinatorCount > 0);
  assert.ok(metrics.mammalCounts.mole > 0 && metrics.mammalCounts.wombat > 0 && metrics.mammalCounts.quoll > 0);
  assert.ok(Object.values(metrics.arthropodCounts).every((c) => c > 0), 'all arthropod kinds present');

  // Periodic flooding: depth rises to the sheet peak, recedes, repeats.
  const depthAt = (seconds: number) => {
    const target = Math.round(seconds * 60);
    engine.advanceFixedSteps(target - Math.round(engine.simTime * 60));
    return engine.computeMetrics();
  };
  const low = depthAt(6);
  assert.equal(low.floodPhase, 'low');
  const peak = depthAt(24);
  assert.equal(peak.floodPhase, 'flooded');
  assert.ok(peak.floodDepth > FLOOD_CYCLE.peakDepth - 0.15, `peak depth ${peak.floodDepth}`);
  assert.ok(peak.surfaceWaterVol > low.surfaceWaterVol * 2.5, 'flood visibly raises surface water');
  const receded = depthAt(54);
  assert.equal(receded.floodPhase, 'low');
  assert.ok(receded.floodDepth < 1.1, `receded depth ${receded.floodDepth}`);
  const secondPeak = depthAt(60 + 24);
  assert.ok(secondPeak.floodDepth > FLOOD_CYCLE.peakDepth - 0.15, 'flood repeats next cycle');

  // Flood fluxes are accounted and budgets close.
  const fluxes = secondPeak.budgetFluxes;
  assert.ok((fluxes['water.floodIn'] ?? 0) > 0);
  assert.ok((fluxes['water.floodOut'] ?? 0) > 0);
  assert.ok((fluxes['carbon.floodSediment'] ?? 0) > 0);
  assert.ok((fluxes['nitrogen.floodSediment'] ?? 0) > 0);
  for (const resource of ['water', 'carbon', 'nitrogen', 'phosphorus', 'biomass'] as const) {
    assert.ok(secondPeak.budgets[resource].closureRelative < 0.001, `${resource} closure`);
  }
  assert.equal(secondPeak.plantDeaths, 0, 'flooding does not mass-kill the forest');
  assert.ok(secondPeak.treeCount >= 10);

  // Determinism, including the flood cycle.
  const twin = new TerrariumEngine('floodplain', 'flood-check');
  twin.advanceFixedSteps(Math.round(engine.simTime * 60));
  assert.equal(fingerprint(twin), fingerprint(engine));

  // Snapshot round-trip mid-flood preserves preset and cycle phase.
  const snapshot = JSON.stringify(engine.serializeSnapshot());
  const restored = new TerrariumEngine('empty', 'unrelated');
  restored.restoreSnapshot(snapshot);
  assert.equal(restored.preset, 'floodplain');
  assert.equal(restored.computeMetrics().floodPhase, engine.computeMetrics().floodPhase);
  restored.advanceFixedSteps(600);
  engine.advanceFixedSteps(600);
  assert.equal(restored.computeMetrics().floodPhase, engine.computeMetrics().floodPhase);
  assert.ok(Math.abs(restored.computeMetrics().floodDepth - engine.computeMetrics().floodDepth) < 0.2);
});

test('floodplain forest persists over a long run', () => {
  const engine = new TerrariumEngine('floodplain', 'flood-long-run');
  engine.advanceFixedSteps(14400); // 240 sim-seconds, four flood cycles
  const metrics = engine.computeMetrics();
  assert.ok(metrics.treeCount >= 10, `trees persist (${metrics.treeCount})`);
  assert.ok(metrics.plantCount > 60, 'forest does not collapse');
  assert.ok(metrics.avgPlantHealth > 0.8);
  assert.equal(metrics.plantDeathsByCause.drought, 0);
  assert.ok(metrics.wormCount > 40, 'worms persist');
  for (const resource of ['water', 'carbon', 'nitrogen', 'phosphorus', 'biomass'] as const) {
    assert.ok(metrics.budgets[resource].closureRelative < 0.001, `${resource} closure`);
  }
});

test('all preset flora start as seedlings and grow into succession', () => {
  for (const preset of PRESETS) {
    const engine = new TerrariumEngine(preset.id, 'seedling-check');
    for (const plant of engine.plants) {
      assert.ok(
        plant.stage === 'Seed' || plant.stage === 'Seedling',
        `${preset.id} ${plant.species} starts as ${plant.stage}, not a seedling`,
      );
      assert.ok(plant.maturity < 0.22, `${preset.id} ${plant.species} maturity ${plant.maturity}`);
      assert.ok(plant.age < 30, `${preset.id} ${plant.species} age ${plant.age}`);
    }
    if (preset.id === 'floodplain') {
      const trees = engine.plants.filter((p) =>
        ['oak', 'birch', 'pine', 'willow', 'aspen'].includes(p.species),
      );
      assert.ok(trees.length >= 10, 'floodplain still starts with every tree type');
      assert.ok(trees.every((p) => p.maturity < 0.22), 'floodplain trees start as seedlings');
    }
  }
  // Seedlings develop: basin biomass and tree maturity rise substantially.
  const basin = new TerrariumEngine('basin', 'seedling-check');
  const initialBiomass = basin.computeMetrics().totalBiomass;
  // 600 sim-seconds: tranche 6 halved plant growth rate, so succession
  // is judged over the longer horizon it now takes.
  basin.advanceFixedSteps(36000);
  const grown = basin.computeMetrics();
  assert.ok(grown.totalBiomass > initialBiomass * 2.5, 'seedling forest grows');
  const trees = basin.plants.filter((p) =>
    ['oak', 'birch', 'pine', 'willow', 'aspen'].includes(p.species),
  );
  assert.ok(trees.length >= 6, 'trees persist through succession');
  assert.ok(
    trees.reduce((sum, p) => sum + p.maturity, 0) / trees.length > 0.6,
    'trees mature from seedlings',
  );
});

test('rainfall is an ecological lever through root-zone moisture', () => {
  // Terrace has no pond to buffer it, so the gradient is clearest there;
  // basin shows the same direction in health/drought stress.
  const run = (preset: 'terrace' | 'basin', rainfall: number) => {
    const engine = new TerrariumEngine(preset, 'rainfall-lever');
    engine.params.rainfall = rainfall;
    engine.advanceFixedSteps(18000); // 300 sim-seconds
    const metrics = engine.computeMetrics();
    const droughtStress =
      engine.plants.reduce((sum, p) => sum + p.stressWater, 0) / Math.max(1, engine.plants.length);
    return { metrics, droughtStress };
  };
  const dry = run('terrace', 0);
  const wet = run('terrace', 44);
  assert.ok(
    dry.metrics.totalBiomass < wet.metrics.totalBiomass * 0.9,
    `zero-rain terrace biomass ${dry.metrics.totalBiomass} vs default ${wet.metrics.totalBiomass}`,
  );
  assert.ok(dry.metrics.avgPlantHealth < wet.metrics.avgPlantHealth, 'zero rain lowers health');
  assert.ok(dry.droughtStress > wet.droughtStress, 'zero rain raises drought stress');
  assert.ok(dry.metrics.avgMoisture <= wet.metrics.avgMoisture, 'zero rain dries the soil');

  const basinDry = run('basin', 0);
  const basinWet = run('basin', 44);
  assert.ok(basinDry.droughtStress > basinWet.droughtStress, 'basin drought stress responds to rain');
  assert.ok(
    basinDry.metrics.surfaceWaterVol < basinWet.metrics.surfaceWaterVol,
    'basin pond shrinks without rain',
  );
});

test('waterlogging stresses saturation-intolerant species, not aquatics', () => {
  const engine = new TerrariumEngine('floodplain', 'waterlogging-check');
  engine.advanceFixedSteps(3600); // 60 sim-seconds, one full flood cycle
  const pine = engine.plants.find((p) => p.species === 'pine');
  const reed = engine.plants.find((p) => p.species === 'reed');
  assert.ok(pine && reed);
  assert.ok(
    pine.stressExposure.waterlogging > reed.stressExposure.waterlogging,
    'pine accumulates waterlogging exposure in the floodplain; reed does not',
  );
  const metrics = engine.computeMetrics();
  assert.ok(metrics.treeCount >= 10, 'floodplain trees tolerate the flood cycle');
  assert.ok(metrics.avgPlantHealth > 0.8, 'floodplain forest stays healthy');
});
