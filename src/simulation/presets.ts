/**
 * Preset construction: terrain, flora/fauna/mycelium seeding per preset.
 *
 * Extracted from engine.ts in tranche 5 (performance/architecture).
 * Functions take the engine as their first argument (the fauna.ts
 * pattern); TerrariumEngine keeps thin delegating methods with the
 * original names/visibility. No behaviour change: bodies are the
 * original method bodies with `this.` rewritten to `engine.`.
 */
import type { TerrariumEngine } from './engine';
import { clamp, lerp, hash2D, valueNoise1D, MUSHROOM_CARBON, TREE_SPECIES_SET, SPECIES_TRAITS, emptyLedger, seedlingGrowth } from './constants';
import { Material, PresetId, presetParams, WormSpecies, WormStage } from './types';
import { createRngStreams, normaliseSeed } from './rng';
import { SCALE, plantScaleFor } from './scale';
import { updateMyceliumField } from './mycelium';
import { updateLightField } from './light';
import { NITROGEN_SHARE, PHOSPHORUS_SHARE } from './chemistry';

export function loadPreset(engine: TerrariumEngine, preset: PresetId, seed: string = engine.seed): void {
  engine.preset = preset;
  engine.seed = normaliseSeed(seed);
  // Preset (re)selection restores that preset's default parameters
  // (Empty World defaults are tuned for substrate creation), preserving
  // only the playback speed. Callers that must keep user sliders (seed
  // changes) re-apply them after loading.
  const timeScale = engine.params.timeScale;
  engine.params = { ...presetParams(preset), timeScale };
  engine.ledgerActive = false;
  engine.ledger = emptyLedger();
  engine.rng = createRngStreams(engine.seed, preset);
  engine.accumulator = 0;
  engine.sedAccumulator = 0;
  engine.rainAccumulator = 0;
  engine.hydroTimer = 0;
  engine.bioTimer = 0;
  engine.plantTimer = 0;
  engine.mycoTimer = 0;
  engine.fungalEconomyTimer = 0;
  engine.fungalSampleOffset = 0;
  engine.faunaTimer = 0;
  engine.seedRainTimer = 0;
  engine.windPhase = 0;
  engine.hydroRowCursor = 0;
  engine.material.fill(Material.Air);
  engine.moisture.fill(0);
  engine.organic.fill(0);
  engine.nitrogen.fill(0);
  engine.phosphorus.fill(0);
  engine.compaction.fill(0);
  engine.phField.fill(6.5);
  engine.oxygenField.fill(0.75);
  engine.myceliumField.fill(0);
  engine.myceliumOwnerField.fill(0);
  engine.myceliumOwnerStrength.fill(0);
  engine.myceliumActiveMark.fill(0);
  engine.myceliumActiveCount = 0;
  engine.burrowField.fill(0);
  engine.strataLayer.fill(0);
  engine.surfaceWater.fill(0);
  engine.rootStabilization.fill(0);

  engine.rain = [];
  engine.splashes = [];
  engine.spores = [];
  engine.hyphae = [];
  engine.genets = [];
  engine.dockedHyphaCount = 0;
  // Migrate plants from older snapshots that lack budget/mortality fields.
  for (const plant of engine.plants) {
    const traits = SPECIES_TRAITS[plant.species] ?? SPECIES_TRAITS.grass;
    const individual = plant.scale / plantScaleFor(plant.species);
    if (!Number.isFinite(plant.biomass)) {
      const frac = 0.03 + 0.97 * Math.pow(clamp(plant.maturity ?? 0, 0, 1), 1.15);
      plant.biomass = traits.biomass * individual * individual * frac;
    }
    if (!Number.isFinite(plant.nitrogenStore)) plant.nitrogenStore = plant.biomass * 0.035 * NITROGEN_SHARE;
    if (!Number.isFinite(plant.phosphorusStore)) plant.phosphorusStore = plant.biomass * 0.035 * PHOSPHORUS_SHARE;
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
    plant.nitrogenBuffer = Number.isFinite(plant.nitrogenBuffer) ? plant.nitrogenBuffer : 0.43;
    plant.phosphorusBuffer = Number.isFinite(plant.phosphorusBuffer) ? plant.phosphorusBuffer : 0.17;
    plant.fungalWaterReceived = Number.isFinite(plant.fungalWaterReceived) ? plant.fungalWaterReceived : 0;
  }

  engine.hyphaMap.clear();
  engine.hyphaChildren.clear();
  engine.pulses = [];
  engine.mushrooms = [];
  engine.plants = [];
  engine.worms = [];
  engine.wormCocoons = [];
  engine.flatworms = [];
  engine.springtails = [];
  engine.slugs = [];
  engine.snails = [];
  engine.arthropods = [];
  engine.mammals = [];
  engine.wombatScats = [];
  engine.frogs = [];
  engine.robins = [];
  engine.pondCritters = [];
  engine.pollinators = [];

  engine.simTime = 0;
  engine.strataClock = 1;
  engine.nextHyphaId = 1;
  engine.nextColonyId = 1;
  engine.nextMushroomId = 1;
  engine.nextPlantId = 1;
  engine.nextFaunaId = 1;
  engine.soilDirty = true;

  // Terrain profile is authored in world units (H = world height,
  // wx = world x of the column) exactly as on the 320x340 grid, then
  // converted to grid rows (x2) for the layer fills. Same physical
  // terrain shape and layer thicknesses, sampled at half-unit columns.
  const W = engine.width;
  const H = engine.worldHeight;
  const HR = engine.height;

  for (let x = 0; x < W; x++) {
    const wx = x * 0.5;
    const nx = wx / engine.worldWidth;
    let bedTop = H - 20;
    let clayTop = H - 40;
    let sandTop = H - 52;
    let loamTop = H - 62;
    let litterDepth = 0;

    if (preset === 'empty') {
      // Clean flat blank slate: thin bedrock base, zero soil, water, flora, fungi, or fauna
      bedTop = H - 28;
      clayTop = bedTop;
      sandTop = bedTop;
      loamTop = bedTop;
      litterDepth = 0;
    } else if (preset === 'basin') {
      // Deep vertical twin-bank watershed with central pond basin, tall ridges & deep horizons
      const pond = Math.exp(-Math.pow((nx - 0.52) / 0.14, 2)) * 44;
      const leftHill = Math.exp(-Math.pow((nx - 0.16) / 0.18, 2)) * 28;
      const rightKnoll = Math.exp(-Math.pow((nx - 0.84) / 0.16, 2)) * 22;
      const und = (valueNoise1D(wx * 0.045, 3.1) - 0.5) * 9.5;
      const fine = (valueNoise1D(wx * 0.14, 9.4) - 0.5) * 3.0;
      bedTop = Math.round(H - 36 + pond * 0.35 - leftHill * 0.3 + und * 0.45);
      clayTop = Math.round(H - 86 + pond * 0.72 - leftHill * 0.65 - rightKnoll * 0.55 + und);
      sandTop = Math.round(clayTop - (14 + valueNoise1D(wx * 0.08, 17.2) * 10));
      loamTop = Math.round(sandTop - (16 + (nx > 0.1 && nx < 0.9 ? 8 : 3) - (pond > 18 ? 6 : 0) + fine));
      litterDepth = pond < 14 && hash2D(Math.floor(wx), 42) > 0.25 ? (hash2D(Math.floor(wx), 43) > 0.55 ? 2 : 1) : 0;
    } else if (preset === 'terrace') {
      const step =
        nx < 0.2 ? -42 : nx < 0.38 ? -22 : nx < 0.58 ? -2 : nx < 0.76 ? 16 : 32;
      const und = (valueNoise1D(wx * 0.07, 5.7) - 0.5) * 4.2;
      bedTop = Math.round(H - 38 + step * 0.38 + und * 0.4);
      clayTop = Math.round(H - 92 + step + und);
      sandTop = Math.round(clayTop - 16 - valueNoise1D(wx * 0.09, 11) * 7);
      loamTop = Math.round(sandTop - (nx > 0.15 && nx < 0.85 ? 11 : 4.5));
      litterDepth = hash2D(Math.floor(wx), 49) > 0.35 ? 1 : 0;
    } else if (preset === 'barren') {
      const ridge = Math.sin(nx * Math.PI * 2.2 + 0.4) * 24;
      const und = (valueNoise1D(wx * 0.06, 21.3) - 0.5) * 14;
      bedTop = Math.round(H - 72 + ridge + und);
      clayTop = bedTop - Math.round(valueNoise1D(wx * 0.12, 4.1) > 0.62 ? 6 : 0);
      sandTop = clayTop - Math.round(valueNoise1D(wx * 0.1, 13.7) > 0.7 ? 5 : 0);
      loamTop = sandTop;
      litterDepth = 0;
    } else if (preset === 'floodplain') {
      // Flat Fertile Flooding: dead-flat plain (identical tops in every
      // column) with a thin rich layer — 1 cell of litter over 6 cells
      // of fertile loam — over sand, clay and bedrock. Deliberately not
      // a deep profile like Old Growth.
      bedTop = H - 88;
      clayTop = H - 114;
      sandTop = H - 124;
      loamTop = H - 130;
      litterDepth = 1;
    } else {
      // oldgrowth: soaring deep-humus woodland + serene deep forest pond
      const pond = Math.exp(-Math.pow((nx - 0.62) / 0.12, 2)) * 34;
      const hill = Math.sin(nx * Math.PI * 1.65 + 0.3) * 18;
      const und = (valueNoise1D(wx * 0.055, 7.9) - 0.5) * 7.2;
      bedTop = Math.round(H - 34 + hill * 0.3 + pond * 0.3);
      clayTop = Math.round(H - 78 + hill * 0.6 + pond * 0.65 + und * 0.5);
      sandTop = Math.round(clayTop - 18);
      loamTop = Math.round(sandTop - (28 + valueNoise1D(wx * 0.11, 15.2) * 10 - (pond > 12 ? 9 : 0)));
      litterDepth = pond < 12 && hash2D(Math.floor(wx), 81) > 0.1 ? (hash2D(Math.floor(wx), 88) > 0.4 ? 2 : 1) : 0;
    }

    bedTop = clamp(bedTop, H - 108, H - 12);
    clayTop = clamp(clayTop, Math.floor(H * 0.36), bedTop);
    sandTop = clamp(sandTop, Math.floor(H * 0.32), clayTop);
    loamTop = clamp(loamTop, Math.floor(H * 0.28), sandTop);
    // World units -> grid rows.
    bedTop = Math.round(bedTop * 2);
    clayTop = Math.round(clayTop * 2);
    sandTop = Math.round(sandTop * 2);
    loamTop = Math.round(loamTop * 2);
    litterDepth = litterDepth * 2;

    for (let y = bedTop; y < HR; y++) {
      const i = engine.idx(x, y);
      engine.material[i] = Material.Bedrock;
      engine.compaction[i] = 0.96;
      engine.moisture[i] = 0.18;
      engine.nitrogen[i] = 0.02;
      engine.phosphorus[i] = 0.06; // apatite-bearing bedrock: P source
      engine.phField[i] = 7.4;
      engine.oxygenField[i] = 0.05;
      engine.strataLayer[i] = 0.1 + (HR - y) * 0.5 * 0.008;
    }
    for (let y = clayTop; y < bedTop; y++) {
      const i = engine.idx(x, y);
      engine.material[i] = Material.Clay;
      const clayDepth = (y - clayTop) / Math.max(1, bedTop - clayTop);
      engine.compaction[i] = preset === 'floodplain' ? lerp(0.42, 0.68, clayDepth) : lerp(0.55, 0.85, clayDepth);
      engine.moisture[i] = preset === 'floodplain' ? 0.62 : preset === 'oldgrowth' ? 0.56 : 0.38;
      engine.nitrogen[i] = (preset === 'floodplain' ? 0.34 : 0.3) * NITROGEN_SHARE;
      engine.phosphorus[i] = (preset === 'floodplain' ? 0.34 : 0.3) * PHOSPHORUS_SHARE;
      engine.organic[i] = preset === 'floodplain' ? 0.1 : 0.08;
      engine.phField[i] = 6.9 + Math.sin(wx * 0.05) * 0.25;
      engine.oxygenField[i] = preset === 'floodplain' ? lerp(0.38, 0.12, clayDepth) : lerp(0.45, 0.14, clayDepth);
      engine.strataLayer[i] = 0.3 + Math.sin(y * 0.5 * 0.35 + wx * 0.025) * 0.08;
    }
    for (let y = sandTop; y < clayTop; y++) {
      const i = engine.idx(x, y);
      engine.material[i] = Material.Sand;
      engine.compaction[i] = preset === 'floodplain' ? 0.26 : 0.32;
      engine.moisture[i] = preset === 'floodplain' ? 0.58 : preset === 'oldgrowth' ? 0.5 : 0.32;
      engine.nitrogen[i] = (preset === 'floodplain' ? 0.3 : 0.26) * NITROGEN_SHARE;
      engine.phosphorus[i] = (preset === 'floodplain' ? 0.3 : 0.26) * PHOSPHORUS_SHARE;
      engine.organic[i] = preset === 'floodplain' ? 0.16 : 0.12;
      engine.phField[i] = 6.6 + Math.cos(wx * 0.06) * 0.2;
      engine.oxygenField[i] = preset === 'floodplain' ? 0.55 : 0.72;
      engine.strataLayer[i] = 0.56 + Math.cos(y * 0.5 * 0.45 - wx * 0.02) * 0.06;
    }
    for (let y = loamTop; y < sandTop; y++) {
      const i = engine.idx(x, y);
      const depthNorm = (y - loamTop) / Math.max(1, sandTop - loamTop);
      engine.material[i] = Material.Loam;
      // Floodplain loam is the thin rich layer: wetter, far more organic
      // and nutrient-rich than the sand/clay beneath it.
      engine.compaction[i] = preset === 'floodplain' ? lerp(0.1, 0.24, depthNorm) : lerp(0.14, 0.38, depthNorm);
      engine.moisture[i] = preset === 'floodplain' ? 0.78 : preset === 'oldgrowth' ? 0.64 : 0.46;
      engine.organic[i] =
        preset === 'floodplain' ? lerp(0.92, 0.62, depthNorm)
        : preset === 'oldgrowth' ? lerp(0.94, 0.5, depthNorm)
        : lerp(0.72, 0.28, depthNorm);
      const nutrientTotal =        preset === 'floodplain' ? lerp(0.82, 0.55, depthNorm)
        : preset === 'oldgrowth' ? lerp(0.8, 0.46, depthNorm)
        : lerp(0.56, 0.3, depthNorm);
      engine.nitrogen[i] = nutrientTotal * NITROGEN_SHARE;
      engine.phosphorus[i] = nutrientTotal * PHOSPHORUS_SHARE;
      engine.phField[i] =
        preset === 'floodplain' ? lerp(6.2, 6.6, depthNorm)
        : lerp(5.9, 6.5, depthNorm) + (preset === 'oldgrowth' ? -0.25 : 0);
      engine.oxygenField[i] = preset === 'floodplain' ? lerp(0.88, 0.6, depthNorm) : lerp(0.92, 0.52, depthNorm);
      engine.strataLayer[i] = 0.78 + depthNorm * 0.12;
    }
    for (let d = 1; d <= litterDepth; d++) {
      const y = loamTop - d;
      if (y >= 0) {
        const i = engine.idx(x, y);
        engine.material[i] = Material.Litter;
        engine.compaction[i] = 0.05;
        engine.moisture[i] = preset === 'floodplain' ? 0.8 : preset === 'oldgrowth' ? 0.62 : 0.44;
        engine.organic[i] = preset === 'floodplain' ? 0.97 : 0.96;
        engine.nitrogen[i] = (preset === 'floodplain' ? 0.62 : 0.52) * NITROGEN_SHARE;
      engine.phosphorus[i] = (preset === 'floodplain' ? 0.62 : 0.52) * PHOSPHORUS_SHARE;
        engine.phField[i] = 5.6;
        engine.oxygenField[i] = 0.96;
        engine.strataLayer[i] = 0.96;
      }
    }
  }

  engine.recomputeSurfaceHeights();
  engine.initialSolidCells = engine.countSolidCells();
  engine.solidCells = engine.initialSolidCells;

  if (preset === 'empty') {
    // Leave completely empty: zero plants, fungi, fauna, water, or starter rain
  } else if (preset === 'basin') {
    // Fill the central basin into a lush deep pond scaled to vertical world height
    const waterLevel = Math.round(H * 0.66);
    for (let x = 180; x < 476; x++) {
      const surface = engine.surfaceY[x] * 0.5; // x is a grid column here
      if (surface > waterLevel) {
        engine.surfaceWater[x] = surface - waterLevel;
      }
    }

    // Fungal spores on both banks and under the pond margin: networks
    // germinate and grow alongside the seedlings, never pre-built.
    engine.spawnFungalSpore(36, engine.surfaceAt(36) + 7);
    engine.spawnFungalSpore(82, engine.surfaceAt(82) + 8);
    engine.spawnFungalSpore(152, engine.surfaceAt(152) + 10);
    engine.spawnFungalSpore(224, engine.surfaceAt(224) + 8);
    engine.spawnFungalSpore(282, engine.surfaceAt(282) + 7);

    // Diverse trees across the panorama with 4 distinct branching morphologies!
    engine.spawnPlant(28, 'pine', seedlingGrowth(0.72), 1.18);
    engine.spawnPlant(62, 'oak', seedlingGrowth(0.74), 1.24);
    engine.spawnPlant(98, 'birch', seedlingGrowth(0.68), 1.08);
    engine.spawnPlant(266, 'aspen', seedlingGrowth(0.74), 1.12);
    const willow = engine.spawnPlant(124, 'willow', seedlingGrowth(0.78), 1.15);
    engine.spawnPlant(214, 'willow', seedlingGrowth(0.66), 0.98);
    engine.spawnPlant(256, 'birch', seedlingGrowth(0.62), 1.02);
    engine.spawnPlant(290, 'pine', seedlingGrowth(0.68), 1.28);
    engine.spawnPlant(36, 'agave', seedlingGrowth(0.82), 1.12);
    engine.spawnPlant(302, 'agave', seedlingGrowth(0.68), 0.96);

    // Understory shrubs, bushes, ferns, wildflowers, creeping vines
    engine.spawnPlant(44, 'shrub', seedlingGrowth(0.85), 1.1);
    engine.spawnPlant(76, 'bush', seedlingGrowth(0.82), 1.0);
    engine.spawnPlant(86, 'fern', seedlingGrowth(0.84), 1.08);
    engine.spawnPlant(112, 'fern', seedlingGrowth(0.76), 0.95);
    engine.spawnPlant(14, 'wildflower', seedlingGrowth(0.85), 1.0);
    engine.spawnPlant(50, 'wildflower', seedlingGrowth(0.88), 1.05);
    engine.spawnPlant(108, 'wildflower', seedlingGrowth(0.84), 0.95);
    engine.spawnPlant(238, 'wildflower', seedlingGrowth(0.86), 1.0);
    engine.spawnPlant(274, 'bush', seedlingGrowth(0.8), 1.08);
    engine.spawnPlant(244, 'shrub', seedlingGrowth(0.78), 1.05);
    engine.spawnPlant(306, 'fern', seedlingGrowth(0.74), 0.95);
    engine.spawnPlant(60, 'vine', seedlingGrowth(0.78), 1.0);
    if (willow) engine.spawnPlant(126, 'vine', seedlingGrowth(0.72), 1.0);

    // Lush Aquatic & Riparian Zone inside/around the pond!
    for (const rx of [128, 134, 198, 204, 210]) {
      engine.spawnPlant(rx, 'reed', seedlingGrowth(0.76), 0.88 + engine.rng.ecology.next() * 0.32);
    }
    for (const ax of [144, 156, 174, 186]) {
      engine.spawnPlant(ax, 'anubias', seedlingGrowth(0.85), 0.85 + engine.rng.ecology.next() * 0.3);
    }
    for (const lx of [150, 166, 180]) {
      engine.spawnPlant(lx, 'lily', seedlingGrowth(0.82), 0.95 + engine.rng.ecology.next() * 0.25);
    }

    // Ground cover grasses & mosses
    for (const gx of [18, 38, 54, 70, 92, 106, 118, 224, 232, 248, 266, 282, 300]) {
      engine.spawnPlant(gx, 'grass', seedlingGrowth(0.8), 0.8 + engine.rng.ecology.next() * 0.4);
    }
    for (const mx of [24, 48, 78, 104, 120, 220, 250, 278, 298]) {
      engine.spawnPlant(mx, 'moss', seedlingGrowth(0.88), 1.0);
    }

    // No fruiting bodies at load: mushrooms fruit from established
    // networks once genets hold a reserve surplus.

    // Rich multi-trophic fauna
    engine.spawnWormSpecies(34, engine.surfaceAt(34) + 12, 'nightcrawler', 'Clitellate');
    engine.spawnWormSpecies(68, engine.surfaceAt(68) + 14, 'nightcrawler', 'Clitellate');
    engine.spawnWormSpecies(96, engine.surfaceAt(96) + 10, 'nightcrawler', 'Adult');
    engine.spawnWormSpecies(218, engine.surfaceAt(218) + 12, 'nightcrawler', 'Clitellate');
    engine.spawnWormSpecies(128, engine.surfaceAt(128) + 5, 'red_wiggler', 'Clitellate');
    engine.spawnWormSpecies(254, engine.surfaceAt(254) + 5, 'red_wiggler', 'Adult');
    engine.spawnWormSpecies(286, engine.surfaceAt(286) + 5, 'red_wiggler', 'Clitellate');
    engine.spawnWormSpecies(44, engine.surfaceAt(44) + 4, 'pot_worm', 'Adult');
    engine.spawnWormSpecies(80, engine.surfaceAt(80) + 3, 'pot_worm', 'Clitellate');
    engine.spawnWormSpecies(232, engine.surfaceAt(232) + 3, 'pot_worm', 'Adult');
    engine.wormCocoons.push({ id: engine.nextFaunaId++, x: 71, y: engine.surfaceAt(71) + 8, species: 'nightcrawler', incubation: 4, duration: 24 });
    engine.wormCocoons.push({ id: engine.nextFaunaId++, x: 256, y: engine.surfaceAt(256) + 6, species: 'red_wiggler', incubation: 7, duration: 18 });

    // Rare predatory hammerhead flatworm
    engine.spawnFlatworm(242, engine.surfaceAt(242) + 9);

    for (let i = 0; i < 34; i++) engine.spawnSpringtail(18 + engine.rng.ecology.next() * 280);
    engine.spawnSnail(80);
    engine.spawnSnail(222);
    engine.spawnSnail(118);
    engine.spawnSlug(58);
    engine.spawnSlug(94);
    engine.spawnSlug(238);

    // Arthropods & natural invertebrate predators
    for (const x of [48, 88, 226, 272]) engine.spawnArthropod(x, engine.surfaceAt(x), 'cockroach');
    for (const x of [36, 76, 108, 246, 282]) engine.spawnArthropod(x, engine.surfaceAt(x), 'woodlouse');
    for (let t = 0; t < 10; t++) {
      const tx = t < 5 ? 62 + t * 2.5 : 262 + (t - 5) * 2.5;
      engine.spawnArthropod(tx, engine.surfaceAt(tx) + 9 + (t % 3) * 2, 'termite');
    }
    for (const x of [52, 114, 234, 290]) engine.spawnArthropod(x, engine.surfaceAt(x), 'millipede');
    engine.spawnArthropod(72, engine.surfaceAt(72), 'centipede');
    engine.spawnArthropod(258, engine.surfaceAt(258), 'centipede');
    engine.spawnArthropod(102, engine.surfaceAt(102), 'ground_beetle');
    engine.spawnArthropod(216, engine.surfaceAt(216), 'ground_beetle');
    engine.spawnArthropod(40, engine.surfaceAt(40), 'spider');
    engine.spawnArthropod(276, engine.surfaceAt(276), 'spider');

    // Burrowing mammals & vertebrate predators
    engine.spawnMammal(82, engine.surfaceAt(82) + 13, 'mole');
    engine.spawnMammal(248, engine.surfaceAt(248) + 12, 'mole');
    engine.spawnMammal(38, engine.surfaceAt(38), 'wombat');
    engine.spawnMammal(278, engine.surfaceAt(278), 'quoll');
    engine.spawnFrog(134);
    engine.spawnFrog(196);
    engine.spawnRobin(64, 54);
    engine.spawnRobin(236, 52);

    for (let i = 0; i < 6; i++) engine.spawnPondCritter(148 + engine.rng.ecology.next() * 44, 'tadpole');
    for (let i = 0; i < 3; i++) engine.spawnPondCritter(142 + engine.rng.ecology.next() * 52, 'strider');
    engine.spawnPollinator(54, 72, 'butterfly');
    engine.spawnPollinator(164, 92, 'butterfly');
    engine.spawnPollinator(240, 78, 'bee');
    engine.spawnPollinator(106, 86, 'bee');

    seedStarterRain(engine, 180);
  } else if (preset === 'terrace') {
    engine.spawnFungalSpore(76, engine.surfaceAt(76) + 7);
    engine.spawnFungalSpore(158, engine.surfaceAt(158) + 8);
    engine.spawnFungalSpore(242, engine.surfaceAt(242) + 8);
    engine.spawnPlant(38, 'pine', seedlingGrowth(0.56), 1.0);
    engine.spawnPlant(92, 'birch', seedlingGrowth(0.6), 1.02);
    engine.spawnPlant(164, 'oak', seedlingGrowth(0.54), 1.08);
    engine.spawnPlant(228, 'shrub', seedlingGrowth(0.78), 1.0);
    engine.spawnPlant(140, 'fern', seedlingGrowth(0.72), 1.0);
    engine.spawnPlant(198, 'wildflower', seedlingGrowth(0.75), 1.0);
    engine.spawnPlant(124, 'vine', seedlingGrowth(0.75), 1.0);
    engine.spawnPlant(188, 'vine', seedlingGrowth(0.72), 1.0);
    for (const gx of [48, 82, 130, 152, 178, 212, 262]) {
      engine.spawnPlant(gx, 'grass', seedlingGrowth(0.7), 0.9);
    }
    for (const mx of [62, 118, 184, 240]) {
      engine.spawnPlant(mx, 'moss', seedlingGrowth(0.85), 1.0);
    }
    engine.spawnWormSpecies(82, engine.surfaceAt(82) + 9, 'nightcrawler', 'Clitellate');
    engine.spawnWormSpecies(166, engine.surfaceAt(166) + 6, 'red_wiggler', 'Clitellate');
    engine.spawnWormSpecies(244, engine.surfaceAt(244) + 4, 'pot_worm', 'Adult');
    for (let i = 0; i < 20; i++) engine.spawnSpringtail(30 + engine.rng.ecology.next() * 250);
    engine.spawnSlug(148);
    engine.spawnSnail(190);
    engine.spawnArthropod(72, engine.surfaceAt(72), 'cockroach');
    engine.spawnArthropod(152, engine.surfaceAt(152), 'woodlouse');
    engine.spawnArthropod(218, engine.surfaceAt(218), 'millipede');
    engine.spawnArthropod(160, engine.surfaceAt(160), 'centipede');
    engine.spawnArthropod(198, engine.surfaceAt(198), 'ground_beetle');
    for (let t = 0; t < 5; t++) engine.spawnArthropod(232 + t * 2, engine.surfaceAt(232) + 8, 'termite');
    engine.spawnMammal(92, engine.surfaceAt(92) + 12, 'mole');
    engine.spawnRobin(170, 56);
    seedStarterRain(engine, 160);
  } else if (preset === 'oldgrowth') {
    const waterLevel = Math.round(H * 0.68);
    for (let x = 304; x < 496; x++) {
      const surface = engine.surfaceY[x] * 0.5; // x is a grid column here
      if (surface > waterLevel) {
        engine.surfaceWater[x] = surface - waterLevel;
      }
    }
    for (const cx of [32, 82, 132, 244, 288]) {
      engine.spawnFungalSpore(cx, engine.surfaceAt(cx) + 8);
    }
    engine.spawnPlant(26, 'pine', seedlingGrowth(0.9), 1.32);
    engine.spawnPlant(58, 'oak', seedlingGrowth(0.92), 1.36);
    engine.spawnPlant(96, 'birch', seedlingGrowth(0.88), 1.18);
    engine.spawnPlant(128, 'oak', seedlingGrowth(0.86), 1.24);
    engine.spawnPlant(156, 'willow', seedlingGrowth(0.9), 1.2);
    engine.spawnPlant(242, 'willow', seedlingGrowth(0.84), 1.12);
    engine.spawnPlant(274, 'pine', seedlingGrowth(0.92), 1.34);
    engine.spawnPlant(302, 'birch', seedlingGrowth(0.82), 1.06);

    for (const fx of [42, 74, 112, 142, 260, 286]) {
      engine.spawnPlant(fx, 'fern', seedlingGrowth(0.9), 1.1);
    }
    for (const bx of [36, 86, 120, 268]) {
      engine.spawnPlant(bx, engine.rng.ecology.next() < 0.5 ? 'shrub' : 'bush', seedlingGrowth(0.88), 1.05);
    }
    for (const vx of [56, 126, 272]) engine.spawnPlant(vx, 'vine', seedlingGrowth(0.84), 1.0);
    for (const wf of [48, 68, 108, 148, 254, 294]) engine.spawnPlant(wf, 'wildflower', seedlingGrowth(0.9), 1.0);
    for (const rx of [162, 168, 228, 234]) engine.spawnPlant(rx, 'reed', seedlingGrowth(0.86), 1.1);
    for (const ax of [176, 190, 206, 220]) engine.spawnPlant(ax, 'anubias', seedlingGrowth(0.9), 1.08);
    for (const lx of [184, 200, 214]) engine.spawnPlant(lx, 'lily', seedlingGrowth(0.9), 1.08);
    for (const gx of [18, 34, 52, 70, 92, 114, 138, 252, 278, 296]) {
      engine.spawnPlant(gx, 'grass', seedlingGrowth(0.85), 1.05);
    }
    for (const mx of [22, 62, 98, 134, 258, 288]) {
      engine.spawnPlant(mx, 'moss', seedlingGrowth(0.95), 1.0);
    }

    engine.spawnWormSpecies(28, engine.surfaceAt(28) + 12, 'nightcrawler', 'Clitellate');
    engine.spawnWormSpecies(64, engine.surfaceAt(64) + 13, 'nightcrawler', 'Adult');
    engine.spawnWormSpecies(102, engine.surfaceAt(102) + 6, 'red_wiggler', 'Clitellate');
    engine.spawnWormSpecies(136, engine.surfaceAt(136) + 5, 'red_wiggler', 'Clitellate');
    engine.spawnWormSpecies(252, engine.surfaceAt(252) + 4, 'pot_worm', 'Adult');
    engine.spawnWormSpecies(286, engine.surfaceAt(286) + 12, 'nightcrawler', 'Clitellate');
    engine.spawnFlatworm(88, engine.surfaceAt(88) + 10);
    engine.spawnFlatworm(270, engine.surfaceAt(270) + 10);
    for (let i = 0; i < 40; i++) engine.spawnSpringtail(14 + engine.rng.ecology.next() * 292);
    for (const sx of [46, 116, 256, 292]) engine.spawnSnail(sx);
    for (const sx of [62, 132, 266]) engine.spawnSlug(sx);
    for (const x of [36, 78, 126, 260, 296]) engine.spawnArthropod(x, engine.surfaceAt(x), 'cockroach');
    for (const x of [24, 68, 110, 248, 282]) engine.spawnArthropod(x, engine.surfaceAt(x), 'woodlouse');
    for (const x of [50, 94, 144, 274]) engine.spawnArthropod(x, engine.surfaceAt(x), 'millipede');
    for (let t = 0; t < 12; t++) {
      const tx = t < 6 ? 70 + t * 2.5 : 272 + (t - 6) * 2.5;
      engine.spawnArthropod(tx, engine.surfaceAt(tx) + 9 + (t % 3) * 2, 'termite');
    }
    engine.spawnArthropod(82, engine.surfaceAt(82), 'centipede');
    engine.spawnArthropod(140, engine.surfaceAt(140), 'centipede');
    engine.spawnArthropod(264, engine.surfaceAt(264), 'centipede');
    engine.spawnArthropod(58, engine.surfaceAt(58), 'ground_beetle');
    engine.spawnArthropod(284, engine.surfaceAt(284), 'ground_beetle');
    engine.spawnArthropod(44, engine.surfaceAt(44), 'spider');
    engine.spawnArthropod(124, engine.surfaceAt(124), 'spider');
    engine.spawnArthropod(290, engine.surfaceAt(290), 'spider');
    engine.spawnMammal(74, engine.surfaceAt(74) + 13, 'mole');
    engine.spawnMammal(276, engine.surfaceAt(276) + 12, 'mole');
    engine.spawnMammal(42, engine.surfaceAt(42), 'wombat');
    engine.spawnMammal(118, engine.surfaceAt(118), 'wombat');
    engine.spawnMammal(286, engine.surfaceAt(286), 'quoll');
    engine.spawnFrog(164);
    engine.spawnFrog(224);
    engine.spawnRobin(56, 48);
    engine.spawnRobin(130, 50);
    engine.spawnRobin(256, 48);
    for (let i = 0; i < 7; i++) engine.spawnPondCritter(180 + engine.rng.ecology.next() * 44, 'tadpole');
    for (let i = 0; i < 4; i++) engine.spawnPondCritter(174 + engine.rng.ecology.next() * 52, 'strider');
    engine.spawnPollinator(66, 62, 'butterfly');
    engine.spawnPollinator(196, 86, 'butterfly');
    engine.spawnPollinator(118, 72, 'bee');
    engine.spawnPollinator(268, 68, 'bee');
    seedStarterRain(engine, 120);
  } else if (preset === 'floodplain') {
    // Shallow residual sheet water across the whole plain at load; the
    // first flood event rises at t=10s of the 60s cycle.
    engine.surfaceWater.fill(1.6);

    // Fungal spores through the thin rich layer, under the tree seedlings.
    for (const cx of [40, 96, 152, 208, 264, 300]) {
      engine.spawnFungalSpore(cx, engine.surfaceAt(cx) + 4);
    }

    // Every tree type, two of each as seedlings, spaced ~30 cells
    // apart for the larger canopies.
    engine.spawnPlant(24, 'pine', seedlingGrowth(0.78), 1.14);
    const floodOak = engine.spawnPlant(54, 'oak', seedlingGrowth(0.86), 1.22);
    engine.spawnPlant(84, 'birch', seedlingGrowth(0.72), 1.06);
    const floodWillow = engine.spawnPlant(112, 'willow', seedlingGrowth(0.88), 1.18);
    engine.spawnPlant(142, 'aspen', seedlingGrowth(0.76), 1.08);
    engine.spawnPlant(172, 'oak', seedlingGrowth(0.68), 1.1);
    engine.spawnPlant(202, 'pine', seedlingGrowth(0.82), 1.2);
    engine.spawnPlant(232, 'willow', seedlingGrowth(0.8), 1.12);
    engine.spawnPlant(262, 'birch', seedlingGrowth(0.78), 1.1);
    engine.spawnPlant(292, 'aspen', seedlingGrowth(0.7), 1.04);

    // Forest understory between the trees.
    for (const sx of [38, 158, 248]) engine.spawnPlant(sx, 'shrub', seedlingGrowth(0.84), 1.05);
    for (const bx of [98, 218, 306]) engine.spawnPlant(bx, 'bush', seedlingGrowth(0.82), 1.02);
    for (const fx of [44, 128, 188, 282]) engine.spawnPlant(fx, 'fern', seedlingGrowth(0.88), 1.08);
    for (const wf of [34, 122, 226, 276]) engine.spawnPlant(wf, 'wildflower', seedlingGrowth(0.88), 1.0);
    if (floodOak) engine.spawnPlant(56, 'vine', seedlingGrowth(0.8), 1.0);
    if (floodWillow) engine.spawnPlant(114, 'vine', seedlingGrowth(0.82), 1.0);
    engine.spawnPlant(204, 'vine', seedlingGrowth(0.76), 1.0);

    // Rushes and aquatics in the standing sheet water.
    for (const rx of [30, 92, 150, 196, 254, 310]) {
      engine.spawnPlant(rx, 'reed', seedlingGrowth(0.82), 0.95 + engine.rng.ecology.next() * 0.3);
    }
    for (const ax of [76, 136, 212, 268]) {
      engine.spawnPlant(ax, 'anubias', seedlingGrowth(0.88), 0.95 + engine.rng.ecology.next() * 0.25);
    }
    for (const lx of [104, 164, 240, 298]) {
      engine.spawnPlant(lx, 'lily', seedlingGrowth(0.86), 1.0 + engine.rng.ecology.next() * 0.2);
    }

    // Ground cover.
    for (const gx of [16, 58, 102, 146, 198, 228, 272, 312]) {
      engine.spawnPlant(gx, 'grass', seedlingGrowth(0.84), 0.9 + engine.rng.ecology.next() * 0.3);
    }
    for (const mx of [28, 108, 190, 280, 304]) {
      engine.spawnPlant(mx, 'moss', seedlingGrowth(0.92), 1.0);
    }

    // No fruiting bodies at load (see Basin note).

    // Floodplain fauna (worm population topped up by seedWormPopulation).
    engine.spawnFlatworm(178, engine.surfaceAt(178) + 5);
    for (let i = 0; i < 36; i++) engine.spawnSpringtail(14 + engine.rng.ecology.next() * 292);
    for (const sx of [52, 132, 224, 288]) engine.spawnSnail(sx);
    for (const sx of [72, 168, 258]) engine.spawnSlug(sx);
    for (const x of [42, 118, 206, 282]) engine.spawnArthropod(x, engine.surfaceAt(x), 'cockroach');
    for (const x of [32, 92, 162, 238, 298]) engine.spawnArthropod(x, engine.surfaceAt(x), 'woodlouse');
    for (const x of [62, 142, 222, 272]) engine.spawnArthropod(x, engine.surfaceAt(x), 'millipede');
    for (let t = 0; t < 10; t++) {
      const tx = t < 5 ? 84 + t * 2.5 : 252 + (t - 5) * 2.5;
      engine.spawnArthropod(tx, engine.surfaceAt(tx) + 5 + (t % 3), 'termite');
    }
    engine.spawnArthropod(102, engine.surfaceAt(102), 'centipede');
    engine.spawnArthropod(246, engine.surfaceAt(246), 'centipede');
    engine.spawnArthropod(72, engine.surfaceAt(72), 'ground_beetle');
    engine.spawnArthropod(262, engine.surfaceAt(262), 'ground_beetle');
    engine.spawnArthropod(48, engine.surfaceAt(48), 'spider');
    engine.spawnArthropod(292, engine.surfaceAt(292), 'spider');
    engine.spawnMammal(96, engine.surfaceAt(96) + 8, 'mole');
    engine.spawnMammal(238, engine.surfaceAt(238) + 8, 'mole');
    engine.spawnMammal(64, engine.surfaceAt(64), 'wombat');
    engine.spawnMammal(282, engine.surfaceAt(282), 'quoll');
    for (const fx of [88, 148, 216, 272]) engine.spawnFrog(fx);
    engine.spawnRobin(58, 96);
    engine.spawnRobin(176, 92);
    engine.spawnRobin(268, 96);
    for (let i = 0; i < 7; i++) engine.spawnPondCritter(30 + engine.rng.ecology.next() * 260, 'tadpole');
    for (let i = 0; i < 4; i++) engine.spawnPondCritter(30 + engine.rng.ecology.next() * 260, 'strider');
    engine.spawnPollinator(70, 120, 'butterfly');
    engine.spawnPollinator(190, 116, 'butterfly');
    engine.spawnPollinator(128, 124, 'bee');
    engine.spawnPollinator(256, 120, 'bee');
    seedStarterRain(engine, 200);
  } else {
    engine.spawnPlant(112, 'moss', seedlingGrowth(0.25), 0.9);
    engine.spawnPlant(214, 'moss', seedlingGrowth(0.22), 0.85);
    seedStarterRain(engine, 210);
  }

  seedWormPopulation(engine, preset);
  updateMyceliumField(engine);
  updateLightField(engine);
  // Everything the preset injected is initial storage, not a flux.
  engine.resetLedger();
}

/**
 * Top up preset worm populations: worms are smaller now, so soil presets
 * carry several dozen. Positions/stages use the ecology RNG stream, so
 * populations are reproducible per seed. Empty World starts worm-free
 * (no soil yet); worms arrive via the brush or not at all.
 */
export function seedWormPopulation(engine: TerrariumEngine, preset: PresetId): void {
  const target =
    preset === 'basin' ? 38 : preset === 'floodplain' ? 36 : preset === 'oldgrowth' ? 42 : preset === 'terrace' ? 24 : preset === 'barren' ? 6 : 0;
  const speciesCycle: WormSpecies[] = [
    'nightcrawler', 'red_wiggler', 'pot_worm', 'red_wiggler',
    'nightcrawler', 'pot_worm', 'red_wiggler', 'pot_worm',
  ];
  let attempts = 0;
  let spawned = engine.worms.length;
  while (spawned < target && attempts < target * 6) {
    attempts++;
    const species = speciesCycle[attempts % speciesCycle.length];
    const x = 12 + engine.rng.ecology.next() * (engine.worldWidth - 24);
    const depth = species === 'nightcrawler' ? 9 + engine.rng.ecology.next() * 9 : species === 'red_wiggler' ? 3.5 + engine.rng.ecology.next() * 4 : 2 + engine.rng.ecology.next() * 3;
    const before = engine.worms.length;
    const stage: WormStage = engine.rng.ecology.next() < 0.45 ? 'Clitellate' : engine.rng.ecology.next() < 0.7 ? 'Adult' : 'Juvenile';
    engine.spawnWormSpecies(x, engine.surfaceAt(x) + depth, species, stage);
    if (engine.worms.length > before) spawned++;
  }
  const cocoonTarget = Math.floor(target / 5);
  for (let i = engine.wormCocoons.length; i < cocoonTarget; i++) {
    const x = 16 + engine.rng.ecology.next() * (engine.worldWidth - 32);
    const species = speciesCycle[i % speciesCycle.length];
    engine.wormCocoons.push({
      id: engine.nextFaunaId++,
      x,
      y: engine.surfaceAt(x) + 3 + engine.rng.ecology.next() * 6,
      species,
      incubation: engine.rng.ecology.next() * 8,
      duration: species === 'pot_worm' ? 9 : species === 'red_wiggler' ? 13 : 17,
    });
  }
}

export function seedStarterRain(engine: TerrariumEngine, count: number): void {
  for (let i = 0; i < count; i++) {
    engine.rain.push({
      x: engine.rng.weather.next() * engine.worldWidth,
      y: engine.rng.weather.next() * 116,
      vx: engine.params.wind * 0.14,
      vy: 42 + engine.rng.weather.next() * 20,
      size: (0.75 + engine.rng.weather.next() * 0.75) * SCALE.rain,
      alpha: 0.25 + engine.rng.weather.next() * 0.42,
      water: 0.024,
    });
  }
}

export function spawnBracketFungiForTrees(engine: TerrariumEngine): void {
  for (const p of engine.plants) {
    if (TREE_SPECIES_SET.has(p.species) && p.maturity > 0.5 && engine.rng.fungi.next() < 0.72) {
      const trunkNode = p.nodes.find((n) => n.kind === 'stem' && n.depth >= 1 && n.depth <= 3);
      if (!trunkNode) continue;
      const genet = engine.genets.length
        ? engine.genets.reduce((best, g) => (g.nodeCount > best.nodeCount ? g : best))
        : undefined;
      if (genet) {
        genet.reserveCarbon = Math.max(0, genet.reserveCarbon - MUSHROOM_CARBON);
        genet.mushroomsFruited++;
      }
      engine.mushrooms.push({
        id: engine.nextMushroomId++,
        x: trunkNode.x,
        y: trunkNode.y,
        colonyId: genet?.id ?? 1,
        age: 0,
        maturity: 0.82,
        targetHeight: 2.0,
        capRadius: (3.4 + engine.rng.fungi.next() * 1.4) * SCALE.mushroom,
        lean: 0,
        hueShift: (engine.rng.fungi.next() - 0.5) * 14,
        variant: 'bracket',
        sporesReleased: 0,
        attachedTreeId: p.id,
        attachedSide: engine.rng.fungi.next() < 0.5 ? -1 : 1,
      });
    }
  }
}
