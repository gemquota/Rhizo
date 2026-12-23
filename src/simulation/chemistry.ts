/**
 * Soil chemistry (tranche 7): pH coupling and the nitrogen/phosphorus
 * split.
 *
 * Before this tranche pH was decorative (a 300 sim-second sweep showed
 * targetPh 4.0 vs 8.5 producing bit-identical ecology — the field only
 * fed the view layer and probe) and "nutrients" were a single pool, so
 * limitation could never switch. Now:
 *
 * - The legacy nutrient unit splits into nitrogen (mobile, leaches and
 *   drains with soil water, replenished by decomposition, fauna
 *   mineralisation, flood silt, sediment and a small rain deposition)
 *   and phosphorus (sorbed, barely leaches, replenished mainly by
 *   mineral weathering of clay/sand plus decomposition). Tissue demand
 *   is N:P = 72:28 of the old nutrient unit, which is also the ratio
 *   old snapshots/particles are split at on migration, so default
 *   dynamics stay close to the tranche-6 calibration.
 * - Growth is Liebig-limited by whichever of N/P is scarcer relative
 *   to its buffer target; each plant records its limiting nutrient.
 * - Species have pH optima/tolerances: root-zone pH away from the
 *   optimum cuts uptake efficiency and growth and builds pH stress
 *   (its own death cause). Acidophiles (pine, moss, fern) and
 *   calcicoles (agave, aspen, grass) sort compositionally as targetPh
 *   moves. Phosphorus availability peaks near pH 6.5 and falls off in
 *   both acid (Fe/Al fixation) and alkaline (Ca fixation) soil;
 *   nitrogen availability is milder. Decomposition (bacterial) peaks
 *   near neutral while fungi are acid-tolerant, so acid soil shifts
 *   decomposition toward the mycelium.
 */
import { clamp, SPECIES_TRAITS } from './constants';
import type { PlantSpecies } from './types';

/** Share of the legacy nutrient unit that is nitrogen (rest is P). */
export const NITROGEN_SHARE = 0.72;
export const PHOSPHORUS_SHARE = 1 - NITROGEN_SHARE;

/**
 * Species pH response, 0..1: Gaussian around the species optimum with
 * the species tolerance as width. 1 at the optimum; a calcicole in
 * acid soil (or vice versa) falls toward 0.
 */
export function phResponse(species: PlantSpecies, ph: number): number {
  const traits = SPECIES_TRAITS[species];
  const z = (ph - traits.phOptimum) / (traits.phTolerance * 1.5); // calibrated: default soils sit near most optima
  return Math.exp(-z * z);
}

/** pH stress 0..1 from the response curve (stress ramps below ~0.42). */
export function phStress(species: PlantSpecies, ph: number): number {
  return clamp((0.42 - phResponse(species, ph)) / 0.42, 0, 1);
}

/**
 * Plant-available fraction of soil phosphorus at a pH: peak near 6.5,
 * strongly fixed in acid soil, moderately fixed when alkaline.
 */
export function phosphorusAvailability(ph: number): number {
  const d = ph - 6.5;
  const loss = d < 0 ? 0.16 * d * d : 0.11 * d * d;
  return clamp(1 - loss, 0.12, 1);
}

/** Plant-available fraction of soil nitrogen at a pH (mild optimum). */
export function nitrogenAvailability(ph: number): number {
  const d = ph - 6.7;
  return clamp(1 - 0.045 * d * d, 0.45, 1);
}

/**
 * Bacterial decomposition rate factor vs pH: optimum near neutral,
 * roughly halved in strongly acid soil. The fungal (mycorrhizal /
 * saprotrophic) share uses fungalPhResponse instead, so acid soil
 * shifts decomposition toward fungi.
 */
export function decompositionPhFactor(ph: number): number {
  const z = (ph - 6.8) / 1.7;
  return 0.45 + 0.55 * Math.exp(-z * z);
}

/** Fungal activity response: genets are acid-tolerant, optimum ~5.6. */
export function fungalPhResponse(ph: number, optimum = 5.6): number {
  const z = (ph - optimum) / 1.9;
  return 0.3 + 0.7 * Math.exp(-z * z);
}

export type LimitingNutrient = 'nitrogen' | 'phosphorus' | 'balanced';

/**
 * Liebig limitation from buffer fill ratios: the scarcer nutrient
 * relative to its target limits; within 12% counts as balanced.
 */
export function limitingNutrient(nitrogenFill: number, phosphorusFill: number): LimitingNutrient {
  if (nitrogenFill < phosphorusFill * 0.88) return 'nitrogen';
  if (phosphorusFill < nitrogenFill * 0.88) return 'phosphorus';
  return 'balanced';
}

/**
 * Species tissue N share of the nutrient unit (rest is P). Fast,
 * leafy species are N-hungry; slow stress-tolerators (moss, agave,
 * pine) run P-heavy tissue. Because demand ratios differ by species,
 * the same soil can N-limit grass while P-limiting moss, and a
 * treatment that moves the soil N:P ratio (drainage/leaching strips
 * N, weathering adds P, acid soil fixes P) switches which group is
 * limited — the Liebig switch is compositional, not just global.
 */
export const SPECIES_NITROGEN_SHARE: Record<PlantSpecies, number> = {
  oak: 0.70, birch: 0.76, pine: 0.66, willow: 0.74, aspen: 0.72,
  shrub: 0.71, bush: 0.73, grass: 0.78, fern: 0.68, wildflower: 0.75,
  vine: 0.72, agave: 0.64, reed: 0.74, anubias: 0.70, lily: 0.71,
  moss: 0.62,
};
