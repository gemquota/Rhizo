/**
 * Snapshot serialise/restore and metrics computation.
 *
 * Extracted from engine.ts in tranche 5 (performance/architecture).
 * Functions take the engine as their first argument (the fauna.ts
 * pattern); TerrariumEngine keeps thin delegating methods with the
 * original names/visibility. No behaviour change: bodies are the
 * original method bodies with `this.` rewritten to `engine.`.
 */
import type { TerrariumEngine } from './engine';
import { clamp, hash2D, HYPHA_CARBON, SPECIES_TRAITS } from './constants';
import { COLUMN_WIDTH, Material, PlantSpecies, DEFAULT_PARAMS, RainDrop, SplashParticle, SporeParticle, HyphaNode, HyphaPulse, FungalGenet, Mushroom, Plant, Earthworm, WormCocoon, Flatworm, Springtail, Snail, Slug, Arthropod, Mammal, WombatScat, Frog, Robin, FaunaBrushId, PondCritter, Pollinator, BudgetLedgerState, SimMetrics } from './types';
import { SNAPSHOT_VERSION, SNAPSHOT_KIND, WorldSnapshot, SnapshotError, encodeBytes, decodeBytes, quantise01, dequantise01, quantisePh, dequantisePh, parseSnapshot } from './snapshot';
import { createRngStreams, rngStreamStates, restoreRngStreams, normaliseSeed } from './rng';
import { plantScaleFor } from './scale';
import { createGenet } from './mycelium';
import { NITROGEN_SHARE, PHOSPHORUS_SHARE } from './chemistry';
import { updateLightField } from './light';

// ---------------- SNAPSHOT SAVE / LOAD ----------------

/** Serialise the full world to a versioned, JSON-safe snapshot. */
export function serializeSnapshot(engine: TerrariumEngine): WorldSnapshot {
  const round = (arr: Float32Array) => Array.from(arr, (v) => Math.round(v * 1000) / 1000);
  return {
    kind: SNAPSHOT_KIND,
    version: SNAPSHOT_VERSION,
    savedAt: new Date().toISOString(),
    seed: engine.seed,
    preset: engine.preset,
    params: { ...engine.params },
    simTime: engine.simTime,
    strataClock: engine.strataClock,
    rngStates: rngStreamStates(engine.rng),
    counters: {
      nextHyphaId: engine.nextHyphaId,
      nextColonyId: engine.nextColonyId,
      nextMushroomId: engine.nextMushroomId,
      nextPlantId: engine.nextPlantId,
      nextFaunaId: engine.nextFaunaId,
      initialSolidCells: engine.initialSolidCells,
      solidCells: engine.solidCells,
    },
    timers: {
      sedAccumulator: engine.sedAccumulator,
      rainAccumulator: engine.rainAccumulator,
      hydroTimer: engine.hydroTimer,
      bioTimer: engine.bioTimer,
      plantTimer: engine.plantTimer,
      mycoTimer: engine.mycoTimer,
      fungalEconomyTimer: engine.fungalEconomyTimer,
      fungalSampleOffset: engine.fungalSampleOffset,
      faunaTimer: engine.faunaTimer,
      seedRainTimer: engine.seedRainTimer,
      windPhase: engine.windPhase,
      hydroRowCursor: engine.hydroRowCursor,
    },
    activeFaunaBrush: engine.activeFaunaBrush,
    ledger: JSON.parse(JSON.stringify(engine.ledger)) as BudgetLedgerState,
    width: engine.width,
    height: engine.height,
    fields: {
      material: encodeBytes(engine.material),
      moisture: encodeBytes(quantise01(engine.moisture)),
      organic: encodeBytes(quantise01(engine.organic)),
      nitrogen: encodeBytes(quantise01(engine.nitrogen)),
      phosphorus: encodeBytes(quantise01(engine.phosphorus)),
      compaction: encodeBytes(quantise01(engine.compaction)),
      ph: encodeBytes(quantisePh(engine.phField)),
      oxygen: encodeBytes(quantise01(engine.oxygenField)),
      mycelium: encodeBytes(quantise01(engine.myceliumField)),
      burrow: encodeBytes(quantise01(engine.burrowField)),
      strata: encodeBytes(quantise01(engine.strataLayer)),
    },
    surfaceWater: round(engine.surfaceWater),
    rootStabilization: round(engine.rootStabilization),
    // Deep-copied with floats rounded to 4dp: keeps the snapshot detached
    // from live entities and roughly halves the JSON size.
    entities: JSON.parse(
      JSON.stringify(
        {
          rain: engine.rain as unknown[],
      splashes: engine.splashes as unknown[],
      spores: engine.spores as unknown[],
      hyphae: engine.hyphae as unknown[],
      genets: engine.genets as unknown[],
      pulses: engine.pulses as unknown[],
      mushrooms: engine.mushrooms as unknown[],
      plants: engine.plants as unknown[],
      worms: engine.worms as unknown[],
      wormCocoons: engine.wormCocoons as unknown[],
      flatworms: engine.flatworms as unknown[],
      springtails: engine.springtails as unknown[],
      slugs: engine.slugs as unknown[],
      snails: engine.snails as unknown[],
      arthropods: engine.arthropods as unknown[],
      mammals: engine.mammals as unknown[],
      wombatScats: engine.wombatScats as unknown[],
      frogs: engine.frogs as unknown[],
      robins: engine.robins as unknown[],
      pondCritters: engine.pondCritters as unknown[],
          pollinators: engine.pollinators as unknown[],
        },
        (_key, value: unknown) =>
          typeof value === 'number' && !Number.isInteger(value)
            ? Math.round(value * 10000) / 10000
            : value,
      ),
    ) as Record<string, unknown[]>,
  };
}

/**
 * Restore a snapshot produced by serializeSnapshot(). Validates everything
 * before mutating the world, so corrupt/incompatible data leaves the
 * current world untouched. Throws SnapshotError on bad input.
 */
export function restoreSnapshot(engine: TerrariumEngine, input: string | unknown): WorldSnapshot {
  const snap = parseSnapshot(input);
  // v1-v3 snapshots carry the 320x340 grid; v4 the 640x680 grid.
  // Legacy fields are upsampled 2x2 (each old cell becomes four
  // identical quarter-area cells, preserving concentrations and
  // budget mass). Entities are world-unit coordinates in all
  // versions and restore unchanged.
  const legacyGrid = snap.width === engine.worldWidth && snap.height === engine.worldHeight;
  if (!legacyGrid && (snap.width !== engine.width || snap.height !== engine.height)) {
    throw new SnapshotError(
      `Snapshot world is ${snap.width}x${snap.height}, this build is ${engine.width}x${engine.height}`,
    );
  }
  const size = snap.width * snap.height;
  const upsample = (bytes: Uint8Array): Uint8Array => {
    if (!legacyGrid) return bytes;
    const out = new Uint8Array(engine.size);
    const sw = snap.width;
    for (let y = 0; y < snap.height; y++) {
      for (let x = 0; x < sw; x++) {
        const v = bytes[y * sw + x];
        const o = (y * 2) * engine.width + x * 2;
        out[o] = v;
        out[o + 1] = v;
        out[o + engine.width] = v;
        out[o + engine.width + 1] = v;
      }
    }
    return out;
  };
  // Decode/validate all fields first.
  const material = decodeBytes(snap.fields.material, size, 'material');
  const moisture = decodeBytes(snap.fields.moisture, size, 'moisture');
  const organic = decodeBytes(snap.fields.organic, size, 'organic');
  const nitrogenField = snap.fields.nitrogen ? decodeBytes(snap.fields.nitrogen, size, 'nitrogen') : null;
  const phosphorusField = snap.fields.phosphorus ? decodeBytes(snap.fields.phosphorus, size, 'phosphorus') : null;
  const legacyNutrients = !nitrogenField && snap.fields.nutrients
    ? decodeBytes(snap.fields.nutrients, size, 'nutrients')
    : null;
  if (!legacyNutrients && (!nitrogenField || !phosphorusField)) {
    throw new SnapshotError('Snapshot field "nitrogen"/"phosphorus" is missing');
  }
  const compaction = decodeBytes(snap.fields.compaction, size, 'compaction');
  const ph = decodeBytes(snap.fields.ph, size, 'ph');
  const oxygen = decodeBytes(snap.fields.oxygen, size, 'oxygen');
  const mycelium = decodeBytes(snap.fields.mycelium, size, 'mycelium');
  const burrow = decodeBytes(snap.fields.burrow, size, 'burrow');
  const strata = decodeBytes(snap.fields.strata, size, 'strata');
  const grain = snap.fields.grain ? decodeBytes(snap.fields.grain, size, 'grain') : null;
  if (snap.surfaceWater.length !== snap.width || snap.rootStabilization.length !== snap.width) {
    throw new SnapshotError('Snapshot surface data has the wrong width');
  }
  for (const value of [...snap.surfaceWater, ...snap.rootStabilization]) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new SnapshotError('Snapshot surface data contains a non-finite value');
    }
  }
  const entityKeys = [
    'rain', 'splashes', 'spores', 'hyphae', 'pulses', 'mushrooms', 'plants',
    'worms', 'wormCocoons', 'flatworms', 'springtails', 'slugs', 'snails',
    'arthropods', 'mammals', 'wombatScats', 'frogs', 'robins', 'pondCritters',
    'pollinators',
  ] as const;
  for (const key of entityKeys) {
    if (!Array.isArray(snap.entities[key])) {
      throw new SnapshotError(`Snapshot is missing entity list "${key}"`);
    }
  }
  // Validate RNG states without applying them yet.
  const probeStreams = createRngStreams(snap.seed, snap.preset);
  restoreRngStreams(probeStreams, snap.rngStates);

  // Everything validated: apply.
  engine.seed = normaliseSeed(snap.seed);
  engine.preset = snap.preset;
  engine.rng = probeStreams;
  engine.params = { ...DEFAULT_PARAMS, ...snap.params };
  engine.simTime = snap.simTime;
  engine.strataClock = snap.strataClock;
  engine.accumulator = 0;
  engine.material.set(upsample(material));
  dequantise01(upsample(moisture), engine.moisture);
  dequantise01(upsample(organic), engine.organic);
  if (nitrogenField && phosphorusField) {
    dequantise01(upsample(nitrogenField), engine.nitrogen);
    dequantise01(upsample(phosphorusField), engine.phosphorus);
  } else if (legacyNutrients) {
    // Pre-tranche-7 snapshot: split the combined nutrient field into
    // nitrogen/phosphorus at the documented 72:28 tissue ratio.
    const upsampled = upsample(legacyNutrients);
    for (let i = 0; i < engine.size; i++) {
      const total = upsampled[i] / 255;
      engine.nitrogen[i] = total * NITROGEN_SHARE;
      engine.phosphorus[i] = total * PHOSPHORUS_SHARE;
    }
  }
  dequantise01(upsample(compaction), engine.compaction);
  dequantisePh(upsample(ph), engine.phField);
  dequantise01(upsample(oxygen), engine.oxygenField);
  dequantise01(upsample(mycelium), engine.myceliumField);
  engine.myceliumActiveMark.fill(0);
  engine.myceliumActiveCount = 0;
  for (let i = 0; i < engine.size; i++) {
    if (engine.myceliumField[i] !== 0) {
      engine.myceliumActiveMark[i] = 1;
      engine.myceliumActiveCells[engine.myceliumActiveCount++] = i;
    }
  }
  dequantise01(upsample(burrow), engine.burrowField);
  dequantise01(upsample(strata), engine.strataLayer);
  if (grain) {
    dequantise01(upsample(grain), engine.grainSeed);
  } else {
    for (let i = 0; i < engine.size; i++) {
      const x = i % engine.width;
      const y = (i / engine.width) | 0;
      engine.grainSeed[i] = hash2D(x * 0.5 * 1.31, y * 0.5 * 1.73);
    }
  }
  if (legacyGrid) {
    // Per-column depth/fraction duplicated into both half-columns.
    for (let x = 0; x < snap.width; x++) {
      engine.surfaceWater[x * 2] = snap.surfaceWater[x];
      engine.surfaceWater[x * 2 + 1] = snap.surfaceWater[x];
      engine.rootStabilization[x * 2] = snap.rootStabilization[x];
      engine.rootStabilization[x * 2 + 1] = snap.rootStabilization[x];
    }
  } else {
    engine.surfaceWater.set(snap.surfaceWater);
    engine.rootStabilization.set(snap.rootStabilization);
  }
  engine.recomputeSurfaceHeights();

  const e = snap.entities;
  engine.rain = e.rain as RainDrop[];
  engine.splashes = e.splashes as SplashParticle[];
  engine.spores = e.spores as SporeParticle[];
  engine.hyphae = e.hyphae as HyphaNode[];
  engine.genets = Array.isArray(e.genets) ? (e.genets as FungalGenet[]) : [];
  engine.pulses = e.pulses as HyphaPulse[];
  engine.mushrooms = e.mushrooms as Mushroom[];
  engine.plants = e.plants as Plant[];
  engine.worms = e.worms as Earthworm[];
  engine.wormCocoons = e.wormCocoons as WormCocoon[];
  engine.flatworms = e.flatworms as Flatworm[];
  engine.springtails = e.springtails as Springtail[];
  engine.slugs = e.slugs as Slug[];
  engine.snails = e.snails as Snail[];
  engine.arthropods = e.arthropods as Arthropod[];
  engine.mammals = e.mammals as Mammal[];
  engine.wombatScats = e.wombatScats as WombatScat[];
  engine.frogs = e.frogs as Frog[];
  engine.robins = e.robins as Robin[];
  engine.pondCritters = e.pondCritters as PondCritter[];
  engine.pollinators = e.pollinators as Pollinator[];

  // Migrate plants from older snapshots that lack budget/mortality fields.
  for (const plant of engine.plants) {
    const traits = SPECIES_TRAITS[plant.species] ?? SPECIES_TRAITS.grass;
    const individual = plant.scale / plantScaleFor(plant.species);
    if (!Number.isFinite(plant.biomass)) {
      const frac = 0.03 + 0.97 * Math.pow(clamp(plant.maturity ?? 0, 0, 1), 1.15);
      plant.biomass = traits.biomass * individual * individual * frac;
    }
    // Legacy combined nutrient pools split 72:28 into N/P.
    const legacyPlant = plant as unknown as Record<string, unknown>;
    const legacyBuffer = typeof legacyPlant.nutrientBuffer === 'number' ? legacyPlant.nutrientBuffer : null;
    const legacyStore = typeof legacyPlant.nutrientStore === 'number' ? legacyPlant.nutrientStore : null;
    if (!Number.isFinite(plant.nitrogenBuffer)) plant.nitrogenBuffer = (legacyBuffer ?? 0.6) * NITROGEN_SHARE;
    if (!Number.isFinite(plant.phosphorusBuffer)) plant.phosphorusBuffer = (legacyBuffer ?? 0.6) * PHOSPHORUS_SHARE;
    if (!Number.isFinite(plant.nitrogenStore)) plant.nitrogenStore = (legacyStore ?? plant.biomass * 0.035) * NITROGEN_SHARE;
    if (!Number.isFinite(plant.phosphorusStore)) plant.phosphorusStore = (legacyStore ?? plant.biomass * 0.035) * PHOSPHORUS_SHARE;
    delete legacyPlant.nutrientBuffer;
    delete legacyPlant.nutrientStore;
    if (!Number.isFinite(plant.lifespan)) plant.lifespan = traits.lifespan;
    if (!Number.isFinite(plant.health)) plant.health = 0.92;
    plant.stress = Number.isFinite(plant.stress) ? plant.stress : 0;
    plant.stressWater = Number.isFinite(plant.stressWater) ? plant.stressWater : 0;
    plant.stressWaterlogging = Number.isFinite(plant.stressWaterlogging) ? plant.stressWaterlogging : 0;
    plant.stressNutrient = Number.isFinite(plant.stressNutrient) ? plant.stressNutrient : 0;
    plant.stressLight = Number.isFinite(plant.stressLight) ? plant.stressLight : 0;
    plant.stressAge = Number.isFinite(plant.stressAge) ? plant.stressAge : 0;
    if (!plant.stressExposure || typeof plant.stressExposure !== 'object') {
      plant.stressExposure = { drought: 0, waterlogging: 0, starvation: 0, senescence: 0, shade: 0, ph: 0, burial: 0 };
    } else {
      if (!Number.isFinite(plant.stressExposure.waterlogging)) plant.stressExposure.waterlogging = 0;
      if (!Number.isFinite(plant.stressExposure.shade)) plant.stressExposure.shade = 0;
      if (!Number.isFinite(plant.stressExposure.ph)) plant.stressExposure.ph = 0;
    }
    plant.interceptedLight = Number.isFinite(plant.interceptedLight) ? plant.interceptedLight : 0;
    plant.canopyHeight = Number.isFinite(plant.canopyHeight) ? plant.canopyHeight : 0;
    plant.nutrientTarget = Number.isFinite(plant.nutrientTarget) ? plant.nutrientTarget : 0.75;
    plant.fungalSupport = Number.isFinite(plant.fungalSupport) ? plant.fungalSupport : 0;
    plant.fungalCarbonPaid = Number.isFinite(plant.fungalCarbonPaid) ? plant.fungalCarbonPaid : 0;
    plant.fungalCarbonReceived = Number.isFinite(plant.fungalCarbonReceived) ? plant.fungalCarbonReceived : 0;
    plant.fungalNitrogenReceived = Number.isFinite(plant.fungalNitrogenReceived) ? plant.fungalNitrogenReceived : 0;
    plant.fungalPhosphorusReceived = Number.isFinite(plant.fungalPhosphorusReceived) ? plant.fungalPhosphorusReceived : 0;
    plant.stressPh = Number.isFinite(plant.stressPh) ? plant.stressPh : 0;
    plant.rootPh = Number.isFinite(plant.rootPh) ? plant.rootPh : 6.4;
    plant.limitingNutrient = plant.limitingNutrient ?? 'balanced';
    for (const root of plant.roots ?? []) {
      if (!Number.isFinite(root.growProgress)) root.growProgress = 1;
      if (!Number.isFinite(root.order)) root.order = 0;
    }
    plant.fungalWaterReceived = Number.isFinite(plant.fungalWaterReceived) ? plant.fungalWaterReceived : 0;
  }

  // Migrate snapshots taken before fungal genets existed: synthesise a
  // genet per hyphal colony with defaulted pools. Their storage is
  // captured by the fresh/migrated ledger handling below (v1) or, for
  // a v2 snapshot without genets, by resetting the ledger after restore
  // if synthesis added storage the saved ledger never knew about.
  let synthesisedGenets = false;
  if (engine.genets.length === 0 && engine.hyphae.length > 0) {
    synthesisedGenets = true;
    const colonyIds = [...new Set(engine.hyphae.map((h) => h.colonyId))];
    for (const colonyId of colonyIds) {
      const nodes = engine.hyphae.filter((h) => h.colonyId === colonyId);
      const cx = nodes.reduce((sum, h) => sum + h.x, 0) / nodes.length;
      const cy = nodes.reduce((sum, h) => sum + h.y, 0) / nodes.length;
      const genet = createGenet(engine, colonyId, cx, cy, 16);
      genet.nodeCount = nodes.length;
      genet.biomass = nodes.length * HYPHA_CARBON;
      genet.reserveCarbon = 0.6 + nodes.length * 0.0012;
    }
  } else {
    // Default any fields added after a genet snapshot was taken.
    for (const genet of engine.genets) {
      // Pre-spore snapshots: a genet with hyphae was established; one
      // without is treated as a dormant spore at the world centre.
      if (!genet.stage) genet.stage = genet.nodeCount > 0 ? 'established' : 'dormant';
      genet.sporeX = Number.isFinite(genet.sporeX) ? genet.sporeX : engine.worldWidth / 2;
      genet.sporeY = Number.isFinite(genet.sporeY)
        ? genet.sporeY
        : engine.surfaceAt(engine.worldWidth / 2) + 4;
      genet.germination = Number.isFinite(genet.germination)
        ? genet.germination
        : genet.stage === 'established'
          ? 1
          : 0.35;
      genet.reserveCarbon = Number.isFinite(genet.reserveCarbon) ? genet.reserveCarbon : 0.5;
      const legacyGenet = genet as unknown as Record<string, unknown>;
      const legacyPool = typeof legacyGenet.nutrientPool === 'number' ? legacyGenet.nutrientPool : 0;
      genet.nitrogenPool = Number.isFinite(genet.nitrogenPool) ? genet.nitrogenPool : legacyPool * NITROGEN_SHARE;
      genet.phosphorusPool = Number.isFinite(genet.phosphorusPool) ? genet.phosphorusPool : legacyPool * PHOSPHORUS_SHARE;
      delete legacyGenet.nutrientPool;
      genet.phOptimum = Number.isFinite(genet.phOptimum) ? genet.phOptimum : 5.6;
      const legacyDelivered = typeof legacyGenet.nutrientsDelivered === 'number' ? legacyGenet.nutrientsDelivered : 0;
      genet.nitrogenDelivered = Number.isFinite(genet.nitrogenDelivered) ? genet.nitrogenDelivered : legacyDelivered * NITROGEN_SHARE;
      genet.phosphorusDelivered = Number.isFinite(genet.phosphorusDelivered) ? genet.phosphorusDelivered : legacyDelivered * PHOSPHORUS_SHARE;
      delete legacyGenet.nutrientsDelivered;
      genet.waterPool = Number.isFinite(genet.waterPool) ? genet.waterPool : 0;
      genet.biomass = Number.isFinite(genet.biomass) ? genet.biomass : genet.nodeCount * HYPHA_CARBON;
      genet.starvation = Number.isFinite(genet.starvation) ? genet.starvation : 0;
      for (const key of [
        'carbonReceived', 'carbonSubsidised', 'waterDelivered',
        'saprotrophicCarbon', 'maintenancePaid', 'hyphaeGrown', 'hyphaeRegressed',
        'mushroomsFruited', 'nodeCount', 'tipCount', 'dockedLinks', 'linkedPlants',
      ] as const) {
        if (!Number.isFinite(genet[key])) genet[key] = 0;
      }
    }
  }
  // Rebuild territory ownership from restored hyphae (not persisted).
  engine.myceliumOwnerField.fill(0);
  engine.myceliumOwnerStrength.fill(0);
  for (const h of engine.hyphae) {
    const ci = engine.cellIndexAt(h.x, h.y);
    engine.myceliumOwnerField[ci] = h.colonyId;
    engine.myceliumOwnerStrength[ci] = Math.max(engine.myceliumOwnerStrength[ci], 0.36);
  }

  for (const h of engine.hyphae) {
    if (!Number.isFinite(h.growProgress)) h.growProgress = 1;
    if (!Number.isFinite(h.order)) h.order = 0;
  }
  for (const sp of engine.splashes) {
    if (sp.mineral !== undefined && sp.mineralN === undefined) {
      sp.mineralN = sp.mineral * NITROGEN_SHARE;
      sp.mineralP = sp.mineral * PHOSPHORUS_SHARE;
      delete sp.mineral;
    }
  }
  engine.hyphaMap.clear();
  engine.hyphaChildren.clear();
  engine.dockedHyphaCount = 0;
  for (const h of engine.hyphae) {
    if (h.dockedPlantId !== null) engine.dockedHyphaCount++;
    engine.hyphaMap.set(h.id, h);
    if (h.parentId !== null) {
      let arr = engine.hyphaChildren.get(h.parentId);
      if (!arr) {
        arr = [];
        engine.hyphaChildren.set(h.parentId, arr);
      }
      arr.push(h.id);
    }
  }

  engine.nextHyphaId = snap.counters.nextHyphaId;
  engine.nextColonyId = snap.counters.nextColonyId;
  engine.nextMushroomId = snap.counters.nextMushroomId;
  engine.nextPlantId = snap.counters.nextPlantId;
  engine.nextFaunaId = snap.counters.nextFaunaId;
  engine.initialSolidCells = snap.counters.initialSolidCells * (legacyGrid ? 4 : 1);
  engine.solidCells = snap.counters.solidCells * (legacyGrid ? 4 : 1);
  engine.sedAccumulator = snap.timers.sedAccumulator;
  engine.rainAccumulator = snap.timers.rainAccumulator;
  engine.hydroTimer = snap.timers.hydroTimer;
  engine.bioTimer = snap.timers.bioTimer;
  engine.plantTimer = snap.timers.plantTimer;
  engine.mycoTimer = snap.timers.mycoTimer;
  engine.fungalEconomyTimer = snap.timers.fungalEconomyTimer ?? 0;
  engine.fungalSampleOffset = snap.timers.fungalSampleOffset ?? 0;
  engine.faunaTimer = snap.timers.faunaTimer;
  engine.seedRainTimer = snap.timers.seedRainTimer;
  engine.windPhase = snap.timers.windPhase;
  engine.hydroRowCursor = snap.timers.hydroRowCursor;
  engine.activeFaunaBrush = snap.activeFaunaBrush as FaunaBrushId;
  if (snap.ledger && !synthesisedGenets) {
    engine.ledger = JSON.parse(JSON.stringify(snap.ledger)) as BudgetLedgerState;
    // Legacy ledger: split the combined nutrients account 72:28.
    const legacyLedger = engine.ledger as unknown as {
      initial: Record<string, number>; inputs: Record<string, number>;
      outputs: Record<string, number>; fluxes: Record<string, number>;
    };
    for (const section of ['initial', 'inputs', 'outputs'] as const) {
      const rec = legacyLedger[section];
      if (typeof rec.nutrients === 'number') {
        rec.nitrogen = (rec.nitrogen ?? 0) + rec.nutrients * NITROGEN_SHARE;
        rec.phosphorus = (rec.phosphorus ?? 0) + rec.nutrients * PHOSPHORUS_SHARE;
        delete rec.nutrients;
      }
      rec.nitrogen = Number.isFinite(rec.nitrogen) ? rec.nitrogen : 0;
      rec.phosphorus = Number.isFinite(rec.phosphorus) ? rec.phosphorus : 0;
    }
    for (const key of Object.keys(legacyLedger.fluxes)) {
      if (key.startsWith('nutrients.')) {
        const name = key.slice('nutrients.'.length);
        legacyLedger.fluxes[`nitrogen.${name}`] =
          (legacyLedger.fluxes[`nitrogen.${name}`] ?? 0) + legacyLedger.fluxes[key] * NITROGEN_SHARE;
        legacyLedger.fluxes[`phosphorus.${name}`] =
          (legacyLedger.fluxes[`phosphorus.${name}`] ?? 0) + legacyLedger.fluxes[key] * PHOSPHORUS_SHARE;
        delete legacyLedger.fluxes[key];
      }
    }
    // Death-cause keys added after a snapshot was taken default to 0.
    const deaths = engine.ledger.plantDeathsByCause;
    deaths.drought = Number.isFinite(deaths.drought) ? deaths.drought : 0;
    deaths.waterlogging = Number.isFinite(deaths.waterlogging) ? deaths.waterlogging : 0;
    deaths.starvation = Number.isFinite(deaths.starvation) ? deaths.starvation : 0;
    deaths.senescence = Number.isFinite(deaths.senescence) ? deaths.senescence : 0;
    deaths.shade = Number.isFinite(deaths.shade) ? deaths.shade : 0;
    deaths.ph = Number.isFinite(deaths.ph) ? deaths.ph : 0;
    engine.ledgerActive = true;
  } else {
    // v1 snapshot: start a fresh ledger from the restored storage.
    engine.resetLedger();
  }
  engine.soilDirty = true;
  // Light field is derived state: recompute from restored geometry.
  updateLightField(engine);
  return snap;
}

export function computeMetrics(engine: TerrariumEngine): SimMetrics {
  let soilCount = 0;
  let mSum = 0;
  let oSum = 0;
  let nSum = 0;
  let pSum = 0;
  let phSum = 0;
  let waterVol = 0;
  for (let x = 0; x < engine.width; x++) waterVol += engine.surfaceWater[x] * COLUMN_WIDTH;

  for (let i = 0; i < engine.size; i += 4) {
    const mat = engine.material[i];
    if (mat !== Material.Air && mat !== Material.Bedrock) {
      soilCount++;
      mSum += engine.moisture[i];
      oSum += engine.organic[i];
      nSum += engine.nitrogen[i];
      pSum += engine.phosphorus[i];
      phSum += engine.phField[i];
    }
  }

  const speciesCounts: Record<PlantSpecies, number> = {
    oak: 0, birch: 0, pine: 0, willow: 0, aspen: 0,
    shrub: 0, bush: 0, grass: 0, fern: 0, wildflower: 0, vine: 0, agave: 0,
    reed: 0, anubias: 0, lily: 0, moss: 0,
  };
  let mycoLinks = 0;
  let healthSum = 0;
  let biomassSum = 0;
  for (const p of engine.plants) {
    speciesCounts[p.species]++;
    mycoLinks += p.mycorrhizalLinks;
    healthSum += p.health;
    biomassSum += p.biomass;
  }

  const avgOrganic = soilCount ? Math.round((oSum / soilCount) * 100) : 0;
  const elapsedDays = Math.floor(engine.simTime * 1.8);
  const treeCount = speciesCounts.oak + speciesCounts.birch + speciesCounts.pine + speciesCounts.willow + speciesCounts.aspen;
  const aquaticCount = speciesCounts.reed + speciesCounts.anubias + speciesCounts.lily;
  const groundCount = speciesCounts.grass + speciesCounts.moss;

  return {
    elapsedYears: Math.round((elapsedDays / 365) * 100) / 100,
    elapsedDays,
    season: engine.getSeason().season,
    plantCount: engine.plants.length,
    treeCount,
    aquaticCount,
    groundCount,
    speciesCounts,
    hyphaCount: engine.hyphae.length,
    mycorrhizalLinks: mycoLinks,
    mushroomCount: engine.mushrooms.length,
    genetCount: engine.genets.filter((g) => g.nodeCount > 0).length,
    sporeCount: engine.genets.filter((g) => g.stage !== 'established').length,
    avgGroundLight: engine.avgGroundLight,
    incomingLight: engine.incomingLightNow,
    fungalBiomass: engine.genets.reduce((sum, g) => sum + g.biomass, 0),
    fungalReserve: engine.genets.reduce((sum, g) => sum + g.reserveCarbon, 0),
    fungalNitrogenPool: engine.genets.reduce((sum, g) => sum + g.nitrogenPool, 0),
    fungalPhosphorusPool: engine.genets.reduce((sum, g) => sum + g.phosphorusPool, 0),
    fungalWaterPool: engine.genets.reduce((sum, g) => sum + g.waterPool, 0),
    genets: engine.genets
      .map((g) => ({ ...g }))
      .sort((a, b) => b.biomass - a.biomass || b.germination - a.germination),
    wormCount: engine.worms.length,
    wormSpeciesCounts: {
      nightcrawler: engine.worms.filter((w) => w.species === 'nightcrawler').length,
      red_wiggler: engine.worms.filter((w) => w.species === 'red_wiggler').length,
      pot_worm: engine.worms.filter((w) => w.species === 'pot_worm').length,
    },
    cocoonCount: engine.wormCocoons.length,
    flatwormCount: engine.flatworms.length,
    springtailCount: engine.springtails.length,
    slugCount: engine.slugs.length,
    snailCount: engine.snails.length,
    arthropodCounts: {
      cockroach: engine.arthropods.filter((a) => a.kind === 'cockroach').length,
      woodlouse: engine.arthropods.filter((a) => a.kind === 'woodlouse').length,
      termite: engine.arthropods.filter((a) => a.kind === 'termite').length,
      millipede: engine.arthropods.filter((a) => a.kind === 'millipede').length,
      centipede: engine.arthropods.filter((a) => a.kind === 'centipede').length,
      ground_beetle: engine.arthropods.filter((a) => a.kind === 'ground_beetle').length,
      spider: engine.arthropods.filter((a) => a.kind === 'spider').length,
    },
    mammalCounts: {
      mole: engine.mammals.filter((m) => m.kind === 'mole').length,
      wombat: engine.mammals.filter((m) => m.kind === 'wombat').length,
      quoll: engine.mammals.filter((m) => m.kind === 'quoll').length,
    },
    frogCount: engine.frogs.length,
    robinCount: engine.robins.length,
    pondCount: engine.pondCritters.length,
    pollinatorCount: engine.pollinators.length,
    avgMoisture: soilCount ? Math.round((mSum / soilCount) * 100) : 0,
    avgOrganic,
    avgNitrogen: soilCount ? Math.round((nSum / soilCount) * 100) : 0,
    avgPhosphorus: soilCount ? Math.round((pSum / soilCount) * 100) : 0,
    nitrogenLimitedPlants: engine.plants.filter((p) => p.limitingNutrient === 'nitrogen').length,
    phosphorusLimitedPlants: engine.plants.filter((p) => p.limitingNutrient === 'phosphorus').length,
    avgPh: soilCount ? Math.round((phSum / soilCount) * 10) / 10 : 6.5,
    surfaceWaterVol: Math.round(waterVol * 10) / 10,
    floodDepth: waterVol / engine.worldWidth,
    floodPhase: engine.preset === 'floodplain' ? engine.floodPhaseAt(engine.simTime) : 'none',
    sedimentAccrued: Math.round((((engine.solidCells - engine.initialSolidCells) / 4) / engine.worldWidth) * 0.8 * 10) / 10,
    ecosystemPhase:
      engine.plants.length === 0 && engine.hyphae.length < 10
        ? 'Bare Mineral'
        : engine.plants.length < 8 && avgOrganic < 22
          ? 'Colonizing'
          : mycoLinks < 12 && avgOrganic < 36
            ? 'Developing'
            : treeCount >= 5 && avgOrganic >= 46
              ? 'Climax Canopy'
              : 'Symbiotic',
    budgets: engine.budgetMetrics(),
    budgetFluxes: { ...engine.ledger.fluxes },
    plantDeaths:
      (engine.ledger.plantDeathsByCause.burial ?? 0) +
      engine.ledger.plantDeathsByCause.drought +
      engine.ledger.plantDeathsByCause.waterlogging +
      engine.ledger.plantDeathsByCause.starvation +
      engine.ledger.plantDeathsByCause.senescence +
      (engine.ledger.plantDeathsByCause.shade ?? 0) +
      (engine.ledger.plantDeathsByCause.ph ?? 0),
    plantDeathsByCause: { ...engine.ledger.plantDeathsByCause },
    avgPlantHealth: engine.plants.length ? healthSum / engine.plants.length : 1,
    totalBiomass: biomassSum,
  };
}
