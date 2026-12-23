import assert from 'node:assert/strict';
import test from 'node:test';
import { TerrariumEngine } from '../src/simulation/engine';
import {
  NITROGEN_SHARE,
  PHOSPHORUS_SHARE,
  decompositionPhFactor,
  fungalPhResponse,
  limitingNutrient,
  nitrogenAvailability,
  phResponse,
  phStress,
  phosphorusAvailability,
} from '../src/simulation/chemistry';
import { SPECIES_TRAITS } from '../src/simulation/constants';
import { decodeBytes, encodeBytes } from '../src/simulation/snapshot';

test('pH response: acidophiles and calcicoles sort by soil pH', () => {
  assert.ok(phResponse('pine', 5.0) > phResponse('pine', 8.0), 'pine prefers acid');
  assert.ok(phResponse('agave', 7.3) > phResponse('agave', 4.5), 'agave prefers alkaline');
  assert.ok(phResponse('pine', 4.5) > phResponse('agave', 4.5), 'acid soil favours pine over agave');
  assert.ok(phResponse('agave', 8.0) > phResponse('pine', 8.0), 'alkaline soil favours agave over pine');
  assert.ok(phStress('pine', 8.5) > phStress('pine', 5.0), 'stress rises away from optimum');
  assert.equal(phStress('oak', SPECIES_TRAITS.oak.phOptimum), 0, 'no stress at optimum');
});

test('nutrient availability vs pH: phosphorus peaks near neutral', () => {
  assert.ok(phosphorusAvailability(6.5) > phosphorusAvailability(4.5), 'P fixed in acid soil');
  assert.ok(phosphorusAvailability(6.5) > phosphorusAvailability(8.5), 'P fixed in alkaline soil');
  assert.ok(phosphorusAvailability(4.5) < nitrogenAvailability(4.5), 'P more pH-sensitive than N');
  assert.ok(decompositionPhFactor(6.8) > decompositionPhFactor(4.2), 'bacterial decomposition slows in acid');
  assert.ok(fungalPhResponse(5.0) > decompositionPhFactor(5.0) - 0.2, 'fungi stay active in acid soil');
});

test('Liebig limitation switches with relative N/P fill', () => {
  assert.equal(limitingNutrient(0.3, 0.9), 'nitrogen');
  assert.equal(limitingNutrient(0.9, 0.3), 'phosphorus');
  assert.equal(limitingNutrient(0.8, 0.85), 'balanced');
  assert.ok(Math.abs(NITROGEN_SHARE + PHOSPHORUS_SHARE - 1) < 1e-12);
});

test('drainage bites: outflow monotonic in drainageRate and ledger-accounted', () => {
  const dry = new TerrariumEngine('floodplain', 'drain-test');
  dry.params.drainageRate = 100;
  const sealed = new TerrariumEngine('floodplain', 'drain-test');
  sealed.params.drainageRate = 0;
  dry.advanceFixedSteps(3600);
  sealed.advanceFixedSteps(3600);
  const dryFlux = dry.ledger.fluxes['water.drainage'] ?? 0;
  const sealedFlux = sealed.ledger.fluxes['water.drainage'] ?? 0;
  assert.equal(sealedFlux, 0, 'no drainage outflow at rate 0');
  assert.ok(dryFlux > 1, `drainage outflow at rate 100 (${dryFlux.toFixed(1)})`);
  assert.ok(
    dry.budgetStorage().water < sealed.budgetStorage().water,
    'drained world stores less water',
  );
  // Dissolved nitrogen leaves with drainage; phosphorus barely does.
  const nOut = dry.ledger.fluxes['nitrogen.drainageLeaching'] ?? 0;
  const pOut = dry.ledger.fluxes['phosphorus.drainageLeaching'] ?? 0;
  assert.ok(nOut > pOut * 3, `N leaches with drainage far more than P (${nOut.toFixed(3)} vs ${pOut.toFixed(3)})`);
  const m = dry.computeMetrics();
  for (const resource of ['water', 'carbon', 'nitrogen', 'phosphorus', 'biomass'] as const) {
    assert.ok(m.budgets[resource].closureRelative < 1e-3, `${resource} budget closes`);
  }
});

test('legacy snapshot nutrients split 72:28 into N/P and keep simulating', () => {
  const engine = new TerrariumEngine('basin', 'legacy-np');
  engine.advanceFixedSteps(1200);
  const snap = JSON.parse(JSON.stringify(engine.serializeSnapshot())) as Record<string, any>;
  // Rebuild a pre-tranche-7 snapshot: combined nutrients field, legacy
  // plant/genet pools, legacy ledger accounts.
  const nBytes = decodeBytes(snap.fields.nitrogen, engine.size, 'nitrogen');
  const pBytes = decodeBytes(snap.fields.phosphorus, engine.size, 'phosphorus');
  const combined = new Uint8Array(engine.size);
  for (let i = 0; i < engine.size; i++) combined[i] = Math.min(255, nBytes[i] + pBytes[i]);
  snap.fields.nutrients = encodeBytes(combined);
  delete snap.fields.nitrogen;
  delete snap.fields.phosphorus;
  for (const plant of snap.entities.plants) {
    plant.nutrientBuffer = plant.nitrogenBuffer + plant.phosphorusBuffer;
    plant.nutrientStore = plant.nitrogenStore + plant.phosphorusStore;
    delete plant.nitrogenBuffer;
    delete plant.phosphorusBuffer;
    delete plant.nitrogenStore;
    delete plant.phosphorusStore;
    delete plant.stressPh;
    delete plant.rootPh;
    delete plant.limitingNutrient;
  }
  for (const genet of snap.entities.genets ?? []) {
    genet.nutrientPool = (genet.nitrogenPool ?? 0) + (genet.phosphorusPool ?? 0);
    delete genet.nitrogenPool;
    delete genet.phosphorusPool;
    delete genet.phOptimum;
  }
  if (snap.ledger) {
    for (const account of ['initial', 'inputs', 'outputs']) {
      snap.ledger[account].nutrients = snap.ledger[account].nitrogen + snap.ledger[account].phosphorus;
      delete snap.ledger[account].nitrogen;
      delete snap.ledger[account].phosphorus;
    }
  }
  const restored = new TerrariumEngine('empty', 'unrelated');
  restored.restoreSnapshot(JSON.stringify(snap));
  let nSum = 0;
  let pSum = 0;
  for (let i = 0; i < restored.size; i++) {
    nSum += restored.nitrogen[i];
    pSum += restored.phosphorus[i];
  }
  assert.ok(Math.abs(nSum / (nSum + pSum) - NITROGEN_SHARE) < 0.01, 'soil N share is 72%');
  assert.ok(restored.plants.every((p) => Number.isFinite(p.nitrogenBuffer) && Number.isFinite(p.phosphorusBuffer)));
  restored.advanceFixedSteps(1200);
  const m = restored.computeMetrics();
  assert.ok(m.budgets.nitrogen.closureRelative < 0.01, 'N budget closes after migration');
  assert.ok(m.budgets.phosphorus.closureRelative < 0.01, 'P budget closes after migration');
});

test('hypha segments are short, progress-gated and tapered by order', () => {
  const engine = new TerrariumEngine('floodplain', 'hypha-geometry');
  engine.advanceFixedSteps(10800); // 180 sim-seconds
  assert.ok(engine.hyphae.length > 300, `network established (${engine.hyphae.length})`);
  const lengths = engine.hyphae.map((h) => h.segLength ?? 0).filter((l) => l > 0);
  const mean = lengths.reduce((s, l) => s + l, 0) / lengths.length;
  const max = Math.max(...lengths);
  assert.ok(mean < 2.2, `mean segment length ${mean.toFixed(2)} cells (was 3.2-5.4)`);
  assert.ok(max < 3.4, `max segment length ${max.toFixed(2)} cells`);
  for (const h of engine.hyphae) {
    assert.ok((h.growProgress ?? 1) >= 0 && (h.growProgress ?? 1) <= 1, 'tip progress bounded');
  }
  const byOrder = new Map<number, number[]>();
  for (const h of engine.hyphae) {
    const order = h.order ?? 0;
    if (!byOrder.has(order)) byOrder.set(order, []);
    byOrder.get(order)!.push(h.thickness);
  }
  assert.ok(byOrder.size >= 3, `branching orders present (${[...byOrder.keys()].join(',')})`);
  const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  assert.ok(avg(byOrder.get(0)!) > avg(byOrder.get(2)!), 'cord hyphae thicker than fine laterals');
});

test('roots: multiple primaries, branching orders, species architecture', () => {
  const engine = new TerrariumEngine('floodplain', 'root-geometry');
  engine.advanceFixedSteps(18000); // 300 sim-seconds
  const trees = engine.plants.filter((p) => ['oak', 'birch', 'pine', 'willow', 'aspen'].includes(p.species));
  assert.ok(trees.length >= 5, 'trees present');
  const primaries = trees.map((p) => p.roots.filter((r) => r.depth <= 1 && (r.order ?? 0) === 0).length); // crown + primaries
  assert.ok(Math.max(...primaries) >= 5, `mature tree primaries ${primaries.join(',')}`);
  const orders = new Set(trees.flatMap((p) => p.roots.map((r) => r.order ?? 0)));
  assert.ok(orders.size >= 3, `root branching orders ${[...orders].join(',')}`);
  const thick0 = trees.flatMap((p) => p.roots.filter((r) => (r.order ?? 0) === 0).map((r) => r.thickness));
  const thick2 = trees.flatMap((p) => p.roots.filter((r) => (r.order ?? 0) >= 2).map((r) => r.thickness));
  const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  assert.ok(avg(thick0) > avg(thick2) * 1.5, 'structural roots taper to fine rootlets');
  assert.equal(SPECIES_TRAITS.pine.rootArchitecture, 'taproot');
  assert.equal(SPECIES_TRAITS.grass.rootArchitecture, 'fibrous');
  assert.equal(SPECIES_TRAITS.willow.rootArchitecture, 'shallow');
});
