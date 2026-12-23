/**
 * Sky, atmosphere, surface water, soil edge, roots and mycelium drawing.
 *
 * Extracted from renderer.ts in tranche 5 (performance/architecture);
 * stateless draw functions, TerrariumRenderer delegates. No visual
 * change: bodies are the original method bodies.
 */
import type { TerrariumEngine } from './engine';
import { TREE_MORPHOLOGY } from './morphology';
import { hash2D } from './constants';
import { ghostRemaining, tipDrawProgress } from './smoothing';
import { HYPHA_TIP_SPEED, ROOT_TIP_SPEED } from './constants';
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
            const ripple = Math.sin(engine.simTime * 2.8 + px * 0.175) * 0.14;
            const wy = (engine.surfaceY[px] * 0.5 - engine.surfaceWater[px] + ripple) * sy;
            if (px === startX) ctx.moveTo(px * 0.5 * sx, wy);
            else ctx.lineTo((px + 0.5) * 0.5 * sx, wy);
          }
          for (let px = endX; px >= startX; px--) {
            ctx.lineTo((px + 0.5) * 0.5 * sx, (engine.surfaceY[px] * 0.5 + 0.8) * sy);
          }
          ctx.closePath();
          const minY = (engine.surfaceY[startX] * 0.5 - 24) * sy;
          const maxY = (engine.surfaceY[Math.floor((startX + endX) / 2)] * 0.5 + 2) * sy;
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
            const ripple = Math.sin(engine.simTime * 2.8 + px * 0.175) * 0.14;
            const wy = (engine.surfaceY[px] * 0.5 - engine.surfaceWater[px] + ripple) * sy;
            if (px === startX) ctx.moveTo((px + 0.5) * 0.5 * sx, wy);
            else ctx.lineTo((px + 0.5) * 0.5 * sx, wy);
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
  // profile: world-unit heights per grid column (renderer converts).
  const heights = profile ?? Float32Array.from(engine.surfaceY, (v) => v * 0.5);
  const n = engine.width;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0.25 * sx, heights[0] * sy);
  for (let x = 0; x < n - 1; x++) {
    const midX = (x + 1) * 0.5 * sx;
    const midY = ((heights[x] + heights[x + 1]) * 0.5) * sy;
    ctx.quadraticCurveTo((x + 0.5) * 0.5 * sx, heights[x] * sy, midX, midY);
  }
  ctx.lineTo((n - 0.5) * 0.5 * sx, heights[n - 1] * sy);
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
  for (let y = Math.floor(H * 0.42); y < H - 12; y += 12) {
    for (let x = 8; x < W - 8; x += 16) {
      const i = y * W + x;
      if (engine.material[i] === Material.Air || engine.material[i] === Material.Bedrock) continue;
      const m = engine.moisture[i];
      if (m < (boosted ? 0.44 : 0.66)) continue;
      const phase = (t * (0.42 + m * 0.45) + hash2D(x * 0.95, y * 0.7) * 10) % 1;
      ctx.fillStyle = `rgba(148, 218, 242, ${(boosted ? 0.44 : 0.2) * Math.sin(phase * Math.PI) * m})`;
      ctx.beginPath();
      ctx.arc((x + 0.5) * 0.5 * sx, (y * 0.5 + phase * 2.2) * sy, boosted ? 1.8 : 1.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

export function drawRoots(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number, layer: ViewLayer): void {
  ctx.save();
  ctx.lineCap = 'round';
  const rootAlpha = layer === 'mycelium' ? 0.7 : layer === 'natural' ? 0.94 : 0.5;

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

  const alpha = engine.renderAlpha();
  for (const p of engine.plants) {
    // Root collar / crown flare at the stem base, plus attachment
    // segments for any parentless primary (legacy snapshots): roots
    // must visibly connect to the trunk, never float below it.
    const flareW = Math.max(1.2, (p.roots[0]?.thickness ?? 1) * 1.5) * Math.sqrt(sx / 3);
    ctx.beginPath();
    ctx.moveTo(p.baseX * sx - flareW, (p.baseY - 0.4) * sy);
    ctx.quadraticCurveTo(p.baseX * sx, (p.baseY + 1.1) * sy, p.baseX * sx + flareW, (p.baseY - 0.4) * sy);
    ctx.quadraticCurveTo(p.baseX * sx, (p.baseY + 0.25) * sy, p.baseX * sx - flareW, (p.baseY - 0.4) * sy);
    ctx.fillStyle = `rgba(196, 164, 116, ${rootAlpha})`;
    ctx.fill();
    for (const r of p.roots) {
      if (r.parentId !== null) continue;
      if (Math.hypot(r.x - p.baseX, r.y - p.baseY) < 0.4) continue;
      ctx.beginPath();
      ctx.moveTo(p.baseX * sx, (p.baseY + 0.1) * sy);
      ctx.lineTo(r.x * sx, r.y * sy);
      ctx.lineWidth = Math.max(0.9, r.thickness * 1.1 * Math.sqrt(sx / 3));
      ctx.strokeStyle = `rgba(214, 186, 140, ${rootAlpha})`;
      ctx.stroke();
    }
    const map = new Map(p.roots.map((r) => [r.id, r]));
    for (const r of p.roots) {
      if (r.parentId === null) continue;
      const parent = map.get(r.parentId);
      if (!parent) continue;
      // Tip extension from model progress: sections grow continuously
      // from the parent endpoint, never appear whole.
      const progress = tipDrawProgress(r.growProgress, r.segLength, ROOT_TIP_SPEED, alpha);
      if (progress <= 0.01) continue;
      const tipX = lerp(parent.x, r.x, progress);
      const tipY = lerp(parent.y, r.y, progress);
      ctx.beginPath();
      ctx.moveTo(parent.x * sx, parent.y * sy);
      ctx.quadraticCurveTo(
        lerp(parent.x, (parent.x + r.x) * 0.5 + (hash2D(r.id, p.id) - 0.5) * 0.9, progress) * sx,
        lerp(parent.y, (parent.y + r.y) * 0.5, progress) * sy,
        tipX * sx,
        tipY * sy,
      );
      ctx.lineWidth = Math.max(0.85, r.thickness * 1.05 * Math.sqrt(sx / 3) * (0.5 + 0.5 * progress));
      ctx.strokeStyle = r.mycorrhizal ? `rgba(232, 214, 164, ${Math.min(0.97, rootAlpha + 0.1)})` : `rgba(214, 186, 140, ${rootAlpha})`;
      ctx.stroke();
      // Root hairs on fine laterals at deep zoom (LOD: only when a
      // cell is at least ~7px, so overview stays clean and fast).
      if (sx >= 5 && (r.order ?? 0) >= 1 && progress > 0.6) {
        ctx.strokeStyle = `rgba(226, 208, 170, ${rootAlpha * 0.55})`;
        ctx.lineWidth = 0.5;
        const hairCount = Math.max(2, Math.round(5 * (TREE_MORPHOLOGY[p.species]?.root.hairDensity ?? 1)));
        for (let k = 0; k < hairCount; k++) {
          const t = 0.15 + (k / Math.max(1, hairCount)) * 0.75;
          const hx = lerp(parent.x, r.x, t * progress);
          const hy = lerp(parent.y, r.y, t * progress);
          const ha = r.angle + (hash2D(r.id * 3 + k, p.id) - 0.5) * 2.4;
          ctx.beginPath();
          ctx.moveTo(hx * sx, hy * sy);
          ctx.lineTo((hx + Math.cos(ha) * 0.8) * sx, (hy + Math.sin(ha) * 0.8) * sy);
          ctx.stroke();
        }
      }
      if (r.mycorrhizal && progress > 0.7 && (layer === 'natural' || layer === 'mycelium' || layer === 'nutrients')) {
        ctx.fillStyle = layer === 'mycelium' ? 'rgba(246, 224, 156, 0.82)' : 'rgba(232, 212, 148, 0.48)';
        ctx.beginPath();
        ctx.arc(tipX * sx, tipY * sy, layer === 'mycelium' ? 2.4 : 1.5, 0, Math.PI * 2);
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
    const progress = tipDrawProgress(h.growProgress, h.segLength, HYPHA_TIP_SPEED, alpha);
    // Drawn tip position: parent → node interpolated by growth progress.
    let tipX = h.x;
    let tipY = h.y;
    if (h.parentId !== null) {
      const parent = engine.hyphaMap.get(h.parentId);
      if (parent) {
        tipX = lerp(parent.x, h.x, progress);
        tipY = lerp(parent.y, h.y, progress);
        if (progress > 0.01) {
          const phaseWeight = h.phase === 'Rhizomorph' ? 1.38 : h.phase === 'Mycorrhizal' ? 1.25 : h.phase === 'Germ' ? 0.65 : 1.0;
          const baseAlpha = spotlight ? Math.min(0.96, 0.35 + h.energy * 0.6) : Math.min(0.78, 0.22 + h.energy * 0.44);
          const segAlpha = baseAlpha * (0.25 + 0.75 * progress);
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
          // Tapered, meandering segment (tranche 7 geometry): drawn as
          // a filled ribbon along a bent quadratic curve, width
          // tapering from parent diameter to a pointed tip — no long
          // straight rounded-capsule sections. Diameter varies along
          // the length via the taper; junctions get a small node disc.
          const bend = h.bend ?? (hash2D(h.id, 3.3) - 0.5) * 0.6;
          const segDx = h.x - parent.x;
          const segDy = h.y - parent.y;
          const segLenCells = Math.max(0.2, Math.hypot(segDx, segDy));
          const perpX = -segDy / segLenCells;
          const perpY = segDx / segLenCells;
          const ctrlX = (parent.x + h.x) * 0.5 + perpX * bend;
          const ctrlY = (parent.y + h.y) * 0.5 + perpY * bend;
          const widthScale = phaseWeight * (spotlight ? 1.15 : 0.82) * (0.45 + 0.55 * progress) * Math.sqrt(Math.max(0.4, sx / 3));
          const w0 = Math.max(0.22, parent.thickness * widthScale) * 0.5;
          const w1 = Math.max(0.08, h.thickness * widthScale * (h.isTip ? 0.18 : 0.62)) * 0.5;
          const steps = 3;
          const leftPts: Array<[number, number]> = [];
          const rightPts: Array<[number, number]> = [];
          for (let k = 0; k <= steps; k++) {
            const t = (k / steps) * progress;
            const mt = 1 - t;
            const px = mt * mt * parent.x + 2 * mt * t * ctrlX + t * t * h.x;
            const py = mt * mt * parent.y + 2 * mt * t * ctrlY + t * t * h.y;
            const w = lerp(w0, w1, k / steps);
            leftPts.push([(px + (perpX * w) / sx) * sx, (py + (perpY * w) / sy) * sy]);
            rightPts.push([(px - (perpX * w) / sx) * sx, (py - (perpY * w) / sy) * sy]);
          }
          ctx.beginPath();
          ctx.moveTo(leftPts[0][0], leftPts[0][1]);
          for (let k = 1; k <= steps; k++) ctx.lineTo(leftPts[k][0], leftPts[k][1]);
          for (let k = steps; k >= 0; k--) ctx.lineTo(rightPts[k][0], rightPts[k][1]);
          ctx.closePath();
          ctx.fillStyle = `hsla(${hue}, ${saturation}%, ${lightness}%, ${segAlpha})`;
          ctx.fill();
          if ((h.order ?? 0) <= 1 && sx >= 5) {
            ctx.beginPath();
            ctx.arc(parent.x * sx, parent.y * sy, Math.max(0.5, w0 * 0.9), 0, Math.PI * 2);
            ctx.fill();
          }
          // Septa: cross-walls along the segment at deep zoom.
          if (sx >= 9 && progress > 0.5 && (h.order ?? 0) <= 1) {
            ctx.strokeStyle = `hsla(${hue}, ${saturation}%, ${lightness - 18}%, ${segAlpha * 0.8})`;
            ctx.lineWidth = 0.6;
            const dx = h.x - parent.x;
            const dy = h.y - parent.y;
            const segPx = Math.hypot(dx, dy);
            const septa = Math.floor(segPx / 0.85);
            for (let k = 1; k <= septa; k++) {
              const t = (k / (septa + 1)) * progress;
              const cxp = parent.x + dx * t;
              const cyp = parent.y + dy * t;
              const px = (-dy / Math.max(0.01, segPx)) * 0.22;
              const py = (dx / Math.max(0.01, segPx)) * 0.22;
              ctx.beginPath();
              ctx.moveTo((cxp - px) * sx, (cyp - py) * sy);
              ctx.lineTo((cxp + px) * sx, (cyp + py) * sy);
              ctx.stroke();
            }
          }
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
