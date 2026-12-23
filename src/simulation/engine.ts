/**
 * TerrariumEngine: world state, fixed-timestep loop, budget ledger and
 * clone. Subsystem behaviour lives in sibling modules (presets, weather,
 * soil, mycelium, faunaSpawns, plants, interactions, snapshotIo, fauna)
 * as functions taking the engine first; the methods below delegate with
 * the original names/visibility. Fields marked @internal are public only
 * so those modules can reach them — treat them as private elsewhere.
 * Shared constants/traits live in constants.ts and are re-exported here.
 */
import {
  createRngStreams,
  DEFAULT_SEED,
  restoreRngStreams,
  rngStreamStates,
  type RngStreams,
} from './rng';
import {
  clamp,
  emptyLedger,
  FIXED_DT,
  hash2D,
  FLOOD_CYCLE,
  MAX_PLANTS,
  MAX_SURFACE_WATER,
  type FloodPhase,
  MAX_STEPS_PER_FRAME,
  MUSHROOM_CARBON,
  PLANT_GROWTH_RATE_SCALE,
} from './constants';
import type { WorldSnapshot } from './snapshot';
import {
  Arthropod,
  BudgetLedgerState,
  BudgetResource,
  ArthropodKind,
  BrushTool,
  DEFAULT_PARAMS,
  Earthworm,
  FaunaBrushId,
  Flatworm,
  Frog,
  FungalGenet,
  CELL_AREA,
  COLUMN_WIDTH,
  GRID_H,
  GRID_W,
  WORLD_H,
  WORLD_W,
  HyphaGhost,
  HyphaNode,
  HyphaPulse,
  Mammal,
  MammalKind,
  Material,
  Mushroom,
  MushroomVariant,
  Plant,
  PlantNode,
  PlantSpecies,
  Pollinator,
  PondCritter,
  PresetId,
  ProbeReading,
  RainDrop,
  ResourceBudgetMetrics,
  Robin,
  Season,
  SimMetrics,
  SimParams,
  Slug,
  Snail,
  SplashParticle,
  SporeParticle,
  Springtail,
  WombatScat,
  WormCocoon,
  WormSpecies,
  WormStage,
} from './types';
import { loadPreset as loadPresetImpl, seedStarterRain as seedStarterRainImpl, seedWormPopulation as seedWormPopulationImpl, spawnBracketFungiForTrees as spawnBracketFungiForTreesImpl } from './presets';
import { depositParticle as depositParticleImpl, exportParticle as exportParticleImpl, floodTargetDepth as floodTargetDepthImpl, handleRainImpact as handleRainImpactImpl, updateFloodCycle as updateFloodCycleImpl, updateRainAndSedimentFlux as updateRainAndSedimentFluxImpl, updateSplashes as updateSplashesImpl, updateSpores as updateSporesImpl } from './weather';
import { updateBiogeochemistry as updateBiogeochemistryImpl, updateHydrology as updateHydrologyImpl } from './soil';
import { addHyphaNode as addHyphaNodeImpl, createGenet as createGenetImpl, growHyphaeBatch as growHyphaeBatchImpl, pruneHyphae as pruneHyphaeImpl, spawnMushroom as spawnMushroomImpl, spawnFungalSpore as spawnFungalSporeImpl, spawnMyceliumColony as spawnMyceliumColonyImpl, updateFungalEconomy as updateFungalEconomyImpl, updateMycelium as updateMyceliumImpl, updateMyceliumField as updateMyceliumFieldImpl, updatePulses as updatePulsesImpl } from './mycelium';
import { spawnArthropod as spawnArthropodImpl, spawnFaunaBrush as spawnFaunaBrushImpl, spawnFlatworm as spawnFlatwormImpl, spawnFrog as spawnFrogImpl, spawnMammal as spawnMammalImpl, spawnPollinator as spawnPollinatorImpl, spawnPondCritter as spawnPondCritterImpl, spawnRobin as spawnRobinImpl, spawnSlug as spawnSlugImpl, spawnSnail as spawnSnailImpl, spawnSpringtail as spawnSpringtailImpl, spawnWorm as spawnWormImpl, spawnWormSpecies as spawnWormSpeciesImpl, updateFauna as updateFaunaImpl } from './faunaSpawns';
import { advancePlant as advancePlantImpl, killPlant as killPlantImpl, pushTreeNode as pushTreeNodeImpl, spawnPlant as spawnPlantImpl, spawnRootSegment as spawnRootSegmentImpl, spawnShootSegment as spawnShootSegmentImpl, tryGerminate as tryGerminateImpl, tryNaturalColonization as tryNaturalColonizationImpl, updatePlants as updatePlantsImpl } from './plants';
import { applyBrush as applyBrushImpl, probeAt as probeAtImpl } from './interactions';
import { updateLightField as updateLightFieldImpl } from './light';
import { NITROGEN_SHARE, PHOSPHORUS_SHARE } from './chemistry';
import { computeMetrics as computeMetricsImpl, restoreSnapshot as restoreSnapshotImpl, serializeSnapshot as serializeSnapshotImpl } from './snapshotIo';

export {
  FLOOD_CYCLE,
  FIXED_DT,
  fungalConductance,
  fungalNutrientPrice,
  hash2D,
  HYPHA_CARBON,
  MAX_COCOONS,
  MAX_STEPS_PER_FRAME,
  MAX_WORMS,
  PLANT_GROWTH_RATE_SCALE,
  SPECIES_TRAITS,
  type FloodPhase,
} from './constants';

export class TerrariumEngine {
  /** Grid columns/rows (cells). Entity coordinates are world units. */
  readonly width = GRID_W;
  readonly height = GRID_H;
  readonly size = GRID_W * GRID_H;
  /** Physical world extent in world units (entity coordinate space). */
  readonly worldWidth = WORLD_W;
  readonly worldHeight = WORLD_H;

  // Cellular substrate arrays (640x680 = 435,200 cells)
  material: Uint8Array;
  moisture: Float32Array;
  organic: Float32Array;
  nitrogen: Float32Array;
  phosphorus: Float32Array;
  compaction: Float32Array;
  phField: Float32Array;      // 4.0..8.5
  oxygenField: Float32Array;  // 0..1 soil pore aeration
  myceliumField: Float32Array;
  /** Owning genet id per cell (0 = unclaimed), for territorial exclusion. */
  myceliumOwnerField: Int32Array;
  myceliumOwnerStrength: Float32Array;
  burrowField: Float32Array;
  strataLayer: Float32Array;
  /** Canopy light field (tranche 6, derived): light arriving at each
   * cell, stamped leaf-area density scratch, per-column ground light
   * fraction, and per-plant intercepted light. Recomputed every plant
   * tick; not persisted in snapshots. */
  lightField: Float32Array;
  /** @internal subsystem access */ canopyDensity: Float32Array;
  groundLight: Float32Array;
  /** @internal subsystem access */ lightByPlant = new Float64Array(MAX_PLANTS);
  avgGroundLight = 1;
  incomingLightNow = 0;
  /** Bumped each light recompute so the light view layer can refresh. */
  lightVersion = 0;
  grainSeed: Float32Array;

  // Columnar caches (per grid column). surfaceY is a grid ROW index;
  // use surfaceAt(worldX) for the world-unit surface height.
  // surfaceWater is depth in world units; rootStabilization 0..1.
  surfaceY: Int16Array;
  surfaceWater: Float32Array;
  rootStabilization: Float32Array;

  // Dynamic entities
  rain: RainDrop[] = [];
  splashes: SplashParticle[] = [];
  spores: SporeParticle[] = [];
  hyphae: HyphaNode[] = [];
  /** Render-only fading segments for regressed/severed hyphae. Not
   * simulated, not snapshotted, no RNG: visual smoothing only. */
  hyphaGhosts: HyphaGhost[] = [];
  /** Plant growth-rate scale; defaults to PLANT_GROWTH_RATE_SCALE (0.5).
   * A field (not a user param) so tests/experiments can compare rates
   * under identical conditions; cloned with the engine. */
  plantGrowthScale = PLANT_GROWTH_RATE_SCALE;
  /** Fungal genets (colonies) carrying the transport-economy pools. */
  genets: FungalGenet[] = [];
  hyphaMap: Map<number, HyphaNode> = new Map();
  hyphaChildren: Map<number, number[]> = new Map();
  pulses: HyphaPulse[] = [];
  mushrooms: Mushroom[] = [];
  plants: Plant[] = [];
  worms: Earthworm[] = [];
  wormCocoons: WormCocoon[] = [];
  flatworms: Flatworm[] = [];
  springtails: Springtail[] = [];
  slugs: Slug[] = [];
  snails: Snail[] = [];
  arthropods: Arthropod[] = [];
  mammals: Mammal[] = [];
  wombatScats: WombatScat[] = [];
  frogs: Frog[] = [];
  robins: Robin[] = [];
  pondCritters: PondCritter[] = [];
  pollinators: Pollinator[] = [];

  params: SimParams = { ...DEFAULT_PARAMS };
  activeFaunaBrush: FaunaBrushId = 'nightcrawler';
  preset: PresetId = 'basin';
  /** World seed. Same seed + preset + params + fixed steps = same world. */
  seed: string = DEFAULT_SEED;
  /** Per-subsystem deterministic RNG streams derived from the seed. */
  rng: RngStreams = createRngStreams(DEFAULT_SEED, 'basin');
  /** Leftover sim time not yet consumed by a fixed step. */
  /** @internal subsystem access */ accumulator = 0;
  /** Basic profiling: EMA of fixed-step wall time and total steps run. */
  private stepMsEma = 0;
  private fixedStepsRun = 0;
  simTime = 0;
  initialSolidCells = 0;
  solidCells = 0;
  soilDirty = true;
  strataClock = 0;

  /**
   * Closed resource-budget ledger. Units are internal but consistent
   * and unchanged by the tranche-8 grid doubling: 1 water unit =
   * moisture 1.0 over one square world unit (four cells) or one unit
   * of surface-water depth over one world unit of width (two
   * columns); 1 carbon unit = organic 1.0 over one square world unit
   * or one unit of plant biomass; likewise nutrients. Field storage
   * is sum(concentration) * CELL_AREA, surface storage is
   * sum(depth) * COLUMN_WIDTH. Storage is recomputed from world state (soil fields +
   * surface water + in-flight rain/particles + plant buffers/biomass +
   * mushrooms), so closureError = storage - (initial + in - out) exposes
   * any unaccounted creation/destruction. Inactive while a preset is being
   * constructed; reset with initial = preset storage when construction ends.
   */
  ledger: BudgetLedgerState = emptyLedger();
  /** @internal subsystem access */ ledgerActive = false;

  /** @internal subsystem access */ nextHyphaId = 1;
  /** @internal subsystem access */ nextColonyId = 1;
  /** @internal subsystem access */ nextMushroomId = 1;
  /** @internal subsystem access */ nextPlantId = 1;
  nextFaunaId = 1;
  /** @internal subsystem access */ sedAccumulator = 0;
  /** @internal subsystem access */ rainAccumulator = 0;
  /** @internal subsystem access */ hydroTimer = 0;
  /** @internal subsystem access */ bioTimer = 0;
  /** @internal subsystem access */ plantTimer = 0;
  /** @internal subsystem access */ mycoTimer = 0;
  /** @internal subsystem access */ fungalEconomyTimer = 0;
  /** @internal subsystem access */ fungalSampleOffset = 0;
  /** @internal subsystem access */ faunaTimer = 0;
  /** @internal subsystem access */ seedRainTimer = 0;
  /** @internal subsystem access */ windPhase = 0;
  /** @internal subsystem access */ hydroRowCursor = 0; // staggered row updates (soil.ts strides rows)
  /** Count of hyphae with dockedPlantId set, maintained at every mutation
   * point (addHyphaNode, killPlant undocking, preset load, snapshot
   * restore) so updateMycelium can skip the colony scan when none are
   * docked, which is the common case once hyphae hit their cap. */
  /** @internal subsystem access */ dockedHyphaCount = 0;
  /** Reused scratch buffers (no per-tick allocation). Root cell indices are
   * only live during a plant's uptake phase, before any nested spawnPlant
   * call can reuse them; blossom lists are only live within updateFauna. */
  /** @internal subsystem access */ rootCellScratch = new Int32Array(128);
  /** Cells that have ever held myceliumField > 0 since the last preset
   * load / snapshot restore. ~96% of the field is exactly zero (sparse
   * hypha stamps), and zero cells stay zero under decay, so the decay
   * pass only needs to visit these. Maintained in updateMyceliumField
   * (stamp adds), loadPreset (clear) and restoreSnapshot (rebuild). */
  /** @internal subsystem access */ myceliumActiveCells = new Int32Array(GRID_W * GRID_H);
  /** @internal subsystem access */ myceliumActiveMark = new Uint8Array(GRID_W * GRID_H);
  /** @internal subsystem access */ myceliumActiveCount = 0;
  /** @internal subsystem access */ blossomPlantIds: number[] = [];
  /** @internal subsystem access */ blossomX: number[] = [];
  /** @internal subsystem access */ blossomY: number[] = [];
  /** Reused shade-pass scratch (plant cap is 110): sorted plant indices,
   * canopy scores by sorted position, shade by plant index, dead list. */
  /** @internal subsystem access */ shadeOrder = new Int32Array(MAX_PLANTS);
  /** @internal subsystem access */ shadeScores = new Float64Array(MAX_PLANTS);
  /** @internal subsystem access */ shadeByPlant = new Float64Array(MAX_PLANTS);
  /** @internal subsystem access */ deadPlantScratch: Plant[] = [];

  constructor(initialPreset: PresetId = 'basin', seed: string = DEFAULT_SEED) {
    this.material = new Uint8Array(this.size);
    this.moisture = new Float32Array(this.size);
    this.organic = new Float32Array(this.size);
    this.nitrogen = new Float32Array(this.size);
    this.phosphorus = new Float32Array(this.size);
    this.compaction = new Float32Array(this.size);
    this.phField = new Float32Array(this.size);
    this.oxygenField = new Float32Array(this.size);
    this.myceliumField = new Float32Array(this.size);
    this.myceliumOwnerField = new Int32Array(this.size);
    this.myceliumOwnerStrength = new Float32Array(this.size);
    this.burrowField = new Float32Array(this.size);
    this.strataLayer = new Float32Array(this.size);
    this.lightField = new Float32Array(this.size);
    this.canopyDensity = new Float32Array(this.size);
    this.groundLight = new Float32Array(this.width).fill(1);
    this.grainSeed = new Float32Array(this.size);
    this.surfaceY = new Int16Array(this.width);
    this.surfaceWater = new Float32Array(this.width);
    this.rootStabilization = new Float32Array(this.width);

    for (let i = 0; i < this.size; i++) {
      const x = i % this.width;
      const y = (i / this.width) | 0;
      // Grain hashed in world coordinates: same physical grain scale
      // as the 320x340 grid, now sampled at half-unit resolution.
      this.grainSeed[i] = hash2D(x * 0.5 * 1.31, y * 0.5 * 1.73);
    }

    this.loadPreset(initialPreset, seed);
  }

  /**
   * Exact deep clone of the whole world state, for experiment-mode forks.
   * Unlike a snapshot round-trip this does not quantise fields or round
   * entity floats, so the clone is bit-identical to the original and the
   * two stay identical under identical parameters. Every field is copied
   * explicitly; hypha lookup maps are rebuilt against the cloned nodes.
   */
  clone(): TerrariumEngine {
    const copy = Object.create(TerrariumEngine.prototype) as TerrariumEngine;
    const deep = <T,>(value: T): T =>
      typeof structuredClone === 'function'
        ? structuredClone(value)
        : (JSON.parse(JSON.stringify(value)) as T);

    (copy as { width: number }).width = this.width;
    (copy as { height: number }).height = this.height;
    (copy as { size: number }).size = this.size;
    (copy as { worldWidth: number }).worldWidth = this.worldWidth;
    (copy as { worldHeight: number }).worldHeight = this.worldHeight;

    copy.material = this.material.slice();
    copy.moisture = this.moisture.slice();
    copy.organic = this.organic.slice();
    copy.nitrogen = this.nitrogen.slice();
    copy.phosphorus = this.phosphorus.slice();
    copy.compaction = this.compaction.slice();
    copy.phField = this.phField.slice();
    copy.oxygenField = this.oxygenField.slice();
    copy.myceliumField = this.myceliumField.slice();
    copy.myceliumOwnerField = this.myceliumOwnerField.slice();
    copy.myceliumOwnerStrength = this.myceliumOwnerStrength.slice();
    copy.burrowField = this.burrowField.slice();
    copy.strataLayer = this.strataLayer.slice();
    copy.lightField = this.lightField.slice();
    copy.canopyDensity = new Float32Array(this.size);
    copy.groundLight = this.groundLight.slice();
    copy.lightByPlant = this.lightByPlant.slice();
    copy.avgGroundLight = this.avgGroundLight;
    copy.incomingLightNow = this.incomingLightNow;
    copy.lightVersion = this.lightVersion;
    copy.grainSeed = this.grainSeed.slice();
    copy.surfaceY = this.surfaceY.slice();
    copy.surfaceWater = this.surfaceWater.slice();
    copy.rootStabilization = this.rootStabilization.slice();

    copy.rain = deep(this.rain);
    copy.splashes = deep(this.splashes);
    copy.spores = deep(this.spores);
    copy.hyphae = deep(this.hyphae);
    copy.hyphaGhosts = deep(this.hyphaGhosts);
    copy.plantGrowthScale = this.plantGrowthScale;
    copy.genets = deep(this.genets);
    copy.pulses = deep(this.pulses);
    copy.mushrooms = deep(this.mushrooms);
    copy.plants = deep(this.plants);
    copy.worms = deep(this.worms);
    copy.wormCocoons = deep(this.wormCocoons);
    copy.flatworms = deep(this.flatworms);
    copy.springtails = deep(this.springtails);
    copy.slugs = deep(this.slugs);
    copy.snails = deep(this.snails);
    copy.arthropods = deep(this.arthropods);
    copy.mammals = deep(this.mammals);
    copy.wombatScats = deep(this.wombatScats);
    copy.frogs = deep(this.frogs);
    copy.robins = deep(this.robins);
    copy.pondCritters = deep(this.pondCritters);
    copy.pollinators = deep(this.pollinators);

    copy.hyphaMap = new Map();
    copy.hyphaChildren = new Map();
    for (const h of copy.hyphae) {
      copy.hyphaMap.set(h.id, h);
      if (h.parentId !== null) {
        let arr = copy.hyphaChildren.get(h.parentId);
        if (!arr) {
          arr = [];
          copy.hyphaChildren.set(h.parentId, arr);
        }
        arr.push(h.id);
      }
    }

    copy.params = { ...this.params };
    copy.preset = this.preset;
    copy.seed = this.seed;
    copy.rng = createRngStreams(this.seed, this.preset);
    restoreRngStreams(copy.rng, rngStreamStates(this.rng));
    copy.simTime = this.simTime;
    copy.initialSolidCells = this.initialSolidCells;
    copy.solidCells = this.solidCells;
    copy.soilDirty = true;
    copy.strataClock = this.strataClock;
    copy.ledger = deep(this.ledger);
    copy.activeFaunaBrush = this.activeFaunaBrush;
    copy.nextFaunaId = this.nextFaunaId;

    // Private state (accessible here because clone lives on the class).
    copy.accumulator = this.accumulator;
    copy.stepMsEma = this.stepMsEma;
    copy.fixedStepsRun = this.fixedStepsRun;
    copy.ledgerActive = this.ledgerActive;
    copy.nextHyphaId = this.nextHyphaId;
    copy.nextColonyId = this.nextColonyId;
    copy.nextMushroomId = this.nextMushroomId;
    copy.nextPlantId = this.nextPlantId;
    copy.sedAccumulator = this.sedAccumulator;
    copy.rainAccumulator = this.rainAccumulator;
    copy.hydroTimer = this.hydroTimer;
    copy.bioTimer = this.bioTimer;
    copy.plantTimer = this.plantTimer;
    copy.mycoTimer = this.mycoTimer;
    copy.fungalEconomyTimer = this.fungalEconomyTimer;
    copy.fungalSampleOffset = this.fungalSampleOffset;
    copy.faunaTimer = this.faunaTimer;
    copy.seedRainTimer = this.seedRainTimer;
    copy.windPhase = this.windPhase;
    copy.hydroRowCursor = this.hydroRowCursor;
    copy.dockedHyphaCount = this.dockedHyphaCount;
    copy.rootCellScratch = new Int32Array(this.rootCellScratch.length);
    copy.myceliumActiveCells = this.myceliumActiveCells.slice();
    copy.myceliumActiveMark = this.myceliumActiveMark.slice();
    copy.myceliumActiveCount = this.myceliumActiveCount;
    copy.blossomPlantIds = [];
    copy.blossomX = [];
    copy.blossomY = [];
    copy.shadeOrder = new Int32Array(MAX_PLANTS);
    copy.shadeScores = new Float64Array(MAX_PLANTS);
    copy.shadeByPlant = new Float64Array(MAX_PLANTS);
    copy.deadPlantScratch = [];

    return copy;
  }

  /** Cell index from grid column/row. */
  idx(x: number, y: number): number {
    return y * this.width + x;
  }

  /** Grid column containing a world-unit x. */
  colAt(worldX: number): number {
    return clamp(Math.floor(worldX * 2), 0, this.width - 1);
  }

  /** Grid row containing a world-unit y. */
  rowAt(worldY: number): number {
    return clamp(Math.floor(worldY * 2), 0, this.height - 1);
  }

  /** Cell index containing a world-unit point. */
  cellIndexAt(worldX: number, worldY: number): number {
    return this.rowAt(worldY) * this.width + this.colAt(worldX);
  }

  /** Surface height in world units at a world-unit x. */
  surfaceAt(worldX: number): number {
    return this.surfaceY[this.colAt(worldX)] * 0.5;
  }

  /** Surface-water depth (world units) at a world-unit x. */
  surfaceWaterAt(worldX: number): number {
    return this.surfaceWater[this.colAt(worldX)];
  }

  /** Ground-light fraction at a world-unit x. */
  groundLightAt(worldX: number): number {
    return this.groundLight[this.colAt(worldX)];
  }

  /** Solid test at a world-unit point. */
  isSolid(x: number, y: number): boolean {
    if (x < 0 || x >= this.worldWidth || y < 0) return false;
    if (y >= this.worldHeight) return true;
    return this.material[this.cellIndexAt(x, y)] !== Material.Air;
  }

  /**
   * Base cell of the 2x2 block (one square world unit) containing cell
   * i, clamped so the block stays in bounds. Point interactions that
   * acted on one tranche-7 cell act on this block, preserving both
   * the mass transferred and the per-cell concentration change.
   */
  /** @internal subsystem access */ blockBase(i: number): number {
    const cx = Math.min(i % this.width, this.width - 2);
    const cy = Math.min((i / this.width) | 0, this.height - 2);
    return cy * this.width + cx;
  }

  /** Add mass to a 2x2 block, split evenly; returns overflow mass. */
  /** @internal subsystem access */ addToBlock(field: Float32Array, i: number, mass: number): number {
    if (mass <= 0) return 0;
    const base = this.blockBase(i);
    const share = mass * 0.25;
    return (
      this.addToField(field, base, share) +
      this.addToField(field, base + 1, share) +
      this.addToField(field, base + this.width, share) +
      this.addToField(field, base + this.width + 1, share)
    );
  }

  /**
   * Take up to `mass` from a 2x2 block, never drawing a cell below
   * `floorConc` concentration. Returns mass actually taken. Each cell
   * gives up at most `mass` concentration (mass/4 per cell over
   * CELL_AREA), matching one old cell giving up `mass`.
   */
  /** @internal subsystem access */ takeFromBlock(field: Float32Array, i: number, mass: number, floorConc = 0): number {
    if (mass <= 0) return 0;
    const base = this.blockBase(i);
    let taken = 0;
    for (const j of [base, base + 1, base + this.width, base + this.width + 1]) {
      const delta = Math.min(Math.max(0, field[j] - floorConc), mass);
      field[j] -= delta;
      taken += delta * CELL_AREA;
    }
    return taken;
  }


  /** Record a named flux; direction decides in/out accounting. Internal
   * transfers between tracked pools only appear in the flux table. */
  recordFlux(resource: BudgetResource, name: string, amount: number, direction: 'in' | 'out' | 'internal'): void {
    this.recordFluxKey(`${resource}.${name}`, resource, amount, direction);
  }

  /** recordFlux with a precomputed "resource.name" key. Hot callers (per
   * worm, per plant) pass a string literal so no key string is allocated
   * or rehashed on every call; accounting is identical. */
  recordFluxKey(key: string, resource: BudgetResource, amount: number, direction: 'in' | 'out' | 'internal'): void {
    if (!this.ledgerActive || !Number.isFinite(amount) || amount === 0) return;
    const fluxes = this.ledger.fluxes;
    fluxes[key] = (fluxes[key] ?? 0) + amount;
    if (direction === 'internal') return;
    const totals = direction === 'in' ? this.ledger.inputs : this.ledger.outputs;
    if (resource === 'water') totals.water += amount;
    else if (resource === 'carbon') totals.carbon += amount;
    else if (resource === 'nitrogen') totals.nitrogen += amount;
    else if (resource === 'phosphorus') totals.phosphorus += amount;
    else totals.biomass += amount;
  }

  /** Current storage per resource, recomputed from world state. */
  budgetStorage(): Record<BudgetResource, number> {
    let water = 0;
    let carbon = 0;
    let nitrogen = 0;
    let phosphorus = 0;
    let biomass = 0;
    for (let i = 0; i < this.size; i++) {
      water += this.moisture[i];
      carbon += this.organic[i];
      nitrogen += this.nitrogen[i];
      phosphorus += this.phosphorus[i];
    }
    water *= CELL_AREA;
    carbon *= CELL_AREA;
    nitrogen *= CELL_AREA;
    phosphorus *= CELL_AREA;
    for (let x = 0; x < this.width; x++) water += this.surfaceWater[x] * COLUMN_WIDTH;
    for (const r of this.rain) water += r.water;
    for (const sp of this.splashes) {
      water += sp.water ?? 0;
      carbon += sp.organic ?? 0;
      nitrogen += sp.mineralN ?? (sp.mineral ?? 0) * NITROGEN_SHARE;
      phosphorus += sp.mineralP ?? (sp.mineral ?? 0) * PHOSPHORUS_SHARE;
    }
    for (const plant of this.plants) {
      water += plant.waterBuffer;
      nitrogen += plant.nitrogenBuffer + plant.nitrogenStore;
      phosphorus += plant.phosphorusBuffer + plant.phosphorusStore;
      carbon += plant.biomass;
      biomass += plant.biomass;
    }
    carbon += this.mushrooms.length * MUSHROOM_CARBON;
    for (const genet of this.genets) {
      carbon += genet.biomass + genet.reserveCarbon;
      nitrogen += genet.nitrogenPool;
      phosphorus += genet.phosphorusPool;
      water += genet.waterPool;
    }
    return { water, carbon, nitrogen, phosphorus, biomass };
  }

  /** Start a fresh ledger from the current world state. */
  resetLedger(): void {
    this.ledger = emptyLedger();
    this.ledger.initial = this.budgetStorage();
    this.ledgerActive = true;
  }

  budgetMetrics(): Record<BudgetResource, ResourceBudgetMetrics> {
    const storage = this.budgetStorage();
    const out = {} as Record<BudgetResource, ResourceBudgetMetrics>;
    for (const resource of ['water', 'carbon', 'nitrogen', 'phosphorus', 'biomass'] as BudgetResource[]) {
      const initial = this.ledger.initial[resource];
      const input = this.ledger.inputs[resource];
      const output = this.ledger.outputs[resource];
      const closureError = storage[resource] - (initial + input - output);
      const throughput = Math.max(1, initial + input + output);
      out[resource] = {
        initial,
        storage: storage[resource],
        input,
        output,
        closureError,
        closureRelative: Math.abs(closureError) / throughput,
      };
    }
    return out;
  }

  /**
   * Add a MASS (budget units) to a 0..1 concentration field cell,
   * returning the mass that did not fit. Concentration rises by
   * mass / CELL_AREA. Callers account the overflow in the ledger
   * instead of letting a clamp silently destroy mass.
   */
  /** @internal subsystem access */ addToField(field: Float32Array, i: number, mass: number): number {
    if (mass <= 0) return 0;
    const roomMass = Math.max(0, 1 - field[i]) * CELL_AREA;
    const addedMass = Math.min(roomMass, mass);
    field[i] += addedMass / CELL_AREA;
    return mass - addedMass;
  }

  /** Add surface-water DEPTH (world units) to a grid column; returns
   * overflow depth above the cap. Mass = depth * COLUMN_WIDTH. */
  /** @internal subsystem access */ addSurfaceWater(x: number, amount: number): number {
    if (amount <= 0) return 0;
    const room = Math.max(0, MAX_SURFACE_WATER - this.surfaceWater[x]);
    const added = Math.min(room, amount);
    this.surfaceWater[x] += added;
    return amount - added;
  }

  /** Stamp burrow/compaction over a 2x2 block (one square unit). */
  /** @internal subsystem access */ stampBurrow(ci: number, burrowDelta: number, compactionDelta: number, compactionFloor: number): void {
    const base = this.blockBase(ci);
    for (const j of [base, base + 1, base + this.width, base + this.width + 1]) {
      this.burrowField[j] = Math.min(1, this.burrowField[j] + burrowDelta);
      this.compaction[j] = Math.max(compactionFloor, this.compaction[j] - compactionDelta);
    }
  }

  /** Raise burrow field to at least `value` over a 2x2 block. */
  /** @internal subsystem access */ stampBurrowSet(ci: number, value: number): void {
    const base = this.blockBase(ci);
    for (const j of [base, base + 1, base + this.width, base + this.width + 1]) {
      this.burrowField[j] = Math.max(this.burrowField[j], value);
    }
  }

  /**
   * Fauna soil exchange: consume soil organic matter and return part of it
   * as organic matter plus mineralised nutrients. The unreturned carbon is
   * respired. This replaces the old free creation of organic/nutrients by
   * worms, termites and other detritivores. Returns nutrients actually added.
   */
  faunaSoilExchange(ci: number, organicConsume: number, organicReturn: number, nutrientReturn: number): number {
    if (this.material[ci] === Material.Air || this.material[ci] === Material.Bedrock) return 0;
    // Mass-based over the 2x2 block (one square world unit), as one
    // tranche-7 cell: same mass moved, same concentration deltas.
    const consumed = this.takeFromBlock(this.organic, ci, Math.max(0, organicConsume));
    if (consumed <= 0) return 0;
    const scale = consumed / Math.max(1e-9, organicConsume);
    const returned = Math.min(consumed, organicReturn * scale);
    const organicOverflow = this.addToBlock(this.organic, ci, returned);
    const nutrientWanted = nutrientReturn * scale;
    // Fauna mineralisation releases N and P at tissue ratio (72:28).
    const nWanted = nutrientWanted * NITROGEN_SHARE;
    const pWanted = nutrientWanted * PHOSPHORUS_SHARE;
    const nAdded = nWanted - this.addToBlock(this.nitrogen, ci, nWanted);
    const pAdded = pWanted - this.addToBlock(this.phosphorus, ci, pWanted);
    const respired = consumed - returned + organicOverflow;
    if (respired > 0) this.recordFluxKey('carbon.faunaRespiration', 'carbon', respired, 'out');
    if (nAdded > 0) this.recordFluxKey('nitrogen.faunaMineralisation', 'nitrogen', nAdded, 'in');
    if (pAdded > 0) this.recordFluxKey('phosphorus.faunaMineralisation', 'phosphorus', pAdded, 'in');
    return nAdded + pAdded;
  }

  /**
   * Deposit organic matter + nutrients from fauna (scat, carcasses). The
   * food behind it comes from outside the tracked pools (grazing, prey), so
   * what actually lands is an accounted external input; clamp overflow is
   * an accounted output.
   */
  faunaDeposit(ci: number, organicAmount: number, nutrientAmount: number): void {
    if (this.material[ci] === Material.Air || this.material[ci] === Material.Bedrock) return;
    const organicOverflow = this.addToBlock(this.organic, ci, organicAmount);
    const nAmount = nutrientAmount * NITROGEN_SHARE;
    const pAmount = nutrientAmount * PHOSPHORUS_SHARE;
    const nOverflow = this.addToBlock(this.nitrogen, ci, nAmount);
    const pOverflow = this.addToBlock(this.phosphorus, ci, pAmount);
    this.recordFluxKey('carbon.faunaImport', 'carbon', organicAmount, 'in');
    this.recordFluxKey('nitrogen.faunaImport', 'nitrogen', nAmount, 'in');
    this.recordFluxKey('phosphorus.faunaImport', 'phosphorus', pAmount, 'in');
    if (organicOverflow > 0) this.recordFluxKey('carbon.clampOverflow', 'carbon', organicOverflow, 'out');
    if (nOverflow > 0) this.recordFluxKey('nitrogen.clampOverflow', 'nitrogen', nOverflow, 'out');
    if (pOverflow > 0) this.recordFluxKey('phosphorus.clampOverflow', 'phosphorus', pOverflow, 'out');
  }

  loadPreset(preset: PresetId, seed: string = this.seed): void {
    loadPresetImpl(this, preset, seed);
  }

  private seedWormPopulation(preset: PresetId): void {
    seedWormPopulationImpl(this, preset);
  }

  private seedStarterRain(count: number): void {
    seedStarterRainImpl(this, count);
  }

  private spawnBracketFungiForTrees(): void {
    spawnBracketFungiForTreesImpl(this);
  }

  /** @internal subsystem access */ countSolidCells(): number {
    let c = 0;
    for (let i = 0; i < this.size; i++) {
      if (this.material[i] !== Material.Air) c++;
    }
    return c;
  }

  recomputeSurfaceHeights(): void {
    const W = this.width;
    const H = this.height;
    for (let x = 0; x < W; x++) {
      let y = 0;
      while (y < H && this.material[y * W + x] === Material.Air) y++;
      this.surfaceY[x] = y;
    }
  }

  getSeason(): { season: Season; progress: number; warmth: number; fallFactor: number } {
    const days = Math.floor(this.simTime * 1.8);
    const dayOfYear = days % 365;
    const progress = dayOfYear / 365;
    if (dayOfYear < 91) return { season: 'Spring', progress, warmth: 0.72, fallFactor: 0 };
    if (dayOfYear < 182) return { season: 'Summer', progress, warmth: 1.0, fallFactor: 0 };
    if (dayOfYear < 273) return { season: 'Autumn', progress, warmth: 0.65, fallFactor: (dayOfYear - 182) / 91 };
    return { season: 'Winter', progress, warmth: 0.35, fallFactor: 0.22 };
  }

  getWindAt(y: number): number {
    const gust = Math.sin(this.windPhase + y * 0.025) * 0.35 + Math.cos(this.windPhase * 0.43) * 0.2;
    return (this.params.wind / 100) * 18 + gust * (1 + Math.abs(this.params.wind) * 0.02);
  }

  /**
   * Advance the simulation by a real elapsed time using a fixed-timestep
   * accumulator. The sequence of fixed steps depends only on total sim time
   * (rawDt x timeScale), not on how frames are chunked, which is what makes
   * runs reproducible. Excess time beyond the spiral-of-death cap is dropped.
   */
  step(rawDt: number): void {
    const scale = this.params.timeScale;
    if (scale <= 0 || !Number.isFinite(rawDt) || rawDt <= 0) return;

    this.accumulator += Math.min(rawDt, 0.25) * scale;
    let steps = 0;
    while (this.accumulator >= FIXED_DT - 1e-9 && steps < MAX_STEPS_PER_FRAME) {
      this.stepFixed(FIXED_DT);
      this.accumulator -= FIXED_DT;
      steps++;
    }
    if (steps >= MAX_STEPS_PER_FRAME) {
      // Drop backlog instead of spiralling; keep only the sub-step remainder.
      this.accumulator = Math.min(this.accumulator % FIXED_DT, FIXED_DT);
    }
    if (this.accumulator < 0) this.accumulator = 0;
  }

  /** Run exactly `count` fixed steps. Used by tests, benchmarks and step-once. */
  advanceFixedSteps(count: number): void {
    const n = Math.max(0, Math.floor(count));
    for (let i = 0; i < n; i++) this.stepFixed(FIXED_DT);
  }

  /** Render interpolation fraction within the current fixed step. */
  renderAlpha(): number {
    return Math.min(1, Math.max(0, this.accumulator / FIXED_DT));
  }

  /** Advance one visible tick (3 fixed steps = 50ms of sim time), even when paused. */
  stepOnce(): void {
    this.advanceFixedSteps(3);
  }

  /** Basic profiling stats for the dev HUD / benchmark script. */
  getPerformanceStats(): { stepMs: number; fixedSteps: number; simTime: number } {
    return { stepMs: this.stepMsEma, fixedSteps: this.fixedStepsRun, simTime: this.simTime };
  }

  private stepFixed(sdt: number): void {
    const started = typeof performance !== 'undefined' ? performance.now() : 0;
    this.simTime += sdt;
    this.strataClock += sdt * 0.008;
    this.windPhase += sdt * 0.85;

    this.updateRainAndSedimentFlux(sdt);
    this.updateSplashes(sdt);
    this.updateSpores(sdt);
    if (this.preset === 'floodplain') this.updateFloodCycle(sdt);

    this.hydroTimer += sdt;
    if (this.hydroTimer >= 0.05) {
      this.updateHydrology(this.hydroTimer);
      this.hydroTimer = 0;
    }

    this.bioTimer += sdt;
    if (this.bioTimer >= 0.22) {
      this.updateBiogeochemistry(this.bioTimer);
      this.bioTimer = 0;
    }

    this.mycoTimer += sdt;
    if (this.mycoTimer >= 0.14) {
      this.updateMycelium(this.mycoTimer);
      this.mycoTimer = 0;
    }

    this.plantTimer += sdt;
    if (this.plantTimer >= 0.09) {
      this.updatePlants(this.plantTimer);
      this.plantTimer = 0;
    }

    this.faunaTimer += sdt;
    if (this.faunaTimer >= 0.05) {
      this.updateFauna(this.faunaTimer);
      this.faunaTimer = 0;
    }

    this.seedRainTimer += sdt;
    if (this.seedRainTimer >= 3.2) {
      this.tryNaturalColonization();
      this.seedRainTimer = 0;
    }

    this.updatePulses(sdt);
    this.fixedStepsRun++;
    if (started > 0) {
      const elapsed = performance.now() - started;
      this.stepMsEma = this.stepMsEma === 0 ? elapsed : this.stepMsEma * 0.92 + elapsed * 0.08;
    }
  }

  /** Flood phase at a sim time, from the deterministic FLOOD_CYCLE. */
  floodPhaseAt(simTime: number): FloodPhase {
    const t = ((simTime % FLOOD_CYCLE.period) + FLOOD_CYCLE.period) % FLOOD_CYCLE.period;
    if (t < FLOOD_CYCLE.riseStart) return 'low';
    if (t < FLOOD_CYCLE.riseEnd) return 'rising';
    if (t < FLOOD_CYCLE.holdEnd) return 'flooded';
    if (t < FLOOD_CYCLE.recedeEnd) return 'receding';
    return 'low';
  }

  private floodTargetDepth(simTime: number): number {
    return floodTargetDepthImpl(this, simTime);
  }

  private updateFloodCycle(dt: number): void {
    updateFloodCycleImpl(this, dt);
  }

  private updateRainAndSedimentFlux(dt: number): void {
    updateRainAndSedimentFluxImpl(this, dt);
  }

  private handleRainImpact(gx: number, sy: number, r: RainDrop): void {
    handleRainImpactImpl(this, gx, sy, r);
  }

  private exportParticle(p: SplashParticle): void {
    exportParticleImpl(this, p);
  }

  private updateSplashes(dt: number): void {
    updateSplashesImpl(this, dt);
  }

  private depositParticle(gx: number, mat: Material, organic: number, mineralN: number, mineralP: number, water = 0): boolean {
    return depositParticleImpl(this, gx, mat, organic, mineralN, mineralP, water);
  }

  private updateSpores(dt: number): void {
    updateSporesImpl(this, dt);
  }

  private updateHydrology(dt: number): void {
    updateHydrologyImpl(this, dt);
  }

  private updateBiogeochemistry(dt: number): void {
    updateBiogeochemistryImpl(this, dt);
  }

  // ---------------- MYCELIUM NETWORK & 6 FUNGI VARIANTS ----------------

  /** Look up a genet by colony id. */
  genetById(id: number): FungalGenet | undefined {
    return this.genets.find((g) => g.id === id);
  }

  private createGenet(colonyId: number, x: number, y: number, initialSteps: number): FungalGenet {
    return createGenetImpl(this, colonyId, x, y, initialSteps);
  }

  spawnMyceliumColony(gx: number, gy: number, initialSteps = 16): void {
    spawnMyceliumColonyImpl(this, gx, gy, initialSteps);
  }

  /** Inoculate a fungal spore: a genet with no hyphae that germinates
   * under suitable conditions. Returns the genet, or null at cap. */
  spawnFungalSpore(gx: number, gy: number): FungalGenet | null {
    return spawnFungalSporeImpl(this, gx, gy);
  }

  /** Recompute the canopy light field (derived state). */
  updateLightField(): void {
    updateLightFieldImpl(this);
  }

  private addHyphaNode(node: HyphaNode): void {
    addHyphaNodeImpl(this, node);
  }

  private updateFungalEconomy(dt: number): void {
    updateFungalEconomyImpl(this, dt);
  }

  private pruneHyphae(genet: FungalGenet, budget: number): void {
    pruneHyphaeImpl(this, genet, budget);
  }

  private updateMycelium(dt: number): void {
    updateMyceliumImpl(this, dt);
  }

  private spawnMushroom(
    x: number,
    y: number,
    colonyId: number,
    variant: MushroomVariant,
    initialMaturity: number,
  ): void {
    spawnMushroomImpl(this, x, y, colonyId, variant, initialMaturity);
  }

  private growHyphaeBatch(dt: number, fastInit: boolean, onlyColonyId?: number): void {
    growHyphaeBatchImpl(this, dt, fastInit, onlyColonyId);
  }

  private updateMyceliumField(): void {
    updateMyceliumFieldImpl(this);
  }

  private updatePulses(dt: number): void {
    updatePulsesImpl(this, dt);
  }

  spawnWorm(gx: number, gy: number): void {
    spawnWormImpl(this, gx, gy);
  }

  spawnWormSpecies(gx: number, gy: number, species: WormSpecies, stage: WormStage = 'Adult'): void {
    spawnWormSpeciesImpl(this, gx, gy, species, stage);
  }

  spawnFlatworm(gx: number, gy: number): void {
    spawnFlatwormImpl(this, gx, gy);
  }

  spawnSpringtail(gx: number): void {
    spawnSpringtailImpl(this, gx);
  }

  spawnSlug(gx: number): void {
    spawnSlugImpl(this, gx);
  }

  spawnSnail(gx: number): void {
    spawnSnailImpl(this, gx);
  }

  spawnArthropod(gx: number, gy: number, kind: ArthropodKind): void {
    spawnArthropodImpl(this, gx, gy, kind);
  }

  spawnMammal(gx: number, gy: number, kind: MammalKind): void {
    spawnMammalImpl(this, gx, gy, kind);
  }

  spawnFrog(gx: number): void {
    spawnFrogImpl(this, gx);
  }

  spawnRobin(gx: number, gy: number): void {
    spawnRobinImpl(this, gx, gy);
  }

  spawnFaunaBrush(id: FaunaBrushId, gx: number, gy: number): void {
    spawnFaunaBrushImpl(this, id, gx, gy);
  }

  spawnPondCritter(gx: number, kind: 'tadpole' | 'strider'): void {
    spawnPondCritterImpl(this, gx, kind);
  }

  spawnPollinator(gx: number, gy: number, kind: 'bee' | 'butterfly'): void {
    spawnPollinatorImpl(this, gx, gy, kind);
  }

  private updateFauna(dt: number): void {
    updateFaunaImpl(this, dt);
  }

  spawnPlant(x: number, species: PlantSpecies, initialGrowth = 0, customScale?: number, source: 'external' | 'clone' = 'external'): Plant | null {
    return spawnPlantImpl(this, x, species, initialGrowth, customScale, source);
  }

  private tryNaturalColonization(): void {
    tryNaturalColonizationImpl(this);
  }

  private tryGerminate(x: number, species: PlantSpecies): void {
    tryGerminateImpl(this, x, species);
  }

  private updatePlants(dt: number): void {
    updatePlantsImpl(this, dt);
  }

  private killPlant(p: Plant): void {
    killPlantImpl(this, p);
  }

  private advancePlant(p: Plant, dt: number, fastInit: boolean, shade = 0): void {
    advancePlantImpl(this, p, dt, fastInit, shade);
  }

  private spawnShootSegment(p: Plant): void {
    spawnShootSegmentImpl(this, p);
  }

  private pushTreeNode(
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
    pushTreeNodeImpl(this, p, parent, x, y, depth, angle, targetLength, thickness, kind, hasLeaf, leafSide, leafSize, isLeader);
  }

  private spawnRootSegment(p: Plant): void {
    spawnRootSegmentImpl(this, p);
  }

  applyBrush(tool: BrushTool, gx: number, gy: number, species: PlantSpecies, isClick = false): void {
    applyBrushImpl(this, tool, gx, gy, species, isClick);
  }

  probeAt(gx: number, gy: number): ProbeReading {
    return probeAtImpl(this, gx, gy);
  }

  serializeSnapshot(): WorldSnapshot {
    return serializeSnapshotImpl(this);
  }

  restoreSnapshot(input: string | unknown): WorldSnapshot {
    return restoreSnapshotImpl(this, input);
  }

  computeMetrics(): SimMetrics {
    return computeMetricsImpl(this);
  }

}

