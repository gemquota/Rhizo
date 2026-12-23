/**
 * Sky, atmosphere, surface water, soil edge, roots and mycelium drawing.
 *
 * Extracted from renderer.ts in tranche 5 (performance/architecture);
 * stateless draw functions, TerrariumRenderer delegates. No visual
 * change: bodies are the original method bodies.
 */
import type { TerrariumEngine } from './engine';
import { hash2D } from './constants';
import { ghostRemaining, hyphaGrowthProgress } from './smoothing';
import { Material, ViewLayer } from './types';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function drawSky(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, w: number, h: number, layer: ViewLayer): void {
  const rainFrac = engine.params.rainfall / 100;
  const sunFrac = engine.params.sunlight / 100;
  const cloudFrac = engine.params.cloudCover / 100;
  const { fallFactor } = engine.getSeason();

  if (layer === 'mycelium') {
    const grad = ctx.createLinearGradient(0, 0, 0, h * 0.7);
    grad.addColorStop(0, '#0c100f');
    grad.addColorStop(1, '#1a221d');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    return;
  }

  const darken = 1 - Math.max(rainFrac, cloudFrac) * 0.24;
  const topR = Math.round(lerp(24, 42, sunFrac) * darken + fallFactor * 8);
  const topG = Math.round(lerp(32, 52, sunFrac) * darken);
  const topB = Math.round(lerp(32, 48, sunFrac) * darken);

  const horR = Math.round(lerp(66, 126, sunFrac) * darken + fallFactor * 16);
  const horG = Math.round(lerp(76, 134, sunFrac) * darken + fallFactor * 4);
  const horB = Math.round(lerp(68, 118, sunFrac) * darken);

  const grad = ctx.createLinearGradient(0, 0, 0, h * 0.74);
  grad.addColorStop(0, `rgb(${topR},${topG},${topB})`);
  grad.addColorStop(1, `rgb(${horR},${horG},${horB})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Drifting clouds responding directly to cloudCover & wind
  if (cloudFrac > 0.08) {
    ctx.save();
    const drift = (engine.simTime * (1.5 + engine.params.wind * 0.08)) % (w + 480);
    const count = 3 + Math.round(cloudFrac * 4);
    for (let k = 0; k < count; k++) {
      const cx = ((k * 260 + drift * (0.35 + k * 0.1)) % (w + 480)) - 240;
      const cy = h * (0.07 + (k % 3) * 0.06);
      const rx = 160 + (k % 3) * 52;
      const cGrad = ctx.createRadialGradient(cx, cy, 8, cx, cy, rx);
      const alpha = 0.04 + cloudFrac * 0.11;
      cGrad.addColorStop(0, `rgba(218, 226, 222, ${alpha})`);
      cGrad.addColorStop(1, 'rgba(218, 226, 222, 0)');
      ctx.fillStyle = cGrad;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, 34 + (k % 2) * 18, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

export function drawAtmosphereShafts(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, w: number, h: number): void {
  const sun = engine.params.sunlight / 100;
  const cloud = engine.params.cloudCover / 100;
  const strength = sun * (1 - cloud * 0.65) * 0.085;
  if (strength < 0.01) return;
  ctx.save();
  const tilt = 0.16 + Math.sin(engine.simTime * 0.1) * 0.03;
  for (let i = 0; i < 4; i++) {
    const x = w * (0.14 + i * 0.24) + Math.sin(engine.simTime * 0.08 + i) * 28;
    const bw = 90 + (i % 2) * 55;
    const grad = ctx.createLinearGradient(x, 0, x + h * tilt, h * 0.72);
    grad.addColorStop(0, `rgba(248, 236, 198, ${strength})`);
    grad.addColorStop(1, 'rgba(248, 236, 198, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(x - bw * 0.5, 0);
    ctx.lineTo(x + bw * 0.5, 0);
    ctx.lineTo(x + bw * 1.15 + h * tilt, h * 0.74);
    ctx.lineTo(x - bw * 0.2 + h * tilt, h * 0.74);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

export function drawSurfaceWater(
  ctx: CanvasRenderingContext2D,
  engine: TerrariumEngine,
  sx: number,
  sy: number,
  layer: ViewLayer,
  pass: 'back' | 'meniscus',
): void {
  ctx.save();
  const W = engine.width;
  let inPool = false;
  let startX = 0;
  for (let x = 0; x <= W; x++) {
    const has = x < W && engine.surfaceWater[x] > 0.18;
    if (has && !inPool) {
      inPool = true;
      startX = x;
    } else if (!has && inPool) {
      inPool = false;
      const endX = x - 1;
      if (endX > startX) {
        if (pass === 'back') {
          ctx.beginPath();
          for (let px = startX; px <= endX; px++) {
            const ripple = Math.sin(engine.simTime * 2.8 + px * 0.35) * 0.14;
            const wy = (engine.surfaceY[px] - engine.surfaceWater[px] + ripple) * sy;
            if (px === startX) ctx.moveTo(px * sx, wy);
            else ctx.lineTo((px + 0.5) * sx, wy);
          }
          for (let px = endX; px >= startX; px--) {
            ctx.lineTo((px + 0.5) * sx, (engine.surfaceY[px] + 0.8) * sy);
          }
          ctx.closePath();
          const minY = (engine.surfaceY[startX] - 24) * sy;
          const maxY = (engine.surfaceY[Math.floor((startX + endX) / 2)] + 2) * sy;
          const wg = ctx.createLinearGradient(0, minY, 0, maxY);
          if (layer === 'moisture') {
            wg.addColorStop(0, 'rgba(130, 224, 250, 0.82)');
            wg.addColorStop(1, 'rgba(22, 108, 168, 0.88)');
          } else {
            wg.addColorStop(0, 'rgba(116, 186, 206, 0.44)');
            wg.addColorStop(1, 'rgba(28, 76, 98, 0.68)');
          }
          ctx.fillStyle = wg;
          ctx.fill();
        } else {
          ctx.beginPath();
          for (let px = startX; px <= endX; px++) {
            const ripple = Math.sin(engine.simTime * 2.8 + px * 0.35) * 0.14;
            const wy = (engine.surfaceY[px] - engine.surfaceWater[px] + ripple) * sy;
            if (px === startX) ctx.moveTo((px + 0.5) * sx, wy);
            else ctx.lineTo((px + 0.5) * sx, wy);
          }
          ctx.strokeStyle = 'rgba(218, 244, 255, 0.65)';
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
      }
    }
  }
  ctx.restore();
}

export function drawSoilSurfaceEdge(
  ctx: CanvasRenderingContext2D,
  engine: TerrariumEngine,
  sx: number,
  sy: number,
  layer: ViewLayer,
  profile?: Float32Array,
): void {
  // Smoothed contour (tranche 6): quadratic spline through the midpoints
  // of the slope-aware smoothed surface profile, so gentle slopes and
  // erosion/sediment cell flips interpolate between columns instead of
  // stepping. Flat terrain stays exactly flat; cliffs stay sharp (the
  // profile itself is cliff-preserving, see smoothing.ts). Probe and
  // brushes still map to true grid cells — this is render-only.
  const heights = profile ?? engine.surfaceY;
  const n = engine.width;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0.5 * sx, heights[0] * sy);
  for (let x = 0; x < n - 1; x++) {
    const midX = (x + 1) * sx;
    const midY = ((heights[x] + heights[x + 1]) * 0.5) * sy;
    ctx.quadraticCurveTo((x + 0.5) * sx, heights[x] * sy, midX, midY);
  }
  ctx.lineTo((n - 0.5) * sx, heights[n - 1] * sy);
  ctx.strokeStyle = layer === 'mycelium' ? 'rgba(145, 165, 135, 0.25)' : 'rgba(196, 180, 146, 0.26)';
  ctx.lineWidth = 1.0;
  ctx.stroke();
  ctx.restore();
}

export function drawSubsurfaceSparkles(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number, boosted: boolean): void {
  ctx.save();
  const W = engine.width;
  const H = engine.height;
  const t = engine.simTime;
  for (let y = Math.floor(H * 0.42); y < H - 6; y += 6) {
    for (let x = 4; x < W - 4; x += 8) {
      const i = y * W + x;
      if (engine.material[i] === Material.Air || engine.material[i] === Material.Bedrock) continue;
      const m = engine.moisture[i];
      if (m < (boosted ? 0.44 : 0.66)) continue;
      const phase = (t * (0.42 + m * 0.45) + hash2D(x * 1.9, y * 1.4) * 10) % 1;
      ctx.fillStyle = `rgba(148, 218, 242, ${(boosted ? 0.44 : 0.2) * Math.sin(phase * Math.PI) * m})`;
      ctx.beginPath();
      ctx.arc((x + 0.5) * sx, (y + phase * 2.2) * sy, boosted ? 1.8 : 1.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

export function drawRoots(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number, layer: ViewLayer): void {
  ctx.save();
  ctx.lineCap = 'round';
  const rootAlpha = layer === 'mycelium' ? 0.62 : layer === 'natural' ? 0.78 : 0.42;

  // Clonal horizontal runners / rhizomes / Aspen sucker cords linking mothers & daughter pups!
  for (const p of engine.plants) {
    if (p.motherX !== undefined && p.motherY !== undefined) {
      const my = (p.species === 'aspen' ? p.baseY + 6 : p.baseY + 2.5);
      ctx.beginPath();
      ctx.moveTo(p.motherX * sx, p.motherY * sy);
      ctx.quadraticCurveTo(
        ((p.motherX + p.baseX) * 0.5) * sx,
        ((p.motherY + my) * 0.5 + 2.2) * sy,
        p.baseX * sx,
        my * sy,
      );
      ctx.strokeStyle =
        p.species === 'aspen'
          ? `rgba(218, 198, 152, ${Math.min(0.92, rootAlpha + 0.12)})`
          : `rgba(176, 168, 128, ${rootAlpha * 0.9})`;
      ctx.lineWidth = Math.max(1.3, sx * (p.species === 'aspen' ? 0.58 : 0.42));
      ctx.setLineDash([4, 2]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  for (const p of engine.plants) {
    const map = new Map(p.roots.map((r) => [r.id, r]));
    for (const r of p.roots) {
      if (r.parentId === null) continue;
      const parent = map.get(r.parentId);
      if (!parent) continue;
      ctx.beginPath();
      ctx.moveTo(parent.x * sx, parent.y * sy);
      ctx.quadraticCurveTo(
        ((parent.x + r.x) * 0.5 + (hash2D(r.id, p.id) - 0.5) * 1.4) * sx,
        (parent.y + r.y) * 0.5 * sy,
        r.x * sx,
        r.y * sy,
      );
      ctx.lineWidth = Math.max(0.75, r.thickness * 0.85 * Math.sqrt(sx / 3));
      ctx.strokeStyle = r.mycorrhizal ? `rgba(218, 198, 150, ${Math.min(0.94, rootAlpha + 0.14)})` : `rgba(168, 134, 96, ${rootAlpha})`;
      ctx.stroke();
      if (r.mycorrhizal && (layer === 'natural' || layer === 'mycelium' || layer === 'nutrients')) {
        ctx.fillStyle = layer === 'mycelium' ? 'rgba(246, 224, 156, 0.82)' : 'rgba(232, 212, 148, 0.48)';
        ctx.beginPath();
        ctx.arc(r.x * sx, r.y * sy, layer === 'mycelium' ? 2.4 : 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

export function drawMycelium(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number, layer: ViewLayer): void {
  const spotlight = layer === 'mycelium';
  // Subtle per-genet hue so competing territories read as distinct
  // individuals in the mycelium layer without turning natural view neon.
  const hueByGenet = new Map(engine.genets.map((g) => [g.id, g.hue]));
  // Smooth growth (tranche 6): each segment is drawn at partial length,
  // easing from its parent to full length over ~0.9 sim-seconds, with
  // render alpha interpolating within the current fixed step so tips
  // extend continuously instead of popping in whole on growth ticks.
  // Render-only: sim state, snapshots and determinism are untouched.
  const alpha = engine.renderAlpha();
  const simTime = engine.simTime;
  ctx.save();
  ctx.lineCap = 'round';

  // Fading ghosts of regressed/severed hyphae: shrink toward the parent
  // endpoint and fade out rather than vanishing in one frame.
  for (const ghost of engine.hyphaGhosts) {
    const remaining = ghostRemaining(ghost.startedAt, ghost.expiresAt, simTime, alpha);
    if (remaining <= 0) continue;
    const tipX = lerp(ghost.x1, ghost.x2, remaining);
    const tipY = lerp(ghost.y1, ghost.y2, remaining);
    ctx.beginPath();
    ctx.moveTo(ghost.x1 * sx, ghost.y1 * sy);
    ctx.lineTo(tipX * sx, tipY * sy);
    ctx.lineWidth = Math.max(0.3, ghost.thickness * remaining * (spotlight ? 1.0 : 0.75));
    ctx.strokeStyle = `hsla(${ghost.hue}, ${spotlight ? 44 : 30}%, 70%, ${(spotlight ? 0.55 : 0.38) * remaining})`;
    ctx.stroke();
  }

  for (const h of engine.hyphae) {
    const progress = hyphaGrowthProgress(h.bornAt, simTime, alpha);
    // Drawn tip position: parent → node interpolated by growth progress.
    let tipX = h.x;
    let tipY = h.y;
    if (h.parentId !== null) {
      const parent = engine.hyphaMap.get(h.parentId);
      if (parent) {
        tipX = lerp(parent.x, h.x, progress);
        tipY = lerp(parent.y, h.y, progress);
        if (progress > 0.01) {
          ctx.beginPath();
          ctx.moveTo(parent.x * sx, parent.y * sy);
          ctx.quadraticCurveTo(
            lerp(parent.x, (parent.x + h.x) * 0.5 + (hash2D(h.id, 3.3) - 0.5) * 1.4, progress) * sx,
            lerp(parent.y, (parent.y + h.y) * 0.5 + (hash2D(h.id, 7.1) - 0.5) * 1.1, progress) * sy,
            tipX * sx,
            tipY * sy,
          );
          const phaseWeight = h.phase === 'Rhizomorph' ? 1.38 : h.phase === 'Mycorrhizal' ? 1.25 : h.phase === 'Germ' ? 0.65 : 1.0;
          const baseAlpha = spotlight ? Math.min(0.96, 0.35 + h.energy * 0.6) : Math.min(0.78, 0.22 + h.energy * 0.44);
          // Fade and thicken in as the segment extends.
          const segAlpha = baseAlpha * (0.25 + 0.75 * progress);
          ctx.lineWidth = Math.max(0.3, h.thickness * phaseWeight * (spotlight ? 1.15 : 0.82) * (0.45 + 0.55 * progress));
          const hue = hueByGenet.get(h.colonyId) ?? 44;
          const saturation = spotlight ? 52 : 34;
          const lightness =
            h.phase === 'Mycorrhizal' || h.dockedPlantId
              ? 76
              : h.phase === 'Rhizomorph'
                ? 72
                : h.phase === 'Germ'
                  ? 68
                  : 70;
          ctx.strokeStyle = `hsla(${hue}, ${saturation}%, ${lightness}%, ${segAlpha})`;
          ctx.stroke();
        }
      }
    }
    if (h.anastomosisTargetId !== null && progress > 0.5) {
      const target = engine.hyphaMap.get(h.anastomosisTargetId);
      if (target) {
        const fade = (progress - 0.5) * 2;
        ctx.beginPath();
        ctx.moveTo(h.x * sx, h.y * sy);
        ctx.lineTo(target.x * sx, target.y * sy);
        ctx.lineWidth = spotlight ? 0.85 : 0.55;
        ctx.strokeStyle = spotlight ? `rgba(220, 212, 180, ${0.46 * fade})` : `rgba(222, 214, 188, ${0.28 * fade})`;
        ctx.stroke();
      }
    }
    if (h.isTip && progress > 0.05) {
      ctx.fillStyle = spotlight ? 'rgba(255, 240, 196, 0.85)' : 'rgba(242, 232, 204, 0.5)';
      ctx.beginPath();
      ctx.arc(tipX * sx, tipY * sy, (spotlight ? 1.4 : 0.85) * (0.5 + 0.5 * progress), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  for (const pulse of engine.pulses) {
    const a = engine.hyphaMap.get(pulse.fromNodeId);
    const b = engine.hyphaMap.get(pulse.toNodeId);
    if (!a || !b) continue;
    const px = lerp(a.x, b.x, pulse.t) * sx;
    const py = lerp(a.y, b.y, pulse.t) * sy;
    ctx.fillStyle = pulse.kind === 'nutrient' ? 'rgba(132, 232, 174, 0.88)' : 'rgba(255, 224, 146, 0.88)';
    ctx.beginPath();
    ctx.arc(px, py, spotlight ? 2.0 : 1.35, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}
