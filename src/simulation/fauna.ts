import { MAX_COCOONS, MAX_WORMS, type TerrariumEngine } from './engine';
import { Material } from './types';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Updates the complete multi-trophic soil, litter, pond, and surface ecosystem:
 * - 3 worm species with Juvenile -> Adult -> Clitellate -> Mating -> Cocoon reproduction cycle
 * - Rare predatory hammerhead flatworms hunting worms, slugs, snails
 * - Slugs & snails grazing moss/litter
 * - Cockroaches, woodlice (defensive rolling), colonial termites (subterranean chambers), millipedes (coiling)
 * - Invertebrate predators: centipedes, ground beetles, wolf spiders
 * - Fossorial mammals: moles (subsoil tunnels + insectivory) & wombats (wide burrows + cubic scats)
 * - Amphibious & avian predators: marsh frogs (tongue snap) & robins (hopping/flying)
 * - Apex marsupial predator: quoll
 */
// Nearest-prey/mate scans below prefilter on |dx|/|dy| before calling
// Math.hypot: hypot(dx, dy) >= max(|dx|, |dy|), so a candidate whose
// axis offset already reaches the current best distance can never be
// strictly nearer. Scan order, tie-breaking and RNG calls are unchanged.
export function stepEcosystemFauna(engine: TerrariumEngine, dt: number): void {
  const W = engine.width;
  const H = engine.height;
  const wormMul = 0.2 + (engine.params.wormActivity / 100) * 1.4;

  // -------- 1. MULTI-SPECIES WORMS + REPRODUCTION LIFECYCLE --------
  for (let i = engine.worms.length - 1; i >= 0; i--) {
    const w = engine.worms[i];
    w.age += dt;
    w.phase += dt * (w.species === 'pot_worm' ? 6.5 : 4.2) * wormMul;
    w.reproTimer = Math.max(0, w.reproTimer - dt);

    const head = w.segments[0];
    const hx = clamp(Math.floor(head.x), 1, W - 2);
    const hy = clamp(Math.floor(head.y), 1, H - 4);
    const sy = engine.surfaceY[hx];
    const ci = engine.idx(hx, hy);

    // Feeding on organic humus & microbes
    if (engine.material[ci] !== Material.Air && engine.material[ci] !== Material.Bedrock) {
      const food = engine.organic[ci];
      w.energy = clamp(w.energy + (food * 0.09 - 0.012) * dt, 0.08, 1.35);
      // Smaller worms: per-worm burrowing/feeding effects are roughly
      // halved, so a several-times-larger population mixes soil faster
      // overall without instantly homogenising it. Feeding consumes
      // organic matter and returns castings + mineralised nutrients.
      engine.burrowField[ci] = Math.min(1, engine.burrowField[ci] + dt * (w.species === 'nightcrawler' ? 0.42 : 0.22));
      engine.compaction[ci] = Math.max(0.06, engine.compaction[ci] - dt * (w.species === 'nightcrawler' ? 0.085 : 0.045) * wormMul);
      const bite = dt * 0.0035 * wormMul * (w.species === 'nightcrawler' ? 1.3 : w.species === 'red_wiggler' ? 1 : 0.6);
      engine.faunaSoilExchange(ci, bite, bite * 0.72, bite * (w.species === 'red_wiggler' ? 0.5 : 0.38));
    }

    // Lifecycle transitions: Juvenile -> Adult -> Clitellate -> Mating -> Cocoon
    const matureAge = w.species === 'pot_worm' ? 12 : w.species === 'red_wiggler' ? 20 : 30;
    if (w.stage === 'Juvenile' && w.age > matureAge * 0.45 && w.energy > 0.5) {
      w.stage = 'Adult';
    } else if (w.stage === 'Adult' && w.age > matureAge && w.energy > 0.65 && w.reproTimer <= 0) {
      w.stage = 'Clitellate';
    }

    let matingSpeedMul = 1;
    // Mate search is staggered by worm id so a large population does not
    // run an O(n^2) partner scan on every fauna tick.
    if (w.stage === 'Clitellate' && w.reproTimer <= 0 && engine.worms.length < 100 && (Math.floor(engine.simTime * 4) + w.id) % 4 === 0) {
      // Seek another nearby clitellate/mating worm of same species
      let partner: typeof w | null = null;
      let bestDist = 28;
      for (const other of engine.worms) {
        if (other.id === w.id || other.species !== w.species) continue;
        if (other.stage !== 'Clitellate' && other.stage !== 'Mating') continue;
        const dx = other.segments[0].x - head.x;
        if (dx >= bestDist || dx <= -bestDist) continue;
        const dy = other.segments[0].y - head.y;
        if (dy >= bestDist || dy <= -bestDist) continue;
        const d = Math.hypot(dx, dy);
        if (d < bestDist) {
          bestDist = d;
          partner = other;
        }
      }
      if (partner) {
        if (bestDist < 4.5) {
          w.stage = 'Mating';
          w.mateId = partner.id;
          w.reproTimer = 4.5;
          if (partner.stage === 'Clitellate') {
            partner.stage = 'Mating';
            partner.mateId = w.id;
            partner.reproTimer = 4.5;
          }
        } else {
          const toPartner = Math.atan2(partner.segments[0].y - head.y, partner.segments[0].x - head.x);
          w.angle = lerp(w.angle, toPartner, dt * 2.5);
          matingSpeedMul = 1.25;
        }
      }
    } else if (w.stage === 'Mating') {
      matingSpeedMul = 0.25;
      if (w.reproTimer <= 0) {
        // Deposit a golden-amber worm cocoon!
        if (engine.wormCocoons.length < MAX_COCOONS) {
          engine.wormCocoons.push({
            id: engine.nextFaunaId++,
            x: clamp(head.x, 6, W - 7),
            y: clamp(head.y, sy + 2, H - 10),
            species: w.species,
            incubation: 0,
            duration: w.species === 'pot_worm' ? 10 : w.species === 'red_wiggler' ? 15 : 20,
          });
        }
        w.stage = 'Adult';
        w.mateId = null;
        w.reproTimer = 24 + engine.rng.fauna.next() * 18;
        w.energy = Math.max(0.45, w.energy - 0.28);
      }
    }

    // Species-preferred depth horizon
    const prefDepth =
      w.species === 'nightcrawler'
        ? w.targetSurface
          ? 3.5
          : 26
        : w.species === 'red_wiggler'
          ? 5.5
          : 3.0;
    if (engine.rng.fauna.next() < 0.08 * dt) w.targetSurface = !w.targetSurface;
    const desiredY = Math.min(H - 12, sy + prefDepth);
    const dyBias = clamp((desiredY - head.y) * 0.22, -1, 1);

    w.angle += (engine.rng.fauna.next() - 0.5) * dt * 2.3 + Math.sin(w.phase) * dt * 1.1;
    w.angle = lerp(w.angle, Math.atan2(dyBias + Math.sin(w.angle) * 0.45, Math.cos(w.angle)), dt * 1.7);

    let nx = head.x + Math.cos(w.angle) * w.speed * wormMul * matingSpeedMul * dt;
    let ny = head.y + Math.sin(w.angle) * w.speed * wormMul * matingSpeedMul * dt;
    if (nx < 5 || nx > W - 6) {
      w.angle = Math.PI - w.angle;
      nx = clamp(nx, 5, W - 6);
    }
    const nsy = engine.surfaceY[clamp(Math.floor(nx), 0, W - 1)];
    if (ny < nsy + 1.4) {
      w.angle = Math.abs(Math.sin(w.angle)) < 0.2 ? 0.5 : Math.abs(w.angle);
      ny = nsy + 1.6;
      w.targetSurface = false;
    }
    if (ny >= H - 8 || engine.material[engine.idx(Math.floor(nx), Math.floor(ny))] === Material.Bedrock) {
      w.angle = -Math.abs(Math.sin(w.angle)) - 0.25;
      ny = Math.min(ny, head.y - 0.3);
    }

    head.x = nx;
    head.y = ny;
    for (let k = 1; k < w.segments.length; k++) {
      const prev = w.segments[k - 1];
      const curr = w.segments[k];
      const dx = curr.x - prev.x;
      const dy = curr.y - prev.y;
      const d = Math.hypot(dx, dy) || 0.001;
      curr.x = prev.x + (dx / d) * w.segSpacing;
      curr.y = prev.y + (dy / d) * w.segSpacing;
    }
  }

  // -------- 2. WORM COCOONS (incubation & hatching) --------
  for (let i = engine.wormCocoons.length - 1; i >= 0; i--) {
    const c = engine.wormCocoons[i];
    const gx = clamp(Math.floor(c.x), 0, W - 1);
    const gy = clamp(Math.floor(c.y), 0, H - 1);
    const moisture = engine.moisture[engine.idx(gx, gy)];
    c.incubation += dt * (moisture > 0.28 ? 1.0 : 0.35);
    if (c.incubation >= c.duration) {
      const hatchCount = c.species === 'pot_worm' ? 4 : c.species === 'red_wiggler' ? 3 : 2;
      for (let h = 0; h < hatchCount; h++) {
        engine.spawnWormSpecies(c.x + (engine.rng.fauna.next() - 0.5) * 2.5, c.y + (engine.rng.fauna.next() - 0.5) * 1.5, c.species, 'Juvenile');
      }
      engine.wormCocoons.splice(i, 1);
    }
  }

  // -------- 3. RARE PREDATORY HAMMERHEAD FLATWORMS --------
  for (let i = engine.flatworms.length - 1; i >= 0; i--) {
    const f = engine.flatworms[i];
    f.phase += dt * 4.8;
    f.energy -= dt * 0.011;
    if (f.energy <= 0.05) {
      engine.flatworms.splice(i, 1);
      continue;
    }
    const head = f.segments[0];
    // Hunt nearest worm, or shallow slug/snail near surface
    let preyDist = 42;
    let preyX = head.x;
    let preyY = head.y;
    let foundWormIdx = -1;
    let foundSlugIdx = -1;
    let foundSnailIdx = -1;

    for (let wi = 0; wi < engine.worms.length; wi++) {
      const w = engine.worms[wi];
      const dx = w.segments[0].x - head.x;
      if (dx >= preyDist || dx <= -preyDist) continue;
      const dy = w.segments[0].y - head.y;
      if (dy >= preyDist || dy <= -preyDist) continue;
      const d = Math.hypot(dx, dy);
      if (d < preyDist) {
        preyDist = d;
        preyX = w.segments[0].x;
        preyY = w.segments[0].y;
        foundWormIdx = wi;
      }
    }
    if (foundWormIdx === -1) {
      for (let si = 0; si < engine.slugs.length; si++) {
        const s = engine.slugs[si];
        const dx = s.x - head.x;
        if (dx >= preyDist || dx <= -preyDist) continue;
        const dy = s.y - head.y;
        if (dy >= preyDist || dy <= -preyDist) continue;
        const d = Math.hypot(dx, dy);
        if (d < preyDist) {
          preyDist = d;
          preyX = s.x;
          preyY = s.y + 1;
          foundSlugIdx = si;
        }
      }
    }
    if (foundWormIdx === -1 && foundSlugIdx === -1) {
      for (let si = 0; si < engine.snails.length; si++) {
        const s = engine.snails[si];
        const dx = s.x - head.x;
        if (dx >= preyDist || dx <= -preyDist) continue;
        const dy = s.y - head.y;
        if (dy >= preyDist || dy <= -preyDist) continue;
        const d = Math.hypot(dx, dy);
        if (d < preyDist) {
          preyDist = d;
          preyX = s.x;
          preyY = s.y + 1;
          foundSnailIdx = si;
        }
      }
    }

    if (foundWormIdx !== -1 || foundSlugIdx !== -1 || foundSnailIdx !== -1) {
      const toPrey = Math.atan2(preyY - head.y, preyX - head.x);
      f.angle = lerp(f.angle, toPrey, dt * 3.8);
      if (preyDist < 3.0 && f.energy < 1.15) {
        if (foundWormIdx !== -1) {
          engine.worms.splice(foundWormIdx, 1);
          f.energy = Math.min(1.5, f.energy + 0.26);
        } else if (foundSlugIdx !== -1) {
          engine.slugs.splice(foundSlugIdx, 1);
          f.energy = Math.min(1.5, f.energy + 0.48);
        } else if (foundSnailIdx !== -1) {
          engine.snails.splice(foundSnailIdx, 1);
          f.energy = Math.min(1.5, f.energy + 0.45);
        }
        // Rare fission reproduction when well-fed
        if (f.energy > 1.32 && engine.flatworms.length < 4 && engine.rng.fauna.next() < 0.35) {
          f.energy *= 0.6;
          engine.spawnFlatworm(head.x + 2, head.y + 1);
        }
      }
    } else {
      f.angle += (engine.rng.fauna.next() - 0.5) * dt * 2.2;
    }

    const spd = f.speed * (foundWormIdx !== -1 ? 1.35 : 0.9);
    let nx = head.x + Math.cos(f.angle) * spd * dt;
    let ny = head.y + Math.sin(f.angle) * spd * dt;
    if (nx < 5 || nx > W - 6) {
      f.angle = Math.PI - f.angle;
      nx = clamp(nx, 5, W - 6);
    }
    const nsy = engine.surfaceY[clamp(Math.floor(nx), 0, W - 1)];
    if (ny < nsy + 1.0) {
      ny = nsy + 1.2;
      f.angle = Math.abs(Math.sin(f.angle)) + 0.2;
    }
    if (ny >= H - 8 || engine.material[engine.idx(Math.floor(nx), Math.floor(ny))] === Material.Bedrock) {
      ny = Math.min(ny, head.y - 0.4);
      f.angle = -Math.abs(Math.sin(f.angle)) - 0.25;
    }
    head.x = nx;
    head.y = ny;
    for (let k = 1; k < f.segments.length; k++) {
      const prev = f.segments[k - 1];
      const curr = f.segments[k];
      const dx = curr.x - prev.x;
      const dy = curr.y - prev.y;
      const d = Math.hypot(dx, dy) || 0.001;
      curr.x = prev.x + (dx / d) * 1.15;
      curr.y = prev.y + (dy / d) * 1.15;
    }
  }

  // -------- 4. SLUGS & SNAILS --------
  for (let i = engine.slugs.length - 1; i >= 0; i--) {
    const sl = engine.slugs[i];
    sl.phase += dt * 3.0;
    sl.x += sl.dir * sl.speed * dt;
    const gx = clamp(Math.floor(sl.x), 2, W - 3);
    if (sl.x < 5 || sl.x > W - 6 || engine.surfaceWater[gx] > 0.6) {
      sl.dir *= -1;
      sl.x = clamp(sl.x + sl.dir * 1.5, 4, W - 5);
    } else if (engine.rng.fauna.next() < 0.08 * dt) {
      sl.dir *= -1;
    }
    sl.y = engine.surfaceY[clamp(Math.floor(sl.x), 0, W - 1)];
    const ci = engine.idx(gx, clamp(Math.floor(sl.y), 0, H - 1));
    if (engine.material[ci] !== Material.Air && engine.moisture[ci] > 0.25) {
      sl.energy = Math.min(1.2, sl.energy + dt * 0.02);
      if (sl.energy > 1.15 && engine.slugs.length < 14 && engine.rng.fauna.next() < 0.02 * dt) {
        sl.energy = 0.65;
        engine.spawnSlug(sl.x + (engine.rng.fauna.next() - 0.5) * 4);
      }
    }
  }

  for (const sn of engine.snails) {
    sn.retracted = Math.max(0, sn.retracted - dt * 0.5);
    if (sn.retracted > 0.2) continue;
    sn.phase += dt * 2.0;
    sn.x += sn.dir * sn.speed * dt;
    const gx = clamp(Math.floor(sn.x), 2, W - 3);
    if (sn.x < 5 || sn.x > W - 6 || engine.surfaceWater[gx] > 0.6) {
      sn.dir *= -1;
      sn.x = clamp(sn.x + sn.dir * 1.5, 4, W - 5);
    }
    sn.y = engine.surfaceY[clamp(Math.floor(sn.x), 0, W - 1)];
  }

  // -------- 5. ARTHROPODS (cockroach, woodlouse, termite, millipede, centipede, ground_beetle, spider) --------
  for (let i = engine.arthropods.length - 1; i >= 0; i--) {
    const a = engine.arthropods[i];
    if (!a) continue;
    a.phase += dt * (a.kind === 'cockroach' || a.kind === 'centipede' ? 16 : 9);
    a.huntCooldown = Math.max(0, a.huntCooldown - dt);
    a.rolled = Math.max(0, a.rolled - dt * 0.45);
    a.energy -= dt * (a.kind === 'centipede' || a.kind === 'spider' ? 0.008 : 0.004);
    if (a.energy <= 0.05) {
      engine.arthropods.splice(i, 1);
      continue;
    }

    // Defensive curl check for woodlice & millipedes near predators!
    if ((a.kind === 'woodlouse' || a.kind === 'millipede') && a.rolled <= 0.1) {
      for (const pred of engine.arthropods) {
        if (pred.kind === 'centipede' || pred.kind === 'spider' || pred.kind === 'ground_beetle') {
          const dx = pred.x - a.x;
          const dy = pred.y - a.y;
          if (dx > -9 && dx < 9 && dy > -9 && dy < 9 && Math.hypot(dx, dy) < 9) {
            a.rolled = 1.6;
            break;
          }
        }
      }
      if (a.rolled > 0.1) continue;
    }
    if (a.rolled > 0.2) continue;

    // Subterranean colonial termites excavate & recycle deep woody litter
    if (a.kind === 'termite' && a.underground) {
      const gx = clamp(Math.floor(a.x), 2, W - 3);
      const sy = engine.surfaceY[gx];
      if (engine.rng.fauna.next() < 0.28 * dt) {
        a.dir *= -1;
      }
      a.x = clamp(a.x + a.dir * a.speed * dt, 6, W - 7);
      const ty = a.targetY ?? sy + 9;
      a.y = clamp(a.y + (ty - a.y) * dt * 0.5 + Math.sin(a.phase * 0.4) * dt * 1.4, sy + 2.5, Math.min(H - 12, sy + 24));
      const ci = engine.idx(clamp(Math.floor(a.x), 0, W - 1), clamp(Math.floor(a.y), 0, H - 1));
      if (engine.material[ci] !== Material.Air && engine.material[ci] !== Material.Bedrock) {
        engine.burrowField[ci] = Math.min(1, engine.burrowField[ci] + dt * 0.28);
        engine.compaction[ci] = Math.max(0.08, engine.compaction[ci] - dt * 0.08);
        engine.faunaSoilExchange(ci, dt * 0.0022, dt * 0.0012, dt * 0.0011);
        a.energy = Math.min(1.2, a.energy + dt * 0.015);
      }
      // Occasional colony growth
      let termiteCount = 0;
      if (a.role === 'worker' && a.energy > 1.05) {
        for (const x of engine.arthropods) {
          if (x.kind === 'termite' && ++termiteCount >= 28) break;
        }
      }
      if (a.role === 'worker' && a.energy > 1.05 && termiteCount < 28 && engine.rng.fauna.next() < 0.01 * dt) {
        a.energy = 0.65;
        engine.spawnArthropod(a.x + (engine.rng.fauna.next() - 0.5) * 4, a.y + (engine.rng.fauna.next() - 0.5) * 2, 'termite');
      }
      continue;
    }

    // Surface / litter predators hunt prey
    let targetDir = a.dir;
    let speedMul = 1;
    if ((a.kind === 'centipede' || a.kind === 'ground_beetle' || a.kind === 'spider') && a.huntCooldown <= 0) {
      let bestDist = 26;
      let preyType: 'springtail' | 'arthropod' | 'slug' | 'snail' | 'worm' | 'cocoon' | null = null;
      let preyIdx = -1;
      let px = a.x;

      if (a.kind === 'centipede' || a.kind === 'spider') {
        for (let si = 0; si < engine.springtails.length; si++) {
          const s = engine.springtails[si];
          const dx = s.x - a.x;
          if (dx >= bestDist || dx <= -bestDist) continue;
          const dy = s.y - a.y;
          if (dy >= bestDist || dy <= -bestDist) continue;
          const d = Math.hypot(dx, dy);
          if (d < bestDist) {
            bestDist = d;
            preyType = 'springtail';
            preyIdx = si;
            px = s.x;
          }
        }
        for (let ai = 0; ai < engine.arthropods.length; ai++) {
          if (ai === i) continue;
          const o = engine.arthropods[ai];
          const edible =
            a.kind === 'centipede'
              ? o.kind === 'termite' || o.kind === 'cockroach' || (o.kind === 'woodlouse' && o.rolled <= 0.1)
              : o.kind === 'termite' || o.kind === 'cockroach' || o.kind === 'woodlouse' || o.kind === 'centipede';
          if (!edible) continue;
          const dx = o.x - a.x;
          if (dx >= bestDist || dx <= -bestDist) continue;
          const dy = o.y - a.y;
          if (dy >= bestDist || dy <= -bestDist) continue;
          const d = Math.hypot(dx, dy);
          if (d < bestDist) {
            bestDist = d;
            preyType = 'arthropod';
            preyIdx = ai;
            px = o.x;
          }
        }
        if (a.kind === 'centipede' && preyIdx === -1) {
          for (let wi = 0; wi < engine.worms.length; wi++) {
            const w = engine.worms[wi];
            if (w.species !== 'pot_worm' && w.stage !== 'Juvenile') continue;
            const dx = w.segments[0].x - a.x;
            if (dx >= bestDist || dx <= -bestDist) continue;
            const dy = w.segments[0].y - a.y;
            if (dy >= bestDist || dy <= -bestDist) continue;
            const d = Math.hypot(dx, dy);
            if (d < bestDist) {
              bestDist = d;
              preyType = 'worm';
              preyIdx = wi;
              px = w.segments[0].x;
            }
          }
        }
      } else if (a.kind === 'ground_beetle') {
        for (let si = 0; si < engine.slugs.length; si++) {
          const dx = engine.slugs[si].x - a.x;
          if (dx >= bestDist || dx <= -bestDist) continue;
          const dy = engine.slugs[si].y - a.y;
          if (dy >= bestDist || dy <= -bestDist) continue;
          const d = Math.hypot(dx, dy);
          if (d < bestDist) {
            bestDist = d;
            preyType = 'slug';
            preyIdx = si;
            px = engine.slugs[si].x;
          }
        }
        for (let si = 0; si < engine.snails.length; si++) {
          const dx = engine.snails[si].x - a.x;
          if (dx >= bestDist || dx <= -bestDist) continue;
          const dy = engine.snails[si].y - a.y;
          if (dy >= bestDist || dy <= -bestDist) continue;
          const d = Math.hypot(dx, dy);
          if (d < bestDist) {
            bestDist = d;
            preyType = 'snail';
            preyIdx = si;
            px = engine.snails[si].x;
          }
        }
        for (let ci = 0; ci < engine.wormCocoons.length; ci++) {
          const dx = engine.wormCocoons[ci].x - a.x;
          if (dx >= bestDist || dx <= -bestDist) continue;
          const dy = engine.wormCocoons[ci].y - a.y;
          if (dy >= bestDist || dy <= -bestDist) continue;
          const d = Math.hypot(dx, dy);
          if (d < bestDist) {
            bestDist = d;
            preyType = 'cocoon';
            preyIdx = ci;
            px = engine.wormCocoons[ci].x;
          }
        }
        for (let ai = 0; ai < engine.arthropods.length; ai++) {
          if (ai === i) continue;
          const o = engine.arthropods[ai];
          if (o.kind !== 'cockroach' && o.kind !== 'termite' && o.kind !== 'woodlouse') continue;
          if (o.kind === 'woodlouse' && o.rolled > 0.2) continue;
          const dx = o.x - a.x;
          if (dx >= bestDist || dx <= -bestDist) continue;
          const dy = o.y - a.y;
          if (dy >= bestDist || dy <= -bestDist) continue;
          const d = Math.hypot(dx, dy);
          if (d < bestDist) {
            bestDist = d;
            preyType = 'arthropod';
            preyIdx = ai;
            px = o.x;
          }
        }
      }

      if (preyType === null) {
        // No prey in range: don't rescan the whole fauna every tick.
        a.huntCooldown = Math.max(a.huntCooldown, 0.4);
      }
      if (preyType !== null && preyIdx >= 0) {
        targetDir = px >= a.x ? 1 : -1;
        speedMul = 1.45;
        if (bestDist < 3.2) {
          if (preyType === 'springtail') {
            engine.springtails.splice(preyIdx, 1);
            a.energy = Math.min(1.4, a.energy + 0.25);
          } else if (preyType === 'slug') {
            engine.slugs.splice(preyIdx, 1);
            a.energy = Math.min(1.4, a.energy + 0.45);
          } else if (preyType === 'snail') {
            engine.snails.splice(preyIdx, 1);
            a.energy = Math.min(1.4, a.energy + 0.45);
          } else if (preyType === 'cocoon') {
            engine.wormCocoons.splice(preyIdx, 1);
            a.energy = Math.min(1.4, a.energy + 0.35);
          } else if (preyType === 'worm') {
            engine.worms.splice(preyIdx, 1);
            a.energy = Math.min(1.4, a.energy + 0.22);
          } else if (preyType === 'arthropod') {
            engine.arthropods.splice(preyIdx, 1);
            if (preyIdx < i) i--;
            a.energy = Math.min(1.4, a.energy + 0.42);
          }
          a.huntCooldown = 13 + engine.rng.fauna.next() * 10;
        }
      }
    } else {
      // Detritivores eat leaf litter humus
      if (engine.rng.fauna.next() < 0.22 * dt) targetDir = -a.dir;
      const gx = clamp(Math.floor(a.x), 0, W - 1);
      const ci = engine.idx(gx, clamp(Math.floor(engine.surfaceY[gx]), 0, H - 1));
      if (engine.material[ci] === Material.Litter || engine.organic[ci] > 0.25) {
        a.energy = Math.min(1.2, a.energy + dt * 0.018);
        engine.faunaSoilExchange(ci, dt * 0.0016, dt * 0.0009, dt * 0.0008);
      }
    }

    a.dir = targetDir;
    a.x += a.dir * a.speed * speedMul * dt;
    const gx = clamp(Math.floor(a.x), 2, W - 3);
    if (a.x < 4 || a.x > W - 5 || engine.surfaceWater[gx] > 0.5) {
      a.dir *= -1;
      a.x = clamp(a.x + a.dir * 2.0, 4, W - 5);
    }
    a.y = engine.surfaceY[clamp(Math.floor(a.x), 0, W - 1)];
  }

  // -------- 6. MAMMALS: MOLES, WOMBATS & QUOLLS --------
  for (let i = engine.mammals.length - 1; i >= 0; i--) {
    const m = engine.mammals[i];
    m.age += dt;
    m.phase += dt * 7.5;
    m.stateTimer -= dt;
    m.energy -= dt * 0.0045;

    if (m.kind === 'mole') {
      // Subsoil fossorial tunnel digger hunting worms, termites, millipedes, centipedes
      const gx = clamp(Math.floor(m.x), 2, W - 3);
      const sy = engine.surfaceY[gx];
      let targetX = m.x + Math.cos(m.angle) * 14;
      let targetY = clamp(sy + 14, sy + 6, H - 12);

      let foundPreyDist = 34;
      let preyWorm = -1;
      let preyArt = -1;

      for (let wi = 0; wi < engine.worms.length; wi++) {
        const w = engine.worms[wi];
        const dx = w.segments[0].x - m.x;
        if (dx >= foundPreyDist || dx <= -foundPreyDist) continue;
        const dy = w.segments[0].y - m.y;
        if (dy >= foundPreyDist || dy <= -foundPreyDist) continue;
        const d = Math.hypot(dx, dy);
        if (d < foundPreyDist) {
          foundPreyDist = d;
          preyWorm = wi;
          targetX = w.segments[0].x;
          targetY = w.segments[0].y;
        }
      }
      if (preyWorm === -1) {
        for (let ai = 0; ai < engine.arthropods.length; ai++) {
          const ar = engine.arthropods[ai];
          if (ar.kind !== 'termite' && ar.kind !== 'millipede' && ar.kind !== 'centipede') continue;
          const dx = ar.x - m.x;
          if (dx >= foundPreyDist || dx <= -foundPreyDist) continue;
          const dy = ar.y - m.y;
          if (dy >= foundPreyDist || dy <= -foundPreyDist) continue;
          const d = Math.hypot(dx, dy);
          if (d < foundPreyDist) {
            foundPreyDist = d;
            preyArt = ai;
            targetX = ar.x;
            targetY = ar.y;
          }
        }
      }

      if (preyWorm !== -1 || preyArt !== -1) {
        const toP = Math.atan2(targetY - m.y, targetX - m.x);
        m.angle = lerp(m.angle, toP, dt * 3.0);
        if (foundPreyDist < 4.5 && m.energy < 1.08) {
          if (preyWorm !== -1) {
            engine.worms.splice(preyWorm, 1);
            m.energy = Math.min(1.4, m.energy + 0.18);
          } else if (preyArt !== -1) {
            engine.arthropods.splice(preyArt, 1);
            m.energy = Math.min(1.4, m.energy + 0.3);
          }
        }
      } else {
        m.angle += (engine.rng.fauna.next() - 0.5) * dt * 1.6;
        const depthBias = clamp((sy + 14 - m.y) * 0.14, -1, 1);
        m.angle = lerp(m.angle, Math.atan2(depthBias + Math.sin(m.angle) * 0.4, Math.cos(m.angle)), dt * 1.2);
      }

      let nx = m.x + Math.cos(m.angle) * m.speed * dt;
      let ny = m.y + Math.sin(m.angle) * m.speed * dt;
      if (nx < 8 || nx > W - 9) {
        m.angle = Math.PI - m.angle;
        nx = clamp(nx, 8, W - 9);
      }
      const nsy = engine.surfaceY[clamp(Math.floor(nx), 0, W - 1)];
      if (ny < nsy + 4.5) {
        ny = nsy + 4.8;
        m.angle = Math.abs(Math.sin(m.angle)) + 0.25;
      }
      if (ny >= H - 10 || engine.material[engine.idx(Math.floor(nx), Math.floor(ny))] === Material.Bedrock) {
        ny = Math.min(ny, m.y - 0.6);
        m.angle = -Math.abs(Math.sin(m.angle)) - 0.3;
      }
      m.x = nx;
      m.y = ny;
      m.dir = Math.cos(m.angle) >= 0 ? 1 : -1;

      // Carve dark mole tunnel footprint into burrowField
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const tx = clamp(Math.floor(m.x + dx), 0, W - 1);
          const ty = clamp(Math.floor(m.y + dy), 0, H - 1);
          const ci = engine.idx(tx, ty);
          if (engine.material[ci] !== Material.Air && engine.material[ci] !== Material.Bedrock) {
            engine.burrowField[ci] = Math.min(1, engine.burrowField[ci] + dt * 1.1);
            engine.compaction[ci] = Math.max(0.05, engine.compaction[ci] - dt * 0.2);
          }
        }
      }
    } else if (m.kind === 'wombat') {
      // Stout burrowing herbivore: digs wide dry bank burrows, grazes grass/roots, drops iconic cubic scats!
      m.scatTimer -= dt;
      // Retreat to burrow if a quoll is close
      for (const pred of engine.mammals) {
        const dx = pred.x - m.x;
        const dy = pred.y - m.y;
        if (pred.kind === 'quoll' && dx > -18 && dx < 18 && dy > -18 && dy < 18 && Math.hypot(dx, dy) < 18) {
          m.state = 'flee';
          m.stateTimer = 4;
        }
      }

      if (m.state === 'flee') {
        const dx = m.burrowX - m.x;
        m.dir = dx >= 0 ? 1 : -1;
        m.x += m.dir * m.speed * 1.65 * dt;
        m.y = lerp(m.y, m.burrowY, dt * 1.8);
        if (Math.hypot(m.burrowX - m.x, m.burrowY - m.y) < 3.5 || m.stateTimer <= 0) {
          m.state = 'rest';
          m.stateTimer = 5 + engine.rng.fauna.next() * 5;
        }
      } else if (m.state === 'rest') {
        m.x = lerp(m.x, m.burrowX, dt * 1.5);
        m.y = lerp(m.y, m.burrowY, dt * 1.5);
        if (m.stateTimer <= 0) {
          m.state = 'forage';
          m.stateTimer = 14 + engine.rng.fauna.next() * 10;
        }
      } else {
        // Surface grazing on grass/moss
        if (engine.rng.fauna.next() < 0.14 * dt) m.dir *= -1;
        const nx = clamp(m.x + m.dir * m.speed * dt, 8, W - 9);
        const ngx = Math.floor(nx);
        if (engine.surfaceWater[ngx] > 0.6) {
          m.dir *= -1;
        } else {
          m.x = nx;
        }
        m.y = lerp(m.y, engine.surfaceY[clamp(Math.floor(m.x), 0, W - 1)], dt * 3.5);
        m.energy = Math.min(1.3, m.energy + dt * 0.012);

        if (m.scatTimer <= 0 && engine.wombatScats.length < 24) {
          m.scatTimer = 18 + engine.rng.fauna.next() * 14;
          const sy = engine.surfaceY[clamp(Math.floor(m.x), 0, W - 1)];
          engine.wombatScats.push({
            id: engine.nextFaunaId++,
            x: m.x - m.dir * 2.5,
            y: sy,
            age: 0,
          });
          // Enrich soil beneath cubic scat
          const ci = engine.idx(clamp(Math.floor(m.x), 0, W - 1), clamp(Math.floor(sy), 0, H - 1));
          engine.faunaDeposit(ci, 0.12, 0.1);
        }

        if (m.stateTimer <= 0) {
          m.state = 'rest';
          m.stateTimer = 6 + engine.rng.fauna.next() * 6;
        }
      }

      // Maintain wide arched wombat burrow footprint
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          const tx = clamp(Math.floor(m.burrowX + dx), 0, W - 1);
          const ty = clamp(Math.floor(m.burrowY + dy), 0, H - 1);
          const ci = engine.idx(tx, ty);
          if (engine.material[ci] !== Material.Air && engine.material[ci] !== Material.Bedrock) {
            engine.burrowField[ci] = Math.max(engine.burrowField[ci], 0.85);
          }
        }
      }
    } else if (m.kind === 'quoll') {
      // Sleek spotted apex predator patrolling banks & hunting snails, frogs, robins, moles (surface), roaches, beetles, centipedes, flatworms
      let bestDist = 48;
      let targetX = m.x + m.dir * 20;
      let preyKind: 'frog' | 'robin' | 'mammal' | 'arthropod' | 'snail' | 'flatworm' | null = null;
      let preyIdx = -1;

      for (let fi = 0; fi < engine.frogs.length; fi++) {
        const dx = engine.frogs[fi].x - m.x;
        if (dx >= bestDist || dx <= -bestDist) continue;
        const dy = engine.frogs[fi].y - m.y;
        if (dy >= bestDist || dy <= -bestDist) continue;
        const d = Math.hypot(dx, dy);
        if (d < bestDist && !engine.frogs[fi].inWater) {
          bestDist = d;
          preyKind = 'frog';
          preyIdx = fi;
          targetX = engine.frogs[fi].x;
        }
      }
      for (let ri = 0; ri < engine.robins.length; ri++) {
        const r = engine.robins[ri];
        if (r.state === 'fly' || r.state === 'perch') continue;
        const dx = r.x - m.x;
        if (dx >= bestDist || dx <= -bestDist) continue;
        const dy = r.y - m.y;
        if (dy >= bestDist || dy <= -bestDist) continue;
        const d = Math.hypot(dx, dy);
        if (d < bestDist) {
          bestDist = d;
          preyKind = 'robin';
          preyIdx = ri;
          targetX = r.x;
        }
      }
      for (let si = 0; si < engine.snails.length; si++) {
        const dx = engine.snails[si].x - m.x;
        if (dx >= bestDist || dx <= -bestDist) continue;
        const dy = engine.snails[si].y - m.y;
        if (dy >= bestDist || dy <= -bestDist) continue;
        const d = Math.hypot(dx, dy);
        if (d < bestDist) {
          bestDist = d;
          preyKind = 'snail';
          preyIdx = si;
          targetX = engine.snails[si].x;
        }
      }
      for (let ai = 0; ai < engine.arthropods.length; ai++) {
        const o = engine.arthropods[ai];
        if (o.underground || (o.kind !== 'cockroach' && o.kind !== 'ground_beetle' && o.kind !== 'centipede' && o.kind !== 'spider' && o.kind !== 'millipede')) continue;
        const dx = o.x - m.x;
        if (dx >= bestDist || dx <= -bestDist) continue;
        const dy = o.y - m.y;
        if (dy >= bestDist || dy <= -bestDist) continue;
        const d = Math.hypot(dx, dy);
        if (d < bestDist) {
          bestDist = d;
          preyKind = 'arthropod';
          preyIdx = ai;
          targetX = o.x;
        }
      }
      for (let mi = 0; mi < engine.mammals.length; mi++) {
        const o = engine.mammals[mi];
        if (o.kind !== 'mole') continue;
        const d = Math.hypot(o.x - m.x, o.y - engine.surfaceY[clamp(Math.floor(o.x), 0, W - 1)]);
        if (d < 16 && o.y - engine.surfaceY[clamp(Math.floor(o.x), 0, W - 1)] < 8) {
          bestDist = d;
          preyKind = 'mammal';
          preyIdx = mi;
          targetX = o.x;
        }
      }

      const spdMul = preyKind ? 1.5 : 0.9;
      if (preyKind && preyIdx >= 0) {
        m.dir = targetX >= m.x ? 1 : -1;
        m.state = 'hunt';
        if (bestDist < 5.0 && m.stateTimer <= 0) {
          if (preyKind === 'frog') engine.frogs.splice(preyIdx, 1);
          else if (preyKind === 'robin') engine.robins.splice(preyIdx, 1);
          else if (preyKind === 'snail') engine.snails.splice(preyIdx, 1);
          else if (preyKind === 'arthropod') engine.arthropods.splice(preyIdx, 1);
          else if (preyKind === 'mammal') {
            engine.mammals.splice(preyIdx, 1);
            if (preyIdx < i) i--;
          }
          m.energy = Math.min(1.4, m.energy + 0.5);
          m.stateTimer = 8;
        }
      } else {
        m.state = 'forage';
        if (engine.rng.fauna.next() < 0.12 * dt) m.dir *= -1;
      }

      const nx = clamp(m.x + m.dir * m.speed * spdMul * dt, 6, W - 7);
      if (engine.surfaceWater[Math.floor(nx)] > 1.2) {
        m.dir *= -1;
      } else {
        m.x = nx;
      }
      m.y = engine.surfaceY[clamp(Math.floor(m.x), 0, W - 1)];
    }

    if (m.energy < 0.08) {
      // Keep apex mammals rare/natural rather than starving silently during quiet moments
      m.energy = 0.5;
    }
  }

  // Wombat cubic scats slowly decompose into rich loam humus
  for (let i = engine.wombatScats.length - 1; i >= 0; i--) {
    const sc = engine.wombatScats[i];
    sc.age += dt;
    if (sc.age > 45) {
      const gx = clamp(Math.floor(sc.x), 0, W - 1);
      const ci = engine.idx(gx, clamp(Math.floor(sc.y), 0, H - 1));
      engine.faunaDeposit(ci, 0.08, 0.08);
      engine.wombatScats.splice(i, 1);
    }
  }

  // -------- 7. MARSH FROGS --------
  for (const fr of engine.frogs) {
    fr.phase += dt * 4.2;
    fr.hopTimer -= dt;
    fr.tongueTimer = Math.max(0, fr.tongueTimer - dt);

    const gx = clamp(Math.floor(fr.x), 1, W - 2);
    const sy = engine.surfaceY[gx];
    const sw = engine.surfaceWater[gx];
    fr.inWater = sw > 1.0;

    // Tongue-snap hunting nearby springtails, striders, slugs, roaches, termites, pollinators!
    if (fr.tongueTimer <= 0 && engine.rng.fauna.next() < 1.2 * dt) {
      let hit = false;
      for (let si = 0; si < engine.springtails.length && !hit; si++) {
        const s = engine.springtails[si];
        const dx = s.x - fr.x;
        const dy = s.y - fr.y;
        if (dx > -11 && dx < 11 && dy > -11 && dy < 11 && Math.hypot(dx, dy) < 11) {
          fr.tongueX = s.x;
          fr.tongueY = s.y;
          fr.tongueTimer = 0.25;
          engine.springtails.splice(si, 1);
          hit = true;
        }
      }
      for (let pi = 0; pi < engine.pondCritters.length && !hit; pi++) {
        const p = engine.pondCritters[pi];
        if (p.kind !== 'strider') continue;
        const dx = p.x - fr.x;
        const dy = p.y - fr.y;
        if (dx > -12 && dx < 12 && dy > -12 && dy < 12 && Math.hypot(dx, dy) < 12) {
          fr.tongueX = p.x;
          fr.tongueY = p.y;
          fr.tongueTimer = 0.25;
          engine.pondCritters.splice(pi, 1);
          hit = true;
        }
      }
      for (let ai = 0; ai < engine.arthropods.length && !hit; ai++) {
        const ar = engine.arthropods[ai];
        const dx = ar.x - fr.x;
        const dy = ar.y - fr.y;
        if (ar.underground || dx > 10 || dx < -10 || dy > 10 || dy < -10 || Math.hypot(dx, dy) > 10) continue;
        fr.tongueX = ar.x;
        fr.tongueY = ar.y;
        fr.tongueTimer = 0.25;
        engine.arthropods.splice(ai, 1);
        hit = true;
      }
    }

    if (fr.hopTimer <= 0) {
      fr.hopTimer = 2.5 + engine.rng.fauna.next() * 4.5;
      fr.dir = engine.rng.fauna.next() < 0.5 ? -1 : 1;
      fr.vx = fr.dir * (9 + engine.rng.fauna.next() * 6) * 0.85;
      fr.vy = -(9 + engine.rng.fauna.next() * 5) * 0.85;
    }

    fr.vy += 28 * dt;
    fr.x = clamp(fr.x + fr.vx * dt, 6, W - 7);
    fr.y += fr.vy * dt;
    const nGx = clamp(Math.floor(fr.x), 0, W - 1);
    const ground = engine.surfaceY[nGx] - Math.max(0, engine.surfaceWater[nGx] - 0.5);
    if (fr.y >= ground) {
      fr.y = ground;
      fr.vx *= 0.2;
      fr.vy = 0;
    }
  }

  // -------- 8. ROBINS (avian predator of worms, slugs, snails, bugs, millipedes, centipedes) --------
  for (const r of engine.robins) {
    r.wingPhase += dt * (r.state === 'fly' ? 28 : 4);
    r.stateTimer -= dt;

    if (r.state === 'fly') {
      const dx = r.targetX - r.x;
      const dy = r.targetY - r.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d < 4) {
        r.state = 'hop';
        r.stateTimer = 5 + engine.rng.fauna.next() * 6;
        r.y = engine.surfaceY[clamp(Math.floor(r.x), 0, W - 1)];
        r.vx = 0;
        r.vy = 0;
      } else {
        const spd = 24; // smaller bird, slightly slower flight
        r.vx = lerp(r.vx, (dx / d) * spd, dt * 3.0);
        r.vy = lerp(r.vy, (dy / d) * spd, dt * 3.0);
        r.dir = r.vx >= 0 ? 1 : -1;
        r.x = clamp(r.x + r.vx * dt, 6, W - 7);
        r.y = clamp(r.y + r.vy * dt, 18, engine.surfaceY[clamp(Math.floor(r.x), 0, W - 1)]);
      }
    } else if (r.state === 'peck') {
      if (r.stateTimer <= 0) {
        r.state = 'hop';
        r.stateTimer = 3 + engine.rng.fauna.next() * 4;
      }
    } else {
      // Hop along ground hunting mollusks, bugs, shallow worms
      if (engine.rng.fauna.next() < 0.7 * dt) r.dir = engine.rng.fauna.next() < 0.5 ? -1 : 1;
      const nx = clamp(r.x + r.dir * 6.5 * dt, 8, W - 9);
      if (engine.surfaceWater[Math.floor(nx)] > 0.8) {
        r.state = 'fly';
        r.targetX = 24 + engine.rng.fauna.next() * (W - 48);
        r.targetY = 38 + engine.rng.fauna.next() * 42;
      } else {
        r.x = nx;
      }
      r.y = engine.surfaceY[clamp(Math.floor(r.x), 0, W - 1)];

      // Peck for nearby prey
      if (engine.rng.fauna.next() < 0.18 * dt) {
        for (let ai = 0; ai < engine.arthropods.length; ai++) {
          const ar = engine.arthropods[ai];
          const dx = ar.x - r.x;
          const dy = ar.y - r.y;
          if (ar.underground || dx > 7 || dx < -7 || dy > 7 || dy < -7 || Math.hypot(dx, dy) > 7) continue;
          engine.arthropods.splice(ai, 1);
          r.state = 'peck';
          r.stateTimer = 0.7;
          break;
        }
        if (r.state !== 'peck') {
          for (let si = 0; si < engine.slugs.length; si++) {
            const dx = engine.slugs[si].x - r.x;
            const dy = engine.slugs[si].y - r.y;
            if (dx > -6 && dx < 6 && dy > -6 && dy < 6 && Math.hypot(dx, dy) < 6) {
              engine.slugs.splice(si, 1);
              r.state = 'peck';
              r.stateTimer = 0.7;
              break;
            }
          }
        }
        if (r.state !== 'peck') {
          for (let wi = 0; wi < engine.worms.length; wi++) {
            const w = engine.worms[wi];
            const sy = engine.surfaceY[clamp(Math.floor(w.segments[0].x), 0, W - 1)];
            if (w.segments[0].y - sy < 3.5 && Math.abs(w.segments[0].x - r.x) < 6) {
              engine.worms.splice(wi, 1);
              r.state = 'peck';
              r.stateTimer = 0.8;
              break;
            }
          }
        }
      }

      if (r.stateTimer <= 0) {
        r.state = 'fly';
        r.targetX = 18 + engine.rng.fauna.next() * (W - 36);
        r.targetY = engine.surfaceY[clamp(Math.floor(r.targetX), 0, W - 1)] - (engine.rng.fauna.next() < 0.4 ? 0 : 28 + engine.rng.fauna.next() * 24);
      }
    }
  }

  // -------- 9. GENTLE ECOLOGICAL REPLENISHMENT --------
  // Keeps dynamic trophic cycles lively after predation events (disabled in Empty World)
  if (engine.preset !== 'empty') {
    if (engine.worms.length < 45 && engine.rng.fauna.next() < 0.4 * dt) {
      const x = 20 + engine.rng.fauna.next() * (W - 40);
      engine.spawnWormSpecies(x, engine.surfaceY[Math.floor(x)] + 7, 'red_wiggler', 'Adult');
    }
    if (engine.springtails.length < 10 && engine.rng.fauna.next() < 0.25 * dt) {
      engine.spawnSpringtail(20 + engine.rng.fauna.next() * (W - 40));
    }
    if (engine.slugs.length < 2 && engine.rng.fauna.next() < 0.04 * dt) {
      engine.spawnSlug(24 + engine.rng.fauna.next() * (W - 48));
    }
    if (engine.arthropods.length < 10 && engine.rng.fauna.next() < 0.1 * dt) {
      const pick = ['cockroach', 'woodlouse', 'millipede', 'termite'][Math.floor(engine.rng.fauna.next() * 4)] as
        | 'cockroach'
        | 'woodlouse'
        | 'millipede'
        | 'termite';
      const x = 22 + engine.rng.fauna.next() * (W - 44);
      engine.spawnArthropod(x, engine.surfaceY[Math.floor(x)] + (pick === 'termite' ? 8 : 0), pick);
    }
  }
}
