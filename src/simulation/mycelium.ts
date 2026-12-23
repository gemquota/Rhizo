/**
 * Mycelium network growth, fungal transport economy, fruiting, pulses.
 *
 * Extracted from engine.ts in tranche 5 (performance/architecture).
 * Functions take the engine as their first argument (the fauna.ts
 * pattern); TerrariumEngine keeps thin delegating methods with the
 * original names/visibility. No behaviour change: bodies are the
 * original method bodies with `this.` rewritten to `engine.`.
 */
import type { TerrariumEngine } from './engine';
import { clamp, lerp, hash2D, MAX_HYPHAE, MAX_PULSES, MAX_SPORES, MAX_MUSHROOMS, MUSHROOM_CARBON, HYPHA_CARBON, FRUITING_RESERVE_FLOOR, fungalConductance, fungalNutrientPrice, SPECIES_TRAITS, HYPHA_TIP_SPEED } from './constants';
import { NITROGEN_SHARE, PHOSPHORUS_SHARE, fungalPhResponse } from './chemistry';
import { Material, MushroomVariant, HyphaNode, FungalGenet, Plant } from './types';
import { SCALE } from './scale';

export function createGenet(
  engine: TerrariumEngine,
  colonyId: number,
  x: number,
  y: number,
  initialSteps: number,
  stage: FungalGenet['stage'] = 'established',
): FungalGenet {
  // Traits are hashed from seed + colony id: deterministic per world,
  // distinct between genets, and differential success comes from how
  // each trait set matches local soil moisture/organic conditions.
  let seedCode = 0;
  for (let i = 0; i < engine.seed.length; i++) seedCode = (seedCode * 31 + engine.seed.charCodeAt(i)) % 9973;
  const h1 = hash2D(colonyId * 13.7, seedCode * 0.37);
  const h2 = hash2D(colonyId * 29.3, seedCode * 0.91 + 4.2);
  const h3 = hash2D(colonyId * 47.9, seedCode * 1.73 + 9.1);
  const h4 = hash2D(colonyId * 71.1, seedCode * 2.39 + 2.8);
  const ci = engine.idx(clamp(Math.floor(x), 0, engine.width - 1), clamp(Math.floor(y), 0, engine.height - 1));
  // A spore carries only a small founding reserve; an established
  // colony (preset legacy / snapshot synthesis) starts richer.
  const endowment =
    stage === 'spore'
      ? 0.3 + engine.organic[ci] * 0.28 + engine.moisture[ci] * 0.1
      : 0.7 + initialSteps * 0.02 + engine.organic[ci] * 0.65 + engine.moisture[ci] * 0.22;
  const genet: FungalGenet = {
    id: colonyId,
    hue: Math.round(26 + h1 * 150),
    saprotrophy: 0.35 + h2 * 0.6,
    tradeEfficiency: 0.35 + h3 * 0.6,
    moistureOptimum: 0.42 + h4 * 0.42,
    aggressiveness: 0.25 + h1 * 0.65,
    phOptimum: 5.1 + hash2D(colonyId * 97.3, seedCode * 3.1 + 6.7) * 1.3,
    stage,
    sporeX: x,
    sporeY: y,
    germination: stage === 'established' ? 1 : 0,
    age: 0,
    reserveCarbon: endowment,
    nitrogenPool: (stage === 'spore' ? 0.02 + (engine.nitrogen[ci] + engine.phosphorus[ci]) * 0.04 : 0.08 + (engine.nitrogen[ci] + engine.phosphorus[ci]) * 0.12) * NITROGEN_SHARE,
    phosphorusPool: (stage === 'spore' ? 0.02 + (engine.nitrogen[ci] + engine.phosphorus[ci]) * 0.04 : 0.08 + (engine.nitrogen[ci] + engine.phosphorus[ci]) * 0.12) * PHOSPHORUS_SHARE,
    waterPool: stage === 'spore' ? 0.02 + engine.moisture[ci] * 0.04 : 0.05 + engine.moisture[ci] * 0.1,
    biomass: 0,
    starvation: 0,
    carbonReceived: 0,
    carbonSubsidised: 0,
    nitrogenDelivered: 0,
    phosphorusDelivered: 0,
    waterDelivered: 0,
    saprotrophicCarbon: 0,
    maintenancePaid: 0,
    hyphaeGrown: 0,
    hyphaeRegressed: 0,
    mushroomsFruited: 0,
    nodeCount: 0,
    tipCount: 0,
    dockedLinks: 0,
    linkedPlants: 0,
  };
  engine.genets.push(genet);
  if (engine.ledgerActive) {
    // A runtime spore inoculation imports its founding reserve/pools.
    engine.recordFlux('carbon', 'fungalImport', genet.reserveCarbon, 'in');
    engine.recordFlux('nitrogen', 'fungalImport', genet.nitrogenPool, 'in');
    engine.recordFlux('phosphorus', 'fungalImport', genet.phosphorusPool, 'in');
    engine.recordFlux('water', 'fungalImport', genet.waterPool, 'in');
  }
  return genet;
}

/** Maximum genets (spores + established) a world carries. */
export const MAX_GENETS = 28;

/**
 * Inoculate a fungal spore at a soil cell: a genet with a small founding
 * reserve and NO hyphae. It germinates only when moisture, organic
 * matter and (ideally) a host root suit it — see updateSporeGermination.
 * Presets, the spore brush and mushroom spore rain all start here;
 * networks are grown, never pre-built.
 */
export function spawnFungalSpore(engine: TerrariumEngine, gx: number, gy: number): FungalGenet | null {
  if (engine.genets.length >= MAX_GENETS) return null;
  const x = clamp(gx, 6, engine.width - 7);
  const sy = engine.surfaceY[Math.round(x)];
  const y = clamp(Math.max(sy + 2, gy), sy + 2, engine.height - 10);
  if (!engine.isSolid(Math.floor(x), Math.floor(y))) return null;
  const colonyId = engine.nextColonyId++;
  return createGenet(engine, colonyId, x, y, 0, 'spore');
}

/** Founding hyphae for a germinating genet: root node plus arms. */
function foundingHyphae(engine: TerrariumEngine, genet: FungalGenet, x: number, y: number): void {
  const colonyId = genet.id;
  const root: HyphaNode = {
    id: engine.nextHyphaId++,
    x,
    y,
    parentId: null,
    depth: 0,
    thickness: 1.8 * SCALE.hypha,
    age: 0,
    energy: 1.0,
    isTip: false,
    angle: Math.PI * 0.5,
    colonyId,
    phase: 'Germ',
    dockedPlantId: null,
    anastomosisTargetId: null,
    order: 0,
    segLength: 1,
    growProgress: 1,
  };
  addHyphaNode(engine, root);
  const arms = 4 + (colonyId % 2);
  for (let k = 0; k < arms; k++) {
    const ang = (k / arms) * Math.PI * 2 + (engine.rng.fungi.next() - 0.5) * 0.35;
    const nx = clamp(root.x + Math.cos(ang) * 2.2, 3, engine.width - 4);
    const ny = clamp(root.y + Math.sin(ang) * 1.7, engine.surfaceY[Math.floor(nx)] + 1.2, engine.height - 6);
    addHyphaNode(engine, {
      id: engine.nextHyphaId++,
      x: nx,
      y: ny,
      parentId: root.id,
      depth: 1,
      thickness: 1.35 * SCALE.hypha,
      age: 0,
      energy: 0.92,
      isTip: true,
      angle: ang,
      colonyId,
      phase: 'Branching',
      dockedPlantId: null,
      anastomosisTargetId: null,
      order: 0,
      segLength: Math.hypot(nx - root.x, ny - root.y),
      growProgress: 0,
    });
  }
}

/**
 * Spore germination. Suitability combines moisture fit to the genet's
 * optimum, local organic matter, temperature and host-root proximity.
 * Good sites germinate in ~10-30 sim-seconds alongside the seedlings;
 * dry/mineral sites wait (spore bank), slowly respiring reserve. While
 * germinating, the germ tube forages organic matter at the spore cell
 * into reserve — accounted carbon, not free mass — so the young network
 * can afford its first hyphae. A fully regressed network returns to
 * 'dormant' and can re-germinate from its spore bank.
 */
export function updateSporeGermination(engine: TerrariumEngine, dt: number): void {
  const act = engine.params.myceliumActivity / 100;
  let foragedReserve = 0;
  let foragedRespired = 0;
  for (const genet of engine.genets) {
    if (genet.stage === 'established') continue;
    genet.age += dt;
    const gx = clamp(Math.floor(genet.sporeX), 0, engine.width - 1);
    const gy = clamp(Math.floor(genet.sporeY), 0, engine.height - 1);
    const ci = engine.idx(gx, gy);
    const moistureFit = clamp(1 - Math.abs(engine.moisture[ci] - genet.moistureOptimum) * 1.5, 0, 1);
    const organicFit = clamp(engine.organic[ci] / 0.45, 0, 1);
    let hostFit = 0.25;
    for (const plant of engine.plants) {
      const d = Math.abs(plant.baseX - genet.sporeX);
      if (d < 34) hostFit = Math.max(hostFit, 1 - d / 40);
    }
    const tempFit = clamp(0.35 + (engine.params.temperature / 100) * 0.85, 0.2, 1.15);
    const phFit = fungalPhResponse(engine.phField[ci], genet.phOptimum);
    const suitability = (moistureFit * 0.45 + organicFit * 0.3 + hostFit * 0.25) * (0.45 + 0.55 * phFit);

    if (act <= 0.02) {
      // Switched off: spores wait, respiring reserve very slowly.
      const respired = Math.min(genet.reserveCarbon, dt * 0.0004);
      genet.reserveCarbon -= respired;
      foragedRespired += respired;
      continue;
    }
    if (suitability > 0.42 && engine.moisture[ci] > 0.22) {
      genet.stage = 'germinating';
      genet.germination += dt * act * tempFit * (0.012 + suitability * 0.075);
      // Germ-tube foraging on local organic matter.
      const reserveRoom = Math.max(0, 0.9 - genet.reserveCarbon);
      const consumed = Math.min(
        engine.organic[ci] * 0.5,
        reserveRoom / 0.68,
        dt * 0.006 * act * (0.4 + genet.saprotrophy) * suitability,
      );
      if (consumed > 0) {
        engine.organic[ci] -= consumed;
        const assimilated = consumed * 0.68;
        genet.reserveCarbon += assimilated;
        genet.saprotrophicCarbon += assimilated;
        foragedReserve += assimilated;
        foragedRespired += consumed - assimilated;
      }
    } else {
      // Unsuitable: progress stalls/decays, reserve slowly respires.
      genet.germination = Math.max(0, genet.germination - dt * 0.004);
      if (genet.germination === 0 && genet.stage === 'germinating') genet.stage = 'spore';
      const respired = Math.min(genet.reserveCarbon, dt * 0.0007);
      genet.reserveCarbon -= respired;
      foragedRespired += respired;
    }
    if (genet.germination >= 1) {
      genet.stage = 'established';
      genet.germination = 1;
      genet.starvation = 0;
      foundingHyphae(engine, genet, genet.sporeX, genet.sporeY);
      updateMyceliumField(engine);
    }
  }
  if (foragedReserve > 0) engine.recordFluxKey('carbon.fungalSaprotrophy', 'carbon', foragedReserve, 'internal');
  if (foragedRespired > 0) engine.recordFluxKey('carbon.fungalRespiration', 'carbon', foragedRespired, 'out');
}

/**
 * Established-colony spawn with pre-grown hyphae. Retained for tests and
 * snapshot synthesis; presets/brush/spore-rain use spawnFungalSpore.
 */
export function spawnMyceliumColony(engine: TerrariumEngine, gx: number, gy: number, initialSteps = 16): void {
  const x = clamp(gx, 6, engine.width - 7);
  const sy = engine.surfaceY[Math.round(x)];
  const y = clamp(Math.max(sy + 2, gy), sy + 2, engine.height - 10);
  if (!engine.isSolid(Math.floor(x), Math.floor(y))) return;
  const colonyId = engine.nextColonyId++;
  const genet = createGenet(engine, colonyId, x, y, initialSteps);
  foundingHyphae(engine, genet, x, y);
  for (let s = 0; s < initialSteps; s++) {
    growHyphaeBatch(engine, 0.22, true, colonyId);
  }
  updateMyceliumField(engine);
}

export function addHyphaNode(engine: TerrariumEngine, node: HyphaNode): void {
  if (node.bornAt === undefined) node.bornAt = engine.simTime;
  // Structural carbon is paid from the genet's reserve. Callers gate
  // growth on affordability; founding nodes are covered by the spore
  // endowment. Any shortfall is an accounted import, never free mass.
  const genet = engine.genetById(node.colonyId);
  if (genet) {
    const paid = Math.min(genet.reserveCarbon, HYPHA_CARBON);
    genet.reserveCarbon -= paid;
    genet.biomass += HYPHA_CARBON;
    genet.nodeCount++;
    genet.hyphaeGrown++;
    if (paid < HYPHA_CARBON && engine.ledgerActive) {
      engine.recordFlux('carbon', 'fungalImport', HYPHA_CARBON - paid, 'in');
    }
    if (paid > 0) engine.recordFluxKey('carbon.fungalGrowth', 'carbon', paid, 'internal');
  }
  engine.hyphae.push(node);
  if (node.dockedPlantId !== null) engine.dockedHyphaCount++;
  engine.hyphaMap.set(node.id, node);
  if (node.parentId !== null) {
    let arr = engine.hyphaChildren.get(node.parentId);
    if (!arr) {
      arr = [];
      engine.hyphaChildren.set(node.parentId, arr);
    }
    arr.push(node.id);
  }
}

/**
 * Periodic fungal economy tick (every ~0.7 sim-seconds, not per frame):
 * census genets, absorb nutrients/water from rich/wet source cells,
 * pay maintenance (regressing hyphae when starved or switched off),
 * then allocate source-sink transport to linked plants. Plants pay
 * carbon for delivery (mature hosts also pay a standing allocation);
 * seedlings/shaded plants receive a nurse discount and can receive a
 * direct carbon subsidy funded by mature hosts + saprotrophic income.
 * Every transfer moves mass between tracked pools.
 */
export function updateFungalEconomy(engine: TerrariumEngine, dt: number): void {
  const act = engine.params.myceliumActivity / 100;
  if (engine.genets.length === 0) return;
  const genetMap = new Map(engine.genets.map((g) => [g.id, g]));
  const plantById = new Map(engine.plants.map((p) => [p.id, p]));

  interface Bundle {
    genet: FungalGenet;
    plant: Plant;
    links: number;
    depthSum: number;
    sampleNodeId: number;
  }
  const bundles = new Map<string, Bundle>();
  const linkedSets = new Map<number, Set<number>>();
  const centroid = new Map<number, { x: number; y: number; n: number }>();
  for (const genet of engine.genets) {
    genet.nodeCount = 0;
    genet.tipCount = 0;
    genet.dockedLinks = 0;
  }

  let nitrogenUptake = 0;
  let phosphorusUptake = 0;
  let waterUptake = 0;
  let saproReserve = 0;
  let saproRespired = 0;
  let saproNitrogen = 0;
  let saproPhosphorus = 0;
  const samplePhase = engine.fungalSampleOffset % 7;
  engine.fungalSampleOffset++;

  // Link formation: existing hyphae dock onto roots they now touch as
  // roots grow, not only at the moment a hyphal tip is created. A
  // rotating sparse sample keeps this cheap at network cap.
  if (act > 0.02) {
    const plantBuckets = new Map<number, Plant[]>();
    for (const plant of engine.plants) {
      const bucket = Math.floor(plant.baseX / 16);
      let list = plantBuckets.get(bucket);
      if (!list) {
        list = [];
        plantBuckets.set(bucket, list);
      }
      list.push(plant);
    }
    for (let hi = samplePhase; hi < engine.hyphae.length; hi += 13) {
      const h = engine.hyphae[hi];
      if (h.dockedPlantId !== null) continue;
      const bucket = Math.floor(h.x / 16);
      const nearby = [
        ...(plantBuckets.get(bucket - 1) ?? []),
        ...(plantBuckets.get(bucket) ?? []),
        ...(plantBuckets.get(bucket + 1) ?? []),
      ].sort((a, b) => a.id - b.id);
      for (const plant of nearby) {
        if (Math.abs(plant.baseX - h.x) > 26) continue;
        let docked = false;
        for (const root of plant.roots) {
          if (Math.hypot(root.x - h.x, root.y - h.y) < 6.5) {
            h.dockedPlantId = plant.id;
            h.phase = 'Mycorrhizal';
            engine.dockedHyphaCount++;
            if (!root.mycorrhizal) {
              root.mycorrhizal = true;
              plant.mycorrhizalLinks++;
            }
            docked = true;
            break;
          }
        }
        if (docked) break;
      }
    }
  }

  for (let hi = 0; hi < engine.hyphae.length; hi++) {
    const h = engine.hyphae[hi];
    const genet = genetMap.get(h.colonyId);
    if (!genet) continue;
    genet.nodeCount++;
    if (h.isTip) genet.tipCount++;
    let c = centroid.get(genet.id);
    if (!c) {
      c = { x: 0, y: 0, n: 0 };
      centroid.set(genet.id, c);
    }
    c.x += h.x;
    c.y += h.y;
    c.n++;
    // Local hyphal vigour follows genet reserve health (renderer alpha).
    const ci = engine.idx(
      clamp(Math.floor(h.x), 0, engine.width - 1),
      clamp(Math.floor(h.y), 0, engine.height - 1),
    );
    const vigor = clamp(genet.reserveCarbon / (0.4 + Math.max(1, genet.nodeCount) * 0.0011), 0, 1.1);
    h.energy = clamp(0.22 + vigor * 0.68 + engine.organic[ci] * 0.14, 0.05, 1.2);
    // Main axes mature into cords/rhizomorphs: order-0 segments
    // thicken with age, frontier laterals stay fine.
    if ((h.order ?? 0) === 0 && h.age > 14) {
      h.thickness = Math.min(2.3 * SCALE.hypha, h.thickness + dt * 0.006);
      if (h.depth >= 6) h.phase = h.dockedPlantId !== null ? 'Mycorrhizal' : 'Rhizomorph';
    }

    if (h.dockedPlantId !== null) {
      const plant = plantById.get(h.dockedPlantId);
      if (plant) {
        genet.dockedLinks++;
        let set = linkedSets.get(genet.id);
        if (!set) {
          set = new Set();
          linkedSets.set(genet.id, set);
        }
        set.add(plant.id);
        const key = `${genet.id}:${plant.id}`;
        let bundle = bundles.get(key);
        if (!bundle) {
          bundle = { genet, plant, links: 0, depthSum: 0, sampleNodeId: h.id };
          bundles.set(key, bundle);
        }
        bundle.links++;
        bundle.depthSum += h.depth;
      }
    }

    // Sparse source sampling: roughly one hypha in seven forages this
    // tick, rotating phase, so transport stays cheap at network cap.
    if (act > 0.02 && hi % 7 === samplePhase) {
      const mat = engine.material[ci];
      if (mat !== Material.Air && mat !== Material.Bedrock) {
        const moistureFit = clamp(1 - Math.abs(engine.moisture[ci] - genet.moistureOptimum) * 1.1, 0.15, 1) *
          fungalPhResponse(engine.phField[ci], genet.phOptimum);
        // Source uptake: nitrogen from rich cells, phosphorus mined
        // even from poorer cells (hyphae + phosphatases reach sorbed
        // P roots cannot) — the fungal P service plants pay for.
        const poolCap = 0.35 + genet.nodeCount * 0.0009;
        const nitrogenRoom = Math.max(0, poolCap * NITROGEN_SHARE - genet.nitrogenPool);
        const nitrogenExcess = Math.max(0, engine.nitrogen[ci] - 0.17);
        if (nitrogenExcess > 0 && nitrogenRoom > 0) {
          const take = Math.min(
            nitrogenRoom,
            engine.nitrogen[ci] * 0.5,
            nitrogenExcess * 0.00016 * dt * act * (0.5 + genet.saprotrophy) * moistureFit,
          );
          if (take > 0) {
            engine.nitrogen[ci] -= take;
            genet.nitrogenPool += take;
            nitrogenUptake += take;
          }
        }
        const phosphorusRoom = Math.max(0, poolCap * PHOSPHORUS_SHARE * 1.6 - genet.phosphorusPool);
        const phosphorusExcess = Math.max(0, engine.phosphorus[ci] - 0.035);
        if (phosphorusExcess > 0 && phosphorusRoom > 0) {
          const take = Math.min(
            phosphorusRoom,
            engine.phosphorus[ci] * 0.5,
            phosphorusExcess * 0.0007 * dt * act * (0.5 + genet.saprotrophy) * moistureFit,
          );
          if (take > 0) {
            engine.phosphorus[ci] -= take;
            genet.phosphorusPool += take;
            phosphorusUptake += take;
          }
        }
        const waterRoom = Math.max(0, 0.3 + genet.nodeCount * 0.0007 - genet.waterPool);
        const waterExcess = Math.max(0, engine.moisture[ci] - 0.52);
        if (waterExcess > 0 && waterRoom > 0) {
          const take = Math.min(
            waterRoom,
            Math.max(0, engine.moisture[ci] - 0.42) * 0.5,
            waterExcess * 0.0005 * dt * act * moistureFit,
          );
          if (take > 0) {
            engine.moisture[ci] -= take;
            genet.waterPool += take;
            waterUptake += take;
          }
        }
        // Direct enzymatic foraging on rich organic matter, supplementing
        // the decomposition-capture income in updateBiogeochemistry.
        const reserveRoom = Math.max(0, 0.7 + genet.nodeCount * 0.0013 - genet.reserveCarbon);
        const organicExcess = Math.max(0, engine.organic[ci] - 0.42);
        if (organicExcess > 0 && reserveRoom > 0) {
          const consumed = Math.min(
            engine.organic[ci] * 0.5,
            organicExcess * 0.0002 * dt * act * (0.4 + genet.saprotrophy) * moistureFit,
          );
          if (consumed > 0) {
            engine.organic[ci] -= consumed;
            const assimilated = Math.min(reserveRoom, consumed * 0.68);
            genet.reserveCarbon += assimilated;
            genet.saprotrophicCarbon += assimilated;
            saproReserve += assimilated;
            saproRespired += consumed - assimilated;
            const poolRoom = Math.max(0, 0.35 + genet.nodeCount * 0.0009 - genet.nitrogenPool - genet.phosphorusPool);
            const mineralised = Math.min(poolRoom, consumed * 0.22);
            genet.nitrogenPool += mineralised * NITROGEN_SHARE;
            genet.phosphorusPool += mineralised * PHOSPHORUS_SHARE;
            saproNitrogen += mineralised * NITROGEN_SHARE;
            saproPhosphorus += mineralised * PHOSPHORUS_SHARE;
          }
        }
      }
    }
  }
  for (const genet of engine.genets) {
    genet.linkedPlants = linkedSets.get(genet.id)?.size ?? 0;
    genet.biomass = genet.nodeCount * HYPHA_CARBON;
  }
  if (nitrogenUptake > 0) engine.recordFluxKey('nitrogen.fungalUptake', 'nitrogen', nitrogenUptake, 'internal');
  if (phosphorusUptake > 0) engine.recordFluxKey('phosphorus.fungalUptake', 'phosphorus', phosphorusUptake, 'internal');
  if (waterUptake > 0) engine.recordFluxKey('water.fungalUptake', 'water', waterUptake, 'internal');
  if (saproReserve > 0) engine.recordFluxKey('carbon.fungalSaprotrophy', 'carbon', saproReserve, 'internal');
  if (saproRespired > 0) engine.recordFluxKey('carbon.fungalRespiration', 'carbon', saproRespired, 'out');
  if (saproNitrogen > 0) engine.recordFluxKey('nitrogen.fungalMineralisation', 'nitrogen', saproNitrogen, 'in');
  if (saproPhosphorus > 0) engine.recordFluxKey('phosphorus.fungalMineralisation', 'phosphorus', saproPhosphorus, 'in');

  // Maintenance, starvation and regression. Switching mycelium activity
  // off does not freeze the network for free: it starves and regresses.
  let maintenanceOut = 0;
  for (const genet of engine.genets) {
    genet.age += dt;
    if (genet.nodeCount === 0) continue;
    const due = genet.nodeCount * 0.000011 * dt * (0.65 + 0.35 * act);
    const paid = Math.min(genet.reserveCarbon, due);
    genet.reserveCarbon -= paid;
    genet.maintenancePaid += paid;
    maintenanceOut += paid;
    const deficit = due > 0 ? 1 - paid / due : 0;
    genet.starvation = clamp(
      genet.starvation + deficit * dt * 0.09 - (deficit === 0 ? dt * 0.012 : 0),
      0,
      1,
    );
    const reserveRatio = genet.reserveCarbon / (0.35 + genet.nodeCount * 0.0012);
    if (act <= 0.02 || genet.starvation > 0.22 || reserveRatio < 0.16) {
      const rate = act <= 0.02 ? 0.011 : 0.006 + genet.starvation * 0.014;
      const budget = Math.max(1, Math.ceil(genet.nodeCount * dt * rate));
      pruneHyphae(engine, genet, budget);
    }
  }
  if (maintenanceOut > 0) {
    engine.recordFluxKey('carbon.fungalMaintenance', 'carbon', maintenanceOut, 'out');
  }

  // Earned support decays without continuing trade.
  const supportDecay = Math.exp(-dt * (act <= 0.02 ? 0.12 : 0.03));
  for (const plant of engine.plants) plant.fungalSupport *= supportDecay;
  if (act <= 0.02 || bundles.size === 0) return;

  // Source-sink allocation per genet, rationed by pool/reserve supply.
  const bundlesPerPlant = new Map<number, number>();
  for (const bundle of bundles.values()) {
    bundlesPerPlant.set(bundle.plant.id, (bundlesPerPlant.get(bundle.plant.id) ?? 0) + 1);
  }
  interface Want {
    bundle: Bundle;
    conductance: number;
    nitrogen: number;
    phosphorus: number;
    water: number;
    carbonSubsidy: number;
    nurseDiscount: number;
  }
  const wantsByGenet = new Map<number, Want[]>();
  for (const bundle of bundles.values()) {
    const { genet, plant } = bundle;
    const c = centroid.get(genet.id);
    const distance = c && c.n > 0 ? Math.hypot(plant.baseX - c.x / c.n, plant.baseY - c.y / c.n) : 40;
    const conductance = fungalConductance(
      bundle.links,
      distance,
      bundle.depthSum / Math.max(1, bundle.links),
      genet.tradeEfficiency,
    );
    if (conductance <= 0.01) continue;
    const nurseDiscount =
      plant.maturity < 0.28 ? 0.55 : plant.stressLight > 0.25 ? 0.35 : plant.health < 0.75 ? 0.25 : 0;
    // Per-nutrient demand: deficit against each buffer target, with
    // extra demand for whichever nutrient Liebig-limits the plant.
    const target = plant.nutrientTarget || 0.75;
    const nitrogenDeficit = Math.max(0, target * NITROGEN_SHARE - plant.nitrogenBuffer);
    const phosphorusDeficit = Math.max(0, target * PHOSPHORUS_SHARE - plant.phosphorusBuffer);
    const nitrogenRate =
      (nitrogenDeficit * 0.032 + plant.biomass * 0.000025 * NITROGEN_SHARE +
        plant.stressNutrient * 0.008 * (plant.limitingNutrient === 'nitrogen' ? 1.6 : 0.7)) *
      (1 + nurseDiscount);
    const phosphorusRate =
      (phosphorusDeficit * 0.032 + plant.biomass * 0.000025 * PHOSPHORUS_SHARE +
        plant.stressNutrient * 0.008 * (plant.limitingNutrient === 'phosphorus' ? 1.6 : 0.7)) *
      (1 + nurseDiscount);
    const waterTarget = 0.55 + SPECIES_TRAITS[plant.species].waterNeed * 0.55;
    const waterRate =
      plant.stressWater > 0.03 || plant.waterBuffer < waterTarget * 0.78
        ? Math.max(0, waterTarget - plant.waterBuffer) * 0.03 + plant.stressWater * 0.016
        : 0;
    const carbonRate =
      plant.maturity < 0.3
        ? (0.00035 + plant.stressLight * 0.0013 + Math.max(0, 0.9 - plant.health) * 0.0011) *
          (1 - plant.maturity)
        : 0;
    const want: Want = {
      bundle,
      conductance,
      nitrogen: nitrogenRate * dt * conductance * act * 3.4,
      phosphorus: phosphorusRate * dt * conductance * act * 3.4,
      water: waterRate * dt * conductance * act * 1.4,
      carbonSubsidy: carbonRate * dt * conductance * act * 2.0,
      nurseDiscount,
    };
    let list = wantsByGenet.get(genet.id);
    if (!list) {
      list = [];
      wantsByGenet.set(genet.id, list);
    }
    list.push(want);
  }

  let tradeCarbon = 0;
  let tradeRespired = 0;
  let nitrogenDeliveredTotal = 0;
  let phosphorusDeliveredTotal = 0;
  let waterDelivered = 0;
  let carbonSubsidised = 0;
  for (const [genetId, wants] of wantsByGenet) {
    const genet = genetMap.get(genetId);
    if (!genet || genet.nodeCount === 0) continue;
    const totalNitrogenWant = wants.reduce((s, w) => s + w.nitrogen, 0);
    const totalPhosphorusWant = wants.reduce((s, w) => s + w.phosphorus, 0);
    const totalWaterWant = wants.reduce((s, w) => s + w.water, 0);
    const totalCarbonWant = wants.reduce((s, w) => s + w.carbonSubsidy, 0);
    const nitrogenSupply = Math.min(genet.nitrogenPool, genet.nitrogenPool * 0.3 * dt + totalNitrogenWant);
    const phosphorusSupply = Math.min(genet.phosphorusPool, genet.phosphorusPool * 0.3 * dt + totalPhosphorusWant);
    const waterSupply = Math.min(genet.waterPool, genet.waterPool * 0.3 * dt + totalWaterWant);
    const reserveFloor = 0.22 + genet.nodeCount * 0.00045;
    const carbonSupply = Math.min(
      Math.max(0, genet.reserveCarbon - reserveFloor),
      Math.max(0, genet.reserveCarbon - reserveFloor) * 0.1 + totalCarbonWant,
    );
    const poolFullness = clamp((genet.nitrogenPool + genet.phosphorusPool) / (0.35 + genet.nodeCount * 0.0009), 0, 1);
    const vigor = clamp(genet.reserveCarbon / (0.4 + genet.nodeCount * 0.0011), 0, 1.1);

    for (const want of wants) {
      const plant = want.bundle.plant;
      let nitrogen =
        totalNitrogenWant > 0 ? (want.nitrogen / totalNitrogenWant) * Math.min(totalNitrogenWant, nitrogenSupply) : 0;
      let phosphorus =
        totalPhosphorusWant > 0 ? (want.phosphorus / totalPhosphorusWant) * Math.min(totalPhosphorusWant, phosphorusSupply) : 0;
      let water =
        totalWaterWant > 0 ? (want.water / totalWaterWant) * Math.min(totalWaterWant, waterSupply) : 0;
      const subsidy =
        totalCarbonWant > 0 ? (want.carbonSubsidy / totalCarbonWant) * Math.min(totalCarbonWant, carbonSupply) : 0;
      nitrogen = Math.min(nitrogen, Math.max(0, 1.6 - plant.nitrogenBuffer));
      phosphorus = Math.min(phosphorus, Math.max(0, 1.6 - plant.phosphorusBuffer));
      water = Math.min(water, Math.max(0, 1.6 - plant.waterBuffer));

      const price = fungalNutrientPrice(poolFullness, genet.tradeEfficiency, want.nurseDiscount);
      // Phosphorus delivery costs more carbon per unit (mining sorbed
      // P is the expensive fungal service).
      const deliveryPrice = nitrogen * price + phosphorus * price * 1.25 + water * 0.22 * (1 - want.nurseDiscount);
      const standingAllocation =
        plant.maturity >= 0.35
          ? (plant.biomass * 0.000012 * want.conductance * plant.health * dt) /
            Math.max(1, bundlesPerPlant.get(plant.id) ?? 1)
          : 0;
      const paymentCap = plant.biomass * (plant.maturity < 0.28 ? 0.0035 : 0.0025);
      let payment = Math.min(paymentCap, deliveryPrice + standingAllocation);
      // Mature hosts that cannot pay get proportionally less delivery;
      // seedlings are subsidised by the network instead.
      if (plant.maturity >= 0.35 && deliveryPrice > 0 && payment < deliveryPrice) {
        const scale = payment / deliveryPrice;
        nitrogen *= scale;
        phosphorus *= scale;
        water *= scale;
        payment = Math.min(paymentCap, deliveryPrice * scale + standingAllocation);
      }
      payment = Math.min(payment, Math.max(0, plant.biomass * 0.25));
      if (payment > 0) {
        plant.biomass -= payment;
        plant.fungalCarbonPaid += payment;
        const respired = payment * 0.06;
        genet.reserveCarbon += payment - respired;
        genet.carbonReceived += payment;
        tradeCarbon += payment;
        tradeRespired += respired;
      }
      if (nitrogen > 0) {
        genet.nitrogenPool -= nitrogen;
        plant.nitrogenBuffer += nitrogen;
        plant.fungalNitrogenReceived += nitrogen;
        genet.nitrogenDelivered += nitrogen;
        nitrogenDeliveredTotal += nitrogen;
      }
      if (phosphorus > 0) {
        genet.phosphorusPool -= phosphorus;
        plant.phosphorusBuffer += phosphorus;
        plant.fungalPhosphorusReceived += phosphorus;
        genet.phosphorusDelivered += phosphorus;
        phosphorusDeliveredTotal += phosphorus;
      }
      if (water > 0) {
        genet.waterPool -= water;
        plant.waterBuffer += water;
        plant.fungalWaterReceived += water;
        genet.waterDelivered += water;
        waterDelivered += water;
      }
      if (subsidy > 0) {
        const actual = Math.min(subsidy, genet.reserveCarbon);
        genet.reserveCarbon -= actual;
        plant.biomass += actual;
        plant.fungalCarbonReceived += actual;
        genet.carbonSubsidised += actual;
        carbonSubsidised += actual;
      }
      const deliveredValue = (nitrogen + phosphorus * 1.55) * price + water * 0.3 + subsidy * 1.6;
      const supportTarget = clamp(want.conductance * vigor * 1.15 + deliveredValue * 18, 0, 1);
      plant.fungalSupport = Math.max(plant.fungalSupport, supportTarget);

      if (
        engine.pulses.length < MAX_PULSES &&
        (nitrogen + phosphorus > 0.0004 || payment > 0.0004) &&
        engine.rng.fungi.next() < 0.3
      ) {
        const node = engine.hyphaMap.get(want.bundle.sampleNodeId);
        if (node && node.parentId !== null) {
          const isCarbon = payment > (nitrogen + phosphorus) * price;
          engine.pulses.push({
            fromNodeId: isCarbon ? node.id : node.parentId,
            toNodeId: isCarbon ? node.parentId : node.id,
            t: 0,
            speed: 1.5 + engine.rng.fungi.next() * 1.3,
            kind: isCarbon ? 'carbon' : 'nutrient',
          });
        }
      }
    }
    // Reserve cap: excess trade income is respired, not hoarded.
    const reserveCap = 0.7 + genet.nodeCount * 0.0013;
    if (genet.reserveCarbon > reserveCap) {
      tradeRespired += genet.reserveCarbon - reserveCap;
      genet.reserveCarbon = reserveCap;
    }
  }
  if (tradeCarbon > 0) {
    engine.recordFluxKey('carbon.fungalTrade', 'carbon', tradeCarbon, 'internal');
    engine.recordFluxKey('biomass.fungalTrade', 'biomass', tradeCarbon, 'out');
  }
  if (tradeRespired > 0) engine.recordFluxKey('carbon.fungalRespiration', 'carbon', tradeRespired, 'out');
  if (nitrogenDeliveredTotal > 0) {
    engine.recordFluxKey('nitrogen.fungalDelivery', 'nitrogen', nitrogenDeliveredTotal, 'internal');
  }
  if (phosphorusDeliveredTotal > 0) {
    engine.recordFluxKey('phosphorus.fungalDelivery', 'phosphorus', phosphorusDeliveredTotal, 'internal');
  }
  if (waterDelivered > 0) engine.recordFluxKey('water.fungalDelivery', 'water', waterDelivered, 'internal');
  if (carbonSubsidised > 0) {
    engine.recordFluxKey('carbon.fungalSubsidy', 'carbon', carbonSubsidised, 'internal');
    engine.recordFluxKey('biomass.fungalSubsidy', 'biomass', carbonSubsidised, 'in');
  }
}

/** Regress up to `budget` hyphae of a starved genet, returning mass. */
export function pruneHyphae(engine: TerrariumEngine, genet: FungalGenet, budget: number): void {
  if (budget <= 0 || genet.nodeCount === 0) return;
  const candidates = engine.hyphae
    .filter((h) => h.colonyId === genet.id)
    .sort((a, b) => {
      const aLeaf = (engine.hyphaChildren.get(a.id)?.length ?? 0) === 0 ? 0 : 1;
      const bLeaf = (engine.hyphaChildren.get(b.id)?.length ?? 0) === 0 ? 0 : 1;
      if (aLeaf !== bLeaf) return aLeaf - bLeaf;
      const aDocked = a.dockedPlantId !== null ? 1 : 0;
      const bDocked = b.dockedPlantId !== null ? 1 : 0;
      if (aDocked !== bDocked) return aDocked - bDocked;
      return a.energy - b.energy || b.age - a.age;
    })
    .slice(0, budget);
  if (candidates.length === 0) return;
  const removedIds = new Set(candidates.map((h) => h.id));
  // Render-only ghosts so regression shrinks/fades instead of vanishing.
  for (const h of candidates) {
    const parent = h.parentId !== null ? engine.hyphaMap.get(h.parentId) : undefined;
    if (!parent || engine.hyphaGhosts.length >= 420) continue;
    engine.hyphaGhosts.push({
      x1: parent.x, y1: parent.y, x2: h.x, y2: h.y,
      hue: genet.hue, thickness: h.thickness,
      startedAt: engine.simTime, expiresAt: engine.simTime + 1.6,
    });
  }
  const nodesBefore = Math.max(1, genet.nodeCount);
  let carbonReturned = 0;
  let carbonRespired = 0;
  let nitrogenReturned = 0;
  let phosphorusReturned = 0;
  let waterReturned = 0;
  for (const h of candidates) {
    const ci = engine.idx(
      clamp(Math.floor(h.x), 0, engine.width - 1),
      clamp(Math.floor(h.y), 0, engine.height - 1),
    );
    const structural = HYPHA_CARBON;
    const toSoil = structural * 0.55;
    const overflow = engine.addToField(engine.organic, ci, toSoil);
    carbonReturned += toSoil - overflow;
    carbonRespired += structural - toSoil + overflow;
    const nitrogenShare = (genet.nitrogenPool / nodesBefore) * 0.7;
    if (nitrogenShare > 0) {
      genet.nitrogenPool -= nitrogenShare;
      const nOverflow = engine.addToField(engine.nitrogen, ci, nitrogenShare);
      nitrogenReturned += nitrogenShare - nOverflow;
      if (nOverflow > 0) engine.recordFlux('nitrogen', 'clampOverflow', nOverflow, 'out');
    }
    const phosphorusShare = (genet.phosphorusPool / nodesBefore) * 0.7;
    if (phosphorusShare > 0) {
      genet.phosphorusPool -= phosphorusShare;
      const pOverflow = engine.addToField(engine.phosphorus, ci, phosphorusShare);
      phosphorusReturned += phosphorusShare - pOverflow;
      if (pOverflow > 0) engine.recordFlux('phosphorus', 'clampOverflow', pOverflow, 'out');
    }
    const waterShare = (genet.waterPool / nodesBefore) * 0.7;
    if (waterShare > 0) {
      genet.waterPool -= waterShare;
      const wOverflow = engine.addToField(engine.moisture, ci, waterShare);
      waterReturned += waterShare - wOverflow;
      if (wOverflow > 0) engine.recordFlux('water', 'clampOverflow', wOverflow, 'out');
    }
    if (h.dockedPlantId !== null) engine.dockedHyphaCount--;
  }
  engine.hyphae = engine.hyphae.filter((h) => !removedIds.has(h.id));
  engine.pulses = engine.pulses.filter(
    (p) => !removedIds.has(p.fromNodeId) && !removedIds.has(p.toNodeId),
  );
  engine.hyphaMap.clear();
  engine.hyphaChildren.clear();
  for (const h of engine.hyphae) {
    engine.hyphaMap.set(h.id, h);
    if (h.parentId !== null && !removedIds.has(h.parentId)) {
      let arr = engine.hyphaChildren.get(h.parentId);
      if (!arr) {
        arr = [];
        engine.hyphaChildren.set(h.parentId, arr);
      }
      arr.push(h.id);
    }
  }
  genet.nodeCount = Math.max(0, genet.nodeCount - candidates.length);
  genet.biomass = genet.nodeCount * HYPHA_CARBON;
  genet.hyphaeRegressed += candidates.length;
  if (genet.nodeCount === 0 && genet.stage === 'established') {
    // Fully regressed: back to the spore bank, able to re-germinate.
    genet.stage = 'dormant';
    genet.germination = 0.35;
    genet.starvation = 0;
  }
  if (carbonReturned > 0) engine.recordFluxKey('carbon.fungalRegression', 'carbon', carbonReturned, 'internal');
  if (carbonRespired > 0) engine.recordFluxKey('carbon.fungalRespiration', 'carbon', carbonRespired, 'out');
  if (nitrogenReturned > 0) engine.recordFluxKey('nitrogen.fungalRegression', 'nitrogen', nitrogenReturned, 'internal');
  if (phosphorusReturned > 0) engine.recordFluxKey('phosphorus.fungalRegression', 'phosphorus', phosphorusReturned, 'internal');
  if (waterReturned > 0) engine.recordFluxKey('water.fungalRegression', 'water', waterReturned, 'internal');
}

export function updateMycelium(engine: TerrariumEngine, dt: number): void {
  const act = engine.params.myceliumActivity / 100;
  // Prune expired render-only hypha ghosts (deterministic: simTime only).
  if (engine.hyphaGhosts.length > 0) {
    engine.hyphaGhosts = engine.hyphaGhosts.filter((g) => g.expiresAt > engine.simTime);
  }
  updateSporeGermination(engine, dt);
  // Tip extension advances in the model at a bounded speed (cells per
  // sim-second), scaled by activity. Tranche-7 smoothness fix:
  // tranche 6 eased a 3.2-5.4-cell section over 0.9 sim-seconds in the
  // renderer while children spawned from the parent's final endpoint
  // before it was drawn grown, so sections shot in and floated. Now
  // progress is sim state, children only spawn from nearly-extended
  // tips, and the renderer draws exactly this progress.
  if (act > 0.02) {
    for (const h of engine.hyphae) {
      const progress = h.growProgress ?? 1;
      if (progress < 1) {
        h.growProgress = Math.min(1, progress + (HYPHA_TIP_SPEED * dt * act) / Math.max(0.5, h.segLength ?? 2.6));
      }
    }
  }
  engine.fungalEconomyTimer += dt;
  if (engine.fungalEconomyTimer >= 0.7) {
    updateFungalEconomy(engine, engine.fungalEconomyTimer);
    engine.fungalEconomyTimer = 0;
  }
  if (act > 0.02) growHyphaeBatch(engine, dt * act, false);
  updateMyceliumField(engine);

  // Update mushrooms & fruiting bodies
  const fruitMul = engine.params.fruitingRate / 100;
  for (let i = engine.mushrooms.length - 1; i >= 0; i--) {
    const m = engine.mushrooms[i];
    m.age += dt;
    if (m.variant === 'bracket' && m.attachedTreeId) {
      // Keep shelf fungi glued to their host trunk
      const tree = engine.plants.find((p) => p.id === m.attachedTreeId);
      if (tree) {
        const tn = tree.nodes.find((n) => n.kind === 'stem' && n.depth >= 1 && n.depth <= 3);
        if (tn) {
          m.x = tn.x;
          m.y = tn.y;
        }
      }
      m.maturity = Math.min(1, m.maturity + dt * 0.025 * act * fruitMul);
      continue;
    }

    const gx = clamp(Math.floor(m.x), 0, engine.width - 1);
    m.y = lerp(m.y, engine.surfaceY[gx], dt * 2.5);
    const moist = engine.moisture[engine.idx(gx, Math.min(engine.height - 1, engine.surfaceY[gx]))];
    const hostGenet = engine.genetById(m.colonyId);
    const starved = !hostGenet || hostGenet.starvation > 0.45 || hostGenet.nodeCount === 0;
    if (moist > 0.25 && !starved) m.maturity = Math.min(1, m.maturity + dt * 0.05 * act * fruitMul);
    else m.maturity -= dt * (starved ? 0.045 : 0.015);

    if (m.maturity > 0.78 && m.sporesReleased < 6 && engine.rng.fungi.next() < 0.09 * dt) {
      m.sporesReleased++;
      for (let k = 0; k < 2; k++) {
        if (engine.spores.length < MAX_SPORES) {
          engine.spores.push({
            x: m.x + (engine.rng.fungi.next() - 0.5) * 3,
            y: m.y - m.targetHeight * m.maturity * 0.85,
            vx: engine.getWindAt(m.y) * 0.4 + (engine.rng.fungi.next() - 0.5) * 4,
            vy: -(3.2 + engine.rng.fungi.next() * 2.8),
            life: 0,
            maxLife: 11 + engine.rng.fungi.next() * 6,
            size: (0.75 + engine.rng.fungi.next() * 0.5) * SCALE.particle,
            kind: 'fungal',
          });
        }
      }
    }
    if (m.age > 140 || m.maturity <= 0.02) {
      // The fruiting body's carbon returns to the soil surface cell.
      const ci = engine.idx(gx, Math.min(engine.height - 1, engine.surfaceY[gx]));
      const overflow = engine.addToField(engine.organic, ci, MUSHROOM_CARBON);
      if (overflow > 0) engine.recordFlux('carbon', 'clampOverflow', overflow, 'out');
      engine.recordFlux('carbon', 'mushroomReturn', MUSHROOM_CARBON - overflow, 'internal');
      engine.mushrooms.splice(i, 1);
    }
  }

  if (engine.mushrooms.length < MAX_MUSHROOMS && engine.hyphae.length > 60 && engine.rng.fungi.next() < 0.5 * act * fruitMul * dt) {
    const sample = engine.hyphae[Math.floor(engine.rng.fungi.next() * engine.hyphae.length)];
    const sampleGenet = engine.genetById(sample.colonyId);
    // Fruiting is gated on surplus: only a genet holding reserve above
    // its maintenance floor (and not starving) can build a fruiting body.
    if (
      !sampleGenet ||
      sampleGenet.stage !== 'established' ||
      sampleGenet.starvation > 0.3 ||
      sampleGenet.reserveCarbon < FRUITING_RESERVE_FLOOR + MUSHROOM_CARBON + sampleGenet.nodeCount * 0.0006
    ) {
      return;
    }
    const gx = clamp(Math.floor(sample.x), 3, engine.width - 4);
    const sy = engine.surfaceY[gx];
    if (engine.surfaceWater[gx] < 0.15 && sample.y - sy < 21 && sample.y - sy > 0.8) {
      const idx = engine.idx(gx, sy);
      if (engine.moisture[idx] > 0.3) {
        let crowded = false;
        for (const em of engine.mushrooms) {
          if (em.variant !== 'bracket' && Math.abs(em.x - gx) < 5.2) {
            crowded = true;
            break;
          }
        }
        if (!crowded) {
          const variants: MushroomVariant[] = ['bonnet', 'chanterelle', 'amanita', 'morel', 'coral'];
          spawnMushroom(engine, gx + (engine.rng.fungi.next() - 0.5) * 1.2, sy, sample.colonyId, variants[Math.floor(engine.rng.fungi.next() * variants.length)], 0.08);
        }
      }
    }
  }
}

export function spawnMushroom(engine: TerrariumEngine, 
  x: number,
  y: number,
  colonyId: number,
  variant: MushroomVariant,
  initialMaturity: number,
): void {
  // Resolve preset/hand-placed colony ids to a living genet (nearest by
  // territory centroid proxy: first genet if none match).
  let genet = engine.genetById(colonyId);
  if (!genet && engine.genets.length > 0) {
    genet = engine.genets.reduce((best, g) =>
      g.nodeCount > best.nodeCount ? g : best,
    );
    colonyId = genet.id;
  }
  if (genet) {
    // Fruiting bodies are built from genet reserve carbon. A shortfall
    // during preset construction is part of initial storage; at runtime
    // it is an accounted fungal import rather than free carbon.
    const taken = Math.min(genet.reserveCarbon, MUSHROOM_CARBON);
    genet.reserveCarbon -= taken;
    genet.mushroomsFruited++;
    engine.recordFlux('carbon', 'mushroomGrowth', taken, 'internal');
    if (taken < MUSHROOM_CARBON && engine.ledgerActive) {
      engine.recordFlux('carbon', 'fungalImport', MUSHROOM_CARBON - taken, 'in');
    }
  } else if (engine.ledgerActive) {
    engine.recordFlux('carbon', 'fungalImport', MUSHROOM_CARBON, 'in');
  }
  engine.mushrooms.push({
    id: engine.nextMushroomId++,
    x,
    y,
    colonyId,
    age: 0,
    maturity: initialMaturity,
    targetHeight: (variant === 'morel' ? 7.2 + engine.rng.fungi.next() * 2.5 : variant === 'coral' ? 5.6 + engine.rng.fungi.next() * 2 : 5.2 + engine.rng.fungi.next() * 3.6) * SCALE.mushroom,
    capRadius: (variant === 'amanita' ? 3.4 + engine.rng.fungi.next() * 1.2 : variant === 'chanterelle' ? 3.0 + engine.rng.fungi.next() * 1.0 : 2.3 + engine.rng.fungi.next() * 1.1) * SCALE.mushroom,
    lean: (engine.rng.fungi.next() - 0.5) * 0.35,
    hueShift: (engine.rng.fungi.next() - 0.5) * 14,
    variant,
    sporesReleased: 0,
  });
}

export function growHyphaeBatch(engine: TerrariumEngine, dt: number, fastInit: boolean, onlyColonyId?: number): void {
  if (engine.hyphae.length >= MAX_HYPHAE) return;
  const tips: HyphaNode[] = [];
  for (const h of engine.hyphae) {
    h.age += dt;
    if (onlyColonyId !== undefined && h.colonyId !== onlyColonyId) continue;
    if (h.isTip && h.depth < 44 && h.energy > 0.08 && (fastInit || (h.growProgress ?? 1) >= 0.92)) tips.push(h);
  }

  const anastProb = (engine.params.anastomosisRate / 100) * 0.58;
  const establishedGenets = engine.genets.reduce(
    (sum, g) => sum + (g.stage === 'established' ? 1 : 0),
    0,
  );
  const limit = fastInit
    ? Math.min(tips.length, 20)
    : Math.min(
        tips.length,
        Math.max(2, Math.round(dt * 18 * (1 + Math.min(6, establishedGenets) * 0.45))),
      );
  const genetMap = new Map(engine.genets.map((g) => [g.id, g]));

  for (let k = 0; k < limit; k++) {
    if (engine.hyphae.length >= MAX_HYPHAE) break;
    const tip = tips[Math.floor(engine.rng.fungi.next() * tips.length)];
    if (!tip.isTip) continue;
    const genet = genetMap.get(tip.colonyId);
    if (!genet) continue;
    // Growth is paid from reserve and soft-capped by what the genet's
    // income/territory can support, so networks equilibrate below the
    // hard node cap instead of exploding to it everywhere.
    const reserveFloor = fastInit ? 0.25 : genet.nodeCount < 140 ? 0.05 + genet.nodeCount * 0.0004 : 0.18 + genet.nodeCount * 0.00055;
    if (genet.reserveCarbon < HYPHA_CARBON + reserveFloor) continue;
    const capacity =
      340 + genet.saprotrophy * 300 + genet.linkedPlants * 9 + genet.reserveCarbon * 50;
    if (genet.nodeCount > capacity * 1.15) continue;
    if (
      genet.nodeCount > capacity &&
      engine.rng.fungi.next() > Math.pow(capacity / genet.nodeCount, 2)
    ) {
      continue;
    }

    const gx = clamp(Math.floor(tip.x), 1, engine.width - 2);
    const gy = clamp(Math.floor(tip.y), 1, engine.height - 2);
    const ci = engine.idx(gx, gy);
    if (!fastInit && engine.moisture[ci] < 0.16) continue;

    let bestAngle = tip.angle + (engine.rng.fungi.next() - 0.5) * 0.85;
    let bestScore = -999;

    for (let c = 0; c < 4; c++) {
      // Direction wander: frequent small angle changes so hyphae
      // meander instead of running long and straight.
      const cand = tip.angle + (engine.rng.fungi.next() - 0.5) * 1.5;
      const dist = 1.7 + engine.rng.fungi.next() * 1.1;
      const tx = clamp(tip.x + Math.cos(cand) * dist, 2, engine.width - 3);
      const ty = clamp(tip.y + Math.sin(cand) * dist, 2, engine.height - 4);
      const ix = Math.floor(tx);
      const iy = Math.floor(ty);
      if (iy <= engine.surfaceY[ix] || engine.material[engine.idx(ix, iy)] === Material.Bedrock) continue;
      const ti = engine.idx(ix, iy);
      const depthPen = Math.max(0, iy - engine.surfaceY[ix] - 28) * 0.06;
      const owner = engine.myceliumOwnerField[ti];
      const territory =
        owner === genet.id
          ? engine.myceliumOwnerStrength[ti] * 0.18
          : owner !== 0
            ? -engine.myceliumOwnerStrength[ti] * (0.55 + genet.aggressiveness * 0.75)
            : 0;
      const moistureFit = 1 - Math.abs(engine.moisture[ti] - genet.moistureOptimum) * 0.85;
      // Chemotropism: toward organic matter, moisture fit, phosphorus
      // and nitrogen, away from anoxic saturation and own dense mat.
      const score =
        engine.organic[ti] * 1.45 +
        moistureFit * 0.95 +
        engine.phosphorus[ti] * 1.15 +
        engine.nitrogen[ti] * 0.4 +
        fungalPhResponse(engine.phField[ti], genet.phOptimum) * 0.4 +
        Math.abs(Math.cos(cand)) * 0.45 -
        depthPen -
        Math.max(0, 0.3 - engine.oxygenField[ti]) * 0.9 -
        engine.myceliumField[ti] * 0.5 +
        territory +
        engine.rng.fungi.next() * 0.25;
      if (score > bestScore) {
        bestScore = score;
        bestAngle = cand;
      }
    }
    if (bestScore < -500) {
      tip.isTip = false;
      continue;
    }

    // Shorter sections than tranche 6 (was 3.2-5.4 cells): dense
    // exploitation branching in rich soil, longer exploratory
    // segments in poor soil.
    const richness = clamp(engine.organic[ci] * 0.7 + engine.moisture[ci] * 0.3, 0, 1);
    const segLen = (1.25 + engine.rng.fungi.next() * 0.95) * (1.3 - richness * 0.5);
    const nx = clamp(tip.x + Math.cos(bestAngle) * segLen, 2, engine.width - 3);
    const ny = clamp(tip.y + Math.sin(bestAngle) * segLen, engine.surfaceY[Math.floor(nx)] + 0.9, engine.height - 4);

    // Boundary combat: growing into a rival's strong territory costs
    // both genets reserve; the weaker/less aggressive tip usually fails.
    if (!fastInit) {
      const targetIdx = engine.idx(Math.floor(nx), Math.floor(ny));
      const rivalId = engine.myceliumOwnerField[targetIdx];
      if (rivalId !== 0 && rivalId !== genet.id && engine.myceliumOwnerStrength[targetIdx] > 0.3) {
        const rival = genetMap.get(rivalId);
        if (rival) {
          const combatCost = 0.0025;
          const paidSelf = Math.min(genet.reserveCarbon, combatCost);
          const paidRival = Math.min(rival.reserveCarbon, combatCost);
          genet.reserveCarbon -= paidSelf;
          rival.reserveCarbon -= paidRival;
          engine.recordFluxKey(
            'carbon.fungalRespiration',
            'carbon',
            paidSelf + paidRival,
            'out',
          );
          const selfPower =
            genet.aggressiveness * 0.6 +
            clamp(genet.reserveCarbon / (0.4 + genet.nodeCount * 0.0011), 0, 1) * 0.4;
          const rivalPower =
            rival.aggressiveness * 0.6 +
            clamp(rival.reserveCarbon / (0.4 + rival.nodeCount * 0.0011), 0, 1) * 0.4 +
            engine.myceliumOwnerStrength[targetIdx] * 0.18;
          if (engine.rng.fungi.next() > selfPower / Math.max(0.05, selfPower + rivalPower)) {
            tip.energy = Math.max(0.04, tip.energy - 0.28);
            if (tip.energy <= 0.08) tip.isTip = false;
            continue;
          }
          rival.starvation = clamp(rival.starvation + 0.012, 0, 1);
        }
      }
    }

    const newNode: HyphaNode = {
      id: engine.nextHyphaId++,
      x: nx,
      y: ny,
      parentId: tip.id,
      depth: tip.depth + 1,
      thickness: Math.max(0.32, tip.thickness * 0.94),
      age: 0,
      energy: clamp(tip.energy * 0.96 + engine.organic[ci] * 0.14 + engine.moisture[ci] * 0.05, 0, 1.2),
      isTip: true,
      angle: bestAngle,
      colonyId: tip.colonyId,
      phase: tip.depth < 3 ? 'Germ' : (tip.order ?? 0) === 0 && tip.depth >= 8 ? 'Rhizomorph' : 'Branching',
      dockedPlantId: null,
      anastomosisTargetId: null,
      order: tip.order ?? 0,
      segLength: segLen,
      growProgress: fastInit ? 1 : 0,
      bend: (engine.rng.fungi.next() - 0.5) * segLen * 0.55,
    };

    if (!fastInit && engine.rng.fungi.next() < anastProb) {
      for (let hi = 0; hi < engine.hyphae.length; hi += 3) {
        const other = engine.hyphae[hi];
        // Anastomosis fuses only within a genet; rival genets exclude
        // each other at boundaries instead of merging networks.
        if (other.colonyId !== genet.id) continue;
        if (other.id === tip.id || other.id === tip.parentId) continue;
        const d = Math.hypot(other.x - nx, other.y - ny);
        if (d < 6.4 && d > 1.8) {
          newNode.anastomosisTargetId = other.id;
          newNode.phase = 'Rhizomorph';
          newNode.isTip = false;
          break;
        }
      }
    }

    // Dock onto plant roots
    for (const p of engine.plants) {
      if (Math.abs(p.baseX - nx) > 36) continue;
      for (const rn of p.roots) {
        if (Math.hypot(rn.x - nx, rn.y - ny) < 4.2) {
          if (!rn.mycorrhizal) {
            rn.mycorrhizal = true;
            p.mycorrhizalLinks++;
          }
          newNode.dockedPlantId = p.id;
          newNode.phase = 'Mycorrhizal';
          // Docking only creates the trade link; delivery itself is
          // allocated and paid for in the fungal economy tick.
          newNode.energy = Math.min(
            1.2,
            newNode.energy +
              clamp(genet.reserveCarbon / (0.4 + genet.nodeCount * 0.0011), 0, 1) * 0.22,
          );
          break;
        }
      }
      if (newNode.dockedPlantId !== null) break;
    }

    addHyphaNode(engine, newNode);
    tip.isTip = false;

    if (
      engine.hyphae.length < MAX_HYPHAE - 2 &&
      genet.reserveCarbon >= HYPHA_CARBON + reserveFloor &&
      engine.rng.fungi.next() < 0.3 + engine.organic[ci] * 0.42
    ) {
      // Lateral branch at a characteristic 35-60 degree angle, finer
      // than the parent axis (order + 1, diameter taper).
      const bAng = bestAngle + (engine.rng.fungi.next() < 0.5 ? 1 : -1) * (0.62 + engine.rng.fungi.next() * 0.45);
      const bx = clamp(tip.x + Math.cos(bAng) * (segLen * 0.88), 2, engine.width - 3);
      const by = clamp(tip.y + Math.sin(bAng) * (segLen * 0.88), engine.surfaceY[Math.floor(bx)] + 0.9, engine.height - 4);
      if (engine.material[engine.idx(Math.floor(bx), Math.floor(by))] !== Material.Bedrock) {
        addHyphaNode(engine, {
          id: engine.nextHyphaId++,
          x: bx,
          y: by,
          parentId: tip.id,
          depth: tip.depth + 1,
          thickness: Math.max(0.26, tip.thickness * 0.62),
          age: 0,
          energy: newNode.energy * 0.85,
          isTip: true,
          angle: bAng,
          colonyId: tip.colonyId,
          phase: 'Branching',
          dockedPlantId: null,
          anastomosisTargetId: null,
          order: (tip.order ?? 0) + 1,
          segLength: segLen * 0.88,
          growProgress: fastInit ? 1 : 0,
          bend: (engine.rng.fungi.next() - 0.5) * segLen * 0.5,
        });
      }
    }
  }
}

export function updateMyceliumField(engine: TerrariumEngine): void {
  const field = engine.myceliumField;
  const owner = engine.myceliumOwnerField;
  const ownerStrength = engine.myceliumOwnerStrength;
  // Decay only cells that have ever been stamped/restored non-zero;
  // every other cell is exactly 0 and 0 * 0.86 === 0.
  const active = engine.myceliumActiveCells;
  const mark = engine.myceliumActiveMark;
  for (let k = 0; k < engine.myceliumActiveCount; k++) {
    field[active[k]] *= 0.86;
    ownerStrength[active[k]] *= 0.86;
    if (ownerStrength[active[k]] < 0.03) owner[active[k]] = 0;
  }
  const W = engine.width;
  const H = engine.height;
  // Stamp offsets in the original dy/dx order. Interior hyphae (the
  // overwhelming majority) skip the per-cell bounds checks; stamp
  // order and arithmetic are unchanged, so field/owner results are
  // bit-identical.
  const offsets = [
    -3 * W - 3, -3 * W - 1, -3 * W + 1, -3 * W + 3,
    -W - 3, -W - 1, -W + 1, -W + 3,
    W - 3, W - 1, W + 1, W + 3,
    3 * W - 3, 3 * W - 1, 3 * W + 1, 3 * W + 3,
  ];
  for (const h of engine.hyphae) {
    const cx = Math.floor(h.x);
    const cy = Math.floor(h.y);
    const amount = h.dockedPlantId ? 0.55 : 0.36;
    const colonyId = h.colonyId;
    if (cx >= 3 && cx < W - 3 && cy >= 3 && cy < H - 3) {
      const base = cy * W + cx;
      for (let k = 0; k < 16; k++) {
        const idx = base + offsets[k];
        if (!mark[idx]) {
          mark[idx] = 1;
          active[engine.myceliumActiveCount++] = idx;
        }
        field[idx] = Math.min(1, field[idx] + amount);
        // Territory belongs to the strongest recent stamper; a rival
        // must stamp materially stronger to take a claimed cell.
        if (owner[idx] === colonyId || amount >= ownerStrength[idx] * 1.08) {
          owner[idx] = colonyId;
          ownerStrength[idx] = Math.min(1, Math.max(ownerStrength[idx], amount));
        }
      }
      continue;
    }
    for (let dy = -3; dy <= 3; dy += 2) {
      for (let dx = -3; dx <= 3; dx += 2) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || x >= W || y < 0 || y >= H) continue;
        const idx = y * W + x;
        if (!mark[idx]) {
          mark[idx] = 1;
          active[engine.myceliumActiveCount++] = idx;
        }
        field[idx] = Math.min(1, field[idx] + amount);
        if (owner[idx] === colonyId || amount >= ownerStrength[idx] * 1.08) {
          owner[idx] = colonyId;
          ownerStrength[idx] = Math.min(1, Math.max(ownerStrength[idx], amount));
        }
      }
    }
  }
}

export function updatePulses(engine: TerrariumEngine, dt: number): void {
  // Ambient pulses supplement the trade pulses spawned by actual
  // deliveries/payments in the economy tick; starved genets go quiet.
  const spawnChance = (engine.params.myceliumActivity / 100) * 11 * dt;
  if (engine.pulses.length < MAX_PULSES && engine.hyphae.length > 8 && engine.rng.fungi.next() < spawnChance) {
    const h = engine.hyphae[Math.floor(engine.rng.fungi.next() * engine.hyphae.length)];
    const genet = engine.genetById(h.colonyId);
    if (h.parentId !== null && genet && genet.starvation < 0.5 && genet.reserveCarbon > 0.08) {
      const isCarbon = h.dockedPlantId !== null || engine.rng.fungi.next() < 0.35;
      engine.pulses.push({
        fromNodeId: isCarbon ? h.id : h.parentId,
        toNodeId: isCarbon ? h.parentId : h.id,
        t: 0,
        speed: 1.4 + engine.rng.fungi.next() * 1.4,
        kind: isCarbon ? 'carbon' : 'nutrient',
      });
    }
  }

  for (let i = engine.pulses.length - 1; i >= 0; i--) {
    const p = engine.pulses[i];
    p.t += p.speed * dt;
    if (p.t >= 1) {
      const current = engine.hyphaMap.get(p.toNodeId);
      if (!current || engine.rng.fungi.next() < 0.14) {
        engine.pulses.splice(i, 1);
        continue;
      }
      if (p.kind === 'carbon' && current.parentId !== null) {
        p.fromNodeId = current.id;
        p.toNodeId = current.parentId;
        p.t = 0;
      } else {
        const children = engine.hyphaChildren.get(current.id);
        if (children && children.length > 0) {
          p.fromNodeId = current.id;
          p.toNodeId = children[Math.floor(engine.rng.fungi.next() * children.length)];
          p.t = 0;
        } else {
          engine.pulses.splice(i, 1);
        }
      }
    }
  }
}
