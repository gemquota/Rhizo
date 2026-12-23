/**
 * Shared simulation constants, species traits and small pure helpers.
 * Extracted from engine.ts in tranche 5 (performance/architecture);
 * values and formulas are unchanged. engine.ts re-exports the public
 * names so existing imports keep working.
 */
import type { BudgetLedgerState, GrowthStage, PlantSpecies } from './types';

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function hash2D(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

export function valueNoise1D(x: number, seed: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return lerp(hash2D(i, seed), hash2D(i + 1, seed), u);
}

/**
 * Global plant growth-rate scale (tranche 6, Gem: "Make all the plants
 * grow half as fast"). Multiplies the per-plant growth factor that
 * drives node extension, leaf/flower growth, thickening, node/root
 * spawn probability and clonal timers — maturity and biomass therefore
 * progress at half rate under identical conditions. Lifespans, final
 * sizes/node caps, germination and mortality rules are unchanged.
 */
export const PLANT_GROWTH_RATE_SCALE = 0.5;

export const MAX_HYPHAE = 5600;
export const MAX_PULSES = 340;
export const MAX_PLANTS = 110;
export const MAX_RAIN = 620;
export const MAX_SPLASH = 520;
export const MAX_SPORES = 220;
export const MAX_MUSHROOMS = 64;
/** Worm carrying capacity: smaller worms, many more of them. */
export const MAX_WORMS = 260; // tranche 7: half-size worms, more of them
export const MAX_COCOONS = 72;
/** Carbon held in one mushroom fruiting body, in budget units. */
export const MUSHROOM_CARBON = 0.16;
/** Structural carbon in one hyphal segment, in budget units. */
export const HYPHA_CARBON = 0.0027;
/** Hyphal tip extension speed, world units per sim-second. Segment growth
 * progress advances at this bounded rate in the model, so sections
 * extend continuously instead of shooting in whole (tranche 7). */
export const HYPHA_TIP_SPEED = 1.7;
/** Root tip extension speed, world units per sim-second (slower than hyphae). */
export const ROOT_TIP_SPEED = 0.85;
/** Reserve carbon a genet keeps back before it will fruit. */
export const FRUITING_RESERVE_FLOOR = 0.55;

/**
 * Source-sink conductance of a fungal link bundle: more docked links help
 * with diminishing returns, while transport distance through the network
 * and mean hyphal depth attenuate delivery exponentially. Exported so the
 * transport terms are unit-testable without a whole world.
 */
export function fungalConductance(
  dockedLinks: number,
  distance: number,
  meanDepth: number,
  tradeEfficiency: number,
): number {
  if (dockedLinks <= 0) return 0;
  const linkFactor = 1 - Math.exp(-dockedLinks / 6);
  const distanceFactor = Math.exp(-Math.max(0, distance) / 95);
  const depthFactor = Math.exp(-Math.max(0, meanDepth) / 24);
  return linkFactor * distanceFactor * depthFactor * (0.55 + clamp(tradeEfficiency, 0, 1) * 0.75);
}

/**
 * Carbon price a plant pays per unit of nutrient delivered. Scarce fungal
 * nutrient pools and inefficient genets cost more; seedlings and shaded
 * plants get a nurse discount (the network is subsidised by mature hosts
 * and saprotrophic income instead).
 */
export function fungalNutrientPrice(
  poolFullness: number,
  tradeEfficiency: number,
  nurseDiscount: number,
): number {
  const scarcity = 1.35 - clamp(poolFullness, 0, 1) * 0.65;
  const efficiency = 1.25 - clamp(tradeEfficiency, 0, 1) * 0.55;
  return 0.82 * scarcity * efficiency * (1 - clamp(nurseDiscount, 0, 0.75));
}
/** Surface-water depth cap per column; overflow is accounted runoff. */
export const MAX_SURFACE_WATER = 36;
/** Infiltration/percolation permeability by Material id (Air, Bedrock,
 * Clay, Sand, Loam, Litter); same values the ternary chains used. */
export const SURFACE_PERM = [0.02, 0.02, 0.09, 0.42, 0.28, 0.48];
export const PERCOLATION_PERM = [0.09, 0.09, 0.09, 0.5, 0.26, 0.34];

/**
 * Flat Fertile Flooding sheet-flood cycle, in sim-seconds. The phase is
 * derived purely from simTime, so it is deterministic per seed and is
 * preserved across snapshot save/load with no extra state (simTime is
 * already persisted). One 60s cycle (~108 sim-days): 10s low water, an
 * 8s rise to a ~3.4-unit sheet across the whole plain, 12s flooded,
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

export const TREE_SPECIES: PlantSpecies[] = ['oak', 'birch', 'pine', 'willow', 'aspen'];
export const CLONAL_SPECIES: PlantSpecies[] = ['aspen', 'agave', 'grass', 'reed', 'anubias', 'lily', 'moss'];
// Set mirrors of the lists above for hot per-plant checks; membership
// results are identical to Array.includes.
export const TREE_SPECIES_SET: ReadonlySet<PlantSpecies> = new Set(TREE_SPECIES);
export const CLONAL_SPECIES_SET: ReadonlySet<PlantSpecies> = new Set(CLONAL_SPECIES);

/**
 * Species life-history traits for the budget/mortality model.
 * Lifespans are in sim-seconds (one sim-year is ~203 sim-seconds at the
 * elapsed-days rate), biomass is mature carbon in budget units at scale 1,
 * lightNeed is the fraction of full sunlight below which light stress
 * begins (ferns/moss are shade-tolerant, agave/grass are not), waterNeed
 * is the root-zone moisture fraction the species is adapted to (drought
 * stress ramps up below it), and wetTolerance is the root-zone moisture
 * above which sustained saturation causes waterlogging/anoxia stress
 * (willow/reed/aquatics tolerate a soaked root zone; pine/agave do not).
 * shadeTolerance (0..1) sets the light compensation point / saturation
 * of the photosynthetic response in the canopy light field (fern/moss/
 * anubias tolerate deep shade; agave/pine/aspen are light-demanders),
 * and leafDensity is the crown extinction trait (dense oak/willow
 * crowns shade the ground far more than sparse pine needles).
 */
export type RootArchitecture = 'taproot' | 'fibrous' | 'heart' | 'shallow';

export interface SpeciesTraits {
  lifespan: number; biomass: number; lightNeed: number; waterNeed: number;
  wetTolerance: number; shadeTolerance: number; leafDensity: number;
  /** Soil pH optimum and tolerance width (tranche 7): pine/moss/fern
   * are acidophiles, agave/aspen/grass calcicoles. */
  phOptimum: number; phTolerance: number;
  /** Root system architecture: taproot (deep axis), fibrous (dense
   * shallow cone), heart (mixed), shallow (lateral mat). */
  rootArchitecture: RootArchitecture;
}

export const SPECIES_TRAITS: Record<PlantSpecies, SpeciesTraits> = {
  oak: { lifespan: 3400, biomass: 34, lightNeed: 0.42, waterNeed: 0.5, wetTolerance: 0.78, shadeTolerance: 0.55, leafDensity: 1.0, phOptimum: 6.2, phTolerance: 1.35, rootArchitecture: 'taproot' },
  birch: { lifespan: 1900, biomass: 22, lightNeed: 0.5, waterNeed: 0.52, wetTolerance: 0.72, shadeTolerance: 0.3, leafDensity: 0.7, phOptimum: 5.6, phTolerance: 1.15, rootArchitecture: 'shallow' },
  pine: { lifespan: 3200, biomass: 28, lightNeed: 0.48, waterNeed: 0.38, wetTolerance: 0.62, shadeTolerance: 0.25, leafDensity: 0.6, phOptimum: 5.0, phTolerance: 1.15, rootArchitecture: 'taproot' },
  willow: { lifespan: 2300, biomass: 27, lightNeed: 0.44, waterNeed: 0.78, wetTolerance: 0.95, shadeTolerance: 0.45, leafDensity: 1.05, phOptimum: 6.4, phTolerance: 1.4, rootArchitecture: 'shallow' },
  aspen: { lifespan: 1700, biomass: 20, lightNeed: 0.52, waterNeed: 0.5, wetTolerance: 0.7, shadeTolerance: 0.28, leafDensity: 0.75, phOptimum: 6.8, phTolerance: 1.15, rootArchitecture: 'shallow' },
  shrub: { lifespan: 1100, biomass: 7, lightNeed: 0.38, waterNeed: 0.45, wetTolerance: 0.75, shadeTolerance: 0.6, leafDensity: 0.9, phOptimum: 6.2, phTolerance: 1.3, rootArchitecture: 'heart' },
  bush: { lifespan: 1000, biomass: 6, lightNeed: 0.4, waterNeed: 0.46, wetTolerance: 0.75, shadeTolerance: 0.55, leafDensity: 0.9, phOptimum: 6.3, phTolerance: 1.25, rootArchitecture: 'heart' },
  grass: { lifespan: 520, biomass: 1.1, lightNeed: 0.46, waterNeed: 0.42, wetTolerance: 0.8, shadeTolerance: 0.35, leafDensity: 0.7, phOptimum: 6.6, phTolerance: 1.25, rootArchitecture: 'fibrous' },
  fern: { lifespan: 850, biomass: 2.2, lightNeed: 0.18, waterNeed: 0.62, wetTolerance: 0.88, shadeTolerance: 0.9, leafDensity: 0.8, phOptimum: 5.4, phTolerance: 1.2, rootArchitecture: 'heart' },
  wildflower: { lifespan: 300, biomass: 0.9, lightNeed: 0.5, waterNeed: 0.44, wetTolerance: 0.7, shadeTolerance: 0.3, leafDensity: 0.65, phOptimum: 6.5, phTolerance: 1.15, rootArchitecture: 'fibrous' },
  vine: { lifespan: 950, biomass: 4.5, lightNeed: 0.34, waterNeed: 0.48, wetTolerance: 0.78, shadeTolerance: 0.65, leafDensity: 0.85, phOptimum: 6.1, phTolerance: 1.3, rootArchitecture: 'heart' },
  agave: { lifespan: 1400, biomass: 3.2, lightNeed: 0.58, waterNeed: 0.16, wetTolerance: 0.45, shadeTolerance: 0.15, leafDensity: 0.8, phOptimum: 7.3, phTolerance: 1.1, rootArchitecture: 'taproot' },
  reed: { lifespan: 650, biomass: 2.4, lightNeed: 0.46, waterNeed: 0.85, wetTolerance: 0.98, shadeTolerance: 0.35, leafDensity: 0.75, phOptimum: 6.6, phTolerance: 1.4, rootArchitecture: 'fibrous' },
  anubias: { lifespan: 800, biomass: 1.6, lightNeed: 0.22, waterNeed: 0.95, wetTolerance: 1.0, shadeTolerance: 0.85, leafDensity: 0.7, phOptimum: 6.2, phTolerance: 1.4, rootArchitecture: 'shallow' },
  lily: { lifespan: 700, biomass: 1.8, lightNeed: 0.52, waterNeed: 0.95, wetTolerance: 1.0, shadeTolerance: 0.35, leafDensity: 0.8, phOptimum: 6.4, phTolerance: 1.4, rootArchitecture: 'shallow' },
  moss: { lifespan: 900, biomass: 0.7, lightNeed: 0.14, waterNeed: 0.5, wetTolerance: 0.9, shadeTolerance: 0.92, leafDensity: 0.5, phOptimum: 5.2, phTolerance: 1.25, rootArchitecture: 'fibrous' },
};

export function emptyLedger(): BudgetLedgerState {
  return {
    initial: { water: 0, carbon: 0, nitrogen: 0, phosphorus: 0, biomass: 0 },
    inputs: { water: 0, carbon: 0, nitrogen: 0, phosphorus: 0, biomass: 0 },
    outputs: { water: 0, carbon: 0, nitrogen: 0, phosphorus: 0, biomass: 0 },
    fluxes: {},
    plantDeathsByCause: { drought: 0, waterlogging: 0, starvation: 0, senescence: 0, shade: 0, ph: 0, burial: 0 },
  };
}

/**
 * Preset flora all start as seedlings (Gem's succession rule): the
 * hand-placed "how grown" values in preset construction (0.5..0.95)
 * are compressed into seedling range, preserving relative variation
 * between individuals while keeping every initial plant small, young
 * and low-biomass. Species composition and counts are unchanged.
 */
export function seedlingGrowth(placed: number): number {
  return 0.02 + placed * 0.03;
}

export function computeGrowthStage(species: PlantSpecies, maturity: number, age: number): GrowthStage {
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

