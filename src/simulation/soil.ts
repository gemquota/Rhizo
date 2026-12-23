/**
 * Subsurface hydrology and soil biogeochemistry (decomposition, pH, oxygen).
 *
 * Extracted from engine.ts in tranche 5 (performance/architecture).
 * Functions take the engine as their first argument (the fauna.ts
 * pattern); TerrariumEngine keeps thin delegating methods with the
 * original names/visibility. No behaviour change: bodies are the
 * original method bodies with `this.` rewritten to `engine.`.
 */
import type { TerrariumEngine } from './engine';
import { clamp, SURFACE_PERM, PERCOLATION_PERM, TREE_SPECIES_SET } from './constants';
import { CELL_AREA, COLUMN_WIDTH, Material } from './types';
import { NITROGEN_SHARE, PHOSPHORUS_SHARE, decompositionPhFactor, fungalPhResponse } from './chemistry';

/** Field capacity by Material id: moisture above this is drainable
 * gravitational water. Sand sheds fast, clay holds, litter sponges. */
const FIELD_CAPACITY = [1, 1, 0.62, 0.26, 0.46, 0.55];
/** Drainage permeability by Material id (texture term). */
const DRAIN_PERM = [0, 0, 0.32, 1.0, 0.62, 0.8];

export function updateHydrology(engine: TerrariumEngine, dt: number): void {
  const MAT_AIR = Material.Air, MAT_BEDROCK = Material.Bedrock;
  const W = engine.width;
  const H = engine.height;
  const material = engine.material;
  const moisture = engine.moisture;
  const nitrogen = engine.nitrogen;
  const phosphorus = engine.phosphorus;
  const compaction = engine.compaction;
  const burrowField = engine.burrowField;
  const surfaceY = engine.surfaceY;
  const surfaceWater = engine.surfaceWater;
  const tempMul = 0.4 + (engine.params.temperature / 100) * 1.3;
  const evap = (engine.params.evaporation / 100) * (0.012 + (engine.params.sunlight / 100) * 0.025) * tempMul * dt;
  const infilMul = 0.3 + (engine.params.infiltrationRate / 100) * 1.5;
  const drainRate = Math.pow(engine.params.drainageRate / 100, 1.25) * 0.0065; // /sim-second at full texture
  const leachMul = (engine.params.nutrientLeaching / 100) * 0.25;
  const cloudMul = engine.params.cloudCover > 70 ? 0.55 : 1;
  // Aggregated ledger totals for this tick (recording per cell would be
  // needlessly slow and the totals are what the budget needs).
  let evaporationOut = 0;
  let edgeRunoffOut = 0;
  let drainageOut = 0;
  let drainageNitrogenOut = 0;
  let drainagePhosphorusOut = 0;
  let runoffOut = 0;
  let leachingInternalN = 0;
  let leachingInternalP = 0;

  // 1. Shallow surface water equalization (conserving transfers).
  // Heights in world units (surfaceY is a row index); columns are
  // half as wide as tranche 7, so two extra passes keep the physical
  // diffusion distance per tick comparable.
  for (let pass = 0; pass < 6; pass++) {
    const forward = pass % 2 === 0;
    for (let k = 0; k < W - 1; k++) {
      const x = forward ? k : W - 2 - k;
      const h1 = surfaceY[x] * 0.5 - surfaceWater[x];
      const h2 = surfaceY[x + 1] * 0.5 - surfaceWater[x + 1];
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
        edgeRunoffOut += edgeLoss * COLUMN_WIDTH;
      }
      if (sy < H) {
        const ti = sy * W + x;
        const perm = SURFACE_PERM[material[ti]] * infilMul * (1 + burrowField[ti] * 0.65);
        // Transfer into the top two rows (one world unit of profile,
        // as one tranche-7 cell), limited by surface supply and pore
        // space. absorb is the concentration rise per row; the depth
        // removed is the mass taken / column width.
        const absorb = Math.min(sw, (1 - moisture[ti]) * perm * dt * 2.2, 1 - moisture[ti]);
        moisture[ti] += absorb;
        let absorbedMass = absorb * CELL_AREA;
        if (sy + 1 < H) {
          const ti2 = ti + W;
          if (material[ti2] !== MAT_AIR && material[ti2] !== MAT_BEDROCK) {
            const absorb2 = Math.min(absorb, 1 - moisture[ti2]);
            moisture[ti2] += absorb2;
            absorbedMass += absorb2 * CELL_AREA;
          }
        }
        sw -= absorbedMass / COLUMN_WIDTH;
      }
      // Canopy shade cools the surface: shaded columns evaporate less.
      const shadeMul = 0.35 + 0.65 * engine.groundLight[x];
      const evaporated = Math.min(sw, evap * cloudMul * shadeMul);
      sw -= evaporated;
      evaporationOut += evaporated * COLUMN_WIDTH;
      surfaceWater[x] = sw;
    } else if (sy < H) {
      // Bare soil dries from the top few cells, depth-attenuated and
      // moisture-limited (dry soil evaporates slowly). This root-zone
      // drawdown, together with transpiration, is what makes a no-rain
      // world actually drought-stress its plants; surface evaporation
      // alone only touched the pond.
      // Top 8 rows = top 4 world units, depth factor per row pair.
      for (let dy = 0; dy < 8; dy++) {
        const y = sy + dy;
        if (y >= H) break;
        const ti = y * W + x;
        const mat = material[ti];
        if (mat === MAT_AIR || mat === MAT_BEDROCK) continue;
        const m = moisture[ti];
        if (m <= 0.02) continue;
        const depthFactor = dy < 2 ? 0.55 : dy < 4 ? 0.29 : dy < 6 ? 0.14 : 0.07;
        const soilEvap = Math.min(
          m - 0.02,
          evap * depthFactor * cloudMul * (0.35 + 0.65 * engine.groundLight[x]) * (m / (m + 0.22)),
        );
        moisture[ti] -= soilEvap;
        evaporationOut += soilEvap * CELL_AREA;
      }
    }
  }

  // 3. Staggered subsurface percolation (quarter of the rows per
  // tick; per-visit rates below are doubled vs the tranche-7 stride-2
  // scan so per-unit-time fluxes match at double resolution).
  // No solid cell sits above its column's surfaceY (preset load, snapshot
  // restore and excavate recompute surface heights; erosion/deposition
  // move surfaceY with the cell they remove/add), so rows above the
  // highest surface are all Air and the scan can stop there. The row
  // parity sequence from the bottom is unchanged.
  let dirty = false;
  const stride = 4;
  const offset = engine.hydroRowCursor % stride;
  engine.hydroRowCursor++;
  const topRow = Math.max(148, minSurfaceY);

  for (let y = H - 2 - offset; y >= topRow; y -= stride) {
    const rowBase = y * W;
    const belowBase = rowBase + W;
    for (let x = 0; x < W; x++) {
      const i = rowBase + x;
      const mat = material[i];
      if (mat === MAT_AIR) continue;
      const m = moisture[i];
      if (m < 0.04) continue;

      const bi = belowBase + x;
      const bmat = material[bi];
      if (bmat !== MAT_AIR && bmat !== MAT_BEDROCK && mat !== MAT_BEDROCK) {
        const perm = PERCOLATION_PERM[mat] * infilMul * (1 - compaction[i] * 0.45 + burrowField[i] * 0.6);
        const bm = moisture[bi];
        if (m > bm + 0.02) {
          const move = Math.min((m - bm) * 0.5, perm * dt * 2.8, 1 - bm, m);
          if (move > 0) {
            moisture[i] -= move;
            moisture[bi] += move;
            // Leached nutrients move with the water: nitrogen is
            // mobile, phosphorus is sorbed and barely moves (tranche 7).
            const nMove = Math.min(move * nitrogen[i] * leachMul, nitrogen[i], 1 - nitrogen[bi]);
            if (nMove > 0) {
              nitrogen[i] -= nMove;
              nitrogen[bi] += nMove;
              leachingInternalN += nMove * CELL_AREA;
            }
            const pMove = Math.min(move * phosphorus[i] * leachMul * 0.07, phosphorus[i], 1 - phosphorus[bi]);
            if (pMove > 0) {
              phosphorus[i] -= pMove;
              phosphorus[bi] += pMove;
              leachingInternalP += pMove * CELL_AREA;
            }
            dirty = true;
          }
        } else if (bm > m + 0.12 && m < 0.55) {
          // Capillary rise: a dry root-zone cell wicks a little water up
          // from a much wetter cell below, so deep storage is a slow
          // drought reserve rather than a one-way sink. Deliberately
          // weak — it delays drought, it does not cancel it.
          const rise = Math.min((bm - m - 0.12) * 0.12 * dt, bm * 0.05, 1 - m);
          if (rise > 0) {
            moisture[i] += rise;
            moisture[bi] -= rise;
            dirty = true;
          }
        }
      }
      // Drainage (tranche 7): gravitational water above field capacity
      // percolates out of the profile. Before this, drainage only fired
      // on a bedrock-adjacent cell above 0.65 moisture — a sweep showed
      // drainageRate 0 vs 100 bit-identical. Rate scales with the
      // slider, texture permeability, compaction (sealed soil drains
      // slowly), burrows (macropores drain fast) and depth (surface
      // cells keep their water for roots; deep profile sheds). The
      // outflow carries dissolved nitrogen (leaching coupling) and
      // almost no phosphorus. dt*4: each row is visited every fourth
      // hydrology tick (stride-4 scan), so the per-unit-time fractional
      // drainage rate matches tranche 7.
      if (drainRate > 0 && mat !== MAT_BEDROCK) {
        const depth = y - surfaceY[x];
        const excess = moisture[i] - FIELD_CAPACITY[mat];
        if (depth >= 6 && excess > 0) {
          const depthFactor = Math.min(1, 0.35 + depth / 52);
          const k = drainRate * DRAIN_PERM[mat] * (1 - compaction[i] * 0.55 + burrowField[i] * 0.7) * depthFactor;
          const drained = Math.min(excess, excess * k * dt * 4);
          if (drained > 0) {
            moisture[i] -= drained;
            drainageOut += drained * CELL_AREA;
            const nDrained = Math.min(nitrogen[i], drained * nitrogen[i] * (0.9 + leachMul * 5.0));
            if (nDrained > 0) {
              nitrogen[i] -= nDrained;
              drainageNitrogenOut += nDrained * CELL_AREA;
            }
            const pDrained = Math.min(phosphorus[i], drained * phosphorus[i] * leachMul * 0.12);
            if (pDrained > 0) {
              phosphorus[i] -= pDrained;
              drainagePhosphorusOut += pDrained * CELL_AREA;
            }
            dirty = true;
          }
        }
      }

      if (x < W - 1 && mat !== MAT_BEDROCK) {
        const ri = i + 1;
        if (material[ri] !== MAT_AIR && material[ri] !== MAT_BEDROCK) {
          const diff = moisture[i] - moisture[ri];
          if (Math.abs(diff) > 0.06) {
            // Half column spacing + stride-4 visits: coefficient
            // raised so lateral diffusivity per unit time is kept.
            let flow = diff * 1.2 * dt;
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
      if (y === surfaceY[x] && moisture[i] > 0.94 && mat !== MAT_BEDROCK) {
        const excess = (moisture[i] - 0.94) * 0.5;
        moisture[i] -= excess;
        // Concentration excess in one cell -> depth over the column.
        runoffOut += engine.addSurfaceWater(x, (excess * CELL_AREA) / COLUMN_WIDTH) * COLUMN_WIDTH;
      }
    }
  }

  if (evaporationOut > 0) engine.recordFluxKey('water.evaporation', 'water', evaporationOut, 'out');
  if (edgeRunoffOut > 0) engine.recordFluxKey('water.edgeRunoff', 'water', edgeRunoffOut, 'out');
  if (drainageOut > 0) engine.recordFluxKey('water.drainage', 'water', drainageOut, 'out');
  if (runoffOut > 0) engine.recordFluxKey('water.runoff', 'water', runoffOut, 'out');
  if (drainageNitrogenOut > 0) engine.recordFluxKey('nitrogen.drainageLeaching', 'nitrogen', drainageNitrogenOut, 'out');
  if (drainagePhosphorusOut > 0) engine.recordFluxKey('phosphorus.drainageLeaching', 'phosphorus', drainagePhosphorusOut, 'out');
  if (leachingInternalN > 0) engine.recordFluxKey('nitrogen.leachingDownProfile', 'nitrogen', leachingInternalN, 'internal');
  if (leachingInternalP > 0) engine.recordFluxKey('phosphorus.leachingDownProfile', 'phosphorus', leachingInternalP, 'internal');
  if (dirty) engine.soilDirty = true;
}

export function updateBiogeochemistry(engine: TerrariumEngine, dt: number): void {
  const MAT_AIR = Material.Air, MAT_BEDROCK = Material.Bedrock, MAT_CLAY = Material.Clay, MAT_LITTER = Material.Litter, MAT_LOAM = Material.Loam, MAT_SAND = Material.Sand;
  const W = engine.width;
  const H = engine.height;
  const material = engine.material;
  const moisture = engine.moisture;
  const organic = engine.organic;
  const nitrogen = engine.nitrogen;
  const phosphorus = engine.phosphorus;
  const compaction = engine.compaction;
  const phField = engine.phField;
  const oxygenField = engine.oxygenField;
  const myceliumField = engine.myceliumField;
  const burrowField = engine.burrowField;
  const surfaceY = engine.surfaceY;
  const humusMul = 0.2 + (engine.params.humusDecay / 100) * 1.6;
  const weatherMul = (engine.params.mineralWeathering / 100) * 0.015;
  const targetPh = engine.params.targetPh / 10;
  const oxyTarget = engine.params.oxygenation / 100;
  const decompMul = 0.2 + (engine.params.decompositionRate / 100) * 1.6;
  const mycMul = engine.params.myceliumActivity / 100;
  // Stride-4 row scan (below): per-visit rates doubled vs tranche 7.
  const oxyLerp = dt * 0.8;
  const phLerp = dt * 0.24;
  let changed = false;
  let weatheringIn = 0;
  let rainNitrogenIn = 0;
  let decompositionCarbonOut = 0;
  let decompositionCaptured = 0;
  let mineralisationN = 0;
  let mineralisationP = 0;
  let humusTransfer = 0;
  const genetById = engine.genets.length
    ? new Map(engine.genets.map((g) => [g.id, g]))
    : null;

  // Sample every fourth row: same sampled-cell count per tick as the
  // tranche-7 stride-2 scan of the half-size grid, each cell a
  // quarter of the volume, per-visit rates doubled. Rows above the
  // highest surface are all Air (see updateHydrology), so start at
  // the first sampled row that can hold soil, keeping the row phase.
  const offset = engine.hydroRowCursor % 4;
  let minSurfaceY = H;
  for (let x = 0; x < W; x++) if (surfaceY[x] < minSurfaceY) minSurfaceY = surfaceY[x];
  let startY = Math.floor(H * 0.34) + offset;
  if (startY < minSurfaceY) {
    const diff = minSurfaceY - startY;
    startY += ((diff + 3) >> 2) << 2;
  }
  for (let y = startY; y < H - 8; y += 4) {
    const rowBase = y * W;
    for (let x = 0; x < W; x++) {
      const i = rowBase + x;
      const mat = material[i];
      if (mat === MAT_AIR || mat === MAT_BEDROCK) continue;

      const m = moisture[i];
      const myc = myceliumField[i];
      const org = organic[i];

      // Soil aeration & oxygenation driven by porosity, burrows, user
      // parameter — and saturation: water-filled pores exclude air, so a
      // soaked cell trends anoxic (which also slows decomposition there
      // and drives plant waterlogging stress via root-zone oxygen).
      const depthNorm = Math.min(1, Math.max(0, y - surfaceY[x]) / 90);
      const saturationFactor = clamp(1.18 - m * 0.92, 0.1, 1);
      const eqOxyRaw =
        ((1 - depthNorm * 0.72) * oxyTarget * (1 - compaction[i] * 0.55) + burrowField[i] * 0.4) *
        saturationFactor;
      const eqOxy = eqOxyRaw < 0.05 ? 0.05 : eqOxyRaw > 1 ? 1 : eqOxyRaw;
      oxygenField[i] = oxygenField[i] + (eqOxy - oxygenField[i]) * oxyLerp;

      // Slow pH drift toward target pH (shifted acidic by humus &
      // hyphae, buffered alkaline by clay; heavy drainage/leaching
      // strips base cations and acidifies the profile over time).
      const localPhRaw =
        targetPh - org * 0.65 - myc * 0.25 + (mat === MAT_CLAY ? 0.35 : 0) -
        (engine.params.drainageRate / 100) * (engine.params.nutrientLeaching / 100) * 0.45;
      const localPhGoal = localPhRaw < 4.0 ? 4.0 : localPhRaw > 8.5 ? 8.5 : localPhRaw;
      phField[i] = phField[i] + (localPhGoal - phField[i]) * phLerp;

      if ((mat === MAT_CLAY || mat === MAT_SAND) && m > 0.2 && phosphorus[i] < 0.3) {
        // Mineral weathering is the phosphorus source (apatite in clay/
        // sand): an accounted P input, faster in acid soil where
        // mineral dissolution is quicker. Nitrogen has no mineral
        // source — it comes from decomposition, fauna and rain.
        const acidBoost = clamp(1.35 - (phField[i] - 4.5) * 0.14, 0.75, 1.35);
        const wanted = weatherMul * m * dt * 0.024 * PHOSPHORUS_SHARE * 2.0 * acidBoost;
        const added = Math.min(Math.max(0, 1 - phosphorus[i]), wanted);
        phosphorus[i] += added;
        weatheringIn += added;
      }
      if (y === surfaceY[x] && engine.params.rainfall > 0 && nitrogen[i] < 0.85) {
        // Wet deposition: rain carries a little fixed nitrogen into
        // the surface cell (accounted input, scaled by rainfall).
        const wanted = (engine.params.rainfall / 100) * dt * 0.000024;
        const added = Math.min(Math.max(0, 1 - nitrogen[i]), wanted);
        nitrogen[i] += added;
        rainNitrogenIn += added;
      }

      if (org > 0.04 && m > 0.16) {
        // Decomposition consumes organic carbon: most is respired as CO2,
        // and a stoichiometric fraction of the decomposed matter releases
        // plant-available nutrients. The rate scale keeps soil carbon
        // turnover on a ~1000 sim-second timescale rather than minutes.
        // pH coupling: bacterial decomposition peaks near neutral,
        // the fungal share is acid-tolerant — acid soil decomposes
        // slower overall and more through the mycelium.
        const ph = phField[i];
        const rate =
          (0.008 * humusMul * decompositionPhFactor(ph) +
            myc * 0.06 * decompMul * mycMul * fungalPhResponse(ph)) *
          m * (0.4 + oxygenField[i] * 0.8);
        const decomposed = Math.min(org, rate * dt * 0.012);
        if (decomposed > 0) {
          organic[i] -= decomposed;
          // Saprotrophic capture: where a genet owns this cell, part of
          // the decomposed carbon is assimilated into its reserve (and
          // part of the mineralised nutrients into its transport pool)
          // instead of being respired / released to the soil. Capture is
          // capped by reserve/pool room, so a satiated genet leaves the
          // rest to the ordinary decomposition fluxes.
          let captured = 0;
          let capturedNutrients = 0;
          const owner = genetById?.get(engine.myceliumOwnerField[i]);
          if (owner && mycMul > 0.02 && myc > 0.08) {
            const moistureFit = clamp(1 - Math.abs(m - owner.moistureOptimum) * 1.15, 0.15, 1);
            const captureFrac = clamp(
              myc * mycMul * (0.055 + owner.saprotrophy * 0.2) * moistureFit,
              0,
              0.27,
            );
            const reserveRoom = Math.max(
              0,
              0.7 + owner.nodeCount * 0.0013 - owner.reserveCarbon,
            );
            // captured is a concentration share of this cell; the
            // mass entering the reserve is captured * CELL_AREA.
            captured = Math.min(decomposed * captureFrac, reserveRoom / CELL_AREA);
            if (captured > 0) {
              owner.reserveCarbon += captured * CELL_AREA;
              owner.saprotrophicCarbon += captured * CELL_AREA;
              decompositionCaptured += captured * CELL_AREA;
              const poolRoom = Math.max(
                0,
                0.35 + owner.nodeCount * 0.0009 - owner.nitrogenPool - owner.phosphorusPool,
              );
              capturedNutrients = Math.min(decomposed * 0.55 * captureFrac, poolRoom / CELL_AREA);
              owner.nitrogenPool += capturedNutrients * CELL_AREA * NITROGEN_SHARE;
              owner.phosphorusPool += capturedNutrients * CELL_AREA * PHOSPHORUS_SHARE;
            }
          }
          decompositionCarbonOut += decomposed - captured;
          // Mineralisation releases N and P at tissue ratio; the
          // genet-captured share is already in its pools.
          const nutrientYield = decomposed * 0.55 - capturedNutrients;
          const nYield = nutrientYield * NITROGEN_SHARE + capturedNutrients * NITROGEN_SHARE;
          const pYield = nutrientYield * PHOSPHORUS_SHARE + capturedNutrients * PHOSPHORUS_SHARE;
          const nAdded = Math.min(Math.max(0, 1 - nitrogen[i]), nutrientYield * NITROGEN_SHARE);
          const pAdded = Math.min(Math.max(0, 1 - phosphorus[i]), nutrientYield * PHOSPHORUS_SHARE);
          nitrogen[i] += nAdded;
          phosphorus[i] += pAdded;
          mineralisationN += nYield - (nutrientYield * NITROGEN_SHARE - nAdded);
          mineralisationP += pYield - (nutrientYield * PHOSPHORUS_SHARE - pAdded);
          const orgNow = organic[i];
          if (mat === MAT_LITTER && myc > 0.2 && orgNow < 0.62 && engine.rng.ecology.next() < 0.04 * dt * decompMul) {
            // Humified litter becomes loam, keeping whatever carbon remains.
            material[i] = MAT_LOAM;
            compaction[i] = 0.16;
            changed = true;
          }
          if ((mat === MAT_SAND || mat === MAT_CLAY) && orgNow > 0.45 && myc > 0.2 && engine.rng.ecology.next() < 0.12 * dt) {
            material[i] = MAT_LOAM;
            changed = true;
          }
          // Dissolved organic matter illuviates downward as a transfer.
          const below = i + W;
          if (y < H - 9 && material[below] !== MAT_AIR && material[below] !== MAT_BEDROCK) {
            if (organic[below] < orgNow - 0.08) {
              const move = Math.min(
                0.0012 * dt * (0.4 + m),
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

  if (weatheringIn > 0) engine.recordFluxKey('phosphorus.mineralWeathering', 'phosphorus', weatheringIn * CELL_AREA, 'in');
  if (rainNitrogenIn > 0) engine.recordFluxKey('nitrogen.rainDeposition', 'nitrogen', rainNitrogenIn * CELL_AREA, 'in');
  if (decompositionCarbonOut > 0) {
    engine.recordFluxKey('carbon.decompositionRespired', 'carbon', decompositionCarbonOut * CELL_AREA * 0.7, 'out');
    engine.recordFluxKey('carbon.decompositionMineralised', 'carbon', decompositionCarbonOut * CELL_AREA * 0.3, 'out');
  }
  if (decompositionCaptured > 0) {
    engine.recordFluxKey('carbon.fungalSaprotrophy', 'carbon', decompositionCaptured, 'internal');
  }
  if (mineralisationN > 0) engine.recordFluxKey('nitrogen.decomposition', 'nitrogen', mineralisationN * CELL_AREA, 'in');
  if (mineralisationP > 0) engine.recordFluxKey('phosphorus.decomposition', 'phosphorus', mineralisationP * CELL_AREA, 'in');
  if (humusTransfer > 0) engine.recordFluxKey('carbon.illuviation', 'carbon', humusTransfer * CELL_AREA, 'internal');

  // Recompute column root stabilization across all flora (bigger trees
  // stabilise a wider span, scaled by their biomass/maturity)
  const rootStabilization = engine.rootStabilization;
  rootStabilization.fill(0);
  for (const p of engine.plants) {
    const isTree = TREE_SPECIES_SET.has(p.species);
    const span = isTree ? 60 : p.species === 'shrub' || p.species === 'bush' ? 32 : 18; // columns
    const strength = p.species === 'moss' || p.species === 'grass' ? 0.85 : isTree ? 0.78 : 0.48;
    const maturityFactor = 0.35 + p.maturity * 0.65;
    const healthFactor = 0.4 + p.health * 0.6;
    const cx = Math.round(p.baseX * 2);
    for (let x = Math.max(0, cx - span); x <= Math.min(W - 1, cx + span); x++) {
      const falloff = 1 - Math.abs(x - cx) / (span + 1);
      const total = rootStabilization[x] + falloff * strength * maturityFactor * healthFactor;
      rootStabilization[x] = total < 0 ? 0 : total > 1 ? 1 : total;
    }
  }

  if (changed) engine.soilDirty = true;
}
