import { stepEcosystemFauna } from './fauna';
import {
  createRngStreams,
  DEFAULT_SEED,
  normaliseSeed,
  restoreRngStreams,
  rngStreamStates,
  type RngStreams,
} from './rng';
import { plantScaleFor, SCALE } from './scale';
import {
  decodeBytes,
  dequantise01,
  dequantisePh,
  encodeBytes,
  parseSnapshot,
  quantise01,
  quantisePh,
  SNAPSHOT_KIND,
  SNAPSHOT_VERSION,
  SnapshotError,
  type WorldSnapshot,
} from './snapshot';
import {
  Arthropod,
  BudgetLedgerState,
  BudgetResource,
  ArthropodKind,
  BrushTool,
  DEFAULT_PARAMS,
  DeathCause,
  Earthworm,
  FaunaBrushId,
  Flatworm,
  Frog,
  GRID_H,
  GRID_W,
  GrowthStage,
  HyphaNode,
  HyphaPulse,
  MATERIAL_LABELS,
  Mammal,
  MammalKind,
  Material,
  Mushroom,
  MushroomVariant,
  Plant,
  PlantNode,
  PlantSpecies,
  Pollinator,
  presetParams,
  PondCritter,
  PresetId,
  ProbeReading,
  RainDrop,
  ResourceBudgetMetrics,
  Robin,
  RootNode,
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

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function hash2D(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise1D(x: number, seed: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return lerp(hash2D(i, seed), hash2D(i + 1, seed), u);
}

const MAX_HYPHAE = 2600;
const MAX_PULSES = 340;
const MAX_PLANTS = 110;
const MAX_RAIN = 620;
const MAX_SPLASH = 520;
const MAX_SPORES = 220;
const MAX_MUSHROOMS = 64;
/** Worm carrying capacity: smaller worms, many more of them. */
export const MAX_WORMS = 150;
export const MAX_COCOONS = 72;
/** Carbon held in one mushroom fruiting body, in budget units. */
const MUSHROOM_CARBON = 0.16;
/** Surface-water depth cap per column; overflow is accounted runoff. */
const MAX_SURFACE_WATER = 36;
/** Infiltration/percolation permeability by Material id (Air, Bedrock,
 * Clay, Sand, Loam, Litter); same values the ternary chains used. */
const SURFACE_PERM = [0.02, 0.02, 0.09, 0.42, 0.28, 0.48];
const PERCOLATION_PERM = [0.09, 0.09, 0.09, 0.5, 0.26, 0.34];

/**
 * Flat Fertile Flooding sheet-flood cycle, in sim-seconds. The phase is
 * derived purely from simTime, so it is deterministic per seed and is
 * preserved across snapshot save/load with no extra state (simTime is
 * already persisted). One 60s cycle (~108 sim-days): 10s low water, an
 * 8s rise to a ~3.4-cell sheet across the whole plain, 12s flooded,
 * a 12s recession back to shallow residual water, then low water again.
 * Flood water entering/leaving is an accounted external flux
 * (water.floodIn / water.floodOut), and floodwater deposits a little
 * fertile sediment (carbon/nutrients.floodSediment) while it stands.
 */
export const FLOOD_CYCLE = {
  period: 60,
  riseStart: 10,
  riseEnd: 18,
  holdEnd: 30,
  recedeEnd: 42,
  peakDepth: 3.4,
  lowDepth: 0.55,
} as const;

export type FloodPhase = 'low' | 'rising' | 'flooded' | 'receding';

/** Fixed simulation timestep (seconds of sim time at 1x). */
export const FIXED_DT = 1 / 60;
/**
 * Spiral-of-death cap: at most this many fixed steps run per step() call.
 * At 8x and 60fps a frame needs 8 steps; a 50ms hitch needs 24. Anything
 * beyond the cap is dropped rather than making the next frame even later.
 */
export const MAX_STEPS_PER_FRAME = 32;

const TREE_SPECIES: PlantSpecies[] = ['oak', 'birch', 'pine', 'willow', 'aspen'];
const CLONAL_SPECIES: PlantSpecies[] = ['aspen', 'agave', 'grass', 'reed', 'anubias', 'lily', 'moss'];
// Set mirrors of the lists above for hot per-plant checks; membership
// results are identical to Array.includes.
const TREE_SPECIES_SET: ReadonlySet<PlantSpecies> = new Set(TREE_SPECIES);
const CLONAL_SPECIES_SET: ReadonlySet<PlantSpecies> = new Set(CLONAL_SPECIES);

/**
 * Species life-history traits for the budget/mortality model.
 * Lifespans are in sim-seconds (one sim-year is ~203 sim-seconds at the
 * elapsed-days rate), biomass is mature carbon in budget units at scale 1,
 * and lightNeed is the fraction of full sunlight below which light stress
 * begins (ferns/moss are shade-tolerant, agave/grass are not).
 */
export const SPECIES_TRAITS: Record<
  PlantSpecies,
  { lifespan: number; biomass: number; lightNeed: number; waterNeed: number }
> = {
  oak: { lifespan: 3400, biomass: 34, lightNeed: 0.42, waterNeed: 0.5 },
  birch: { lifespan: 1900, biomass: 22, lightNeed: 0.5, waterNeed: 0.52 },
  pine: { lifespan: 3200, biomass: 28, lightNeed: 0.48, waterNeed: 0.38 },
  willow: { lifespan: 2300, biomass: 27, lightNeed: 0.44, waterNeed: 0.78 },
  aspen: { lifespan: 1700, biomass: 20, lightNeed: 0.52, waterNeed: 0.5 },
  shrub: { lifespan: 1100, biomass: 7, lightNeed: 0.38, waterNeed: 0.45 },
  bush: { lifespan: 1000, biomass: 6, lightNeed: 0.4, waterNeed: 0.46 },
  grass: { lifespan: 520, biomass: 1.1, lightNeed: 0.46, waterNeed: 0.42 },
  fern: { lifespan: 850, biomass: 2.2, lightNeed: 0.18, waterNeed: 0.62 },
  wildflower: { lifespan: 300, biomass: 0.9, lightNeed: 0.5, waterNeed: 0.44 },
  vine: { lifespan: 950, biomass: 4.5, lightNeed: 0.34, waterNeed: 0.48 },
  agave: { lifespan: 1400, biomass: 3.2, lightNeed: 0.58, waterNeed: 0.16 },
  reed: { lifespan: 650, biomass: 2.4, lightNeed: 0.46, waterNeed: 0.85 },
  anubias: { lifespan: 800, biomass: 1.6, lightNeed: 0.22, waterNeed: 0.95 },
  lily: { lifespan: 700, biomass: 1.8, lightNeed: 0.52, waterNeed: 0.95 },
  moss: { lifespan: 900, biomass: 0.7, lightNeed: 0.14, waterNeed: 0.66 },
};

function emptyLedger(): BudgetLedgerState {
  return {
    initial: { water: 0, carbon: 0, nutrients: 0, biomass: 0 },
    inputs: { water: 0, carbon: 0, nutrients: 0, biomass: 0 },
    outputs: { water: 0, carbon: 0, nutrients: 0, biomass: 0 },
    fluxes: {},
    plantDeathsByCause: { drought: 0, starvation: 0, senescence: 0 },
  };
}

function computeGrowthStage(species: PlantSpecies, maturity: number, age: number): GrowthStage {
  const isTree = TREE_SPECIES_SET.has(species);
  if (maturity < 0.08 && age < 2) return 'Seed';
  if (maturity < 0.22) return 'Seedling';
  if (isTree) {
    if (maturity < 0.52) return 'Sapling';
    if (maturity < 0.85) return 'Mature';
    return age > 180 ? 'Senescent' : 'Mature';
  }
  if (species === 'agave' || species === 'wildflower' || species === 'lily' || species === 'bush') {
    if (maturity < 0.52) return 'Vegetative';
    if (maturity < 0.72) return 'Budding';
    if (maturity < 0.9) return 'Flowering';
    return 'Fruiting';
  }
  if (maturity < 0.65) return 'Vegetative';
  return 'Mature';
}

export class TerrariumEngine {
  readonly width = GRID_W;
  readonly height = GRID_H;
  readonly size = GRID_W * GRID_H;

  // Cellular substrate arrays (61,440 cells)
  material: Uint8Array;
  moisture: Float32Array;
  organic: Float32Array;
  nutrients: Float32Array;
  compaction: Float32Array;
  phField: Float32Array;      // 4.0..8.5
  oxygenField: Float32Array;  // 0..1 soil pore aeration
  myceliumField: Float32Array;
  burrowField: Float32Array;
  strataLayer: Float32Array;
  grainSeed: Float32Array;

  // Columnar caches
  surfaceY: Int16Array;
  surfaceWater: Float32Array;
  rootStabilization: Float32Array;

  // Dynamic entities
  rain: RainDrop[] = [];
  splashes: SplashParticle[] = [];
  spores: SporeParticle[] = [];
  hyphae: HyphaNode[] = [];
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
  preset: PresetId = 'basin';
  /** World seed. Same seed + preset + params + fixed steps = same world. */
  seed: string = DEFAULT_SEED;
  /** Per-subsystem deterministic RNG streams derived from the seed. */
  rng: RngStreams = createRngStreams(DEFAULT_SEED, 'basin');
  /** Leftover sim time not yet consumed by a fixed step. */
  private accumulator = 0;
  /** Basic profiling: EMA of fixed-step wall time and total steps run. */
  private stepMsEma = 0;
  private fixedStepsRun = 0;
  simTime = 0;
  initialSolidCells = 0;
  solidCells = 0;
  soilDirty = true;
  strataClock = 0;

  /**
   * Closed resource-budget ledger. Units are internal but consistent:
   * 1 water unit = one saturated soil cell (moisture 1.0) or one unit of
   * surface-water depth in a column; 1 carbon unit = one cell at organic
   * 1.0 or one unit of plant biomass; 1 nutrient unit = one cell at
   * nutrients 1.0. Storage is recomputed from world state (soil fields +
   * surface water + in-flight rain/particles + plant buffers/biomass +
   * mushrooms), so closureError = storage - (initial + in - out) exposes
   * any unaccounted creation/destruction. Inactive while a preset is being
   * constructed; reset with initial = preset storage when construction ends.
   */
  ledger: BudgetLedgerState = emptyLedger();
  private ledgerActive = false;

  private nextHyphaId = 1;
  private nextColonyId = 1;
  private nextMushroomId = 1;
  private nextPlantId = 1;
  nextFaunaId = 1;
  private sedAccumulator = 0;
  private rainAccumulator = 0;
  private hydroTimer = 0;
  private bioTimer = 0;
  private plantTimer = 0;
  private mycoTimer = 0;
  private faunaTimer = 0;
  private seedRainTimer = 0;
  private windPhase = 0;
  private hydroRowCursor = 0; // staggered updates for smooth 60fps on 320x340
  /** Count of hyphae with dockedPlantId set, maintained at every mutation
   * point (addHyphaNode, killPlant undocking, preset load, snapshot
   * restore) so updateMycelium can skip the colony scan when none are
   * docked, which is the common case once hyphae hit their cap. */
  private dockedHyphaCount = 0;
  /** Reused scratch buffers (no per-tick allocation). Root cell indices are
   * only live during a plant's uptake phase, before any nested spawnPlant
   * call can reuse them; blossom lists are only live within updateFauna. */
  private rootCellScratch = new Int32Array(128);
  /** Cells that have ever held myceliumField > 0 since the last preset
   * load / snapshot restore. ~96% of the field is exactly zero (sparse
   * hypha stamps), and zero cells stay zero under decay, so the decay
   * pass only needs to visit these. Maintained in updateMyceliumField
   * (stamp adds), loadPreset (clear) and restoreSnapshot (rebuild). */
  private myceliumActiveCells = new Int32Array(GRID_W * GRID_H);
  private myceliumActiveMark = new Uint8Array(GRID_W * GRID_H);
  private myceliumActiveCount = 0;
  private blossomPlantIds: number[] = [];
  private blossomX: number[] = [];
  private blossomY: number[] = [];

  constructor(initialPreset: PresetId = 'basin', seed: string = DEFAULT_SEED) {
    this.material = new Uint8Array(this.size);
    this.moisture = new Float32Array(this.size);
    this.organic = new Float32Array(this.size);
    this.nutrients = new Float32Array(this.size);
    this.compaction = new Float32Array(this.size);
    this.phField = new Float32Array(this.size);
    this.oxygenField = new Float32Array(this.size);
    this.myceliumField = new Float32Array(this.size);
    this.burrowField = new Float32Array(this.size);
    this.strataLayer = new Float32Array(this.size);
    this.grainSeed = new Float32Array(this.size);
    this.surfaceY = new Int16Array(this.width);
    this.surfaceWater = new Float32Array(this.width);
    this.rootStabilization = new Float32Array(this.width);

    for (let i = 0; i < this.size; i++) {
      const x = i % this.width;
      const y = (i / this.width) | 0;
      this.grainSeed[i] = hash2D(x * 1.31, y * 1.73);
    }

    this.loadPreset(initialPreset, seed);
  }

  idx(x: number, y: number): number {
    return y * this.width + x;
  }

  isSolid(x: number, y: number): boolean {
    if (x < 0 || x >= this.width || y < 0) return false;
    if (y >= this.height) return true;
    return this.material[y * this.width + x] !== Material.Air;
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
    else if (resource === 'nutrients') totals.nutrients += amount;
    else totals.biomass += amount;
  }

  /** Current storage per resource, recomputed from world state. */
  budgetStorage(): Record<BudgetResource, number> {
    let water = 0;
    let carbon = 0;
    let nutrients = 0;
    let biomass = 0;
    for (let i = 0; i < this.size; i++) {
      water += this.moisture[i];
      carbon += this.organic[i];
      nutrients += this.nutrients[i];
    }
    for (let x = 0; x < this.width; x++) water += this.surfaceWater[x];
    for (const r of this.rain) water += r.water;
    for (const sp of this.splashes) {
      water += sp.water ?? 0;
      carbon += sp.organic ?? 0;
      nutrients += sp.mineral ?? 0;
    }
    for (const plant of this.plants) {
      water += plant.waterBuffer;
      nutrients += plant.nutrientBuffer + plant.nutrientStore;
      carbon += plant.biomass;
      biomass += plant.biomass;
    }
    carbon += this.mushrooms.length * MUSHROOM_CARBON;
    return { water, carbon, nutrients, biomass };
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
    for (const resource of ['water', 'carbon', 'nutrients', 'biomass'] as BudgetResource[]) {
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
   * Add an amount to a 0..1 soil field cell, returning the amount that did
   * not fit. Callers account the overflow in the ledger instead of letting
   * a clamp silently destroy mass.
   */
  private addToField(field: Float32Array, i: number, amount: number): number {
    if (amount <= 0) return 0;
    const room = Math.max(0, 1 - field[i]);
    const added = Math.min(room, amount);
    field[i] += added;
    return amount - added;
  }

  /** Add surface water to a column; returns overflow above the depth cap. */
  private addSurfaceWater(x: number, amount: number): number {
    if (amount <= 0) return 0;
    const room = Math.max(0, MAX_SURFACE_WATER - this.surfaceWater[x]);
    const added = Math.min(room, amount);
    this.surfaceWater[x] += added;
    return amount - added;
  }

  /**
   * Fauna soil exchange: consume soil organic matter and return part of it
   * as organic matter plus mineralised nutrients. The unreturned carbon is
   * respired. This replaces the old free creation of organic/nutrients by
   * worms, termites and other detritivores. Returns nutrients actually added.
   */
  faunaSoilExchange(ci: number, organicConsume: number, organicReturn: number, nutrientReturn: number): number {
    if (this.material[ci] === Material.Air || this.material[ci] === Material.Bedrock) return 0;
    const consumed = Math.min(this.organic[ci], Math.max(0, organicConsume));
    if (consumed <= 0) return 0;
    const scale = consumed / Math.max(1e-9, organicConsume);
    this.organic[ci] -= consumed;
    const returned = Math.min(consumed, organicReturn * scale);
    // addToField inlined (called per worm per fauna tick)
    const organicAdded = returned <= 0 ? 0 : Math.min(Math.max(0, 1 - this.organic[ci]), returned);
    this.organic[ci] += organicAdded;
    const organicOverflow = returned <= 0 ? 0 : returned - organicAdded;
    const nutrientWanted = nutrientReturn * scale;
    const nutrientAddedRaw = nutrientWanted <= 0 ? 0 : Math.min(Math.max(0, 1 - this.nutrients[ci]), nutrientWanted);
    this.nutrients[ci] += nutrientAddedRaw;
    const nutrientOverflow = nutrientWanted <= 0 ? 0 : nutrientWanted - nutrientAddedRaw;
    const nutrientAdded = nutrientWanted - nutrientOverflow;
    const respired = consumed - returned + organicOverflow;
    if (respired > 0) this.recordFluxKey('carbon.faunaRespiration', 'carbon', respired, 'out');
    if (nutrientAdded > 0) this.recordFluxKey('nutrients.faunaMineralisation', 'nutrients', nutrientAdded, 'in');
    return nutrientAdded;
  }

  /**
   * Deposit organic matter + nutrients from fauna (scat, carcasses). The
   * food behind it comes from outside the tracked pools (grazing, prey), so
   * what actually lands is an accounted external input; clamp overflow is
   * an accounted output.
   */
  faunaDeposit(ci: number, organicAmount: number, nutrientAmount: number): void {
    if (this.material[ci] === Material.Air || this.material[ci] === Material.Bedrock) return;
    const organicOverflow = this.addToField(this.organic, ci, organicAmount);
    const nutrientOverflow = this.addToField(this.nutrients, ci, nutrientAmount);
    this.recordFluxKey('carbon.faunaImport', 'carbon', organicAmount, 'in');
    this.recordFluxKey('nutrients.faunaImport', 'nutrients', nutrientAmount, 'in');
    if (organicOverflow > 0) this.recordFluxKey('carbon.clampOverflow', 'carbon', organicOverflow, 'out');
    if (nutrientOverflow > 0) this.recordFluxKey('nutrients.clampOverflow', 'nutrients', nutrientOverflow, 'out');
  }

  loadPreset(preset: PresetId, seed: string = this.seed): void {
    this.preset = preset;
    this.seed = normaliseSeed(seed);
    // Preset (re)selection restores that preset's default parameters
    // (Empty World defaults are tuned for substrate creation), preserving
    // only the playback speed. Callers that must keep user sliders (seed
    // changes) re-apply them after loading.
    const timeScale = this.params.timeScale;
    this.params = { ...presetParams(preset), timeScale };
    this.ledgerActive = false;
    this.ledger = emptyLedger();
    this.rng = createRngStreams(this.seed, preset);
    this.accumulator = 0;
    this.sedAccumulator = 0;
    this.rainAccumulator = 0;
    this.hydroTimer = 0;
    this.bioTimer = 0;
    this.plantTimer = 0;
    this.mycoTimer = 0;
    this.faunaTimer = 0;
    this.seedRainTimer = 0;
    this.windPhase = 0;
    this.hydroRowCursor = 0;
    this.material.fill(Material.Air);
    this.moisture.fill(0);
    this.organic.fill(0);
    this.nutrients.fill(0);
    this.compaction.fill(0);
    this.phField.fill(6.5);
    this.oxygenField.fill(0.75);
    this.myceliumField.fill(0);
    this.myceliumActiveMark.fill(0);
    this.myceliumActiveCount = 0;
    this.burrowField.fill(0);
    this.strataLayer.fill(0);
    this.surfaceWater.fill(0);
    this.rootStabilization.fill(0);

    this.rain = [];
    this.splashes = [];
    this.spores = [];
    this.hyphae = [];
    this.dockedHyphaCount = 0;
    // Migrate plants from older snapshots that lack budget/mortality fields.
    for (const plant of this.plants) {
      const traits = SPECIES_TRAITS[plant.species] ?? SPECIES_TRAITS.grass;
      const individual = plant.scale / plantScaleFor(plant.species);
      if (!Number.isFinite(plant.biomass)) {
        const frac = 0.03 + 0.97 * Math.pow(clamp(plant.maturity ?? 0, 0, 1), 1.15);
        plant.biomass = traits.biomass * individual * individual * frac;
      }
      if (!Number.isFinite(plant.nutrientStore)) plant.nutrientStore = plant.biomass * 0.035;
      if (!Number.isFinite(plant.lifespan)) plant.lifespan = traits.lifespan;
      if (!Number.isFinite(plant.health)) plant.health = 0.92;
      plant.stress = Number.isFinite(plant.stress) ? plant.stress : 0;
      plant.stressWater = Number.isFinite(plant.stressWater) ? plant.stressWater : 0;
      plant.stressNutrient = Number.isFinite(plant.stressNutrient) ? plant.stressNutrient : 0;
      plant.stressLight = Number.isFinite(plant.stressLight) ? plant.stressLight : 0;
      plant.stressAge = Number.isFinite(plant.stressAge) ? plant.stressAge : 0;
      if (!plant.stressExposure || typeof plant.stressExposure !== 'object') {
        plant.stressExposure = { drought: 0, starvation: 0, senescence: 0 };
      }
    }

    this.hyphaMap.clear();
    this.hyphaChildren.clear();
    this.pulses = [];
    this.mushrooms = [];
    this.plants = [];
    this.worms = [];
    this.wormCocoons = [];
    this.flatworms = [];
    this.springtails = [];
    this.slugs = [];
    this.snails = [];
    this.arthropods = [];
    this.mammals = [];
    this.wombatScats = [];
    this.frogs = [];
    this.robins = [];
    this.pondCritters = [];
    this.pollinators = [];

    this.simTime = 0;
    this.strataClock = 1;
    this.nextHyphaId = 1;
    this.nextColonyId = 1;
    this.nextMushroomId = 1;
    this.nextPlantId = 1;
    this.nextFaunaId = 1;
    this.soilDirty = true;

    const W = this.width;
    const H = this.height;

    for (let x = 0; x < W; x++) {
      const nx = x / W;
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
        const und = (valueNoise1D(x * 0.045, 3.1) - 0.5) * 9.5;
        const fine = (valueNoise1D(x * 0.14, 9.4) - 0.5) * 3.0;
        bedTop = Math.round(H - 36 + pond * 0.35 - leftHill * 0.3 + und * 0.45);
        clayTop = Math.round(H - 86 + pond * 0.72 - leftHill * 0.65 - rightKnoll * 0.55 + und);
        sandTop = Math.round(clayTop - (14 + valueNoise1D(x * 0.08, 17.2) * 10));
        loamTop = Math.round(sandTop - (16 + (nx > 0.1 && nx < 0.9 ? 8 : 3) - (pond > 18 ? 6 : 0) + fine));
        litterDepth = pond < 14 && hash2D(x, 42) > 0.25 ? (hash2D(x, 43) > 0.55 ? 2 : 1) : 0;
      } else if (preset === 'terrace') {
        const step =
          nx < 0.2 ? -42 : nx < 0.38 ? -22 : nx < 0.58 ? -2 : nx < 0.76 ? 16 : 32;
        const und = (valueNoise1D(x * 0.07, 5.7) - 0.5) * 4.2;
        bedTop = Math.round(H - 38 + step * 0.38 + und * 0.4);
        clayTop = Math.round(H - 92 + step + und);
        sandTop = Math.round(clayTop - 16 - valueNoise1D(x * 0.09, 11) * 7);
        loamTop = Math.round(sandTop - (nx > 0.15 && nx < 0.85 ? 11 : 4.5));
        litterDepth = hash2D(x, 49) > 0.35 ? 1 : 0;
      } else if (preset === 'barren') {
        const ridge = Math.sin(nx * Math.PI * 2.2 + 0.4) * 24;
        const und = (valueNoise1D(x * 0.06, 21.3) - 0.5) * 14;
        bedTop = Math.round(H - 72 + ridge + und);
        clayTop = bedTop - Math.round(valueNoise1D(x * 0.12, 4.1) > 0.62 ? 6 : 0);
        sandTop = clayTop - Math.round(valueNoise1D(x * 0.1, 13.7) > 0.7 ? 5 : 0);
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
        const und = (valueNoise1D(x * 0.055, 7.9) - 0.5) * 7.2;
        bedTop = Math.round(H - 34 + hill * 0.3 + pond * 0.3);
        clayTop = Math.round(H - 78 + hill * 0.6 + pond * 0.65 + und * 0.5);
        sandTop = Math.round(clayTop - 18);
        loamTop = Math.round(sandTop - (28 + valueNoise1D(x * 0.11, 15.2) * 10 - (pond > 12 ? 9 : 0)));
        litterDepth = pond < 12 && hash2D(x, 81) > 0.1 ? (hash2D(x, 88) > 0.4 ? 2 : 1) : 0;
      }

      bedTop = clamp(bedTop, H - 108, H - 12);
      clayTop = clamp(clayTop, Math.floor(H * 0.36), bedTop);
      sandTop = clamp(sandTop, Math.floor(H * 0.32), clayTop);
      loamTop = clamp(loamTop, Math.floor(H * 0.28), sandTop);

      for (let y = bedTop; y < H; y++) {
        const i = this.idx(x, y);
        this.material[i] = Material.Bedrock;
        this.compaction[i] = 0.96;
        this.moisture[i] = 0.18;
        this.nutrients[i] = 0.08;
        this.phField[i] = 7.4;
        this.oxygenField[i] = 0.05;
        this.strataLayer[i] = 0.1 + (H - y) * 0.008;
      }
      for (let y = clayTop; y < bedTop; y++) {
        const i = this.idx(x, y);
        this.material[i] = Material.Clay;
        const clayDepth = (y - clayTop) / Math.max(1, bedTop - clayTop);
        this.compaction[i] = preset === 'floodplain' ? lerp(0.42, 0.68, clayDepth) : lerp(0.55, 0.85, clayDepth);
        this.moisture[i] = preset === 'floodplain' ? 0.62 : preset === 'oldgrowth' ? 0.56 : 0.38;
        this.nutrients[i] = preset === 'floodplain' ? 0.34 : 0.3;
        this.organic[i] = preset === 'floodplain' ? 0.1 : 0.08;
        this.phField[i] = 6.9 + Math.sin(x * 0.05) * 0.25;
        this.oxygenField[i] = preset === 'floodplain' ? lerp(0.38, 0.12, clayDepth) : lerp(0.45, 0.14, clayDepth);
        this.strataLayer[i] = 0.3 + Math.sin(y * 0.35 + x * 0.025) * 0.08;
      }
      for (let y = sandTop; y < clayTop; y++) {
        const i = this.idx(x, y);
        this.material[i] = Material.Sand;
        this.compaction[i] = preset === 'floodplain' ? 0.26 : 0.32;
        this.moisture[i] = preset === 'floodplain' ? 0.58 : preset === 'oldgrowth' ? 0.5 : 0.32;
        this.nutrients[i] = preset === 'floodplain' ? 0.3 : 0.26;
        this.organic[i] = preset === 'floodplain' ? 0.16 : 0.12;
        this.phField[i] = 6.6 + Math.cos(x * 0.06) * 0.2;
        this.oxygenField[i] = preset === 'floodplain' ? 0.55 : 0.72;
        this.strataLayer[i] = 0.56 + Math.cos(y * 0.45 - x * 0.02) * 0.06;
      }
      for (let y = loamTop; y < sandTop; y++) {
        const i = this.idx(x, y);
        const depthNorm = (y - loamTop) / Math.max(1, sandTop - loamTop);
        this.material[i] = Material.Loam;
        // Floodplain loam is the thin rich layer: wetter, far more organic
        // and nutrient-rich than the sand/clay beneath it.
        this.compaction[i] = preset === 'floodplain' ? lerp(0.1, 0.24, depthNorm) : lerp(0.14, 0.38, depthNorm);
        this.moisture[i] = preset === 'floodplain' ? 0.78 : preset === 'oldgrowth' ? 0.64 : 0.46;
        this.organic[i] =
          preset === 'floodplain' ? lerp(0.92, 0.62, depthNorm)
          : preset === 'oldgrowth' ? lerp(0.94, 0.5, depthNorm)
          : lerp(0.72, 0.28, depthNorm);
        this.nutrients[i] =
          preset === 'floodplain' ? lerp(0.82, 0.55, depthNorm)
          : preset === 'oldgrowth' ? lerp(0.8, 0.46, depthNorm)
          : lerp(0.56, 0.3, depthNorm);
        this.phField[i] =
          preset === 'floodplain' ? lerp(6.2, 6.6, depthNorm)
          : lerp(5.9, 6.5, depthNorm) + (preset === 'oldgrowth' ? -0.25 : 0);
        this.oxygenField[i] = preset === 'floodplain' ? lerp(0.88, 0.6, depthNorm) : lerp(0.92, 0.52, depthNorm);
        this.strataLayer[i] = 0.78 + depthNorm * 0.12;
      }
      for (let d = 1; d <= litterDepth; d++) {
        const y = loamTop - d;
        if (y >= 0) {
          const i = this.idx(x, y);
          this.material[i] = Material.Litter;
          this.compaction[i] = 0.05;
          this.moisture[i] = preset === 'floodplain' ? 0.8 : preset === 'oldgrowth' ? 0.62 : 0.44;
          this.organic[i] = preset === 'floodplain' ? 0.97 : 0.96;
          this.nutrients[i] = preset === 'floodplain' ? 0.62 : 0.52;
          this.phField[i] = 5.6;
          this.oxygenField[i] = 0.96;
          this.strataLayer[i] = 0.96;
        }
      }
    }

    this.recomputeSurfaceHeights();
    this.initialSolidCells = this.countSolidCells();
    this.solidCells = this.initialSolidCells;

    if (preset === 'empty') {
      // Leave completely empty: zero plants, fungi, fauna, water, or starter rain
    } else if (preset === 'basin') {
      // Fill the central basin into a lush deep pond scaled to vertical world height
      const waterLevel = Math.round(H * 0.66);
      for (let x = 90; x < 238; x++) {
        if (this.surfaceY[x] > waterLevel) {
          this.surfaceWater[x] = this.surfaceY[x] - waterLevel;
        }
      }

      // Rich mycelium super-colonies on both banks and under the pond margin
      this.spawnMyceliumColony(36, this.surfaceY[36] + 7, 36);
      this.spawnMyceliumColony(82, this.surfaceY[82] + 8, 34);
      this.spawnMyceliumColony(152, this.surfaceY[152] + 10, 26);
      this.spawnMyceliumColony(224, this.surfaceY[224] + 8, 36);
      this.spawnMyceliumColony(282, this.surfaceY[282] + 7, 32);

      // Diverse trees across the panorama with 4 distinct branching morphologies!
      this.spawnPlant(28, 'pine', 0.72, 1.18);
      this.spawnPlant(62, 'oak', 0.74, 1.24);
      this.spawnPlant(98, 'birch', 0.68, 1.08);
      this.spawnPlant(266, 'aspen', 0.74, 1.12);
      const willow = this.spawnPlant(124, 'willow', 0.78, 1.15);
      this.spawnPlant(214, 'willow', 0.66, 0.98);
      this.spawnPlant(256, 'birch', 0.62, 1.02);
      this.spawnPlant(290, 'pine', 0.68, 1.28);
      this.spawnPlant(36, 'agave', 0.82, 1.12);
      this.spawnPlant(302, 'agave', 0.68, 0.96);

      // Understory shrubs, bushes, ferns, wildflowers, creeping vines
      this.spawnPlant(44, 'shrub', 0.85, 1.1);
      this.spawnPlant(76, 'bush', 0.82, 1.0);
      this.spawnPlant(86, 'fern', 0.84, 1.08);
      this.spawnPlant(112, 'fern', 0.76, 0.95);
      this.spawnPlant(14, 'wildflower', 0.85, 1.0);
      this.spawnPlant(50, 'wildflower', 0.88, 1.05);
      this.spawnPlant(108, 'wildflower', 0.84, 0.95);
      this.spawnPlant(238, 'wildflower', 0.86, 1.0);
      this.spawnPlant(274, 'bush', 0.8, 1.08);
      this.spawnPlant(244, 'shrub', 0.78, 1.05);
      this.spawnPlant(306, 'fern', 0.74, 0.95);
      this.spawnPlant(60, 'vine', 0.78, 1.0);
      if (willow) this.spawnPlant(126, 'vine', 0.72, 1.0);

      // Lush Aquatic & Riparian Zone inside/around the pond!
      for (const rx of [128, 134, 198, 204, 210]) {
        this.spawnPlant(rx, 'reed', 0.76, 0.88 + this.rng.ecology.next() * 0.32);
      }
      for (const ax of [144, 156, 174, 186]) {
        this.spawnPlant(ax, 'anubias', 0.85, 0.85 + this.rng.ecology.next() * 0.3);
      }
      for (const lx of [150, 166, 180]) {
        this.spawnPlant(lx, 'lily', 0.82, 0.95 + this.rng.ecology.next() * 0.25);
      }

      // Ground cover grasses & mosses
      for (const gx of [18, 38, 54, 70, 92, 106, 118, 224, 232, 248, 266, 282, 300]) {
        this.spawnPlant(gx, 'grass', 0.8, 0.8 + this.rng.ecology.next() * 0.4);
      }
      for (const mx of [24, 48, 78, 104, 120, 220, 250, 278, 298]) {
        this.spawnPlant(mx, 'moss', 0.88, 1.0);
      }

      // Diverse woodland fungi (including bracket shelf fungi on oak/pine!)
      this.spawnMushroom(42, this.surfaceY[42], 1, 'amanita', 0.88);
      this.spawnMushroom(74, this.surfaceY[74], 2, 'chanterelle', 0.9);
      this.spawnMushroom(84, this.surfaceY[84], 2, 'coral', 0.82);
      this.spawnMushroom(228, this.surfaceY[228], 4, 'morel', 0.86);
      this.spawnMushroom(284, this.surfaceY[284], 5, 'bonnet', 0.84);
      this.spawnBracketFungiForTrees();

      // Rich multi-trophic fauna
      this.spawnWormSpecies(34, this.surfaceY[34] + 12, 'nightcrawler', 'Clitellate');
      this.spawnWormSpecies(68, this.surfaceY[68] + 14, 'nightcrawler', 'Clitellate');
      this.spawnWormSpecies(96, this.surfaceY[96] + 10, 'nightcrawler', 'Adult');
      this.spawnWormSpecies(218, this.surfaceY[218] + 12, 'nightcrawler', 'Clitellate');
      this.spawnWormSpecies(128, this.surfaceY[128] + 5, 'red_wiggler', 'Clitellate');
      this.spawnWormSpecies(254, this.surfaceY[254] + 5, 'red_wiggler', 'Adult');
      this.spawnWormSpecies(286, this.surfaceY[286] + 5, 'red_wiggler', 'Clitellate');
      this.spawnWormSpecies(44, this.surfaceY[44] + 4, 'pot_worm', 'Adult');
      this.spawnWormSpecies(80, this.surfaceY[80] + 3, 'pot_worm', 'Clitellate');
      this.spawnWormSpecies(232, this.surfaceY[232] + 3, 'pot_worm', 'Adult');
      this.wormCocoons.push({ id: this.nextFaunaId++, x: 71, y: this.surfaceY[71] + 8, species: 'nightcrawler', incubation: 4, duration: 24 });
      this.wormCocoons.push({ id: this.nextFaunaId++, x: 256, y: this.surfaceY[256] + 6, species: 'red_wiggler', incubation: 7, duration: 18 });

      // Rare predatory hammerhead flatworm
      this.spawnFlatworm(242, this.surfaceY[242] + 9);

      for (let i = 0; i < 20; i++) this.spawnSpringtail(18 + this.rng.ecology.next() * 280);
      this.spawnSnail(80);
      this.spawnSnail(222);
      this.spawnSnail(118);
      this.spawnSlug(58);
      this.spawnSlug(94);
      this.spawnSlug(238);

      // Arthropods & natural invertebrate predators
      for (const x of [48, 88, 226, 272]) this.spawnArthropod(x, this.surfaceY[x], 'cockroach');
      for (const x of [36, 76, 108, 246, 282]) this.spawnArthropod(x, this.surfaceY[x], 'woodlouse');
      for (let t = 0; t < 10; t++) {
        const tx = t < 5 ? 62 + t * 2.5 : 262 + (t - 5) * 2.5;
        this.spawnArthropod(tx, this.surfaceY[Math.floor(tx)] + 9 + (t % 3) * 2, 'termite');
      }
      for (const x of [52, 114, 234, 290]) this.spawnArthropod(x, this.surfaceY[x], 'millipede');
      this.spawnArthropod(72, this.surfaceY[72], 'centipede');
      this.spawnArthropod(258, this.surfaceY[258], 'centipede');
      this.spawnArthropod(102, this.surfaceY[102], 'ground_beetle');
      this.spawnArthropod(216, this.surfaceY[216], 'ground_beetle');
      this.spawnArthropod(40, this.surfaceY[40], 'spider');
      this.spawnArthropod(276, this.surfaceY[276], 'spider');

      // Burrowing mammals & vertebrate predators
      this.spawnMammal(82, this.surfaceY[82] + 13, 'mole');
      this.spawnMammal(248, this.surfaceY[248] + 12, 'mole');
      this.spawnMammal(38, this.surfaceY[38], 'wombat');
      this.spawnMammal(278, this.surfaceY[278], 'quoll');
      this.spawnFrog(134);
      this.spawnFrog(196);
      this.spawnRobin(64, 54);
      this.spawnRobin(236, 52);

      for (let i = 0; i < 6; i++) this.spawnPondCritter(148 + this.rng.ecology.next() * 44, 'tadpole');
      for (let i = 0; i < 3; i++) this.spawnPondCritter(142 + this.rng.ecology.next() * 52, 'strider');
      this.spawnPollinator(54, 72, 'butterfly');
      this.spawnPollinator(164, 92, 'butterfly');
      this.spawnPollinator(240, 78, 'bee');
      this.spawnPollinator(106, 86, 'bee');

      this.seedStarterRain(180);
    } else if (preset === 'terrace') {
      this.spawnMyceliumColony(76, this.surfaceY[76] + 7, 26);
      this.spawnMyceliumColony(158, this.surfaceY[158] + 8, 28);
      this.spawnMyceliumColony(242, this.surfaceY[242] + 8, 26);
      this.spawnPlant(38, 'pine', 0.56, 1.0);
      this.spawnPlant(92, 'birch', 0.6, 1.02);
      this.spawnPlant(164, 'oak', 0.54, 1.08);
      this.spawnPlant(228, 'shrub', 0.78, 1.0);
      this.spawnPlant(140, 'fern', 0.72, 1.0);
      this.spawnPlant(198, 'wildflower', 0.75, 1.0);
      this.spawnPlant(124, 'vine', 0.75, 1.0);
      this.spawnPlant(188, 'vine', 0.72, 1.0);
      for (const gx of [48, 82, 130, 152, 178, 212, 262]) {
        this.spawnPlant(gx, 'grass', 0.7, 0.9);
      }
      for (const mx of [62, 118, 184, 240]) {
        this.spawnPlant(mx, 'moss', 0.85, 1.0);
      }
      this.spawnMushroom(162, this.surfaceY[162], 2, 'chanterelle', 0.82);
      this.spawnWormSpecies(82, this.surfaceY[82] + 9, 'nightcrawler', 'Clitellate');
      this.spawnWormSpecies(166, this.surfaceY[166] + 6, 'red_wiggler', 'Clitellate');
      this.spawnWormSpecies(244, this.surfaceY[244] + 4, 'pot_worm', 'Adult');
      for (let i = 0; i < 12; i++) this.spawnSpringtail(30 + this.rng.ecology.next() * 250);
      this.spawnSlug(148);
      this.spawnSnail(190);
      this.spawnArthropod(72, this.surfaceY[72], 'cockroach');
      this.spawnArthropod(152, this.surfaceY[152], 'woodlouse');
      this.spawnArthropod(218, this.surfaceY[218], 'millipede');
      this.spawnArthropod(160, this.surfaceY[160], 'centipede');
      this.spawnArthropod(198, this.surfaceY[198], 'ground_beetle');
      for (let t = 0; t < 5; t++) this.spawnArthropod(232 + t * 2, this.surfaceY[232] + 8, 'termite');
      this.spawnMammal(92, this.surfaceY[92] + 12, 'mole');
      this.spawnRobin(170, 56);
      this.seedStarterRain(160);
    } else if (preset === 'oldgrowth') {
      const waterLevel = Math.round(H * 0.68);
      for (let x = 152; x < 248; x++) {
        if (this.surfaceY[x] > waterLevel) {
          this.surfaceWater[x] = this.surfaceY[x] - waterLevel;
        }
      }
      for (const cx of [32, 82, 132, 244, 288]) {
        this.spawnMyceliumColony(cx, this.surfaceY[cx] + 8, 48);
      }
      this.spawnPlant(26, 'pine', 0.9, 1.32);
      this.spawnPlant(58, 'oak', 0.92, 1.36);
      this.spawnPlant(96, 'birch', 0.88, 1.18);
      this.spawnPlant(128, 'oak', 0.86, 1.24);
      this.spawnPlant(156, 'willow', 0.9, 1.2);
      this.spawnPlant(242, 'willow', 0.84, 1.12);
      this.spawnPlant(274, 'pine', 0.92, 1.34);
      this.spawnPlant(302, 'birch', 0.82, 1.06);

      for (const fx of [42, 74, 112, 142, 260, 286]) {
        this.spawnPlant(fx, 'fern', 0.9, 1.1);
      }
      for (const bx of [36, 86, 120, 268]) {
        this.spawnPlant(bx, this.rng.ecology.next() < 0.5 ? 'shrub' : 'bush', 0.88, 1.05);
      }
      for (const vx of [56, 126, 272]) this.spawnPlant(vx, 'vine', 0.84, 1.0);
      for (const wf of [48, 68, 108, 148, 254, 294]) this.spawnPlant(wf, 'wildflower', 0.9, 1.0);
      for (const rx of [162, 168, 228, 234]) this.spawnPlant(rx, 'reed', 0.86, 1.1);
      for (const ax of [176, 190, 206, 220]) this.spawnPlant(ax, 'anubias', 0.9, 1.08);
      for (const lx of [184, 200, 214]) this.spawnPlant(lx, 'lily', 0.9, 1.08);
      for (const gx of [18, 34, 52, 70, 92, 114, 138, 252, 278, 296]) {
        this.spawnPlant(gx, 'grass', 0.85, 1.05);
      }
      for (const mx of [22, 62, 98, 134, 258, 288]) {
        this.spawnPlant(mx, 'moss', 0.95, 1.0);
      }
      this.spawnMushroom(44, this.surfaceY[44], 1, 'amanita', 0.95);
      this.spawnMushroom(76, this.surfaceY[76], 2, 'chanterelle', 0.92);
      this.spawnMushroom(80, this.surfaceY[80], 2, 'coral', 0.86);
      this.spawnMushroom(136, this.surfaceY[136], 3, 'morel', 0.92);
      this.spawnMushroom(262, this.surfaceY[262], 4, 'amanita', 0.88);
      this.spawnMushroom(290, this.surfaceY[290], 5, 'bonnet', 0.92);
      this.spawnBracketFungiForTrees();

      this.spawnWormSpecies(28, this.surfaceY[28] + 12, 'nightcrawler', 'Clitellate');
      this.spawnWormSpecies(64, this.surfaceY[64] + 13, 'nightcrawler', 'Adult');
      this.spawnWormSpecies(102, this.surfaceY[102] + 6, 'red_wiggler', 'Clitellate');
      this.spawnWormSpecies(136, this.surfaceY[136] + 5, 'red_wiggler', 'Clitellate');
      this.spawnWormSpecies(252, this.surfaceY[252] + 4, 'pot_worm', 'Adult');
      this.spawnWormSpecies(286, this.surfaceY[286] + 12, 'nightcrawler', 'Clitellate');
      this.spawnFlatworm(88, this.surfaceY[88] + 10);
      this.spawnFlatworm(270, this.surfaceY[270] + 10);
      for (let i = 0; i < 24; i++) this.spawnSpringtail(14 + this.rng.ecology.next() * 292);
      for (const sx of [46, 116, 256, 292]) this.spawnSnail(sx);
      for (const sx of [62, 132, 266]) this.spawnSlug(sx);
      for (const x of [36, 78, 126, 260, 296]) this.spawnArthropod(x, this.surfaceY[x], 'cockroach');
      for (const x of [24, 68, 110, 248, 282]) this.spawnArthropod(x, this.surfaceY[x], 'woodlouse');
      for (const x of [50, 94, 144, 274]) this.spawnArthropod(x, this.surfaceY[x], 'millipede');
      for (let t = 0; t < 12; t++) {
        const tx = t < 6 ? 70 + t * 2.5 : 272 + (t - 6) * 2.5;
        this.spawnArthropod(tx, this.surfaceY[Math.floor(tx)] + 9 + (t % 3) * 2, 'termite');
      }
      this.spawnArthropod(82, this.surfaceY[82], 'centipede');
      this.spawnArthropod(140, this.surfaceY[140], 'centipede');
      this.spawnArthropod(264, this.surfaceY[264], 'centipede');
      this.spawnArthropod(58, this.surfaceY[58], 'ground_beetle');
      this.spawnArthropod(284, this.surfaceY[284], 'ground_beetle');
      this.spawnArthropod(44, this.surfaceY[44], 'spider');
      this.spawnArthropod(124, this.surfaceY[124], 'spider');
      this.spawnArthropod(290, this.surfaceY[290], 'spider');
      this.spawnMammal(74, this.surfaceY[74] + 13, 'mole');
      this.spawnMammal(276, this.surfaceY[276] + 12, 'mole');
      this.spawnMammal(42, this.surfaceY[42], 'wombat');
      this.spawnMammal(118, this.surfaceY[118], 'wombat');
      this.spawnMammal(286, this.surfaceY[286], 'quoll');
      this.spawnFrog(164);
      this.spawnFrog(224);
      this.spawnRobin(56, 48);
      this.spawnRobin(130, 50);
      this.spawnRobin(256, 48);
      for (let i = 0; i < 7; i++) this.spawnPondCritter(180 + this.rng.ecology.next() * 44, 'tadpole');
      for (let i = 0; i < 4; i++) this.spawnPondCritter(174 + this.rng.ecology.next() * 52, 'strider');
      this.spawnPollinator(66, 62, 'butterfly');
      this.spawnPollinator(196, 86, 'butterfly');
      this.spawnPollinator(118, 72, 'bee');
      this.spawnPollinator(268, 68, 'bee');
      this.seedStarterRain(120);
    } else if (preset === 'floodplain') {
      // Shallow residual sheet water across the whole plain at load; the
      // first flood event rises at t=10s of the 60s cycle.
      this.surfaceWater.fill(1.6);

      // Mycelium colonies through the thin rich layer, under the trees.
      for (const cx of [40, 96, 152, 208, 264, 300]) {
        this.spawnMyceliumColony(cx, this.surfaceY[cx] + 4, 40);
      }

      // Every tree type, two of each, mixed maturity, spaced ~30 cells
      // apart for the larger canopies.
      this.spawnPlant(24, 'pine', 0.78, 1.14);
      const floodOak = this.spawnPlant(54, 'oak', 0.86, 1.22);
      this.spawnPlant(84, 'birch', 0.72, 1.06);
      const floodWillow = this.spawnPlant(112, 'willow', 0.88, 1.18);
      this.spawnPlant(142, 'aspen', 0.76, 1.08);
      this.spawnPlant(172, 'oak', 0.68, 1.1);
      this.spawnPlant(202, 'pine', 0.82, 1.2);
      this.spawnPlant(232, 'willow', 0.8, 1.12);
      this.spawnPlant(262, 'birch', 0.78, 1.1);
      this.spawnPlant(292, 'aspen', 0.7, 1.04);

      // Forest understory between the trees.
      for (const sx of [38, 158, 248]) this.spawnPlant(sx, 'shrub', 0.84, 1.05);
      for (const bx of [98, 218, 306]) this.spawnPlant(bx, 'bush', 0.82, 1.02);
      for (const fx of [44, 128, 188, 282]) this.spawnPlant(fx, 'fern', 0.88, 1.08);
      for (const wf of [34, 122, 226, 276]) this.spawnPlant(wf, 'wildflower', 0.88, 1.0);
      if (floodOak) this.spawnPlant(56, 'vine', 0.8, 1.0);
      if (floodWillow) this.spawnPlant(114, 'vine', 0.82, 1.0);
      this.spawnPlant(204, 'vine', 0.76, 1.0);

      // Rushes and aquatics in the standing sheet water.
      for (const rx of [30, 92, 150, 196, 254, 310]) {
        this.spawnPlant(rx, 'reed', 0.82, 0.95 + this.rng.ecology.next() * 0.3);
      }
      for (const ax of [76, 136, 212, 268]) {
        this.spawnPlant(ax, 'anubias', 0.88, 0.95 + this.rng.ecology.next() * 0.25);
      }
      for (const lx of [104, 164, 240, 298]) {
        this.spawnPlant(lx, 'lily', 0.86, 1.0 + this.rng.ecology.next() * 0.2);
      }

      // Ground cover.
      for (const gx of [16, 58, 102, 146, 198, 228, 272, 312]) {
        this.spawnPlant(gx, 'grass', 0.84, 0.9 + this.rng.ecology.next() * 0.3);
      }
      for (const mx of [28, 108, 190, 280, 304]) {
        this.spawnPlant(mx, 'moss', 0.92, 1.0);
      }

      // Fungi, including bracket shelves on the mature trees.
      this.spawnMushroom(46, this.surfaceY[46], 1, 'amanita', 0.9);
      this.spawnMushroom(88, this.surfaceY[88], 2, 'chanterelle', 0.9);
      this.spawnMushroom(146, this.surfaceY[146], 3, 'coral', 0.85);
      this.spawnMushroom(208, this.surfaceY[208], 4, 'morel', 0.88);
      this.spawnMushroom(266, this.surfaceY[266], 5, 'bonnet', 0.86);
      this.spawnBracketFungiForTrees();

      // Floodplain fauna (worm population topped up by seedWormPopulation).
      this.spawnFlatworm(178, this.surfaceY[178] + 5);
      for (let i = 0; i < 22; i++) this.spawnSpringtail(14 + this.rng.ecology.next() * 292);
      for (const sx of [52, 132, 224, 288]) this.spawnSnail(sx);
      for (const sx of [72, 168, 258]) this.spawnSlug(sx);
      for (const x of [42, 118, 206, 282]) this.spawnArthropod(x, this.surfaceY[x], 'cockroach');
      for (const x of [32, 92, 162, 238, 298]) this.spawnArthropod(x, this.surfaceY[x], 'woodlouse');
      for (const x of [62, 142, 222, 272]) this.spawnArthropod(x, this.surfaceY[x], 'millipede');
      for (let t = 0; t < 10; t++) {
        const tx = t < 5 ? 84 + t * 2.5 : 252 + (t - 5) * 2.5;
        this.spawnArthropod(tx, this.surfaceY[Math.floor(tx)] + 5 + (t % 3), 'termite');
      }
      this.spawnArthropod(102, this.surfaceY[102], 'centipede');
      this.spawnArthropod(246, this.surfaceY[246], 'centipede');
      this.spawnArthropod(72, this.surfaceY[72], 'ground_beetle');
      this.spawnArthropod(262, this.surfaceY[262], 'ground_beetle');
      this.spawnArthropod(48, this.surfaceY[48], 'spider');
      this.spawnArthropod(292, this.surfaceY[292], 'spider');
      this.spawnMammal(96, this.surfaceY[96] + 8, 'mole');
      this.spawnMammal(238, this.surfaceY[238] + 8, 'mole');
      this.spawnMammal(64, this.surfaceY[64], 'wombat');
      this.spawnMammal(282, this.surfaceY[282], 'quoll');
      for (const fx of [88, 148, 216, 272]) this.spawnFrog(fx);
      this.spawnRobin(58, 96);
      this.spawnRobin(176, 92);
      this.spawnRobin(268, 96);
      for (let i = 0; i < 7; i++) this.spawnPondCritter(30 + this.rng.ecology.next() * 260, 'tadpole');
      for (let i = 0; i < 4; i++) this.spawnPondCritter(30 + this.rng.ecology.next() * 260, 'strider');
      this.spawnPollinator(70, 120, 'butterfly');
      this.spawnPollinator(190, 116, 'butterfly');
      this.spawnPollinator(128, 124, 'bee');
      this.spawnPollinator(256, 120, 'bee');
      this.seedStarterRain(200);
    } else {
      this.spawnPlant(112, 'moss', 0.25, 0.9);
      this.spawnPlant(214, 'moss', 0.22, 0.85);
      this.seedStarterRain(210);
    }

    this.seedWormPopulation(preset);
    this.updateMyceliumField();
    // Everything the preset injected is initial storage, not a flux.
    this.resetLedger();
  }

  /**
   * Top up preset worm populations: worms are smaller now, so soil presets
   * carry several dozen. Positions/stages use the ecology RNG stream, so
   * populations are reproducible per seed. Empty World starts worm-free
   * (no soil yet); worms arrive via the brush or not at all.
   */
  private seedWormPopulation(preset: PresetId): void {
    const target =
      preset === 'basin' ? 38 : preset === 'floodplain' ? 36 : preset === 'oldgrowth' ? 42 : preset === 'terrace' ? 24 : preset === 'barren' ? 6 : 0;
    const speciesCycle: WormSpecies[] = [
      'nightcrawler', 'red_wiggler', 'pot_worm', 'red_wiggler',
      'nightcrawler', 'pot_worm', 'red_wiggler', 'pot_worm',
    ];
    let attempts = 0;
    let spawned = this.worms.length;
    while (spawned < target && attempts < target * 6) {
      attempts++;
      const species = speciesCycle[attempts % speciesCycle.length];
      const x = 12 + this.rng.ecology.next() * (this.width - 24);
      const depth = species === 'nightcrawler' ? 9 + this.rng.ecology.next() * 9 : species === 'red_wiggler' ? 3.5 + this.rng.ecology.next() * 4 : 2 + this.rng.ecology.next() * 3;
      const before = this.worms.length;
      const stage: WormStage = this.rng.ecology.next() < 0.45 ? 'Clitellate' : this.rng.ecology.next() < 0.7 ? 'Adult' : 'Juvenile';
      this.spawnWormSpecies(x, this.surfaceY[Math.floor(x)] + depth, species, stage);
      if (this.worms.length > before) spawned++;
    }
    const cocoonTarget = Math.floor(target / 5);
    for (let i = this.wormCocoons.length; i < cocoonTarget; i++) {
      const x = 16 + this.rng.ecology.next() * (this.width - 32);
      const species = speciesCycle[i % speciesCycle.length];
      this.wormCocoons.push({
        id: this.nextFaunaId++,
        x,
        y: this.surfaceY[Math.floor(x)] + 3 + this.rng.ecology.next() * 6,
        species,
        incubation: this.rng.ecology.next() * 8,
        duration: species === 'pot_worm' ? 9 : species === 'red_wiggler' ? 13 : 17,
      });
    }
  }

  private seedStarterRain(count: number): void {
    for (let i = 0; i < count; i++) {
      this.rain.push({
        x: this.rng.weather.next() * this.width,
        y: this.rng.weather.next() * 116,
        vx: this.params.wind * 0.14,
        vy: 42 + this.rng.weather.next() * 20,
        size: (0.75 + this.rng.weather.next() * 0.75) * SCALE.rain,
        alpha: 0.25 + this.rng.weather.next() * 0.42,
        water: 0.024,
      });
    }
  }

  private spawnBracketFungiForTrees(): void {
    for (const p of this.plants) {
      if (TREE_SPECIES_SET.has(p.species) && p.maturity > 0.5 && this.rng.fungi.next() < 0.72) {
        const trunkNode = p.nodes.find((n) => n.kind === 'stem' && n.depth >= 1 && n.depth <= 3);
        if (!trunkNode) continue;
        this.mushrooms.push({
          id: this.nextMushroomId++,
          x: trunkNode.x,
          y: trunkNode.y,
          colonyId: 1,
          age: 0,
          maturity: 0.82,
          targetHeight: 2.0,
          capRadius: (3.4 + this.rng.fungi.next() * 1.4) * SCALE.mushroom,
          lean: 0,
          hueShift: (this.rng.fungi.next() - 0.5) * 14,
          variant: 'bracket',
          sporesReleased: 0,
          attachedTreeId: p.id,
          attachedSide: this.rng.fungi.next() < 0.5 ? -1 : 1,
        });
      }
    }
  }

  private countSolidCells(): number {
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

  /** Target mean sheet depth (cells) at a sim time; smoothstep ramps. */
  private floodTargetDepth(simTime: number): number {
    const { riseStart, riseEnd, holdEnd, recedeEnd, peakDepth, lowDepth } = FLOOD_CYCLE;
    const t = ((simTime % FLOOD_CYCLE.period) + FLOOD_CYCLE.period) % FLOOD_CYCLE.period;
    const smooth = (u: number) => u * u * (3 - 2 * u);
    if (t < riseStart || t >= recedeEnd) return lowDepth;
    if (t < riseEnd) return lerp(lowDepth, peakDepth, smooth((t - riseStart) / (riseEnd - riseStart)));
    if (t < holdEnd) return peakDepth;
    return lerp(peakDepth, lowDepth, smooth((t - holdEnd) / (recedeEnd - holdEnd)));
  }

  /**
   * Periodic sheet flooding for the floodplain preset. During the flood
   * window the mean surface-water depth is driven toward the cycle target
   * uniformly across the plain (it is flat, so this reads as one sheet);
   * water added is an accounted external input (water.floodIn) and water
   * removed on recession an accounted output (water.floodOut). Standing
   * floodwater also deposits a little fertile sediment into the surface
   * cells (carbon/nutrients.floodSediment inputs, clamp overflow out).
   * In the low phase the plain is left to rain/hydrology alone.
   */
  private updateFloodCycle(dt: number): void {
    const phase = this.floodPhaseAt(this.simTime);
    if (phase === 'low') return;
    const W = this.width;
    let depthSum = 0;
    for (let x = 0; x < W; x++) depthSum += this.surfaceWater[x];
    const avgDepth = depthSum / W;
    const target = this.floodTargetDepth(this.simTime);
    // Rise/hold top-up rate vs recession drainage rate, cells per second.
    const maxDelta = (phase === 'receding' ? 0.34 : 0.5) * dt;
    const delta = clamp(target - avgDepth, -maxDelta, maxDelta);
    if (delta !== 0) {
      let added = 0;
      let removed = 0;
      for (let x = 0; x < W; x++) {
        const before = this.surfaceWater[x];
        const after = clamp(before + delta, 0, MAX_SURFACE_WATER);
        this.surfaceWater[x] = after;
        if (after > before) added += after - before;
        else removed += before - after;
      }
      if (added > 0) this.recordFluxKey('water.floodIn', 'water', added, 'in');
      if (removed > 0) this.recordFluxKey('water.floodOut', 'water', removed, 'out');
    }
    if ((phase === 'flooded' || phase === 'receding') && avgDepth > 1.2) {
      // Fertile silt settling out of the standing floodwater.
      const organicPerCell = 0.0016 * dt;
      const nutrientPerCell = 0.0013 * dt;
      let organicOverflow = 0;
      let nutrientOverflow = 0;
      let cells = 0;
      for (let x = 0; x < W; x++) {
        const sy = this.surfaceY[x];
        if (sy >= this.height) continue;
        const i = sy * W + x;
        if (this.material[i] === Material.Air || this.material[i] === Material.Bedrock) continue;
        cells++;
        organicOverflow += this.addToField(this.organic, i, organicPerCell);
        nutrientOverflow += this.addToField(this.nutrients, i, nutrientPerCell);
      }
      this.recordFluxKey('carbon.floodSediment', 'carbon', organicPerCell * cells, 'in');
      this.recordFluxKey('nutrients.floodSediment', 'nutrients', nutrientPerCell * cells, 'in');
      if (organicOverflow > 0) this.recordFluxKey('carbon.clampOverflow', 'carbon', organicOverflow, 'out');
      if (nutrientOverflow > 0) this.recordFluxKey('nutrients.clampOverflow', 'nutrients', nutrientOverflow, 'out');
      this.soilDirty = true;
    }
  }

  private updateRainAndSedimentFlux(dt: number): void {
    const sizeMul = 0.55 + (this.params.raindropSize / 100) * 1.1;
    const rainRate = (this.params.rainfall / 100) * 260;
    this.rainAccumulator += rainRate * dt;
    while (this.rainAccumulator >= 1 && this.rain.length < MAX_RAIN) {
      this.rainAccumulator -= 1;
      const windVx = this.getWindAt(0);
      // Drop water is budget-calibrated: at default rainfall the input
      // (~3 units/s) roughly balances evaporation + transpiration +
      // drainage instead of flooding every column to its cap.
      const dropWater = (0.014 + (this.params.rainfall / 100) * 0.016) * sizeMul;
      this.rain.push({
        x: this.rng.weather.next() * (this.width + 48) - 24,
        y: -3 - this.rng.weather.next() * 10,
        vx: windVx * 1.15 + (this.rng.weather.next() - 0.5) * 2,
        vy: 44 + (this.params.rainfall / 100) * 24 + this.rng.weather.next() * 12,
        size: (0.65 + this.rng.weather.next() * 0.7) * sizeMul * SCALE.rain,
        alpha: 0.24 + this.rng.weather.next() * 0.42,
        water: dropWater,
      });
      this.recordFlux('water', 'rain', dropWater, 'in');
    }

    const sedRate = (this.params.sedimentFlux / 100) * 11;
    this.sedAccumulator += sedRate * dt;
    while (this.sedAccumulator >= 1 && this.splashes.length < MAX_SPLASH) {
      this.sedAccumulator -= 1;
      const x = this.rng.weather.next() * this.width;
      const mat = this.rng.weather.next() > 0.34 ? Material.Sand : this.rng.weather.next() > 0.42 ? Material.Clay : Material.Loam;
      const sedOrganic = mat === Material.Loam ? 0.45 : 0.08;
      this.splashes.push({
        x,
        y: -1 - this.rng.weather.next() * 6,
        vx: this.getWindAt(8) * 0.8 + (this.rng.weather.next() - 0.5) * 3,
        vy: 14 + this.rng.weather.next() * 9,
        life: 0,
        maxLife: 14,
        size: (1.0 + this.rng.weather.next() * 0.6) * SCALE.particle,
        kind: 'sediment',
        color: mat === Material.Sand ? '#b5976d' : mat === Material.Clay ? '#8f6f52' : '#5e4b39',
        material: mat,
        organic: sedOrganic,
        mineral: 0.36,
        water: 0.18,
      });
      // Aeolian/fluvial sediment is an external input to all three pools.
      this.recordFlux('carbon', 'sedimentInput', sedOrganic, 'in');
      this.recordFlux('nutrients', 'sedimentInput', 0.36, 'in');
      this.recordFlux('water', 'sedimentInput', 0.18, 'in');
    }

    const windBase = this.getWindAt(30);
    for (let i = this.rain.length - 1; i >= 0; i--) {
      const r = this.rain[i];
      r.vx = lerp(r.vx, windBase * 1.1, dt * 1.8);
      r.vy = Math.min(82, r.vy + 26 * dt);
      r.x += r.vx * dt;
      r.y += r.vy * dt;

      if (r.x < -30 || r.x > this.width + 30 || r.y >= this.height) {
        this.recordFlux('water', 'rainEdgeLoss', r.water, 'out');
        this.rain.splice(i, 1);
        continue;
      }

      const gx = Math.floor(r.x);
      if (gx < 0 || gx >= this.width) continue;
      const sy = this.surfaceY[gx];
      const waterSurface = sy - this.surfaceWater[gx];

      if (r.y >= waterSurface) {
        this.handleRainImpact(gx, sy, r);
        this.rain.splice(i, 1);
      }
    }
  }

  private handleRainImpact(gx: number, sy: number, r: RainDrop): void {
    // Conserving partition of the drop: part infiltrates the surface cell,
    // the rest (plus any infiltration overflow) becomes surface water, and
    // surface overflow above the depth cap is accounted runoff.
    if (sy < 0 || sy >= this.height) {
      this.recordFlux('water', 'runoff', r.water, 'out');
      return;
    }
    const i = this.idx(gx, sy);
    const infiltrate = r.water * 0.58;
    const overflow = this.addToField(this.moisture, i, infiltrate);
    const runoff = this.addSurfaceWater(gx, r.water - infiltrate + overflow);
    if (runoff > 0) this.recordFlux('water', 'runoff', runoff, 'out');
    const compFactor = this.params.compactionRate / 100;
    if (this.material[i] !== Material.Bedrock && this.rootStabilization[gx] < 0.35) {
      this.compaction[i] = clamp(this.compaction[i] + 0.012 * compFactor, 0, 1);
    }
    this.soilDirty = true;

    if (this.splashes.length < MAX_SPLASH && this.rng.weather.next() < 0.36) {
      const hitWater = this.surfaceWater[gx] > 0.3;
      this.splashes.push({
        x: gx + 0.5,
        y: Math.max(0, sy - (hitWater ? this.surfaceWater[gx] : 0.3)),
        vx: (this.rng.weather.next() - 0.5) * 18 + r.vx * 0.15,
        vy: -(5 + this.rng.weather.next() * 10),
        life: 0,
        maxLife: 0.38 + this.rng.weather.next() * 0.2,
        size: (0.65 + this.rng.weather.next() * 0.5) * SCALE.particle,
        kind: 'water',
        color: hitWater ? '#92d4ec' : '#7ebbd1',
      });
    }

    const eros = (this.params.erosionStrength / 100) * (0.6 + (this.params.raindropSize / 100) * 0.8);
    if (eros > 0.05 && this.material[i] !== Material.Bedrock && sy > 20) {
      const ly = gx > 0 ? this.surfaceY[gx - 1] : sy;
      const ry = gx < this.width - 1 ? this.surfaceY[gx + 1] : sy;
      const slope = Math.max(Math.abs(ly - sy), Math.abs(ry - sy));
      const rootShield = this.rootStabilization[gx] * (this.params.rootStabilization / 100) * 0.92;
      const waterShield = this.surfaceWater[gx] > 1.2 ? 0.55 : 0;
      const prob = eros * (0.012 + slope * 0.032) * (1 - clamp(rootShield + waterShield, 0, 0.94));
      if (this.rng.weather.next() < prob && this.splashes.length < MAX_SPLASH) {
        const mat = this.material[i] as Material;
        const org = this.organic[i];
        const min = this.nutrients[i];
        const wet = this.moisture[i];
        this.material[i] = Material.Air;
        this.moisture[i] = 0;
        this.organic[i] = 0;
        this.nutrients[i] = 0;
        this.compaction[i] = 0;
        this.surfaceY[gx] = Math.min(this.height, sy + 1);
        this.solidCells = Math.max(0, this.solidCells - 1);

        const downhill = ly > ry ? -1 : rightIsLower(ry, ly) ? 1 : this.rng.weather.next() < 0.5 ? -1 : 1;
        this.splashes.push({
          x: gx + 0.5,
          y: sy - 0.5,
          vx: downhill * (4 + this.rng.weather.next() * 10) + r.vx * 0.12,
          vy: -(5 + this.rng.weather.next() * 6),
          life: 0,
          maxLife: 5,
          size: 1.05 * SCALE.particle,
          kind: mat === Material.Litter ? 'litter' : 'sediment',
          color:
            mat === Material.Litter ? '#7c5c3a' : mat === Material.Loam ? '#574432' : mat === Material.Sand ? '#b5976d' : '#8f6f52',
          material: mat,
          organic: org,
          mineral: min,
          water: wet,
        });
        this.recordFlux('carbon', 'erosion', org, 'internal');
        this.recordFlux('nutrients', 'erosion', min, 'internal');
        this.recordFlux('water', 'erosion', wet, 'internal');
      }
    }
  }

  /** Account a particle leaving the tracked pools without depositing. */
  private exportParticle(p: SplashParticle): void {
    if ((p.water ?? 0) > 0) this.recordFlux('water', 'particleExport', p.water ?? 0, 'out');
    if ((p.organic ?? 0) > 0) this.recordFlux('carbon', 'particleExport', p.organic ?? 0, 'out');
    if ((p.mineral ?? 0) > 0) this.recordFlux('nutrients', 'particleExport', p.mineral ?? 0, 'out');
  }

  private updateSplashes(dt: number): void {
    const grav = 38;
    for (let i = this.splashes.length - 1; i >= 0; i--) {
      const p = this.splashes[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.exportParticle(p);
        this.splashes.splice(i, 1);
        continue;
      }

      if (p.kind === 'petal' || p.kind === 'litter') {
        p.vx = lerp(p.vx, this.getWindAt(p.y) * 0.65 + Math.sin(this.simTime * 3 + i) * 3.5, dt * 2.2);
        p.vy = lerp(p.vy, 7.5 + (p.kind === 'litter' ? 4.5 : 0), dt * 2.5);
      } else if (p.kind === 'sediment') {
        p.vy = Math.min(48, p.vy + grav * dt * 0.85);
        p.vx = lerp(p.vx, this.getWindAt(p.y) * 0.25, dt * 1.1);
      } else {
        p.vy += grav * dt;
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;

      if (p.x < 0 || p.x >= this.width) {
        if (p.kind === 'sediment') {
          p.x = clamp(p.x, 0.5, this.width - 0.5);
          p.vx *= -0.3;
        } else {
          this.exportParticle(p);
          this.splashes.splice(i, 1);
          continue;
        }
      }
      if (p.y >= this.height) {
        this.exportParticle(p);
        this.splashes.splice(i, 1);
        continue;
      }
      if (p.kind !== 'water') {
        const gx = clamp(Math.floor(p.x), 0, this.width - 1);
        if (p.y >= this.surfaceY[gx] - 0.2) {
          const deposited = this.depositParticle(
            gx,
            p.kind === 'sediment' ? (p.material ?? Material.Sand) : Material.Litter,
            p.organic ?? 0,
            p.mineral ?? 0,
            p.water ?? 0,
          );
          if (!deposited) this.exportParticle(p);
          this.splashes.splice(i, 1);
        }
      }
    }
  }

  private depositParticle(gx: number, mat: Material, organic: number, mineral: number, water = 0): boolean {
    let tx = gx;
    const reposeMax = Math.round(1 + (this.params.angleOfRepose / 100) * 3);
    const maxDrop = mat === Material.Sand ? reposeMax : reposeMax + 1;
    for (let step = 0; step < 6; step++) {
      const cy = this.surfaceY[tx];
      const ly = tx > 0 ? this.surfaceY[tx - 1] : cy - 6;
      const ry = tx < this.width - 1 ? this.surfaceY[tx + 1] : cy - 6;
      const dl = ly - cy;
      const dr = ry - cy;
      if (dl > maxDrop && dl >= dr) tx--;
      else if (dr > maxDrop) tx++;
      else break;
    }

    const ty = this.surfaceY[tx] - 1;
    if (ty < 60 || ty >= this.height) return false;

    const i = this.idx(tx, ty);
    this.material[i] = mat;
    // The particle's carried stocks become the new cell's stocks. Sediment
    // landing in standing water also soaks up surface water (a transfer,
    // not creation). Anything above a field cap is accounted overflow.
    let carriedWater = water;
    if (this.surfaceWater[tx] > 0.15 && carriedWater < 0.85) {
      const soak = Math.min(this.surfaceWater[tx], 0.85 - carriedWater);
      this.surfaceWater[tx] -= soak;
      carriedWater += soak;
    }
    const waterOverflow = this.addToField(this.moisture, i, carriedWater);
    const organicOverflow = this.addToField(this.organic, i, organic);
    const nutrientOverflow = this.addToField(this.nutrients, i, mineral);
    if (waterOverflow > 0) this.recordFlux('water', 'clampOverflow', waterOverflow, 'out');
    if (organicOverflow > 0) this.recordFlux('carbon', 'clampOverflow', organicOverflow, 'out');
    if (nutrientOverflow > 0) this.recordFlux('nutrients', 'clampOverflow', nutrientOverflow, 'out');
    this.compaction[i] = mat === Material.Litter ? 0.05 : 0.22;
    this.phField[i] = mat === Material.Litter ? 5.6 : this.params.targetPh / 10;
    this.oxygenField[i] = mat === Material.Litter ? 0.95 : 0.72;
    this.strataLayer[i] = this.strataClock % 1;
    this.surfaceY[tx] = ty;
    this.solidCells++;
    this.soilDirty = true;
    return true;
  }

  private updateSpores(dt: number): void {
    for (let i = this.spores.length - 1; i >= 0; i--) {
      const s = this.spores[i];
      s.life += dt;
      if (s.life >= s.maxLife) {
        this.spores.splice(i, 1);
        continue;
      }
      const wind = this.getWindAt(s.y);
      s.vx = lerp(s.vx, wind * 0.5 + Math.sin(this.simTime * 1.9 + i * 2.1) * 2.8, dt * 1.8);
      s.vy = lerp(s.vy, s.kind === 'fungal' ? 2.4 + Math.cos(this.simTime * 1.4 + i) * 1.8 : 5.8, dt * 2.0);
      s.x += s.vx * dt;
      s.y += s.vy * dt;

      if (s.x < 2 || s.x >= this.width - 2 || s.y < -15) {
        this.spores.splice(i, 1);
        continue;
      }
      const gx = clamp(Math.floor(s.x), 0, this.width - 1);
      const sy = this.surfaceY[gx];
      if (s.y >= sy) {
        const idx = this.idx(gx, Math.min(this.height - 1, sy));
        if (s.kind === 'fungal') {
          if (this.moisture[idx] > 0.34 && this.organic[idx] > 0.14 && this.hyphae.length < MAX_HYPHAE - 50) {
            let near = false;
            for (let hi = 0; hi < this.hyphae.length; hi += 6) {
              const h = this.hyphae[hi];
              if (Math.hypot(h.x - gx, h.y - (sy + 4)) < 14) {
                near = true;
                break;
              }
            }
            if (!near) this.spawnMyceliumColony(gx, sy + 4, 14);
          }
        } else if (s.kind === 'seed' && s.species) {
          this.tryGerminate(gx, s.species);
        }
        this.spores.splice(i, 1);
      }
    }
  }

  private updateHydrology(dt: number): void {
    const W = this.width;
    const H = this.height;
    const material = this.material;
    const moisture = this.moisture;
    const nutrients = this.nutrients;
    const compaction = this.compaction;
    const burrowField = this.burrowField;
    const surfaceY = this.surfaceY;
    const surfaceWater = this.surfaceWater;
    const tempMul = 0.4 + (this.params.temperature / 100) * 1.3;
    const evap = (this.params.evaporation / 100) * (0.012 + (this.params.sunlight / 100) * 0.025) * tempMul * dt;
    const infilMul = 0.3 + (this.params.infiltrationRate / 100) * 1.5;
    const drainMul = (this.params.drainageRate / 100) * 0.08 * dt;
    const leachMul = (this.params.nutrientLeaching / 100) * 0.25;
    const cloudMul = this.params.cloudCover > 70 ? 0.55 : 1;
    // Aggregated ledger totals for this tick (recording per cell would be
    // needlessly slow and the totals are what the budget needs).
    let evaporationOut = 0;
    let edgeRunoffOut = 0;
    let drainageOut = 0;
    let leachingOut = 0;
    let runoffOut = 0;
    let leachingInternal = 0;

    // 1. Shallow surface water equalization (conserving transfers)
    for (let pass = 0; pass < 4; pass++) {
      const forward = pass % 2 === 0;
      for (let k = 0; k < W - 1; k++) {
        const x = forward ? k : W - 2 - k;
        const h1 = surfaceY[x] - surfaceWater[x];
        const h2 = surfaceY[x + 1] - surfaceWater[x + 1];
        const diff = h2 - h1;
        if (diff > 0.05 && surfaceWater[x] > 0.001) {
          const flow = Math.min(surfaceWater[x] * 0.45, diff * 0.32);
          surfaceWater[x] -= flow;
          surfaceWater[x + 1] += flow;
        } else if (diff < -0.05 && surfaceWater[x + 1] > 0.001) {
          const flow = Math.min(surfaceWater[x + 1] * 0.45, -diff * 0.32);
          surfaceWater[x + 1] -= flow;
          surfaceWater[x] += flow;
        }
      }
    }

    // 2. Surface infiltration, evaporation, edge runoff and soil evaporation
    let minSurfaceY = H;
    for (let x = 0; x < W; x++) {
      let sw = surfaceWater[x];
      const sy = surfaceY[x];
      if (sy < minSurfaceY) minSurfaceY = sy;
      if (sw > 0) {
        if (x === 0 || x === W - 1) {
          const edgeLoss = sw * 0.12;
          sw -= edgeLoss;
          edgeRunoffOut += edgeLoss;
        }
        if (sy < H) {
          const ti = sy * W + x;
          const perm = SURFACE_PERM[material[ti]] * infilMul * (1 + burrowField[ti] * 0.65);
          // Transfer, limited by both surface supply and soil pore space.
          const absorb = Math.min(sw, (1 - moisture[ti]) * perm * dt * 2.2, 1 - moisture[ti]);
          moisture[ti] += absorb;
          sw -= absorb;
        }
        const evaporated = Math.min(sw, evap * cloudMul);
        sw -= evaporated;
        evaporationOut += evaporated;
        surfaceWater[x] = sw;
      } else if (sy < H) {
        // Bare soil dries from the surface cell: this is what makes a
        // no-rain world actually drought-stress its plants.
        const ti = sy * W + x;
        if (material[ti] !== Material.Air) {
          const soilEvap = Math.min(
            moisture[ti],
            evap * 0.22 * cloudMul * (0.35 + moisture[ti]),
          );
          moisture[ti] -= soilEvap;
          evaporationOut += soilEvap;
        }
      }
    }

    // 3. Staggered subsurface percolation (half the rows per tick).
    // No solid cell sits above its column's surfaceY (preset load, snapshot
    // restore and excavate recompute surface heights; erosion/deposition
    // move surfaceY with the cell they remove/add), so rows above the
    // highest surface are all Air and the scan can stop there. The row
    // parity sequence from the bottom is unchanged.
    let dirty = false;
    const stride = 2;
    const offset = this.hydroRowCursor % stride;
    this.hydroRowCursor++;
    const topRow = Math.max(74, minSurfaceY);

    for (let y = H - 2 - offset; y >= topRow; y -= stride) {
      const rowBase = y * W;
      const belowBase = rowBase + W;
      for (let x = 0; x < W; x++) {
        const i = rowBase + x;
        const mat = material[i];
        if (mat === Material.Air) continue;
        const m = moisture[i];
        if (m < 0.04) continue;

        const bi = belowBase + x;
        const bmat = material[bi];
        if (bmat !== Material.Air && bmat !== Material.Bedrock && mat !== Material.Bedrock) {
          const perm = PERCOLATION_PERM[mat] * infilMul * (1 - compaction[i] * 0.45 + burrowField[i] * 0.6);
          const bm = moisture[bi];
          if (m > bm + 0.02) {
            const move = Math.min((m - bm) * 0.35, perm * dt * 1.4, 1 - bm, m);
            if (move > 0) {
              moisture[i] -= move;
              moisture[bi] += move;
              // Leached nutrients move with the water, limited by the
              // receiving cell's capacity; the rest stays put.
              const nMove = Math.min(move * nutrients[i] * leachMul, nutrients[i], 1 - nutrients[bi]);
              if (nMove > 0) {
                nutrients[i] -= nMove;
                nutrients[bi] += nMove;
                leachingInternal += nMove;
              }
              dirty = true;
            }
          }
        } else if (bmat === Material.Bedrock && m > (mat === Material.Bedrock ? 0.3 : 0.65)) {
          // Drainage out of the profile over bedrock, carrying nutrients.
          const drained = Math.min(drainMul, Math.max(0, m - 0.1));
          if (drained > 0) {
            moisture[i] -= drained;
            drainageOut += drained;
            const nDrained = Math.min(nutrients[i], drained * nutrients[i] * leachMul * 2);
            if (nDrained > 0) {
              nutrients[i] -= nDrained;
              leachingOut += nDrained;
            }
            dirty = true;
          }
        }

        if (x < W - 1 && mat !== Material.Bedrock) {
          const ri = i + 1;
          if (material[ri] !== Material.Air && material[ri] !== Material.Bedrock) {
            const diff = moisture[i] - moisture[ri];
            if (Math.abs(diff) > 0.06) {
              let flow = diff * 0.22 * dt;
              // Limit by source stock and destination pore space either way.
              flow = flow > 0
                ? Math.min(flow, moisture[i], 1 - moisture[ri])
                : -Math.min(-flow, moisture[ri], 1 - moisture[i]);
              if (flow !== 0) {
                moisture[i] -= flow;
                moisture[ri] += flow;
                dirty = true;
              }
            }
          }
        }

        // Saturation excess back to the surface pool; overflow is runoff.
        if (y === surfaceY[x] && moisture[i] > 0.94 && mat !== Material.Bedrock) {
          const excess = (moisture[i] - 0.94) * 0.5;
          moisture[i] -= excess;
          runoffOut += this.addSurfaceWater(x, excess);
        }
      }
    }

    if (evaporationOut > 0) this.recordFluxKey('water.evaporation', 'water', evaporationOut, 'out');
    if (edgeRunoffOut > 0) this.recordFluxKey('water.edgeRunoff', 'water', edgeRunoffOut, 'out');
    if (drainageOut > 0) this.recordFluxKey('water.drainage', 'water', drainageOut, 'out');
    if (runoffOut > 0) this.recordFluxKey('water.runoff', 'water', runoffOut, 'out');
    if (leachingOut > 0) this.recordFluxKey('nutrients.leaching', 'nutrients', leachingOut, 'out');
    if (leachingInternal > 0) this.recordFluxKey('nutrients.leachingDownProfile', 'nutrients', leachingInternal, 'internal');
    if (dirty) this.soilDirty = true;
  }

  private updateBiogeochemistry(dt: number): void {
    const W = this.width;
    const H = this.height;
    const material = this.material;
    const moisture = this.moisture;
    const organic = this.organic;
    const nutrients = this.nutrients;
    const compaction = this.compaction;
    const phField = this.phField;
    const oxygenField = this.oxygenField;
    const myceliumField = this.myceliumField;
    const burrowField = this.burrowField;
    const surfaceY = this.surfaceY;
    const humusMul = 0.2 + (this.params.humusDecay / 100) * 1.6;
    const weatherMul = (this.params.mineralWeathering / 100) * 0.015;
    const targetPh = this.params.targetPh / 10;
    const oxyTarget = this.params.oxygenation / 100;
    const decompMul = 0.2 + (this.params.decompositionRate / 100) * 1.6;
    const mycMul = this.params.myceliumActivity / 100;
    const oxyLerp = dt * 0.4;
    const phLerp = dt * 0.12;
    let changed = false;
    let weatheringIn = 0;
    let decompositionCarbonOut = 0;
    let mineralisationIn = 0;
    let humusTransfer = 0;

    // Sample every other row for crisp performance on 320x340. Rows above
    // the highest surface are all Air (see updateHydrology), so start at
    // the first sampled row that can hold soil, keeping the row parity.
    const offset = this.hydroRowCursor % 2;
    let minSurfaceY = H;
    for (let x = 0; x < W; x++) if (surfaceY[x] < minSurfaceY) minSurfaceY = surfaceY[x];
    let startY = Math.floor(H * 0.34) + offset;
    if (startY < minSurfaceY) {
      const diff = minSurfaceY - startY;
      startY += diff + (diff % 2);
    }
    for (let y = startY; y < H - 4; y += 2) {
      const rowBase = y * W;
      for (let x = 0; x < W; x++) {
        const i = rowBase + x;
        const mat = material[i];
        if (mat === Material.Air || mat === Material.Bedrock) continue;

        const m = moisture[i];
        const myc = myceliumField[i];
        const org = organic[i];

        // Soil aeration & oxygenation driven by porosity, burrows, and user parameter
        const depthNorm = Math.min(1, Math.max(0, y - surfaceY[x]) / 45);
        const eqOxyRaw = (1 - depthNorm * 0.72) * oxyTarget * (1 - compaction[i] * 0.55) + burrowField[i] * 0.4;
        const eqOxy = eqOxyRaw < 0.05 ? 0.05 : eqOxyRaw > 1 ? 1 : eqOxyRaw;
        oxygenField[i] = oxygenField[i] + (eqOxy - oxygenField[i]) * oxyLerp;

        // Slow pH drift toward target pH (shifted slightly acidic by humus & hyphae)
        const localPhRaw = targetPh - org * 0.65 - myc * 0.25 + (mat === Material.Clay ? 0.35 : 0);
        const localPhGoal = localPhRaw < 4.0 ? 4.0 : localPhRaw > 8.5 ? 8.5 : localPhRaw;
        phField[i] = phField[i] + (localPhGoal - phField[i]) * phLerp;

        if ((mat === Material.Clay || mat === Material.Sand) && m > 0.2 && nutrients[i] < 0.45) {
          // Mineral weathering: an accounted nutrient input, scaled so the
          // whole profile does not saturate in minutes. (addToField inlined)
          const wanted = weatherMul * m * dt * 0.012;
          const added = Math.min(Math.max(0, 1 - nutrients[i]), wanted);
          nutrients[i] += added;
          weatheringIn += wanted - (wanted - added);
        }

        if (org > 0.04 && m > 0.16) {
          // Decomposition consumes organic carbon: most is respired as CO2,
          // and a stoichiometric fraction of the decomposed matter releases
          // plant-available nutrients. The rate scale keeps soil carbon
          // turnover on a ~1000 sim-second timescale rather than minutes.
          const rate =
            (0.008 * humusMul + myc * 0.06 * decompMul * mycMul) * m * (0.4 + oxygenField[i] * 0.8);
          const decomposed = Math.min(org, rate * dt * 0.006);
          if (decomposed > 0) {
            organic[i] -= decomposed;
            decompositionCarbonOut += decomposed;
            const nutrientYield = decomposed * 0.55;
            const nutrientAdded = Math.min(Math.max(0, 1 - nutrients[i]), nutrientYield);
            nutrients[i] += nutrientAdded;
            mineralisationIn += nutrientYield - (nutrientYield - nutrientAdded);
            const orgNow = organic[i];
            if (mat === Material.Litter && myc > 0.2 && orgNow < 0.62 && this.rng.ecology.next() < 0.02 * dt * decompMul) {
              // Humified litter becomes loam, keeping whatever carbon remains.
              material[i] = Material.Loam;
              compaction[i] = 0.16;
              changed = true;
            }
            if ((mat === Material.Sand || mat === Material.Clay) && orgNow > 0.45 && myc > 0.2 && this.rng.ecology.next() < 0.06 * dt) {
              material[i] = Material.Loam;
              changed = true;
            }
            // Dissolved organic matter illuviates downward as a transfer.
            const below = i + W;
            if (y < H - 5 && material[below] !== Material.Air && material[below] !== Material.Bedrock) {
              if (organic[below] < orgNow - 0.08) {
                const move = Math.min(
                  0.0006 * dt * (0.4 + m),
                  organic[i] * 0.05,
                  1 - organic[below],
                );
                if (move > 0) {
                  organic[i] -= move;
                  organic[below] += move;
                  humusTransfer += move;
                  changed = true;
                }
              }
            }
          }
        }
      }
    }

    if (weatheringIn > 0) this.recordFluxKey('nutrients.mineralWeathering', 'nutrients', weatheringIn, 'in');
    if (decompositionCarbonOut > 0) {
      this.recordFluxKey('carbon.decompositionRespired', 'carbon', decompositionCarbonOut * 0.7, 'out');
      this.recordFluxKey('carbon.decompositionMineralised', 'carbon', decompositionCarbonOut * 0.3, 'out');
    }
    if (mineralisationIn > 0) this.recordFluxKey('nutrients.decomposition', 'nutrients', mineralisationIn, 'in');
    if (humusTransfer > 0) this.recordFluxKey('carbon.illuviation', 'carbon', humusTransfer, 'internal');

    // Recompute column root stabilization across all flora (bigger trees
    // stabilise a wider span, scaled by their biomass/maturity)
    const rootStabilization = this.rootStabilization;
    rootStabilization.fill(0);
    for (const p of this.plants) {
      const isTree = TREE_SPECIES_SET.has(p.species);
      const span = isTree ? 30 : p.species === 'shrub' || p.species === 'bush' ? 16 : 9;
      const strength = p.species === 'moss' || p.species === 'grass' ? 0.85 : isTree ? 0.78 : 0.48;
      const maturityFactor = 0.35 + p.maturity * 0.65;
      const healthFactor = 0.4 + p.health * 0.6;
      const cx = Math.round(p.baseX);
      for (let x = Math.max(0, cx - span); x <= Math.min(W - 1, cx + span); x++) {
        const falloff = 1 - Math.abs(x - cx) / (span + 1);
        const total = rootStabilization[x] + falloff * strength * maturityFactor * healthFactor;
        rootStabilization[x] = total < 0 ? 0 : total > 1 ? 1 : total;
      }
    }

    if (changed) this.soilDirty = true;
  }

  // ---------------- MYCELIUM NETWORK & 6 FUNGI VARIANTS ----------------

  spawnMyceliumColony(gx: number, gy: number, initialSteps = 16): void {
    const x = clamp(gx, 6, this.width - 7);
    const sy = this.surfaceY[Math.round(x)];
    const y = clamp(Math.max(sy + 2, gy), sy + 2, this.height - 10);
    if (!this.isSolid(Math.floor(x), Math.floor(y))) return;

    const colonyId = this.nextColonyId++;
    const root: HyphaNode = {
      id: this.nextHyphaId++,
      x,
      y,
      parentId: null,
      depth: 0,
      thickness: 1.8 * SCALE.hypha,
      age: 0,
      energy: 1.0,
      isTip: false,
      angle: Math.PI * 0.5,
      colonyId,
      phase: 'Germ',
      dockedPlantId: null,
      anastomosisTargetId: null,
    };
    this.addHyphaNode(root);

    const arms = 4 + (colonyId % 2);
    for (let k = 0; k < arms; k++) {
      const ang = (k / arms) * Math.PI * 2 + (this.rng.fungi.next() - 0.5) * 0.35;
      const nx = clamp(root.x + Math.cos(ang) * 3.8, 3, this.width - 4);
      const ny = clamp(root.y + Math.sin(ang) * 2.8, this.surfaceY[Math.floor(nx)] + 1.2, this.height - 6);
      this.addHyphaNode({
        id: this.nextHyphaId++,
        x: nx,
        y: ny,
        parentId: root.id,
        depth: 1,
        thickness: 1.35 * SCALE.hypha,
        age: 0,
        energy: 0.92,
        isTip: true,
        angle: ang,
        colonyId,
        phase: 'Branching',
        dockedPlantId: null,
        anastomosisTargetId: null,
      });
    }

    for (let s = 0; s < initialSteps; s++) {
      this.growHyphaeBatch(0.22, true);
    }
    this.updateMyceliumField();
  }

  private addHyphaNode(node: HyphaNode): void {
    this.hyphae.push(node);
    if (node.dockedPlantId !== null) this.dockedHyphaCount++;
    this.hyphaMap.set(node.id, node);
    if (node.parentId !== null) {
      let arr = this.hyphaChildren.get(node.parentId);
      if (!arr) {
        arr = [];
        this.hyphaChildren.set(node.parentId, arr);
      }
      arr.push(node.id);
    }
  }

  private updateMycelium(dt: number): void {
    const act = this.params.myceliumActivity / 100;
    if (act <= 0.02) return;

    this.growHyphaeBatch(dt * act, false);
    this.updateMyceliumField();

    // Common mycorrhizal network nutrient equalization between linked plants
    // (skipped entirely when no hypha is docked, the usual capped state)
    const colonyMembers = this.dockedHyphaCount > 0 ? new Map<number, Set<number>>() : null;
    if (colonyMembers) for (const h of this.hyphae) {
      if (h.dockedPlantId !== null) {
        let set = colonyMembers.get(h.colonyId);
        if (!set) {
          set = new Set();
          colonyMembers.set(h.colonyId, set);
        }
        set.add(h.dockedPlantId);
      }
    }
    if (colonyMembers && colonyMembers.size > 0) {
      const plantById = new Map(this.plants.map((p) => [p.id, p]));
      for (const memberIds of colonyMembers.values()) {
        if (memberIds.size < 2) continue;
        let total = 0;
        const group: Plant[] = [];
        for (const id of memberIds) {
          const p = plantById.get(id);
          if (p) {
            group.push(p);
            total += p.nutrientBuffer;
          }
        }
        if (group.length >= 2) {
          // Move every member the same fraction toward the mean: the group
          // total is preserved exactly, so this is a conserving transfer.
          const avg = total / group.length;
          const frac = Math.min(1, 0.25 * act * dt);
          let moved = 0;
          for (const p of group) {
            const delta = (avg - p.nutrientBuffer) * frac;
            p.nutrientBuffer += delta;
            if (delta > 0) moved += delta;
          }
          if (moved > 0) this.recordFlux('nutrients', 'mycorrhizalSharing', moved, 'internal');
        }
      }
    }

    // Update mushrooms & fruiting bodies
    const fruitMul = this.params.fruitingRate / 100;
    for (let i = this.mushrooms.length - 1; i >= 0; i--) {
      const m = this.mushrooms[i];
      m.age += dt;
      if (m.variant === 'bracket' && m.attachedTreeId) {
        // Keep shelf fungi glued to their host trunk
        const tree = this.plants.find((p) => p.id === m.attachedTreeId);
        if (tree) {
          const tn = tree.nodes.find((n) => n.kind === 'stem' && n.depth >= 1 && n.depth <= 3);
          if (tn) {
            m.x = tn.x;
            m.y = tn.y;
          }
        }
        m.maturity = Math.min(1, m.maturity + dt * 0.025 * act * fruitMul);
        continue;
      }

      const gx = clamp(Math.floor(m.x), 0, this.width - 1);
      m.y = lerp(m.y, this.surfaceY[gx], dt * 2.5);
      const moist = this.moisture[this.idx(gx, Math.min(this.height - 1, this.surfaceY[gx]))];
      if (moist > 0.25) m.maturity = Math.min(1, m.maturity + dt * 0.05 * act * fruitMul);
      else m.maturity -= dt * 0.015;

      if (m.maturity > 0.78 && m.sporesReleased < 6 && this.rng.fungi.next() < 0.09 * dt) {
        m.sporesReleased++;
        for (let k = 0; k < 2; k++) {
          if (this.spores.length < MAX_SPORES) {
            this.spores.push({
              x: m.x + (this.rng.fungi.next() - 0.5) * 3,
              y: m.y - m.targetHeight * m.maturity * 0.85,
              vx: this.getWindAt(m.y) * 0.4 + (this.rng.fungi.next() - 0.5) * 4,
              vy: -(3.2 + this.rng.fungi.next() * 2.8),
              life: 0,
              maxLife: 11 + this.rng.fungi.next() * 6,
              size: (0.75 + this.rng.fungi.next() * 0.5) * SCALE.particle,
              kind: 'fungal',
            });
          }
        }
      }
      if (m.age > 140 || m.maturity <= 0.02) {
        // The fruiting body's carbon returns to the soil surface cell.
        const ci = this.idx(gx, Math.min(this.height - 1, this.surfaceY[gx]));
        const overflow = this.addToField(this.organic, ci, MUSHROOM_CARBON);
        if (overflow > 0) this.recordFlux('carbon', 'clampOverflow', overflow, 'out');
        this.recordFlux('carbon', 'mushroomReturn', MUSHROOM_CARBON - overflow, 'internal');
        this.mushrooms.splice(i, 1);
      }
    }

    if (this.mushrooms.length < MAX_MUSHROOMS && this.hyphae.length > 60 && this.rng.fungi.next() < 0.28 * act * fruitMul * dt) {
      const sample = this.hyphae[Math.floor(this.rng.fungi.next() * this.hyphae.length)];
      const gx = clamp(Math.floor(sample.x), 3, this.width - 4);
      const sy = this.surfaceY[gx];
      if (this.surfaceWater[gx] < 0.15 && sample.y - sy < 14 && sample.y - sy > 0.8) {
        const idx = this.idx(gx, sy);
        if (this.moisture[idx] > 0.36) {
          let crowded = false;
          for (const em of this.mushrooms) {
            if (em.variant !== 'bracket' && Math.abs(em.x - gx) < 5.2) {
              crowded = true;
              break;
            }
          }
          if (!crowded) {
            const variants: MushroomVariant[] = ['bonnet', 'chanterelle', 'amanita', 'morel', 'coral'];
            this.spawnMushroom(gx + (this.rng.fungi.next() - 0.5) * 1.2, sy, sample.colonyId, variants[Math.floor(this.rng.fungi.next() * variants.length)], 0.08);
          }
        }
      }
    }
  }

  private spawnMushroom(
    x: number,
    y: number,
    colonyId: number,
    variant: MushroomVariant,
    initialMaturity: number,
  ): void {
    if (this.ledgerActive) {
      // Fruiting is built from soil organic carbon; any shortfall (thin
      // soil) is an accounted fungal import rather than free carbon.
      const gx = clamp(Math.floor(x), 0, this.width - 1);
      const ci = this.idx(gx, clamp(Math.floor(Math.max(y, this.surfaceY[gx])), 0, this.height - 1));
      const taken = Math.min(this.organic[ci], MUSHROOM_CARBON);
      this.organic[ci] -= taken;
      this.recordFlux('carbon', 'mushroomGrowth', taken, 'internal');
      if (taken < MUSHROOM_CARBON) {
        this.recordFlux('carbon', 'fungalImport', MUSHROOM_CARBON - taken, 'in');
      }
    }
    this.mushrooms.push({
      id: this.nextMushroomId++,
      x,
      y,
      colonyId,
      age: 0,
      maturity: initialMaturity,
      targetHeight: (variant === 'morel' ? 7.2 + this.rng.fungi.next() * 2.5 : variant === 'coral' ? 5.6 + this.rng.fungi.next() * 2 : 5.2 + this.rng.fungi.next() * 3.6) * SCALE.mushroom,
      capRadius: (variant === 'amanita' ? 3.4 + this.rng.fungi.next() * 1.2 : variant === 'chanterelle' ? 3.0 + this.rng.fungi.next() * 1.0 : 2.3 + this.rng.fungi.next() * 1.1) * SCALE.mushroom,
      lean: (this.rng.fungi.next() - 0.5) * 0.35,
      hueShift: (this.rng.fungi.next() - 0.5) * 14,
      variant,
      sporesReleased: 0,
    });
  }

  private growHyphaeBatch(dt: number, fastInit: boolean): void {
    if (this.hyphae.length >= MAX_HYPHAE) return;
    const tips: HyphaNode[] = [];
    for (const h of this.hyphae) {
      h.age += dt;
      if (h.isTip && h.depth < 28 && h.energy > 0.08) tips.push(h);
    }

    const anastProb = (this.params.anastomosisRate / 100) * 0.58;
    const limit = fastInit ? Math.min(tips.length, 20) : Math.min(tips.length, 12);

    for (let k = 0; k < limit; k++) {
      if (this.hyphae.length >= MAX_HYPHAE) break;
      const tip = tips[Math.floor(this.rng.fungi.next() * tips.length)];
      if (!tip.isTip) continue;

      const gx = clamp(Math.floor(tip.x), 1, this.width - 2);
      const gy = clamp(Math.floor(tip.y), 1, this.height - 2);
      const ci = this.idx(gx, gy);
      if (!fastInit && this.moisture[ci] < 0.16) continue;

      let bestAngle = tip.angle + (this.rng.fungi.next() - 0.5) * 0.85;
      let bestScore = -999;

      for (let c = 0; c < 4; c++) {
        const cand = tip.angle + (this.rng.fungi.next() - 0.5) * 1.6;
        const dist = 3.6 + this.rng.fungi.next() * 2.0;
        const tx = clamp(tip.x + Math.cos(cand) * dist, 2, this.width - 3);
        const ty = clamp(tip.y + Math.sin(cand) * dist, 2, this.height - 4);
        const ix = Math.floor(tx);
        const iy = Math.floor(ty);
        if (iy <= this.surfaceY[ix] || this.material[this.idx(ix, iy)] === Material.Bedrock) continue;
        const ti = this.idx(ix, iy);
        const depthPen = Math.max(0, iy - this.surfaceY[ix] - 28) * 0.06;
        const score =
          this.organic[ti] * 1.45 +
          this.moisture[ti] * 0.95 +
          Math.abs(Math.cos(cand)) * 0.45 -
          depthPen -
          this.myceliumField[ti] * 0.5 +
          this.rng.fungi.next() * 0.25;
        if (score > bestScore) {
          bestScore = score;
          bestAngle = cand;
        }
      }
      if (bestScore < -500) {
        tip.isTip = false;
        continue;
      }

      const segLen = 3.2 + this.rng.fungi.next() * 2.2;
      const nx = clamp(tip.x + Math.cos(bestAngle) * segLen, 2, this.width - 3);
      const ny = clamp(tip.y + Math.sin(bestAngle) * segLen, this.surfaceY[Math.floor(nx)] + 0.9, this.height - 4);

      const newNode: HyphaNode = {
        id: this.nextHyphaId++,
        x: nx,
        y: ny,
        parentId: tip.id,
        depth: tip.depth + 1,
        thickness: Math.max(0.45, tip.thickness * 0.92),
        age: 0,
        energy: clamp(tip.energy * 0.96 + this.organic[ci] * 0.14 + this.moisture[ci] * 0.05, 0, 1.2),
        isTip: true,
        angle: bestAngle,
        colonyId: tip.colonyId,
        phase: tip.depth < 3 ? 'Germ' : tip.depth < 10 ? 'Branching' : 'Rhizomorph',
        dockedPlantId: null,
        anastomosisTargetId: null,
      };

      if (!fastInit && this.rng.fungi.next() < anastProb) {
        for (let hi = 0; hi < this.hyphae.length; hi += 3) {
          const other = this.hyphae[hi];
          if (other.id === tip.id || other.id === tip.parentId) continue;
          const d = Math.hypot(other.x - nx, other.y - ny);
          if (d < 6.4 && d > 1.8) {
            newNode.anastomosisTargetId = other.id;
            newNode.phase = 'Rhizomorph';
            newNode.isTip = false;
            break;
          }
        }
      }

      // Dock onto plant roots
      for (const p of this.plants) {
        if (Math.abs(p.baseX - nx) > 36) continue;
        for (const rn of p.roots) {
          if (Math.hypot(rn.x - nx, rn.y - ny) < 4.2) {
            if (!rn.mycorrhizal) {
              rn.mycorrhizal = true;
              p.mycorrhizalLinks++;
            }
            newNode.dockedPlantId = p.id;
            newNode.phase = 'Mycorrhizal';
            newNode.energy = Math.min(1.2, newNode.energy + 0.35);
            // First nutrient delivery on docking is transferred from the
            // soil cell the hypha occupies, not created.
            const delivery = Math.min(0.06, this.nutrients[ci], Math.max(0, 1.5 - p.nutrientBuffer));
            if (delivery > 0) {
              this.nutrients[ci] -= delivery;
              p.nutrientBuffer += delivery;
              this.recordFlux('nutrients', 'mycorrhizalDelivery', delivery, 'internal');
            }
            break;
          }
        }
        if (newNode.dockedPlantId !== null) break;
      }

      this.addHyphaNode(newNode);
      tip.isTip = false;

      if (this.hyphae.length < MAX_HYPHAE - 2 && this.rng.fungi.next() < 0.38 + this.organic[ci] * 0.25) {
        const bAng = bestAngle + (this.rng.fungi.next() < 0.5 ? 1 : -1) * (0.55 + this.rng.fungi.next() * 0.55);
        const bx = clamp(tip.x + Math.cos(bAng) * (segLen * 0.88), 2, this.width - 3);
        const by = clamp(tip.y + Math.sin(bAng) * (segLen * 0.88), this.surfaceY[Math.floor(bx)] + 0.9, this.height - 4);
        if (this.material[this.idx(Math.floor(bx), Math.floor(by))] !== Material.Bedrock) {
          this.addHyphaNode({
            id: this.nextHyphaId++,
            x: bx,
            y: by,
            parentId: tip.id,
            depth: tip.depth + 1,
            thickness: Math.max(0.4, tip.thickness * 0.84),
            age: 0,
            energy: newNode.energy * 0.85,
            isTip: true,
            angle: bAng,
            colonyId: tip.colonyId,
            phase: 'Branching',
            dockedPlantId: null,
            anastomosisTargetId: null,
          });
        }
      }
    }
  }

  private updateMyceliumField(): void {
    const field = this.myceliumField;
    // Decay only cells that have ever been stamped/restored non-zero;
    // every other cell is exactly 0 and 0 * 0.86 === 0.
    const active = this.myceliumActiveCells;
    const mark = this.myceliumActiveMark;
    for (let k = 0; k < this.myceliumActiveCount; k++) {
      field[active[k]] *= 0.86;
    }
    const W = this.width;
    const H = this.height;
    for (const h of this.hyphae) {
      const cx = Math.floor(h.x);
      const cy = Math.floor(h.y);
      const amount = h.dockedPlantId ? 0.55 : 0.36;
      // Interior hyphae (the overwhelming majority) stamp the same 4x4
      // sparse footprint without per-cell bounds checks; stamp order and
      // arithmetic are unchanged either way.
      if (cx >= 3 && cx < W - 3 && cy >= 3 && cy < H - 3) {
        const base = cy * W + cx;
        for (let dy = -3; dy <= 3; dy += 2) {
          const row = base + dy * W;
          for (let dx = -3; dx <= 3; dx += 2) {
            const idx = row + dx;
            if (!mark[idx]) {
              mark[idx] = 1;
              active[this.myceliumActiveCount++] = idx;
            }
            field[idx] = Math.min(1, field[idx] + amount);
          }
        }
      } else {
        for (let dy = -3; dy <= 3; dy += 2) {
          for (let dx = -3; dx <= 3; dx += 2) {
            const x = cx + dx;
            const y = cy + dy;
            if (x < 0 || x >= W || y < 0 || y >= H) continue;
            const idx = y * W + x;
            if (!mark[idx]) {
              mark[idx] = 1;
              active[this.myceliumActiveCount++] = idx;
            }
            field[idx] = Math.min(1, field[idx] + amount);
          }
        }
      }
    }
  }

  private updatePulses(dt: number): void {
    const spawnChance = (this.params.myceliumActivity / 100) * 28 * dt;
    if (this.pulses.length < MAX_PULSES && this.hyphae.length > 8 && this.rng.fungi.next() < spawnChance) {
      const h = this.hyphae[Math.floor(this.rng.fungi.next() * this.hyphae.length)];
      if (h.parentId !== null) {
        const isCarbon = h.dockedPlantId !== null || this.rng.fungi.next() < 0.35;
        this.pulses.push({
          fromNodeId: isCarbon ? h.id : h.parentId,
          toNodeId: isCarbon ? h.parentId : h.id,
          t: 0,
          speed: 1.4 + this.rng.fungi.next() * 1.4,
          kind: isCarbon ? 'carbon' : 'nutrient',
        });
      }
    }

    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const p = this.pulses[i];
      p.t += p.speed * dt;
      if (p.t >= 1) {
        const current = this.hyphaMap.get(p.toNodeId);
        if (!current || this.rng.fungi.next() < 0.14) {
          this.pulses.splice(i, 1);
          continue;
        }
        if (p.kind === 'carbon' && current.parentId !== null) {
          p.fromNodeId = current.id;
          p.toNodeId = current.parentId;
          p.t = 0;
        } else {
          const children = this.hyphaChildren.get(current.id);
          if (children && children.length > 0) {
            p.fromNodeId = current.id;
            p.toNodeId = children[Math.floor(this.rng.fungi.next() * children.length)];
            p.t = 0;
          } else {
            this.pulses.splice(i, 1);
          }
        }
      }
    }
  }

  // ---------------- DIVERSE FAUNA ----------------

  spawnWorm(gx: number, gy: number): void {
    const species: WormSpecies = this.rng.fauna.next() < 0.45 ? 'nightcrawler' : this.rng.fauna.next() < 0.7 ? 'red_wiggler' : 'pot_worm';
    this.spawnWormSpecies(gx, gy, species, 'Adult');
  }

  spawnWormSpecies(gx: number, gy: number, species: WormSpecies, stage: WormStage = 'Adult'): void {
    if (this.worms.length >= MAX_WORMS) return;
    const x = clamp(gx, 6, this.width - 7);
    const sy = this.surfaceY[Math.floor(x)];
    const y = clamp(Math.max(sy + 2, gy), sy + 2, this.height - 10);
    if (this.material[this.idx(Math.floor(x), Math.floor(y))] === Material.Bedrock) return;
    const segCount = species === 'nightcrawler' ? 12 : species === 'red_wiggler' ? 9 : 6;
    const segSpacing = (species === 'nightcrawler' ? 1.25 : species === 'red_wiggler' ? 0.95 : 0.65) * SCALE.worm;
    const thickness = (species === 'nightcrawler' ? 1.85 : species === 'red_wiggler' ? 1.3 : 0.85) * SCALE.worm;
    const segs = Array.from({ length: segCount }, (_, k) => ({ x: x - k * segSpacing, y }));
    this.worms.push({
      id: this.nextFaunaId++,
      species,
      stage,
      segments: segs,
      segSpacing,
      thickness,
      angle: this.rng.fauna.next() * Math.PI * 2,
      speed: (species === 'nightcrawler' ? 3.2 : species === 'red_wiggler' ? 3.9 : 2.6) * 0.9,
      energy: 0.82,
      age: stage === 'Juvenile' ? 0 : stage === 'Adult' ? 18 : 38,
      reproTimer: 4 + this.rng.fauna.next() * 10,
      mateId: null,
      phase: this.rng.fauna.next() * Math.PI * 2,
      targetSurface: this.rng.fauna.next() < 0.4,
    });
  }

  spawnFlatworm(gx: number, gy: number): void {
    if (this.flatworms.length >= 5) return;
    const x = clamp(gx, 6, this.width - 7);
    const sy = this.surfaceY[Math.floor(x)];
    const y = clamp(Math.max(sy + 2, gy), sy + 2, this.height - 10);
    const segs = Array.from({ length: 13 }, (_, k) => ({ x: x - k * 1.15 * SCALE.mollusk, y }));
    this.flatworms.push({
      id: this.nextFaunaId++,
      segments: segs,
      angle: this.rng.fauna.next() * Math.PI * 2,
      speed: (4.1 + this.rng.fauna.next() * 1.0) * 0.9,
      energy: 1.0,
      phase: this.rng.fauna.next() * Math.PI * 2,
      huntTargetId: null,
      hue: 38 + this.rng.fauna.next() * 14,
    });
  }

  spawnSpringtail(gx: number): void {
    if (this.springtails.length >= 42) return;
    const x = clamp(gx, 3, this.width - 4);
    this.springtails.push({
      id: this.nextFaunaId++,
      x,
      y: this.surfaceY[Math.floor(x)] - 0.2,
      vx: (this.rng.fauna.next() < 0.5 ? -1 : 1) * (3 + this.rng.fauna.next() * 3.5),
      vy: 0,
      phase: this.rng.fauna.next() * Math.PI * 2,
      size: (0.7 + this.rng.fauna.next() * 0.4) * SCALE.microfauna,
    });
  }

  spawnSlug(gx: number): void {
    if (this.slugs.length >= 16) return;
    const x = clamp(gx, 4, this.width - 5);
    this.slugs.push({
      id: this.nextFaunaId++,
      x,
      y: this.surfaceY[Math.floor(x)],
      dir: this.rng.fauna.next() < 0.5 ? 1 : -1,
      speed: 0.9 + this.rng.fauna.next() * 0.5,
      hue: this.rng.fauna.next() < 0.5 ? 28 + this.rng.fauna.next() * 16 : 60 + this.rng.fauna.next() * 20,
      size: (0.9 + this.rng.fauna.next() * 0.4) * SCALE.mollusk,
      phase: this.rng.fauna.next() * Math.PI * 2,
      energy: 0.85,
    });
  }

  spawnSnail(gx: number): void {
    if (this.snails.length >= 14) return;
    const x = clamp(gx, 4, this.width - 5);
    this.snails.push({
      id: this.nextFaunaId++,
      x,
      y: this.surfaceY[Math.floor(x)],
      dir: this.rng.fauna.next() < 0.5 ? 1 : -1,
      speed: 0.8 + this.rng.fauna.next() * 0.5,
      shellHue: 24 + this.rng.fauna.next() * 24,
      shellBands: this.rng.fauna.next() < 0.6,
      phase: this.rng.fauna.next() * Math.PI * 2,
      energy: 0.85,
      retracted: 0,
    });
  }

  spawnArthropod(gx: number, gy: number, kind: ArthropodKind): void {
    if (this.arthropods.length >= 78) return;
    const x = clamp(gx, 5, this.width - 6);
    const sy = this.surfaceY[Math.floor(x)];
    const underground = kind === 'termite';
    const y = underground ? clamp(Math.max(sy + 4, gy), sy + 4, this.height - 12) : sy;
    const speedMap: Record<ArthropodKind, number> = {
      cockroach: 6.2,
      woodlouse: 2.1,
      termite: 2.4,
      millipede: 2.6,
      centipede: 5.8,
      ground_beetle: 5.1,
      spider: 6.0,
    };
    this.arthropods.push({
      id: this.nextFaunaId++,
      kind,
      x,
      y,
      dir: this.rng.fauna.next() < 0.5 ? -1 : 1,
      speed: speedMap[kind] * (0.85 + this.rng.fauna.next() * 0.3) * 0.92,
      energy: 0.9,
      phase: this.rng.fauna.next() * Math.PI * 2,
      size: (0.9 + this.rng.fauna.next() * 0.25) * SCALE.arthropod,
      rolled: 0,
      role: kind === 'termite' ? (this.rng.fauna.next() < 0.25 ? 'soldier' : 'worker') : undefined,
      underground,
      targetY: underground ? clamp(sy + 7 + this.rng.fauna.next() * 14, sy + 5, this.height - 14) : undefined,
      huntCooldown: this.rng.fauna.next() * 2,
      hue:
        kind === 'cockroach'
          ? 24 + this.rng.fauna.next() * 10
          : kind === 'woodlouse'
            ? 208 + this.rng.fauna.next() * 16
            : kind === 'centipede'
              ? 22 + this.rng.fauna.next() * 12
              : kind === 'ground_beetle'
                ? 148 + this.rng.fauna.next() * 24
                : 32,
    });
  }

  spawnMammal(gx: number, gy: number, kind: MammalKind): void {
    const cap = kind === 'quoll' ? 2 : kind === 'wombat' ? 3 : 4;
    if (this.mammals.filter((m) => m.kind === kind).length >= cap) return;
    const x = clamp(gx, 10, this.width - 11);
    const sy = this.surfaceY[Math.floor(x)];
    const burrowY = clamp(sy + (kind === 'wombat' ? 11 : 13) * SCALE.mammal, sy + 5, this.height - 14);
    const y = kind === 'mole' ? clamp(Math.max(sy + 5, gy), sy + 5, this.height - 12) : sy;
    this.mammals.push({
      id: this.nextFaunaId++,
      kind,
      x,
      y,
      dir: this.rng.fauna.next() < 0.5 ? -1 : 1,
      speed: (kind === 'quoll' ? 9.5 : kind === 'wombat' ? 4.2 : 3.4) * 0.9,
      energy: 1.0,
      age: 0,
      state: kind === 'wombat' ? 'forage' : kind === 'mole' ? 'dig' : 'forage',
      burrowX: x,
      burrowY,
      stateTimer: 8 + this.rng.fauna.next() * 8,
      scatTimer: 12 + this.rng.fauna.next() * 10,
      phase: this.rng.fauna.next() * Math.PI * 2,
      angle: this.rng.fauna.next() < 0.5 ? 0.1 : Math.PI - 0.1,
    });
  }

  spawnFrog(gx: number): void {
    if (this.frogs.length >= 6) return;
    const x = clamp(gx, 6, this.width - 7);
    const sy = this.surfaceY[Math.floor(x)];
    this.frogs.push({
      id: this.nextFaunaId++,
      x,
      y: sy,
      vx: 0,
      vy: 0,
      dir: this.rng.fauna.next() < 0.5 ? -1 : 1,
      energy: 1.0,
      hopTimer: 1.5 + this.rng.fauna.next() * 3,
      tongueTimer: 0,
      tongueX: x,
      tongueY: sy,
      phase: this.rng.fauna.next() * Math.PI * 2,
      inWater: this.surfaceWater[Math.floor(x)] > 1,
    });
  }

  spawnRobin(gx: number, gy: number): void {
    if (this.robins.length >= 5) return;
    const x = clamp(gx, 8, this.width - 9);
    const sy = this.surfaceY[Math.floor(x)];
    this.robins.push({
      id: this.nextFaunaId++,
      x,
      y: Math.min(sy, gy),
      vx: 0,
      vy: 0,
      dir: this.rng.fauna.next() < 0.5 ? -1 : 1,
      state: 'hop',
      stateTimer: 4 + this.rng.fauna.next() * 4,
      targetX: x,
      targetY: sy,
      energy: 1.0,
      wingPhase: this.rng.fauna.next() * Math.PI * 2,
      hue: 16 + this.rng.fauna.next() * 8,
    });
  }

  spawnFaunaBrush(id: FaunaBrushId, gx: number, gy: number): void {
    if (id === 'nightcrawler' || id === 'red_wiggler' || id === 'pot_worm') {
      this.spawnWormSpecies(gx, gy, id, this.rng.fauna.next() < 0.4 ? 'Clitellate' : 'Adult');
    } else if (id === 'flatworm') {
      this.spawnFlatworm(gx, gy);
    } else if (id === 'slug') {
      this.spawnSlug(gx);
    } else if (id === 'snail') {
      this.spawnSnail(gx);
    } else if (id === 'termite') {
      for (let k = 0; k < 4; k++) {
        this.spawnArthropod(gx + (this.rng.fauna.next() - 0.5) * 4, gy + (this.rng.fauna.next() - 0.5) * 2, 'termite');
      }
    } else if (
      id === 'cockroach' ||
      id === 'woodlouse' ||
      id === 'millipede' ||
      id === 'centipede' ||
      id === 'ground_beetle' ||
      id === 'spider'
    ) {
      this.spawnArthropod(gx, gy, id);
    } else if (id === 'mole' || id === 'wombat' || id === 'quoll') {
      this.spawnMammal(gx, gy, id);
    } else if (id === 'frog') {
      this.spawnFrog(gx);
    } else if (id === 'robin') {
      this.spawnRobin(gx, Math.min(gy, this.surfaceY[clamp(Math.floor(gx), 0, this.width - 1)] - 6));
    }
  }

  spawnPondCritter(gx: number, kind: 'tadpole' | 'strider'): void {
    if (this.pondCritters.length >= 18) return;
    const x = clamp(gx, 4, this.width - 5);
    const sy = this.surfaceY[Math.floor(x)];
    const sw = this.surfaceWater[Math.floor(x)];
    if (sw < 1.5) return;
    this.pondCritters.push({
      id: this.nextFaunaId++,
      x,
      y: kind === 'strider' ? sy - sw : sy - sw * (0.25 + this.rng.fauna.next() * 0.5),
      vx: (this.rng.fauna.next() < 0.5 ? -1 : 1) * (kind === 'strider' ? 5 : 4),
      vy: 0,
      phase: this.rng.fauna.next() * Math.PI * 2,
      kind,
    });
  }

  spawnPollinator(gx: number, gy: number, kind: 'bee' | 'butterfly'): void {
    if (this.pollinators.length >= 14) return;
    this.pollinators.push({
      id: this.nextFaunaId++,
      x: clamp(gx, 8, this.width - 9),
      y: clamp(gy, 22, this.height - 60),
      vx: (this.rng.fauna.next() - 0.5) * 12,
      vy: (this.rng.fauna.next() - 0.5) * 4,
      kind,
      targetPlantId: null,
      targetX: 30 + this.rng.fauna.next() * (this.width - 60),
      targetY: Math.floor(this.height * 0.32) + this.rng.fauna.next() * Math.floor(this.height * 0.24),
      pollenCarry: 0,
      wingPhase: this.rng.fauna.next() * Math.PI * 2,
      hue: kind === 'butterfly' ? [34, 48, 205, 342, 278][Math.floor(this.rng.fauna.next() * 5)] : 44,
      restTimer: 0,
    });
  }

  private updateFauna(dt: number): void {
    const W = this.width;

    // 1. Complete multi-trophic ecosystem (worms + lifecycle, flatworms, slugs, snails, arthropods, mammals, frogs, robins, quolls)
    stepEcosystemFauna(this, dt);

    // 2. Springtails
    for (const s of this.springtails) {
      s.phase += dt * 10;
      if (this.rng.fauna.next() < 0.6 * dt) s.vx = (this.rng.fauna.next() < 0.5 ? -1 : 1) * (2.6 + this.rng.fauna.next() * 4);
      if (this.rng.fauna.next() < 0.35 * dt && s.vy === 0) s.vy = -(5 + this.rng.fauna.next() * 4.5);
      s.x += s.vx * dt;
      if (s.x < 3 || s.x > W - 4) {
        s.vx *= -1;
        s.x = clamp(s.x, 3, W - 4);
      }
      const gx = clamp(Math.floor(s.x), 0, W - 1);
      const ground = this.surfaceY[gx] - 0.2;
      s.vy += 22 * dt;
      s.y += s.vy * dt;
      if (s.y >= ground) {
        s.y = ground;
        s.vy = 0;
      }
    }

    // 4. Pond critters (tadpoles darting underwater, water striders gliding on meniscus!)
    for (let i = this.pondCritters.length - 1; i >= 0; i--) {
      const c = this.pondCritters[i];
      c.phase += dt * (c.kind === 'tadpole' ? 14 : 6);
      const gx = clamp(Math.floor(c.x), 1, W - 2);
      const sw = this.surfaceWater[gx];
      const sy = this.surfaceY[gx];
      if (sw < 1.0) {
        // Turn back toward deeper water
        const leftSw = this.surfaceWater[Math.max(0, gx - 4)];
        const rightSw = this.surfaceWater[Math.min(W - 1, gx + 4)];
        c.vx = leftSw > rightSw ? -Math.abs(c.vx || 4) : Math.abs(c.vx || 4);
      } else if (this.rng.fauna.next() < 0.35 * dt) {
        c.vx = (this.rng.fauna.next() < 0.5 ? -1 : 1) * (3.5 + this.rng.fauna.next() * 4.5);
        if (c.kind === 'tadpole') c.vy = (this.rng.fauna.next() - 0.5) * 3;
      }
      c.x = clamp(c.x + c.vx * dt, 2, W - 3);
      const nGx = clamp(Math.floor(c.x), 0, W - 1);
      const nSw = this.surfaceWater[nGx];
      const nSy = this.surfaceY[nGx];
      if (c.kind === 'strider') {
        c.y = nSy - Math.max(0.2, nSw);
      } else {
        c.y = clamp(c.y + c.vy * dt, nSy - nSw + 1.2, nSy - 0.8);
      }
    }

    // 5. Pollinators seeking wildflowers AND blooming water lilies!
    // Blossom list in reused parallel scratch arrays (same order as the
    // object list this replaces, so pollinator picks are unchanged).
    const blossomPlantIds = this.blossomPlantIds;
    const blossomX = this.blossomX;
    const blossomY = this.blossomY;
    blossomPlantIds.length = 0;
    blossomX.length = 0;
    blossomY.length = 0;
    for (const p of this.plants) {
      if (p.species === 'wildflower' || p.species === 'lily' || p.species === 'bush') {
        for (const n of p.nodes) {
          if (n.hasFlower && n.flowerGrowth > 0.5) {
            blossomPlantIds.push(p.id);
            blossomX.push(n.x + Math.cos(n.angle) * n.length);
            blossomY.push(n.y + Math.sin(n.angle) * n.length);
          }
        }
      }
    }
    const blossomCount = blossomPlantIds.length;

    for (const b of this.pollinators) {
      b.wingPhase += dt * (b.kind === 'bee' ? 38 : 11);
      if (b.restTimer > 0) {
        b.restTimer -= dt;
        continue;
      }
      const dist = Math.hypot(b.targetX - b.x, b.targetY - b.y);
      if (dist < 3.5) {
        if (b.targetPlantId !== null && b.pollenCarry > 0.3 && this.spores.length < MAX_SPORES && this.rng.fauna.next() < (this.params.seedDispersal / 100) * 0.8) {
          this.spores.push({
            x: b.x,
            y: b.y,
            vx: this.getWindAt(b.y) * 0.65 + (this.rng.fauna.next() - 0.5) * 4,
            vy: -1.8,
            life: 0,
            maxLife: 14,
            size: 0.95 * SCALE.particle,
            kind: 'seed',
            species: 'wildflower',
          });
        }
        b.pollenCarry = Math.min(1, b.pollenCarry + 0.5);
        b.restTimer = b.kind === 'butterfly' ? 1.1 + this.rng.fauna.next() * 1.2 : 0.6 + this.rng.fauna.next() * 0.6;
        if (blossomCount > 0 && this.rng.fauna.next() < 0.78) {
          const pick = Math.floor(this.rng.fauna.next() * blossomCount);
          b.targetPlantId = blossomPlantIds[pick];
          b.targetX = blossomX[pick];
          b.targetY = blossomY[pick] - 1;
        } else {
          b.targetPlantId = null;
          b.targetX = 24 + this.rng.fauna.next() * (W - 48);
          b.targetY = Math.floor(this.height * 0.28) + this.rng.fauna.next() * Math.floor(this.height * 0.28);
        }
      } else {
        const speed = (b.kind === 'bee' ? 15 : 8.5) * 0.92;
        const dx = (b.targetX - b.x) / dist;
        const dy = (b.targetY - b.y) / dist;
        b.vx = lerp(b.vx, dx * speed + this.getWindAt(b.y) * 0.12, dt * 3.5);
        b.vy = lerp(b.vy, dy * speed + Math.sin(b.wingPhase * 0.4) * (b.kind === 'butterfly' ? 3 : 1.2), dt * 3.5);
        b.x = clamp(b.x + b.vx * dt, 4, W - 5);
        b.y = clamp(b.y + b.vy * dt, 16, this.surfaceY[clamp(Math.floor(b.x), 0, W - 1)] - 1.5);
      }
    }

    // Dynamic pollinator population following slider (disabled in Empty World)
    if (this.preset !== 'empty') {
      const targetPol = Math.round((this.params.pollinatorDensity / 100) * (blossomCount > 0 ? 10 : 3));
      if (this.pollinators.length < targetPol && this.rng.fauna.next() < 0.15 * dt) {
        this.spawnPollinator(this.rng.fauna.next() * W, Math.floor(this.height * 0.34), this.rng.fauna.next() < 0.55 ? 'butterfly' : 'bee');
      } else if (this.pollinators.length > targetPol + 2 && this.rng.fauna.next() < 0.1 * dt) {
        this.pollinators.pop();
      }
    }
  }

  // ---------------- 14-SPECIES PROCEDURAL FLORA ----------------

  spawnPlant(x: number, species: PlantSpecies, initialGrowth = 0, customScale?: number, source: 'external' | 'clone' = 'external'): Plant | null {
    if (this.plants.length >= MAX_PLANTS) return null;
    const gx = clamp(Math.floor(x), 4, this.width - 5);
    const sy = this.surfaceY[gx];
    if (sy >= this.height - 6 || sy < Math.floor(this.height * 0.2)) return null;

    const scale = (customScale ?? (0.78 + this.rng.plants.next() * 0.52)) * plantScaleFor(species);
    const foliageHue =
      species === 'pine'
        ? 136 + this.rng.plants.next() * 14
        : species === 'birch'
          ? 94 + this.rng.plants.next() * 16
          : species === 'willow'
            ? 98 + this.rng.plants.next() * 16
            : species === 'anubias'
              ? 138 + this.rng.plants.next() * 14
              : species === 'lily'
                ? 118 + this.rng.plants.next() * 14
                : species === 'reed'
                  ? 82 + this.rng.plants.next() * 16
                  : species === 'grass'
                    ? 96 + this.rng.plants.next() * 20
                    : species === 'moss'
                      ? 104 + this.rng.plants.next() * 18
                      : species === 'shrub'
                        ? 122 + this.rng.plants.next() * 16
                        : 108 + this.rng.plants.next() * 20;

    const flowerPalette = species === 'lily' ? [338, 48, 355, 290] : [345, 28, 48, 272, 198, 12];
    const flowerHue = flowerPalette[Math.floor(this.rng.plants.next() * flowerPalette.length)];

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
      for (const other of this.plants) {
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
      id: this.nextPlantId++,
      species,
      stage: initialGrowth > 0.5 ? 'Mature' : initialGrowth > 0.2 ? 'Vegetative' : 'Seedling',
      baseX: gx + 0.5,
      baseY: sy,
      scale,
      age: 0,
      health: 0.92,
      energy: 0.55,
      waterBuffer: 0.65,
      nutrientBuffer: 0.6,
      biomass: 0,
      nutrientStore: 0,
      lifespan: SPECIES_TRAITS[species].lifespan * (0.85 + this.rng.plants.next() * 0.3),
      stress: 0,
      stressWater: 0,
      stressNutrient: 0,
      stressLight: 0,
      stressAge: 0,
      stressExposure: { drought: 0, starvation: 0, senescence: 0 },
      mycorrhizalLinks: 0,
      maturity: 0,
      maxNodes,
      foliageHue,
      flowerHue,
      swayOffset: this.rng.plants.next() * Math.PI * 2,
      litterTimer: 7 + this.rng.plants.next() * 10,
      cloneTimer: 16 + this.rng.plants.next() * 18,
      colonyId: CLONAL_SPECIES_SET.has(species) ? this.nextColonyId++ : undefined,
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

    const baseAngle = -Math.PI * 0.5 + (this.rng.plants.next() - 0.5) * (isTree ? 0.14 : 0.3);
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
      hasLeaf: species === 'wildflower' || species === 'anubias',
      leafSide: 1,
      leafSize: species === 'anubias' ? 5.2 * scale : 2.2 * scale,
      leafGrowth: 0.2,
      leafAngle: baseAngle - 0.5,
      leafPhase: this.rng.plants.next() * Math.PI * 2,
      hasFlower: false,
      flowerGrowth: 0,
      flowerHue,
      flowerPetals: species === 'lily' ? 9 : 6,
      senescence: 0,
      seedDropped: false,
      depthFactor: 0,
    });

    plant.roots.push({
      id: plant.nextRootId++,
      x: plant.baseX,
      y: plant.baseY + 1.0,
      parentId: null,
      depth: 0,
      angle: Math.PI * 0.5 + (this.rng.plants.next() - 0.5) * 0.22,
      thickness: (isTree ? 2.1 : 0.9) * SCALE.root,
      isTip: true,
      age: 0,
      mycorrhizal: false,
    });

    this.plants.push(plant);

    if (initialGrowth > 0) {
      // Trees get more fast-init steps so preset canopies start substantial
      // despite their much larger node budgets; they then keep growing for
      // a long time in the live simulation.
      const steps = Math.round(initialGrowth * (isTree ? 84 : 46));
      for (let s = 0; s < steps; s++) {
        this.advancePlant(plant, 0.44, true);
      }
    }
    plant.maturity = clamp(plant.nodes.length / plant.maxNodes, 0, 1);
    plant.stage = computeGrowthStage(species, plant.maturity, plant.age);
    // Age and biomass consistent with how grown the plant starts. A seedling
    // is a small carbon/nutrient reserve; a preset tree is already large.
    plant.age = Math.max(plant.age, initialGrowth * plant.lifespan * 0.16);
    const biomassFrac = 0.03 + 0.97 * Math.pow(Math.max(plant.maturity, initialGrowth * 0.72), 1.15);
    const individual = scale / plantScaleFor(species);
    plant.biomass = SPECIES_TRAITS[species].biomass * individual * individual * biomassFrac;
    plant.nutrientStore = plant.biomass * 0.035;
    if (this.ledgerActive && source === 'external') {
      // Runtime planting/germination imports the plant's initial stocks.
      // Clonal pups are re-accounted as a parent transfer by the caller.
      this.recordFlux('carbon', 'plantingInput', plant.biomass, 'in');
      this.recordFlux('biomass', 'plantingInput', plant.biomass, 'in');
      this.recordFlux('nutrients', 'plantingInput', plant.nutrientBuffer + plant.nutrientStore, 'in');
      this.recordFlux('water', 'plantingInput', plant.waterBuffer, 'in');
    }
    return plant;
  }

  private tryNaturalColonization(): void {
    if (this.plants.length >= MAX_PLANTS - 14) return;
    if (this.rng.plants.next() > 0.2 + (this.params.seedDispersal / 100) * 0.8) return;
    const x = 10 + Math.floor(this.rng.plants.next() * (this.width - 20));
    const sy = this.surfaceY[x];
    if (sy >= this.height - 6) return;
    const sw = this.surfaceWater[x];

    if (sw > 3.5) {
      this.tryGerminate(x, this.rng.plants.next() < 0.55 ? 'anubias' : 'lily');
      return;
    }
    if (sw > 0.5) {
      this.tryGerminate(x, 'reed');
      return;
    }
    const idx = this.idx(x, sy);
    if (this.moisture[idx] < 0.34) return;
    const org = this.organic[idx];
    const species: PlantSpecies =
      org < 0.16
        ? 'moss'
        : org < 0.34
          ? this.rng.plants.next() < 0.55
            ? 'grass'
            : 'wildflower'
          : this.rng.plants.next() < 0.18
            ? TREE_SPECIES[Math.floor(this.rng.plants.next() * TREE_SPECIES.length)]
            : this.rng.plants.next() < 0.35
              ? 'fern'
              : this.rng.plants.next() < 0.52
                ? 'shrub'
                : this.rng.plants.next() < 0.72
                  ? 'grass'
                  : 'wildflower';
    this.tryGerminate(x, species);
  }

  private tryGerminate(x: number, species: PlantSpecies): void {
    if (this.plants.length >= MAX_PLANTS) return;
    const minSpace = TREE_SPECIES_SET.has(species) ? 30 : species === 'shrub' || species === 'bush' ? 14 : 7;
    for (const p of this.plants) {
      if (p.species === species && Math.abs(p.baseX - x) < minSpace) return;
      if (TREE_SPECIES_SET.has(species) && TREE_SPECIES_SET.has(p.species) && Math.abs(p.baseX - x) < 27) return;
    }
    this.spawnPlant(x, species, 0.04);
  }

  private updatePlants(dt: number): void {
    // Canopy shade: larger, more mature neighbours shade smaller plants.
    // O(n^2) with n <= 110 every plant tick is cheap and gives understory
    // light stress / tree competition without a full light field.
    const shade = new Map<number, number>();
    const sorted = [...this.plants].sort((a, b) => a.baseX - b.baseX);
    const scores = sorted.map((p) => Math.sqrt(Math.max(0.01, p.biomass)) * (0.35 + p.maturity));
    for (let idx = 0; idx < sorted.length; idx++) {
      const p = sorted[idx];
      const ownScore = scores[idx];
      let total = 0;
      for (let j = idx - 1; j >= 0 && p.baseX - sorted[j].baseX <= 30; j--) {
        if (scores[j] > ownScore * 1.25) {
          total += (1 - (p.baseX - sorted[j].baseX) / 30) * Math.min(0.42, (scores[j] - ownScore) / 14);
        }
      }
      for (let j = idx + 1; j < sorted.length && sorted[j].baseX - p.baseX <= 30; j++) {
        if (scores[j] > ownScore * 1.25) {
          total += (1 - (sorted[j].baseX - p.baseX) / 30) * Math.min(0.42, (scores[j] - ownScore) / 14);
        }
      }
      shade.set(p.id, clamp(total, 0, 0.78));
    }
    const dead: Plant[] = [];
    for (const p of this.plants) {
      this.advancePlant(p, dt, false, shade.get(p.id) ?? 0);
      if (p.health <= 0.02 || p.age > p.lifespan * 1.3) dead.push(p);
    }
    for (const p of dead) this.killPlant(p);
    if (dead.length > 0) {
      const deadIds = new Set(dead.map((p) => p.id));
      this.plants = this.plants.filter((p) => !deadIds.has(p.id));
      this.soilDirty = true;
    }
  }

  /**
   * Remove a dead plant, returning its stocks to the soil: root carbon into
   * the cells its roots occupied, shoot carbon as surface litter/organic
   * matter around the base, tissue nutrients to the root zone, and stored
   * water to soil moisture. References from hyphae, pollinators, bracket
   * fungi, vines and clonal daughters are cleared so nothing dangles.
   */
  private killPlant(p: Plant): void {
    const exposure = p.stressExposure;
    const cause: DeathCause =
      p.age > p.lifespan * 0.92 && exposure.senescence >= Math.max(exposure.drought, exposure.starvation) * 0.6
        ? 'senescence'
        : exposure.drought >= exposure.starvation
          ? 'drought'
          : 'starvation';
    this.ledger.plantDeathsByCause[cause]++;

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
          const overflow = this.addToField(field, ci, Math.min(share, remaining));
          remaining -= Math.min(share, remaining) - overflow;
        }
      }
      return remaining;
    };

    const rootCells = p.roots.map((r) =>
      this.idx(clamp(Math.floor(r.x), 0, this.width - 1), clamp(Math.floor(r.y), 0, this.height - 1)),
    );
    const gx = clamp(Math.floor(p.baseX), 0, this.width - 1);
    const radius = TREE_SPECIES_SET.has(p.species) ? 15 : 8;
    const surfaceCells: number[] = [];
    for (let x = Math.max(0, gx - radius); x <= Math.min(this.width - 1, gx + radius); x++) {
      for (let dy = 0; dy < 4; dy++) {
        const y = this.surfaceY[x] + dy;
        if (y < this.height && this.material[this.idx(x, y)] !== Material.Air && this.material[this.idx(x, y)] !== Material.Bedrock) {
          surfaceCells.push(this.idx(x, y));
        }
      }
    }

    const rootCarbon = p.biomass * 0.38;
    const shootCarbon = p.biomass - rootCarbon;
    let carbonOverflow = distribute(this.organic, rootCells.length ? rootCells : surfaceCells, rootCarbon);
    carbonOverflow += distribute(this.organic, surfaceCells.length ? surfaceCells : rootCells, shootCarbon);
    const carbonReturned = p.biomass - carbonOverflow;
    this.recordFlux('biomass', 'deathReturn', p.biomass, 'out');
    this.recordFlux('carbon', 'deathReturn', carbonReturned, 'internal');
    if (carbonOverflow > 0) this.recordFlux('carbon', 'clampOverflow', carbonOverflow, 'out');

    const nutrientTotal = p.nutrientBuffer + p.nutrientStore;
    const nutrientOverflow = distribute(
      this.nutrients,
      rootCells.length ? rootCells : surfaceCells,
      nutrientTotal,
    );
    this.recordFlux('nutrients', 'deathReturn', nutrientTotal - nutrientOverflow, 'internal');
    if (nutrientOverflow > 0) this.recordFlux('nutrients', 'clampOverflow', nutrientOverflow, 'out');

    const waterOverflow = distribute(this.moisture, surfaceCells.length ? surfaceCells : rootCells, p.waterBuffer);
    this.recordFlux('water', 'deathReturn', p.waterBuffer - waterOverflow, 'internal');
    if (waterOverflow > 0) {
      const runoff = this.addSurfaceWater(gx, waterOverflow);
      if (runoff > 0) this.recordFlux('water', 'runoff', runoff, 'out');
    }

    for (const h of this.hyphae) {
      if (h.dockedPlantId === p.id) {
        h.dockedPlantId = null;
        this.dockedHyphaCount--;
      }
    }
    for (const b of this.pollinators) {
      if (b.targetPlantId === p.id) b.targetPlantId = null;
    }
    for (let i = this.mushrooms.length - 1; i >= 0; i--) {
      const m = this.mushrooms[i];
      if (m.attachedTreeId === p.id) {
        const ci = this.idx(gx, clamp(this.surfaceY[gx], 0, this.height - 1));
        const overflow = this.addToField(this.organic, ci, MUSHROOM_CARBON);
        if (overflow > 0) this.recordFlux('carbon', 'clampOverflow', overflow, 'out');
        this.mushrooms.splice(i, 1);
      }
    }
    for (const other of this.plants) {
      if (other.climbTreeId === p.id) other.climbTreeId = undefined;
      if (other.motherId === p.id) {
        other.motherId = undefined;
        other.motherX = undefined;
        other.motherY = undefined;
      }
    }
    p.biomass = 0;
    p.waterBuffer = 0;
    p.nutrientBuffer = 0;
    p.nutrientStore = 0;
  }

  private advancePlant(p: Plant, dt: number, fastInit: boolean, shade = 0): void {
    p.age += dt;
    const gx = clamp(Math.floor(p.baseX), 0, this.width - 1);
    const sy = this.surfaceY[gx];
    if (Math.abs(p.baseY - sy) > 0.25 && Math.abs(sy - p.baseY) < 6) {
      p.baseY += (sy - p.baseY) * Math.min(1, dt * 0.35) * 0.25;
    }
    const traits = SPECIES_TRAITS[p.species];
    const isTree = TREE_SPECIES_SET.has(p.species);
    const isAquatic = p.species === 'anubias' || p.species === 'lily';
    const sun = 0.25 + (this.params.sunlight / 100) * 0.95;
    const growthSlider = 0.25 + (this.params.growthRate / 100) * 1.45;
    // Season warmth/fall factor, inlined from getSeason() to avoid an
    // object allocation per plant per tick; values are identical.
    const dayOfYear = Math.floor(this.simTime * 1.8) % 365;
    const seasonWarmth = dayOfYear < 91 ? 0.72 : dayOfYear < 182 ? 1.0 : dayOfYear < 273 ? 0.65 : 0.35;
    const seasonFallFactor = dayOfYear < 182 ? 0 : dayOfYear < 273 ? (dayOfYear - 182) / 91 : 0.22;

    // One pass over the roots collects moisture/nutrient means, uptake
    // capacities (same per-accumulator summation order as the separate
    // loops this replaces) and each root's cell index for the uptake
    // passes below, instead of recomputing clamped indices four times.
    const W = this.width;
    const H = this.height;
    const moisture = this.moisture;
    const nutrients = this.nutrients;
    const myceliumField = this.myceliumField;
    if (p.roots.length > this.rootCellScratch.length) {
      this.rootCellScratch = new Int32Array(p.roots.length * 2);
    }
    const rootCells = this.rootCellScratch;
    let mycoCount = 0;
    let rootMoisture = 0;
    let rootNutrients = 0;
    let waterCapacity = 0;
    let nutrientCapacity = 0;
    for (let ri2 = 0; ri2 < p.roots.length; ri2++) {
      const r = p.roots[ri2];
      const rx = Math.floor(r.x);
      const ry = Math.floor(r.y);
      const ri = (ry < 0 ? 0 : ry > H - 1 ? H - 1 : ry) * W + (rx < 0 ? 0 : rx > W - 1 ? W - 1 : rx);
      rootCells[ri2] = ri;
      rootMoisture += moisture[ri];
      rootNutrients += nutrients[ri];
      if (r.mycorrhizal) mycoCount++;
      if (!fastInit) {
        waterCapacity += moisture[ri] * (r.mycorrhizal ? 0.0042 : 0.0026) * dt * 10;
        nutrientCapacity +=
          (nutrients[ri] + (r.mycorrhizal ? myceliumField[ri] * 0.18 : 0)) *
          (r.mycorrhizal ? 0.0022 : 0.0013) * dt * 10;
      }
    }
    p.mycorrhizalLinks = mycoCount;
    const rootCount = Math.max(1, p.roots.length);
    rootMoisture /= rootCount;
    rootNutrients /= rootCount;
    if (isAquatic || p.species === 'reed') {
      rootMoisture = Math.max(rootMoisture, clamp(this.surfaceWater[gx] / 3, 0, 1));
    }

    let growthFactor = 1.25;
    if (!fastInit) {
      // ---- Conserving uptake, transpiration and nutrient incorporation ----
      let leafArea = 0;
      for (const n of p.nodes) {
        if (n.hasLeaf) leafArea += n.leafGrowth * n.leafSize;
      }
      leafArea = leafArea / 50 + p.maturity * 0.35;
      const tempFactor = 0.55 + (this.params.temperature / 100) * 0.9;
      const transpRate =
        (isTree ? 0.013 : p.species === 'shrub' || p.species === 'bush' || p.species === 'vine' ? 0.007 : 0.0035) *
        (0.3 + p.maturity * 0.9) *
        traits.waterNeed * 1.6 *
        sun * tempFactor * (0.45 + seasonWarmth * 0.65) *
        (0.45 + p.health * 0.55) *
        (isAquatic ? 0.35 : 1);
      const waterTarget = 0.55 + traits.waterNeed * 0.55;
      const waterDemand = transpRate * dt + Math.max(0, waterTarget - p.waterBuffer) * 0.1 * dt;
      const nutrientTarget = 0.75;
      const incorporationRate = p.biomass * 0.00012 + leafArea * 0.0006;
      const nutrientDemand =
        incorporationRate * dt + Math.max(0, nutrientTarget - p.nutrientBuffer) * 0.08 * dt;

      // Extract from root cells in proportion to each root's capacity
      // (computed in the root pass above). Mycorrhizal roots extract
      // faster and from lower concentrations, but every unit taken still
      // leaves the soil cell. Per-root caps are recomputed here from the
      // live cell values, exactly as before, so roots sharing a cell see
      // each other's extraction.
      let waterUptake = 0;
      let nutrientUptake = 0;
      if (waterCapacity > 0 && waterDemand > 0) {
        const total = Math.min(waterDemand, waterCapacity);
        for (let ri2 = 0; ri2 < p.roots.length; ri2++) {
          const r = p.roots[ri2];
          const ci = rootCells[ri2];
          const waterCap = moisture[ci] * (r.mycorrhizal ? 0.0042 : 0.0026) * dt * 10;
          const take = Math.min(moisture[ci] * 0.5, (total * waterCap) / waterCapacity);
          moisture[ci] -= take;
          waterUptake += take;
        }
      }
      if ((isAquatic || p.species === 'reed') && waterUptake < waterDemand) {
        const take = Math.min(this.surfaceWater[gx], waterDemand - waterUptake);
        this.surfaceWater[gx] -= take;
        waterUptake += take;
      }
      if (nutrientCapacity > 0 && nutrientDemand > 0) {
        const total = Math.min(nutrientDemand, nutrientCapacity);
        for (let ri2 = 0; ri2 < p.roots.length; ri2++) {
          const r = p.roots[ri2];
          const ci = rootCells[ri2];
          const nutrientCap =
            (nutrients[ci] + (r.mycorrhizal ? myceliumField[ci] * 0.18 : 0)) *
            (r.mycorrhizal ? 0.0022 : 0.0013) * dt * 10;
          const take = Math.min(nutrients[ci] * 0.5, (total * nutrientCap) / nutrientCapacity);
          nutrients[ci] -= take;
          nutrientUptake += take;
        }
      }
      if (waterUptake > 0) this.recordFluxKey('water.rootUptake', 'water', waterUptake, 'internal');
      if (nutrientUptake > 0) this.recordFluxKey('nutrients.rootUptake', 'nutrients', nutrientUptake, 'internal');

      const transpired = Math.min(p.waterBuffer + waterUptake, transpRate * dt);
      p.waterBuffer = clamp(p.waterBuffer + waterUptake - transpired, 0, 1.6);
      if (transpired > 0) this.recordFluxKey('water.transpiration', 'water', transpired, 'out');
      const incorporated = Math.min(p.nutrientBuffer + nutrientUptake, incorporationRate * dt);
      p.nutrientBuffer = clamp(p.nutrientBuffer + nutrientUptake - incorporated, 0, 1.6);
      p.nutrientStore += incorporated;
      if (incorporated > 0) this.recordFluxKey('nutrients.incorporation', 'nutrients', incorporated, 'internal');

      // ---- Photosynthesis and respiration (carbon/biomass budget) ----
      const lightAvailable = clamp((this.params.sunlight / 100) * (1 - shade), 0, 1);
      const waterFactor = clamp(p.waterBuffer / Math.max(0.2, waterTarget), 0, 1);
      const nutrientFactor = clamp(p.nutrientBuffer / nutrientTarget, 0, 1);
      const individual = p.scale / plantScaleFor(p.species);
      const biomassCap = traits.biomass * individual * individual * 1.5;
      const grossRate =
        leafArea * 0.009 * (0.15 + lightAvailable) * (0.25 + waterFactor * 0.75) *
        (0.35 + nutrientFactor * 0.65) * growthSlider * (0.5 + seasonWarmth * 0.6) *
        clamp(1 - p.biomass / Math.max(0.1, biomassCap), 0.04, 1) * (0.35 + p.health * 0.65);
      const respirationRate = p.biomass * 0.00022 * tempFactor;
      const gross = grossRate * dt;
      const respiredWanted = respirationRate * dt;
      const newBiomass = Math.max(0, p.biomass + gross - respiredWanted);
      const respired = gross + p.biomass - newBiomass;
      p.biomass = newBiomass;
      if (gross > 0) {
        this.recordFluxKey('carbon.photosynthesis', 'carbon', gross, 'in');
        this.recordFluxKey('biomass.photosynthesis', 'biomass', gross, 'in');
      }
      if (respired > 0) {
        this.recordFluxKey('carbon.plantRespiration', 'carbon', respired, 'out');
        this.recordFluxKey('biomass.plantRespiration', 'biomass', respired, 'out');
      }
      p.energy = clamp(0.2 + p.health * 0.55 + waterFactor * 0.25, 0, 1.2);

      // ---- Stress, health and senescence ----
      const waterAvail = clamp(0.55 * (p.waterBuffer / Math.max(0.2, waterTarget)) + 0.45 * (rootMoisture / Math.max(0.15, traits.waterNeed)), 0, 1.2);
      const nutrientAvail = clamp(0.6 * (p.nutrientBuffer / nutrientTarget) + 0.4 * (rootNutrients / 0.4), 0, 1.2);
      p.stressWater = clamp((0.52 - waterAvail) / 0.52, 0, 1);
      p.stressNutrient = clamp((0.42 - nutrientAvail) / 0.42, 0, 1);
      p.stressLight = clamp((traits.lightNeed - lightAvailable) / Math.max(0.1, traits.lightNeed), 0, 1);
      const ageFrac = p.age / Math.max(1, p.lifespan);
      p.stressAge = clamp((ageFrac - 0.72) / 0.38, 0, 1);
      p.stress = clamp(
        0.42 * p.stressWater + 0.3 * p.stressNutrient + 0.14 * p.stressLight + 0.4 * p.stressAge +
          0.3 * Math.max(p.stressWater, p.stressNutrient, p.stressAge),
        0,
        1,
      );
      p.stressExposure.drought += p.stressWater * dt;
      p.stressExposure.starvation += p.stressNutrient * dt;
      p.stressExposure.senescence += p.stressAge * dt;
      if (p.stress > 0.34) {
        p.health -= (p.stress - 0.34) * 0.016 * dt * (p.maturity < 0.15 ? 1.5 : 1);
      } else if (p.stress < 0.2) {
        p.health += (1 - p.health) * 0.012 * dt * 10 * 0.1;
      }
      p.health = clamp(p.health, 0, 1);

      growthFactor = clamp(
        (0.3 + p.waterBuffer * 0.55) * (0.3 + p.nutrientBuffer * 0.55) * sun * growthSlider *
          (1 + Math.min(0.85, mycoCount * 0.05)) * (0.2 + p.health * 0.8) * (1 - shade * 0.45),
        0.04,
        2.8,
      );
    }

    for (const n of p.nodes) {
      n.age += dt;
      // Mature trees keep expanding their canopy slowly after reaching the
      // node cap: branch segments and leaves continue to enlarge.
      if (!fastInit && isTree && p.nodes.length >= p.maxNodes && p.health > 0.45 && (n.kind === 'branch' || n.kind === 'twig')) {
        n.targetLength = Math.min(9.5 * p.scale, n.targetLength + dt * 0.006 * growthFactor);
        if (n.hasLeaf) n.leafSize = Math.min(6.2 * p.scale, n.leafSize + dt * 0.004 * growthFactor);
      }
      if (n.length < n.targetLength) {
        n.length = Math.min(n.targetLength, n.length + dt * growthFactor * (isTree ? 0.72 : 1.1));
      }
      if (n.hasLeaf && n.leafGrowth < 1) {
        n.leafGrowth = Math.min(1, n.leafGrowth + dt * growthFactor * 0.3);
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

    p.maturity = clamp(p.nodes.length / p.maxNodes, 0, 1);
    p.stage = computeGrowthStage(p.species, p.maturity, p.age);
    if (!fastInit && p.age > p.lifespan * 0.82 && p.maturity > 0.45) p.stage = 'Senescent';

    // Trees add nodes more slowly than herbs but for far longer, reaching a
    // much larger final canopy.
    const growProb = fastInit ? 0.68 : 0.18 * growthFactor * (isTree ? 0.52 : 1);
    if (p.nodes.length < p.maxNodes && this.rng.plants.next() < growProb * (fastInit ? 1 : dt * 4.5)) {
      this.spawnShootSegment(p);
    }

    const maxRoots = isTree ? 78 : 18;
    if (p.roots.length < maxRoots && this.rng.plants.next() < (fastInit ? 0.5 : 0.11 * growthFactor * (isTree ? 0.72 : 1) * dt * 4)) {
      this.spawnRootSegment(p);
    }

    // Clonal / nodal propagation via horizontal runners, rhizomes, and suckers!
    if (!fastInit && CLONAL_SPECIES_SET.has(p.species) && p.maturity >= 0.62 && p.health > 0.35 && this.plants.length < MAX_PLANTS) {
      p.cloneTimer -= dt * growthFactor;
      if (p.cloneTimer <= 0) {
        p.cloneTimer = p.species === 'aspen' ? 24 + this.rng.plants.next() * 20 : 18 + this.rng.plants.next() * 18;
        const spread = p.species === 'aspen' ? 14 + this.rng.plants.next() * 16 : p.species === 'agave' ? 5 + this.rng.plants.next() * 7 : 6 + this.rng.plants.next() * 10;
        const dir = this.rng.plants.next() < 0.5 ? -1 : 1;
        const cx = clamp(Math.floor(p.baseX + dir * spread), 5, this.width - 6);
        let crowded = false;
        const minCloneDist = p.species === 'aspen' ? 13 : 4.2;
        for (const o of this.plants) {
          if (o.species === p.species && Math.abs(o.baseX - cx) < minCloneDist) {
            crowded = true;
            break;
          }
        }
        const needWater = p.species === 'anubias' || p.species === 'lily';
        if (!crowded && (!needWater || this.surfaceWater[cx] > 1.2)) {
          const pup = this.spawnPlant(
            cx,
            p.species,
            0.08,
            clamp((p.scale / plantScaleFor(p.species)) * (0.72 + this.rng.plants.next() * 0.25), 0.65, 1.15),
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
            this.recordFlux('biomass', 'clonalTransfer', biomassFromParent, 'internal');
            this.recordFlux('carbon', 'clonalTransfer', biomassFromParent, 'internal');
            if (pup.biomass > biomassFromParent) {
              this.recordFlux('carbon', 'plantingInput', pup.biomass - biomassFromParent, 'in');
              this.recordFlux('biomass', 'plantingInput', pup.biomass - biomassFromParent, 'in');
            }
            const nutrientNeed = pup.nutrientBuffer + pup.nutrientStore;
            const nutrientFromParent = Math.min(nutrientNeed, p.nutrientStore * 0.3 + p.nutrientBuffer * 0.3);
            const fromStore = Math.min(p.nutrientStore, nutrientFromParent);
            p.nutrientStore -= fromStore;
            p.nutrientBuffer -= nutrientFromParent - fromStore;
            this.recordFlux('nutrients', 'clonalTransfer', nutrientFromParent, 'internal');
            if (nutrientNeed > nutrientFromParent) {
              this.recordFlux('nutrients', 'plantingInput', nutrientNeed - nutrientFromParent, 'in');
            }
            const waterFromParent = Math.min(pup.waterBuffer, p.waterBuffer * 0.3);
            p.waterBuffer -= waterFromParent;
            this.recordFlux('water', 'clonalTransfer', waterFromParent, 'internal');
            if (pup.waterBuffer > waterFromParent) {
              this.recordFlux('water', 'plantingInput', pup.waterBuffer - waterFromParent, 'in');
            }
          }
        }
      }
    }

    // Seasonal & slider-driven litter shedding: litter carbon/nutrients are
    // deducted from the plant, not created by the particle.
    if (!fastInit && p.maturity > 0.4 && this.params.litterShedding > 5 && !isAquatic) {
      const fallFactor = seasonFallFactor;
      const shedRate = (this.params.litterShedding / 100) * (1 + fallFactor * 2.2);
      p.litterTimer -= dt * shedRate;
      if (p.litterTimer <= 0) {
        p.litterTimer = 8 + this.rng.plants.next() * 12;
        const leafNode = p.nodes[Math.floor(this.rng.plants.next() * p.nodes.length)];
        const litterCarbon = isTree ? 0.32 : p.species === 'shrub' || p.species === 'bush' || p.species === 'vine' ? 0.3 : 0.14;
        const reserve = traits.biomass * 0.06;
        if (leafNode && this.splashes.length < MAX_SPLASH && p.biomass - litterCarbon > reserve) {
          const litterNutrientsWanted = litterCarbon * 0.035;
          const fromStore = Math.min(p.nutrientStore, litterNutrientsWanted);
          const fromBuffer = Math.min(p.nutrientBuffer, litterNutrientsWanted - fromStore);
          const litterNutrients = fromStore + fromBuffer;
          p.biomass -= litterCarbon;
          p.nutrientStore -= fromStore;
          p.nutrientBuffer -= fromBuffer;
          this.recordFlux('biomass', 'litterfall', litterCarbon, 'out');
          this.recordFlux('carbon', 'litterfall', litterCarbon, 'internal');
          this.recordFlux('nutrients', 'litterfall', litterNutrients, 'internal');
          this.splashes.push({
            x: leafNode.x,
            y: leafNode.y,
            vx: this.getWindAt(leafNode.y) * 0.55 + (this.rng.plants.next() - 0.5) * 3,
            vy: 1.5,
            life: 0,
            maxLife: 14,
            size: 1.05 * SCALE.particle,
            kind: leafNode.hasFlower ? 'petal' : 'litter',
            color: leafNode.hasFlower ? `hsl(${leafNode.flowerHue}, 68%, 74%)` : fallFactor > 0.35 ? '#b37a3b' : '#7b5f38',
            material: Material.Litter,
            organic: litterCarbon,
            mineral: litterNutrients,
            water: 0,
          });
        }
      }
    }
  }

  private spawnShootSegment(p: Plant): void {
    const tips = p.nodes.filter((n) => n.isTip && n.length >= n.targetLength * 0.62);
    const photo = 0.08 + (this.params.phototropism / 100) * 0.42;
    const branchBias = this.params.branchingBias / 100;

    // 1. OAK: Wide decurrent crown, gnarled horizontal sweeping limbs
    if (p.species === 'oak') {
      if (tips.length === 0) return;
      const tip = tips[Math.floor(this.rng.plants.next() * tips.length)];
      const endX = tip.x + Math.cos(tip.angle) * tip.length;
      const endY = tip.y + Math.sin(tip.angle) * tip.length;
      if (endY < 16 || tip.depth >= 9) {
        tip.isTip = false;
        return;
      }
      const depth = tip.depth + 1;
      const fork = depth >= 2 && (this.rng.plants.next() < 0.65 + branchBias * 0.3 || tip.isLeader);
      if (fork) {
        const s = this.rng.plants.next() < 0.5 ? 1 : -1;
        const spread = 0.58 + this.rng.plants.next() * 0.42;
        const a1 = lerp(tip.angle - s * spread * 0.72, -Math.PI * 0.5, photo * 0.6);
        const a2 = lerp(tip.angle + s * spread * 1.02, -Math.PI * 0.5, photo * 0.35);
        this.pushTreeNode(p, tip, endX, endY, depth, a1, 5.4 * p.scale * 0.88, Math.max(0.6, tip.thickness * 0.76), depth <= 4 ? 'branch' : 'twig', depth >= 3, s, 4.2 * p.scale, tip.isLeader);
        if (p.nodes.length < p.maxNodes) {
          this.pushTreeNode(p, tip, endX, endY, depth, a2, 4.8 * p.scale * 0.82, Math.max(0.5, tip.thickness * 0.66), depth <= 4 ? 'branch' : 'twig', depth >= 3, -s, 4.0 * p.scale, false);
        }
      } else {
        this.pushTreeNode(p, tip, endX, endY, depth, lerp(tip.angle + (this.rng.plants.next() - 0.5) * 0.3, -Math.PI * 0.5, photo * 0.8), 5.6 * p.scale, Math.max(1.2, tip.thickness * 0.85), 'stem', false, 0, 3.0, true);
      }
      tip.isTip = false;
      return;
    }

    // 2. BIRCH & ASPEN: Tall slender pale-barked trunk (Aspen grows in clonal groves!)
    if (p.species === 'birch' || p.species === 'aspen') {
      if (tips.length === 0) return;
      const tip = tips[Math.floor(this.rng.plants.next() * tips.length)];
      const endX = tip.x + Math.cos(tip.angle) * tip.length;
      const endY = tip.y + Math.sin(tip.angle) * tip.length;
      if (endY < 14 || tip.depth >= 9) {
        tip.isTip = false;
        return;
      }
      const depth = tip.depth + 1;
      if (depth >= 2 && this.rng.plants.next() < 0.55 + branchBias * 0.35) {
        const s = this.rng.plants.next() < 0.5 ? 1 : -1;
        const a1 = lerp(tip.angle - s * 0.22, -Math.PI * 0.5, photo * 0.9);
        const a2 = lerp(tip.angle + s * (0.48 + this.rng.plants.next() * 0.25), -Math.PI * 0.5, photo * 0.55);
        this.pushTreeNode(p, tip, endX, endY, depth, a1, 5.8 * p.scale, Math.max(0.5, tip.thickness * 0.82), depth <= 4 ? 'stem' : 'twig', depth >= 3, s, 3.0 * p.scale, tip.isLeader);
        if (p.nodes.length < p.maxNodes) {
          this.pushTreeNode(p, tip, endX, endY, depth, a2, 4.4 * p.scale, Math.max(0.35, tip.thickness * 0.62), depth >= 4 ? 'weeping' : 'twig', depth >= 3, -s, 2.8 * p.scale, false);
        }
      } else {
        this.pushTreeNode(p, tip, endX, endY, depth, lerp(tip.angle + (this.rng.plants.next() - 0.5) * 0.16, -Math.PI * 0.5, photo), 6.2 * p.scale, Math.max(0.85, tip.thickness * 0.88), 'stem', false, 0, 2.4, true);
      }
      tip.isTip = false;
      return;
    }

    // 3. PINE: Excurrent straight central trunk with tiered horizontal whorled conifer branches!
    if (p.species === 'pine') {
      const leaders = p.nodes.filter((n) => n.isLeader && n.isTip && n.length >= n.targetLength * 0.58);
      if (leaders.length === 0) {
        // Leader finished: whorl branchlets keep forking so the pine keeps
        // gaining canopy for a long time instead of stopping at ~26 nodes.
        const branchTips = p.nodes.filter(
          (n) => n.isTip && (n.kind === 'whorl' || n.kind === 'twig') && n.length >= n.targetLength * 0.55 && n.depth < 13,
        );
        if (branchTips.length === 0) return;
        const tip = branchTips[Math.floor(this.rng.plants.next() * branchTips.length)];
        const tx = tip.x + Math.cos(tip.angle) * tip.length;
        const ty = tip.y + Math.sin(tip.angle) * tip.length;
        if (ty < 14) {
          tip.isTip = false;
          return;
        }
        const side = tip.angle < -Math.PI * 0.5 ? -1 : 1;
        for (const spread of [0.18, 0.62]) {
          if (p.nodes.length >= p.maxNodes) break;
          this.pushTreeNode(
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
      this.pushTreeNode(p, leader, endX, endY, depth, -Math.PI * 0.5 + (this.rng.plants.next() - 0.5) * 0.06, 5.2 * p.scale, Math.max(0.6, leader.thickness * 0.88), 'stem', depth >= 10, 0, 2.5 * p.scale, true);
      // Spawn symmetric horizontal whorl pair shortening toward apex!
      if (depth >= 2 && p.nodes.length + 2 <= p.maxNodes) {
        const taper = Math.max(0.26, 1 - (depth - 2) * 0.088);
        const wLen = 11.5 * p.scale * taper;
        for (const side of [-1, 1]) {
          const wAng = -Math.PI * 0.5 + side * (1.28 + (1 - taper) * 0.15 + this.rng.plants.next() * 0.12);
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
            leafPhase: this.rng.plants.next() * Math.PI * 2,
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
      const tip = tips[Math.floor(this.rng.plants.next() * tips.length)];
      const endX = tip.x + Math.cos(tip.angle) * tip.length;
      const endY = tip.y + Math.sin(tip.angle) * tip.length;
      if (endY < 20 || tip.depth >= 9) {
        tip.isTip = false;
        return;
      }
      const depth = tip.depth + 1;
      if (depth >= 5 && tip.kind === 'branch' && this.rng.plants.next() < 0.55) {
        // Spawn drooping trailing weeping curtains!
        for (let k = 0; k < 2 && p.nodes.length < p.maxNodes; k++) {
          const sx = endX + (k - 0.5) * 1.4;
          p.nodes.push({
            id: p.nextNodeId++,
            x: sx,
            y: endY,
            parentId: tip.id,
            depth,
            angle: Math.PI * 0.5 + (this.rng.plants.next() - 0.5) * 0.18, // HANGS DOWNWARD!
            length: 1.0,
            targetLength: (11 + this.rng.plants.next() * 10) * p.scale,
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
            leafPhase: this.rng.plants.next() * Math.PI * 2,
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
      const s = this.rng.plants.next() < 0.5 ? 1 : -1;
      const a1 = lerp(tip.angle - s * 0.42, -Math.PI * 0.5, photo * 0.5);
      const a2 = lerp(tip.angle + s * 0.65, -Math.PI * 0.5, photo * 0.3);
      this.pushTreeNode(p, tip, endX, endY, depth, a1, 5.2 * p.scale, Math.max(0.7, tip.thickness * 0.78), 'branch', depth >= 3, s, 3.4 * p.scale, tip.isLeader);
      if (depth >= 2 && p.nodes.length < p.maxNodes) {
        this.pushTreeNode(p, tip, endX, endY, depth, a2, 5.0 * p.scale, Math.max(0.6, tip.thickness * 0.72), 'branch', depth >= 3, -s, 3.4 * p.scale, false);
      }
      tip.isTip = false;
      return;
    }

    // 5. SHRUB & BERRY BUSH: Dense multi-stem woody rounded mound
    if (p.species === 'shrub' || p.species === 'bush') {
      const count = p.nodes.length;
      const side = count % 2 === 0 ? -1 : 1;
      const angle = -Math.PI * 0.5 + side * (0.2 + this.rng.plants.next() * 0.95);
      p.nodes.push({
        id: p.nextNodeId++,
        x: p.baseX + (this.rng.plants.next() - 0.5) * 4.5,
        y: p.baseY,
        parentId: p.nodes[0].id,
        depth: 1,
        angle,
        length: 0.8,
        targetLength: (p.species === 'bush' ? 6.5 : 8.2) * p.scale * (0.65 + this.rng.plants.next() * 0.55),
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
        leafPhase: this.rng.plants.next() * Math.PI * 2,
        hasFlower: p.species === 'bush' && this.rng.plants.next() < 0.35,
        flowerGrowth: 0.1,
        flowerHue: p.flowerHue,
        flowerPetals: 5,
        hasBerry: p.species === 'bush' && this.rng.plants.next() < 0.42,
        senescence: 0,
        seedDropped: false,
        depthFactor: 0.6,
      });
      return;
    }

    // 6. VINE: Creeps along banks OR climbs upward along its host tree trunk!
    if (p.species === 'vine') {
      const last = p.nodes[p.nodes.length - 1];
      const host = p.climbTreeId ? this.plants.find((o) => o.id === p.climbTreeId) : undefined;
      let vx = last.x + Math.cos(last.angle) * last.length;
      let vy = last.y + Math.sin(last.angle) * last.length;
      let angle: number;
      if (host && vy > host.baseY - 28 * host.scale) {
        angle = -Math.PI * 0.5 + Math.sin(p.nodes.length * 1.1) * 0.48;
      } else {
        const dir = p.id % 2 === 0 ? 1 : -1;
        angle = dir < 0 ? Math.PI + (this.rng.plants.next() - 0.5) * 0.45 : (this.rng.plants.next() - 0.5) * 0.45;
        vy = Math.min(vy, this.surfaceY[clamp(Math.floor(vx), 0, this.width - 1)] - 0.4);
      }
      p.nodes.push({
        id: p.nextNodeId++,
        x: vx,
        y: vy,
        parentId: last.id,
        depth: p.nodes.length,
        angle,
        length: 0.6,
        targetLength: (3.1 + this.rng.plants.next() * 1.4) * p.scale,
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
        leafPhase: this.rng.plants.next() * Math.PI * 2,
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
          leafPhase: this.rng.plants.next() * Math.PI * 2,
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
        leafPhase: this.rng.plants.next() * Math.PI * 2,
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
      const angle = -Math.PI * 0.5 + side * (0.18 + this.rng.plants.next() * 0.85);
      p.nodes.push({
        id: p.nextNodeId++,
        x: p.baseX + (this.rng.plants.next() - 0.5) * 2.2,
        y: p.baseY,
        parentId: p.nodes[0].id,
        depth: 1,
        angle,
        length: 0.6,
        targetLength: (3.2 + this.rng.plants.next() * 3.2) * p.scale,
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
        leafPhase: this.rng.plants.next() * Math.PI * 2,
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
      const sw = Math.max(4, this.surfaceWater[clamp(Math.floor(p.baseX), 0, this.width - 1)]);
      const angle = -Math.PI * 0.5 + side * (0.08 + this.rng.plants.next() * 0.34);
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
        leafPhase: this.rng.plants.next() * Math.PI * 2,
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
      const angle = -Math.PI * 0.5 + side * (0.06 + this.rng.plants.next() * 0.26);
      p.nodes.push({
        id: p.nextNodeId++,
        x: p.baseX + (this.rng.plants.next() - 0.5) * 2.4,
        y: p.baseY,
        parentId: p.nodes[0].id,
        depth: 1,
        angle,
        length: 1.0,
        targetLength: (14 + this.rng.plants.next() * 11) * p.scale,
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
        leafPhase: this.rng.plants.next() * Math.PI * 2,
        hasFlower: this.rng.plants.next() < 0.5,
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
        x: p.baseX + (this.rng.plants.next() - 0.5) * 4.5,
        y: p.baseY,
        parentId: p.nodes[0].id,
        depth: 1,
        angle: -Math.PI * 0.5 + side * (0.08 + this.rng.plants.next() * 0.42),
        length: 0.5,
        targetLength: (4.6 + this.rng.plants.next() * 4.5) * p.scale,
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
        leafPhase: this.rng.plants.next() * Math.PI * 2,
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
      const angle = -Math.PI * 0.5 + side * (0.28 + Math.min(0.9, tier * 0.15 + this.rng.plants.next() * 0.14));
      p.nodes.push({
        id: p.nextNodeId++,
        x: p.baseX + side * (this.rng.plants.next() * 1.1),
        y: p.baseY,
        parentId: p.nodes[0].id,
        depth: 1,
        angle,
        length: 0.8,
        targetLength: (10 + this.rng.plants.next() * 7 + tier * 0.9) * p.scale,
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
        leafPhase: this.rng.plants.next() * Math.PI * 2,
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
      const tip = tips[Math.floor(this.rng.plants.next() * tips.length)];
      const endX = tip.x + Math.cos(tip.angle) * tip.length;
      const endY = tip.y + Math.sin(tip.angle) * tip.length;
      const depth = tip.depth + 1;
      const willFlower = depth >= 3 || (depth === 2 && this.rng.plants.next() < 0.45);
      p.nodes.push({
        id: p.nextNodeId++,
        x: endX,
        y: endY,
        parentId: tip.id,
        depth,
        angle: lerp(tip.angle + (this.rng.plants.next() - 0.5) * 0.52, -Math.PI * 0.5, 0.28),
        length: 0.5,
        targetLength: (3.8 + this.rng.plants.next() * 2.2) * p.scale,
        thickness: Math.max(0.35, 0.72 - depth * 0.09),
        age: 0,
        isTip: !willFlower && depth < 4,
        isLeader: false,
        kind: 'flowerStem',
        hasLeaf: !willFlower || this.rng.plants.next() < 0.6,
        leafSide: depth % 2 === 0 ? -1 : 1,
        leafSize: 2.6 * p.scale,
        leafGrowth: 0.1,
        leafAngle: tip.angle + (depth % 2 === 0 ? -0.9 : 0.9),
        leafPhase: this.rng.plants.next() * Math.PI * 2,
        hasFlower: willFlower,
        flowerGrowth: 0.05,
        flowerHue: p.flowerHue + (this.rng.plants.next() - 0.5) * 18,
        flowerPetals: 5 + Math.floor(this.rng.plants.next() * 4),
        senescence: 0,
        seedDropped: false,
        depthFactor: depth / 4,
      });
      tip.isTip = false;
      return;
    }

    // 13. MOSS cushion creeping across rock & soil
    const spreadX = (this.rng.plants.next() - 0.5) * 18 * p.scale;
    const mx = clamp(p.baseX + spreadX, 2, this.width - 3);
    const my = this.surfaceY[Math.floor(mx)];
    if (Math.abs(my - p.baseY) > 10) return;
    p.nodes.push({
      id: p.nextNodeId++,
      x: mx,
      y: my,
      parentId: p.nodes[0].id,
      depth: 1,
      angle: -Math.PI * 0.5 + (this.rng.plants.next() - 0.5) * 0.55,
      length: 0.4,
      targetLength: (1.8 + this.rng.plants.next() * 2.2) * p.scale,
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
      leafPhase: this.rng.plants.next() * Math.PI * 2,
      hasFlower: false,
      flowerGrowth: 0,
      flowerHue: 0,
      flowerPetals: 0,
      senescence: 0,
      seedDropped: false,
      depthFactor: 0.5,
    });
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
      leafGrowth: 0.08,
      leafAngle: angle + leafSide * 0.45,
      leafPhase: this.rng.plants.next() * Math.PI * 2,
      hasFlower: false,
      flowerGrowth: 0,
      flowerHue: p.flowerHue,
      flowerPetals: 5,
      senescence: 0,
      seedDropped: false,
      depthFactor: depth / 9,
    });
  }

  private spawnRootSegment(p: Plant): void {
    const tips = p.roots.filter((r) => r.isTip && r.depth < (TREE_SPECIES_SET.has(p.species) ? 19 : 7));
    if (tips.length === 0) return;
    const tip = tips[Math.floor(this.rng.plants.next() * tips.length)];
    let bestAngle = tip.angle + (this.rng.plants.next() - 0.5) * 0.7;
    let bestScore = -999;
    const len = (TREE_SPECIES_SET.has(p.species) ? 4.5 : 2.5) * SCALE.root;

    for (let c = 0; c < 4; c++) {
      const cand = tip.angle + (this.rng.plants.next() - 0.5) * 1.25;
      const nx = clamp(tip.x + Math.cos(cand) * len, 2, this.width - 3);
      const ny = clamp(tip.y + Math.sin(cand) * len, this.surfaceY[Math.floor(nx)] + 1, this.height - 5);
      const mat = this.material[this.idx(Math.floor(nx), Math.floor(ny))];
      if (mat === Material.Bedrock || mat === Material.Air) continue;
      const ci = this.idx(Math.floor(nx), Math.floor(ny));
      const score = this.moisture[ci] * 1.2 + this.nutrients[ci] + this.myceliumField[ci] * 0.7 + Math.sin(cand) * 0.35;
      if (score > bestScore) {
        bestScore = score;
        bestAngle = cand;
      }
    }
    if (bestScore < -500) {
      tip.isTip = false;
      return;
    }

    const nx = clamp(tip.x + Math.cos(bestAngle) * len, 2, this.width - 3);
    const ny = clamp(tip.y + Math.sin(bestAngle) * len, this.surfaceY[Math.floor(nx)] + 0.9, this.height - 5);
    const nr: RootNode = {
      id: p.nextRootId++,
      x: nx,
      y: ny,
      parentId: tip.id,
      depth: tip.depth + 1,
      angle: bestAngle,
      thickness: Math.max(0.26, tip.thickness * 0.87),
      isTip: true,
      age: 0,
      mycorrhizal: this.myceliumField[this.idx(Math.floor(nx), Math.floor(ny))] > 0.22,
    };
    if (nr.mycorrhizal) p.mycorrhizalLinks++;
    p.roots.push(nr);
    tip.isTip = false;
  }

  // ---------------- BRUSH TOOLS & PROBE ----------------

  applyBrush(tool: BrushTool, gx: number, gy: number, species: PlantSpecies, isClick = false): void {
    const cx = clamp(Math.floor(gx), 0, this.width - 1);
    const cy = clamp(Math.floor(gy), 0, this.height - 1);

    if (tool === 'rain') {
      for (let i = 0; i < 12; i++) {
        if (this.rain.length < MAX_RAIN) {
          this.rain.push({
            x: clamp(gx + (this.rng.ecology.next() - 0.5) * 20, 0, this.width - 1),
            y: Math.max(0, gy - 6 + (this.rng.ecology.next() - 0.5) * 8),
            vx: this.getWindAt(gy) * 0.5,
            vy: 42 + this.rng.ecology.next() * 16,
            size: (1.0 + this.rng.ecology.next() * 0.6) * SCALE.rain,
            alpha: 0.68,
            water: 0.055,
          });
          this.recordFlux('water', 'brushRain', 0.055, 'in');
        }
      }
    } else if (tool === 'water') {
      for (let dx = -5; dx <= 5; dx++) {
        const x = clamp(cx + dx, 0, this.width - 1);
        const amount = 0.55 * (1 - Math.abs(dx) / 6);
        this.recordFlux('water', 'brushWater', amount, 'in');
        const runoff = this.addSurfaceWater(x, amount);
        if (runoff > 0) this.recordFlux('water', 'runoff', runoff, 'out');
      }
    } else if (tool === 'sediment') {
      for (let i = 0; i < 10; i++) {
        if (this.splashes.length < MAX_SPLASH) {
          const mat = this.rng.ecology.next() < 0.52 ? Material.Sand : this.rng.ecology.next() < 0.6 ? Material.Clay : Material.Loam;
          const brushOrganic = mat === Material.Loam ? 0.45 : 0.08;
          this.splashes.push({
            x: clamp(gx + (this.rng.ecology.next() - 0.5) * 14, 2, this.width - 3),
            y: Math.min(this.surfaceY[cx] - 3, gy + (this.rng.ecology.next() - 0.5) * 5),
            vx: (this.rng.ecology.next() - 0.5) * 6,
            vy: 14 + this.rng.ecology.next() * 8,
            life: 0,
            maxLife: 10,
            size: 1.2 * SCALE.particle,
            kind: 'sediment',
            color: mat === Material.Sand ? '#c0a276' : mat === Material.Clay ? '#957253' : '#5e4b39',
            material: mat,
            organic: brushOrganic,
            mineral: 0.35,
            water: 0.18,
          });
          this.recordFlux('carbon', 'brushSediment', brushOrganic, 'in');
          this.recordFlux('nutrients', 'brushSediment', 0.35, 'in');
          this.recordFlux('water', 'brushSediment', 0.18, 'in');
        }
      }
    } else if (tool === 'litter') {
      for (let i = 0; i < 9; i++) {
        if (this.splashes.length < MAX_SPLASH) {
          this.splashes.push({
            x: clamp(gx + (this.rng.ecology.next() - 0.5) * 16, 2, this.width - 3),
            y: Math.min(this.surfaceY[cx] - 2, gy + (this.rng.ecology.next() - 0.5) * 5),
            vx: (this.rng.ecology.next() - 0.5) * 7,
            vy: 6 + this.rng.ecology.next() * 5,
            life: 0,
            maxLife: 10,
            size: 1.15 * SCALE.particle,
            kind: 'litter',
            color: this.rng.ecology.next() < 0.5 ? '#82613b' : '#5d6b3d',
            material: Material.Litter,
            organic: 0.96,
            mineral: 0.52,
            water: 0.1,
          });
          this.recordFlux('carbon', 'brushLitter', 0.96, 'in');
          this.recordFlux('nutrients', 'brushLitter', 0.52, 'in');
          this.recordFlux('water', 'brushLitter', 0.1, 'in');
        }
      }
    } else if (tool === 'excavate') {
      const r = 6;
      let removedWater = 0;
      let removedCarbon = 0;
      let removedNutrients = 0;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy <= r * r) {
            const x = cx + dx;
            const y = cy + dy;
            if (x >= 0 && x < this.width && y >= Math.floor(this.height * 0.24) && y < this.height - 4) {
              const i = this.idx(x, y);
              if (this.material[i] !== Material.Bedrock && this.material[i] !== Material.Air) {
                removedWater += this.moisture[i];
                removedCarbon += this.organic[i];
                removedNutrients += this.nutrients[i];
                this.material[i] = Material.Air;
                this.moisture[i] = 0;
                this.organic[i] = 0;
                this.nutrients[i] = 0;
              }
            }
          }
        }
      }
      this.recordFlux('water', 'brushExcavate', removedWater, 'out');
      this.recordFlux('carbon', 'brushExcavate', removedCarbon, 'out');
      this.recordFlux('nutrients', 'brushExcavate', removedNutrients, 'out');
      this.recomputeSurfaceHeights();
      this.solidCells = this.countSolidCells();
      this.soilDirty = true;
    } else if (tool === 'spore' && isClick) {
      this.spawnMyceliumColony(cx, Math.max(this.surfaceY[cx] + 3, cy), 18);
      this.soilDirty = true;
    } else if (tool === 'worm' && isClick) {
      this.spawnWorm(cx, Math.max(this.surfaceY[cx] + 3, cy));
      this.spawnSpringtail(cx + (this.rng.ecology.next() - 0.5) * 6);
    } else if (tool === 'fauna' && isClick) {
      this.spawnFaunaBrush(this.activeFaunaBrush, cx, cy);
    } else if (tool === 'plant' && isClick) {
      this.spawnPlant(cx, species, 0.24);
    }
  }

  activeFaunaBrush: FaunaBrushId = 'nightcrawler';

  probeAt(gx: number, gy: number): ProbeReading {
    const x = clamp(Math.floor(gx), 0, this.width - 1);
    const y = clamp(Math.floor(gy), 0, this.height - 1);
    const i = this.idx(x, y);
    const mat = this.material[i] as Material;
    return {
      gx: x,
      gy: y,
      depthCm: mat === Material.Air ? 0 : Math.round(Math.max(0, y - this.surfaceY[x]) * 0.8),
      material: mat,
      materialLabel: MATERIAL_LABELS[mat],
      moisture: Math.round(this.moisture[i] * 100),
      organic: Math.round(this.organic[i] * 100),
      nutrients: Math.round(this.nutrients[i] * 100),
      compaction: Math.round(this.compaction[i] * 100),
      mycelium: Math.round(this.myceliumField[i] * 100),
      ph: Math.round(this.phField[i] * 10) / 10,
      oxygen: Math.round(this.oxygenField[i] * 100),
      burrow: Math.round(this.burrowField[i] * 100),
    };
  }


  // ---------------- SNAPSHOT SAVE / LOAD ----------------

  /** Serialise the full world to a versioned, JSON-safe snapshot. */
  serializeSnapshot(): WorldSnapshot {
    const round = (arr: Float32Array) => Array.from(arr, (v) => Math.round(v * 1000) / 1000);
    return {
      kind: SNAPSHOT_KIND,
      version: SNAPSHOT_VERSION,
      savedAt: new Date().toISOString(),
      seed: this.seed,
      preset: this.preset,
      params: { ...this.params },
      simTime: this.simTime,
      strataClock: this.strataClock,
      rngStates: rngStreamStates(this.rng),
      counters: {
        nextHyphaId: this.nextHyphaId,
        nextColonyId: this.nextColonyId,
        nextMushroomId: this.nextMushroomId,
        nextPlantId: this.nextPlantId,
        nextFaunaId: this.nextFaunaId,
        initialSolidCells: this.initialSolidCells,
        solidCells: this.solidCells,
      },
      timers: {
        sedAccumulator: this.sedAccumulator,
        rainAccumulator: this.rainAccumulator,
        hydroTimer: this.hydroTimer,
        bioTimer: this.bioTimer,
        plantTimer: this.plantTimer,
        mycoTimer: this.mycoTimer,
        faunaTimer: this.faunaTimer,
        seedRainTimer: this.seedRainTimer,
        windPhase: this.windPhase,
        hydroRowCursor: this.hydroRowCursor,
      },
      activeFaunaBrush: this.activeFaunaBrush,
      ledger: JSON.parse(JSON.stringify(this.ledger)) as BudgetLedgerState,
      width: this.width,
      height: this.height,
      fields: {
        material: encodeBytes(this.material),
        moisture: encodeBytes(quantise01(this.moisture)),
        organic: encodeBytes(quantise01(this.organic)),
        nutrients: encodeBytes(quantise01(this.nutrients)),
        compaction: encodeBytes(quantise01(this.compaction)),
        ph: encodeBytes(quantisePh(this.phField)),
        oxygen: encodeBytes(quantise01(this.oxygenField)),
        mycelium: encodeBytes(quantise01(this.myceliumField)),
        burrow: encodeBytes(quantise01(this.burrowField)),
        strata: encodeBytes(quantise01(this.strataLayer)),
      },
      surfaceWater: round(this.surfaceWater),
      rootStabilization: round(this.rootStabilization),
      // Deep-copied with floats rounded to 4dp: keeps the snapshot detached
      // from live entities and roughly halves the JSON size.
      entities: JSON.parse(
        JSON.stringify(
          {
            rain: this.rain as unknown[],
        splashes: this.splashes as unknown[],
        spores: this.spores as unknown[],
        hyphae: this.hyphae as unknown[],
        pulses: this.pulses as unknown[],
        mushrooms: this.mushrooms as unknown[],
        plants: this.plants as unknown[],
        worms: this.worms as unknown[],
        wormCocoons: this.wormCocoons as unknown[],
        flatworms: this.flatworms as unknown[],
        springtails: this.springtails as unknown[],
        slugs: this.slugs as unknown[],
        snails: this.snails as unknown[],
        arthropods: this.arthropods as unknown[],
        mammals: this.mammals as unknown[],
        wombatScats: this.wombatScats as unknown[],
        frogs: this.frogs as unknown[],
        robins: this.robins as unknown[],
        pondCritters: this.pondCritters as unknown[],
            pollinators: this.pollinators as unknown[],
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
  restoreSnapshot(input: string | unknown): WorldSnapshot {
    const snap = parseSnapshot(input);
    if (snap.width !== this.width || snap.height !== this.height) {
      throw new SnapshotError(
        `Snapshot world is ${snap.width}x${snap.height}, this build is ${this.width}x${this.height}`,
      );
    }
    const size = this.size;
    // Decode/validate all fields first.
    const material = decodeBytes(snap.fields.material, size, 'material');
    const moisture = decodeBytes(snap.fields.moisture, size, 'moisture');
    const organic = decodeBytes(snap.fields.organic, size, 'organic');
    const nutrients = decodeBytes(snap.fields.nutrients, size, 'nutrients');
    const compaction = decodeBytes(snap.fields.compaction, size, 'compaction');
    const ph = decodeBytes(snap.fields.ph, size, 'ph');
    const oxygen = decodeBytes(snap.fields.oxygen, size, 'oxygen');
    const mycelium = decodeBytes(snap.fields.mycelium, size, 'mycelium');
    const burrow = decodeBytes(snap.fields.burrow, size, 'burrow');
    const strata = decodeBytes(snap.fields.strata, size, 'strata');
    const grain = snap.fields.grain ? decodeBytes(snap.fields.grain, size, 'grain') : null;
    if (snap.surfaceWater.length !== this.width || snap.rootStabilization.length !== this.width) {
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
    this.seed = normaliseSeed(snap.seed);
    this.preset = snap.preset;
    this.rng = probeStreams;
    this.params = { ...DEFAULT_PARAMS, ...snap.params };
    this.simTime = snap.simTime;
    this.strataClock = snap.strataClock;
    this.accumulator = 0;
    this.material.set(material);
    dequantise01(moisture, this.moisture);
    dequantise01(organic, this.organic);
    dequantise01(nutrients, this.nutrients);
    dequantise01(compaction, this.compaction);
    dequantisePh(ph, this.phField);
    dequantise01(oxygen, this.oxygenField);
    dequantise01(mycelium, this.myceliumField);
    this.myceliumActiveMark.fill(0);
    this.myceliumActiveCount = 0;
    for (let i = 0; i < this.size; i++) {
      if (this.myceliumField[i] !== 0) {
        this.myceliumActiveMark[i] = 1;
        this.myceliumActiveCells[this.myceliumActiveCount++] = i;
      }
    }
    dequantise01(burrow, this.burrowField);
    dequantise01(strata, this.strataLayer);
    if (grain) {
      dequantise01(grain, this.grainSeed);
    } else {
      for (let i = 0; i < this.size; i++) {
        const x = i % this.width;
        const y = (i / this.width) | 0;
        this.grainSeed[i] = hash2D(x * 1.31, y * 1.73);
      }
    }
    this.surfaceWater.set(snap.surfaceWater);
    this.rootStabilization.set(snap.rootStabilization);
    this.recomputeSurfaceHeights();

    const e = snap.entities;
    this.rain = e.rain as RainDrop[];
    this.splashes = e.splashes as SplashParticle[];
    this.spores = e.spores as SporeParticle[];
    this.hyphae = e.hyphae as HyphaNode[];
    this.pulses = e.pulses as HyphaPulse[];
    this.mushrooms = e.mushrooms as Mushroom[];
    this.plants = e.plants as Plant[];
    this.worms = e.worms as Earthworm[];
    this.wormCocoons = e.wormCocoons as WormCocoon[];
    this.flatworms = e.flatworms as Flatworm[];
    this.springtails = e.springtails as Springtail[];
    this.slugs = e.slugs as Slug[];
    this.snails = e.snails as Snail[];
    this.arthropods = e.arthropods as Arthropod[];
    this.mammals = e.mammals as Mammal[];
    this.wombatScats = e.wombatScats as WombatScat[];
    this.frogs = e.frogs as Frog[];
    this.robins = e.robins as Robin[];
    this.pondCritters = e.pondCritters as PondCritter[];
    this.pollinators = e.pollinators as Pollinator[];

    // Migrate plants from older snapshots that lack budget/mortality fields.
    for (const plant of this.plants) {
      const traits = SPECIES_TRAITS[plant.species] ?? SPECIES_TRAITS.grass;
      const individual = plant.scale / plantScaleFor(plant.species);
      if (!Number.isFinite(plant.biomass)) {
        const frac = 0.03 + 0.97 * Math.pow(clamp(plant.maturity ?? 0, 0, 1), 1.15);
        plant.biomass = traits.biomass * individual * individual * frac;
      }
      if (!Number.isFinite(plant.nutrientStore)) plant.nutrientStore = plant.biomass * 0.035;
      if (!Number.isFinite(plant.lifespan)) plant.lifespan = traits.lifespan;
      if (!Number.isFinite(plant.health)) plant.health = 0.92;
      plant.stress = Number.isFinite(plant.stress) ? plant.stress : 0;
      plant.stressWater = Number.isFinite(plant.stressWater) ? plant.stressWater : 0;
      plant.stressNutrient = Number.isFinite(plant.stressNutrient) ? plant.stressNutrient : 0;
      plant.stressLight = Number.isFinite(plant.stressLight) ? plant.stressLight : 0;
      plant.stressAge = Number.isFinite(plant.stressAge) ? plant.stressAge : 0;
      if (!plant.stressExposure || typeof plant.stressExposure !== 'object') {
        plant.stressExposure = { drought: 0, starvation: 0, senescence: 0 };
      }
    }

    this.hyphaMap.clear();
    this.hyphaChildren.clear();
    this.dockedHyphaCount = 0;
    for (const h of this.hyphae) {
      if (h.dockedPlantId !== null) this.dockedHyphaCount++;
      this.hyphaMap.set(h.id, h);
      if (h.parentId !== null) {
        let arr = this.hyphaChildren.get(h.parentId);
        if (!arr) {
          arr = [];
          this.hyphaChildren.set(h.parentId, arr);
        }
        arr.push(h.id);
      }
    }

    this.nextHyphaId = snap.counters.nextHyphaId;
    this.nextColonyId = snap.counters.nextColonyId;
    this.nextMushroomId = snap.counters.nextMushroomId;
    this.nextPlantId = snap.counters.nextPlantId;
    this.nextFaunaId = snap.counters.nextFaunaId;
    this.initialSolidCells = snap.counters.initialSolidCells;
    this.solidCells = snap.counters.solidCells;
    this.sedAccumulator = snap.timers.sedAccumulator;
    this.rainAccumulator = snap.timers.rainAccumulator;
    this.hydroTimer = snap.timers.hydroTimer;
    this.bioTimer = snap.timers.bioTimer;
    this.plantTimer = snap.timers.plantTimer;
    this.mycoTimer = snap.timers.mycoTimer;
    this.faunaTimer = snap.timers.faunaTimer;
    this.seedRainTimer = snap.timers.seedRainTimer;
    this.windPhase = snap.timers.windPhase;
    this.hydroRowCursor = snap.timers.hydroRowCursor;
    this.activeFaunaBrush = snap.activeFaunaBrush as FaunaBrushId;
    if (snap.ledger) {
      this.ledger = JSON.parse(JSON.stringify(snap.ledger)) as BudgetLedgerState;
      this.ledgerActive = true;
    } else {
      // v1 snapshot: start a fresh ledger from the restored storage.
      this.resetLedger();
    }
    this.soilDirty = true;
    return snap;
  }

  computeMetrics(): SimMetrics {
    let soilCount = 0;
    let mSum = 0;
    let oSum = 0;
    let nSum = 0;
    let phSum = 0;
    let waterVol = 0;
    for (let x = 0; x < this.width; x++) waterVol += this.surfaceWater[x];

    for (let i = 0; i < this.size; i += 4) {
      const mat = this.material[i];
      if (mat !== Material.Air && mat !== Material.Bedrock) {
        soilCount++;
        mSum += this.moisture[i];
        oSum += this.organic[i];
        nSum += this.nutrients[i];
        phSum += this.phField[i];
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
    for (const p of this.plants) {
      speciesCounts[p.species]++;
      mycoLinks += p.mycorrhizalLinks;
      healthSum += p.health;
      biomassSum += p.biomass;
    }

    const avgOrganic = soilCount ? Math.round((oSum / soilCount) * 100) : 0;
    const elapsedDays = Math.floor(this.simTime * 1.8);
    const treeCount = speciesCounts.oak + speciesCounts.birch + speciesCounts.pine + speciesCounts.willow + speciesCounts.aspen;
    const aquaticCount = speciesCounts.reed + speciesCounts.anubias + speciesCounts.lily;
    const groundCount = speciesCounts.grass + speciesCounts.moss;

    return {
      elapsedYears: Math.round((elapsedDays / 365) * 100) / 100,
      elapsedDays,
      season: this.getSeason().season,
      plantCount: this.plants.length,
      treeCount,
      aquaticCount,
      groundCount,
      speciesCounts,
      hyphaCount: this.hyphae.length,
      mycorrhizalLinks: mycoLinks,
      mushroomCount: this.mushrooms.length,
      wormCount: this.worms.length,
      wormSpeciesCounts: {
        nightcrawler: this.worms.filter((w) => w.species === 'nightcrawler').length,
        red_wiggler: this.worms.filter((w) => w.species === 'red_wiggler').length,
        pot_worm: this.worms.filter((w) => w.species === 'pot_worm').length,
      },
      cocoonCount: this.wormCocoons.length,
      flatwormCount: this.flatworms.length,
      springtailCount: this.springtails.length,
      slugCount: this.slugs.length,
      snailCount: this.snails.length,
      arthropodCounts: {
        cockroach: this.arthropods.filter((a) => a.kind === 'cockroach').length,
        woodlouse: this.arthropods.filter((a) => a.kind === 'woodlouse').length,
        termite: this.arthropods.filter((a) => a.kind === 'termite').length,
        millipede: this.arthropods.filter((a) => a.kind === 'millipede').length,
        centipede: this.arthropods.filter((a) => a.kind === 'centipede').length,
        ground_beetle: this.arthropods.filter((a) => a.kind === 'ground_beetle').length,
        spider: this.arthropods.filter((a) => a.kind === 'spider').length,
      },
      mammalCounts: {
        mole: this.mammals.filter((m) => m.kind === 'mole').length,
        wombat: this.mammals.filter((m) => m.kind === 'wombat').length,
        quoll: this.mammals.filter((m) => m.kind === 'quoll').length,
      },
      frogCount: this.frogs.length,
      robinCount: this.robins.length,
      pondCount: this.pondCritters.length,
      pollinatorCount: this.pollinators.length,
      avgMoisture: soilCount ? Math.round((mSum / soilCount) * 100) : 0,
      avgOrganic,
      avgNutrients: soilCount ? Math.round((nSum / soilCount) * 100) : 0,
      avgPh: soilCount ? Math.round((phSum / soilCount) * 10) / 10 : 6.5,
      surfaceWaterVol: Math.round(waterVol * 10) / 10,
      floodDepth: waterVol / this.width,
      floodPhase: this.preset === 'floodplain' ? this.floodPhaseAt(this.simTime) : 'none',
      sedimentAccrued: Math.round(((this.solidCells - this.initialSolidCells) / this.width) * 0.8 * 10) / 10,
      ecosystemPhase:
        this.plants.length === 0 && this.hyphae.length < 10
          ? 'Bare Mineral'
          : this.plants.length < 8 && avgOrganic < 22
            ? 'Colonizing'
            : mycoLinks < 12 && avgOrganic < 36
              ? 'Developing'
              : treeCount >= 5 && avgOrganic >= 46
                ? 'Climax Canopy'
                : 'Symbiotic',
      budgets: this.budgetMetrics(),
      budgetFluxes: { ...this.ledger.fluxes },
      plantDeaths:
        this.ledger.plantDeathsByCause.drought +
        this.ledger.plantDeathsByCause.starvation +
        this.ledger.plantDeathsByCause.senescence,
      plantDeathsByCause: { ...this.ledger.plantDeathsByCause },
      avgPlantHealth: this.plants.length ? healthSum / this.plants.length : 1,
      totalBiomass: biomassSum,
    };
  }
}

function rightIsLower(ry: number, ly: number): boolean {
  return ry > ly;
}
