/**
 * Mushroom and plant drawing (all species renderers).
 *
 * Extracted from renderer.ts in tranche 5 (performance/architecture);
 * stateless draw functions, TerrariumRenderer delegates. No visual
 * change: bodies are the original method bodies.
 */
import type { TerrariumEngine } from './engine';
import { Mushroom, PlantNode, Plant } from './types';
import { TREE_MORPHOLOGY, barkColor } from './morphology';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function drawMushroom(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, m: Mushroom, sx: number, sy: number): void {
  const k = m.maturity;
  if (k < 0.05) return;
  const bx = m.x * sx;
  const by = m.y * sy;

  if (m.variant === 'bracket') {
    // Tiered polypore shelf fungi protruding from tree bark!
    const side = m.attachedSide ?? 1;
    const r = m.capRadius * k * sx * 0.6;
    ctx.save();
    for (let t = 0; t < 3; t++) {
      const yOff = (t - 1) * r * 0.55;
      const w = r * (1.25 - Math.abs(t - 1) * 0.25);
      ctx.fillStyle = `hsl(${26 + t * 4 + m.hueShift}, 44%, ${56 - t * 6}%)`;
      ctx.beginPath();
      ctx.ellipse(bx + side * w * 0.5, by + yOff, w * 0.68, w * 0.24, side * 0.12, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(244, 228, 198, 0.42)';
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  const h = m.targetHeight * k * sy * 0.75;
  const r = m.capRadius * k * sx * 0.72;
  const tx = bx + m.lean * h + Math.sin(engine.simTime * 1.4 + m.id) * 1.0 * k;
  const ty = by - h;

  ctx.save();
  if (m.variant === 'coral') {
    // Branching woodland coral fungus cluster
    ctx.strokeStyle = `hsl(${38 + m.hueShift}, 65%, 72%)`;
    ctx.lineWidth = Math.max(1.2, r * 0.24);
    ctx.lineCap = 'round';
    for (let a = -2; a <= 2; a++) {
      const ax = bx + a * r * 0.38;
      ctx.beginPath();
      ctx.moveTo(bx, by + 1);
      ctx.quadraticCurveTo(bx + a * r * 0.2, by - h * 0.5, ax, by - h * (0.72 + (2 - Math.abs(a)) * 0.16));
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  // Stipe
  ctx.beginPath();
  ctx.moveTo(bx, by + 1);
  ctx.quadraticCurveTo(bx + m.lean * h * 0.3, by - h * 0.55, tx, ty);
  ctx.strokeStyle = m.variant === 'chanterelle' ? '#d9b77c' : '#e6dfd0';
  ctx.lineWidth = Math.max(1.4, r * 0.32);
  ctx.lineCap = 'round';
  ctx.stroke();

  if (m.variant === 'morel') {
    // Conical honeycombed morel cap
    ctx.fillStyle = '#6f5134';
    ctx.beginPath();
    ctx.ellipse(tx, ty - r * 0.25, r * 0.62, r * 1.05, m.lean * 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(218, 188, 140, 0.35)';
    for (let i = 0; i < 6; i++) {
      ctx.beginPath();
      ctx.arc(tx + Math.sin(i * 2.4) * r * 0.26, ty - r * 0.7 + i * r * 0.2, r * 0.12, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (m.variant === 'amanita') {
    ctx.fillStyle = '#b94438';
    ctx.beginPath();
    ctx.moveTo(tx - r, ty + 1);
    ctx.quadraticCurveTo(tx, ty - r * 1.05, tx + r, ty + 1);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#f2ede0';
    for (const [ox, oy] of [[-0.45, -0.32], [0.05, -0.58], [0.46, -0.28], [-0.15, -0.2]]) {
      ctx.beginPath();
      ctx.arc(tx + ox * r, ty + oy * r, Math.max(1.0, r * 0.14), 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (m.variant === 'chanterelle') {
    ctx.fillStyle = '#dba038';
    ctx.beginPath();
    ctx.moveTo(tx - r * 1.05, ty - r * 0.2);
    ctx.quadraticCurveTo(tx, ty + r * 0.28, tx + r * 1.05, ty - r * 0.2);
    ctx.quadraticCurveTo(tx, ty - r * 0.55, tx - r * 1.05, ty - r * 0.2);
    ctx.fill();
  } else {
    ctx.fillStyle = `hsl(${32 + m.hueShift}, 42%, 68%)`;
    ctx.beginPath();
    ctx.moveTo(tx - r, ty + 1);
    ctx.quadraticCurveTo(tx, ty - r * 1.05, tx + r, ty + 1);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

export function drawPlant(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, p: Plant, sx: number, sy: number): void {
  const wind = engine.getWindAt(p.baseY - 24);
  const swayBase = Math.sin(engine.simTime * 1.35 + p.swayOffset) * (0.01 + Math.abs(wind) * 0.0022) + wind * 0.0018;
  const { fallFactor } = engine.getSeason();
  const leafHueShift = p.species === 'birch' || p.species === 'aspen' ? -fallFactor * 52 : p.species === 'oak' ? -fallFactor * 60 : 0;

  if (p.species === 'moss') {
    drawMoss(ctx, p, sx, sy, swayBase);
    return;
  }
  if (p.species === 'grass') {
    drawGrass(ctx, p, sx, sy, swayBase);
    return;
  }
  if (p.species === 'fern') {
    drawFern(ctx, p, sx, sy, swayBase);
    return;
  }
  if (p.species === 'agave') {
    drawAgave(ctx, p, sx, sy, swayBase);
    return;
  }
  if (p.species === 'reed') {
    drawReed(ctx, engine, p, sx, sy, swayBase);
    return;
  }
  if (p.species === 'anubias') {
    drawAnubias(ctx, engine, p, sx, sy);
    return;
  }
  if (p.species === 'lily') {
    drawLily(ctx, engine, p, sx, sy);
    return;
  }

  const isTree = p.species === 'oak' || p.species === 'birch' || p.species === 'pine' || p.species === 'willow' || p.species === 'aspen';
  const worldPos = new Map<number, { x1: number; y1: number; x2: number; y2: number; angle: number }>();

  for (const n of p.nodes) {
    let x1 = p.baseX;
    let y1 = p.baseY;
    if (n.parentId !== null) {
      const pw = worldPos.get(n.parentId);
      if (pw) {
        x1 = pw.x2;
        y1 = pw.y2;
      }
    }
    const flex = n.kind === 'weeping' ? swayBase * 2.4 : swayBase * (0.4 + n.depth * 0.65) * (isTree ? 0.85 : 1.5);
    const ang = n.angle + flex + Math.sin(engine.simTime * 1.8 + n.leafPhase) * flex * 0.25;
    worldPos.set(n.id, {
      x1,
      y1,
      x2: x1 + Math.cos(ang) * n.length,
      y2: y1 + Math.sin(ang) * n.length,
      angle: ang,
    });
  }

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. Bark / stems / branches / whorls / weeping whips
  for (const n of p.nodes) {
    const wp = worldPos.get(n.id);
    if (!wp) continue;
    ctx.beginPath();
    ctx.moveTo(wp.x1 * sx, wp.y1 * sy);
    if (n.kind === 'weeping') {
      const mx = lerp(wp.x1, wp.x2, 0.5) + Math.sin(engine.simTime * 1.4 + n.leafPhase) * 2.2;
      ctx.quadraticCurveTo(mx * sx, lerp(wp.y1, wp.y2, 0.5) * sy, wp.x2 * sx, wp.y2 * sy);
    } else {
      ctx.lineTo(wp.x2 * sx, wp.y2 * sy);
    }

    if (isTree) {
      // Bark lifecycle: green seedling -> light sapling -> adult,
      // base oldest/darkest, tip greenest (morphology.barkColor).
      const buriedSeg = (wp.y1 + wp.y2) * 0.5 > engine.surfaceAt(p.baseX) + 0.3;
      ctx.strokeStyle = buriedSeg
        ? 'hsl(48, 26%, 62%)' // pale buried stem, continuous crown->tip
        : p.species === 'willow' && n.kind === 'weeping'
          ? `hsla(${p.foliageHue - 10}, 30%, 34%, 0.78)`
          : barkColor(p, n.depthFactor);
      ctx.lineWidth = Math.max(0.85, n.thickness * (p.species === 'oak' ? 1.35 : 1.2) * (sx / 3));
    } else {
      ctx.strokeStyle = `hsl(${p.foliageHue - 8}, 30%, 34%)`;
      ctx.lineWidth = Math.max(0.9, n.thickness * 1.25 * (sx / 3));
    }
    ctx.stroke();

    // Iconic birch/aspen horizontal dark bark lenticels!
    if ((p.species === 'birch' || p.species === 'aspen') && n.kind === 'stem' && n.length > 3.5 && p.maturity > 0.25) {
      ctx.strokeStyle = 'rgba(42, 38, 34, 0.55)';
      ctx.lineWidth = 1.0;
      const bx = lerp(wp.x1, wp.x2, 0.45) * sx;
      const by = lerp(wp.y1, wp.y2, 0.45) * sy;
      ctx.beginPath();
      ctx.moveTo(bx - n.thickness * 0.65, by);
      ctx.lineTo(bx + n.thickness * 0.65, by);
      ctx.stroke();
    }
  }

  // 2. Species-specific foliage!
  for (const n of p.nodes) {
    if (!n.hasLeaf || n.leafGrowth < 0.05) continue;
    const wp = worldPos.get(n.id);
    if (!wp) continue;

    if (p.species === 'pine' && n.kind === 'whorl') {
      // Layered dark-emerald conifer needle fans along horizontal whorl branch
      const fans = 5;
      for (let f = 1; f <= fans; f++) {
        const t = f / fans;
        const fx = lerp(wp.x1, wp.x2, t) * sx;
        const fy = lerp(wp.y1, wp.y2, t) * sy;
        const sz = n.leafSize * n.leafGrowth * (1.15 - t * 0.35) * (sx * 0.42);
        drawLeafShape(ctx, fx, fy, wp.angle - 0.8, sz * 1.4, sz * 0.55, `hsla(${p.foliageHue + f * 2}, 38%, ${24 + f * 2}%, 0.94)`);
        drawLeafShape(ctx, fx, fy, wp.angle + 0.8, sz * 1.35, sz * 0.52, `hsla(${p.foliageHue}, 36%, ${20 + f * 2}%, 0.94)`);
      }
    } else if (p.species === 'willow' && n.kind === 'weeping') {
      // Slender narrow drooping willow leaflets cascading along the whip
      for (let k = 1; k <= 5; k++) {
        const t = k / 5;
        const lx = lerp(wp.x1, wp.x2, t) * sx;
        const ly = lerp(wp.y1, wp.y2, t) * sy;
        const sz = n.leafSize * n.leafGrowth * (sx * 0.48);
        drawLeafShape(ctx, lx, ly, Math.PI * 0.5 + (k % 2 === 0 ? 0.45 : -0.45), sz * 1.85, sz * 0.36, `hsla(${p.foliageHue + leafHueShift}, 40%, ${36 + k * 2}%, 0.88)`);
      }
    } else if (p.species === 'oak' || p.species === 'birch' || p.species === 'aspen' || p.species === 'willow') {
      const shape = TREE_MORPHOLOGY[p.species]?.leafShape;
      const count = p.species === 'oak' ? 4 : 3;
      for (let k = 0; k < count; k++) {
        const t = (k + 0.4) / count;
        const lx = lerp(wp.x1, wp.x2, t) * sx;
        const ly = lerp(wp.y1, wp.y2, t) * sy;
        const ang = wp.angle + (k % 2 === 0 ? 1 : -1) * (0.65 + k * 0.2);
        const sz = n.leafSize * n.leafGrowth * (sx * 0.44);
        const lit = (p.species === 'birch' || p.species === 'aspen' ? 46 : 30) + k * 4;
        const col = `hsla(${p.foliageHue + leafHueShift + (k - 1) * 6}, 42%, ${lit}%, 0.9)`;
        if (shape === 'lobed') {
          // Oak: overlapping lobes along the leaf axis.
          for (let lobe = 0; lobe < 3; lobe++) {
            const d = sz * (0.35 + lobe * 0.42);
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.arc(lx + Math.cos(ang) * d, ly + Math.sin(ang) * d, Math.max(0.7, sz * (0.42 - lobe * 0.07)), 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (shape === 'round') {
          // Aspen: round blade on a long petiole.
          ctx.strokeStyle = col;
          ctx.lineWidth = 0.7;
          ctx.beginPath();
          ctx.moveTo(lx, ly);
          ctx.lineTo(lx + Math.cos(ang) * sz * 0.7, ly + Math.sin(ang) * sz * 0.7);
          ctx.stroke();
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.arc(lx + Math.cos(ang) * sz * 1.15, ly + Math.sin(ang) * sz * 1.15, Math.max(0.7, sz * 0.55), 0, Math.PI * 2);
          ctx.fill();
        } else if (shape === 'triangular') {
          drawLeafShape(ctx, lx, ly, ang, sz * 1.25, sz * 0.95, col);
        } else {
          // Willow lanceolate.
          drawLeafShape(ctx, lx, ly, ang, sz * 1.9, sz * 0.34, col);
        }
      }
    } else if (p.species === 'shrub' || p.species === 'bush') {
      for (let k = 0; k < 3; k++) {
        const t = 0.35 + k * 0.3;
        const lx = lerp(wp.x1, wp.x2, t) * sx;
        const ly = lerp(wp.y1, wp.y2, t) * sy;
        const sz = n.leafSize * n.leafGrowth * (sx * 0.46);
        drawLeafShape(ctx, lx, ly, wp.angle + (k % 2 === 0 ? -0.7 : 0.7), sz * 1.4, sz * 0.74, `hsla(${p.foliageHue}, 38%, ${28 + k * 5}%, 0.92)`);
      }
      if (n.hasBerry && n.leafGrowth > 0.65) {
        ctx.fillStyle = '#c24952';
        ctx.beginPath();
        ctx.arc(wp.x2 * sx, wp.y2 * sy, Math.max(1.8, sx * 0.52), 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      const lx = lerp(wp.x1, wp.x2, 0.58) * sx;
      const ly = lerp(wp.y1, wp.y2, 0.58) * sy;
      const sz = n.leafSize * n.leafGrowth * (sx * 0.5);
      drawLeafShape(ctx, lx, ly, wp.angle + n.leafSide * 0.9, sz * 1.5, sz * 0.74, `hsla(${p.foliageHue}, 42%, 38%, 0.92)`);
    }
  }

  // 3. Blossoms
  for (const n of p.nodes) {
    if (!n.hasFlower || n.flowerGrowth < 0.08) continue;
    const wp = worldPos.get(n.id);
    if (!wp) continue;
    drawBlossom(ctx, wp.x2 * sx, wp.y2 * sy, n, sx * 0.78);
  }

  ctx.restore();
}

export function drawAnubias(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, p: Plant, sx: number, sy: number): void {
  ctx.save();
  // Pale horizontal creeping rhizome on pond floor
  ctx.strokeStyle = '#738b52';
  ctx.lineWidth = Math.max(2.0, sx * 0.7);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo((p.baseX - 3.2) * sx, p.baseY * sy);
  ctx.lineTo((p.baseX + 3.2) * sx, p.baseY * sy);
  ctx.stroke();

  for (const n of p.nodes) {
    if (n.depth === 0) continue;
    const sway = Math.sin(engine.simTime * 1.5 + n.leafPhase) * 0.08;
    const bx = n.x * sx;
    const by = n.y * sy;
    const tx = bx + Math.cos(n.angle + sway) * n.length * sx * 0.9;
    const ty = by + Math.sin(n.angle + sway) * n.length * sy * 0.95;

    ctx.strokeStyle = '#386440';
    ctx.lineWidth = Math.max(1.2, sx * 0.35);
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(tx, ty);
    ctx.stroke();

    const sz = n.leafSize * n.leafGrowth * (sx * 0.56);
    drawLeafShape(ctx, tx, ty, n.angle + sway, sz * 1.45, sz * 0.85, `hsla(${p.foliageHue}, 52%, 28%, 0.95)`);
  }
  ctx.restore();
}

export function drawLily(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, p: Plant, sx: number, sy: number): void {
  ctx.save();
  for (const n of p.nodes) {
    if (n.depth === 0) continue;
    const bx = p.baseX * sx;
    const by = p.baseY * sy;
    const targetX = clamp(p.baseX + Math.cos(n.angle) * n.length, 0, engine.worldWidth - 1);
    const ripple = Math.sin(engine.simTime * 2.8 + targetX * 0.35) * 0.14;
    const waterY = (engine.surfaceAt(targetX) - Math.max(1, engine.surfaceWaterAt(targetX)) + ripple) * sy;
    const padX = targetX * sx;

    // Flexible submerged petiole stem reaching meniscus
    ctx.strokeStyle = '#47704c';
    ctx.lineWidth = Math.max(1.1, sx * 0.32);
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.quadraticCurveTo(lerp(bx, padX, 0.4), lerp(by, waterY, 0.5), padX, waterY);
    ctx.stroke();

    // Floating notched lily pad ellipse right on water surface!
    const rx = n.leafSize * n.leafGrowth * sx * 0.58;
    const ry = Math.max(2.2, rx * 0.32);
    ctx.fillStyle = `hsla(${p.foliageHue}, 44%, 36%, 0.95)`;
    ctx.beginPath();
    ctx.ellipse(padX, waterY, rx, ry, 0, 0.25, Math.PI * 2 - 0.12);
    ctx.lineTo(padX, waterY);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(182, 224, 168, 0.38)';
    ctx.lineWidth = 0.7;
    ctx.stroke();

    if (n.hasFlower && n.flowerGrowth > 0.2) {
      drawBlossom(ctx, padX, waterY - ry * 0.85, n, sx * 0.88);
    }
  }
  ctx.restore();
}

export function drawGrass(ctx: CanvasRenderingContext2D, p: Plant, sx: number, sy: number, swayBase: number): void {
  ctx.save();
  ctx.lineCap = 'round';
  for (const n of p.nodes) {
    if (n.depth === 0) continue;
    const bx = n.x * sx;
    const by = n.y * sy;
    const h = n.length * sy;
    const bend = (n.leafSide || 1) * 0.28 + swayBase * 2.8;
    const tx = bx + Math.cos(n.angle + bend) * h;
    const ty = by + Math.sin(n.angle + bend) * h;
    ctx.beginPath();
    ctx.moveTo(bx, by + 1);
    ctx.quadraticCurveTo(bx + Math.cos(n.angle) * h * 0.55, by + Math.sin(n.angle) * h * 0.55, tx, ty);
    ctx.strokeStyle = `hsla(${p.foliageHue}, 42%, ${38 + (n.id % 3) * 4}%, 0.88)`;
    ctx.lineWidth = Math.max(1.0, sx * 0.34);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawMoss(ctx: CanvasRenderingContext2D, p: Plant, sx: number, sy: number, swayBase: number): void {
  ctx.save();
  for (const n of p.nodes) {
    const bx = n.x * sx;
    const by = n.y * sy;
    const h = n.length * sy * 1.15;
    const tx = bx + Math.cos(n.angle + swayBase * 0.5) * h;
    const ty = by + Math.sin(n.angle + swayBase * 0.5) * h;
    ctx.strokeStyle = `hsla(${p.foliageHue}, 44%, 38%, 0.85)`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(bx, by + 1);
    ctx.lineTo(tx, ty);
    ctx.stroke();
    ctx.fillStyle = `hsla(${p.foliageHue + 8}, 52%, 48%, 0.9)`;
    ctx.beginPath();
    ctx.arc(tx, ty, 1.35, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function drawReed(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, p: Plant, sx: number, sy: number, swayBase: number): void {
  ctx.save();
  ctx.lineCap = 'round';
  for (const n of p.nodes) {
    if (n.depth === 0) continue;
    const bx = n.x * sx;
    const by = n.y * sy;
    const h = n.length * sy;
    const curve = (n.leafSide || 1) * (0.16 + Math.sin(engine.simTime * 1.4 + n.leafPhase) * 0.04) + swayBase * 2.1;
    const midX = bx + Math.cos(n.angle + curve * 0.4) * h * 0.55;
    const midY = by + Math.sin(n.angle + curve * 0.4) * h * 0.55;
    const tipX = midX + Math.cos(n.angle + curve * 1.2) * h * 0.52;
    const tipY = midY + Math.sin(n.angle + curve * 1.2) * h * 0.52;
    ctx.beginPath();
    ctx.moveTo(bx, by + 2);
    ctx.quadraticCurveTo(midX, midY, tipX, tipY);
    ctx.strokeStyle = `hsla(${p.foliageHue}, 36%, 38%, 0.88)`;
    ctx.lineWidth = Math.max(1.2, sx * 0.42);
    ctx.stroke();
    if (n.hasFlower && n.length > 8) {
      ctx.save();
      ctx.translate(tipX, tipY);
      ctx.rotate(n.angle + curve * 1.2 + Math.PI * 0.5);
      ctx.fillStyle = '#7c5c3a';
      ctx.beginPath();
      ctx.ellipse(0, 2, Math.max(1.6, sx * 0.55), Math.max(5, sy * 2.2), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.restore();
}

export function drawFern(ctx: CanvasRenderingContext2D, p: Plant, sx: number, sy: number, swayBase: number): void {
  ctx.save();
  for (const n of p.nodes) {
    if (n.kind !== 'frond') continue;
    const g = Math.max(0.08, n.length / Math.max(0.5, n.targetLength));
    const side = n.leafSide || 1;
    const segs = 12;
    const segLen = n.length / segs;
    let px = n.x;
    let py = n.y;
    let ang = n.angle + swayBase * 1.3;
    ctx.beginPath();
    ctx.moveTo(px * sx, py * sy);
    const pts: Array<{ x: number; y: number; a: number; t: number }> = [];
    for (let i = 1; i <= segs; i++) {
      const t = i / segs;
      const curl = g < 0.78 ? (1 - g / 0.78) * Math.pow(t, 2.1) * 1.9 * side : 0;
      ang += side * 0.085 + curl;
      px += Math.cos(ang) * segLen;
      py += Math.sin(ang) * segLen;
      pts.push({ x: px, y: py, a: ang, t });
      ctx.lineTo(px * sx, py * sy);
    }
    ctx.strokeStyle = `hsl(${p.foliageHue - 6}, 36%, 32%)`;
    ctx.lineWidth = Math.max(0.9, sx * 0.35);
    ctx.stroke();

    for (const pt of pts) {
      if (pt.t < 0.16) continue;
      const leafLen = Math.sin(pt.t * Math.PI) * n.leafSize * 1.45 * Math.min(1, g * 1.15) * sx * 0.48;
      if (leafLen < 1.5) continue;
      drawLeafShape(ctx, pt.x * sx, pt.y * sy, pt.a - 1.15, leafLen, leafLen * 0.28, `hsla(${p.foliageHue + pt.t * 8}, 44%, ${33 + pt.t * 10}%, 0.92)`);
      drawLeafShape(ctx, pt.x * sx, pt.y * sy, pt.a + 1.15, leafLen, leafLen * 0.28, `hsla(${p.foliageHue + pt.t * 8}, 44%, ${36 + pt.t * 10}%, 0.92)`);
    }
  }
  ctx.restore();
}

export function drawAgave(ctx: CanvasRenderingContext2D, p: Plant, sx: number, sy: number, swayBase: number): void {
  ctx.save();
  const bx = p.baseX * sx;
  const by = p.baseY * sy;

  // 1. Optional tall monocarpic flower stalk & golden panicle clusters
  for (const n of p.nodes) {
    if (n.kind !== 'flowerStem') continue;
    const h = n.length * sy;
    const ang = n.angle + swayBase * 0.6;
    const tipX = bx + Math.cos(ang) * h;
    const tipY = by + Math.sin(ang) * h;
    ctx.strokeStyle = '#7e8f6b';
    ctx.lineWidth = Math.max(1.8, sx * 0.62);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bx, by + 1);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();

    if (n.hasFlower && n.flowerGrowth > 0.1) {
      const g = n.flowerGrowth;
      const tiers = 4;
      for (let t = 0; t < tiers; t++) {
        const frac = 0.62 + (t / (tiers - 1)) * 0.36;
        const cx = lerp(bx, tipX, frac);
        const cy = lerp(by, tipY, frac);
        const side = t % 2 === 0 ? -1 : 1;
        const arm = (3.8 - t * 0.55) * sx * (0.45 + g * 0.55);
        const fx = cx + side * arm;
        const fy = cy - sx * 0.4;
        ctx.strokeStyle = '#78845c';
        ctx.lineWidth = Math.max(0.9, sx * 0.25);
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(fx, fy);
        ctx.stroke();

        ctx.fillStyle = `hsla(${n.flowerHue + t * 3}, 74%, 64%, 0.94)`;
        ctx.beginPath();
        ctx.ellipse(fx, fy, Math.max(2.0, arm * 0.45), Math.max(1.2, arm * 0.22), 0, 0, Math.PI * 2);
        ctx.fill();
      }
      // Apical crown cluster
      ctx.fillStyle = `hsla(${n.flowerHue}, 78%, 68%, 0.95)`;
      ctx.beginPath();
      ctx.ellipse(tipX, tipY - sx * 0.3, Math.max(2.2, sx * 1.15 * g), Math.max(1.4, sy * 0.65 * g), 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 2. Thick blue-sage curved succulent rosette blades sorted outer -> inner
  const blades = p.nodes.filter((n) => n.kind === 'frond');
  blades.sort((a, b) => Math.abs(b.angle + Math.PI * 0.5) - Math.abs(a.angle + Math.PI * 0.5));
  for (let i = 0; i < blades.length; i++) {
    const n = blades[i];
    const len = n.length * sy;
    const side = n.leafSide || 1;
    const ang = n.angle + swayBase * 0.28;
    const arch = side * (0.14 + (i % 3) * 0.04);
    const midAng = ang - arch * 0.5;
    const tipX = bx + Math.cos(ang + arch) * len;
    const tipY = by + Math.sin(ang + arch) * len;
    const midX = bx + Math.cos(midAng) * len * 0.52;
    const midY = by + Math.sin(midAng) * len * 0.52;
    const perpX = -Math.sin(midAng);
    const perpY = Math.cos(midAng);
    const halfW = Math.max(1.5, n.leafSize * 0.34 * sx * Math.min(1, n.length / Math.max(1, n.targetLength) + 0.25));

    const hue = 170 + (i % 4) * 2.5;
    const light = 37 + (i / Math.max(1, blades.length)) * 12;

    ctx.beginPath();
    ctx.moveTo(bx + perpX * halfW * 0.85, by + perpY * halfW * 0.85 + 1);
    ctx.quadraticCurveTo(midX + perpX * halfW, midY + perpY * halfW, tipX, tipY);
    ctx.quadraticCurveTo(midX - perpX * halfW, midY - perpY * halfW, bx - perpX * halfW * 0.85, by - perpY * halfW * 0.85 + 1);
    ctx.closePath();
    ctx.fillStyle = `hsl(${hue}, 28%, ${light}%)`;
    ctx.fill();

    // Glaucous pale margin highlight & dark spine tip
    ctx.strokeStyle = `hsla(${hue - 8}, 24%, ${Math.min(72, light + 18)}%, 0.5)`;
    ctx.lineWidth = 0.7;
    ctx.stroke();

    ctx.fillStyle = '#5c4b3c';
    ctx.beginPath();
    ctx.arc(tipX, tipY, Math.max(0.75, sx * 0.22), 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

export function drawLeafShape(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, len: number, wid: number, fill: string): void {
  if (len < 1.1) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(len * 0.45, -wid, len, 0);
  ctx.quadraticCurveTo(len * 0.45, wid, 0, 0);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
}

export function drawBlossom(ctx: CanvasRenderingContext2D, x: number, y: number, n: PlantNode, sx: number): void {
  const g = n.flowerGrowth;
  const r = (1.35 + g * 1.5) * sx * 0.6;
  ctx.save();
  ctx.translate(x, y);
  const open = 0.35 + g * 0.65;
  for (let i = 0; i < n.flowerPetals; i++) {
    const a = (i / n.flowerPetals) * Math.PI * 2 + n.leafPhase;
    ctx.save();
    ctx.rotate(a);
    ctx.beginPath();
    ctx.ellipse(r * 0.58 * open, 0, r * 0.58 * open, r * 0.32 * open, 0, 0, Math.PI * 2);
    ctx.fillStyle = `hsla(${n.flowerHue}, 64%, ${72 + (i % 2) * 5}%, 0.94)`;
    ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = '#ebd07c';
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(1.1, r * 0.28), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
