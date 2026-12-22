import assert from 'node:assert/strict';
import test from 'node:test';
import { TerrariumEngine } from '../src/simulation/engine';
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
    mix(engine.nutrients[i]);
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
      engine.nutrients,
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
  assert.ok(json.length < 3_000_000, `snapshot unexpectedly large: ${json.length} bytes`);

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
  assert.ok(oak.scale < 1.0, `oak scale ${oak.scale} should be below the old ~1.24`);
  assert.ok(grass.scale < oak.scale, 'grass should be smaller than oak');
  assert.ok(basin.worms.every((w) => w.thickness < 1.4), 'worms should be thinner than before');
  assert.ok(basin.arthropods.every((a) => a.size < 0.8), 'arthropods should be smaller than before');
  assert.ok(basin.mushrooms.every((m) => m.capRadius < 3.2), 'mushroom caps should be smaller');
  void engine;
});
