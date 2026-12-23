import type { TerrariumEngine } from './engine';
import { SCALE } from './scale';
import { ViewLayer } from './types';

/** Screen px per fauna body unit: exactly proportional to zoom scale. */
export function faunaScale(sx: number): number {
  return sx / 3.4;
}

export function renderEcosystemFauna(
  ctx: CanvasRenderingContext2D,
  engine: TerrariumEngine,
  sx: number,
  sy: number,
  layer: ViewLayer,
): void {
  const subAlpha = layer === 'mycelium' ? 0.55 : 0.94;
  const s = faunaScale(sx);
  // Per-category body scales (see scale.ts). Body size is constant in
  // world units at every zoom: screen size scales exactly with sx.
  const sMammal = s * SCALE.mammal;
  const sBirdFrog = s * SCALE.birdFrog;
  const sArthropod = s * SCALE.arthropod;
  const sMollusk = s * SCALE.mollusk;
  const sFlatworm = s * SCALE.flatworm;
  const sMicro = s * SCALE.microfauna;

  // 1. Wombat arched burrow silhouettes (dark earthen chambers)
  ctx.save();
  for (const m of engine.mammals) {
    if (m.kind !== 'wombat') continue;
    const bx = m.burrowX * sx;
    const by = m.burrowY * sy;
    ctx.fillStyle = 'rgba(14, 11, 9, 0.72)';
    ctx.beginPath();
    ctx.ellipse(bx, by + 1 * sMammal, 5.2 * sx * 0.36 * SCALE.mammal, 3.2 * sy * 0.36 * SCALE.mammal, 0, Math.PI, Math.PI * 2);
    ctx.lineTo(bx + 5.2 * sx * 0.36 * SCALE.mammal, by + 2.5 * sy * 0.36 * SCALE.mammal);
    ctx.lineTo(bx - 5.2 * sx * 0.36 * SCALE.mammal, by + 2.5 * sy * 0.36 * SCALE.mammal);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // 2. Worm cocoons (golden-amber translucent lemon capsules)
  ctx.save();
  for (const c of engine.wormCocoons) {
    const prog = Math.min(1, c.incubation / Math.max(1, c.duration));
    const cx = c.x * sx;
    const cy = c.y * sy;
    const r = (1.5 + prog * 0.5) * sMicro;
    ctx.fillStyle = `rgba(232, 184, 78, ${0.72 + prog * 0.24})`;
    ctx.beginPath();
    ctx.ellipse(cx, cy, r * 1.35, r * 0.9, 0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 240, 185, 0.65)';
    ctx.lineWidth = 0.6;
    ctx.stroke();
  }
  ctx.restore();

  // 3. Multi-species worms + clitellum reproduction band
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const w of engine.worms) {
    if (w.segments.length < 2) continue;
    const stageScale = w.stage === 'Juvenile' ? 0.68 : 1.0;
    // Minimum readable radius at default zoom despite the smaller worms.
    const thick = w.thickness * s * stageScale;

    // Dark burrow halo
    ctx.beginPath();
    for (let i = 0; i < w.segments.length; i++) {
      const seg = w.segments[i];
      if (i === 0) ctx.moveTo(seg.x * sx, seg.y * sy);
      else ctx.lineTo(seg.x * sx, seg.y * sy);
    }
    ctx.strokeStyle = `rgba(20, 14, 12, ${0.38 * subAlpha})`;
    ctx.lineWidth = thick * 2.5;
    ctx.stroke();

    // Species coloration
    const bodyColor =
      w.species === 'nightcrawler'
        ? `rgba(174, 102, 102, ${subAlpha})`
        : w.species === 'red_wiggler'
          ? `rgba(196, 86, 72, ${subAlpha})`
          : `rgba(232, 224, 206, ${subAlpha * 0.85})`;
    const clitColor =
      w.species === 'pot_worm'
        ? `rgba(255, 250, 232, ${subAlpha})`
        : w.stage === 'Mating'
          ? `rgba(248, 226, 176, ${subAlpha})`
          : `rgba(232, 178, 152, ${subAlpha})`;

    for (let i = w.segments.length - 1; i >= 0; i--) {
      const seg = w.segments[i];
      const isClit = (w.stage === 'Clitellate' || w.stage === 'Mating') && (i === 2 || i === 3);
      ctx.fillStyle = isClit ? clitColor : bodyColor;
      ctx.beginPath();
      ctx.arc(seg.x * sx, seg.y * sy, isClit ? thick * 1.28 : thick * (i === 0 ? 1.05 : 0.92), 0, Math.PI * 2);
      ctx.fill();
    }
    // Pearlescent mucous ring indicator when actively mating
    if (w.stage === 'Mating' && w.segments.length > 3) {
      const m = w.segments[2];
      ctx.strokeStyle = 'rgba(255, 245, 210, 0.72)';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.arc(m.x * sx, m.y * sy, thick * 2.0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();

  // 4. Rare predatory hammerhead flatworms (Bipalium)
  ctx.save();
  for (const f of engine.flatworms) {
    if (f.segments.length < 3) continue;
    // Ribbon body
    ctx.beginPath();
    for (let i = 0; i < f.segments.length; i++) {
      const seg = f.segments[i];
      if (i === 0) ctx.moveTo(seg.x * sx, seg.y * sy);
      else ctx.lineTo(seg.x * sx, seg.y * sy);
    }
    ctx.strokeStyle = `hsla(${f.hue}, 42%, 42%, ${subAlpha})`;
    ctx.lineWidth = 3.2 * sFlatworm;
    ctx.lineCap = 'round';
    ctx.stroke();

    // Dark dorsal hunting stripe
    ctx.strokeStyle = `rgba(38, 28, 18, ${0.85 * subAlpha})`;
    ctx.lineWidth = 0.9 * sFlatworm;
    ctx.stroke();

    // Unmistakable crescent hammerhead spade!
    const head = f.segments[0];
    ctx.save();
    ctx.translate(head.x * sx, head.y * sy);
    ctx.rotate(f.angle);
    ctx.fillStyle = `hsla(${f.hue - 6}, 38%, 34%, ${subAlpha})`;
    ctx.beginPath();
    ctx.ellipse(0.6 * sFlatworm, 0, 1.5 * sFlatworm, 3.6 * sFlatworm, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  // 5. Subterranean colonial termites
  ctx.save();
  for (const a of engine.arthropods) {
    if (a.kind !== 'termite') continue;
    const x = a.x * sx;
    const y = a.y * sy;
    const isSoldier = a.role === 'soldier';
    ctx.fillStyle = 'rgba(24, 18, 12, 0.42)';
    ctx.beginPath();
    ctx.arc(x, y, 2.1 * sArthropod, 0, Math.PI * 2);
    ctx.fill();
    // Creamy abdomen
    ctx.fillStyle = 'rgba(234, 222, 186, 0.92)';
    ctx.beginPath();
    ctx.ellipse(x - a.dir * 0.9 * sArthropod, y, 1.4 * sArthropod, 0.95 * sArthropod, 0, 0, Math.PI * 2);
    ctx.fill();
    // Head (larger & amber for soldier!)
    ctx.fillStyle = isSoldier ? '#b6692d' : '#dbc696';
    ctx.beginPath();
    ctx.arc(x + a.dir * 0.9 * sArthropod, y, (isSoldier ? 1.05 : 0.72) * sArthropod, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // 6. Moles (fossorial subsoil predator)
  ctx.save();
  for (const m of engine.mammals) {
    if (m.kind !== 'mole') continue;
    const x = m.x * sx;
    const y = m.y * sy;
    const digWiggle = Math.sin(m.phase * 1.4) * 1.2 * sMammal;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(m.dir, 1);

    // Dark tunnel cavity shadow
    ctx.fillStyle = 'rgba(12, 9, 8, 0.65)';
    ctx.beginPath();
    ctx.ellipse(0, 0, 7.2 * sMammal, 4.4 * sMammal, 0, 0, Math.PI * 2);
    ctx.fill();

    // Velvety charcoal body
    ctx.fillStyle = '#3b3532';
    ctx.beginPath();
    ctx.ellipse(-0.4 * sMammal, 0.2 * sMammal, 5.2 * sMammal, 3.1 * sMammal, 0, 0, Math.PI * 2);
    ctx.fill();

    // Broad pink paddle forepaws digging!
    ctx.fillStyle = '#cfa096';
    ctx.beginPath();
    ctx.ellipse(3.4 * sMammal, 2.2 * sMammal + digWiggle * 0.4, 2.0 * sMammal, 1.15 * sMammal, 0.4, 0, Math.PI * 2);
    ctx.fill();

    // Pointed pink snout
    ctx.fillStyle = '#dca298';
    ctx.beginPath();
    ctx.moveTo(4.0 * sMammal, -0.4 * sMammal);
    ctx.lineTo(6.6 * sMammal, 0.4 * sMammal);
    ctx.lineTo(4.0 * sMammal, 1.2 * sMammal);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  // 7. Wombat cubic scats resting on surface
  ctx.save();
  for (const sc of engine.wombatScats) {
    const x = sc.x * sx;
    const y = sc.y * sy - 1.1 * sMammal;
    const sz = 1.9 * sMammal;
    ctx.fillStyle = '#4e3b28';
    ctx.fillRect(x - sz * 0.5, y - sz * 0.5, sz, sz);
    ctx.strokeStyle = 'rgba(110, 88, 60, 0.55)';
    ctx.lineWidth = 0.5;
    ctx.strokeRect(x - sz * 0.5, y - sz * 0.5, sz, sz);
  }
  ctx.restore();

  // 8. Springtails
  ctx.save();
  ctx.fillStyle = 'rgba(228, 224, 206, 0.8)';
  for (const sp of engine.springtails) {
    ctx.beginPath();
    ctx.ellipse(sp.x * sx, sp.y * sy - s * 0.3, sp.size * 1.7 * s, sp.size * 1.0 * s, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // 9. Slugs
  ctx.save();
  for (const sl of engine.slugs) {
    const x = sl.x * sx;
    const y = sl.y * sy - 0.8 * s;
    const r = sl.size * s;
    ctx.fillStyle = `hsl(${sl.hue}, 32%, 38%)`;
    ctx.beginPath();
    ctx.ellipse(x, y, 3.6 * r, 1.15 * r, 0, 0, Math.PI * 2);
    ctx.fill();
    // Raised mantle ridge
    ctx.fillStyle = `hsl(${sl.hue}, 26%, 30%)`;
    ctx.beginPath();
    ctx.ellipse(x + sl.dir * 0.9 * r, y - 0.35 * r, 1.45 * r, 0.85 * r, 0, 0, Math.PI * 2);
    ctx.fill();
    // Tiny eyestalks
    ctx.strokeStyle = `hsl(${sl.hue}, 25%, 45%)`;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(x + sl.dir * 3.0 * r, y - 0.2 * r);
    ctx.lineTo(x + sl.dir * 4.2 * r, y - 1.5 * r);
    ctx.stroke();
  }
  ctx.restore();

  // 10. Snails (banded coiled amber shells + retract defense)
  ctx.save();
  for (const sn of engine.snails) {
    const x = sn.x * sx;
    const y = sn.y * sy - 1 * sMollusk;
    if (sn.retracted <= 0.2) {
      ctx.fillStyle = '#c8bd9e';
      ctx.beginPath();
      ctx.ellipse(x + sn.dir * 2.2 * sMollusk, y, 3.1 * sMollusk, 1.05 * sMollusk, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = `hsl(${sn.shellHue}, 40%, 48%)`;
    ctx.beginPath();
    ctx.arc(x, y - 1.6 * sMollusk, 2.8 * sMollusk, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = sn.shellBands ? 'rgba(54, 34, 18, 0.78)' : 'rgba(62, 42, 24, 0.52)';
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    ctx.arc(x, y - 1.6 * sMollusk, 1.55 * sMollusk, 0, Math.PI * 1.6);
    ctx.stroke();
  }
  ctx.restore();

  // 11. Surface Arthropods (cockroach, woodlouse, millipede, centipede, ground beetle, wolf spider)
  ctx.save();
  for (const a of engine.arthropods) {
    if (a.kind === 'termite') continue;
    const x = a.x * sx;
    const y = a.y * sy - 0.9 * s;
    const sc = a.size * s; // a.size already carries SCALE.arthropod from spawn
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(a.dir, 1);

    if (a.kind === 'cockroach') {
      // Glossy mahogany oval roach with long waving antennae
      ctx.strokeStyle = '#6c3e20';
      ctx.lineWidth = 0.65;
      ctx.beginPath();
      ctx.moveTo(2.4 * sc, -0.8 * sc);
      ctx.quadraticCurveTo(4.8 * sc, -2.5 * sc + Math.sin(a.phase) * 0.6, 6.2 * sc, -1.8 * sc);
      ctx.stroke();
      ctx.fillStyle = `hsl(${a.hue}, 56%, 28%)`;
      ctx.beginPath();
      ctx.ellipse(0, -0.3 * sc, 3.1 * sc, 1.35 * sc, 0, 0, Math.PI * 2);
      ctx.fill();
      // Legs
      ctx.strokeStyle = '#4e2b16';
      ctx.lineWidth = 0.6;
      for (const lx of [-1.8, 0, 1.6]) {
        const swing = Math.sin(a.phase + lx) * 0.7 * sc;
        ctx.beginPath();
        ctx.moveTo(lx * sc, 0.4 * sc);
        ctx.lineTo((lx + 0.5) * sc + swing, 1.7 * sc);
        ctx.stroke();
      }
    } else if (a.kind === 'woodlouse') {
      if (a.rolled > 0.1) {
        // Rolled into tight defensive slate-blue pill ball!
        ctx.fillStyle = `hsl(${a.hue}, 18%, 42%)`;
        ctx.beginPath();
        ctx.arc(0, -0.7 * sc, 1.95 * sc, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(200, 214, 224, 0.45)';
        ctx.lineWidth = 0.6;
        ctx.stroke();
      } else {
        ctx.fillStyle = `hsl(${a.hue}, 18%, 44%)`;
        ctx.beginPath();
        ctx.ellipse(0, -0.3 * sc, 2.5 * sc, 1.35 * sc, 0, Math.PI, Math.PI * 2);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(32, 42, 48, 0.65)';
        ctx.lineWidth = 0.55;
        for (const px of [-1.2, 0, 1.2]) {
          ctx.beginPath();
          ctx.moveTo(px * sc, -1.5 * sc);
          ctx.lineTo(px * sc, -0.3 * sc);
          ctx.stroke();
        }
      }
    } else if (a.kind === 'millipede') {
      if (a.rolled > 0.1) {
        // Tight defensive coil spiral
        ctx.strokeStyle = '#3b2c26';
        ctx.lineWidth = 1.6 * sc;
        ctx.beginPath();
        ctx.arc(0, -1.2 * sc, 2.0 * sc, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = '#8b5e3c';
        ctx.lineWidth = 0.7 * sc;
        ctx.beginPath();
        ctx.arc(0, -1.2 * sc, 1.1 * sc, 0, Math.PI * 1.5);
        ctx.stroke();
      } else {
        for (let k = -3; k <= 3; k++) {
          const sxp = k * 1.05 * sc;
          const wave = Math.sin(a.phase + k * 0.8) * 0.35 * sc;
          ctx.fillStyle = k % 2 === 0 ? '#32241f' : '#6c422c';
          ctx.beginPath();
          ctx.arc(sxp, -0.5 * sc + wave * 0.3, 1.15 * sc, 0, Math.PI * 2);
          ctx.fill();
          // Paired undulating legs
          ctx.strokeStyle = '#755640';
          ctx.lineWidth = 0.5;
          ctx.beginPath();
          ctx.moveTo(sxp, 0.2 * sc);
          ctx.lineTo(sxp + wave, 1.45 * sc);
          ctx.stroke();
        }
      }
    } else if (a.kind === 'centipede') {
      // Fast copper-ochre segmented predator with antennae & sweeping cerci
      ctx.strokeStyle = '#c46c36';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(3.4 * sc, -0.4 * sc);
      ctx.lineTo(5.6 * sc, -1.9 * sc);
      ctx.moveTo(-3.4 * sc, -0.4 * sc);
      ctx.lineTo(-5.0 * sc, -1.6 * sc);
      ctx.stroke();
      for (let k = -3; k <= 3; k++) {
        const sxp = k * 1.1 * sc;
        const wiggle = Math.sin(a.phase * 1.2 + k * 1.1) * 0.5 * sc;
        ctx.fillStyle = k === 3 ? '#7c341a' : `hsl(${a.hue}, 58%, 44%)`;
        ctx.beginPath();
        ctx.ellipse(sxp, -0.4 * sc + wiggle * 0.35, 0.9 * sc, 0.65 * sc, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#a45424';
        ctx.lineWidth = 0.55;
        ctx.beginPath();
        ctx.moveTo(sxp, 0.1 * sc);
        ctx.lineTo(sxp - wiggle * 1.2, 1.7 * sc);
        ctx.stroke();
      }
    } else if (a.kind === 'ground_beetle') {
      // Iridescent dark emerald-bronze carabid beetle
      ctx.fillStyle = `hsl(${a.hue}, 42%, 28%)`;
      ctx.beginPath();
      ctx.ellipse(-0.5 * sc, -0.7 * sc, 2.7 * sc, 1.35 * sc, -0.05, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `hsl(${a.hue + 14}, 52%, 40%)`;
      ctx.beginPath();
      ctx.arc(2.0 * sc, -0.65 * sc, 1.0 * sc, 0, Math.PI * 2);
      ctx.fill();
      // Mandibles
      ctx.strokeStyle = '#c8c4a8';
      ctx.lineWidth = 0.65;
      ctx.beginPath();
      ctx.moveTo(2.9 * sc, -0.8 * sc);
      ctx.lineTo(3.8 * sc, -1.2 * sc);
      ctx.stroke();
    } else if (a.kind === 'spider') {
      // Agile wolf spider silhouette with flexing legs
      ctx.strokeStyle = '#2d241c';
      ctx.lineWidth = 0.7;
      for (const leg of [-2.4, -0.8, 0.8, 2.4]) {
        const lift = Math.sin(a.phase + leg * 1.5) * 0.6 * sc;
        ctx.beginPath();
        ctx.moveTo(0, -0.9 * sc);
        ctx.lineTo(leg * 1.15 * sc, -2.1 * sc + lift * 0.5);
        ctx.lineTo(leg * 1.75 * sc, 1.2 * sc);
        ctx.stroke();
      }
      ctx.fillStyle = '#4e3c2b';
      ctx.beginPath();
      ctx.ellipse(-1.2 * sc, -1.1 * sc, 1.55 * sc, 1.15 * sc, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#34261c';
      ctx.beginPath();
      ctx.arc(0.9 * sc, -0.9 * sc, 0.95 * sc, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.restore();

  // 12. Surface Mammals: Wombats & Quolls
  ctx.save();
  for (const m of engine.mammals) {
    if (m.kind === 'mole') continue;
    const x = m.x * sx;
    const y = m.y * sy;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(m.dir, 1);

    if (m.kind === 'wombat') {
      // Stocky stout grizzled-brown marsupial!
      const bob = m.state === 'forage' ? Math.sin(m.phase * 0.9) * 0.5 * sMammal : 0;
      ctx.fillStyle = '#5c4b3c';
      ctx.beginPath();
      ctx.ellipse(0, -3.5 * sMammal + bob, 6.2 * sMammal, 3.8 * sMammal, 0, 0, Math.PI * 2);
      ctx.fill();
      // Stout head + small rounded ear
      ctx.fillStyle = '#685646';
      ctx.beginPath();
      ctx.ellipse(4.8 * sMammal, -3.8 * sMammal + bob, 3.1 * sMammal, 2.6 * sMammal, 0.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(3.8 * sMammal, -6.1 * sMammal + bob, 1.15 * sMammal, 0, Math.PI * 2);
      ctx.fill();
      // Broad dark nose
      ctx.fillStyle = '#241e1a';
      ctx.beginPath();
      ctx.arc(7.6 * sMammal, -3.5 * sMammal + bob, 0.95 * sMammal, 0, Math.PI * 2);
      ctx.fill();
      // Short sturdy legs
      ctx.fillStyle = '#47392e';
      ctx.fillRect(-4.0 * sMammal, -1.2 * sMammal, 2.2 * sMammal, 2.1 * sMammal);
      ctx.fillRect(2.0 * sMammal, -1.2 * sMammal, 2.2 * sMammal, 2.1 * sMammal);
    } else if (m.kind === 'quoll') {
      // Sleek spotted marsupial apex predator
      const stride = Math.sin(m.phase * 1.4) * 1.4 * sMammal;
      // Bushy spotted tail
      ctx.strokeStyle = '#6a4029';
      ctx.lineWidth = 2.0 * sMammal;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-5.0 * sMammal, -3.0 * sMammal);
      ctx.quadraticCurveTo(-8.8 * sMammal, -4.4 * sMammal + stride * 0.4, -10.8 * sMammal, -2.6 * sMammal);
      ctx.stroke();

      // Lithe body
      ctx.fillStyle = '#73442b';
      ctx.beginPath();
      ctx.ellipse(0, -3.2 * sMammal, 5.6 * sMammal, 2.1 * sMammal, -0.04, 0, Math.PI * 2);
      ctx.fill();
      // Signature white quoll spots!
      ctx.fillStyle = '#ece6d6';
      for (const [ox, oy] of [[-2.6, -3.6], [-0.8, -3.0], [1.0, -3.8], [2.4, -2.8]]) {
        ctx.beginPath();
        ctx.arc(ox * sMammal, oy * sMammal, 0.65 * sMammal, 0, Math.PI * 2);
        ctx.fill();
      }
      // Pointed head & ears
      ctx.fillStyle = '#7d4a2e';
      ctx.beginPath();
      ctx.ellipse(5.5 * sMammal, -4.0 * sMammal, 2.6 * sMammal, 1.65 * sMammal, 0.12, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(4.0 * sMammal, -5.2 * sMammal);
      ctx.lineTo(4.6 * sMammal, -6.9 * sMammal);
      ctx.lineTo(5.6 * sMammal, -5.2 * sMammal);
      ctx.fill();
      // Legs
      ctx.strokeStyle = '#4e2e1d';
      ctx.lineWidth = 1.3 * sMammal;
      ctx.beginPath();
      ctx.moveTo(-3.2 * sMammal, -1.8 * sMammal);
      ctx.lineTo(-3.2 * sMammal - stride, 0.5 * sMammal);
      ctx.moveTo(3.2 * sMammal, -1.8 * sMammal);
      ctx.lineTo(3.2 * sMammal + stride, 0.5 * sMammal);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.restore();

  // 13. Marsh Frogs (+ flashing pink tongue snap!)
  ctx.save();
  for (const fr of engine.frogs) {
    const x = fr.x * sx;
    const y = fr.y * sy;
    if (fr.tongueTimer > 0) {
      ctx.strokeStyle = 'rgba(232, 128, 134, 0.92)';
      ctx.lineWidth = 1.35 * sBirdFrog;
      ctx.beginPath();
      ctx.moveTo(x, y - 1.8 * sBirdFrog);
      ctx.lineTo(fr.tongueX * sx, fr.tongueY * sy);
      ctx.stroke();
    }
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(fr.dir, 1);
    const breath = Math.sin(fr.phase) * 0.25 * sBirdFrog;
    ctx.fillStyle = '#4e7c3e';
    ctx.beginPath();
    ctx.ellipse(0, -1.7 * sBirdFrog, 2.8 * sBirdFrog, (1.7 + breath * 0.4) * sBirdFrog, -0.25, 0, Math.PI * 2);
    ctx.fill();
    // Folded hind leg
    ctx.strokeStyle = '#385d2b';
    ctx.lineWidth = 1.2 * sBirdFrog;
    ctx.beginPath();
    ctx.moveTo(-2.0 * sBirdFrog, -1.1 * sBirdFrog);
    ctx.lineTo(-3.2 * sBirdFrog, -0.2 * sBirdFrog);
    ctx.stroke();
    // Golden eye
    ctx.fillStyle = '#ebd470';
    ctx.beginPath();
    ctx.arc(1.7 * sBirdFrog, -2.9 * sBirdFrog, 0.72 * sBirdFrog, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#181e14';
    ctx.beginPath();
    ctx.arc(1.85 * sBirdFrog, -2.9 * sBirdFrog, 0.35 * sBirdFrog, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  // 14. Robins (avian insectivore/molluscivore)
  ctx.save();
  for (const r of engine.robins) {
    const x = r.x * sx;
    const y = r.y * sy;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(r.dir, 1);
    const tilt = r.state === 'peck' ? 0.52 : r.state === 'fly' ? -0.15 : 0;
    ctx.rotate(tilt);

    // Tail
    ctx.fillStyle = '#3c403e';
    ctx.beginPath();
    ctx.moveTo(-2.6 * sBirdFrog, -2.6 * sBirdFrog);
    ctx.lineTo(-6.2 * sBirdFrog, -4.1 * sBirdFrog);
    ctx.lineTo(-5.6 * sBirdFrog, -2.0 * sBirdFrog);
    ctx.closePath();
    ctx.fill();

    // Plump slate-grey back + warm terracotta robin breast!
    ctx.fillStyle = '#484d4a';
    ctx.beginPath();
    ctx.ellipse(0, -2.8 * sBirdFrog, 3.6 * sBirdFrog, 2.3 * sBirdFrog, -0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = `hsl(${r.hue}, 74%, 54%)`;
    ctx.beginPath();
    ctx.ellipse(1.5 * sBirdFrog, -2.3 * sBirdFrog, 2.0 * sBirdFrog, 1.85 * sBirdFrog, 0, 0, Math.PI * 2);
    ctx.fill();

    // Head & beak
    ctx.fillStyle = '#3e4340';
    ctx.beginPath();
    ctx.arc(2.5 * sBirdFrog, -4.4 * sBirdFrog, 1.75 * sBirdFrog, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e0b85c';
    ctx.beginPath();
    ctx.moveTo(4.0 * sBirdFrog, -4.6 * sBirdFrog);
    ctx.lineTo(5.8 * sBirdFrog, -4.1 * sBirdFrog);
    ctx.lineTo(4.0 * sBirdFrog, -3.7 * sBirdFrog);
    ctx.closePath();
    ctx.fill();

    // Flapping wing when flying
    if (r.state === 'fly') {
      const flap = Math.sin(r.wingPhase) * 4.5 * sBirdFrog;
      ctx.strokeStyle = '#3a3e3c';
      ctx.lineWidth = 1.9 * sBirdFrog;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, -3.4 * sBirdFrog);
      ctx.quadraticCurveTo(-1.2 * sBirdFrog, -6.5 * sBirdFrog + flap, -3.5 * sBirdFrog, -4.8 * sBirdFrog + flap);
      ctx.stroke();
    } else {
      // Slender legs
      ctx.strokeStyle = '#332b24';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(-0.4 * sBirdFrog, -0.8 * sBirdFrog);
      ctx.lineTo(-0.4 * sBirdFrog, 0.5 * sBirdFrog);
      ctx.moveTo(1.1 * sBirdFrog, -0.8 * sBirdFrog);
      ctx.lineTo(1.1 * sBirdFrog, 0.5 * sBirdFrog);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.restore();

  // 15. Pollinators (bees & butterflies)
  ctx.save();
  for (const b of engine.pollinators) {
    const flap = Math.sin(b.wingPhase);
    ctx.save();
    ctx.translate(b.x * sx, b.y * sy);
    if (b.vx < -0.5) ctx.scale(-1, 1);
    if (b.kind === 'butterfly') {
      const wingH = (2.2 + Math.abs(flap) * 4.8) * SCALE.microfauna;
      ctx.fillStyle = `hsla(${b.hue}, 72%, 68%, 0.9)`;
      ctx.beginPath();
      ctx.ellipse(-1, -wingH * 0.45, 4.6 * SCALE.microfauna, wingH * 0.62, -0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#241e1a';
      ctx.beginPath();
      ctx.ellipse(0, 0, 2.8 * SCALE.microfauna, 0.85 * SCALE.microfauna, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = 'rgba(232, 240, 245, 0.62)';
      ctx.beginPath();
      ctx.ellipse(-0.5, (-2.2 + flap * 1.2) * SCALE.microfauna, 2.4 * SCALE.microfauna, 1.1 * SCALE.microfauna, -0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#d9b148';
      ctx.beginPath();
      ctx.ellipse(0, 0, 2.4 * SCALE.microfauna, 1.4 * SCALE.microfauna, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#221c14';
      ctx.fillRect(-1.0 * SCALE.microfauna, -1.3 * SCALE.microfauna, 0.75, 2.6 * SCALE.microfauna);
      ctx.fillRect(0.4 * SCALE.microfauna, -1.2 * SCALE.microfauna, 0.75, 2.4 * SCALE.microfauna);
    }
    ctx.restore();
  }
  ctx.restore();
}
