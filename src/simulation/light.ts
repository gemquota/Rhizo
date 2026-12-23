/**
 * Real canopy light field (tranche 6).
 *
 * Incoming sunlight (sunlight slider, cloud cover, season) enters at the
 * top of the world and is attenuated row by row through stamped leaf
 * area, Beer-Lambert style: light leaving a cell is
 * light entering * exp(-extinction * leafDensity). Sun slant shifts the
 * beam sideways as it descends (more slanted in winter), so a canopy
 * shades the ground beside it, not only directly beneath. Each plant's
 * intercepted light is the leaf-area-weighted mean of the light arriving
 * at its own leaves, so taller plants intercept first and lower leaves
 * are self-shaded — asymmetric competition emerges from geometry rather
 * than a neighbour-score approximation.
 *
 * The field is derived state: recomputed every plant tick from plant
 * geometry + params, never persisted in snapshots, and copied (then
 * recomputed on the next tick) by experiment clones.
 */
import type { TerrariumEngine } from './engine';
import { clamp, SPECIES_TRAITS } from './constants';

/** Leaf-area extinction per unit stamped density. */
const EXTINCTION = 0.62;

/** Season light multiplier / sun slant (world units shifted per
 * world unit down; numerically also columns per half-unit row). */
function seasonLight(simTime: number): { intensity: number; slant: number } {
  const dayOfYear = Math.floor(simTime * 1.8) % 365;
  if (dayOfYear < 91) return { intensity: 0.92, slant: 0.16 }; // Spring
  if (dayOfYear < 182) return { intensity: 1.0, slant: 0.07 }; // Summer
  if (dayOfYear < 273) return { intensity: 0.84, slant: 0.2 }; // Autumn
  return { intensity: 0.64, slant: 0.3 }; // Winter
}

/** Incoming light at the top of the canopy, ~0..1.15. */
export function incomingLight(engine: TerrariumEngine): number {
  const season = seasonLight(engine.simTime);
  return (
    (engine.params.sunlight / 100) *
    (1 - (engine.params.cloudCover / 100) * 0.38) *
    season.intensity *
    1.12
  );
}

/**
 * Saturating photosynthetic light response with a species compensation
 * point. Shade-tolerant species saturate at low light (small half-
 * saturation constant) but gain less at full sun; light-demanders need
 * bright light and keep responding to it. Pure and unit-testable.
 */
export function lightResponse(light: number, shadeTolerance: number): number {
  const tol = clamp(shadeTolerance, 0, 1);
  const compensation = 0.09 * (1 - tol) + 0.012;
  const halfSat = 0.42 - tol * 0.3;
  const effective = Math.max(0, light - compensation);
  const saturating = effective / (effective + halfSat);
  // Normalise so full sun (~1.0) is ~1 for an average species; tolerant
  // species cap slightly lower, demanders slightly higher.
  return clamp(saturating * (1.12 + (0.5 - tol) * 0.22), 0, 1.08);
}

/** Light stress 0..1 for a species receiving `light` (fraction of full sun). */
export function lightStress(light: number, lightNeed: number, shadeTolerance: number): number {
  const effectiveNeed = lightNeed * (1.18 - clamp(shadeTolerance, 0, 1) * 0.62);
  return clamp((effectiveNeed - light) / Math.max(0.08, effectiveNeed), 0, 1);
}

/**
 * Recompute the light field and each plant's intercepted light.
 * Writes engine.lightField (light arriving at each cell),
 * engine.groundLight (per column, fraction of incoming reaching soil),
 * engine.lightByPlant (absolute intercepted light per plant index) and
 * plant.interceptedLight / plant.canopyHeight.
 */
export function updateLightField(engine: TerrariumEngine): void {
  const W = engine.width;
  const H = engine.height;
  const density = engine.canopyDensity;
  const field = engine.lightField;
  density.fill(0);

  // Stamp leaf area. A leaf spreads over a horizontal kernel scaled by
  // leaf size; species leafDensity is the extinction trait (dense oak /
  // willow crowns vs sparse pine needles). Non-leaf photosynthetic
  // nodes (grass blades, fronds, moss stalks) stamp weakly.
  let topRow = H;
  for (const plant of engine.plants) {
    const traits = SPECIES_TRAITS[plant.species];
    let plantTop = plant.baseY;
    for (const node of plant.nodes) {
      if (node.y < plantTop) plantTop = node.y;
      const photosynthetic =
        node.hasLeaf ||
        node.kind === 'grassBlade' ||
        node.kind === 'frond' ||
        node.kind === 'mossStalk' ||
        node.kind === 'anubiasLeaf';
      if (!photosynthetic) continue;
      const cx = Math.round(node.x * 2);
      const cy = Math.round(node.y * 2);
      if (cy < 0 || cy >= H) continue;
      if (cy < topRow) topRow = cy;
      const leafAmount =
        (node.hasLeaf ? node.leafGrowth * node.leafSize : node.length * 0.35) *
        traits.leafDensity *
        (0.35 + plant.health * 0.65);
      if (leafAmount <= 0) continue;
      // Kernel radius in columns (double the tranche-7 cell radius);
      // stamp covers 4 rows with weights 1,1,0.45,0.45. perCell
      // halves via the doubled denominator, so the beam's total
      // Beer-Lambert exponent through a leaf is unchanged.
      const radius = Math.max(2, Math.min(12, Math.round(node.leafSize * 0.85) * 2));
      const perCell = (leafAmount * 0.055) / (radius * 2 + 1);
      for (let dx = -radius; dx <= radius; dx++) {
        const x = cx + dx;
        if (x < 0 || x >= W) continue;
        const falloff = 1 - Math.abs(dx) / (radius + 3.2);
        density[cy * W + x] += perCell * falloff;
        if (cy + 1 < H) density[(cy + 1) * W + x] += perCell * falloff;
        if (cy + 2 < H) density[(cy + 2) * W + x] += perCell * falloff * 0.45;
        if (cy + 3 < H) density[(cy + 3) * W + x] += perCell * falloff * 0.45;
      }
    }
    plant.canopyHeight = Math.max(0, plant.baseY - plantTop);
  }

  const incoming = incomingLight(engine);
  const { slant } = seasonLight(engine.simTime);
  // Sweep top-down. Rows above the highest leaf are uniformly incoming.
  const sweepTop = Math.max(0, Math.min(topRow, H - 1));
  for (let y = 0; y < sweepTop; y++) {
    field.fill(incoming, y * W, y * W + W);
  }
  // Fractional slant: beam arriving at (x, y) left (x - slant, y - 1).
  // Sweep only to the deepest surface row: below ground the arriving
  // light is the column's ground value (filled cheaply after), which
  // is all the light view layer / probe ever read there.
  let deepestSurface = 0;
  for (let x = 0; x < W; x++) if (engine.surfaceY[x] > deepestSurface) deepestSurface = engine.surfaceY[x];
  const sweepBottom = Math.min(H - 1, Math.max(sweepTop, deepestSurface));
  const shift = slant;
  const shiftWhole = Math.floor(shift);
  const shiftFrac = shift - shiftWhole;
  for (let y = sweepTop; y <= sweepBottom; y++) {
    const rowBase = y * W;
    const aboveBase = (y - 1) * W;
    for (let x = 0; x < W; x++) {
      let arriving: number;
      if (y === 0) {
        arriving = incoming;
      } else {
        const srcX = x - shiftWhole;
        const a = srcX >= 0 && srcX < W ? field[aboveBase + srcX] : incoming;
        const b = srcX - 1 >= 0 && srcX - 1 < W ? field[aboveBase + srcX - 1] : incoming;
        // The density in the row above already attenuated `field` there?
        // No: field stores arriving light, so attenuation by the row
        // above's leaves is applied here, once.
        const aboveDensity =
          srcX >= 0 && srcX < W ? density[aboveBase + srcX] : 0;
        const mixed = a * (1 - shiftFrac) + b * shiftFrac;
        arriving = aboveDensity === 0 ? mixed : mixed * Math.exp(-EXTINCTION * aboveDensity);
      }
      field[rowBase + x] = arriving;
    }
  }

  // Ground light per column: light arriving at the soil surface cell,
  // as a fraction of incoming (1 = open sky).
  const invIncoming = incoming > 1e-6 ? 1 / incoming : 0;
  let groundSum = 0;
  for (let x = 0; x < W; x++) {
    const sy = clamp(engine.surfaceY[x], 0, H - 1);
    const frac = clamp(field[sy * W + x] * invIncoming, 0, 1);
    engine.groundLight[x] = frac;
    groundSum += frac;
  }
  engine.avgGroundLight = groundSum / W;
  engine.incomingLightNow = incoming;
  // Below-surface rows take their column's ground arriving light.
  for (let y = sweepBottom + 1; y < H; y++) {
    const rowBase = y * W;
    for (let x = 0; x < W; x++) {
      const sy = clamp(engine.surfaceY[x], 0, H - 1);
      field[rowBase + x] = field[sy * W + x];
    }
  }

  // Per-plant intercepted light: leaf-area-weighted mean arriving light
  // at the plant's own leaves (absolute, ~0..1.12).
  const plants = engine.plants;
  for (let i = 0; i < plants.length; i++) {
    const plant = plants[i];
    let weighted = 0;
    let weightSum = 0;
    for (const node of plant.nodes) {
      const photosynthetic =
        node.hasLeaf ||
        node.kind === 'grassBlade' ||
        node.kind === 'frond' ||
        node.kind === 'mossStalk' ||
        node.kind === 'anubiasLeaf';
      if (!photosynthetic) continue;
      const cx = clamp(Math.round(node.x * 2), 0, W - 1);
      const cy = clamp(Math.round(node.y * 2), 0, H - 1);
      const w = node.hasLeaf ? node.leafGrowth * node.leafSize + 0.05 : node.length * 0.35 + 0.05;
      weighted += field[cy * W + cx] * w;
      weightSum += w;
    }
    const light =
      weightSum > 0
        ? weighted / weightSum
        : field[engine.cellIndexAt(plant.baseX, plant.baseY)];
    plant.interceptedLight = light;
    if (i < engine.lightByPlant.length) engine.lightByPlant[i] = light;
  }
  engine.lightVersion++;
}
