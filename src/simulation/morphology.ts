/**
 * Tree developmental morphology (tranche 8 overhaul).
 *
 * Data-driven per-species profiles: node counts to adult, branch
 * arrangement/angle/droop, leaf shape/size, bark colours and root
 * architecture. Development is staged — seedling (green stem, at
 * least two leaves from emergence, 1-4 trunk nodes) -> sapling
 * (lighter-than-adult bark, small leaves) -> adult (only after the
 * species' node count, full leaf size, darkened adult bark). Leaves
 * unfurl from dots and their maximum size scales with tree size.
 * Individual variation is a deterministic hash of plant id, bounded
 * within the species ranges, so snapshots reproduce it exactly.
 */
import type { Plant, PlantSpecies } from './types';

export type TreeStage = 'seedling' | 'sapling' | 'adult';
export type LeafShape = 'lobed' | 'triangular' | 'lanceolate' | 'round' | 'needle';

export interface TreeMorphology {
  /** Trunk nodes required before adult stage: [min, max] within 2-8. */
  adultNodes: [number, number];
  /** Seedling stage trunk-node ceiling (1-4). */
  seedlingNodes: number;
  arrangement: 'opposite' | 'alternate' | 'whorled';
  /** Branch angle from trunk axis, radians. */
  branchAngle: number;
  /** Branch length relative to internode. */
  branchLengthRatio: number;
  /** Left/right branch length asymmetry 0..1. */
  asymmetry: number;
  /** Downward droop added to branch angle as it extends. */
  droop: number;
  leafShape: LeafShape;
  /** Adult leaf max size (world units at scale 1). */
  leafMaxSize: number;
  leafAspect: number;
  petiole: number;
  leafHue: number;
  /** Adult bark HSL. Sapling bark is a lightened version. */
  bark: { h: number; s: number; l: number };
  barkTexture: 'fissured' | 'pale-lenticel' | 'plated' | 'smooth-pale';
  root: {
    architecture: string;
    /** Lateral spread / depth ratio. */
    spreadDepthRatio: number;
    primaryFactor: number;
    branchDensity: number;
    hairDensity: number;
    hue: number;
  };
}

export const TREE_MORPHOLOGY: Partial<Record<PlantSpecies, TreeMorphology>> = {
  oak: {
    adultNodes: [5, 8], seedlingNodes: 3, arrangement: 'opposite',
    branchAngle: 1.05, branchLengthRatio: 1.25, asymmetry: 0.35, droop: 0.08,
    leafShape: 'lobed', leafMaxSize: 3.9, leafAspect: 0.62, petiole: 0.35, leafHue: 105,
    bark: { h: 26, s: 24, l: 20 }, barkTexture: 'fissured',
    root: { architecture: 'deep taproot + wide laterals', spreadDepthRatio: 1.1, primaryFactor: 1.15, branchDensity: 1.0, hairDensity: 0.8, hue: 32 },
  },
  birch: {
    adultNodes: [4, 6], seedlingNodes: 2, arrangement: 'alternate',
    branchAngle: 0.62, branchLengthRatio: 0.85, asymmetry: 0.5, droop: 0.22,
    leafShape: 'triangular', leafMaxSize: 2.8, leafAspect: 0.78, petiole: 0.5, leafHue: 92,
    bark: { h: 42, s: 12, l: 78 }, barkTexture: 'pale-lenticel',
    root: { architecture: 'shallow fibrous plate', spreadDepthRatio: 2.2, primaryFactor: 1.3, branchDensity: 1.35, hairDensity: 1.4, hue: 38 },
  },
  pine: {
    adultNodes: [6, 8], seedlingNodes: 3, arrangement: 'whorled',
    branchAngle: 1.32, branchLengthRatio: 1.5, asymmetry: 0.12, droop: -0.05,
    leafShape: 'needle', leafMaxSize: 3.1, leafAspect: 0.16, petiole: 0.05, leafHue: 145,
    bark: { h: 18, s: 32, l: 26 }, barkTexture: 'plated',
    root: { architecture: 'deep tap + sinkers', spreadDepthRatio: 0.7, primaryFactor: 0.85, branchDensity: 0.8, hairDensity: 0.6, hue: 24 },
  },
  willow: {
    adultNodes: [4, 7], seedlingNodes: 3, arrangement: 'alternate',
    branchAngle: 0.85, branchLengthRatio: 1.35, asymmetry: 0.45, droop: 0.55,
    leafShape: 'lanceolate', leafMaxSize: 3.6, leafAspect: 0.2, petiole: 0.25, leafHue: 88,
    bark: { h: 30, s: 18, l: 30 }, barkTexture: 'fissured',
    root: { architecture: 'shallow wide wet mat', spreadDepthRatio: 2.8, primaryFactor: 1.45, branchDensity: 1.5, hairDensity: 1.6, hue: 40 },
  },
  aspen: {
    adultNodes: [3, 5], seedlingNodes: 2, arrangement: 'alternate',
    branchAngle: 0.55, branchLengthRatio: 0.8, asymmetry: 0.4, droop: 0.1,
    leafShape: 'round', leafMaxSize: 3.0, leafAspect: 0.92, petiole: 0.7, leafHue: 98,
    bark: { h: 80, s: 14, l: 72 }, barkTexture: 'smooth-pale',
    root: { architecture: 'suckering lateral spread', spreadDepthRatio: 2.4, primaryFactor: 1.25, branchDensity: 1.2, hairDensity: 1.1, hue: 36 },
  },
};

export function isTreeSpecies(species: PlantSpecies): boolean {
  return species in TREE_MORPHOLOGY;
}

/** Deterministic bounded individual variation from plant id. */
export function individualFactor(p: Plant, salt: number): number {
  let h = (p.id * 2654435761 + salt * 40503) >>> 0;
  h ^= h >> 13;
  h = Math.imul(h, 0x5bd1e995) >>> 0;
  return (h % 10000) / 10000;
}

export function adultNodeTarget(p: Plant): number {
  const m = TREE_MORPHOLOGY[p.species];
  if (!m) return 0;
  const [lo, hi] = m.adultNodes;
  return lo + Math.floor(individualFactor(p, 7) * (hi - lo + 1));
}

/** Trunk (leader stem) node count. */
export function trunkNodeCount(p: Plant): number {
  let stems = 0;
  let leaders = 0;
  for (const n of p.nodes) {
    if (n.kind === 'stem') stems++;
    if (n.isLeader) leaders++;
  }
  return Math.max(1, stems, leaders);
}

export function treeStage(p: Plant): TreeStage {
  const m = TREE_MORPHOLOGY[p.species];
  if (!m) return 'adult';
  const nodes = trunkNodeCount(p);
  if (nodes <= m.seedlingNodes && p.maturity < 0.28) return 'seedling';
  if (nodes < adultNodeTarget(p) || p.maturity < 0.55) return 'sapling';
  return 'adult';
}

/** Stage size gate: seedlings/saplings cannot reach adult segment size. */
export function stageSizeFactor(p: Plant): number {
  const stage = treeStage(p);
  return stage === 'seedling' ? 0.42 : stage === 'sapling' ? 0.74 : 1;
}

/**
 * Maximum leaf size for this tree right now: tiny on seedlings,
 * small on saplings, full species size as an adult; grows smoothly
 * with maturity and trunk thickness so existing leaves enlarge as
 * the tree does.
 */
export function leafMaxFor(p: Plant): number {
  const m = TREE_MORPHOLOGY[p.species];
  const base = m ? m.leafMaxSize : 3.0;
  const growth = 0.16 + 0.84 * Math.pow(Math.min(1, p.maturity * 1.25), 0.8);
  return base * p.scale * growth * (0.9 + individualFactor(p, 11) * 0.2);
}

/**
 * Bark colour lifecycle: solid green seedling stem -> lighter
 * sapling bark -> adult bark, darkening gradually. depthFrac 0 at
 * trunk base (oldest/darkest), 1 at the tip (greenest).
 */
export function barkColor(p: Plant, depthFrac: number): string {
  const m = TREE_MORPHOLOGY[p.species];
  if (!m) return `hsl(${p.foliageHue - 8}, 30%, 34%)`;
  const local = Math.min(1, Math.max(0, p.maturity * 1.15 - depthFrac * 0.38));
  const green = { h: 96, s: 42, l: 34 };
  const sapling = { h: m.bark.h, s: Math.max(8, m.bark.s * 0.7), l: Math.min(88, m.bark.l + 26) };
  const adult = m.bark;
  const mix = (a: typeof green, b: typeof green, t: number) => ({
    h: a.h + (b.h - a.h) * t,
    s: a.s + (b.s - a.s) * t,
    l: a.l + (b.l - a.l) * t,
  });
  const c = local < 0.35
    ? mix(green, sapling, local / 0.35)
    : mix(sapling, adult, (local - 0.35) / 0.65);
  return `hsl(${c.h.toFixed(0)}, ${c.s.toFixed(0)}%, ${c.l.toFixed(0)}%)`;
}

/** Bark lightness alone, for monotonic-stage tests. */
export function barkLightness(p: Plant, depthFrac: number): number {
  const m = TREE_MORPHOLOGY[p.species];
  if (!m) return 34;
  const local = Math.min(1, Math.max(0, p.maturity * 1.15 - depthFrac * 0.38));
  const saplingL = Math.min(88, m.bark.l + 26);
  if (local < 0.35) return 34 + (saplingL - 34) * (local / 0.35);
  return saplingL + (m.bark.l - saplingL) * ((local - 0.35) / 0.65);
}
