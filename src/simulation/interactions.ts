/**
 * Brush tools and the cell probe.
 *
 * Extracted from engine.ts in tranche 5 (performance/architecture).
 * Functions take the engine as their first argument (the fauna.ts
 * pattern); TerrariumEngine keeps thin delegating methods with the
 * original names/visibility. No behaviour change: bodies are the
 * original method bodies with `this.` rewritten to `engine.`.
 */
import type { TerrariumEngine } from './engine';
import { clamp, MAX_RAIN, MAX_SPLASH, HYPHA_CARBON } from './constants';
import { CELL_AREA, COLUMN_WIDTH, Material, MATERIAL_LABELS, BrushTool, PlantSpecies, ProbeReading } from './types';
import { SCALE } from './scale';
import { NITROGEN_SHARE, PHOSPHORUS_SHARE } from './chemistry';

// ---------------- BRUSH TOOLS & PROBE ----------------

export function applyBrush(engine: TerrariumEngine, tool: BrushTool, gx: number, gy: number, species: PlantSpecies, isClick = false): void {
  // gx/gy are world units; cx/cy the grid column/row under the brush.
  const cx = engine.colAt(gx);
  const cy = engine.rowAt(gy);

  if (tool === 'rain') {
    for (let i = 0; i < 12; i++) {
      if (engine.rain.length < MAX_RAIN) {
        engine.rain.push({
          x: clamp(gx + (engine.rng.ecology.next() - 0.5) * 20, 0, engine.worldWidth - 1),
          y: Math.max(0, gy - 6 + (engine.rng.ecology.next() - 0.5) * 8),
          vx: engine.getWindAt(gy) * 0.5,
          vy: 42 + engine.rng.ecology.next() * 16,
          size: (1.0 + engine.rng.ecology.next() * 0.6) * SCALE.rain,
          alpha: 0.68,
          water: 0.055,
        });
        engine.recordFlux('water', 'brushRain', 0.055, 'in');
      }
    }
  } else if (tool === 'water') {
    // dx in columns: same 11-world-unit-wide depth profile.
    for (let dx = -10; dx <= 10; dx++) {
      const x = clamp(cx + dx, 0, engine.width - 1);
      const amount = 0.55 * (1 - Math.abs(dx) / 12);
      engine.recordFlux('water', 'brushWater', amount * COLUMN_WIDTH, 'in');
      const runoff = engine.addSurfaceWater(x, amount);
      if (runoff > 0) engine.recordFlux('water', 'runoff', runoff * COLUMN_WIDTH, 'out');
    }
  } else if (tool === 'sediment') {
    for (let i = 0; i < 10; i++) {
      if (engine.splashes.length < MAX_SPLASH) {
        const mat = engine.rng.ecology.next() < 0.52 ? Material.Sand : engine.rng.ecology.next() < 0.6 ? Material.Clay : Material.Loam;
        const brushOrganic = mat === Material.Loam ? 0.45 : 0.08;
        engine.splashes.push({
          x: clamp(gx + (engine.rng.ecology.next() - 0.5) * 14, 2, engine.worldWidth - 3),
          y: Math.min(engine.surfaceAt(gx) - 3, gy + (engine.rng.ecology.next() - 0.5) * 5),
          vx: (engine.rng.ecology.next() - 0.5) * 6,
          vy: 14 + engine.rng.ecology.next() * 8,
          life: 0,
          maxLife: 10,
          size: 1.2 * SCALE.particle,
          kind: 'sediment',
          color: mat === Material.Sand ? '#c0a276' : mat === Material.Clay ? '#957253' : '#5e4b39',
          material: mat,
          organic: brushOrganic,
          mineralN: 0.35 * NITROGEN_SHARE,
          mineralP: 0.35 * PHOSPHORUS_SHARE,
          water: 0.18,
        });
        engine.recordFlux('carbon', 'brushSediment', brushOrganic, 'in');
        engine.recordFlux('nitrogen', 'brushSediment', 0.35 * NITROGEN_SHARE, 'in');
        engine.recordFlux('phosphorus', 'brushSediment', 0.35 * PHOSPHORUS_SHARE, 'in');
        engine.recordFlux('water', 'brushSediment', 0.18, 'in');
      }
    }
  } else if (tool === 'litter') {
    for (let i = 0; i < 9; i++) {
      if (engine.splashes.length < MAX_SPLASH) {
        engine.splashes.push({
          x: clamp(gx + (engine.rng.ecology.next() - 0.5) * 16, 2, engine.worldWidth - 3),
          y: Math.min(engine.surfaceAt(gx) - 2, gy + (engine.rng.ecology.next() - 0.5) * 5),
          vx: (engine.rng.ecology.next() - 0.5) * 7,
          vy: 6 + engine.rng.ecology.next() * 5,
          life: 0,
          maxLife: 10,
          size: 1.15 * SCALE.particle,
          kind: 'litter',
          color: engine.rng.ecology.next() < 0.5 ? '#82613b' : '#5d6b3d',
          material: Material.Litter,
          organic: 0.96,
          mineralN: 0.52 * NITROGEN_SHARE,
          mineralP: 0.52 * PHOSPHORUS_SHARE,
          water: 0.1,
        });
        engine.recordFlux('carbon', 'brushLitter', 0.96, 'in');
        engine.recordFlux('nitrogen', 'brushLitter', 0.52 * NITROGEN_SHARE, 'in');
        engine.recordFlux('phosphorus', 'brushLitter', 0.52 * PHOSPHORUS_SHARE, 'in');
        engine.recordFlux('water', 'brushLitter', 0.1, 'in');
      }
    }
  } else if (tool === 'excavate') {
    const r = 12; // cells: 6 world units
    let removedWater = 0;
    let removedCarbon = 0;
    let removedNitrogen = 0;
    let removedPhosphorus = 0;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= r * r) {
          const x = cx + dx;
          const y = cy + dy;
          if (x >= 0 && x < engine.width && y >= Math.floor(engine.height * 0.24) && y < engine.height - 8) {
            const i = engine.idx(x, y);
            if (engine.material[i] !== Material.Bedrock && engine.material[i] !== Material.Air) {
              removedWater += engine.moisture[i] * CELL_AREA;
              removedCarbon += engine.organic[i] * CELL_AREA;
              removedNitrogen += engine.nitrogen[i] * CELL_AREA;
              removedPhosphorus += engine.phosphorus[i] * CELL_AREA;
              engine.material[i] = Material.Air;
              engine.moisture[i] = 0;
              engine.organic[i] = 0;
              engine.nitrogen[i] = 0;
              engine.phosphorus[i] = 0;
            }
          }
        }
      }
    }
    // Excavation severs hyphae in the dug volume: their structural
    // carbon leaves with the spoil (accounted below), docked links are
    // cut, and territory ownership in the hole is cleared.
    const severed = engine.hyphae.filter(
      (h) => (h.x - gx) * (h.x - gx) + (h.y - gy) * (h.y - gy) <= 36,
    );
    if (severed.length > 0) {
      const severedIds = new Set(severed.map((h) => h.id));
      for (const h of severed) {
        const parent = h.parentId !== null ? engine.hyphaMap.get(h.parentId) : undefined;
        if (parent && engine.hyphaGhosts.length < 420) {
          engine.hyphaGhosts.push({
            x1: parent.x, y1: parent.y, x2: h.x, y2: h.y,
            hue: engine.genetById(h.colonyId)?.hue ?? 44, thickness: h.thickness,
            startedAt: engine.simTime, expiresAt: engine.simTime + 1.2,
          });
        }
        removedCarbon += HYPHA_CARBON;
        if (h.dockedPlantId !== null) engine.dockedHyphaCount--;
        const genet = engine.genetById(h.colonyId);
        if (genet) {
          genet.nodeCount = Math.max(0, genet.nodeCount - 1);
          genet.biomass = genet.nodeCount * HYPHA_CARBON;
          genet.hyphaeRegressed++;
        }
      }
      engine.hyphae = engine.hyphae.filter((h) => !severedIds.has(h.id));
      engine.pulses = engine.pulses.filter(
        (p) => !severedIds.has(p.fromNodeId) && !severedIds.has(p.toNodeId),
      );
      engine.hyphaMap.clear();
      engine.hyphaChildren.clear();
      for (const h of engine.hyphae) {
        engine.hyphaMap.set(h.id, h);
        if (h.parentId !== null && !severedIds.has(h.parentId)) {
          let arr = engine.hyphaChildren.get(h.parentId);
          if (!arr) {
            arr = [];
            engine.hyphaChildren.set(h.parentId, arr);
          }
          arr.push(h.id);
        }
      }
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const x = cx + dx;
          const y = cy + dy;
          if (x >= 0 && x < engine.width && y >= 0 && y < engine.height) {
            const i = engine.idx(x, y);
            engine.myceliumOwnerField[i] = 0;
            engine.myceliumOwnerStrength[i] = 0;
          }
        }
      }
    }
    engine.recordFlux('water', 'brushExcavate', removedWater, 'out');
    engine.recordFlux('carbon', 'brushExcavate', removedCarbon, 'out');
    engine.recordFlux('nitrogen', 'brushExcavate', removedNitrogen, 'out');
    engine.recordFlux('phosphorus', 'brushExcavate', removedPhosphorus, 'out');
    engine.recomputeSurfaceHeights();
    engine.solidCells = engine.countSolidCells();
    engine.soilDirty = true;
  } else if (tool === 'spore' && isClick) {
    // Spore brush inoculates spores, not a pre-grown network: each
    // click drops a small cluster that germinates if conditions suit.
    for (const dx of [-7, 0, 7]) {
      engine.spawnFungalSpore(gx + dx, Math.max(engine.surfaceAt(gx) + 3, gy));
    }
    engine.soilDirty = true;
  } else if (tool === 'worm' && isClick) {
    engine.spawnWorm(gx, Math.max(engine.surfaceAt(gx) + 3, gy));
    engine.spawnSpringtail(gx + (engine.rng.ecology.next() - 0.5) * 6);
  } else if (tool === 'fauna' && isClick) {
    engine.spawnFaunaBrush(engine.activeFaunaBrush, gx, gy);
  } else if (tool === 'plant' && isClick) {
    engine.spawnPlant(gx, species, 0.24);
  }
}


export function probeAt(engine: TerrariumEngine, gx: number, gy: number): ProbeReading {
  const i = engine.cellIndexAt(gx, gy);
  const mat = engine.material[i] as Material;
  return {
    gx: Math.floor(gx),
    gy: Math.floor(gy),
    depthCm: mat === Material.Air ? 0 : Math.round(Math.max(0, gy - engine.surfaceAt(gx)) * 0.8),
    material: mat,
    materialLabel: MATERIAL_LABELS[mat],
    moisture: Math.round(engine.moisture[i] * 100),
    organic: Math.round(engine.organic[i] * 100),
    nitrogen: Math.round(engine.nitrogen[i] * 100),
    phosphorus: Math.round(engine.phosphorus[i] * 100),
    compaction: Math.round(engine.compaction[i] * 100),
    mycelium: Math.round(engine.myceliumField[i] * 100),
    ph: Math.round(engine.phField[i] * 10) / 10,
    oxygen: Math.round(engine.oxygenField[i] * 100),
    burrow: Math.round(engine.burrowField[i] * 100),
    light: Math.round(engine.lightField[i] * 100),
  };
}
