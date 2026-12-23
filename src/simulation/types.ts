export enum Material {
  Air = 0,
  Bedrock = 1,
  Clay = 2,
  Sand = 3,
  Loam = 4,
  Litter = 5,
}

export const MATERIAL_LABELS: Record<Material, string> = {
  [Material.Air]: 'Air',
  [Material.Bedrock]: 'Basalt Bedrock',
  [Material.Clay]: 'Mineral Clay',
  [Material.Sand]: 'Alluvial Sand',
  [Material.Loam]: 'Organic Loam',
  [Material.Litter]: 'Leaf Litter',
};

export type ViewLayer = 'natural' | 'moisture' | 'nutrients' | 'mycelium' | 'strata' | 'ph' | 'light';

export type BrushTool =
  | 'inspect'
  | 'rain'
  | 'sediment'
  | 'litter'
  | 'plant'
  | 'spore'
  | 'worm'
  | 'fauna'
  | 'water'
  | 'excavate';

export type PlantSpecies =
  | 'oak'
  | 'birch'
  | 'pine'
  | 'willow'
  | 'aspen'
  | 'shrub'
  | 'bush'
  | 'grass'
  | 'fern'
  | 'wildflower'
  | 'vine'
  | 'agave'
  | 'reed'
  | 'anubias'
  | 'lily'
  | 'moss';

export type GrowthStage =
  | 'Seed'
  | 'Seedling'
  | 'Sapling'
  | 'Vegetative'
  | 'Mature'
  | 'Budding'
  | 'Flowering'
  | 'Fruiting'
  | 'Senescent';

export type HyphaPhase = 'Germ' | 'Branching' | 'Mycorrhizal' | 'Rhizomorph' | 'Fruiting';

export type FloraCategory = 'Trees' | 'Understory' | 'Aquatic' | 'Ground';

export interface SpeciesInfo {
  id: PlantSpecies;
  label: string;
  category: FloraCategory;
  clonal?: boolean;
}

export const SPECIES_CATALOG: SpeciesInfo[] = [
  { id: 'oak', label: 'Oak', category: 'Trees' },
  { id: 'birch', label: 'Birch', category: 'Trees' },
  { id: 'pine', label: 'Pine', category: 'Trees' },
  { id: 'willow', label: 'Willow', category: 'Trees' },
  { id: 'aspen', label: 'Aspen', category: 'Trees', clonal: true },
  { id: 'shrub', label: 'Shrub', category: 'Understory' },
  { id: 'bush', label: 'Berry Bush', category: 'Understory' },
  { id: 'fern', label: 'Fern', category: 'Understory' },
  { id: 'wildflower', label: 'Wildflower', category: 'Understory' },
  { id: 'vine', label: 'Vine', category: 'Understory' },
  { id: 'agave', label: 'Agave', category: 'Understory', clonal: true },
  { id: 'reed', label: 'Reed', category: 'Aquatic', clonal: true },
  { id: 'anubias', label: 'Anubias', category: 'Aquatic', clonal: true },
  { id: 'lily', label: 'Water Lily', category: 'Aquatic', clonal: true },
  { id: 'grass', label: 'Grass', category: 'Ground', clonal: true },
  { id: 'moss', label: 'Moss', category: 'Ground', clonal: true },
];

export type Season = 'Spring' | 'Summer' | 'Autumn' | 'Winter';

export type PresetId = 'basin' | 'terrace' | 'barren' | 'oldgrowth' | 'floodplain' | 'empty';

export type MushroomVariant = 'bonnet' | 'chanterelle' | 'amanita' | 'morel' | 'coral' | 'bracket';

export interface SimParams {
  // Playback (not counted in 30 sliders)
  timeScale: number;

  // Atmosphere & Weather (6)
  rainfall: number;         // 0..100
  raindropSize: number;     // 0..100
  cloudCover: number;       // 0..100
  wind: number;             // -100..100
  temperature: number;      // 0..100 (maps 2°C .. 36°C)
  evaporation: number;      // 0..100

  // Geology & Hydrology (6)
  sedimentFlux: number;     // 0..100
  erosionStrength: number;  // 0..100
  infiltrationRate: number; // 0..100
  drainageRate: number;     // 0..100
  compactionRate: number;   // 0..100
  angleOfRepose: number;    // 0..100 (gentle slope .. steep cliff)

  // Chemistry & Substrate (6)
  humusDecay: number;       // 0..100
  mineralWeathering: number;// 0..100
  nutrientLeaching: number; // 0..100
  targetPh: number;         // 40..85 (maps pH 4.0 .. 8.5)
  oxygenation: number;      // 0..100
  rootStabilization: number;// 0..100

  // Mycology & Fauna (6)
  myceliumActivity: number; // 0..100
  anastomosisRate: number;  // 0..100
  decompositionRate: number;// 0..100
  fruitingRate: number;     // 0..100
  wormActivity: number;     // 0..100
  pollinatorDensity: number;// 0..100

  // Botany & Growth (6)
  sunlight: number;         // 0..100
  growthRate: number;       // 0..100
  branchingBias: number;    // 0..100
  phototropism: number;     // 0..100
  seedDispersal: number;    // 0..100
  litterShedding: number;   // 0..100
}

export const DEFAULT_PARAMS: SimParams = {
  timeScale: 1,

  // Atmosphere & Weather
  rainfall: 44,
  raindropSize: 48,
  cloudCover: 46,
  wind: 14,
  temperature: 54,
  evaporation: 42,

  // Geology & Hydrology
  sedimentFlux: 28,
  erosionStrength: 45,
  infiltrationRate: 58,
  drainageRate: 35,
  compactionRate: 40,
  angleOfRepose: 55,

  // Chemistry & Substrate
  humusDecay: 56,
  mineralWeathering: 44,
  nutrientLeaching: 36,
  targetPh: 64,
  oxygenation: 62,
  rootStabilization: 70,

  // Mycology & Fauna
  myceliumActivity: 74,
  anastomosisRate: 58,
  decompositionRate: 68,
  fruitingRate: 62,
  wormActivity: 65,
  pollinatorDensity: 55,

  // Botany & Growth
  sunlight: 66,
  growthRate: 62,
  branchingBias: 58,
  phototropism: 60,
  seedDispersal: 52,
  litterShedding: 48,
};

/**
 * Per-preset default parameters. Most presets use DEFAULT_PARAMS; Empty
 * World defaults are tuned (see README) to maximise substrate
 * creation from bare bedrock: heavy sediment supply, enough rain to wet and
 * weather it without eroding it away, and fast biological conversion of the
 * new sediment into organic loam. Selecting a preset (or resetting it)
 * restores that preset's defaults; slider changes made afterwards are kept
 * until the next preset selection/reset and are what share links encode.
 */
export const EMPTY_WORLD_PARAMS: SimParams = {
  ...DEFAULT_PARAMS,
  // Tuned by headless experiments (see README): score = soil cells +
  // 0.6*loam cells + 2*organic stock + moisture/plants terms, averaged
  // over 5 seeds at 3,600 fixed steps and confirmed at 18,000 steps.
  // Sediment supply is the dominant term; heavy rain with large drops,
  // no evaporation/drainage losses and fast biology maximise wetting,
  // colonisation and litter-derived substrate on top of it.
  rainfall: 100,
  raindropSize: 100,
  cloudCover: 85,
  wind: 10,
  temperature: 35,
  evaporation: 0,
  sedimentFlux: 100,
  erosionStrength: 0,
  infiltrationRate: 100,
  drainageRate: 0,
  compactionRate: 0,
  angleOfRepose: 20,
  humusDecay: 100,
  mineralWeathering: 100,
  nutrientLeaching: 0,
  oxygenation: 95,
  rootStabilization: 100,
  myceliumActivity: 100,
  anastomosisRate: 90,
  decompositionRate: 100,
  fruitingRate: 85,
  wormActivity: 100,
  pollinatorDensity: 100,
  sunlight: 75,
  growthRate: 100,
  branchingBias: 65,
  phototropism: 70,
  seedDispersal: 100,
  litterShedding: 100,
};

/**
 * Flat Fertile Flooding defaults: constant strong sun (low cloud) and
 * steady substantial rain over a flat, thin, rich topsoil. Erosion and
 * sediment supply are kept low so the flat fertile layer is not stripped
 * or buried; infiltration/drainage/evaporation are tuned so the plain
 * stays wet between the periodic sheet-flood events (see FLOOD_CYCLE in
 * engine.ts) without staying permanently drowned.
 */
export const FLOODPLAIN_PARAMS: SimParams = {
  ...DEFAULT_PARAMS,
  rainfall: 78,
  raindropSize: 42,
  cloudCover: 18,
  wind: 6,
  temperature: 72,
  evaporation: 55,
  sedimentFlux: 2,
  erosionStrength: 5,
  infiltrationRate: 72,
  drainageRate: 48,
  compactionRate: 22,
  angleOfRepose: 35,
  humusDecay: 62,
  mineralWeathering: 55,
  nutrientLeaching: 18,
  targetPh: 66,
  oxygenation: 78,
  rootStabilization: 88,
  myceliumActivity: 88,
  anastomosisRate: 70,
  decompositionRate: 72,
  fruitingRate: 75,
  wormActivity: 60,
  pollinatorDensity: 80,
  sunlight: 100,
  growthRate: 68,
  branchingBias: 60,
  phototropism: 65,
  seedDispersal: 38,
  litterShedding: 35,
};

export const PRESET_PARAMS: Record<PresetId, SimParams> = {
  basin: DEFAULT_PARAMS,
  terrace: DEFAULT_PARAMS,
  barren: DEFAULT_PARAMS,
  oldgrowth: DEFAULT_PARAMS,
  floodplain: FLOODPLAIN_PARAMS,
  empty: EMPTY_WORLD_PARAMS,
};

/** Fresh copy of a preset's default parameters. */
export function presetParams(preset: PresetId): SimParams {
  return { ...PRESET_PARAMS[preset] };
}

export interface RainDrop {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  water: number;
}

export interface SplashParticle {
  /** Water carried by an eroded/depositing particle, in budget units. */
  water?: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  kind: 'water' | 'sediment' | 'litter' | 'petal';
  color: string;
  material?: Material;
  organic?: number;
  /** Legacy combined mineral load (pre-tranche-7 snapshots); split
   * into mineralN/mineralP at the documented 72:28 ratio on restore. */
  mineral?: number;
  mineralN?: number;
  mineralP?: number;
}

export interface SporeParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  kind: 'fungal' | 'seed';
  species?: PlantSpecies;
}

export interface HyphaNode {
  id: number;
  x: number;
  y: number;
  parentId: number | null;
  depth: number;
  thickness: number;
  age: number;
  energy: number;
  isTip: boolean;
  angle: number;
  colonyId: number;
  phase: HyphaPhase;
  dockedPlantId: number | null;
  anastomosisTargetId: number | null;
  /** Sim time the segment was created. */
  bornAt?: number;
  /** Branch order: 0 = main axis/cord, higher = finer laterals.
   * Drives diameter taper and renderer detail. */
  order?: number;
  /** Segment length in cells (parent endpoint to this node). */
  segLength?: number;
  /** Tip extension progress 0..1, advanced in the model at a bounded
   * tip speed. Children only spawn from (nearly) fully extended tips,
   * so a new section never appears floating beyond its parent's drawn
   * tip. Undefined in old snapshots = fully grown. */
  growProgress?: number;
  /** Perpendicular curvature offset for drawing (meander), in cells. */
  bend?: number;
}

/** Render-only fading ghost of a regressed/severed hypha segment. */
export interface HyphaGhost {
  x1: number; y1: number; x2: number; y2: number;
  hue: number;
  thickness: number;
  startedAt: number;
  expiresAt: number;
}

export interface HyphaPulse {
  fromNodeId: number;
  toNodeId: number;
  t: number;
  speed: number;
  kind: 'nutrient' | 'carbon';
}

/**
 * One fungal genet (genetic individual / colony). The hyphal nodes carry
 * the geometry; the genet carries the economy: structural biomass in its
 * hyphae plus mobile reserve carbon and transported nutrient/water pools.
 * All pools are included in the closed budget storage, so every trade,
 * maintenance payment, growth cost and regression return must move mass
 * between tracked pools or be recorded as an external flux.
 */
export interface FungalGenet {
  id: number;
  /** Subtle renderer hue distinguishing this genet's territory. */
  hue: number;
  /** 0..1: how effectively it captures decomposition carbon/nutrients. */
  saprotrophy: number;
  /** 0..1: source-sink transport efficiency (higher = cheaper delivery). */
  tradeEfficiency: number;
  /** Soil moisture (0..1) at which this genet forages/grows best. */
  moistureOptimum: number;
  /** 0..1: boundary competitiveness against rival genets. */
  aggressiveness: number;
  /** Soil pH this genet forages/grows best at (fungi are acid-tolerant). */
  phOptimum: number;
  /** Lifecycle: dormant spore -> germinating -> established network.
   * Presets and the spore brush start genets as spores with no hyphae;
   * germination needs suitable moisture/organic/host conditions. A
   * fully regressed network returns to 'dormant' (spore bank). */
  stage: 'spore' | 'germinating' | 'established' | 'dormant';
  /** Where the founding spore landed (soil cell coordinates). */
  sporeX: number;
  sporeY: number;
  /** 0..1 germination progress toward founding hyphae. */
  germination: number;
  age: number;
  /** Mobile carbon reserve available for maintenance/growth/fruiting. */
  reserveCarbon: number;
  /** Nitrogen captured from soil/decomposition, awaiting delivery. */
  nitrogenPool: number;
  /** Phosphorus captured (mined) from soil, awaiting delivery. */
  phosphorusPool: number;
  /** Water absorbed from wet soil, awaiting delivery to dry roots. */
  waterPool: number;
  /** Structural carbon in living hyphae (maintained with node count). */
  biomass: number;
  /** 0..1 accumulated starvation when maintenance cannot be paid. */
  starvation: number;
  // Cumulative trade/economy totals for diagnostics.
  carbonReceived: number;
  carbonSubsidised: number;
  nitrogenDelivered: number;
  phosphorusDelivered: number;
  waterDelivered: number;
  saprotrophicCarbon: number;
  maintenancePaid: number;
  hyphaeGrown: number;
  hyphaeRegressed: number;
  mushroomsFruited: number;
  // Last economy-tick census (diagnostics; recomputed, not authoritative).
  nodeCount: number;
  tipCount: number;
  dockedLinks: number;
  linkedPlants: number;
}

export interface Mushroom {
  id: number;
  x: number;
  y: number;
  colonyId: number;
  age: number;
  maturity: number;
  targetHeight: number;
  capRadius: number;
  lean: number;
  hueShift: number;
  variant: MushroomVariant;
  sporesReleased: number;
  attachedTreeId?: number;
  attachedSide?: number;
}

export interface PlantNode {
  id: number;
  x: number;
  y: number;
  parentId: number | null;
  depth: number;
  angle: number;
  length: number;
  targetLength: number;
  thickness: number;
  age: number;
  isTip: boolean;
  isLeader: boolean;
  kind:
    | 'stem'
    | 'branch'
    | 'twig'
    | 'weeping'
    | 'whorl'
    | 'frond'
    | 'flowerStem'
    | 'mossStalk'
    | 'vineSeg'
    | 'grassBlade'
    | 'petiole'
    | 'anubiasLeaf';
  hasLeaf: boolean;
  leafSide: number;
  leafSize: number;
  leafGrowth: number;
  leafAngle: number;
  leafPhase: number;
  hasFlower: boolean;
  flowerGrowth: number;
  flowerHue: number;
  flowerPetals: number;
  hasBerry?: boolean;
  senescence: number;
  seedDropped: boolean;
  depthFactor: number;
}

export interface RootNode {
  id: number;
  x: number;
  y: number;
  parentId: number | null;
  depth: number;
  angle: number;
  thickness: number;
  isTip: boolean;
  age: number;
  mycorrhizal: boolean;
  /** Branch order: 0 = structural axis, higher = finer laterals/rootlets. */
  order?: number;
  /** Segment length in cells. */
  segLength?: number;
  /** Tip extension progress 0..1 (model-advanced, bounded tip speed). */
  growProgress?: number;
  bornAt?: number;
}

export interface Plant {
  id: number;
  species: PlantSpecies;
  stage: GrowthStage;
  baseX: number;
  baseY: number;
  scale: number;        // individual height/vigor multiplier (0.72 .. 1.38)
  age: number;
  health: number;
  energy: number;
  /** Stored water in budget units (1 = one saturated soil cell). */
  waterBuffer: number;
  /** Stored nitrogen/phosphorus in budget units, not yet in tissue. */
  nitrogenBuffer: number;
  phosphorusBuffer: number;
  /** Living carbon biomass in budget units. */
  biomass: number;
  /** N/P already incorporated into tissue, returned on litterfall/death. */
  nitrogenStore: number;
  phosphorusStore: number;
  /** Species lifespan in sim-seconds; senescence ramps up near it. */
  lifespan: number;
  /** Current combined stress, 0 (none) .. 1 (lethal if sustained). */
  stress: number;
  stressWater: number;
  /** Waterlogging/anoxia stress from sustained root-zone saturation. */
  stressWaterlogging: number;
  stressNutrient: number;
  /** pH stress from root-zone pH away from the species optimum. */
  stressPh: number;
  /** Mean root-zone soil pH at last plant tick (derived). */
  rootPh: number;
  /** Which nutrient currently Liebig-limits this plant (derived). */
  limitingNutrient: 'nitrogen' | 'phosphorus' | 'balanced';
  stressLight: number;
  stressAge: number;
  /** Cumulative stress exposure by cause, used to attribute death. */
  stressExposure: { drought: number; waterlogging: number; starvation: number; senescence: number; shade: number; ph: number; burial: number };
  /** Sustained burial time (sim-seconds), drives adventitious roots. */
  burialTimer?: number;
  /** Current burial depth of the root crown below surface (derived). */
  burialDepth?: number;
  /** Absolute light intercepted at this plant's leaves last light tick
   * (~0..1.12, fraction-of-full-sun scale; derived, recomputed). */
  interceptedLight: number;
  /** Canopy height above the base in cells (derived, recomputed). */
  canopyHeight: number;
  mycorrhizalLinks: number;
  /** Current nutrient-buffer target, scaled by size/canopy demand. */
  nutrientTarget: number;
  /** 0..1 earned fungal support from recent trade/network vigour. */
  fungalSupport: number;
  fungalCarbonPaid: number;
  fungalCarbonReceived: number;
  fungalNitrogenReceived: number;
  fungalPhosphorusReceived: number;
  fungalWaterReceived: number;
  maturity: number;
  maxNodes: number;
  foliageHue: number;
  flowerHue: number;
  swayOffset: number;
  litterTimer: number;
  cloneTimer: number;
  colonyId?: number;
  motherId?: number;
  motherX?: number;
  motherY?: number;
  climbTreeId?: number; // for vines latching onto nearby trunks!
  nodes: PlantNode[];
  roots: RootNode[];
  nextNodeId: number;
  nextRootId: number;
}

export type WormSpecies = 'nightcrawler' | 'red_wiggler' | 'pot_worm';

export type WormStage = 'Juvenile' | 'Adult' | 'Clitellate' | 'Mating';

export interface Earthworm {
  id: number;
  species: WormSpecies;
  stage: WormStage;
  segments: Array<{ x: number; y: number }>;
  segSpacing: number;
  thickness: number;
  angle: number;
  speed: number;
  energy: number;
  age: number;
  reproTimer: number;
  mateId: number | null;
  phase: number;
  targetSurface: boolean;
}

export interface WormCocoon {
  id: number;
  x: number;
  y: number;
  species: WormSpecies;
  incubation: number;
  duration: number;
}

export interface Flatworm {
  id: number;
  segments: Array<{ x: number; y: number }>;
  angle: number;
  speed: number;
  energy: number;
  phase: number;
  huntTargetId: number | null;
  hue: number;
}

export interface Springtail {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
  size: number;
}

export interface Snail {
  id: number;
  x: number;
  y: number;
  dir: number;
  speed: number;
  shellHue: number;
  shellBands: boolean;
  phase: number;
  energy: number;
  retracted: number;
}

export interface Slug {
  id: number;
  x: number;
  y: number;
  dir: number;
  speed: number;
  hue: number;
  size: number;
  phase: number;
  energy: number;
}

export type ArthropodKind =
  | 'cockroach'
  | 'woodlouse'
  | 'termite'
  | 'millipede'
  | 'centipede'
  | 'ground_beetle'
  | 'spider';

export interface Arthropod {
  id: number;
  kind: ArthropodKind;
  x: number;
  y: number;
  dir: number;
  speed: number;
  energy: number;
  phase: number;
  size: number;
  rolled: number;       // > 0 when woodlouse/millipede curls defensively
  role?: 'worker' | 'soldier'; // for termites
  underground?: boolean;
  targetX?: number;
  targetY?: number;
  huntCooldown: number;
  hue: number;
}

export type MammalKind = 'mole' | 'wombat' | 'quoll';

export interface Mammal {
  id: number;
  kind: MammalKind;
  x: number;
  y: number;
  dir: number;
  speed: number;
  energy: number;
  age: number;
  state: 'forage' | 'dig' | 'rest' | 'hunt' | 'flee';
  burrowX: number;
  burrowY: number;
  stateTimer: number;
  scatTimer: number;
  phase: number;
  angle: number;
}

export interface WombatScat {
  id: number;
  x: number;
  y: number;
  age: number;
}

export interface Frog {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  dir: number;
  energy: number;
  hopTimer: number;
  tongueTimer: number;
  tongueX: number;
  tongueY: number;
  phase: number;
  inWater: boolean;
}

export interface Robin {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  dir: number;
  state: 'hop' | 'fly' | 'peck' | 'perch';
  stateTimer: number;
  targetX: number;
  targetY: number;
  energy: number;
  wingPhase: number;
  hue: number;
}

export type FaunaCategory = 'Soil' | 'Bugs' | 'Mammals' | 'Predators';

export type FaunaBrushId =
  | 'nightcrawler'
  | 'red_wiggler'
  | 'pot_worm'
  | 'flatworm'
  | 'slug'
  | 'snail'
  | 'cockroach'
  | 'woodlouse'
  | 'termite'
  | 'millipede'
  | 'centipede'
  | 'ground_beetle'
  | 'spider'
  | 'mole'
  | 'wombat'
  | 'frog'
  | 'robin'
  | 'quoll';

export interface FaunaInfo {
  id: FaunaBrushId;
  label: string;
  category: FaunaCategory;
  note: string;
}

export const FAUNA_CATALOG: FaunaInfo[] = [
  { id: 'nightcrawler', label: 'Nightcrawler', category: 'Soil', note: 'Deep burrowing worm with mating & cocoons' },
  { id: 'red_wiggler', label: 'Red Wiggler', category: 'Soil', note: 'Humus & litter worm with reproduction cycle' },
  { id: 'pot_worm', label: 'Pot Worm', category: 'Soil', note: 'Tiny translucent shallow-soil worm' },
  { id: 'slug', label: 'Slug', category: 'Soil', note: 'Grazes damp litter & moss' },
  { id: 'snail', label: 'Snail', category: 'Soil', note: 'Banded-shell grazer' },
  { id: 'cockroach', label: 'Cockroach', category: 'Bugs', note: 'Fast litter detritivore' },
  { id: 'woodlouse', label: 'Woodlouse', category: 'Bugs', note: 'Rolls into a ball when startled' },
  { id: 'termite', label: 'Termite', category: 'Bugs', note: 'Colonial underground chamber builder' },
  { id: 'millipede', label: 'Millipede', category: 'Bugs', note: 'Segmented detritivore that coils up' },
  { id: 'mole', label: 'Mole', category: 'Mammals', note: 'Digs subsoil tunnels & hunts worms/bugs' },
  { id: 'wombat', label: 'Wombat', category: 'Mammals', note: 'Digs wide bank burrows & drops cubic scats' },
  { id: 'flatworm', label: 'Flatworm', category: 'Predators', note: 'Rare hammerhead predator of worms & slugs' },
  { id: 'centipede', label: 'Centipede', category: 'Predators', note: 'Hunts termites, roaches, woodlice & pot worms' },
  { id: 'ground_beetle', label: 'Ground Beetle', category: 'Predators', note: 'Hunts slugs, snails, roaches & cocoons' },
  { id: 'spider', label: 'Wolf Spider', category: 'Predators', note: 'Hunts springtails, roaches, termites & centipedes' },
  { id: 'frog', label: 'Marsh Frog', category: 'Predators', note: 'Hunts bugs, slugs, worms & striders' },
  { id: 'robin', label: 'Robin', category: 'Predators', note: 'Hunts worms, mollusks, bugs & millipedes' },
  { id: 'quoll', label: 'Quoll', category: 'Predators', note: 'Apex predator of moles, frogs, robins & bugs' },
];

export interface PondCritter {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
  kind: 'tadpole' | 'strider';
}

export interface Pollinator {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  kind: 'bee' | 'butterfly';
  targetPlantId: number | null;
  targetX: number;
  targetY: number;
  pollenCarry: number;
  wingPhase: number;
  hue: number;
  restTimer: number;
}

export interface ProbeReading {
  gx: number;
  gy: number;
  depthCm: number;
  material: Material;
  materialLabel: string;
  moisture: number;
  organic: number;
  nitrogen: number;
  phosphorus: number;
  compaction: number;
  mycelium: number;
  ph: number;
  oxygen: number;
  burrow: number;
  /** Light arriving at the probed cell, % of full sun. */
  light: number;
}

export type DeathCause = 'drought' | 'waterlogging' | 'starvation' | 'senescence' | 'shade' | 'ph' | 'burial';

/** Resources tracked by the closed-budget ledger. Biomass is the living
 * plant-carbon subset of the carbon budget, tracked as its own sub-ledger. */
export type BudgetResource = 'water' | 'carbon' | 'nitrogen' | 'phosphorus' | 'biomass';

export interface ResourceBudgetMetrics {
  /** Storage when the world was created/restored (budget units). */
  initial: number;
  /** Current storage, recomputed from the world state. */
  storage: number;
  /** Cumulative inputs from outside the tracked pools. */
  input: number;
  /** Cumulative outputs to outside the tracked pools. */
  output: number;
  /** storage - (initial + input - output); ~0 if the budget closes. */
  closureError: number;
  /** |closureError| relative to throughput (initial + input + output). */
  closureRelative: number;
}

/** Serialisable ledger state persisted in snapshots. */
export interface BudgetLedgerState {
  initial: Record<BudgetResource, number>;
  inputs: Record<BudgetResource, number>;
  outputs: Record<BudgetResource, number>;
  fluxes: Record<string, number>;
  plantDeathsByCause: Record<DeathCause, number>;
}

export interface SimMetrics {
  elapsedYears: number;
  elapsedDays: number;
  season: Season;
  plantCount: number;
  treeCount: number;
  aquaticCount: number;
  groundCount: number;
  speciesCounts: Record<PlantSpecies, number>;
  hyphaCount: number;
  mycorrhizalLinks: number;
  mushroomCount: number;
  /** Established fungal genets (nodeCount > 0) and aggregate pools. */
  genetCount: number;
  /** Genets still in spore/germinating/dormant stage (no network yet). */
  sporeCount: number;
  /** Mean ground light under the canopy, fraction of incoming (1=open). */
  avgGroundLight: number;
  /** Incoming light at canopy top, fraction-of-full-sun scale. */
  incomingLight: number;
  fungalBiomass: number;
  fungalReserve: number;
  fungalNitrogenPool: number;
  fungalPhosphorusPool: number;
  fungalWaterPool: number;
  /** Per-genet diagnostics, largest structural biomass first. */
  genets: FungalGenet[];
  wormCount: number;
  wormSpeciesCounts: Record<WormSpecies, number>;
  cocoonCount: number;
  flatwormCount: number;
  springtailCount: number;
  slugCount: number;
  snailCount: number;
  arthropodCounts: Record<ArthropodKind, number>;
  mammalCounts: Record<MammalKind, number>;
  frogCount: number;
  robinCount: number;
  pondCount: number;
  pollinatorCount: number;
  avgMoisture: number;
  avgOrganic: number;
  avgNitrogen: number;
  avgPhosphorus: number;
  avgPh: number;
  /** Plants currently Liebig-limited by N / by P. */
  nitrogenLimitedPlants: number;
  phosphorusLimitedPlants: number;
  surfaceWaterVol: number;
  /** Mean surface-water depth per column, in cells. */
  floodDepth: number;
  /** Periodic flood state ('none' outside the floodplain preset). */
  floodPhase: 'none' | 'low' | 'rising' | 'flooded' | 'receding';
  sedimentAccrued: number;
  ecosystemPhase: 'Bare Mineral' | 'Colonizing' | 'Developing' | 'Symbiotic' | 'Climax Canopy';
  /** Closed resource budgets: storage, cumulative in/out and closure error. */
  budgets: Record<BudgetResource, ResourceBudgetMetrics>;
  /** Named cumulative fluxes, e.g. "water.rain", "carbon.decomposition". */
  budgetFluxes: Record<string, number>;
  plantDeaths: number;
  plantDeathsByCause: Record<DeathCause, number>;
  /** Mean health of living plants, 0..1 (1 when there are no plants). */
  avgPlantHealth: number;
  totalBiomass: number;
}

export interface PresetMeta {
  id: PresetId;
  label: string;
  summary: string;
}

export const PRESETS: PresetMeta[] = [
  {
    id: 'basin',
    label: 'Watershed Basin',
    summary: 'Expansive twin-bank valley with pond, anubias, water lilies, oaks, pines, willows, and deep hyphae.',
  },
  {
    id: 'terrace',
    label: 'Mineral Terraces',
    summary: 'Stepped canyon ledges showcasing alluvial fan deposition, cascading runoff, and creeping vines.',
  },
  {
    id: 'barren',
    label: 'Fresh Bedrock',
    summary: 'Vast exposed slate awaiting rainfall, sediment buildup, pioneer moss, and succession.',
  },
  {
    id: 'oldgrowth',
    label: 'Old Growth',
    summary: 'Deep humus forest with towering varied canopies, shelf fungi, dense mycorrhizae, and rich pond life.',
  },
  {
    id: 'floodplain',
    label: 'Flat Fertile Flooding',
    summary: 'Dead-flat floodplain demo: a thin rich topsoil under constant sun and rain, regular sheet-flood events, and a mixed forest of every tree type with reeds, fungi and floodplain fauna.',
  },
  {
    id: 'empty',
    label: 'Empty World',
    summary: 'Clean blank bedrock slate with no soil, water, flora, fungi, or fauna—build everything from scratch.',
  },
];

/**
 * World geometry (tranche 8): the physical world is WORLD_W x WORLD_H
 * world units (unchanged since tranche 1, so every entity coordinate,
 * length, speed and radius in the codebase is in world units), while
 * the cellular substrate grid is GRID_W x GRID_H cells of CELL_SIZE
 * world units each — 640x680 cells of 0.5x0.5 units, double the
 * tranche-7 resolution in each axis at the same physical size.
 *
 * Budget units are preserved from earlier tranches: 1 unit of a soil
 * resource = concentration 1.0 over 1 square world unit, so a cell at
 * concentration c holds c * CELL_AREA budget units, and surface water
 * of depth d in one column holds d * COLUMN_WIDTH units. Field values
 * stay concentrations (0..1 thresholds unchanged); every flux that
 * touches a field converts mass <-> concentration through CELL_AREA.
 */
export const WORLD_W = 320;
export const WORLD_H = 340;
export const CELLS_PER_UNIT = 2;
export const GRID_W = WORLD_W * CELLS_PER_UNIT; // 640 columns
export const GRID_H = WORLD_H * CELLS_PER_UNIT; // 680 rows
export const CELL_SIZE = 1 / CELLS_PER_UNIT; // 0.5 world units
export const CELL_AREA = CELL_SIZE * CELL_SIZE; // 0.25 sq units
export const COLUMN_WIDTH = CELL_SIZE; // 0.5 world units
