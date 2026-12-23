/**
 * Fauna spawning plus springtail/pond/pollinator updates (the multi-trophic core lives in fauna.ts).
 *
 * Extracted from engine.ts in tranche 5 (performance/architecture).
 * Functions take the engine as their first argument (the fauna.ts
 * pattern); TerrariumEngine keeps thin delegating methods with the
 * original names/visibility. No behaviour change: bodies are the
 * original method bodies with `this.` rewritten to `engine.`.
 */
import type { TerrariumEngine } from './engine';
import { clamp, lerp, MAX_SPORES, MAX_WORMS } from './constants';
import { Material, WormSpecies, WormStage, ArthropodKind, MammalKind, FaunaBrushId } from './types';
import { SCALE } from './scale';
import { stepEcosystemFauna } from './fauna';

// ---------------- DIVERSE FAUNA ----------------

export function spawnWorm(engine: TerrariumEngine, gx: number, gy: number): void {
  const species: WormSpecies = engine.rng.fauna.next() < 0.45 ? 'nightcrawler' : engine.rng.fauna.next() < 0.7 ? 'red_wiggler' : 'pot_worm';
  spawnWormSpecies(engine, gx, gy, species, 'Adult');
}

export function spawnWormSpecies(engine: TerrariumEngine, gx: number, gy: number, species: WormSpecies, stage: WormStage = 'Adult'): void {
  if (engine.worms.length >= MAX_WORMS) return;
  const x = clamp(gx, 6, engine.width - 7);
  const sy = engine.surfaceY[Math.floor(x)];
  const y = clamp(Math.max(sy + 2, gy), sy + 2, engine.height - 10);
  if (engine.material[engine.idx(Math.floor(x), Math.floor(y))] === Material.Bedrock) return;
  const segCount = species === 'nightcrawler' ? 12 : species === 'red_wiggler' ? 9 : 6;
  const segSpacing = (species === 'nightcrawler' ? 1.25 : species === 'red_wiggler' ? 0.95 : 0.65) * SCALE.worm;
  const thickness = (species === 'nightcrawler' ? 1.85 : species === 'red_wiggler' ? 1.3 : 0.85) * SCALE.worm;
  const segs = Array.from({ length: segCount }, (_, k) => ({ x: x - k * segSpacing, y }));
  engine.worms.push({
    id: engine.nextFaunaId++,
    species,
    stage,
    segments: segs,
    segSpacing,
    thickness,
    angle: engine.rng.fauna.next() * Math.PI * 2,
    speed: (species === 'nightcrawler' ? 3.2 : species === 'red_wiggler' ? 3.9 : 2.6) * 0.68, // tranche 7 half-size
    energy: 0.82,
    age: stage === 'Juvenile' ? 0 : stage === 'Adult' ? 18 : 38,
    reproTimer: 4 + engine.rng.fauna.next() * 10,
    mateId: null,
    phase: engine.rng.fauna.next() * Math.PI * 2,
    targetSurface: engine.rng.fauna.next() < 0.4,
  });
}

export function spawnFlatworm(engine: TerrariumEngine, gx: number, gy: number): void {
  if (engine.flatworms.length >= 5) return;
  const x = clamp(gx, 6, engine.width - 7);
  const sy = engine.surfaceY[Math.floor(x)];
  const y = clamp(Math.max(sy + 2, gy), sy + 2, engine.height - 10);
  const segs = Array.from({ length: 13 }, (_, k) => ({ x: x - k * 1.15 * SCALE.mollusk, y }));
  engine.flatworms.push({
    id: engine.nextFaunaId++,
    segments: segs,
    angle: engine.rng.fauna.next() * Math.PI * 2,
    speed: (4.1 + engine.rng.fauna.next() * 1.0) * 0.9,
    energy: 1.0,
    phase: engine.rng.fauna.next() * Math.PI * 2,
    huntTargetId: null,
    hue: 38 + engine.rng.fauna.next() * 14,
  });
}

export function spawnSpringtail(engine: TerrariumEngine, gx: number): void {
  if (engine.springtails.length >= 72) return; // half-size, more numerous
  const x = clamp(gx, 3, engine.width - 4);
  engine.springtails.push({
    id: engine.nextFaunaId++,
    x,
    y: engine.surfaceY[Math.floor(x)] - 0.2,
    vx: (engine.rng.fauna.next() < 0.5 ? -1 : 1) * (3 + engine.rng.fauna.next() * 3.5),
    vy: 0,
    phase: engine.rng.fauna.next() * Math.PI * 2,
    size: (0.7 + engine.rng.fauna.next() * 0.4) * SCALE.microfauna,
  });
}

export function spawnSlug(engine: TerrariumEngine, gx: number): void {
  if (engine.slugs.length >= 16) return;
  const x = clamp(gx, 4, engine.width - 5);
  engine.slugs.push({
    id: engine.nextFaunaId++,
    x,
    y: engine.surfaceY[Math.floor(x)],
    dir: engine.rng.fauna.next() < 0.5 ? 1 : -1,
    speed: 0.9 + engine.rng.fauna.next() * 0.5,
    hue: engine.rng.fauna.next() < 0.5 ? 28 + engine.rng.fauna.next() * 16 : 60 + engine.rng.fauna.next() * 20,
    size: (0.9 + engine.rng.fauna.next() * 0.4) * SCALE.mollusk,
    phase: engine.rng.fauna.next() * Math.PI * 2,
    energy: 0.85,
  });
}

export function spawnSnail(engine: TerrariumEngine, gx: number): void {
  if (engine.snails.length >= 14) return;
  const x = clamp(gx, 4, engine.width - 5);
  engine.snails.push({
    id: engine.nextFaunaId++,
    x,
    y: engine.surfaceY[Math.floor(x)],
    dir: engine.rng.fauna.next() < 0.5 ? 1 : -1,
    speed: 0.8 + engine.rng.fauna.next() * 0.5,
    shellHue: 24 + engine.rng.fauna.next() * 24,
    shellBands: engine.rng.fauna.next() < 0.6,
    phase: engine.rng.fauna.next() * Math.PI * 2,
    energy: 0.85,
    retracted: 0,
  });
}

export function spawnArthropod(engine: TerrariumEngine, gx: number, gy: number, kind: ArthropodKind): void {
  if (engine.arthropods.length >= 78) return;
  const x = clamp(gx, 5, engine.width - 6);
  const sy = engine.surfaceY[Math.floor(x)];
  const underground = kind === 'termite';
  const y = underground ? clamp(Math.max(sy + 4, gy), sy + 4, engine.height - 12) : sy;
  const speedMap: Record<ArthropodKind, number> = {
    cockroach: 6.2,
    woodlouse: 2.1,
    termite: 2.4,
    millipede: 2.6,
    centipede: 5.8,
    ground_beetle: 5.1,
    spider: 6.0,
  };
  engine.arthropods.push({
    id: engine.nextFaunaId++,
    kind,
    x,
    y,
    dir: engine.rng.fauna.next() < 0.5 ? -1 : 1,
    speed: speedMap[kind] * (0.85 + engine.rng.fauna.next() * 0.3) * 0.92,
    energy: 0.9,
    phase: engine.rng.fauna.next() * Math.PI * 2,
    size: (0.9 + engine.rng.fauna.next() * 0.25) * SCALE.arthropod,
    rolled: 0,
    role: kind === 'termite' ? (engine.rng.fauna.next() < 0.25 ? 'soldier' : 'worker') : undefined,
    underground,
    targetY: underground ? clamp(sy + 7 + engine.rng.fauna.next() * 14, sy + 5, engine.height - 14) : undefined,
    huntCooldown: engine.rng.fauna.next() * 2,
    hue:
      kind === 'cockroach'
        ? 24 + engine.rng.fauna.next() * 10
        : kind === 'woodlouse'
          ? 208 + engine.rng.fauna.next() * 16
          : kind === 'centipede'
            ? 22 + engine.rng.fauna.next() * 12
            : kind === 'ground_beetle'
              ? 148 + engine.rng.fauna.next() * 24
              : 32,
  });
}

export function spawnMammal(engine: TerrariumEngine, gx: number, gy: number, kind: MammalKind): void {
  const cap = kind === 'quoll' ? 2 : kind === 'wombat' ? 3 : 4;
  if (engine.mammals.filter((m) => m.kind === kind).length >= cap) return;
  const x = clamp(gx, 10, engine.width - 11);
  const sy = engine.surfaceY[Math.floor(x)];
  const burrowY = clamp(sy + (kind === 'wombat' ? 11 : 13) * SCALE.mammal, sy + 5, engine.height - 14);
  const y = kind === 'mole' ? clamp(Math.max(sy + 5, gy), sy + 5, engine.height - 12) : sy;
  engine.mammals.push({
    id: engine.nextFaunaId++,
    kind,
    x,
    y,
    dir: engine.rng.fauna.next() < 0.5 ? -1 : 1,
    speed: (kind === 'quoll' ? 9.5 : kind === 'wombat' ? 4.2 : 3.4) * 0.9,
    energy: 1.0,
    age: 0,
    state: kind === 'wombat' ? 'forage' : kind === 'mole' ? 'dig' : 'forage',
    burrowX: x,
    burrowY,
    stateTimer: 8 + engine.rng.fauna.next() * 8,
    scatTimer: 12 + engine.rng.fauna.next() * 10,
    phase: engine.rng.fauna.next() * Math.PI * 2,
    angle: engine.rng.fauna.next() < 0.5 ? 0.1 : Math.PI - 0.1,
  });
}

export function spawnFrog(engine: TerrariumEngine, gx: number): void {
  if (engine.frogs.length >= 6) return;
  const x = clamp(gx, 6, engine.width - 7);
  const sy = engine.surfaceY[Math.floor(x)];
  engine.frogs.push({
    id: engine.nextFaunaId++,
    x,
    y: sy,
    vx: 0,
    vy: 0,
    dir: engine.rng.fauna.next() < 0.5 ? -1 : 1,
    energy: 1.0,
    hopTimer: 1.5 + engine.rng.fauna.next() * 3,
    tongueTimer: 0,
    tongueX: x,
    tongueY: sy,
    phase: engine.rng.fauna.next() * Math.PI * 2,
    inWater: engine.surfaceWater[Math.floor(x)] > 1,
  });
}

export function spawnRobin(engine: TerrariumEngine, gx: number, gy: number): void {
  if (engine.robins.length >= 5) return;
  const x = clamp(gx, 8, engine.width - 9);
  const sy = engine.surfaceY[Math.floor(x)];
  engine.robins.push({
    id: engine.nextFaunaId++,
    x,
    y: Math.min(sy, gy),
    vx: 0,
    vy: 0,
    dir: engine.rng.fauna.next() < 0.5 ? -1 : 1,
    state: 'hop',
    stateTimer: 4 + engine.rng.fauna.next() * 4,
    targetX: x,
    targetY: sy,
    energy: 1.0,
    wingPhase: engine.rng.fauna.next() * Math.PI * 2,
    hue: 16 + engine.rng.fauna.next() * 8,
  });
}

export function spawnFaunaBrush(engine: TerrariumEngine, id: FaunaBrushId, gx: number, gy: number): void {
  if (id === 'nightcrawler' || id === 'red_wiggler' || id === 'pot_worm') {
    spawnWormSpecies(engine, gx, gy, id, engine.rng.fauna.next() < 0.4 ? 'Clitellate' : 'Adult');
  } else if (id === 'flatworm') {
    spawnFlatworm(engine, gx, gy);
  } else if (id === 'slug') {
    spawnSlug(engine, gx);
  } else if (id === 'snail') {
    spawnSnail(engine, gx);
  } else if (id === 'termite') {
    for (let k = 0; k < 4; k++) {
      spawnArthropod(engine, gx + (engine.rng.fauna.next() - 0.5) * 4, gy + (engine.rng.fauna.next() - 0.5) * 2, 'termite');
    }
  } else if (
    id === 'cockroach' ||
    id === 'woodlouse' ||
    id === 'millipede' ||
    id === 'centipede' ||
    id === 'ground_beetle' ||
    id === 'spider'
  ) {
    spawnArthropod(engine, gx, gy, id);
  } else if (id === 'mole' || id === 'wombat' || id === 'quoll') {
    spawnMammal(engine, gx, gy, id);
  } else if (id === 'frog') {
    spawnFrog(engine, gx);
  } else if (id === 'robin') {
    spawnRobin(engine, gx, Math.min(gy, engine.surfaceY[clamp(Math.floor(gx), 0, engine.width - 1)] - 6));
  }
}

export function spawnPondCritter(engine: TerrariumEngine, gx: number, kind: 'tadpole' | 'strider'): void {
  if (engine.pondCritters.length >= 18) return;
  const x = clamp(gx, 4, engine.width - 5);
  const sy = engine.surfaceY[Math.floor(x)];
  const sw = engine.surfaceWater[Math.floor(x)];
  if (sw < 1.5) return;
  engine.pondCritters.push({
    id: engine.nextFaunaId++,
    x,
    y: kind === 'strider' ? sy - sw : sy - sw * (0.25 + engine.rng.fauna.next() * 0.5),
    vx: (engine.rng.fauna.next() < 0.5 ? -1 : 1) * (kind === 'strider' ? 5 : 4),
    vy: 0,
    phase: engine.rng.fauna.next() * Math.PI * 2,
    kind,
  });
}

export function spawnPollinator(engine: TerrariumEngine, gx: number, gy: number, kind: 'bee' | 'butterfly'): void {
  if (engine.pollinators.length >= 14) return;
  engine.pollinators.push({
    id: engine.nextFaunaId++,
    x: clamp(gx, 8, engine.width - 9),
    y: clamp(gy, 22, engine.height - 60),
    vx: (engine.rng.fauna.next() - 0.5) * 12,
    vy: (engine.rng.fauna.next() - 0.5) * 4,
    kind,
    targetPlantId: null,
    targetX: 30 + engine.rng.fauna.next() * (engine.width - 60),
    targetY: Math.floor(engine.height * 0.32) + engine.rng.fauna.next() * Math.floor(engine.height * 0.24),
    pollenCarry: 0,
    wingPhase: engine.rng.fauna.next() * Math.PI * 2,
    hue: kind === 'butterfly' ? [34, 48, 205, 342, 278][Math.floor(engine.rng.fauna.next() * 5)] : 44,
    restTimer: 0,
  });
}

export function updateFauna(engine: TerrariumEngine, dt: number): void {
  const W = engine.width;

  // 1. Complete multi-trophic ecosystem (worms + lifecycle, flatworms, slugs, snails, arthropods, mammals, frogs, robins, quolls)
  stepEcosystemFauna(engine, dt);

  // 2. Springtails
  for (const s of engine.springtails) {
    s.phase += dt * 10;
    if (engine.rng.fauna.next() < 0.6 * dt) s.vx = (engine.rng.fauna.next() < 0.5 ? -1 : 1) * (2.6 + engine.rng.fauna.next() * 4);
    if (engine.rng.fauna.next() < 0.35 * dt && s.vy === 0) s.vy = -(5 + engine.rng.fauna.next() * 4.5);
    s.x += s.vx * dt;
    if (s.x < 3 || s.x > W - 4) {
      s.vx *= -1;
      s.x = clamp(s.x, 3, W - 4);
    }
    const gx = clamp(Math.floor(s.x), 0, W - 1);
    const ground = engine.surfaceY[gx] - 0.2;
    s.vy += 22 * dt;
    s.y += s.vy * dt;
    if (s.y >= ground) {
      s.y = ground;
      s.vy = 0;
    }
  }

  // 4. Pond critters (tadpoles darting underwater, water striders gliding on meniscus!)
  for (let i = engine.pondCritters.length - 1; i >= 0; i--) {
    const c = engine.pondCritters[i];
    c.phase += dt * (c.kind === 'tadpole' ? 14 : 6);
    const gx = clamp(Math.floor(c.x), 1, W - 2);
    const sw = engine.surfaceWater[gx];
    const sy = engine.surfaceY[gx];
    if (sw < 1.0) {
      // Turn back toward deeper water
      const leftSw = engine.surfaceWater[Math.max(0, gx - 4)];
      const rightSw = engine.surfaceWater[Math.min(W - 1, gx + 4)];
      c.vx = leftSw > rightSw ? -Math.abs(c.vx || 4) : Math.abs(c.vx || 4);
    } else if (engine.rng.fauna.next() < 0.35 * dt) {
      c.vx = (engine.rng.fauna.next() < 0.5 ? -1 : 1) * (3.5 + engine.rng.fauna.next() * 4.5);
      if (c.kind === 'tadpole') c.vy = (engine.rng.fauna.next() - 0.5) * 3;
    }
    c.x = clamp(c.x + c.vx * dt, 2, W - 3);
    const nGx = clamp(Math.floor(c.x), 0, W - 1);
    const nSw = engine.surfaceWater[nGx];
    const nSy = engine.surfaceY[nGx];
    if (c.kind === 'strider') {
      c.y = nSy - Math.max(0.2, nSw);
    } else {
      c.y = clamp(c.y + c.vy * dt, nSy - nSw + 1.2, nSy - 0.8);
    }
  }

  // 5. Pollinators seeking wildflowers AND blooming water lilies!
  // Blossom list in reused parallel scratch arrays (same order as the
  // object list this replaces, so pollinator picks are unchanged).
  const blossomPlantIds = engine.blossomPlantIds;
  const blossomX = engine.blossomX;
  const blossomY = engine.blossomY;
  blossomPlantIds.length = 0;
  blossomX.length = 0;
  blossomY.length = 0;
  for (const p of engine.plants) {
    if (p.species === 'wildflower' || p.species === 'lily' || p.species === 'bush') {
      for (const n of p.nodes) {
        if (n.hasFlower && n.flowerGrowth > 0.5) {
          blossomPlantIds.push(p.id);
          blossomX.push(n.x + Math.cos(n.angle) * n.length);
          blossomY.push(n.y + Math.sin(n.angle) * n.length);
        }
      }
    }
  }
  const blossomCount = blossomPlantIds.length;

  for (const b of engine.pollinators) {
    b.wingPhase += dt * (b.kind === 'bee' ? 38 : 11);
    if (b.restTimer > 0) {
      b.restTimer -= dt;
      continue;
    }
    const dist = Math.hypot(b.targetX - b.x, b.targetY - b.y);
    if (dist < 3.5) {
      if (b.targetPlantId !== null && b.pollenCarry > 0.3 && engine.spores.length < MAX_SPORES && engine.rng.fauna.next() < (engine.params.seedDispersal / 100) * 0.8) {
        engine.spores.push({
          x: b.x,
          y: b.y,
          vx: engine.getWindAt(b.y) * 0.65 + (engine.rng.fauna.next() - 0.5) * 4,
          vy: -1.8,
          life: 0,
          maxLife: 14,
          size: 0.95 * SCALE.particle,
          kind: 'seed',
          species: 'wildflower',
        });
      }
      b.pollenCarry = Math.min(1, b.pollenCarry + 0.5);
      b.restTimer = b.kind === 'butterfly' ? 1.1 + engine.rng.fauna.next() * 1.2 : 0.6 + engine.rng.fauna.next() * 0.6;
      if (blossomCount > 0 && engine.rng.fauna.next() < 0.78) {
        const pick = Math.floor(engine.rng.fauna.next() * blossomCount);
        b.targetPlantId = blossomPlantIds[pick];
        b.targetX = blossomX[pick];
        b.targetY = blossomY[pick] - 1;
      } else {
        b.targetPlantId = null;
        b.targetX = 24 + engine.rng.fauna.next() * (W - 48);
        b.targetY = Math.floor(engine.height * 0.28) + engine.rng.fauna.next() * Math.floor(engine.height * 0.28);
      }
    } else {
      const speed = (b.kind === 'bee' ? 15 : 8.5) * 0.92;
      const dx = (b.targetX - b.x) / dist;
      const dy = (b.targetY - b.y) / dist;
      b.vx = lerp(b.vx, dx * speed + engine.getWindAt(b.y) * 0.12, dt * 3.5);
      b.vy = lerp(b.vy, dy * speed + Math.sin(b.wingPhase * 0.4) * (b.kind === 'butterfly' ? 3 : 1.2), dt * 3.5);
      b.x = clamp(b.x + b.vx * dt, 4, W - 5);
      b.y = clamp(b.y + b.vy * dt, 16, engine.surfaceY[clamp(Math.floor(b.x), 0, W - 1)] - 1.5);
    }
  }

  // Dynamic pollinator population following slider (disabled in Empty World)
  if (engine.preset !== 'empty') {
    const targetPol = Math.round((engine.params.pollinatorDensity / 100) * (blossomCount > 0 ? 10 : 3));
    if (engine.pollinators.length < targetPol && engine.rng.fauna.next() < 0.15 * dt) {
      spawnPollinator(engine, engine.rng.fauna.next() * W, Math.floor(engine.height * 0.34), engine.rng.fauna.next() < 0.55 ? 'butterfly' : 'bee');
    } else if (engine.pollinators.length > targetPol + 2 && engine.rng.fauna.next() < 0.1 * dt) {
      engine.pollinators.pop();
    }
  }
}
