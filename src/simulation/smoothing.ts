/**
 * Render-only smoothing helpers (tranche 6).
 *
 * The simulation stays deterministic and grid-based; nothing here feeds
 * back into sim state, snapshots or the golden trajectory. These pure
 * functions decide how a discrete sim state is *drawn* between steps:
 *
 * - Hyphae extend gradually: a segment born at `bornAt` (sim seconds)
 *   is drawn at partial length, easing to full length over
 *   HYPHA_GROW_SECONDS of sim time, with the render interpolation
 *   alpha (fraction of the current fixed step already elapsed in wall
 *   time) added so motion is continuous between steps at any speed.
 * - Regressed/severed hyphae leave fading "ghosts" that shrink back
 *   toward their parent instead of vanishing.
 * - Terrain: the surface contour is a slope-aware smoothed profile of
 *   the integer surfaceY columns. Gentle slopes interpolate between
 *   columns; cliffs (large height jumps, e.g. excavation) keep their
 *   sharp edge because neighbour weight collapses across big steps.
 *   A perfectly flat surface (floodplain) stays exactly flat.
 */

/** Sim-seconds for a newborn hypha segment to reach full drawn length. */
export const HYPHA_GROW_SECONDS = 0.9;

/** Fixed sim timestep; render alpha is a fraction of one step. */
const FIXED_DT = 1 / 60;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Smoothstep easing: slow start, fast middle, gentle arrival. */
export function easeInOut(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

/**
 * Drawn-length fraction (0..1, eased) for a hypha segment.
 * `bornAt` undefined (pre-tranche-6 snapshots) means fully grown.
 * `alpha` is the render interpolation fraction within the current
 * fixed step, so the tip moves continuously between sim steps and
 * never lags behind sim state by more than one step.
 */
export function hyphaGrowthProgress(
  bornAt: number | undefined,
  simTime: number,
  alpha: number,
  duration: number = HYPHA_GROW_SECONDS,
): number {
  if (bornAt === undefined || !Number.isFinite(bornAt)) return 1;
  const age = simTime + clamp01(alpha) * FIXED_DT - bornAt;
  if (age >= duration) return 1;
  if (age <= 0) return 0;
  return easeInOut(age / duration);
}

/**
 * Drawn-length fraction from model tip progress (tranche 7): the sim
 * advances growProgress at a bounded tip speed; the renderer adds at
 * most one fixed step of interpolation (alpha) so motion is
 * continuous between steps without ever running ahead of sim state
 * by more than a step. Eased slightly so tips decelerate into place.
 */
export function tipDrawProgress(
  growProgress: number | undefined,
  segLength: number | undefined,
  tipSpeed: number,
  alpha: number,
): number {
  const progress = growProgress === undefined || !Number.isFinite(growProgress) ? 1 : clamp01(growProgress);
  if (progress >= 1) return 1;
  const stepAdvance = (tipSpeed * FIXED_DT) / Math.max(0.5, segLength ?? 2.6);
  return easeInOut(clamp01(progress + clamp01(alpha) * stepAdvance));
}

/**
 * Remaining fraction (1 → 0) of a fading hypha ghost. The renderer
 * draws the ghost shrinking toward its parent with alpha scaled by
 * this value; at 0 it is gone.
 */
export function ghostRemaining(
  startedAt: number,
  expiresAt: number,
  simTime: number,
  alpha: number,
): number {
  const span = expiresAt - startedAt;
  if (span <= 0) return 0;
  const t = (simTime + clamp01(alpha) * FIXED_DT - startedAt) / span;
  return clamp01(1 - t);
}

/**
 * Slope-aware smoothed surface height for one column.
 *
 * Weighted average of the column and its neighbours out to radius 2,
 * where a neighbour's weight decays with the height difference: on a
 * gentle slope neighbours contribute and the contour interpolates; at
 * a cliff the far side contributes ~nothing, so the edge stays sharp.
 * Flat input returns the exact flat value.
 */
export function smoothedSurfaceHeight(surfaceY: ArrayLike<number>, x: number): number {
  const n = surfaceY.length;
  const cx = x < 0 ? 0 : x >= n ? n - 1 : x;
  const centre = surfaceY[cx];
  let weightSum = 1;
  let valueSum = centre;
  // Radius 4 columns = 2 world units (tranche 8 half-unit columns);
  // diff converted from rows to world units for the cliff falloff.
  for (let d = -4; d <= 4; d++) {
    if (d === 0) continue;
    const nx = cx + d;
    if (nx < 0 || nx >= n) continue;
    const diff = Math.abs(surfaceY[nx] - centre) * 0.5;
    // Base falloff by distance, collapsed by cliff height: a 1-unit
    // step still smooths, a 6+ unit cliff essentially does not.
    const ad = Math.abs(d);
    const w = (ad === 1 ? 0.55 : ad === 2 ? 0.4 : ad === 3 ? 0.3 : 0.22) / (1 + diff * diff * 0.55);
    weightSum += w;
    valueSum += surfaceY[nx] * w;
  }
  return valueSum / weightSum;
}

/** Smoothed profile for every column (render contour target). */
export function smoothedSurfaceProfile(surfaceY: ArrayLike<number>): Float32Array {
  const out = new Float32Array(surfaceY.length);
  for (let x = 0; x < surfaceY.length; x++) out[x] = smoothedSurfaceHeight(surfaceY, x);
  return out;
}

/**
 * Advance a displayed surface profile one render frame toward the
 * smoothed target. Small changes (erosion/sediment cell flips) ease
 * over a few frames instead of popping; large changes (preset load,
 * excavation cliff) snap immediately so intentional edges and brush
 * feedback stay exact. Mutates and returns `displayed`.
 */
export function advanceDisplayedSurface(
  displayed: Float32Array,
  target: Float32Array,
  ease = 0.35,
  snapDistance = 3,
): Float32Array {
  const n = Math.min(displayed.length, target.length);
  for (let x = 0; x < n; x++) {
    const diff = target[x] - displayed[x];
    if (Math.abs(diff) > snapDistance || !Number.isFinite(displayed[x])) {
      displayed[x] = target[x];
    } else {
      displayed[x] += diff * ease;
    }
  }
  return displayed;
}
