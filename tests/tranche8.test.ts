import assert from 'node:assert/strict';
import test from 'node:test';
import { TerrariumEngine } from '../src/simulation/engine';
import { SNAPSHOT_VERSION } from '../src/simulation/snapshot';
import { CELL_AREA, COLUMN_WIDTH, GRID_H, GRID_W, WORLD_H, WORLD_W } from '../src/simulation/types';
import { SCALE } from '../src/simulation/scale';
import { VERSION_INFO } from '../src/version';

test('grid is 640x680 half-unit cells over a 320x340 world', () => {
  const engine = new TerrariumEngine('basin', 'grid');
  assert.equal(engine.width, 640);
  assert.equal(engine.height, 680);
  assert.equal(engine.worldWidth, WORLD_W);
  assert.equal(engine.worldHeight, WORLD_H);
  assert.equal(GRID_W, 640);
  assert.equal(GRID_H, 680);
  assert.equal(CELL_AREA, 0.25);
  assert.equal(COLUMN_WIDTH, 0.5);
  assert.equal(engine.surfaceY.length, 640);
  // surfaceAt converts rows to world units.
  assert.equal(engine.surfaceAt(100), engine.surfaceY[engine.colAt(100)] * 0.5);
});

test('floodplain surface is exactly flat at double resolution', () => {
  const engine = new TerrariumEngine('floodplain', 'flat');
  const first = engine.surfaceY[0];
  for (let x = 0; x < engine.width; x++) assert.equal(engine.surfaceY[x], first);
  assert.equal(engine.surfaceAt(0), 209);
});

test('flux scaling: field mass is concentration x cell area', () => {
  const engine = new TerrariumEngine('empty', 'flux');
  const before = engine.budgetStorage().carbon;
  const i = engine.cellIndexAt(160, 330);
  const overflow = engine.addToField(engine.organic, i, 0.1);
  assert.equal(overflow, 0);
  // 0.1 mass into a quarter-area cell raises concentration by 0.4.
  assert.ok(Math.abs(engine.organic[i] - 0.4) < 1e-6);
  assert.ok(Math.abs(engine.budgetStorage().carbon - before - 0.1) < 1e-5);
  // Block add spreads mass over one square unit at old concentration.
  const j = engine.cellIndexAt(100, 330);
  engine.addToBlock(engine.organic, j, 0.4);
  assert.ok(Math.abs(engine.organic[j] - 0.4) < 1e-6);
  const taken = engine.takeFromBlock(engine.organic, j, 0.2);
  assert.ok(Math.abs(taken - 0.2) < 1e-6);
});

test('legacy 320x340 snapshot (v3) upsamples 2x2 and keeps simulating', () => {
  const source = new TerrariumEngine('floodplain', 'legacy');
  source.advanceFixedSteps(600);
  const snap = JSON.parse(JSON.stringify(source.serializeSnapshot())) as Record<string, unknown>;
  assert.equal(snap.version, SNAPSHOT_VERSION);
  // Downgrade to a constructed v3: downsample fields by taking the
  // top-left cell of each 2x2 block, halve surface arrays.
  const down = (b64: string): string => {
    const bytes = Buffer.from(b64, 'base64');
    const out = Buffer.alloc(320 * 340);
    for (let y = 0; y < 340; y++) {
      for (let x = 0; x < 320; x++) out[y * 320 + x] = bytes[(y * 2) * 640 + x * 2];
    }
    return out.toString('base64');
  };
  const fields = snap.fields as Record<string, string>;
  for (const key of Object.keys(fields)) fields[key] = down(fields[key]);
  snap.version = 3;
  snap.width = 320;
  snap.height = 340;
  snap.surfaceWater = (snap.surfaceWater as number[]).filter((_, i) => i % 2 === 0);
  snap.rootStabilization = (snap.rootStabilization as number[]).filter((_, i) => i % 2 === 0);
  const counters = snap.counters as Record<string, number>;
  counters.solidCells = Math.round(counters.solidCells / 4);
  counters.initialSolidCells = Math.round(counters.initialSolidCells / 4);

  const restored = new TerrariumEngine('basin', 'other');
  restored.restoreSnapshot(snap);
  assert.equal(restored.width, 640);
  assert.equal(restored.preset, 'floodplain');
  // Near-flat surface survives upsampling (600 steps of mounding).
  const range = Math.max(...restored.surfaceY) - Math.min(...restored.surfaceY);
  assert.ok(range <= 6, `surface range ${range}`);
  restored.advanceFixedSteps(600);
  const closure = Math.max(
    ...Object.values(restored.budgetMetrics()).map((b) => b.closureRelative),
  );
  // Constructed fixture downsampling discards 3/4 of cells, so
  // storage shifts ~1% vs the carried ledger; a genuine v3 snapshot
  // upsamples mass-exactly. Bound is a sanity check, not closure proof.
  assert.ok(closure < 0.02, `closure ${closure}`);
});

test('experiment clone is bit-identical at double resolution', () => {
  const engine = new TerrariumEngine('basin', 'clone8');
  engine.advanceFixedSteps(900);
  const copy = engine.clone();
  engine.advanceFixedSteps(600);
  copy.advanceFixedSteps(600);
  assert.deepEqual(Array.from(copy.moisture), Array.from(engine.moisture));
  assert.deepEqual(Array.from(copy.surfaceY), Array.from(engine.surfaceY));
  assert.equal(copy.plants.length, engine.plants.length);
  assert.equal(copy.hyphae.length, engine.hyphae.length);
});

test('root crown attaches to plant base for all presets', () => {
  for (const preset of ['basin', 'terrace', 'barren', 'oldgrowth', 'floodplain'] as const) {
    const engine = new TerrariumEngine(preset, 'roots');
    engine.advanceFixedSteps(3600);
    assert.ok(engine.plants.length > 0, preset);
    for (const p of engine.plants) {
      const crown = p.roots[0];
      assert.ok(crown, `${preset} ${p.species} has roots`);
      const dist = Math.hypot(crown.x - p.baseX, crown.y - p.baseY);
      assert.ok(dist < 0.5, `${preset} ${p.species} crown dist ${dist}`);
      // Every root parent resolves within the root system.
      const ids = new Set(p.roots.map((r) => r.id));
      for (const r of p.roots) {
        if (r.parentId !== null) assert.ok(ids.has(r.parentId), `${preset} ${p.species} root parent`);
      }
    }
  }
});

test('flatworms are quarter mollusk scale', () => {
  assert.equal(SCALE.flatworm, SCALE.mollusk / 4);
  const engine = new TerrariumEngine('basin', 'flatworm');
  engine.spawnFlatworm(100, engine.surfaceAt(100) + 4);
  const f = engine.flatworms[engine.flatworms.length - 1];
  const bodyLength = Math.hypot(
    f.segments[0].x - f.segments[f.segments.length - 1].x,
    f.segments[0].y - f.segments[f.segments.length - 1].y,
  );
  // 12 gaps x 1.15 x 0.1625 ≈ 2.24 world units (was ~9).
  assert.ok(bodyLength < 3, `body length ${bodyLength}`);
});

test('version info reports tranche 8, grid and snapshot version', () => {
  assert.equal(VERSION_INFO.tranche, 8);
  assert.equal(VERSION_INFO.grid, '640x680');
  assert.equal(VERSION_INFO.snapshotVersion, SNAPSHOT_VERSION);
  assert.ok(VERSION_INFO.label.includes('tranche 8'));
});

import { TREE_MORPHOLOGY, adultNodeTarget, barkLightness, leafMaxFor, treeStage, trunkNodeCount } from '../src/simulation/morphology';
import { buildSoilPixels } from '../src/simulation/renderer';
import { Material } from '../src/simulation/types';

test('tree seedlings have at least two leaves and start in seedling stage', () => {
  const engine = new TerrariumEngine('floodplain', 'seedling-leaves');
  const trees = engine.plants.filter((p) => p.species in TREE_MORPHOLOGY);
  assert.ok(trees.length >= 8);
  for (const p of trees) {
    const leaves = p.nodes.filter((n) => n.hasLeaf && n.leafGrowth > 0.3);
    assert.ok(leaves.length >= 2, `${p.species} leaves ${leaves.length}`);
    assert.equal(treeStage(p), 'seedling', p.species);
  }
});

test('adult stage is gated by species node count within 2-8', () => {
  for (const [species, morph] of Object.entries(TREE_MORPHOLOGY)) {
    assert.ok(morph!.adultNodes[0] >= 2 && morph!.adultNodes[1] <= 8, species);
    assert.ok(morph!.seedlingNodes >= 1 && morph!.seedlingNodes <= 4, species);
  }
  const engine = new TerrariumEngine('basin', 'node-gate');
  engine.advanceFixedSteps(36000);
  const trees = engine.plants.filter((p) => p.species in TREE_MORPHOLOGY);
  assert.ok(trees.some((p) => treeStage(p) === 'adult'), 'some trees reach adult by 600s');
  for (const p of trees) {
    if (treeStage(p) === 'adult') {
      assert.ok(trunkNodeCount(p) >= adultNodeTarget(p), `${p.species} adult nodes`);
    }
  }
});

test('species morphology profiles differ measurably', () => {
  const shapes = new Set(Object.values(TREE_MORPHOLOGY).map((m) => m!.leafShape));
  assert.equal(shapes.size, 5);
  const spreads = Object.values(TREE_MORPHOLOGY).map((m) => m!.root.spreadDepthRatio);
  assert.ok(Math.max(...spreads) > Math.min(...spreads) * 2);
  const angles = Object.values(TREE_MORPHOLOGY).map((m) => m!.branchAngle);
  assert.ok(Math.max(...angles) - Math.min(...angles) > 0.6);
});

test('bark lightens green->sapling then darkens to adult; leaf max grows', () => {
  const engine = new TerrariumEngine('floodplain', 'bark');
  const oak = engine.plants.find((p) => p.species === 'oak')!;
  const seedlingL = barkLightness(oak, 0);
  const seedlingLeaf = leafMaxFor(oak);
  oak.maturity = 0.35;
  const saplingL = barkLightness(oak, 0);
  oak.maturity = 1;
  const adultL = barkLightness(oak, 0);
  assert.ok(saplingL > seedlingL, `sapling ${saplingL} > seedling ${seedlingL}`);
  assert.ok(adultL < saplingL, `adult ${adultL} < sapling ${saplingL}`);
  assert.ok(leafMaxFor(oak) > seedlingLeaf * 3, 'adult leaves much larger');
  // Tip greener/lighter than base at same maturity.
  oak.maturity = 0.8;
  assert.ok(barkLightness(oak, 1) > barkLightness(oak, 0));
});

test('soil bitmap: air fully transparent, no ghost after preset switch high->low', () => {
  const data = new Uint8ClampedArray(640 * 680 * 4);
  const terrace = new TerrariumEngine('terrace', 'pixels');
  let top = buildSoilPixels(terrace, 'natural', data, 0);
  const flood = new TerrariumEngine('floodplain', 'pixels');
  top = buildSoilPixels(flood, 'natural', data, top);
  // Every air cell must be RGBA 0,0,0,0 (no stale RGB ghost/fringe).
  for (let i = 0; i < flood.size; i++) {
    if (flood.material[i] === Material.Air) {
      assert.equal(data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2] + data[i * 4 + 3], 0, `air pixel ${i}`);
    } else {
      assert.equal(data[i * 4 + 3], 255, `soil pixel ${i} opaque`);
    }
  }
  // Floodplain surface row is uniform material across all columns.
  const surfRow = flood.surfaceY[0];
  for (let x = 0; x < 640; x++) {
    assert.equal(flood.material[surfRow * 640 + x], flood.material[surfRow * 640]);
    assert.equal(data[(surfRow * 640 + x) * 4 + 3], 255);
    assert.equal(data[((surfRow - 1) * 640 + x) * 4 + 3], 0);
  }
});

test('soil bitmap: cliff edge is sharp at the material boundary', () => {
  const engine = new TerrariumEngine('floodplain', 'cliff');
  // Carve a cliff: left half surface 40 rows lower.
  for (let x = 0; x < 320; x++) {
    for (let y = engine.surfaceY[x]; y < engine.surfaceY[x] + 40; y++) {
      engine.material[y * 640 + x] = Material.Air;
    }
  }
  engine.recomputeSurfaceHeights();
  const data = new Uint8ClampedArray(640 * 680 * 4);
  buildSoilPixels(engine, 'natural', data, 0);
  const y = engine.surfaceY[400]; // right plateau surface row
  assert.equal(data[(y * 640 + 319) * 4 + 3], 0, 'air beside cliff');
  assert.equal(data[(y * 640 + 320) * 4 + 3], 255, 'soil at cliff face');
});

test('deposition does not lift plant; stem elongates, adventitious roots form', () => {
  const engine = new TerrariumEngine('floodplain', 'burial');
  const willow = engine.plants.find((p) => p.species === 'willow')!;
  const baseY0 = willow.baseY;
  const roots0 = willow.roots.length;
  const stemLen0 = willow.nodes.reduce((a, n) => a + n.length, 0);
  // Deposit 5 units of sediment over the whole surface.
  for (let x = 0; x < engine.width; x++) {
    for (let k = 1; k <= 10; k++) {
      const y = engine.surfaceY[x] - k;
      if (y >= 0) engine.material[y * engine.width + x] = Material.Loam;
    }
  }
  engine.recomputeSurfaceHeights();
  engine.advanceFixedSteps(3600); // 60 sim-seconds buried
  assert.ok(willow.baseY > baseY0 - 5, 'crown not teleported to new surface');
  assert.ok(willow.baseY <= baseY0, 'crown only migrates up via adventitious rooting');
  assert.ok((willow.burialTimer ?? 0) > 10, `burial timer ${willow.burialTimer}`);
  const stemLen1 = willow.nodes.reduce((a, n) => a + n.length, 0);
  assert.ok(stemLen1 > stemLen0, 'stem elongated through sediment');
  // Root-shoot continuity: crown within epsilon of base.
  const crown = willow.roots[0];
  assert.ok(Math.hypot(crown.x - willow.baseX, crown.y - willow.baseY) < 0.5);
  engine.advanceFixedSteps(7200);
  assert.ok(willow.roots.length > roots0, 'adventitious roots after sustained burial');
});

test('bare sediment erodes faster than rooted/hyphal sediment', () => {
  const run = (bound: boolean) => {
    const engine = new TerrariumEngine('terrace', 'erosion-binding');
    engine.params.erosionStrength = 100;
    engine.params.rainfall = 100;
    if (bound) {
      engine.rootStabilization.fill(1);
      engine.myceliumField.fill(0.9);
    } else {
      engine.rootStabilization.fill(0);
      engine.myceliumField.fill(0);
    }
    engine.advanceFixedSteps(3600);
    return engine.ledger.fluxes['carbon.erosion'] ?? 0;
  };
  const bare = run(false);
  const bound = run(true);
  assert.ok(bare > bound, `bare loss ${bare} > bound loss ${bound}`);
});

import { faunaScale } from '../src/simulation/faunaRenderer';

test('fauna body size is constant in world units at all zooms', () => {
  for (const sx of [3.4, 15.3, 61.2]) {
    // world-unit size = screen size / sx must not depend on zoom
    assert.ok(Math.abs(faunaScale(sx) / sx - 1 / 3.4) < 1e-12);
  }
});

test('fauna do not accumulate in the bottom-right corner', () => {
  const engine = new TerrariumEngine('basin', 'fauna-dist');
  engine.advanceFixedSteps(18000);
  const groups = [
    engine.worms.map((w) => w.segments[0]),
    engine.flatworms.map((f) => f.segments[0]),
    engine.arthropods,
    engine.mammals,
  ];
  for (const group of groups) {
    if (group.length < 4) continue;
    const br = group.filter((p) => p.x > 240 && p.y > 255).length;
    assert.ok(br / group.length < 0.25, `bottom-right fraction ${br}/${group.length}`);
    const meanX = group.reduce((a, p) => a + p.x, 0) / group.length;
    assert.ok(meanX < 265, `mean x ${meanX}`);
  }
});
