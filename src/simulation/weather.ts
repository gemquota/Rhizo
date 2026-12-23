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
import { Material, RainDrop, SplashParticle } from './types';
import { SCALE } from './scale';
import { tryGerminate } from './plants';

/** Target mean sheet depth (cells) at a sim time; smoothstep ramps. */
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
  // Rise/hold top-up rate vs recession drainage rate, cells per second.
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
    if (added > 0) engine.recordFluxKey('water.floodIn', 'water', added, 'in');
    if (removed > 0) engine.recordFluxKey('water.floodOut', 'water', removed, 'out');
  }
  if ((phase === 'flooded' || phase === 'receding') && avgDepth > 1.2) {
    // Fertile silt settling out of the standing floodwater.
    const organicPerCell = 0.0016 * dt;
    const nutrientPerCell = 0.0013 * dt;
    let organicOverflow = 0;
    let nutrientOverflow = 0;
    let cells = 0;
    for (let x = 0; x < W; x++) {
      const sy = engine.surfaceY[x];
      if (sy >= engine.height) continue;
      const i = sy * W + x;
      if (engine.material[i] === Material.Air || engine.material[i] === Material.Bedrock) continue;
      cells++;
      organicOverflow += engine.addToField(engine.organic, i, organicPerCell);
      nutrientOverflow += engine.addToField(engine.nutrients, i, nutrientPerCell);
    }
    engine.recordFluxKey('carbon.floodSediment', 'carbon', organicPerCell * cells, 'in');
    engine.recordFluxKey('nutrients.floodSediment', 'nutrients', nutrientPerCell * cells, 'in');
    if (organicOverflow > 0) engine.recordFluxKey('carbon.clampOverflow', 'carbon', organicOverflow, 'out');
    if (nutrientOverflow > 0) engine.recordFluxKey('nutrients.clampOverflow', 'nutrients', nutrientOverflow, 'out');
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
      x: engine.rng.weather.next() * (engine.width + 48) - 24,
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
    const x = engine.rng.weather.next() * engine.width;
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
      mineral: 0.36,
      water: 0.18,
    });
    // Aeolian/fluvial sediment is an external input to all three pools.
    engine.recordFlux('carbon', 'sedimentInput', sedOrganic, 'in');
    engine.recordFlux('nutrients', 'sedimentInput', 0.36, 'in');
    engine.recordFlux('water', 'sedimentInput', 0.18, 'in');
  }

  const windBase = engine.getWindAt(30);
  for (let i = engine.rain.length - 1; i >= 0; i--) {
    const r = engine.rain[i];
    r.vx = lerp(r.vx, windBase * 1.1, dt * 1.8);
    r.vy = Math.min(82, r.vy + 26 * dt);
    r.x += r.vx * dt;
    r.y += r.vy * dt;

    if (r.x < -30 || r.x > engine.width + 30 || r.y >= engine.height) {
      engine.recordFlux('water', 'rainEdgeLoss', r.water, 'out');
      engine.rain.splice(i, 1);
      continue;
    }

    const gx = Math.floor(r.x);
    if (gx < 0 || gx >= engine.width) continue;
    const sy = engine.surfaceY[gx];
    const waterSurface = sy - engine.surfaceWater[gx];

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
  const overflow = engine.addToField(engine.moisture, i, infiltrate);
  const runoff = engine.addSurfaceWater(gx, r.water - infiltrate + overflow);
  if (runoff > 0) engine.recordFlux('water', 'runoff', runoff, 'out');
  const compFactor = engine.params.compactionRate / 100;
  if (engine.material[i] !== Material.Bedrock && engine.rootStabilization[gx] < 0.35) {
    engine.compaction[i] = clamp(engine.compaction[i] + 0.012 * compFactor, 0, 1);
  }
  engine.soilDirty = true;

  if (engine.splashes.length < MAX_SPLASH && engine.rng.weather.next() < 0.36) {
    const hitWater = engine.surfaceWater[gx] > 0.3;
    engine.splashes.push({
      x: gx + 0.5,
      y: Math.max(0, sy - (hitWater ? engine.surfaceWater[gx] : 0.3)),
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
  if (eros > 0.05 && engine.material[i] !== Material.Bedrock && sy > 20) {
    const ly = gx > 0 ? engine.surfaceY[gx - 1] : sy;
    const ry = gx < engine.width - 1 ? engine.surfaceY[gx + 1] : sy;
    const slope = Math.max(Math.abs(ly - sy), Math.abs(ry - sy));
    const rootShield = engine.rootStabilization[gx] * (engine.params.rootStabilization / 100) * 0.92;
    const waterShield = engine.surfaceWater[gx] > 1.2 ? 0.55 : 0;
    const prob = eros * (0.012 + slope * 0.032) * (1 - clamp(rootShield + waterShield, 0, 0.94));
    if (engine.rng.weather.next() < prob && engine.splashes.length < MAX_SPLASH) {
      const mat = engine.material[i] as Material;
      const org = engine.organic[i];
      const min = engine.nutrients[i];
      const wet = engine.moisture[i];
      engine.material[i] = Material.Air;
      engine.moisture[i] = 0;
      engine.organic[i] = 0;
      engine.nutrients[i] = 0;
      engine.compaction[i] = 0;
      engine.surfaceY[gx] = Math.min(engine.height, sy + 1);
      engine.solidCells = Math.max(0, engine.solidCells - 1);

      const downhill = ly > ry ? -1 : rightIsLower(ry, ly) ? 1 : engine.rng.weather.next() < 0.5 ? -1 : 1;
      engine.splashes.push({
        x: gx + 0.5,
        y: sy - 0.5,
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
        mineral: min,
        water: wet,
      });
      engine.recordFlux('carbon', 'erosion', org, 'internal');
      engine.recordFlux('nutrients', 'erosion', min, 'internal');
      engine.recordFlux('water', 'erosion', wet, 'internal');
    }
  }
}

/** Account a particle leaving the tracked pools without depositing. */
export function exportParticle(engine: TerrariumEngine, p: SplashParticle): void {
  if ((p.water ?? 0) > 0) engine.recordFlux('water', 'particleExport', p.water ?? 0, 'out');
  if ((p.organic ?? 0) > 0) engine.recordFlux('carbon', 'particleExport', p.organic ?? 0, 'out');
  if ((p.mineral ?? 0) > 0) engine.recordFlux('nutrients', 'particleExport', p.mineral ?? 0, 'out');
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

    if (p.x < 0 || p.x >= engine.width) {
      if (p.kind === 'sediment') {
        p.x = clamp(p.x, 0.5, engine.width - 0.5);
        p.vx *= -0.3;
      } else {
        exportParticle(engine, p);
        engine.splashes.splice(i, 1);
        continue;
      }
    }
    if (p.y >= engine.height) {
      exportParticle(engine, p);
      engine.splashes.splice(i, 1);
      continue;
    }
    if (p.kind !== 'water') {
      const gx = clamp(Math.floor(p.x), 0, engine.width - 1);
      if (p.y >= engine.surfaceY[gx] - 0.2) {
        const deposited = depositParticle(engine, 
          gx,
          p.kind === 'sediment' ? (p.material ?? Material.Sand) : Material.Litter,
          p.organic ?? 0,
          p.mineral ?? 0,
          p.water ?? 0,
        );
        if (!deposited) exportParticle(engine, p);
        engine.splashes.splice(i, 1);
      }
    }
  }
}

export function depositParticle(engine: TerrariumEngine, gx: number, mat: Material, organic: number, mineral: number, water = 0): boolean {
  let tx = gx;
  const reposeMax = Math.round(1 + (engine.params.angleOfRepose / 100) * 3);
  const maxDrop = mat === Material.Sand ? reposeMax : reposeMax + 1;
  for (let step = 0; step < 6; step++) {
    const cy = engine.surfaceY[tx];
    const ly = tx > 0 ? engine.surfaceY[tx - 1] : cy - 6;
    const ry = tx < engine.width - 1 ? engine.surfaceY[tx + 1] : cy - 6;
    const dl = ly - cy;
    const dr = ry - cy;
    if (dl > maxDrop && dl >= dr) tx--;
    else if (dr > maxDrop) tx++;
    else break;
  }

  const ty = engine.surfaceY[tx] - 1;
  if (ty < 60 || ty >= engine.height) return false;

  const i = engine.idx(tx, ty);
  engine.material[i] = mat;
  // The particle's carried stocks become the new cell's stocks. Sediment
  // landing in standing water also soaks up surface water (a transfer,
  // not creation). Anything above a field cap is accounted overflow.
  let carriedWater = water;
  if (engine.surfaceWater[tx] > 0.15 && carriedWater < 0.85) {
    const soak = Math.min(engine.surfaceWater[tx], 0.85 - carriedWater);
    engine.surfaceWater[tx] -= soak;
    carriedWater += soak;
  }
  const waterOverflow = engine.addToField(engine.moisture, i, carriedWater);
  const organicOverflow = engine.addToField(engine.organic, i, organic);
  const nutrientOverflow = engine.addToField(engine.nutrients, i, mineral);
  if (waterOverflow > 0) engine.recordFlux('water', 'clampOverflow', waterOverflow, 'out');
  if (organicOverflow > 0) engine.recordFlux('carbon', 'clampOverflow', organicOverflow, 'out');
  if (nutrientOverflow > 0) engine.recordFlux('nutrients', 'clampOverflow', nutrientOverflow, 'out');
  engine.compaction[i] = mat === Material.Litter ? 0.05 : 0.22;
  engine.phField[i] = mat === Material.Litter ? 5.6 : engine.params.targetPh / 10;
  engine.oxygenField[i] = mat === Material.Litter ? 0.95 : 0.72;
  engine.strataLayer[i] = engine.strataClock % 1;
  engine.surfaceY[tx] = ty;
  engine.solidCells++;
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

    if (s.x < 2 || s.x >= engine.width - 2 || s.y < -15) {
      engine.spores.splice(i, 1);
      continue;
    }
    const gx = clamp(Math.floor(s.x), 0, engine.width - 1);
    const sy = engine.surfaceY[gx];
    if (s.y >= sy) {
      const idx = engine.idx(gx, Math.min(engine.height - 1, sy));
      if (s.kind === 'fungal') {
        // Landed fungal spores join the spore bank as new genets; they
        // germinate under suitable conditions like preset spores.
        if (engine.moisture[idx] > 0.3 && engine.organic[idx] > 0.12) {
          let near = false;
          for (const genet of engine.genets) {
            if (Math.hypot(genet.sporeX - gx, genet.sporeY - (sy + 4)) < 16) {
              near = true;
              break;
            }
          }
          if (!near) engine.spawnFungalSpore(gx, sy + 4);
        }
      } else if (s.kind === 'seed' && s.species) {
        tryGerminate(engine, gx, s.species);
      }
      engine.spores.splice(i, 1);
    }
  }
}

function rightIsLower(ry: number, ly: number): boolean {
  return ry > ly;
}
