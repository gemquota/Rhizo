/**
 * Plant spawning, colonisation, growth, mortality and morphology.
 *
 * Extracted from engine.ts in tranche 5 (performance/architecture).
 * Functions take the engine as their first argument (the fauna.ts
 * pattern); TerrariumEngine keeps thin delegating methods with the
 * original names/visibility. No behaviour change: bodies are the
 * original method bodies with `this.` rewritten to `engine.`.
 */
import type { TerrariumEngine } from './engine';
import { clamp, lerp, MAX_PLANTS, MAX_SPLASH, MUSHROOM_CARBON, TREE_SPECIES, TREE_SPECIES_SET, CLONAL_SPECIES_SET, SPECIES_TRAITS, computeGrowthStage, ROOT_TIP_SPEED } from './constants';
import { NITROGEN_SHARE, PHOSPHORUS_SHARE, SPECIES_NITROGEN_SHARE, phResponse, phStress, nitrogenAvailability, phosphorusAvailability, limitingNutrient } from './chemistry';
import { COLUMN_WIDTH, Material, PlantSpecies, Season, PlantNode, RootNode, Plant, DeathCause } from './types';
import { SCALE, plantScaleFor } from './scale';
import { lightResponse, lightStress, updateLightField } from './light';
import { TREE_MORPHOLOGY, leafMaxFor, stageSizeFactor } from './morphology';

// ---------------- 14-SPECIES PROCEDURAL FLORA ----------------

export function spawnPlant(engine: TerrariumEngine, x: number, species: PlantSpecies, initialGrowth = 0, customScale?: number, source: 'external' | 'clone' = 'external'): Plant | null {
  if (engine.plants.length >= MAX_PLANTS) return null;
  const gx = clamp(Math.floor(x), 4, engine.worldWidth - 5);
  const sy = engine.surfaceAt(gx);
  if (sy >= engine.worldHeight - 6 || sy < Math.floor(engine.worldHeight * 0.2)) return null;

  const scale = (customScale ?? (0.78 + engine.rng.plants.next() * 0.52)) * plantScaleFor(species);
  const foliageHue =
    species === 'pine'
      ? 136 + engine.rng.plants.next() * 14
      : species === 'birch'
        ? 94 + engine.rng.plants.next() * 16
        : species === 'willow'
          ? 98 + engine.rng.plants.next() * 16
          : species === 'anubias'
            ? 138 + engine.rng.plants.next() * 14
            : species === 'lily'
              ? 118 + engine.rng.plants.next() * 14
              : species === 'reed'
                ? 82 + engine.rng.plants.next() * 16
                : species === 'grass'
                  ? 96 + engine.rng.plants.next() * 20
                  : species === 'moss'
                    ? 104 + engine.rng.plants.next() * 18
                    : species === 'shrub'
                      ? 122 + engine.rng.plants.next() * 16
                      : 108 + engine.rng.plants.next() * 20;

  const flowerPalette = species === 'lily' ? [338, 48, 355, 290] : [345, 28, 48, 272, 198, 12];
  const flowerHue = flowerPalette[Math.floor(engine.rng.plants.next() * flowerPalette.length)];

  const maxNodes =
    species === 'oak'
      ? 138
      : species === 'pine'
        ? 118
        : species === 'birch' || species === 'aspen'
          ? 108
          : species === 'willow'
            ? 132
            : species === 'shrub'
              ? 36
              : species === 'bush'
                ? 34
                : species === 'vine'
                  ? 34
                  : species === 'agave'
                    ? 18
                    : species === 'grass'
                      ? 20
                      : species === 'fern'
                        ? 14
                        : species === 'anubias'
                          ? 14
                          : species === 'lily'
                            ? 8
                            : species === 'reed'
                              ? 14
                              : species === 'wildflower'
                                ? 14
                                : 26;

  // Vines try to latch onto nearby tree trunks!
  let climbTreeId: number | undefined;
  if (species === 'vine') {
    let bestDist = 18;
    for (const other of engine.plants) {
      if (TREE_SPECIES_SET.has(other.species)) {
        const d = Math.abs(other.baseX - gx);
        if (d < bestDist) {
          bestDist = d;
          climbTreeId = other.id;
        }
      }
    }
  }

  const plant: Plant = {
    id: engine.nextPlantId++,
    species,
    stage: initialGrowth > 0.5 ? 'Mature' : initialGrowth > 0.2 ? 'Vegetative' : 'Seedling',
    baseX: gx + 0.5,
    baseY: sy,
    scale,
    age: 0,
    health: 0.92,
    energy: 0.55,
    waterBuffer: 0.65,
    nitrogenBuffer: 0.6 * NITROGEN_SHARE,
    phosphorusBuffer: 0.6 * PHOSPHORUS_SHARE,
    biomass: 0,
    nitrogenStore: 0,
    phosphorusStore: 0,
    lifespan: SPECIES_TRAITS[species].lifespan * (0.85 + engine.rng.plants.next() * 0.3),
    stress: 0,
    stressWater: 0,
    stressWaterlogging: 0,
    stressNutrient: 0,
    stressPh: 0,
    rootPh: 6.4,
    limitingNutrient: 'balanced',
    stressLight: 0,
    stressAge: 0,
    stressExposure: { drought: 0, waterlogging: 0, starvation: 0, senescence: 0, shade: 0, ph: 0, burial: 0 },
    interceptedLight: 0,
    canopyHeight: 0,
    mycorrhizalLinks: 0,
    nutrientTarget: 0.75,
    fungalSupport: 0,
    fungalCarbonPaid: 0,
    fungalCarbonReceived: 0,
    fungalNitrogenReceived: 0,
    fungalPhosphorusReceived: 0,
    fungalWaterReceived: 0,
    maturity: 0,
    maxNodes,
    foliageHue,
    flowerHue,
    swayOffset: engine.rng.plants.next() * Math.PI * 2,
    litterTimer: 7 + engine.rng.plants.next() * 10,
    cloneTimer: 16 + engine.rng.plants.next() * 18,
    colonyId: CLONAL_SPECIES_SET.has(species) ? engine.nextColonyId++ : undefined,
    climbTreeId,
    nodes: [],
    roots: [],
    nextNodeId: 1,
    nextRootId: 1,
  };

  const isTree = TREE_SPECIES_SET.has(species);
  const initLen =
    species === 'pine'
      ? 8.5 * scale
      : species === 'birch' || species === 'aspen'
        ? 7.8 * scale
        : species === 'oak'
          ? 6.4 * scale
          : species === 'willow'
            ? 6.8 * scale
            : species === 'anubias'
              ? 1.5
              : species === 'lily'
                ? 1.0
                : 2.8 * scale;

  const baseAngle = -Math.PI * 0.5 + (engine.rng.plants.next() - 0.5) * (isTree ? 0.14 : 0.3);
  plant.nodes.push({
    id: plant.nextNodeId++,
    x: plant.baseX,
    y: plant.baseY,
    parentId: null,
    depth: 0,
    angle: baseAngle,
    length: 1.2,
    targetLength: initLen,
    thickness: species === 'oak' ? 3.8 * scale : species === 'birch' ? 2.1 * scale : isTree ? 2.8 * scale : 0.85,
    age: 0,
    isTip: true,
    isLeader: true,
    kind: species === 'fern' ? 'frond' : species === 'moss' ? 'mossStalk' : species === 'grass' ? 'grassBlade' : species === 'vine' ? 'vineSeg' : species === 'anubias' ? 'anubiasLeaf' : 'stem',
    hasLeaf: true, // leaves from emergence, never a leafless stem
    leafSide: 1,
    leafSize: species === 'anubias' ? 5.2 * scale : isTree ? 0.75 * scale : 2.2 * scale,
    leafGrowth: 0.55,
    leafAngle: baseAngle - 0.5,
    leafPhase: engine.rng.plants.next() * Math.PI * 2,
    hasFlower: false,
    flowerGrowth: 0,
    flowerHue,
    flowerPetals: species === 'lily' ? 9 : 6,
    senescence: 0,
    seedDropped: false,
    depthFactor: 0,
  });

  if (isTree) {
    // Seedling leaf pair: two small branches off the first node, each
    // bearing a leaf, so a tree is leafy from emergence.
    const morph = TREE_MORPHOLOGY[species];
    for (const side of [-1, 1]) {
      const ang = baseAngle + side * (morph?.branchAngle ?? 0.9) * 0.8;
      plant.nodes.push({
        id: plant.nextNodeId++,
        x: plant.baseX,
        y: plant.baseY,
        parentId: 1,
        depth: 1,
        angle: ang,
        length: 0.45,
        targetLength: 1.7 * scale,
        thickness: 0.4 * scale,
        age: 0,
        isTip: true,
        isLeader: false,
        kind: 'twig',
        hasLeaf: true,
        leafSide: side,
        leafSize: 0.75 * scale,
        leafGrowth: 0.6,
        leafAngle: ang + side * 0.45,
        leafPhase: engine.rng.plants.next() * Math.PI * 2,
        hasFlower: false,
        flowerGrowth: 0,
        flowerHue,
        flowerPetals: 5,
        senescence: 0,
        seedDropped: false,
        depthFactor: 0.1,
      });
    }
  }

  // Root crown: the single attachment point at the stem base. Every
  // primary root is a child of the crown, so the drawn root system
  // always connects to the trunk/stem at the soil surface (before
  // tranche 8 primaries were parentless endpoints offset below the
  // base and the renderer skipped them, leaving roots floating).
  const crownId = plant.nextRootId++;
  plant.roots.push({
    id: crownId,
    x: plant.baseX,
    y: plant.baseY + 0.12,
    parentId: null,
    depth: 0,
    angle: Math.PI * 0.5,
    thickness: (isTree ? 2.6 : 1.1) * SCALE.root,
    isTip: false,
    age: 0,
    mycorrhizal: false,
    order: 0,
    segLength: 0.12,
    growProgress: 1,
    bornAt: engine.simTime,
  });
  // Taproot primary from the crown.
  const tapAngle = Math.PI * 0.5 + (engine.rng.plants.next() - 0.5) * 0.22;
  plant.roots.push({
    id: plant.nextRootId++,
    x: plant.baseX + Math.cos(tapAngle) * 1.0,
    y: plant.baseY + 0.12 + Math.sin(tapAngle) * 1.0,
    parentId: crownId,
    depth: 1,
    angle: tapAngle,
    thickness: (isTree ? 2.1 : 0.9) * SCALE.root,
    isTip: true,
    age: 0,
    mycorrhizal: false,
    order: 0,
    segLength: 1,
    growProgress: 1,
    bornAt: engine.simTime,
  });

  // Seedlings start with a small fan of primaries, not one tap root.
  for (const dir of [-1, 1]) {
    const angle = Math.PI / 2 + dir * (0.62 + engine.rng.plants.next() * 0.25);
    const len = 1.15 * SCALE.root;
    plant.roots.push({
      id: plant.nextRootId++,
      x: plant.baseX + Math.cos(angle) * len,
      y: plant.baseY + 0.12 + Math.sin(angle) * len,
      parentId: crownId,
      depth: 0,
      angle,
      thickness: (isTree ? 1.25 : 0.62) * SCALE.root,
      isTip: true,
      age: 0,
      mycorrhizal: false,
      order: 0,
      segLength: len,
      growProgress: 0,
      bornAt: engine.simTime,
    });
  }
  engine.plants.push(plant);

  if (initialGrowth > 0) {
    // Trees get more fast-init steps so preset canopies start substantial
    // despite their much larger node budgets; they then keep growing for
    // a long time in the live simulation.
    const steps = Math.round(initialGrowth * (isTree ? 84 : 46));
    for (let s = 0; s < steps; s++) {
      advancePlant(engine, plant, 0.44, true);
    }
    if (initialGrowth <= 0.06) {
      // Seedling start: cap shoot/root size so fast-init branching
      // cannot push small-node-budget species (lily, fern, moss) past
      // seedling stage. Keeping the earliest nodes preserves parent
      // references; the plant then grows from here in live simulation.
      const nodeCap = isTree ? 3 : Math.max(1, Math.floor(plant.maxNodes * 0.18));
      if (plant.nodes.length > nodeCap) plant.nodes.length = nodeCap;
      if (plant.roots.length > 7) plant.roots.length = 7;
      for (const n of plant.nodes) n.isTip = n.isLeader || n.kind === 'twig';
      for (const r of plant.roots) r.isTip = r.id === plant.roots[plant.roots.length - 1].id;
    }
  }
  plant.maturity = clamp(plant.nodes.length / plant.maxNodes, 0, 1);
  plant.stage = computeGrowthStage(species, plant.maturity, plant.age);
  // Age and biomass consistent with how grown the plant starts. A
  // seedling is a small carbon/nutrient reserve.
  plant.age = Math.max(plant.age, initialGrowth * plant.lifespan * 0.04);
  const biomassFrac = 0.03 + 0.97 * Math.pow(Math.max(plant.maturity, initialGrowth * 0.72), 1.15);
  const individual = scale / plantScaleFor(species);
  plant.biomass = SPECIES_TRAITS[species].biomass * individual * individual * biomassFrac;
  plant.nitrogenStore = plant.biomass * 0.035 * NITROGEN_SHARE;
  plant.phosphorusStore = plant.biomass * 0.035 * PHOSPHORUS_SHARE;
  if (engine.ledgerActive && source === 'external') {
    // Runtime planting/germination imports the plant's initial stocks.
    // Clonal pups are re-accounted as a parent transfer by the caller.
    engine.recordFlux('carbon', 'plantingInput', plant.biomass, 'in');
    engine.recordFlux('biomass', 'plantingInput', plant.biomass, 'in');
    engine.recordFlux('nitrogen', 'plantingInput', plant.nitrogenBuffer + plant.nitrogenStore, 'in');
    engine.recordFlux('phosphorus', 'plantingInput', plant.phosphorusBuffer + plant.phosphorusStore, 'in');
    engine.recordFlux('water', 'plantingInput', plant.waterBuffer, 'in');
  }
  return plant;
}

export function tryNaturalColonization(engine: TerrariumEngine): void {
  if (engine.plants.length >= MAX_PLANTS - 14) return;
  if (engine.rng.plants.next() > 0.2 + (engine.params.seedDispersal / 100) * 0.8) return;
  const x = 10 + Math.floor(engine.rng.plants.next() * (engine.worldWidth - 20));
  const sy = engine.surfaceAt(x);
  if (sy >= engine.worldHeight - 6) return;
  const sw = engine.surfaceWaterAt(x);

  if (sw > 3.5) {
    tryGerminate(engine, x, engine.rng.plants.next() < 0.55 ? 'anubias' : 'lily');
    return;
  }
  if (sw > 0.5) {
    tryGerminate(engine, x, 'reed');
    return;
  }
  const idx = engine.cellIndexAt(x, sy);
  // Germination is moisture-gated: dry surface soil rarely establishes,
  // wet soil usually does. This is one path by which rainfall regime
  // changes community composition, not just adult stress.
  const org = engine.organic[idx];
  const pioneer = org < 0.16;
  if (engine.moisture[idx] < (pioneer ? 0.24 : 0.3)) return;
  if (
    engine.rng.plants.next() >
    clamp((engine.moisture[idx] - 0.24) / 0.32, pioneer ? 0.55 : 0.3, 1)
  ) {
    return;
  }
  // Ground-light gate: the canopy decides who can establish beneath it.
  // Light-demanders (grass/wildflower/tree seedlings) rarely germinate
  // in deep shade; shade-tolerant fern/moss establish preferentially
  // there. Ground light is the light field's per-column fraction.
  const groundLight = engine.groundLightAt(x);
  const deepShade = groundLight < 0.32;
  const species: PlantSpecies =
    deepShade && org >= 0.16
      ? engine.rng.plants.next() < 0.62
        ? 'fern'
        : 'moss'
      : org < 0.16
      ? 'moss'
      : org < 0.34
        ? engine.rng.plants.next() < 0.55
          ? 'grass'
          : 'wildflower'
        : engine.rng.plants.next() < 0.18
          ? TREE_SPECIES[Math.floor(engine.rng.plants.next() * TREE_SPECIES.length)]
          : engine.rng.plants.next() < 0.35
            ? 'fern'
            : engine.rng.plants.next() < 0.52
              ? 'shrub'
              : engine.rng.plants.next() < 0.72
                ? 'grass'
                : 'wildflower';
  tryGerminate(engine, x, species);
}

export function tryGerminate(engine: TerrariumEngine, x: number, species: PlantSpecies): void {
  if (engine.plants.length >= MAX_PLANTS) return;
  // pH gate: seeds of a species far from its pH optimum rarely
  // establish — one path by which targetPh sorts composition.
  const cellPh = engine.phField[engine.cellIndexAt(x, engine.surfaceAt(x) + 2)];
  if (engine.rng.plants.next() > 0.25 + 0.75 * phResponse(species, cellPh)) return;
  const minSpace = TREE_SPECIES_SET.has(species) ? 30 : species === 'shrub' || species === 'bush' ? 14 : 7;
  for (const p of engine.plants) {
    if (p.species === species && Math.abs(p.baseX - x) < minSpace) return;
    if (TREE_SPECIES_SET.has(species) && TREE_SPECIES_SET.has(p.species) && Math.abs(p.baseX - x) < 27) return;
  }
  spawnPlant(engine, x, species, 0.04);
}

export function updatePlants(engine: TerrariumEngine, dt: number): void {
  // Real canopy light field: leaf area attenuates incoming sunlight
  // row by row (Beer-Lambert, slanted beam), and each plant's
  // intercepted light is sampled at its own leaves. Taller plants
  // intercept first; understory lives on what gets through.
  updateLightField(engine);
  const plants = engine.plants;
  const n = plants.length;
  const dead = engine.deadPlantScratch;
  dead.length = 0;
  // Index loop with live length, matching for..of over an array that
  // advancePlant may append clonal daughters to. Appended plants use
  // the ground light at their column until the next light tick.
  for (let i = 0; i < plants.length; i++) {
    const p = plants[i];
    const light =
      i < n
        ? engine.lightByPlant[i]
        : engine.incomingLightNow * engine.groundLightAt(p.baseX);
    advancePlant(engine, p, dt, false, light);
    if (p.health <= 0.02 || p.age > p.lifespan * 1.3) dead.push(p);
  }
  for (const p of dead) killPlant(engine, p);
  if (dead.length > 0) {
    const deadIds = new Set(dead.map((p) => p.id));
    engine.plants = engine.plants.filter((p) => !deadIds.has(p.id));
    engine.soilDirty = true;
  }
}

/**
 * Remove a dead plant, returning its stocks to the soil: root carbon into
 * the cells its roots occupied, shoot carbon as surface litter/organic
 * matter around the base, tissue nutrients to the root zone, and stored
 * water to soil moisture. References from hyphae, pollinators, bracket
 * fungi, vines and clonal daughters are cleared so nothing dangles.
 */
export function killPlant(engine: TerrariumEngine, p: Plant): void {
  const exposure = p.stressExposure;
  const shadeExposure = exposure.shade ?? 0;
  const phExposure = exposure.ph ?? 0;
  const burialExposure = exposure.burial ?? 0;
  const cause: DeathCause =
    p.age > p.lifespan * 0.92 &&
    exposure.senescence >=
      Math.max(exposure.drought, exposure.waterlogging, exposure.starvation, shadeExposure, phExposure) * 0.6
      ? 'senescence'
      : burialExposure >= Math.max(exposure.drought, exposure.waterlogging, exposure.starvation, shadeExposure, phExposure) && burialExposure > 0
        ? 'burial'
        : exposure.waterlogging >= Math.max(exposure.drought, exposure.starvation, shadeExposure, phExposure)
        ? 'waterlogging'
        : exposure.drought >= Math.max(exposure.starvation, shadeExposure, phExposure)
          ? 'drought'
          : phExposure >= Math.max(exposure.starvation, shadeExposure)
            ? 'ph'
            : shadeExposure > exposure.starvation
              ? 'shade'
              : 'starvation';
  engine.ledger.plantDeathsByCause[cause]++;

  const distribute = (
    field: Float32Array,
    cells: number[],
    amount: number,
  ): number => {
    // Returns the amount that could not be placed (field caps full).
    let remaining = amount;
    const unique = [...new Set(cells)];
    for (let pass = 0; pass < 4 && remaining > 1e-9 && unique.length > 0; pass++) {
      const share = remaining / unique.length;
      for (const ci of unique) {
        if (remaining <= 1e-9) break;
        const overflow = engine.addToField(field, ci, Math.min(share, remaining));
        remaining -= Math.min(share, remaining) - overflow;
      }
    }
    return remaining;
  };

  // Root cells expanded to their 2x2 blocks and surface span in
  // columns/rows: distribute() shares mass over 4x the cells, so
  // per-cell concentration rises match the 320x340 grid.
  const rootCells = p.roots.flatMap((r) => {
    const base = engine.blockBase(engine.cellIndexAt(r.x, r.y));
    return [base, base + 1, base + engine.width, base + engine.width + 1];
  });
  const gx = engine.colAt(p.baseX);
  const radius = TREE_SPECIES_SET.has(p.species) ? 30 : 16;
  const surfaceCells: number[] = [];
  for (let x = Math.max(0, gx - radius); x <= Math.min(engine.width - 1, gx + radius); x++) {
    for (let dy = 0; dy < 8; dy++) {
      const y = engine.surfaceY[x] + dy;
      if (y < engine.height && engine.material[engine.idx(x, y)] !== Material.Air && engine.material[engine.idx(x, y)] !== Material.Bedrock) {
        surfaceCells.push(engine.idx(x, y));
      }
    }
  }

  const rootCarbon = p.biomass * 0.38;
  const shootCarbon = p.biomass - rootCarbon;
  let carbonOverflow = distribute(engine.organic, rootCells.length ? rootCells : surfaceCells, rootCarbon);
  carbonOverflow += distribute(engine.organic, surfaceCells.length ? surfaceCells : rootCells, shootCarbon);
  const carbonReturned = p.biomass - carbonOverflow;
  engine.recordFlux('biomass', 'deathReturn', p.biomass, 'out');
  engine.recordFlux('carbon', 'deathReturn', carbonReturned, 'internal');
  if (carbonOverflow > 0) engine.recordFlux('carbon', 'clampOverflow', carbonOverflow, 'out');

  const nitrogenTotal = p.nitrogenBuffer + p.nitrogenStore;
  const phosphorusTotal = p.phosphorusBuffer + p.phosphorusStore;
  const nitrogenOverflow = distribute(engine.nitrogen, rootCells.length ? rootCells : surfaceCells, nitrogenTotal);
  const phosphorusOverflow = distribute(engine.phosphorus, rootCells.length ? rootCells : surfaceCells, phosphorusTotal);
  engine.recordFlux('nitrogen', 'deathReturn', nitrogenTotal - nitrogenOverflow, 'internal');
  engine.recordFlux('phosphorus', 'deathReturn', phosphorusTotal - phosphorusOverflow, 'internal');
  if (nitrogenOverflow > 0) engine.recordFlux('nitrogen', 'clampOverflow', nitrogenOverflow, 'out');
  if (phosphorusOverflow > 0) engine.recordFlux('phosphorus', 'clampOverflow', phosphorusOverflow, 'out');

  const waterOverflow = distribute(engine.moisture, surfaceCells.length ? surfaceCells : rootCells, p.waterBuffer);
  engine.recordFlux('water', 'deathReturn', p.waterBuffer - waterOverflow, 'internal');
  if (waterOverflow > 0) {
    const runoffDepth = engine.addSurfaceWater(gx, waterOverflow / COLUMN_WIDTH);
    if (runoffDepth > 0) engine.recordFlux('water', 'runoff', runoffDepth * COLUMN_WIDTH, 'out');
  }

  for (const h of engine.hyphae) {
    if (h.dockedPlantId === p.id) {
      h.dockedPlantId = null;
      engine.dockedHyphaCount--;
    }
  }
  for (const b of engine.pollinators) {
    if (b.targetPlantId === p.id) b.targetPlantId = null;
  }
  for (let i = engine.mushrooms.length - 1; i >= 0; i--) {
    const m = engine.mushrooms[i];
    if (m.attachedTreeId === p.id) {
      const ci = engine.cellIndexAt(p.baseX, engine.surfaceAt(p.baseX));
      const overflow = engine.addToBlock(engine.organic, ci, MUSHROOM_CARBON);
      if (overflow > 0) engine.recordFlux('carbon', 'clampOverflow', overflow, 'out');
      engine.mushrooms.splice(i, 1);
    }
  }
  for (const other of engine.plants) {
    if (other.climbTreeId === p.id) other.climbTreeId = undefined;
    if (other.motherId === p.id) {
      other.motherId = undefined;
      other.motherX = undefined;
      other.motherY = undefined;
    }
  }
  p.biomass = 0;
  p.waterBuffer = 0;
  p.nitrogenBuffer = 0;
  p.phosphorusBuffer = 0;
  p.nitrogenStore = 0;
  p.phosphorusStore = 0;
}

export function advancePlant(engine: TerrariumEngine, p: Plant, dt: number, fastInit: boolean, light = 0): void {
  p.age += dt;
  const gx = engine.colAt(p.baseX);
  const sy = engine.surfaceAt(p.baseX);
  // Anchored at the root crown: deposition does NOT lift the plant
  // (that teleport separated shoot from roots). The plant must grow
  // stem to keep its tip above accumulating sediment, at a carbon
  // cost, at a species-specific elongation rate; prolonged deep
  // burial stresses it and buried stems throw adventitious roots.
  const burialDepth = Math.max(0, p.baseY - sy); // surface rose above crown
  p.burialDepth = burialDepth;
  if (!fastInit && burialDepth > 0.4) {
    const elongRate =
      p.species === 'willow' || p.species === 'reed' || p.species === 'anubias' || p.species === 'lily' ? 0.55
      : p.species === 'aspen' || p.species === 'birch' ? 0.34
      : p.species === 'oak' ? 0.26
      : p.species === 'pine' ? 0.1
      : p.species === 'agave' ? 0.05
      : 0.3;
    const tolerance =
      p.species === 'willow' || p.species === 'reed' ? 11
      : p.species === 'pine' || p.species === 'agave' ? 3.5
      : p.species === 'oak' ? 7
      : 5.5;
    // Elongate leader/stem segments upward through the sediment.
    let grew = 0;
    for (const n of p.nodes) {
      if (n.kind === 'stem' || n.isLeader) {
        const add = elongRate * dt * 0.35;
        n.targetLength += add;
        n.length += add;
        grew += add;
      }
    }
    if (grew > 0 && p.biomass > 0.05) {
      const cost = Math.min(p.biomass * 0.2, grew * 0.006 * p.scale);
      p.biomass -= cost;
      engine.recordFlux('carbon', 'stemElongation', cost, 'out');
      engine.recordFlux('biomass', 'stemElongation', cost, 'out');
    }
    p.burialTimer = (p.burialTimer ?? 0) + dt;
    // Adventitious rooting migrates the effective crown upward over
    // time, so sustained burial is eventually escaped, not permanent.
    if ((p.burialTimer ?? 0) > 25) {
      p.baseY = Math.max(sy, p.baseY - dt * elongRate * 0.45);
    }
    if (burialDepth > tolerance) {
      const excess = Math.min(2, (burialDepth - tolerance) / tolerance);
      p.stressExposure.burial = (p.stressExposure.burial ?? 0) + dt * excess;
      p.health = Math.max(0, p.health - dt * 0.0012 * excess);
    }
    // Adventitious roots from buried stem nodes after sustained
    // burial; propensity willow/aspen high, oak moderate, pine low.
    const propensity =
      p.species === 'willow' || p.species === 'aspen' ? 0.05
      : p.species === 'oak' || p.species === 'birch' ? 0.02
      : p.species === 'pine' ? 0.004
      : 0.015;
    if ((p.burialTimer ?? 0) > 25 && engine.rng.plants.next() < dt * propensity * 4) {
      const buried = p.nodes.filter((n) => (n.kind === 'stem' || n.isLeader) && n.y > sy);
      const node = buried[Math.floor(engine.rng.plants.next() * Math.max(1, buried.length))];
      if (node && p.roots.length < 360) {
        const ang = Math.PI / 2 + (engine.rng.plants.next() - 0.5) * 1.6;
        p.roots.push({
          id: p.nextRootId++,
          x: clamp(node.x + Math.cos(ang) * 1.4, 2, engine.worldWidth - 3),
          y: clamp(Math.max(node.y, sy) + Math.sin(ang) * 1.4, sy + 0.6, engine.worldHeight - 5),
          parentId: p.roots[0]?.id ?? null,
          depth: 1,
          angle: ang,
          thickness: 0.7 * SCALE.root,
          isTip: true,
          age: 0,
          mycorrhizal: false,
          order: 0,
          segLength: 1.4,
          growProgress: 0,
          bornAt: engine.simTime,
        });
      }
    }
  } else {
    p.burialTimer = Math.max(0, (p.burialTimer ?? 0) - dt * 0.5);
  }
  // Root crown stays glued to the stem base (anchored, never lifted).
  const crown = p.roots[0];
  if (crown && crown.parentId === null) {
    crown.x = p.baseX;
    crown.y = p.baseY + 0.12;
  }
  const traits = SPECIES_TRAITS[p.species];
  const isTree = TREE_SPECIES_SET.has(p.species);
  const isAquatic = p.species === 'anubias' || p.species === 'lily';
  const sun = 0.25 + (engine.params.sunlight / 100) * 0.95;
  const growthSlider = 0.25 + (engine.params.growthRate / 100) * 1.45;
  // Season warmth/fall factor, inlined from getSeason() to avoid an
  // object allocation per plant per tick; values are identical.
  const dayOfYear = Math.floor(engine.simTime * 1.8) % 365;
  const seasonWarmth = dayOfYear < 91 ? 0.72 : dayOfYear < 182 ? 1.0 : dayOfYear < 273 ? 0.65 : 0.35;
  const seasonFallFactor = dayOfYear < 182 ? 0 : dayOfYear < 273 ? (dayOfYear - 182) / 91 : 0.22;

  // One pass over the roots collects moisture/nutrient means, uptake
  // capacities (same per-accumulator summation order as the separate
  // loops this replaces) and each root's cell index for the uptake
  // passes below, instead of recomputing clamped indices four times.
  const W = engine.width;
  const H = engine.height;
  const moisture = engine.moisture;
  const nitrogen = engine.nitrogen;
  const phosphorus = engine.phosphorus;
  const myceliumField = engine.myceliumField;
  void myceliumField;
  // Mycorrhizal conductance is earned: it scales with mycelium activity
  // and this plant's recent fungal trade support, so switching fungi
  // off (or starving them) removes the benefit instead of leaving a
  // permanent free bonus on flagged roots.
  const mycoAct = engine.params.myceliumActivity / 100;
  const mycoSupport = mycoAct * (0.25 + 0.75 * clamp(p.fungalSupport || 0, 0, 1));
  const mycoWilting = 0.12 - 0.03 * mycoSupport;
  const mycoWaterCoeff = 0.0024 + 0.0011 * mycoSupport;
  const mycoNutrientCoeff = 0.00062 + 0.0012 * mycoSupport; // tranche 7: root conductance scarce enough for N/P limitation to bind
  if (p.roots.length > engine.rootCellScratch.length) {
    engine.rootCellScratch = new Int32Array(p.roots.length * 2);
  }
  const rootCells = engine.rootCellScratch;
  let mycoCount = 0;
  let rootMoisture = 0;
  let rootOxygen = 0;
  let rootNitrogen = 0;
  let rootPhosphorus = 0;
  let rootPhSum = 0;
  let waterCapacity = 0;
  let nitrogenCapacity = 0;
  let phosphorusCapacity = 0;
  for (let ri2 = 0; ri2 < p.roots.length; ri2++) {
    const r = p.roots[ri2];
    const rx = Math.floor(r.x * 2);
    const ry = Math.floor(r.y * 2);
    const ri = (ry < 0 ? 0 : ry > H - 1 ? H - 1 : ry) * W + (rx < 0 ? 0 : rx > W - 1 ? W - 1 : rx);
    rootCells[ri2] = ri;
    rootMoisture += moisture[ri];
    rootOxygen += engine.oxygenField[ri];
    rootNitrogen += nitrogen[ri];
    rootPhosphorus += phosphorus[ri];
    rootPhSum += engine.phField[ri];
    if (r.mycorrhizal) mycoCount++;
    // Tip extension advances in the model at a bounded speed; a root
    // section grows continuously from its parent instead of appearing
    // whole. Uptake from a still-extending tip scales with progress.
    if (!fastInit && (r.growProgress ?? 1) < 1) {
      r.growProgress = Math.min(1, (r.growProgress ?? 1) + (ROOT_TIP_SPEED * dt * engine.plantGrowthScale * 2) / Math.max(0.5, r.segLength ?? 2.5));
    }
    if (!fastInit) {
      // Root conductance acts on water above the wilting point
      // (~0.12 moisture is held too tightly for roots to extract), and
      // is low enough that a drying root zone genuinely cannot meet
      // transpiration demand. Mycorrhizal roots conduct better and
      // reach slightly drier soil, but still deplete what they take.
      waterCapacity +=
        Math.max(0, moisture[ri] - (r.mycorrhizal ? mycoWilting : 0.12)) *
        (r.mycorrhizal ? mycoWaterCoeff : 0.0024) * dt * 10;
      // Uptake capacity per nutrient, scaled by pH availability at
      // this root cell (P fixes strongly away from pH 6.5) and by
      // fine-root order (rootlets absorb more per segment).
      const cellPh = engine.phField[ri];
      const orderWeight = (r.order ?? 0) === 0 ? 0.65 : (r.order ?? 0) === 1 ? 1.0 : 1.3;
      const tipWeight = 0.35 + 0.65 * (r.growProgress ?? 1);
      const coeff = (r.mycorrhizal ? mycoNutrientCoeff : 0.00045) * dt * 10 * orderWeight * tipWeight;
      nitrogenCapacity += nitrogen[ri] * coeff * nitrogenAvailability(cellPh);
      phosphorusCapacity += phosphorus[ri] * coeff * phosphorusAvailability(cellPh);
    }
  }
  p.mycorrhizalLinks = mycoCount;
  const rootCount = Math.max(1, p.roots.length);
  rootMoisture /= rootCount;
  rootOxygen /= rootCount;
  rootNitrogen /= rootCount;
  rootPhosphorus /= rootCount;
  const rootPh = rootPhSum / rootCount;
  p.rootPh = rootPh;
  const speciesPhResponse = phResponse(p.species, rootPh);
  if (isAquatic || p.species === 'reed') {
    rootMoisture = Math.max(rootMoisture, clamp(engine.surfaceWater[gx] / 3, 0, 1));
  }

  let growthFactor = 1.25;
  if (!fastInit) {
    // ---- Conserving uptake, transpiration and nutrient incorporation ----
    let leafArea = 0;
    for (const n of p.nodes) {
      if (n.hasLeaf) leafArea += n.leafGrowth * n.leafSize;
    }
    leafArea = leafArea / 50 + p.maturity * 0.35;
    const tempFactor = 0.55 + (engine.params.temperature / 100) * 0.9;
    // Transpiration demand scales with canopy (leaf area) and species
    // water need, driven by sun/temperature/season. Calibrated so a
    // mature forest transpires on the order of the default rainfall
    // input (~1.5 budget units/s across a preset) instead of a tenth
    // of it — that is what lets zero rain dry the root zone.
    const transpRate =
      (isTree ? 0.058 : p.species === 'shrub' || p.species === 'bush' || p.species === 'vine' ? 0.031 : 0.016) *
      (0.3 + p.maturity * 0.9) *
      (0.55 + Math.min(leafArea, 1.2) * 0.45) *
      traits.waterNeed * 1.6 *
      sun * (0.45 + 0.55 * clamp(light, 0, 1)) * tempFactor * (0.45 + seasonWarmth * 0.65) *
      (0.45 + p.health * 0.55) *
      (isAquatic ? 0.35 : 1);
    const waterTarget = 0.55 + traits.waterNeed * 0.55;
    const waterDemand = transpRate * dt + Math.max(0, waterTarget - p.waterBuffer) * 0.1 * dt;
    // Nutrient demand scales with size/canopy: a mature tree needs a
    // larger buffer and incorporates faster than a seedling, so soil
    // nutrients genuinely constrain growth and fungal delivery (which
    // bypasses root conductance) has measurable value.
    const nutrientTarget = clamp(
      0.62 + Math.sqrt(Math.max(0, p.biomass)) * 0.13 + leafArea * 0.16,
      0.62,
      1.55,
    );
    p.nutrientTarget = nutrientTarget;
    const incorporationRate = p.biomass * 0.0002 + leafArea * 0.001;
    // Per-nutrient demand at tissue ratio; pH response scales uptake
    // efficiency (roots in hostile pH absorb poorly even when soil
    // pools are rich).
    const nShare = SPECIES_NITROGEN_SHARE[p.species];
    const pShare = 1 - nShare;
    const nitrogenTarget = nutrientTarget * nShare;
    const phosphorusTarget = nutrientTarget * pShare;
    const uptakeEfficiency = 0.5 + 0.5 * speciesPhResponse;
    const nitrogenDemand =
      (incorporationRate * nShare * dt +
        Math.max(0, nitrogenTarget - p.nitrogenBuffer) * 0.08 * dt) * uptakeEfficiency;
    const phosphorusDemand =
      (incorporationRate * pShare * dt +
        Math.max(0, phosphorusTarget - p.phosphorusBuffer) * 0.08 * dt) * uptakeEfficiency;

    // Extract from root cells in proportion to each root's capacity
    // (computed in the root pass above). Mycorrhizal roots extract
    // faster and from lower concentrations, but every unit taken still
    // leaves the soil cell. Per-root caps are recomputed here from the
    // live cell values, exactly as before, so roots sharing a cell see
    // each other's extraction.
    let waterUptake = 0;
    let nitrogenUptake = 0;
    let phosphorusUptake = 0;
    if (waterCapacity > 0 && waterDemand > 0) {
      const total = Math.min(waterDemand, waterCapacity);
      for (let ri2 = 0; ri2 < p.roots.length; ri2++) {
        const r = p.roots[ri2];
        const ci = rootCells[ri2];
        const waterCap =
          Math.max(0, moisture[ci] - (r.mycorrhizal ? mycoWilting : 0.12)) *
          (r.mycorrhizal ? mycoWaterCoeff : 0.0024) * dt * 10;
        // Mass taken from the root's 2x2 block (one square unit):
        // same mass and concentration deltas as one old cell.
        const take = engine.takeFromBlock(
          moisture,
          ci,
          Math.min(Math.max(0, moisture[ci] - 0.08) * 0.5, (total * waterCap) / waterCapacity),
          0.08,
        );
        waterUptake += take;
      }
    }
    if ((isAquatic || p.species === 'reed') && waterUptake < waterDemand) {
      const take = Math.min(engine.surfaceWater[gx] * COLUMN_WIDTH, waterDemand - waterUptake);
      engine.surfaceWater[gx] -= take / COLUMN_WIDTH;
      waterUptake += take;
    }
    const uptakeFromRoots = (
      field: Float32Array,
      capacity: number,
      demand: number,
      availability: (ph: number) => number,
    ): number => {
      if (capacity <= 0 || demand <= 0) return 0;
      const total = Math.min(demand, capacity);
      let uptake = 0;
      for (let ri2 = 0; ri2 < p.roots.length; ri2++) {
        const r = p.roots[ri2];
        const ci = rootCells[ri2];
        const orderWeight = (r.order ?? 0) === 0 ? 0.65 : (r.order ?? 0) === 1 ? 1.0 : 1.3;
        const tipWeight = 0.35 + 0.65 * (r.growProgress ?? 1);
        const cap =
          field[ci] * (r.mycorrhizal ? mycoNutrientCoeff : 0.00045) * dt * 10 *
          orderWeight * tipWeight * availability(engine.phField[ci]);
        const take = engine.takeFromBlock(
          field,
          ci,
          Math.min(field[ci] * 0.5, (total * cap) / capacity),
        );
        uptake += take;
      }
      return uptake;
    };
    nitrogenUptake = uptakeFromRoots(nitrogen, nitrogenCapacity, nitrogenDemand, nitrogenAvailability);
    phosphorusUptake = uptakeFromRoots(phosphorus, phosphorusCapacity, phosphorusDemand, phosphorusAvailability);
    if (waterUptake > 0) engine.recordFluxKey('water.rootUptake', 'water', waterUptake, 'internal');
    if (nitrogenUptake > 0) engine.recordFluxKey('nitrogen.rootUptake', 'nitrogen', nitrogenUptake, 'internal');
    if (phosphorusUptake > 0) engine.recordFluxKey('phosphorus.rootUptake', 'phosphorus', phosphorusUptake, 'internal');

    const transpired = Math.min(p.waterBuffer + waterUptake, transpRate * dt);
    p.waterBuffer = clamp(p.waterBuffer + waterUptake - transpired, 0, 1.6);
    if (transpired > 0) engine.recordFluxKey('water.transpiration', 'water', transpired, 'out');
    // Incorporation into tissue at fixed N:P stoichiometry, limited
    // by whichever buffer is scarcer (Liebig at the tissue level too).
    const incorporatedTotal = Math.min(
      incorporationRate * dt,
      (p.nitrogenBuffer + nitrogenUptake) / nShare,
      (p.phosphorusBuffer + phosphorusUptake) / pShare,
    );
    const incorporatedN = incorporatedTotal * nShare;
    const incorporatedP = incorporatedTotal * pShare;
    p.nitrogenBuffer = clamp(p.nitrogenBuffer + nitrogenUptake - incorporatedN, 0, 1.6);
    p.phosphorusBuffer = clamp(p.phosphorusBuffer + phosphorusUptake - incorporatedP, 0, 1.6);
    p.nitrogenStore += incorporatedN;
    p.phosphorusStore += incorporatedP;
    if (incorporatedN > 0) engine.recordFluxKey('nitrogen.incorporation', 'nitrogen', incorporatedN, 'internal');
    if (incorporatedP > 0) engine.recordFluxKey('phosphorus.incorporation', 'phosphorus', incorporatedP, 'internal');

    // ---- Plant water status: drought and waterlogging ----
    // Drought is driven primarily by root-zone moisture relative to the
    // species' adapted moisture (waterNeed), with the stored-water
    // buffer as a secondary term. Previously the buffer term alone
    // exceeded the stress threshold, so a full buffer meant zero
    // drought stress no matter how dry the soil became.
    const bufferRatio = clamp(p.waterBuffer / Math.max(0.2, waterTarget), 0, 1.2);
    const rootRatio = rootMoisture / Math.max(0.12, traits.waterNeed);
    const waterAvail = clamp(0.72 * Math.sqrt(Math.max(0, rootRatio)) + 0.28 * bufferRatio, 0, 1.2);
    const droughtStress = clamp((0.95 - waterAvail) / 0.55, 0, 1);
    // Waterlogging: sustained saturation above the species' tolerance,
    // amplified by low root-zone oxygen (anoxia), plus base submergence
    // for species not adapted to standing water.
    const saturationStress = clamp((rootMoisture - traits.wetTolerance) / 0.22, 0, 1);
    const anoxia = clamp((0.4 - rootOxygen) / 0.4, 0, 1);
    const submergence =
      isAquatic || p.species === 'reed'
        ? 0
        : clamp((engine.surfaceWater[gx] - 1.0) / 2.6, 0, 1) * (1.05 - traits.wetTolerance);
    const waterloggingStress = clamp(
      Math.max(saturationStress * (0.45 + 0.55 * anoxia), submergence),
      0,
      1,
    );
    const waterStress = Math.max(droughtStress, waterloggingStress);

    // ---- Photosynthesis and respiration (carbon/biomass budget) ----
    // Intercepted light from the canopy field, through a saturating
    // species response: shade-tolerant species saturate in dim light,
    // light-demanders keep responding to full sun but starve in shade.
    const lightAvailable = clamp(light, 0, 1.15);
    const photoResponse = lightResponse(lightAvailable, traits.shadeTolerance);
    const waterFactor = (0.25 + 0.75 * clamp(bufferRatio, 0, 1)) * (1 - 0.8 * waterStress);
    // Liebig: growth limited by the scarcer nutrient relative to target.
    const nitrogenFill = p.nitrogenBuffer / Math.max(0.05, nitrogenTarget);
    const phosphorusFill = p.phosphorusBuffer / Math.max(0.02, phosphorusTarget);
    p.limitingNutrient = limitingNutrient(nitrogenFill, phosphorusFill);
    const nutrientFactor = clamp(Math.min(nitrogenFill, phosphorusFill), 0, 1);
    const individual = p.scale / plantScaleFor(p.species);
    const biomassCap = traits.biomass * individual * individual * 1.5;
    const grossRate =
      leafArea * 0.010 * (0.06 + photoResponse) * (0.25 + waterFactor * 0.75) *
      (0.5 + nutrientFactor * 0.5) * (0.68 + 0.32 * speciesPhResponse) * growthSlider * (0.5 + seasonWarmth * 0.6) *
      clamp(1 - p.biomass / Math.max(0.1, biomassCap), 0.04, 1) * (0.35 + p.health * 0.65);
    const respirationRate = p.biomass * 0.00022 * tempFactor;
    const gross = grossRate * dt;
    const respiredWanted = respirationRate * dt;
    const newBiomass = Math.max(0, p.biomass + gross - respiredWanted);
    const respired = gross + p.biomass - newBiomass;
    p.biomass = newBiomass;
    if (gross > 0) {
      engine.recordFluxKey('carbon.photosynthesis', 'carbon', gross, 'in');
      engine.recordFluxKey('biomass.photosynthesis', 'biomass', gross, 'in');
    }
    if (respired > 0) {
      engine.recordFluxKey('carbon.plantRespiration', 'carbon', respired, 'out');
      engine.recordFluxKey('biomass.plantRespiration', 'biomass', respired, 'out');
    }
    p.energy = clamp(0.2 + p.health * 0.55 + waterFactor * 0.25, 0, 1.2);

    // ---- Stress, health and senescence ----
    const nitrogenAvail = clamp(0.6 * nitrogenFill + 0.4 * (rootNitrogen / 0.29), 0, 1.2);
    const phosphorusAvail = clamp(0.6 * phosphorusFill + 0.4 * (rootPhosphorus / 0.11), 0, 1.2);
    const nutrientAvail = Math.min(nitrogenAvail, phosphorusAvail);
    p.stressWater = droughtStress;
    p.stressWaterlogging = waterloggingStress;
    p.stressNutrient = clamp((0.42 - nutrientAvail) / 0.42, 0, 1);
    p.stressPh = phStress(p.species, rootPh);
    p.stressLight = lightStress(lightAvailable, traits.lightNeed, traits.shadeTolerance);
    const ageFrac = p.age / Math.max(1, p.lifespan);
    p.stressAge = clamp((ageFrac - 0.72) / 0.38, 0, 1);
    p.stress = clamp(
      0.42 * waterStress + 0.3 * p.stressNutrient + 0.2 * p.stressLight + 0.4 * p.stressAge +
        0.26 * p.stressPh +
        0.3 * Math.max(waterStress, p.stressNutrient, p.stressAge, p.stressLight * 0.85, p.stressPh * 0.9),
      0,
      1,
    );
    p.stressExposure.drought += p.stressWater * dt;
    p.stressExposure.waterlogging += p.stressWaterlogging * dt;
    p.stressExposure.starvation += p.stressNutrient * dt;
    p.stressExposure.senescence += p.stressAge * dt;
    p.stressExposure.shade = (p.stressExposure.shade ?? 0) + p.stressLight * dt;
    p.stressExposure.ph = (p.stressExposure.ph ?? 0) + p.stressPh * dt;
    if (p.stress > 0.34) {
      p.health -= (p.stress - 0.34) * 0.016 * dt * (p.maturity < 0.15 ? 1.5 : 1);
    } else if (p.stress < 0.2) {
      p.health += (1 - p.health) * 0.012 * dt * 10 * 0.1;
    }
    p.health = clamp(p.health, 0, 1);

    growthFactor = clamp(
      (0.3 + p.waterBuffer * 0.55) * (0.3 + Math.min(p.nitrogenBuffer / NITROGEN_SHARE, p.phosphorusBuffer / PHOSPHORUS_SHARE) * 0.55) *
        (0.68 + 0.32 * speciesPhResponse) * sun * growthSlider *
        (1 + 0.95 * clamp(p.fungalSupport || 0, 0, 1) * mycoAct) *
        (0.2 + p.health * 0.8) * (0.3 + 0.7 * photoResponse) *
        (1 - 0.7 * waterStress),
      0.04,
      2.8,
    ) * engine.plantGrowthScale;
  }

  for (const n of p.nodes) {
    n.age += dt;
    // Mature trees keep expanding their canopy slowly after reaching the
    // node cap: branch segments and leaves continue to enlarge.
    if (!fastInit && isTree && p.nodes.length >= p.maxNodes && p.health > 0.45 && (n.kind === 'branch' || n.kind === 'twig')) {
      n.targetLength = Math.min(9.5 * p.scale, n.targetLength + dt * 0.006 * growthFactor);
      if (n.hasLeaf) n.leafSize = Math.min(6.2 * p.scale, n.leafSize + dt * 0.004 * growthFactor);
    }
    const effTarget = isTree ? n.targetLength * stageSizeFactor(p) : n.targetLength;
    if (n.length < effTarget) {
      n.length = Math.min(effTarget, n.length + dt * growthFactor * (isTree ? 0.72 : 1.1));
    }
    if (n.hasLeaf) {
      // Leaves unfurl from dots; max size grows with the tree.
      const leafMax = leafMaxFor(p);
      if (n.leafSize < leafMax) {
        n.leafSize = Math.min(leafMax, n.leafSize + dt * growthFactor * 0.06 * p.scale);
      }
      if (n.leafGrowth < 1) {
        n.leafGrowth = Math.min(1, n.leafGrowth + dt * growthFactor * 0.22);
      }
    }
    if (n.hasFlower && n.flowerGrowth < 1) {
      n.flowerGrowth = Math.min(1, n.flowerGrowth + dt * growthFactor * 0.22);
    }
    if (isTree && n.kind === 'stem') {
      // Secondary thickening continues for the tree's whole life, slowly.
      n.thickness = Math.min(9.4 * p.scale, n.thickness + dt * 0.015 * growthFactor * (1 - n.depthFactor * 0.65));
    }
    n.senescence = fastInit ? 0 : clamp(p.stressAge * 0.8 + (1 - p.health) * 0.35, 0, 1);
  }

  for (const n of p.nodes) {
    if (n.parentId === null) {
      n.x = p.baseX;
      n.y = p.baseY;
    } else {
      // Node ids are issued sequentially from 1 and nodes are never
      // removed, so the parent normally sits at parentId - 1; fall back
      // to a search if a restored snapshot ever breaks that layout.
      let parent = p.nodes[n.parentId - 1];
      if (!parent || parent.id !== n.parentId) {
        parent = p.nodes.find((candidate) => candidate.id === n.parentId) as PlantNode;
      }
      if (parent) {
        n.x = parent.x + Math.cos(parent.angle) * parent.length;
        n.y = parent.y + Math.sin(parent.angle) * parent.length;
      }
    }
  }

  if (!fastInit) {
    // Structural (order-0/1) roots thicken slowly with age; fine
    // laterals stay fine — the taper gradient of a real root system.
    for (const r of p.roots) {
      r.age += dt;
      if ((r.order ?? 0) <= 1 && r.depth <= 6) {
        r.thickness = Math.min((isTree ? 3.8 : 1.6) * SCALE.root, r.thickness + dt * 0.0035 * growthFactor);
      }
    }
    // Fine-root turnover: old order>=3 tips die back and are replaced
    // by new foraging rootlets elsewhere (asymmetry over time).
    if (p.roots.length > 24 && engine.rng.plants.next() < dt * 0.05) {
      const parentIds = new Set(p.roots.map((r) => r.parentId));
      const idx = p.roots.findIndex(
        (r) => (r.order ?? 0) >= 3 && r.isTip && r.age > 70 && !parentIds.has(r.id),
      );
      if (idx > 0) p.roots.splice(idx, 1);
    }
  }
  p.maturity = clamp(p.nodes.length / p.maxNodes, 0, 1);
  p.stage = computeGrowthStage(p.species, p.maturity, p.age);
  if (!fastInit && p.age > p.lifespan * 0.82 && p.maturity > 0.45) p.stage = 'Senescent';

  // Trees add nodes more slowly than herbs but for far longer, reaching a
  // much larger final canopy.
  const growProb = fastInit ? 0.68 : 0.18 * growthFactor * (isTree ? 0.52 : 1);
  if (p.nodes.length < p.maxNodes && engine.rng.plants.next() < growProb * (fastInit ? 1 : dt * 4.5)) {
    spawnShootSegment(engine, p);
  }

  // Every trunk node bears two branches (species arrangement varies
  // angle/asymmetry/droop; pine uses whorls in its own path). Pairs
  // appear gradually as nodes mature, branches extend smoothly via
  // segment elongation, leaves unfurl from dots.
  if (isTree && p.species !== 'pine' && p.nodes.length < p.maxNodes) {
    const morph = TREE_MORPHOLOGY[p.species];
    if (morph && engine.rng.plants.next() < (fastInit ? 0.35 : dt * 0.07 * growthFactor)) {
      const childCount = new Map<number, number>();
      for (const n of p.nodes) {
        if (n.parentId !== null && (n.kind === 'branch' || n.kind === 'twig' || n.kind === 'weeping')) {
          childCount.set(n.parentId, (childCount.get(n.parentId) ?? 0) + 1);
        }
      }
      const bare = p.nodes.filter(
        (n) => n.kind === 'stem' && n.depth >= 1 && (childCount.get(n.id) ?? 0) < 2 && n.length >= n.targetLength * 0.5 * stageSizeFactor(p),
      );
      const node = bare[0];
      if (node) {
        const ex = node.x + Math.cos(node.angle) * node.length;
        const ey = node.y + Math.sin(node.angle) * node.length;
        const existing = childCount.get(node.id) ?? 0;
        for (let k = existing; k < 2 && p.nodes.length < p.maxNodes; k++) {
          const side = k === 0 ? -1 : 1;
          const asym = 1 + side * morph.asymmetry * (0.4 + engine.rng.plants.next() * 0.6);
          const ang = node.angle + side * morph.branchAngle * (0.85 + engine.rng.plants.next() * 0.3) + morph.droop * 0.4;
          pushTreeNode(
            engine, p, node, ex, ey, node.depth + 1, ang,
            Math.max(2.2, node.targetLength * morph.branchLengthRatio * asym) * p.scale,
            Math.max(0.35, node.thickness * 0.55),
            morph.droop > 0.35 ? 'weeping' : 'branch',
            true, side, 0.45 * p.scale, false,
          );
        }
      }
    }
  }

  const maxRoots = isTree ? 340 : 110;
  if (p.roots.length < maxRoots && engine.rng.plants.next() < (fastInit ? 0.55 : 0.19 * growthFactor * (isTree ? 0.72 : 1) * dt * 4)) {
    spawnRootSegment(engine, p, fastInit);
  }
  // Multiple primary roots fan out from the crown as the plant
  // matures (tranche 7: a mature tree must read as a root plate/fan,
  // not a single tap root). Count scales with maturity and
  // architecture; spread is comparable to canopy width for trees.
  if (!fastInit && p.maturity > 0.1 && p.roots.length < maxRoots) {
    const arch = traits.rootArchitecture;
    const rootMorph = TREE_MORPHOLOGY[p.species]?.root;
    const targetPrimaries = Math.round(
      (isTree ? (arch === 'shallow' ? 8 : arch === 'fibrous' ? 9 : arch === 'heart' ? 7 : 6)
              : arch === 'fibrous' ? 6 : 4) * (rootMorph?.primaryFactor ?? 1) * clamp(p.maturity * 1.6, 0.25, 1),
    );
    let primaries = 0;
    for (const r of p.roots) if (r.depth <= 1 && (r.order ?? 0) === 0) primaries++;
    if (primaries < targetPrimaries && engine.rng.plants.next() < dt * 0.055 * growthFactor) {
      const spread = rootMorph ? Math.min(2.9, 0.85 + rootMorph.spreadDepthRatio * 0.72) : arch === 'shallow' ? 2.5 : arch === 'fibrous' ? 2.1 : arch === 'heart' ? 1.9 : 1.55;
      const frac = targetPrimaries <= 1 ? 0.5 : primaries / (targetPrimaries - 1);
      const angle = Math.PI / 2 + (frac - 0.5) * spread + (engine.rng.plants.next() - 0.5) * 0.22;
      const len = (isTree ? 2.4 : 1.5) * SCALE.root;
      const nx = clamp(p.baseX + Math.cos(angle) * len, 2, engine.worldWidth - 3);
      const ny = clamp(p.baseY + 0.12 + Math.sin(angle) * len, engine.surfaceAt(nx) + 0.9, engine.worldHeight - 5);
      if (engine.material[engine.cellIndexAt(nx, ny)] !== Material.Bedrock) {
        p.roots.push({
          id: p.nextRootId++,
          x: nx,
          y: ny,
          parentId: p.roots[0]?.parentId === null ? p.roots[0].id : null,
          depth: 1,
          angle,
          thickness: (isTree ? 1.65 : 0.8) * SCALE.root,
          isTip: true,
          age: 0,
          mycorrhizal: engine.myceliumField[engine.cellIndexAt(nx, ny)] > 0.22,
          order: 0,
          segLength: len,
          growProgress: 0,
          bornAt: engine.simTime,
        });
      }
    }
  }

  // Clonal / nodal propagation via horizontal runners, rhizomes, and suckers!
  if (!fastInit && CLONAL_SPECIES_SET.has(p.species) && p.maturity >= 0.62 && p.health > 0.35 && engine.plants.length < MAX_PLANTS) {
    p.cloneTimer -= dt * growthFactor;
    if (p.cloneTimer <= 0) {
      p.cloneTimer = p.species === 'aspen' ? 24 + engine.rng.plants.next() * 20 : 18 + engine.rng.plants.next() * 18;
      const spread = p.species === 'aspen' ? 14 + engine.rng.plants.next() * 16 : p.species === 'agave' ? 5 + engine.rng.plants.next() * 7 : 6 + engine.rng.plants.next() * 10;
      const dir = engine.rng.plants.next() < 0.5 ? -1 : 1;
      const cx = clamp(Math.floor(p.baseX + dir * spread), 5, engine.worldWidth - 6);
      let crowded = false;
      const minCloneDist = p.species === 'aspen' ? 13 : 4.2;
      for (const o of engine.plants) {
        if (o.species === p.species && Math.abs(o.baseX - cx) < minCloneDist) {
          crowded = true;
          break;
        }
      }
      const needWater = p.species === 'anubias' || p.species === 'lily';
      if (!crowded && (!needWater || engine.surfaceWaterAt(cx) > 1.2)) {
        const pup = spawnPlant(engine, 
          cx,
          p.species,
          0.08,
          clamp((p.scale / plantScaleFor(p.species)) * (0.72 + engine.rng.plants.next() * 0.25), 0.65, 1.15),
          'clone',
        );
        if (pup) {
          pup.colonyId = p.colonyId;
          pup.motherId = p.id;
          pup.motherX = p.baseX;
          pup.motherY = p.baseY + (p.species === 'aspen' ? 6 : 2.5);
          // The pup's initial stocks are transferred from the parent;
          // any shortfall is an accounted external (seed reserve) input.
          const biomassFromParent = Math.min(pup.biomass, p.biomass * 0.3);
          p.biomass -= biomassFromParent;
          engine.recordFlux('biomass', 'clonalTransfer', biomassFromParent, 'internal');
          engine.recordFlux('carbon', 'clonalTransfer', biomassFromParent, 'internal');
          if (pup.biomass > biomassFromParent) {
            engine.recordFlux('carbon', 'plantingInput', pup.biomass - biomassFromParent, 'in');
            engine.recordFlux('biomass', 'plantingInput', pup.biomass - biomassFromParent, 'in');
          }
          for (const key of ['nitrogen', 'phosphorus'] as const) {
            const bufferKey = key === 'nitrogen' ? 'nitrogenBuffer' : 'phosphorusBuffer';
            const storeKey = key === 'nitrogen' ? 'nitrogenStore' : 'phosphorusStore';
            const need = pup[bufferKey] + pup[storeKey];
            const fromParent = Math.min(need, p[storeKey] * 0.3 + p[bufferKey] * 0.3);
            const fromStore = Math.min(p[storeKey], fromParent);
            p[storeKey] -= fromStore;
            p[bufferKey] -= fromParent - fromStore;
            engine.recordFlux(key, 'clonalTransfer', fromParent, 'internal');
            if (need > fromParent) engine.recordFlux(key, 'plantingInput', need - fromParent, 'in');
          }
          const waterFromParent = Math.min(pup.waterBuffer, p.waterBuffer * 0.3);
          p.waterBuffer -= waterFromParent;
          engine.recordFlux('water', 'clonalTransfer', waterFromParent, 'internal');
          if (pup.waterBuffer > waterFromParent) {
            engine.recordFlux('water', 'plantingInput', pup.waterBuffer - waterFromParent, 'in');
          }
        }
      }
    }
  }

  // Seasonal & slider-driven litter shedding: litter carbon/nutrients are
  // deducted from the plant, not created by the particle.
  if (!fastInit && p.maturity > 0.4 && engine.params.litterShedding > 5 && !isAquatic) {
    const fallFactor = seasonFallFactor;
    const shedRate = (engine.params.litterShedding / 100) * (1 + fallFactor * 2.2);
    p.litterTimer -= dt * shedRate;
    if (p.litterTimer <= 0) {
      p.litterTimer = 8 + engine.rng.plants.next() * 12;
      const leafNode = p.nodes[Math.floor(engine.rng.plants.next() * p.nodes.length)];
      const litterCarbon = isTree ? 0.32 : p.species === 'shrub' || p.species === 'bush' || p.species === 'vine' ? 0.3 : 0.14;
      const reserve = traits.biomass * 0.06;
      if (leafNode && engine.splashes.length < MAX_SPLASH && p.biomass - litterCarbon > reserve) {
        const litterNutrientsWanted = litterCarbon * 0.035;
        const litterN = Math.min(p.nitrogenStore + p.nitrogenBuffer, litterNutrientsWanted * NITROGEN_SHARE);
        const litterP = Math.min(p.phosphorusStore + p.phosphorusBuffer, litterNutrientsWanted * PHOSPHORUS_SHARE);
        const deduct = (store: number, buffer: number, amount: number): [number, number] => {
          const fromStore = Math.min(store, amount);
          return [store - fromStore, buffer - Math.min(buffer, amount - fromStore)];
        };
        [p.nitrogenStore, p.nitrogenBuffer] = deduct(p.nitrogenStore, p.nitrogenBuffer, litterN);
        [p.phosphorusStore, p.phosphorusBuffer] = deduct(p.phosphorusStore, p.phosphorusBuffer, litterP);
        p.biomass -= litterCarbon;
        engine.recordFlux('biomass', 'litterfall', litterCarbon, 'out');
        engine.recordFlux('carbon', 'litterfall', litterCarbon, 'internal');
        engine.recordFlux('nitrogen', 'litterfall', litterN, 'internal');
        engine.recordFlux('phosphorus', 'litterfall', litterP, 'internal');
        engine.splashes.push({
          x: leafNode.x,
          y: leafNode.y,
          vx: engine.getWindAt(leafNode.y) * 0.55 + (engine.rng.plants.next() - 0.5) * 3,
          vy: 1.5,
          life: 0,
          maxLife: 14,
          size: 1.05 * SCALE.particle,
          kind: leafNode.hasFlower ? 'petal' : 'litter',
          color: leafNode.hasFlower ? `hsl(${leafNode.flowerHue}, 68%, 74%)` : fallFactor > 0.35 ? '#b37a3b' : '#7b5f38',
          material: Material.Litter,
          organic: litterCarbon,
          mineralN: litterN,
          mineralP: litterP,
          water: 0,
        });
      }
    }
  }
}

export function spawnShootSegment(engine: TerrariumEngine, p: Plant): void {
  const tips = p.nodes.filter((n) => n.isTip && n.length >= n.targetLength * 0.62 * stageSizeFactor(p));
  const photo = 0.08 + (engine.params.phototropism / 100) * 0.42;
  const branchBias = engine.params.branchingBias / 100;

  // 1. OAK: Wide decurrent crown, gnarled horizontal sweeping limbs
  if (p.species === 'oak') {
    if (tips.length === 0) return;
    const tip = tips[Math.floor(engine.rng.plants.next() * tips.length)];
    const endX = tip.x + Math.cos(tip.angle) * tip.length;
    const endY = tip.y + Math.sin(tip.angle) * tip.length;
    if (endY < 16 || tip.depth >= 9) {
      tip.isTip = false;
      return;
    }
    const depth = tip.depth + 1;
    const fork = depth >= 2 && (engine.rng.plants.next() < 0.65 + branchBias * 0.3 || tip.isLeader);
    if (fork) {
      const s = engine.rng.plants.next() < 0.5 ? 1 : -1;
      const spread = 0.58 + engine.rng.plants.next() * 0.42;
      const a1 = lerp(tip.angle - s * spread * 0.72, -Math.PI * 0.5, photo * 0.6);
      const a2 = lerp(tip.angle + s * spread * 1.02, -Math.PI * 0.5, photo * 0.35);
      pushTreeNode(engine, p, tip, endX, endY, depth, a1, 5.4 * p.scale * 0.88, Math.max(0.6, tip.thickness * 0.76), depth <= 4 ? 'branch' : 'twig', true, s, 4.2 * p.scale, tip.isLeader);
      if (p.nodes.length < p.maxNodes) {
        pushTreeNode(engine, p, tip, endX, endY, depth, a2, 4.8 * p.scale * 0.82, Math.max(0.5, tip.thickness * 0.66), depth <= 4 ? 'branch' : 'twig', true, -s, 4.0 * p.scale, false);
      }
    } else {
      pushTreeNode(engine, p, tip, endX, endY, depth, lerp(tip.angle + (engine.rng.plants.next() - 0.5) * 0.3, -Math.PI * 0.5, photo * 0.8), 5.6 * p.scale, Math.max(1.2, tip.thickness * 0.85), 'stem', false, 0, 3.0, true);
    }
    tip.isTip = false;
    return;
  }

  // 2. BIRCH & ASPEN: Tall slender pale-barked trunk (Aspen grows in clonal groves!)
  if (p.species === 'birch' || p.species === 'aspen') {
    if (tips.length === 0) return;
    const tip = tips[Math.floor(engine.rng.plants.next() * tips.length)];
    const endX = tip.x + Math.cos(tip.angle) * tip.length;
    const endY = tip.y + Math.sin(tip.angle) * tip.length;
    if (endY < 14 || tip.depth >= 9) {
      tip.isTip = false;
      return;
    }
    const depth = tip.depth + 1;
    if (depth >= 2 && engine.rng.plants.next() < 0.55 + branchBias * 0.35) {
      const s = engine.rng.plants.next() < 0.5 ? 1 : -1;
      const a1 = lerp(tip.angle - s * 0.22, -Math.PI * 0.5, photo * 0.9);
      const a2 = lerp(tip.angle + s * (0.48 + engine.rng.plants.next() * 0.25), -Math.PI * 0.5, photo * 0.55);
      pushTreeNode(engine, p, tip, endX, endY, depth, a1, 5.8 * p.scale, Math.max(0.5, tip.thickness * 0.82), depth <= 4 ? 'stem' : 'twig', true, s, 3.0 * p.scale, tip.isLeader);
      if (p.nodes.length < p.maxNodes) {
        pushTreeNode(engine, p, tip, endX, endY, depth, a2, 4.4 * p.scale, Math.max(0.35, tip.thickness * 0.62), depth >= 4 ? 'weeping' : 'twig', true, -s, 2.8 * p.scale, false);
      }
    } else {
      pushTreeNode(engine, p, tip, endX, endY, depth, lerp(tip.angle + (engine.rng.plants.next() - 0.5) * 0.16, -Math.PI * 0.5, photo), 6.2 * p.scale, Math.max(0.85, tip.thickness * 0.88), 'stem', false, 0, 2.4, true);
    }
    tip.isTip = false;
    return;
  }

  // 3. PINE: Excurrent straight central trunk with tiered horizontal whorled conifer branches!
  if (p.species === 'pine') {
    const leaders = p.nodes.filter((n) => n.isLeader && n.isTip && n.length >= n.targetLength * 0.58 * stageSizeFactor(p));
    if (leaders.length === 0) {
      // Leader finished: whorl branchlets keep forking so the pine keeps
      // gaining canopy for a long time instead of stopping at ~26 nodes.
      const branchTips = p.nodes.filter(
        (n) => n.isTip && (n.kind === 'whorl' || n.kind === 'twig') && n.length >= n.targetLength * 0.55 * stageSizeFactor(p) && n.depth < 13,
      );
      if (branchTips.length === 0) return;
      const tip = branchTips[Math.floor(engine.rng.plants.next() * branchTips.length)];
      const tx = tip.x + Math.cos(tip.angle) * tip.length;
      const ty = tip.y + Math.sin(tip.angle) * tip.length;
      if (ty < 14) {
        tip.isTip = false;
        return;
      }
      const side = tip.angle < -Math.PI * 0.5 ? -1 : 1;
      for (const spread of [0.18, 0.62]) {
        if (p.nodes.length >= p.maxNodes) break;
        pushTreeNode(engine, 
          p, tip, tx, ty, tip.depth + 1,
          tip.angle + side * spread * (spread < 0.3 ? -0.4 : 1),
          4.6 * p.scale, Math.max(0.35, tip.thickness * 0.72),
          'twig', true, side, 3.0 * p.scale, false,
        );
      }
      tip.isTip = false;
      return;
    }
    const leader = leaders[0];
    const endX = leader.x + Math.cos(leader.angle) * leader.length;
    const endY = leader.y + Math.sin(leader.angle) * leader.length;
    if (endY < 14 || leader.depth >= 15) {
      leader.isTip = false;
      return;
    }
    const depth = leader.depth + 1;
    // Extend central spire leader upward
    pushTreeNode(engine, p, leader, endX, endY, depth, -Math.PI * 0.5 + (engine.rng.plants.next() - 0.5) * 0.06, 5.2 * p.scale, Math.max(0.6, leader.thickness * 0.88), 'stem', true, 0, 0.6 * p.scale, true);
    // Spawn symmetric horizontal whorl pair shortening toward apex!
    if (depth >= 2 && p.nodes.length + 2 <= p.maxNodes) {
      const taper = Math.max(0.26, 1 - (depth - 2) * 0.088);
      const wLen = 11.5 * p.scale * taper;
      for (const side of [-1, 1]) {
        const wAng = -Math.PI * 0.5 + side * (1.28 + (1 - taper) * 0.15 + engine.rng.plants.next() * 0.12);
        p.nodes.push({
          id: p.nextNodeId++,
          x: endX,
          y: endY,
          parentId: leader.id,
          depth,
          angle: wAng,
          length: 0.8,
          targetLength: wLen,
          thickness: Math.max(0.45, 1.35 * taper * p.scale),
          age: 0,
          isTip: true,
          isLeader: false,
          kind: 'whorl',
          hasLeaf: true,
          leafSide: side,
          leafSize: 3.2 * p.scale * (0.6 + taper * 0.5),
          leafGrowth: 0.15,
          leafAngle: wAng,
          leafPhase: engine.rng.plants.next() * Math.PI * 2,
          hasFlower: false,
          flowerGrowth: 0,
          flowerHue: 0,
          flowerPetals: 0,
          senescence: 0,
          seedDropped: false,
          depthFactor: depth / 12,
        });
      }
    }
    leader.isTip = false;
    return;
  }

  // 4. WILLOW: Broad sweeping limbs sprouting long cascading pendulous trailing whips!
  if (p.species === 'willow') {
    if (tips.length === 0) return;
    const tip = tips[Math.floor(engine.rng.plants.next() * tips.length)];
    const endX = tip.x + Math.cos(tip.angle) * tip.length;
    const endY = tip.y + Math.sin(tip.angle) * tip.length;
    if (endY < 20 || tip.depth >= 9) {
      tip.isTip = false;
      return;
    }
    const depth = tip.depth + 1;
    if (depth >= 5 && tip.kind === 'branch' && engine.rng.plants.next() < 0.55) {
      // Spawn drooping trailing weeping curtains!
      for (let k = 0; k < 2 && p.nodes.length < p.maxNodes; k++) {
        const sx = endX + (k - 0.5) * 1.4;
        p.nodes.push({
          id: p.nextNodeId++,
          x: sx,
          y: endY,
          parentId: tip.id,
          depth,
          angle: Math.PI * 0.5 + (engine.rng.plants.next() - 0.5) * 0.18, // HANGS DOWNWARD!
          length: 1.0,
          targetLength: (11 + engine.rng.plants.next() * 10) * p.scale,
          thickness: 0.42,
          age: 0,
          isTip: false,
          isLeader: false,
          kind: 'weeping',
          hasLeaf: true,
          leafSide: k % 2 === 0 ? 1 : -1,
          leafSize: 2.2 * p.scale,
          leafGrowth: 0.2,
          leafAngle: Math.PI * 0.5,
          leafPhase: engine.rng.plants.next() * Math.PI * 2,
          hasFlower: false,
          flowerGrowth: 0,
          flowerHue: 0,
          flowerPetals: 0,
          senescence: 0,
          seedDropped: false,
          depthFactor: depth / 9,
        });
      }
      tip.isTip = false;
      return;
    }
    const s = engine.rng.plants.next() < 0.5 ? 1 : -1;
    const a1 = lerp(tip.angle - s * 0.42, -Math.PI * 0.5, photo * 0.5);
    const a2 = lerp(tip.angle + s * 0.65, -Math.PI * 0.5, photo * 0.3);
    pushTreeNode(engine, p, tip, endX, endY, depth, a1, 5.2 * p.scale, Math.max(0.7, tip.thickness * 0.78), 'branch', true, s, 3.4 * p.scale, tip.isLeader);
    if (depth >= 2 && p.nodes.length < p.maxNodes) {
      pushTreeNode(engine, p, tip, endX, endY, depth, a2, 5.0 * p.scale, Math.max(0.6, tip.thickness * 0.72), 'branch', true, -s, 3.4 * p.scale, false);
    }
    tip.isTip = false;
    return;
  }

  // 5. SHRUB & BERRY BUSH: Dense multi-stem woody rounded mound
  if (p.species === 'shrub' || p.species === 'bush') {
    const count = p.nodes.length;
    const side = count % 2 === 0 ? -1 : 1;
    const angle = -Math.PI * 0.5 + side * (0.2 + engine.rng.plants.next() * 0.95);
    p.nodes.push({
      id: p.nextNodeId++,
      x: p.baseX + (engine.rng.plants.next() - 0.5) * 4.5,
      y: p.baseY,
      parentId: p.nodes[0].id,
      depth: 1,
      angle,
      length: 0.8,
      targetLength: (p.species === 'bush' ? 6.5 : 8.2) * p.scale * (0.65 + engine.rng.plants.next() * 0.55),
      thickness: 0.65,
      age: 0,
      isTip: false,
      isLeader: false,
      kind: 'branch',
      hasLeaf: true,
      leafSide: side,
      leafSize: 3.1 * p.scale,
      leafGrowth: 0.15,
      leafAngle: angle,
      leafPhase: engine.rng.plants.next() * Math.PI * 2,
      hasFlower: p.species === 'bush' && engine.rng.plants.next() < 0.35,
      flowerGrowth: 0.1,
      flowerHue: p.flowerHue,
      flowerPetals: 5,
      hasBerry: p.species === 'bush' && engine.rng.plants.next() < 0.42,
      senescence: 0,
      seedDropped: false,
      depthFactor: 0.6,
    });
    return;
  }

  // 6. VINE: Creeps along banks OR climbs upward along its host tree trunk!
  if (p.species === 'vine') {
    const last = p.nodes[p.nodes.length - 1];
    const host = p.climbTreeId ? engine.plants.find((o) => o.id === p.climbTreeId) : undefined;
    let vx = last.x + Math.cos(last.angle) * last.length;
    let vy = last.y + Math.sin(last.angle) * last.length;
    let angle: number;
    if (host && vy > host.baseY - 28 * host.scale) {
      angle = -Math.PI * 0.5 + Math.sin(p.nodes.length * 1.1) * 0.48;
    } else {
      const dir = p.id % 2 === 0 ? 1 : -1;
      angle = dir < 0 ? Math.PI + (engine.rng.plants.next() - 0.5) * 0.45 : (engine.rng.plants.next() - 0.5) * 0.45;
      vy = Math.min(vy, engine.surfaceAt(vx) - 0.4);
    }
    p.nodes.push({
      id: p.nextNodeId++,
      x: vx,
      y: vy,
      parentId: last.id,
      depth: p.nodes.length,
      angle,
      length: 0.6,
      targetLength: (3.1 + engine.rng.plants.next() * 1.4) * p.scale,
      thickness: 0.46,
      age: 0,
      isTip: true,
      isLeader: false,
      kind: 'vineSeg',
      hasLeaf: true,
      leafSide: p.nodes.length % 2 === 0 ? -1 : 1,
      leafSize: 2.8 * p.scale,
      leafGrowth: 0.15,
      leafAngle: angle + (p.nodes.length % 2 === 0 ? -0.9 : 0.9),
      leafPhase: engine.rng.plants.next() * Math.PI * 2,
      hasFlower: false,
      flowerGrowth: 0,
      flowerHue: 0,
      flowerPetals: 0,
      senescence: 0,
      seedDropped: false,
      depthFactor: 0.5,
    });
    return;
  }

  // 6.5. AGAVE: Architectural blue-sage rosette of serrated curved succulent blades + tall bloom stalk!
  if (p.species === 'agave') {
    const count = p.nodes.length;
    if (count >= p.maxNodes - 2 && !p.nodes.some((n) => n.hasFlower)) {
      // Monocarpic towering inflorescence panicle!
      p.nodes.push({
        id: p.nextNodeId++,
        x: p.baseX,
        y: p.baseY,
        parentId: p.nodes[0].id,
        depth: 2,
        angle: -Math.PI * 0.5,
        length: 1.5,
        targetLength: 20 * p.scale,
        thickness: 1.2,
        age: 0,
        isTip: false,
        isLeader: false,
        kind: 'flowerStem',
        hasLeaf: false,
        leafSide: 1,
        leafSize: 2.0,
        leafGrowth: 1,
        leafAngle: -Math.PI * 0.5,
        leafPhase: engine.rng.plants.next() * Math.PI * 2,
        hasFlower: true,
        flowerGrowth: 0.12,
        flowerHue: 46,
        flowerPetals: 7,
        senescence: 0,
        seedDropped: false,
        depthFactor: 1,
      });
      return;
    }
    const side = count % 2 === 0 ? -1 : 1;
    const tier = Math.floor(count / 2);
    const angle = -Math.PI * 0.5 + side * (0.22 + Math.min(1.05, tier * 0.16));
    p.nodes.push({
      id: p.nextNodeId++,
      x: p.baseX,
      y: p.baseY,
      parentId: p.nodes[0].id,
      depth: 1,
      angle,
      length: 0.8,
      targetLength: (8.5 + (tier % 3) * 2.2) * p.scale,
      thickness: 1.25,
      age: 0,
      isTip: false,
      isLeader: false,
      kind: 'frond',
      hasLeaf: true,
      leafSide: side,
      leafSize: 2.4 * p.scale,
      leafGrowth: 0.25,
      leafAngle: angle,
      leafPhase: engine.rng.plants.next() * Math.PI * 2,
      hasFlower: false,
      flowerGrowth: 0,
      flowerHue: 0,
      flowerPetals: 0,
      senescence: 0,
      seedDropped: false,
      depthFactor: 0.5,
    });
    return;
  }

  // 7. ANUBIAS: Glossy dark-emerald broad spade-leaf rosette growing submerged in ponds!
  if (p.species === 'anubias') {
    const side = p.nodes.length % 2 === 0 ? -1 : 1;
    const angle = -Math.PI * 0.5 + side * (0.18 + engine.rng.plants.next() * 0.85);
    p.nodes.push({
      id: p.nextNodeId++,
      x: p.baseX + (engine.rng.plants.next() - 0.5) * 2.2,
      y: p.baseY,
      parentId: p.nodes[0].id,
      depth: 1,
      angle,
      length: 0.6,
      targetLength: (3.2 + engine.rng.plants.next() * 3.2) * p.scale,
      thickness: 0.55,
      age: 0,
      isTip: false,
      isLeader: false,
      kind: 'anubiasLeaf',
      hasLeaf: true,
      leafSide: side,
      leafSize: 4.8 * p.scale,
      leafGrowth: 0.2,
      leafAngle: angle,
      leafPhase: engine.rng.plants.next() * Math.PI * 2,
      hasFlower: false,
      flowerGrowth: 0,
      flowerHue: 0,
      flowerPetals: 0,
      senescence: 0,
      seedDropped: false,
      depthFactor: 0.5,
    });
    return;
  }

  // 8. WATER LILY: Petioles rising directly to pond water surface meniscus with floating pad + bloom!
  if (p.species === 'lily') {
    const side = p.nodes.length % 2 === 0 ? -1 : 1;
    const sw = Math.max(4, engine.surfaceWaterAt(p.baseX));
    const angle = -Math.PI * 0.5 + side * (0.08 + engine.rng.plants.next() * 0.34);
    p.nodes.push({
      id: p.nextNodeId++,
      x: p.baseX,
      y: p.baseY,
      parentId: p.nodes[0].id,
      depth: 1,
      angle,
      length: 1.0,
      targetLength: sw / Math.max(0.45, Math.abs(Math.sin(angle))),
      thickness: 0.5,
      age: 0,
      isTip: false,
      isLeader: false,
      kind: 'petiole',
      hasLeaf: true,
      leafSide: side,
      leafSize: 5.5 * p.scale,
      leafGrowth: 0.2,
      leafAngle: 0,
      leafPhase: engine.rng.plants.next() * Math.PI * 2,
      hasFlower: p.nodes.length % 3 === 1,
      flowerGrowth: 0.1,
      flowerHue: p.flowerHue,
      flowerPetals: 9,
      senescence: 0,
      seedDropped: false,
      depthFactor: 0.5,
    });
    return;
  }

  // 9. REED: Tall gracefully arching shoreline sedges with seed plumes
  if (p.species === 'reed') {
    const side = p.nodes.length % 2 === 0 ? -1 : 1;
    const angle = -Math.PI * 0.5 + side * (0.06 + engine.rng.plants.next() * 0.26);
    p.nodes.push({
      id: p.nextNodeId++,
      x: p.baseX + (engine.rng.plants.next() - 0.5) * 2.4,
      y: p.baseY,
      parentId: p.nodes[0].id,
      depth: 1,
      angle,
      length: 1.0,
      targetLength: (14 + engine.rng.plants.next() * 11) * p.scale,
      thickness: 0.45,
      age: 0,
      isTip: false,
      isLeader: false,
      kind: 'stem',
      hasLeaf: false,
      leafSide: side,
      leafSize: 1.0,
      leafGrowth: 1,
      leafAngle: angle,
      leafPhase: engine.rng.plants.next() * Math.PI * 2,
      hasFlower: engine.rng.plants.next() < 0.5,
      flowerGrowth: 0.1,
      flowerHue: 38,
      flowerPetals: 3,
      senescence: 0,
      seedDropped: false,
      depthFactor: 0.5,
    });
    return;
  }

  // 10. GRASS: Lush curved meadow blade tufts
  if (p.species === 'grass') {
    const side = p.nodes.length % 2 === 0 ? -1 : 1;
    p.nodes.push({
      id: p.nextNodeId++,
      x: p.baseX + (engine.rng.plants.next() - 0.5) * 4.5,
      y: p.baseY,
      parentId: p.nodes[0].id,
      depth: 1,
      angle: -Math.PI * 0.5 + side * (0.08 + engine.rng.plants.next() * 0.42),
      length: 0.5,
      targetLength: (4.6 + engine.rng.plants.next() * 4.5) * p.scale,
      thickness: 0.35,
      age: 0,
      isTip: false,
      isLeader: false,
      kind: 'grassBlade',
      hasLeaf: false,
      leafSide: side,
      leafSize: 1,
      leafGrowth: 1,
      leafAngle: 0,
      leafPhase: engine.rng.plants.next() * Math.PI * 2,
      hasFlower: false,
      flowerGrowth: 0,
      flowerHue: 0,
      flowerPetals: 0,
      senescence: 0,
      seedDropped: false,
      depthFactor: 0.5,
    });
    return;
  }

  // 11. FERN: Arched circinate fronds
  if (p.species === 'fern') {
    const count = p.nodes.length;
    const side = count % 2 === 0 ? -1 : 1;
    const tier = Math.floor(count / 2);
    const angle = -Math.PI * 0.5 + side * (0.28 + Math.min(0.9, tier * 0.15 + engine.rng.plants.next() * 0.14));
    p.nodes.push({
      id: p.nextNodeId++,
      x: p.baseX + side * (engine.rng.plants.next() * 1.1),
      y: p.baseY,
      parentId: p.nodes[0].id,
      depth: 1,
      angle,
      length: 0.8,
      targetLength: (10 + engine.rng.plants.next() * 7 + tier * 0.9) * p.scale,
      thickness: 0.72,
      age: 0,
      isTip: false,
      isLeader: false,
      kind: 'frond',
      hasLeaf: true,
      leafSide: side,
      leafSize: 2.3 * p.scale,
      leafGrowth: 0.08,
      leafAngle: angle,
      leafPhase: engine.rng.plants.next() * Math.PI * 2,
      hasFlower: false,
      flowerGrowth: 0,
      flowerHue: 0,
      flowerPetals: 0,
      senescence: 0,
      seedDropped: false,
      depthFactor: clamp(count / p.maxNodes, 0, 1),
    });
    return;
  }

  // 12. WILDFLOWER
  if (p.species === 'wildflower') {
    if (tips.length === 0) return;
    const tip = tips[Math.floor(engine.rng.plants.next() * tips.length)];
    const endX = tip.x + Math.cos(tip.angle) * tip.length;
    const endY = tip.y + Math.sin(tip.angle) * tip.length;
    const depth = tip.depth + 1;
    const willFlower = depth >= 3 || (depth === 2 && engine.rng.plants.next() < 0.45);
    p.nodes.push({
      id: p.nextNodeId++,
      x: endX,
      y: endY,
      parentId: tip.id,
      depth,
      angle: lerp(tip.angle + (engine.rng.plants.next() - 0.5) * 0.52, -Math.PI * 0.5, 0.28),
      length: 0.5,
      targetLength: (3.8 + engine.rng.plants.next() * 2.2) * p.scale,
      thickness: Math.max(0.35, 0.72 - depth * 0.09),
      age: 0,
      isTip: !willFlower && depth < 4,
      isLeader: false,
      kind: 'flowerStem',
      hasLeaf: !willFlower || engine.rng.plants.next() < 0.6,
      leafSide: depth % 2 === 0 ? -1 : 1,
      leafSize: 2.6 * p.scale,
      leafGrowth: 0.1,
      leafAngle: tip.angle + (depth % 2 === 0 ? -0.9 : 0.9),
      leafPhase: engine.rng.plants.next() * Math.PI * 2,
      hasFlower: willFlower,
      flowerGrowth: 0.05,
      flowerHue: p.flowerHue + (engine.rng.plants.next() - 0.5) * 18,
      flowerPetals: 5 + Math.floor(engine.rng.plants.next() * 4),
      senescence: 0,
      seedDropped: false,
      depthFactor: depth / 4,
    });
    tip.isTip = false;
    return;
  }

  // 13. MOSS cushion creeping across rock & soil
  const spreadX = (engine.rng.plants.next() - 0.5) * 18 * p.scale;
  const mx = clamp(p.baseX + spreadX, 2, engine.worldWidth - 3);
    const my = engine.surfaceAt(mx);
  if (Math.abs(my - p.baseY) > 10) return;
  p.nodes.push({
    id: p.nextNodeId++,
    x: mx,
    y: my,
    parentId: p.nodes[0].id,
    depth: 1,
    angle: -Math.PI * 0.5 + (engine.rng.plants.next() - 0.5) * 0.55,
    length: 0.4,
    targetLength: (1.8 + engine.rng.plants.next() * 2.2) * p.scale,
    thickness: 0.5,
    age: 0,
    isTip: false,
    isLeader: false,
    kind: 'mossStalk',
    hasLeaf: true,
    leafSide: 1,
    leafSize: 1.1 * p.scale,
    leafGrowth: 0.2,
    leafAngle: -Math.PI * 0.5,
    leafPhase: engine.rng.plants.next() * Math.PI * 2,
    hasFlower: false,
    flowerGrowth: 0,
    flowerHue: 0,
    flowerPetals: 0,
    senescence: 0,
    seedDropped: false,
    depthFactor: 0.5,
  });
}

export function pushTreeNode(engine: TerrariumEngine, 
  p: Plant,
  parent: PlantNode,
  x: number,
  y: number,
  depth: number,
  angle: number,
  targetLength: number,
  thickness: number,
  kind: PlantNode['kind'],
  hasLeaf: boolean,
  leafSide: number,
  leafSize: number,
  isLeader: boolean,
): void {
  p.nodes.push({
    id: p.nextNodeId++,
    x,
    y,
    parentId: parent.id,
    depth,
    angle,
    length: 0.6,
    targetLength: Math.max(2.6, targetLength),
    thickness,
    age: 0,
    isTip: depth < 12,
    isLeader,
    kind,
    hasLeaf,
    leafSide,
    leafSize,
    leafGrowth: 0.03, // unfurls from a bud/dot
    leafAngle: angle + leafSide * 0.45,
    leafPhase: engine.rng.plants.next() * Math.PI * 2,
    hasFlower: false,
    flowerGrowth: 0,
    flowerHue: p.flowerHue,
    flowerPetals: 5,
    senescence: 0,
    seedDropped: false,
    depthFactor: depth / 9,
  });
}

/**
 * Root tip growth with species architecture (tranche 7). Before this,
 * each plant had a single root chain: a tip was replaced by one child
 * and never branched. Now tips branch by order (structural axis ->
 * laterals -> fine rootlets), direction follows architecture
 * (taproot/fibrous/heart/shallow gravitropism) plus foraging
 * (moisture, N/P — phosphorus especially, organic, mycelium; avoiding
 * bedrock, compaction and anoxic saturation), segments are shorter,
 * and each tip extends at a bounded speed (growProgress) so roots
 * grow continuously instead of appearing in sections. Children only
 * spawn from nearly fully extended tips.
 */
export function spawnRootSegment(engine: TerrariumEngine, p: Plant, fastInit = false): void {
  const isTree = TREE_SPECIES_SET.has(p.species);
  const arch = SPECIES_TRAITS[p.species].rootArchitecture;
  const maxDepth = isTree ? 36 : 18;
  const tips = p.roots.filter(
    (r) => r.isTip && r.depth < maxDepth && (fastInit || (r.growProgress ?? 1) >= 0.92),
  );
  if (tips.length === 0) return;
  const tip = tips[Math.floor(engine.rng.plants.next() * tips.length)];
  const tipOrder = tip.order ?? 0;
  // Lateral branching probability: fibrous systems branch profusely,
  // a taproot axis mostly continues with occasional laterals, fine
  // rootlets (order >= 2) rarely branch further.
  const lateralProb =
    tipOrder >= 4 ? 0.05
    : tipOrder === 3 ? 0.18
    : tipOrder === 2 ? 0.32
    : arch === 'fibrous' ? 0.72
    : arch === 'shallow' ? 0.6
    : arch === 'heart' ? 0.52
    : tipOrder === 0 ? 0.4 : 0.55;
  const lateral = engine.rng.plants.next() < Math.min(0.92, lateralProb * (TREE_MORPHOLOGY[p.species]?.root.branchDensity ?? 1));
  const order = lateral ? Math.min(4, tipOrder + 1) : tipOrder;
  const baseLen = (isTree ? 2.15 : 1.45) * SCALE.root;
  const len = baseLen * (order === 0 ? 1 : order === 1 ? 0.82 : order === 2 ? 0.6 : order === 3 ? 0.45 : 0.34) * (0.85 + engine.rng.plants.next() * 0.3);
  const depthBelowSurface = tip.y - engine.surfaceAt(tip.x);
  // Architecture target direction (angle, pi/2 = straight down).
  const side = tip.x >= p.baseX ? 1 : -1;
  let targetAngle: number;
  let gravWeight: number;
  if (arch === 'taproot') {
    targetAngle = order === 0 ? Math.PI / 2 : Math.PI / 2 + side * 0.85;
    gravWeight = order === 0 ? 1.5 : 0.7;
  } else if (arch === 'fibrous') {
    targetAngle = Math.PI / 2 + side * 0.95;
    gravWeight = 0.75;
  } else if (arch === 'shallow') {
    targetAngle = side > 0 ? 0.32 : Math.PI - 0.32;
    gravWeight = 1.0;
  } else {
    targetAngle = Math.PI / 2 + side * 0.55;
    gravWeight = 0.9;
  }
  // Shallow/fibrous systems penalise going deep; taproots reward it.
  const depthScore = (depth: number): number =>
    arch === 'taproot' ? Math.min(depth, 40) * 0.012
    : arch === 'shallow' ? -Math.max(0, depth - 9) * 0.09
    : arch === 'fibrous' ? -Math.max(0, depth - 13) * 0.06
    : -Math.max(0, depth - 24) * 0.03;

  let bestAngle = tip.angle;
  let bestScore = -999;
  for (let c = 0; c < 6; c++) {
    const spread = lateral ? 0.55 + engine.rng.plants.next() * 0.5 : 0.42;
    const cand =
      tip.angle +
      (lateral ? (engine.rng.plants.next() < 0.5 ? -1 : 1) * spread : (engine.rng.plants.next() - 0.5) * spread);
    const nx = clamp(tip.x + Math.cos(cand) * len, 2, engine.worldWidth - 3);
    const ny = clamp(tip.y + Math.sin(cand) * len, engine.surfaceAt(nx) + 1, engine.worldHeight - 5);
    const ci = engine.cellIndexAt(nx, ny);
    const mat = engine.material[ci];
    if (mat === Material.Bedrock || mat === Material.Air) continue;
    const anoxic = engine.moisture[ci] > SPECIES_TRAITS[p.species].wetTolerance + 0.08
      ? (0.45 - engine.oxygenField[ci]) * 1.6
      : 0;
    const score =
      engine.moisture[ci] * 1.05 +
      engine.nitrogen[ci] * 0.75 +
      engine.phosphorus[ci] * 1.7 +
      engine.organic[ci] * 0.3 +
      engine.myceliumField[ci] * 0.6 +
      engine.oxygenField[ci] * 0.45 -
      engine.compaction[ci] * 0.5 -
      Math.max(0, anoxic) +
      Math.cos(cand - targetAngle) * gravWeight +
      depthScore(depthBelowSurface + Math.sin(cand) * len) +
      phResponse(p.species, engine.phField[ci]) * 0.35 +
      engine.rng.plants.next() * 0.18;
    if (score > bestScore) {
      bestScore = score;
      bestAngle = cand;
    }
  }
  if (bestScore < -500) {
    tip.isTip = false;
    return;
  }
  const nx = clamp(tip.x + Math.cos(bestAngle) * len, 2, engine.worldWidth - 3);
  const ny = clamp(tip.y + Math.sin(bestAngle) * len, engine.surfaceAt(nx) + 0.9, engine.worldHeight - 5);
  const nr: RootNode = {
    id: p.nextRootId++,
    x: nx,
    y: ny,
    parentId: tip.id,
    depth: tip.depth + 1,
    angle: bestAngle,
    thickness: Math.max(0.09, tip.thickness * (lateral ? 0.58 : 0.93)),
    isTip: true,
    age: 0,
    mycorrhizal: engine.myceliumField[engine.cellIndexAt(nx, ny)] > 0.22,
    order,
    segLength: Math.hypot(nx - tip.x, ny - tip.y),
    growProgress: fastInit ? 1 : 0,
    bornAt: engine.simTime,
  };
  if (nr.mycorrhizal) p.mycorrhizalLinks++;
  p.roots.push(nr);
  // A lateral leaves the parent tip alive to continue its axis; a
  // continuation replaces it. This is what makes a branching system.
  if (!lateral) tip.isTip = false;
}
