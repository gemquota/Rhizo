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

export const MAX_HYPHAE = 2600;
export const MAX_PULSES = 340;
export const MAX_PLANTS = 110;
export const MAX_RAIN = 620;
export const MAX_SPLASH = 520;
export const MAX_SPORES = 220;
export const MAX_MUSHROOMS = 64;
/** Worm carrying capacity: smaller worms, many more of them. */
export const MAX_WORMS = 150;
export const MAX_COCOONS = 72;
/** Carbon held in one mushroom fruiting body, in budget units. */
export const MUSHROOM_CARBON = 0.16;
/** Structural carbon in one hyphal segment, in budget units. */
export const HYPHA_CARBON = 0.006;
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
 */
export const SPECIES_TRAITS: Record<
  PlantSpecies,
  { lifespan: number; biomass: number; lightNeed: number; waterNeed: number; wetTolerance: number }
> = {
  oak: { lifespan: 3400, biomass: 34, lightNeed: 0.42, waterNeed: 0.5, wetTolerance: 0.78 },
  birch: { lifespan: 1900, biomass: 22, lightNeed: 0.5, waterNeed: 0.52, wetTolerance: 0.72 },
  pine: { lifespan: 3200, biomass: 28, lightNeed: 0.48, waterNeed: 0.38, wetTolerance: 0.62 },
  willow: { lifespan: 2300, biomass: 27, lightNeed: 0.44, waterNeed: 0.78, wetTolerance: 0.95 },
  aspen: { lifespan: 1700, biomass: 20, lightNeed: 0.52, waterNeed: 0.5, wetTolerance: 0.7 },
  shrub: { lifespan: 1100, biomass: 7, lightNeed: 0.38, waterNeed: 0.45, wetTolerance: 0.75 },
  bush: { lifespan: 1000, biomass: 6, lightNeed: 0.4, waterNeed: 0.46, wetTolerance: 0.75 },
  grass: { lifespan: 520, biomass: 1.1, lightNeed: 0.46, waterNeed: 0.42, wetTolerance: 0.8 },
  fern: { lifespan: 850, biomass: 2.2, lightNeed: 0.18, waterNeed: 0.62, wetTolerance: 0.88 },
  wildflower: { lifespan: 300, biomass: 0.9, lightNeed: 0.5, waterNeed: 0.44, wetTolerance: 0.7 },
  vine: { lifespan: 950, biomass: 4.5, lightNeed: 0.34, waterNeed: 0.48, wetTolerance: 0.78 },
  agave: { lifespan: 1400, biomass: 3.2, lightNeed: 0.58, waterNeed: 0.16, wetTolerance: 0.45 },
  reed: { lifespan: 650, biomass: 2.4, lightNeed: 0.46, waterNeed: 0.85, wetTolerance: 0.98 },
  anubias: { lifespan: 800, biomass: 1.6, lightNeed: 0.22, waterNeed: 0.95, wetTolerance: 1.0 },
  lily: { lifespan: 700, biomass: 1.8, lightNeed: 0.52, waterNeed: 0.95, wetTolerance: 1.0 },
  moss: { lifespan: 900, biomass: 0.7, lightNeed: 0.14, waterNeed: 0.5, wetTolerance: 0.9 },
};

export function emptyLedger(): BudgetLedgerState {
  return {
    initial: { water: 0, carbon: 0, nutrients: 0, biomass: 0 },
    inputs: { water: 0, carbon: 0, nutrients: 0, biomass: 0 },
    outputs: { water: 0, carbon: 0, nutrients: 0, biomass: 0 },
    fluxes: {},
    plantDeathsByCause: { drought: 0, waterlogging: 0, starvation: 0, senescence: 0 },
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

