/**
 * Rain/sediment flux, splashes, spores and the floodplain flood cycle.
 *
 * Extracted from engine.ts in tranche 5 (performance/architecture).
 * Functions take the engine as their first argument (the fauna.ts
 * pattern); TerrariumEngine keeps thin delegating methods with the
 * original names/visibility. No behaviour change: bodies are the
 * original method bodies with `this.` rewritten to `engine.`.
 */
import type { TerrariumEngine } from './engine';
import { clamp, lerp, MAX_HYPHAE, MAX_RAIN, MAX_SPLASH, MAX_SURFACE_WATER, FLOOD_CYCLE } from './constants';
import { CELL_AREA, COLUMN_WIDTH, Material, RainDrop, SplashParticle } from './types';
import { SCALE } from './scale';
import { tryGerminate } from './plants';
import { NITROGEN_SHARE, PHOSPHORUS_SHARE } from './chemistry';

/** Target mean sheet depth (world units) at a sim time; smoothstep ramps. */
export function floodTargetDepth(engine: TerrariumEngine, simTime: number): number {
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
export function updateFloodCycle(engine: TerrariumEngine, dt: number): void {
  const phase = engine.floodPhaseAt(engine.simTime);
  if (phase === 'low') return;
  const W = engine.width;
  let depthSum = 0;
  for (let x = 0; x < W; x++) depthSum += engine.surfaceWater[x];
  const avgDepth = depthSum / W;
  const target = floodTargetDepth(engine, engine.simTime);
  // Rise/hold top-up rate vs recession drainage rate, depth units/s.
  const maxDelta = (phase === 'receding' ? 0.34 : 0.5) * dt;
  const delta = clamp(target - avgDepth, -maxDelta, maxDelta);
  if (delta !== 0) {
    let added = 0;
    let removed = 0;
    for (let x = 0; x < W; x++) {
      const before = engine.surfaceWater[x];
      const after = clamp(before + delta, 0, MAX_SURFACE_WATER);
      engine.surfaceWater[x] = after;
      if (after > before) added += after - before;
      else removed += before - after;
    }
    if (added > 0) engine.recordFluxKey('water.floodIn', 'water', added * COLUMN_WIDTH, 'in');
    if (removed > 0) engine.recordFluxKey('water.floodOut', 'water', removed * COLUMN_WIDTH, 'out');
  }
  if ((phase === 'flooded' || phase === 'receding') && avgDepth > 1.2) {
    // Fertile silt settling out of the standing floodwater. Per-cell
    // mass halved (twice the columns): same total input per width.
    const organicPerCell = 0.0008 * dt;
    const nutrientPerCell = 0.00065 * dt;
    let organicOverflow = 0;
    let nitrogenOverflow = 0;
    let phosphorusOverflow = 0;
    let cells = 0;
    for (let x = 0; x < W; x++) {
      const sy = engine.surfaceY[x];
      if (sy >= engine.height) continue;
      const i = sy * W + x;
      if (engine.material[i] === Material.Air || engine.material[i] === Material.Bedrock) continue;
      cells++;
      organicOverflow += engine.addToField(engine.organic, i, organicPerCell);
      nitrogenOverflow += engine.addToField(engine.nitrogen, i, nutrientPerCell * NITROGEN_SHARE);
      phosphorusOverflow += engine.addToField(engine.phosphorus, i, nutrientPerCell * PHOSPHORUS_SHARE);
    }
    engine.recordFluxKey('carbon.floodSediment', 'carbon', organicPerCell * cells, 'in');
    engine.recordFluxKey('nitrogen.floodSediment', 'nitrogen', nutrientPerCell * NITROGEN_SHARE * cells, 'in');
    engine.recordFluxKey('phosphorus.floodSediment', 'phosphorus', nutrientPerCell * PHOSPHORUS_SHARE * cells, 'in');
    if (organicOverflow > 0) engine.recordFluxKey('carbon.clampOverflow', 'carbon', organicOverflow, 'out');
    if (nitrogenOverflow > 0) engine.recordFluxKey('nitrogen.clampOverflow', 'nitrogen', nitrogenOverflow, 'out');
    if (phosphorusOverflow > 0) engine.recordFluxKey('phosphorus.clampOverflow', 'phosphorus', phosphorusOverflow, 'out');
    engine.soilDirty = true;
  }
}

export function updateRainAndSedimentFlux(engine: TerrariumEngine, dt: number): void {
  const sizeMul = 0.55 + (engine.params.raindropSize / 100) * 1.1;
  const rainRate = (engine.params.rainfall / 100) * 260;
  engine.rainAccumulator += rainRate * dt;
  while (engine.rainAccumulator >= 1 && engine.rain.length < MAX_RAIN) {
    engine.rainAccumulator -= 1;
    const windVx = engine.getWindAt(0);
    // Drop water is budget-calibrated: at default rainfall the input
    // (~3 units/s) roughly balances evaporation + transpiration +
    // drainage instead of flooding every column to its cap.
    const dropWater = (0.014 + (engine.params.rainfall / 100) * 0.016) * sizeMul;
    engine.rain.push({
      x: engine.rng.weather.next() * (engine.worldWidth + 48) - 24,
      y: -3 - engine.rng.weather.next() * 10,
      vx: windVx * 1.15 + (engine.rng.weather.next() - 0.5) * 2,
      vy: 44 + (engine.params.rainfall / 100) * 24 + engine.rng.weather.next() * 12,
      size: (0.65 + engine.rng.weather.next() * 0.7) * sizeMul * SCALE.rain,
      alpha: 0.24 + engine.rng.weather.next() * 0.42,
      water: dropWater,
    });
    engine.recordFlux('water', 'rain', dropWater, 'in');
  }

  const sedRate = (engine.params.sedimentFlux / 100) * 11;
  engine.sedAccumulator += sedRate * dt;
  while (engine.sedAccumulator >= 1 && engine.splashes.length < MAX_SPLASH) {
    engine.sedAccumulator -= 1;
    const x = engine.rng.weather.next() * engine.worldWidth;
    const mat = engine.rng.weather.next() > 0.34 ? Material.Sand : engine.rng.weather.next() > 0.42 ? Material.Clay : Material.Loam;
    const sedOrganic = mat === Material.Loam ? 0.45 : 0.08;
    engine.splashes.push({
      x,
      y: -1 - engine.rng.weather.next() * 6,
      vx: engine.getWindAt(8) * 0.8 + (engine.rng.weather.next() - 0.5) * 3,
      vy: 14 + engine.rng.weather.next() * 9,
      life: 0,
      maxLife: 14,
      size: (1.0 + engine.rng.weather.next() * 0.6) * SCALE.particle,
      kind: 'sediment',
      color: mat === Material.Sand ? '#b5976d' : mat === Material.Clay ? '#8f6f52' : '#5e4b39',
      material: mat,
      organic: sedOrganic,
      mineralN: 0.36 * NITROGEN_SHARE,
      mineralP: 0.36 * PHOSPHORUS_SHARE,
      water: 0.18,
    });
    // Aeolian/fluvial sediment is an external input to all three pools.
    engine.recordFlux('carbon', 'sedimentInput', sedOrganic, 'in');
    engine.recordFlux('nitrogen', 'sedimentInput', 0.36 * NITROGEN_SHARE, 'in');
    engine.recordFlux('phosphorus', 'sedimentInput', 0.36 * PHOSPHORUS_SHARE, 'in');
    engine.recordFlux('water', 'sedimentInput', 0.18, 'in');
  }

  const windBase = engine.getWindAt(30);
  for (let i = engine.rain.length - 1; i >= 0; i--) {
    const r = engine.rain[i];
    r.vx = lerp(r.vx, windBase * 1.1, dt * 1.8);
    r.vy = Math.min(82, r.vy + 26 * dt);
    r.x += r.vx * dt;
    r.y += r.vy * dt;

    if (r.x < -30 || r.x > engine.worldWidth + 30 || r.y >= engine.worldHeight) {
      engine.recordFlux('water', 'rainEdgeLoss', r.water, 'out');
      engine.rain.splice(i, 1);
      continue;
    }

    if (r.x < 0 || r.x >= engine.worldWidth) continue;
    const gx = engine.colAt(r.x);
    const sy = engine.surfaceY[gx];
    const waterSurface = sy * 0.5 - engine.surfaceWater[gx];

    if (r.y >= waterSurface) {
      handleRainImpact(engine, gx, sy, r);
      engine.rain.splice(i, 1);
    }
  }
}

export function handleRainImpact(engine: TerrariumEngine, gx: number, sy: number, r: RainDrop): void {
  // Conserving partition of the drop: part infiltrates the surface cell,
  // the rest (plus any infiltration overflow) becomes surface water, and
  // surface overflow above the depth cap is accounted runoff.
  if (sy < 0 || sy >= engine.height) {
    engine.recordFlux('water', 'runoff', r.water, 'out');
    return;
  }
  const i = engine.idx(gx, sy);
  const infiltrate = r.water * 0.58;
  const overflow = engine.addToBlock(engine.moisture, i, infiltrate);
  const runoffDepth = engine.addSurfaceWater(gx, (r.water - infiltrate + overflow) / COLUMN_WIDTH);
  if (runoffDepth > 0) engine.recordFlux('water', 'runoff', runoffDepth * COLUMN_WIDTH, 'out');
  const compFactor = engine.params.compactionRate / 100;
  if (engine.material[i] !== Material.Bedrock && engine.rootStabilization[gx] < 0.35) {
    const base = engine.blockBase(i);
    for (const j of [base, base + 1, base + engine.width, base + engine.width + 1]) {
      engine.compaction[j] = clamp(engine.compaction[j] + 0.012 * compFactor, 0, 1);
    }
  }
  engine.soilDirty = true;

  if (engine.splashes.length < MAX_SPLASH && engine.rng.weather.next() < 0.36) {
    const hitWater = engine.surfaceWater[gx] > 0.3;
    engine.splashes.push({
      x: gx * 0.5 + 0.25,
      y: Math.max(0, sy * 0.5 - (hitWater ? engine.surfaceWater[gx] : 0.3)),
      vx: (engine.rng.weather.next() - 0.5) * 18 + r.vx * 0.15,
      vy: -(5 + engine.rng.weather.next() * 10),
      life: 0,
      maxLife: 0.38 + engine.rng.weather.next() * 0.2,
      size: (0.65 + engine.rng.weather.next() * 0.5) * SCALE.particle,
      kind: 'water',
      color: hitWater ? '#92d4ec' : '#7ebbd1',
    });
  }

  const eros = (engine.params.erosionStrength / 100) * (0.6 + (engine.params.raindropSize / 100) * 0.8);
  if (eros > 0.05 && engine.material[i] !== Material.Bedrock && sy > 40) {
    // Slope over one world unit either side, in world units.
    const ly = gx > 1 ? engine.surfaceY[gx - 2] : sy;
    const ry = gx < engine.width - 2 ? engine.surfaceY[gx + 2] : sy;
    const slope = Math.max(Math.abs(ly - sy), Math.abs(ry - sy)) * 0.5;
    const rootShield = engine.rootStabilization[gx] * (engine.params.rootStabilization / 100) * 0.92;
    // Hyphal binding too; bare sediment (no roots, no hyphae) erodes
    // significantly faster, so unvegetated deposits wash away instead
    // of accumulating and burying plants.
    const hyphalShield = clamp(engine.myceliumField[i] * 1.4, 0, 0.75);
    const binding = rootShield + hyphalShield;
    const waterShield = engine.surfaceWater[gx] > 1.2 ? 0.55 : 0;
    const bareFactor = binding < 0.08 ? 2.3 : binding < 0.25 ? 1.4 : 1;
    const prob = eros * (0.012 + slope * 0.032) * bareFactor * (1 - clamp(binding + waterShield, 0, 0.96));
    if (engine.rng.weather.next() < prob && engine.splashes.length < MAX_SPLASH) {
      // Erode one square world unit (2x2 block), the tranche-7 cell:
      // same event volume, stocks carried as mass.
      const mat = engine.material[i] as Material;
      const base = engine.blockBase(i);
      let org = 0;
      let minN = 0;
      let minP = 0;
      let wet = 0;
      let removedCells = 0;
      for (const j of [base, base + 1, base + engine.width, base + engine.width + 1]) {
        if (engine.material[j] === Material.Air) continue;
        org += engine.organic[j] * CELL_AREA;
        minN += engine.nitrogen[j] * CELL_AREA;
        minP += engine.phosphorus[j] * CELL_AREA;
        wet += engine.moisture[j] * CELL_AREA;
        engine.material[j] = Material.Air;
        engine.moisture[j] = 0;
        engine.organic[j] = 0;
        engine.nitrogen[j] = 0;
        engine.phosphorus[j] = 0;
        engine.compaction[j] = 0;
        removedCells++;
      }
      const baseCol = base % engine.width;
      engine.surfaceY[baseCol] = Math.min(engine.height, engine.surfaceY[baseCol] + 2);
      if (baseCol + 1 < engine.width) {
        engine.surfaceY[baseCol + 1] = Math.min(engine.height, engine.surfaceY[baseCol + 1] + 2);
      }
      engine.solidCells = Math.max(0, engine.solidCells - removedCells);

      const downhill = ly > ry ? -1 : rightIsLower(ry, ly) ? 1 : engine.rng.weather.next() < 0.5 ? -1 : 1;
      engine.splashes.push({
        x: gx * 0.5 + 0.25,
        y: sy * 0.5 - 0.5,
        vx: downhill * (4 + engine.rng.weather.next() * 10) + r.vx * 0.12,
        vy: -(5 + engine.rng.weather.next() * 6),
        life: 0,
        maxLife: 5,
        size: 1.05 * SCALE.particle,
        kind: mat === Material.Litter ? 'litter' : 'sediment',
        color:
          mat === Material.Litter ? '#7c5c3a' : mat === Material.Loam ? '#574432' : mat === Material.Sand ? '#b5976d' : '#8f6f52',
        material: mat,
        organic: org,
        mineralN: minN,
        mineralP: minP,
        water: wet,
      });
      engine.recordFlux('carbon', 'erosion', org, 'internal');
      engine.recordFlux('nitrogen', 'erosion', minN, 'internal');
      engine.recordFlux('phosphorus', 'erosion', minP, 'internal');
      engine.recordFlux('water', 'erosion', wet, 'internal');
    }
  }
}

/** Account a particle leaving the tracked pools without depositing. */
export function exportParticle(engine: TerrariumEngine, p: SplashParticle): void {
  if ((p.water ?? 0) > 0) engine.recordFlux('water', 'particleExport', p.water ?? 0, 'out');
  if ((p.organic ?? 0) > 0) engine.recordFlux('carbon', 'particleExport', p.organic ?? 0, 'out');
  const exportN = p.mineralN ?? (p.mineral ?? 0) * NITROGEN_SHARE;
  const exportP = p.mineralP ?? (p.mineral ?? 0) * PHOSPHORUS_SHARE;
  if (exportN > 0) engine.recordFlux('nitrogen', 'particleExport', exportN, 'out');
  if (exportP > 0) engine.recordFlux('phosphorus', 'particleExport', exportP, 'out');
}

export function updateSplashes(engine: TerrariumEngine, dt: number): void {
  const grav = 38;
  for (let i = engine.splashes.length - 1; i >= 0; i--) {
    const p = engine.splashes[i];
    p.life += dt;
    if (p.life >= p.maxLife) {
      exportParticle(engine, p);
      engine.splashes.splice(i, 1);
      continue;
    }

    if (p.kind === 'petal' || p.kind === 'litter') {
      p.vx = lerp(p.vx, engine.getWindAt(p.y) * 0.65 + Math.sin(engine.simTime * 3 + i) * 3.5, dt * 2.2);
      p.vy = lerp(p.vy, 7.5 + (p.kind === 'litter' ? 4.5 : 0), dt * 2.5);
    } else if (p.kind === 'sediment') {
      p.vy = Math.min(48, p.vy + grav * dt * 0.85);
      p.vx = lerp(p.vx, engine.getWindAt(p.y) * 0.25, dt * 1.1);
    } else {
      p.vy += grav * dt;
    }

    p.x += p.vx * dt;
    p.y += p.vy * dt;

    if (p.x < 0 || p.x >= engine.worldWidth) {
      if (p.kind === 'sediment') {
        p.x = clamp(p.x, 0.5, engine.worldWidth - 0.5);
        p.vx *= -0.3;
      } else {
        exportParticle(engine, p);
        engine.splashes.splice(i, 1);
        continue;
      }
    }
    if (p.y >= engine.worldHeight) {
      exportParticle(engine, p);
      engine.splashes.splice(i, 1);
      continue;
    }
    if (p.kind !== 'water') {
      const gx = engine.colAt(p.x);
      if (p.y >= engine.surfaceAt(p.x) - 0.2) {
        const deposited = depositParticle(engine, 
          gx,
          p.kind === 'sediment' ? (p.material ?? Material.Sand) : Material.Litter,
          p.organic ?? 0,
          p.mineralN ?? (p.mineral ?? 0) * NITROGEN_SHARE,
          p.mineralP ?? (p.mineral ?? 0) * PHOSPHORUS_SHARE,
          p.water ?? 0,
        );
        if (!deposited) exportParticle(engine, p);
        engine.splashes.splice(i, 1);
      }
    }
  }
}

export function depositParticle(engine: TerrariumEngine, gx: number, mat: Material, organic: number, mineralN: number, mineralP: number, water = 0): boolean {
  // Deposits one square world unit (2x2 block), the tranche-7 cell:
  // particle stocks are masses and land at the same concentrations.
  let tx = clamp(gx, 0, engine.width - 2);
  const reposeMax = Math.round((1 + (engine.params.angleOfRepose / 100) * 3) * 2); // rows
  const maxDrop = mat === Material.Sand ? reposeMax : reposeMax + 2;
  for (let step = 0; step < 6; step++) {
    const cy = engine.surfaceY[tx];
    const ly = tx > 1 ? engine.surfaceY[tx - 2] : cy - 12;
    const ry = tx < engine.width - 3 ? engine.surfaceY[tx + 2] : cy - 12;
    const dl = ly - cy;
    const dr = ry - cy;
    if (dl > maxDrop && dl >= dr) tx -= 2;
    else if (dr > maxDrop) tx += 2;
    else break;
  }
  tx = clamp(tx, 0, engine.width - 2);

  const ty = engine.surfaceY[tx] - 2;
  if (ty < 120 || ty >= engine.height) return false;

  const i = engine.idx(tx, ty);
  // The particle's carried stocks become the new block's stocks. Sediment
  // landing in standing water also soaks up surface water (a transfer,
  // not creation). Anything above a field cap is accounted overflow.
  let carriedWater = water;
  if (engine.surfaceWater[tx] > 0.15 && carriedWater < 0.85) {
    const soakMass = Math.min(engine.surfaceWater[tx] * COLUMN_WIDTH, 0.85 - carriedWater);
    engine.surfaceWater[tx] -= soakMass / COLUMN_WIDTH;
    carriedWater += soakMass;
  }
  const waterOverflow = engine.addToBlock(engine.moisture, i, carriedWater);
  const organicOverflow = engine.addToBlock(engine.organic, i, organic);
  const nitrogenOverflow = engine.addToBlock(engine.nitrogen, i, mineralN);
  const phosphorusOverflow = engine.addToBlock(engine.phosphorus, i, mineralP);
  if (waterOverflow > 0) engine.recordFlux('water', 'clampOverflow', waterOverflow, 'out');
  if (organicOverflow > 0) engine.recordFlux('carbon', 'clampOverflow', organicOverflow, 'out');
  if (nitrogenOverflow > 0) engine.recordFlux('nitrogen', 'clampOverflow', nitrogenOverflow, 'out');
  if (phosphorusOverflow > 0) engine.recordFlux('phosphorus', 'clampOverflow', phosphorusOverflow, 'out');
  let addedCells = 0;
  for (const j of [i, i + 1, i + engine.width, i + engine.width + 1]) {
    if (engine.material[j] === Material.Air) addedCells++;
    engine.material[j] = mat;
    engine.compaction[j] = mat === Material.Litter ? 0.05 : 0.22;
    engine.phField[j] = mat === Material.Litter ? 5.6 : engine.params.targetPh / 10;
    engine.oxygenField[j] = mat === Material.Litter ? 0.95 : 0.72;
    engine.strataLayer[j] = engine.strataClock % 1;
  }
  engine.surfaceY[tx] = ty;
  if (ty < engine.surfaceY[tx + 1]) engine.surfaceY[tx + 1] = ty;
  engine.solidCells += addedCells;
  engine.soilDirty = true;
  return true;
}

export function updateSpores(engine: TerrariumEngine, dt: number): void {
  for (let i = engine.spores.length - 1; i >= 0; i--) {
    const s = engine.spores[i];
    s.life += dt;
    if (s.life >= s.maxLife) {
      engine.spores.splice(i, 1);
      continue;
    }
    const wind = engine.getWindAt(s.y);
    s.vx = lerp(s.vx, wind * 0.5 + Math.sin(engine.simTime * 1.9 + i * 2.1) * 2.8, dt * 1.8);
    s.vy = lerp(s.vy, s.kind === 'fungal' ? 2.4 + Math.cos(engine.simTime * 1.4 + i) * 1.8 : 5.8, dt * 2.0);
    s.x += s.vx * dt;
    s.y += s.vy * dt;

    if (s.x < 2 || s.x >= engine.worldWidth - 2 || s.y < -15) {
      engine.spores.splice(i, 1);
      continue;
    }
    const sy = engine.surfaceAt(s.x);
    if (s.y >= sy) {
      const idx = engine.cellIndexAt(s.x, sy);
      if (s.kind === 'fungal') {
        // Landed fungal spores join the spore bank as new genets; they
        // germinate under suitable conditions like preset spores.
        if (engine.moisture[idx] > 0.3 && engine.organic[idx] > 0.12) {
          let near = false;
          for (const genet of engine.genets) {
            if (Math.hypot(genet.sporeX - s.x, genet.sporeY - (sy + 4)) < 16) {
              near = true;
              break;
            }
          }
          if (!near) engine.spawnFungalSpore(s.x, sy + 4);
        }
      } else if (s.kind === 'seed' && s.species) {
        tryGerminate(engine, Math.floor(s.x), s.species);
      }
      engine.spores.splice(i, 1);
    }
  }
}

function rightIsLower(ry: number, ly: number): boolean {
  return ry > ly;
}
