import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fungalConductance,
  fungalNutrientPrice,
  TerrariumEngine,
} from '../src/simulation/engine';
import { Material } from '../src/simulation/types';

test('fungal transport conductance attenuates with distance and depth', () => {
  const near = fungalConductance(12, 10, 4, 0.8);
  const far = fungalConductance(12, 90, 4, 0.8);
  const deep = fungalConductance(12, 10, 24, 0.8);
  const fewLinks = fungalConductance(1, 10, 4, 0.8);
  assert.ok(near > far, 'distance attenuates transport');
  assert.ok(near > deep, 'network depth attenuates transport');
  assert.ok(near > fewLinks, 'more docked links conduct better');
  assert.equal(fungalConductance(0, 10, 4, 0.8), 0, 'no links, no transport');
  assert.ok(
    fungalConductance(12, 10, 4, 0.95) > fungalConductance(12, 10, 4, 0.2),
    'efficient genets transport better',
  );
});

test('nutrient price rises with scarcity and falls with nurse discount', () => {
  assert.ok(fungalNutrientPrice(0.05, 0.6, 0) > fungalNutrientPrice(0.95, 0.6, 0));
  assert.ok(fungalNutrientPrice(0.5, 0.6, 0.55) < fungalNutrientPrice(0.5, 0.6, 0));
  assert.ok(fungalNutrientPrice(0.5, 0.95, 0) < fungalNutrientPrice(0.5, 0.2, 0));
});

test('mycelium economy bites: fungi on beats fungi off, with paid trade', () => {
  // Aggregated over Basin + Old Growth: single-seed succession is chaotic
  // enough that the (positive) mean effect is the meaningful claim.
  const run = (preset: 'basin' | 'oldgrowth', activity: number) => {
    const engine = new TerrariumEngine(preset, 'fungal-economy');
    engine.params.myceliumActivity = activity;
    engine.advanceFixedSteps(18000); // 300 sim-seconds
    return engine;
  };
  const off = run('basin', 0);
  const on = run('basin', 74);
  const offOld = run('oldgrowth', 0);
  const onOld = run('oldgrowth', 74);
  const offMetrics = off.computeMetrics();
  const onMetrics = on.computeMetrics();
  const offBiomass = offMetrics.totalBiomass + offOld.computeMetrics().totalBiomass;
  const onBiomass = onMetrics.totalBiomass + onOld.computeMetrics().totalBiomass;

  assert.equal(offMetrics.hyphaCount, 0, 'switched-off network starves and regresses away');
  assert.ok(onMetrics.hyphaCount > 500, 'network established from spores persists');
  assert.ok(onMetrics.hyphaCount < 2600, 'network equilibrates below the hard cap');
  assert.ok(onMetrics.genetCount >= 3, 'multiple genets persist');
  assert.ok(
    onBiomass > offBiomass * 1.02,
    `fungi-on biomass ${onBiomass} should beat fungi-off ${offBiomass}`,
  );
  // Trade is real and accounted: plants pay carbon, fungi deliver.
  assert.ok((onMetrics.budgetFluxes['carbon.fungalTrade'] ?? 0) > 0.5);
  assert.ok((onMetrics.budgetFluxes['nitrogen.fungalDelivery'] ?? 0) > 0.5);
  assert.ok((onMetrics.budgetFluxes['carbon.fungalSaprotrophy'] ?? 0) > 0.5);
  assert.ok((onMetrics.budgetFluxes['carbon.fungalMaintenance'] ?? 0) > 0.5);
  assert.equal(offMetrics.budgetFluxes['carbon.fungalTrade'] ?? 0, 0);
  for (const resource of ['water', 'carbon', 'nitrogen', 'phosphorus', 'biomass'] as const) {
    assert.ok(
      onMetrics.budgets[resource].closureRelative < 0.001,
      `${resource} budget closes with fungal pools (${onMetrics.budgets[resource].closureRelative})`,
    );
  }
});

test('starved genets regress and return structural carbon to soil', () => {
  const engine = new TerrariumEngine('basin', 'fungal-starvation');
  engine.advanceFixedSteps(3600); // 60 sim-seconds: spores germinate, network establishes
  const initialHyphae = engine.hyphae.length;
  assert.ok(initialHyphae > 300, `network established from spores (${initialHyphae})`);
  for (const genet of engine.genets) genet.reserveCarbon = 0;
  engine.params.myceliumActivity = 0;
  engine.advanceFixedSteps(3600); // 60 sim-seconds
  assert.ok(
    engine.hyphae.length < initialHyphae * 0.55,
    `hyphae regress under starvation (${initialHyphae} -> ${engine.hyphae.length})`,
  );
  const metrics = engine.computeMetrics();
  assert.ok((metrics.budgetFluxes['carbon.fungalRegression'] ?? 0) > 0);
  assert.ok(metrics.genets.every((g) => g.hyphaeRegressed > 0));
  assert.ok(metrics.budgets.carbon.closureRelative < 0.001);
});

test('excavation severs hyphae with accounted carbon export', () => {
  const engine = new TerrariumEngine('basin', 'sever-check');
  engine.advanceFixedSteps(3600); // let spores germinate and network establish
  const before = engine.hyphae.length;
  const target = engine.hyphae[Math.floor(engine.hyphae.length / 2)];
  engine.applyBrush('excavate', target.x, target.y, 'oak', true);
  assert.ok(engine.hyphae.length < before, 'hyphae in the dug volume are severed');
  const metrics = engine.computeMetrics();
  assert.ok((metrics.budgetFluxes['carbon.brushExcavate'] ?? 0) > 0);
  assert.ok(metrics.budgets.carbon.closureRelative < 0.001);
});

test('genets compete territorially and never anastomose across genets', () => {
  const engine = new TerrariumEngine('empty', 'genet-competition');
  for (let x = 110; x < 210; x++) {
    for (let y = engine.surfaceY[x]; y < engine.surfaceY[x] + 34; y++) {
      const i = engine.idx(x, y);
      engine.material[i] = Material.Loam;
      engine.moisture[i] = 0.68;
      engine.organic[i] = 0.72;
      engine.nitrogen[i] = 0.6;
    }
  }
  engine.recomputeSurfaceHeights();
  engine.params.rainfall = 0;
  engine.params.sedimentFlux = 0;
  engine.resetLedger();
  engine.spawnMyceliumColony(148, engine.surfaceY[148] + 8, 30);
  engine.spawnMyceliumColony(166, engine.surfaceY[166] + 8, 30);
  assert.equal(engine.genets.length, 2);
  const [strong, weak] = engine.genets;
  strong.aggressiveness = 1;
  strong.saprotrophy = 0.95;
  strong.reserveCarbon = 2.5;
  weak.aggressiveness = 0;
  weak.saprotrophy = 0.1;
  weak.reserveCarbon = 0.05;
  engine.advanceFixedSteps(7200); // 120 sim-seconds

  for (const h of engine.hyphae) {
    if (h.anastomosisTargetId !== null) {
      const target = engine.hyphaMap.get(h.anastomosisTargetId);
      assert.ok(target, 'anastomosis target exists');
      assert.equal(target.colonyId, h.colonyId, 'fusion only within a genet');
    }
  }
  const territory = (id: number) => {
    let cells = 0;
    for (let i = 0; i < engine.size; i++) if (engine.myceliumOwnerField[i] === id) cells++;
    return cells;
  };
  assert.ok(territory(strong.id) > 0, 'strong genet holds territory');
  assert.ok(
    strong.nodeCount > weak.nodeCount,
    `strong genet (${strong.nodeCount}) outcompetes weak (${weak.nodeCount})`,
  );
  assert.ok(engine.computeMetrics().budgets.carbon.closureRelative < 0.001);
});

test('seedlings receive nurse subsidy while mature hosts pay', () => {
  const engine = new TerrariumEngine('oldgrowth', 'nurse-effect');
  engine.advanceFixedSteps(7200); // 120 sim-seconds
  const seedlings = engine.plants.filter((p) => p.maturity < 0.35);
  const mature = engine.plants.filter((p) => p.maturity >= 0.35);
  assert.ok(seedlings.length > 0 && mature.length > 0);
  assert.ok(
    seedlings.reduce((s, p) => s + p.fungalNitrogenReceived + p.fungalPhosphorusReceived, 0) > 0,
    'seedlings receive fungal nutrients',
  );
  assert.ok(
    engine.plants.reduce((s, p) => s + p.fungalCarbonReceived, 0) > 0,
    'network subsidises carbon to young/stressed plants',
  );
  assert.ok(
    mature.reduce((s, p) => s + p.fungalCarbonPaid, 0) > 0,
    'mature hosts pay carbon into the network',
  );
  assert.ok(engine.plants.some((p) => p.fungalSupport > 0.1), 'earned support is recorded');
});

test('fruiting is gated on genet reserve surplus', () => {
  const engine = new TerrariumEngine('oldgrowth', 'fruiting-gate');
  const initialMushrooms = engine.mushrooms.length;
  for (const genet of engine.genets) {
    genet.reserveCarbon = 0;
    genet.starvation = 1;
  }
  engine.params.fruitingRate = 100;
  engine.params.myceliumActivity = 100;
  engine.advanceFixedSteps(1800);
  assert.ok(
    engine.mushrooms.length <= initialMushrooms,
    'starved genets do not fruit',
  );
});

test('genets survive clone and snapshot; pre-genet snapshots migrate', () => {
  const engine = new TerrariumEngine('basin', 'genet-persistence');
  engine.advanceFixedSteps(1200);
  const clone = engine.clone();
  assert.deepEqual(clone.genets, engine.genets);
  clone.advanceFixedSteps(600);
  engine.advanceFixedSteps(600);
  assert.deepEqual(clone.genets, engine.genets, 'clone stays bit-identical');
  assert.equal(clone.hyphae.length, engine.hyphae.length);

  const snapshot = engine.serializeSnapshot();
  const restored = new TerrariumEngine('empty', 'unrelated');
  restored.restoreSnapshot(JSON.stringify(snapshot));
  assert.equal(restored.genets.length, engine.genets.length);
  assert.ok(Math.abs(restored.computeMetrics().fungalReserve - engine.computeMetrics().fungalReserve) < 0.05);

  // Simulate a snapshot from before genets existed.
  const old = JSON.parse(JSON.stringify(snapshot)) as Record<string, unknown>;
  const entities = old.entities as Record<string, unknown>;
  delete entities.genets;
  const migrated = new TerrariumEngine('empty', 'also-unrelated');
  migrated.restoreSnapshot(JSON.stringify(old));
  assert.ok(migrated.genets.length > 0, 'genets synthesised per colony');
  assert.ok(migrated.genets.every((g) => g.nodeCount > 0 && Number.isFinite(g.reserveCarbon)));
  migrated.advanceFixedSteps(600);
  const metrics = migrated.computeMetrics();
  for (const resource of ['water', 'carbon', 'nitrogen', 'phosphorus', 'biomass'] as const) {
    assert.ok(metrics.budgets[resource].closureRelative < 0.001, `${resource} closure after migration`);
  }
});
