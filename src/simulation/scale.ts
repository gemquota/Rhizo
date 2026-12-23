import type { PlantSpecies } from './types';

/**
 * Central entity scale calibration.
 *
 * The world is 320 x 340 units (640 x 680 half-unit cells since tranche 8). Entities used to be drawn and simulated
 * quite large relative to that grid, so canopies, mammals and even insects
 * crowded the cross-section. These factors shrink everything in general while
 * keeping a believable size hierarchy:
 *
 *   trees > shrubs/understory > reeds/ferns > grass/moss/flowers
 *   wombat/quoll > mole > robin/frog > slugs/snails > arthropods > microfauna
 *
 * Factors multiply the previous sizes. Simulation geometry (segment lengths,
 * thickness, spacing, reach) and renderer drawing both use them, so entities
 * do not merely look smaller while behaving huge. Tiny fauna keep minimum
 * readable stroke/dot sizes in the renderers.
 *
 * Tranche 2 adjustments: worms are much smaller (0.72 -> 0.46) and far more
 * numerous, while trees are larger (0.72 -> 0.88) with many more nodes and a
 * longer growth period, so mature canopies dominate the cross-section again
 * without routinely clipping its top.
 */
export const SCALE = {
  /** Trees: still the largest organisms, but with breathing room. */
  tree: 0.88,
  /** Shrubs, berry bushes, vines, agave. */
  understory: 0.62,
  /** Ferns and wildflowers. */
  herb: 0.58,
  /** Grass and moss ground cover. */
  ground: 0.55,
  /** Reeds, anubias, water lilies. */
  aquatic: 0.62,
  /** Root segment length/thickness relative to before. */
  root: 0.92,
  /** Mushroom height and cap radius. */
  mushroom: 0.68,
  /** Hypha thickness (lengths are network geometry, kept for coverage). */
  hypha: 0.8,
  /** Mole, wombat, quoll bodies and burrows. */
  mammal: 0.62,
  /** Robin and frog. */
  birdFrog: 0.65,
  /** Cockroach, woodlouse, termite, millipede, centipede, beetle, spider. */
  arthropod: 0.3, // tranche 7: insects/arthropods halved (was 0.6)
  /** Slugs, snails. */
  mollusk: 0.65,
  /** Hammerhead flatworms: quarter of the old mollusk scale (tranche 8). */
  flatworm: 0.1625,
  /** Earthworm segment spacing and thickness. */
  worm: 0.23, // tranche 7: worms halved (was 0.46)
  /** Springtails, pond critters, pollinators. */
  microfauna: 0.35, // tranche 7: springtails/pollinators/pond critters halved (was 0.7)
  /** Rain streaks. */
  rain: 0.8,
  /** Splash, sediment, litter, petal and spore particles. */
  particle: 0.75,
  /** Brush/cursor ring visuals (not the brush effect radius). */
  cursor: 0.8,
} as const;

const TREE_SPECIES: ReadonlySet<PlantSpecies> = new Set(['oak', 'birch', 'pine', 'willow', 'aspen']);
const UNDERSTORY_SPECIES: ReadonlySet<PlantSpecies> = new Set(['shrub', 'bush', 'vine', 'agave']);
const AQUATIC_SPECIES: ReadonlySet<PlantSpecies> = new Set(['reed', 'anubias', 'lily']);
const GROUND_SPECIES: ReadonlySet<PlantSpecies> = new Set(['grass', 'moss']);

/** Overall size factor for a plant species, applied to its `scale`. */
export function plantScaleFor(species: PlantSpecies): number {
  if (TREE_SPECIES.has(species)) return SCALE.tree;
  if (UNDERSTORY_SPECIES.has(species)) return SCALE.understory;
  if (AQUATIC_SPECIES.has(species)) return SCALE.aquatic;
  if (GROUND_SPECIES.has(species)) return SCALE.ground;
  return SCALE.herb; // fern, wildflower
}
