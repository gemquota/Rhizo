/**
 * Pond critters, rain/splash/spore particles, scale overlay and cursor.
 *
 * Extracted from renderer.ts in tranche 5 (performance/architecture);
 * stateless draw functions, TerrariumRenderer delegates. No visual
 * change: bodies are the original method bodies.
 */
import type { TerrariumEngine } from './engine';
import { SCALE } from './scale';
import { BrushTool } from './types';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function drawPondCritters(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number): void {
  ctx.save();
  for (const c of engine.pondCritters) {
    const x = c.x * sx;
    const y = c.y * sy;
    if (c.kind === 'tadpole') {
      const dir = c.vx >= 0 ? 1 : -1;
      const wiggle = Math.sin(c.phase) * 2.1;
      ctx.strokeStyle = 'rgba(42, 54, 46, 0.85)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x - dir * 3 * SCALE.microfauna, y + wiggle, x - dir * 6 * SCALE.microfauna, y - wiggle * 0.5);
      ctx.stroke();
      ctx.fillStyle = '#242e28';
      ctx.beginPath();
      ctx.ellipse(x, y, Math.max(1.4, 2.4 * SCALE.microfauna), Math.max(0.9, 1.4 * SCALE.microfauna), 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Water strider skating lightly on pond meniscus
      ctx.strokeStyle = 'rgba(30, 38, 36, 0.85)';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(x - 4.5 * SCALE.microfauna, y + 1.5);
      ctx.lineTo(x + 4.5 * SCALE.microfauna, y + 1.5);
      ctx.moveTo(x - 3 * SCALE.microfauna, y - 0.5);
      ctx.lineTo(x + 3 * SCALE.microfauna, y + 2);
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function drawRain(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number): void {
  ctx.save();
  ctx.lineCap = 'round';
  for (const r of engine.rain) {
    const x = r.x * sx;
    const y = r.y * sy;
    ctx.beginPath();
    ctx.moveTo(x - r.vx * 0.14, y - Math.max(r.size * 9, r.vy * 0.2 * SCALE.rain));
    ctx.lineTo(x, y);
    ctx.strokeStyle = `rgba(186, 224, 238, ${r.alpha})`;
    ctx.lineWidth = Math.max(0.55, r.size * 0.8);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawSplashes(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number): void {
  ctx.save();
  for (const p of engine.splashes) {
    ctx.globalAlpha = p.kind === 'water' ? (1 - p.life / p.maxLife) * 0.72 : 0.92;
    ctx.fillStyle = p.color;
    if (p.kind === 'petal' || p.kind === 'litter') {
      ctx.save();
      ctx.translate(p.x * sx, p.y * sy);
      ctx.rotate(engine.simTime * 3 + p.x);
      ctx.beginPath();
      ctx.ellipse(0, 0, p.size * 2.5, p.size * 1.1, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.arc(p.x * sx, p.y * sy, p.size * (p.kind === 'sediment' ? 1.7 : 1.3), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

export function drawSpores(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number): void {
  ctx.save();
  for (const s of engine.spores) {
    const fade = Math.min(1, s.life * 2) * (1 - Math.pow(s.life / s.maxLife, 2));
    ctx.fillStyle = s.kind === 'fungal' ? `rgba(244, 232, 186, ${fade * 0.85})` : `rgba(218, 232, 168, ${fade * 0.9})`;
    ctx.beginPath();
    ctx.arc(s.x * sx, s.y * sy, Math.max(0.9, (s.kind === 'fungal' ? 1.5 : 2.0) * SCALE.particle), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function drawScaleOverlay(
  ctx: CanvasRenderingContext2D,
  engine: TerrariumEngine,
  width: number,
  height: number,
  sy: number,
  offsetY: number,
  showLabels: boolean,
): void {
  if (!showLabels) return;
  ctx.save();
  ctx.font = '400 10px "IBM Plex Mono", monospace';
  ctx.textBaseline = 'middle';
  const refSurface = engine.surfaceAt(12);
  for (const cm of [0, 20, 40, 60, 80]) {
    const py = (refSurface + cm / 0.8) * sy + offsetY;
    if (py < 58 || py > height - 56) continue;
    ctx.strokeStyle = 'rgba(236, 234, 226, 0.25)';
    ctx.beginPath();
    ctx.moveTo(0, py);
    ctx.lineTo(10, py);
    ctx.stroke();
    ctx.fillStyle = 'rgba(236, 234, 226, 0.56)';
    ctx.fillText(cm === 0 ? '0 cm' : `-${cm}`, 14, py);
  }

  const rx = width - 16;
  ctx.textAlign = 'right';
  const sTop = engine.surfaceAt(engine.worldWidth - 20);
  for (const hz of [
    { label: 'O · Litter', y: sTop * sy + offsetY - 12 },
    { label: 'A · Humus', y: (sTop + 14) * sy + offsetY },
    { label: 'B · Alluvium', y: (sTop + 36) * sy + offsetY },
    { label: 'C · Subsoil', y: (sTop + 62) * sy + offsetY },
    { label: 'R · Bedrock', y: (engine.worldHeight - 16) * sy + offsetY },
  ]) {
    if (hz.y < 58 || hz.y > height - 56) continue;
    ctx.fillStyle = 'rgba(236, 234, 226, 0.5)';
    ctx.fillText(hz.label, rx, hz.y);
  }
  ctx.restore();
}

export function drawCursor(ctx: CanvasRenderingContext2D, hover: { x: number; y: number }, sx: number, sy: number, tool: BrushTool): void {
  const px = hover.x * sx;
  const py = hover.y * sy;
  ctx.save();
  if (tool === 'inspect') {
    ctx.strokeStyle = 'rgba(236, 234, 226, 0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px - 8, py);
    ctx.lineTo(px + 8, py);
    ctx.moveTo(px, py - 8);
    ctx.lineTo(px, py + 8);
    ctx.stroke();
  } else {
    const rad = (tool === 'excavate' ? 6 * sx : tool === 'rain' || tool === 'sediment' || tool === 'litter' || tool === 'water' ? 8 * sx : 14) * SCALE.cursor;
    ctx.strokeStyle = tool === 'rain' || tool === 'water' ? 'rgba(130, 206, 235, 0.72)' : tool === 'spore' ? 'rgba(238, 218, 152, 0.75)' : tool === 'plant' ? 'rgba(104, 196, 134, 0.78)' : 'rgba(236, 234, 226, 0.58)';
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(px, py, rad, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}
