import { TerrariumEngine, hash2D } from './engine';
import { SCALE } from './scale';
import { renderEcosystemFauna } from './faunaRenderer';
import {
  BrushTool,
  GRID_H,
  GRID_W,
  Material,
  Mushroom,
  Plant,
  PlantNode,
  ViewLayer,
} from './types';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export interface CameraState {
  zoom: number; // 1.0 .. 4.5
  panX: number; // world center X (0..GRID_W)
  panY: number; // world center Y (0..GRID_H)
}

export interface RenderOptions {
  layer: ViewLayer;
  showLabels: boolean;
  showRain: boolean;
  showMycelium: boolean;
  hoverGrid: { x: number; y: number } | null;
  brushTool: BrushTool;
  camera: CameraState;
}

export class TerrariumRenderer {
  private soilCanvas: HTMLCanvasElement;
  private soilCtx: CanvasRenderingContext2D;
  private soilImg: ImageData;
  private lastRenderedLayer: ViewLayer | null = null;

  constructor() {
    this.soilCanvas = document.createElement('canvas');
    this.soilCanvas.width = GRID_W;
    this.soilCanvas.height = GRID_H;
    const ctx = this.soilCanvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable');
    this.soilCtx = ctx;
    this.soilImg = ctx.createImageData(GRID_W, GRID_H);
  }

  private rebuildSoilBitmap(engine: TerrariumEngine, layer: ViewLayer): void {
    const data = this.soilImg.data;
    const W = engine.width;
    const H = engine.height;

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const p = i * 4;
        const mat = engine.material[i] as Material;
        if (mat === Material.Air) {
          data[p + 3] = 0;
          continue;
        }

        const g = engine.grainSeed[i];
        const m = engine.moisture[i];
        const o = engine.organic[i];
        const n = engine.nutrients[i];
        const myc = engine.myceliumField[i];
        const strata = engine.strataLayer[i];
        const isSurface = y === engine.surfaceY[x];
        const depthFromSurface = Math.max(0, y - engine.surfaceY[x]);

        let r = 0;
        let gr = 0;
        let b = 0;

        if (layer === 'moisture') {
          if (mat === Material.Bedrock) {
            r = 26 + g * 8;
            gr = 30 + g * 8;
            b = 35 + g * 10;
          } else {
            const t = clamp(m, 0, 1);
            r = lerp(52, 26, t) + (g - 0.5) * 8;
            gr = lerp(49, 146, t) + (g - 0.5) * 8;
            b = lerp(46, 208, t) + (g - 0.5) * 10;
            if (t > 0.85) {
              const u = (t - 0.85) / 0.15;
              r = lerp(r, 152, u);
              gr = lerp(gr, 226, u);
              b = lerp(b, 248, u);
            }
          }
        } else if (layer === 'nutrients') {
          if (mat === Material.Bedrock) {
            r = 24 + g * 6;
            gr = 27 + g * 6;
            b = 30 + g * 7;
          } else {
            const t = clamp(n * 0.72 + o * 0.28, 0, 1);
            if (t < 0.5) {
              const u = t * 2;
              r = lerp(38, 184, u);
              gr = lerp(36, 126, u);
              b = lerp(38, 52, u);
            } else {
              const u = (t - 0.5) * 2;
              r = lerp(184, 96, u);
              gr = lerp(126, 202, u);
              b = lerp(52, 118, u);
            }
          }
        } else if (layer === 'ph') {
          // Soil pH ramp: Acidic 4.5 (amber-coral) -> Neutral 6.5 (olive-sage) -> Alkaline 8.5 (cerulean)
          if (mat === Material.Bedrock) {
            r = 38 + g * 8;
            gr = 44 + g * 8;
            b = 56 + g * 8;
          } else {
            const t = clamp((engine.phField[i] - 4.5) / 4.0, 0, 1);
            if (t < 0.5) {
              const u = t * 2;
              r = lerp(198, 114, u);
              gr = lerp(102, 168, u);
              b = lerp(64, 108, u);
            } else {
              const u = (t - 0.5) * 2;
              r = lerp(114, 72, u);
              gr = lerp(168, 134, u);
              b = lerp(108, 198, u);
            }
          }
        } else if (layer === 'mycelium') {
          const lum = mat === Material.Bedrock ? 16 : mat === Material.Clay ? 26 : mat === Material.Sand ? 32 : 22;
          r = lum + o * 10 + (g - 0.5) * 6;
          gr = lum + o * 8 + myc * 22 + (g - 0.5) * 6;
          b = lum - 2 + m * 12 + myc * 14 + (g - 0.5) * 5;
        } else if (layer === 'strata') {
          if (mat === Material.Bedrock) {
            r = 44 + g * 10;
            gr = 48 + g * 10;
            b = 54 + g * 12;
          } else {
            const band = Math.sin(strata * Math.PI * 14) * 0.5 + 0.5;
            const edge = Math.abs(Math.sin(strata * Math.PI * 14)) < 0.08 ? 0.72 : 1.0;
            const br = mat === Material.Clay ? 148 : mat === Material.Sand ? 196 : mat === Material.Loam ? 104 : 146;
            const bg = mat === Material.Clay ? 108 : mat === Material.Sand ? 162 : mat === Material.Loam ? 136 : 108;
            const bb = mat === Material.Clay ? 86 : mat === Material.Sand ? 118 : mat === Material.Loam ? 88 : 64;
            r = (br + (band - 0.5) * 28 + (g - 0.5) * 10) * edge;
            gr = (bg + (band - 0.5) * 24 + (g - 0.5) * 10) * edge;
            b = (bb + (band - 0.5) * 20 + (g - 0.5) * 10) * edge;
          }
        } else {
          const band = Math.sin(strata * Math.PI * 9 + x * 0.025) * 0.5 + 0.5;
          const pebble = g > 0.94 ? 1 : g < 0.04 ? -1 : 0;
          if (mat === Material.Bedrock) {
            const crack = Math.sin(x * 0.16 + y * 0.28 + g * 1.4) > 0.92 ? -14 : 0;
            r = 46 + band * 12 + (g - 0.5) * 12 + crack + pebble * 14;
            gr = 49 + band * 12 + (g - 0.5) * 12 + crack + pebble * 13;
            b = 53 + band * 13 + (g - 0.5) * 12 + crack + pebble * 12;
          } else if (mat === Material.Clay) {
            r = 114 + band * 16 + (g - 0.5) * 14 + pebble * 18;
            gr = 86 + band * 12 + (g - 0.5) * 12 + pebble * 14;
            b = 64 + band * 10 + (g - 0.5) * 10 + pebble * 11;
          } else if (mat === Material.Sand) {
            r = 168 + band * 18 + (g - 0.5) * 20 + pebble * 22;
            gr = 140 + band * 16 + (g - 0.5) * 18 + pebble * 18;
            b = 104 + band * 12 + (g - 0.5) * 14 + pebble * 14;
          } else if (mat === Material.Loam) {
            r = 88 + (g - 0.5) * 16 + pebble * 16;
            gr = 68 + (g - 0.5) * 14 + pebble * 12;
            b = 49 + (g - 0.5) * 10 + pebble * 8;
          } else {
            r = 112 + (g - 0.5) * 28;
            gr = 84 + (g - 0.5) * 22;
            b = 48 + (g - 0.5) * 14;
          }

          if (mat !== Material.Bedrock) {
            const hDark = o * 0.44;
            r = lerp(r, 40, hDark);
            gr = lerp(gr, 32, hDark);
            b = lerp(b, 24, hDark);
          }

          const wet = m * (mat === Material.Bedrock ? 0.25 : 0.36);
          r *= 1 - wet * 0.68;
          gr *= 1 - wet * 0.58;
          b *= 1 - wet * 0.44;

          const ao = 1 - Math.min(0.32, depthFromSurface * 0.005);
          r *= ao;
          gr *= ao;
          b *= ao;

          if (isSurface && mat !== Material.Bedrock) {
            if (m > 0.36 && engine.rootStabilization[x] > 0.22) {
              r = lerp(r, 78, 0.34);
              gr = lerp(gr, 114, 0.42);
              b = lerp(b, 62, 0.28);
            } else {
              r += 16;
              gr += 14;
              b += 10;
            }
          }

          if (myc > 0.14 && mat !== Material.Bedrock) {
            const mt = Math.min(0.45, myc * 0.42);
            r = lerp(r, 214, mt);
            gr = lerp(gr, 202, mt);
            b = lerp(b, 170, mt);
          }

          const bur = engine.burrowField[i];
          if (bur > 0.08 && mat !== Material.Bedrock) {
            const bt = Math.min(0.32, bur * 0.34);
            r = lerp(r, 22, bt);
            gr = lerp(gr, 17, bt);
            b = lerp(b, 14, bt);
          }
        }

        data[p] = clamp(Math.round(r), 0, 255);
        data[p + 1] = clamp(Math.round(gr), 0, 255);
        data[p + 2] = clamp(Math.round(b), 0, 255);
        data[p + 3] = 255;
      }
    }

    this.soilCtx.putImageData(this.soilImg, 0, 0);
    this.lastRenderedLayer = layer;
    engine.soilDirty = false;
  }

  // Clamp camera so viewport ALWAYS stays 100% inside [0..GRID_W] x [0..GRID_H]
  clampCamera(cam: CameraState, cssW: number, cssH: number): CameraState {
    const zoom = clamp(cam.zoom, 1, 4.5);
    const coverScale = Math.max(cssW / GRID_W, cssH / GRID_H) * zoom;
    const halfViewW = Math.min(GRID_W * 0.5, (cssW * 0.5) / coverScale);
    const halfViewH = Math.min(GRID_H * 0.5, (cssH * 0.5) / coverScale);
    return {
      zoom,
      panX: clamp(cam.panX, halfViewW, GRID_W - halfViewW),
      panY: clamp(cam.panY, halfViewH, GRID_H - halfViewH),
    };
  }

  // Convert screen-space CSS coordinates to grid coordinates matching cover scaling
  screenToWorld(
    lx: number,
    ly: number,
    cssW: number,
    cssH: number,
    camera: CameraState,
  ): { x: number; y: number } {
    const c = this.clampCamera(camera, cssW, cssH);
    const scale = Math.max(cssW / GRID_W, cssH / GRID_H) * c.zoom;
    const offsetX = cssW * 0.5 - c.panX * scale;
    const offsetY = cssH * 0.5 - c.panY * scale;
    return {
      x: clamp((lx - offsetX) / scale, 0, GRID_W),
      y: clamp((ly - offsetY) / scale, 0, GRID_H),
    };
  }

  render(
    ctx: CanvasRenderingContext2D,
    engine: TerrariumEngine,
    width: number,
    height: number,
    opts: RenderOptions,
  ): void {
    if (engine.soilDirty || this.lastRenderedLayer !== opts.layer) {
      this.rebuildSoilBitmap(engine, opts.layer);
    }

    // 1. Full-bleed atmospheric sky backdrop behind camera world
    this.drawSky(ctx, engine, width, height, opts.layer);
    this.drawAtmosphereShafts(ctx, engine, width, height);

    // Strictly clamped cover aspect-ratio transform (zero black bars on phone OR desktop!)
    const cam = this.clampCamera(opts.camera, width, height);
    const scale = Math.max(width / engine.width, height / engine.height) * cam.zoom;
    const sx = scale;
    const sy = scale;
    const offsetX = width * 0.5 - cam.panX * scale;
    const offsetY = height * 0.5 - cam.panY * scale;

    ctx.save();
    ctx.translate(offsetX, offsetY);

    // 2. Ground cover grasses & mosses
    for (const p of engine.plants) {
      if (p.species === 'moss' || p.species === 'grass') {
        this.drawPlant(ctx, engine, p, sx, sy);
      }
    }

    // 3. Primary terrestrial flora (trees, shrubs, bushes, ferns, wildflowers, vines, reeds)
    for (const p of engine.plants) {
      if (p.species !== 'moss' && p.species !== 'grass' && p.species !== 'anubias' && p.species !== 'lily') {
        this.drawPlant(ctx, engine, p, sx, sy);
      }
    }

    // 4. Submerged pond water background pool + Aquatic flora (anubias, lily stems & pads!) + pond fauna
    this.drawSurfaceWater(ctx, engine, sx, sy, opts.layer, 'back');
    for (const p of engine.plants) {
      if (p.species === 'anubias' || p.species === 'lily') {
        this.drawPlant(ctx, engine, p, sx, sy);
      }
    }
    this.drawPondCritters(ctx, engine, sx, sy);
    this.drawSurfaceWater(ctx, engine, sx, sy, opts.layer, 'meniscus');

    // 5. Fruiting Mushrooms (including shelf polypores on tree trunks!)
    for (const m of engine.mushrooms) {
      this.drawMushroom(ctx, engine, m, sx, sy);
    }

    // 6. Soil cross-section bitmap (320x192)
    ctx.save();
    ctx.imageSmoothingEnabled = opts.camera.zoom < 2.2;
    ctx.drawImage(this.soilCanvas, 0, 0, engine.width * sx, engine.height * sy);
    ctx.restore();

    // 7. Crisp soil horizon line
    this.drawSoilSurfaceEdge(ctx, engine, sx, sy, opts.layer);

    // 8. Subsurface roots & Mycelium network
    this.drawRoots(ctx, engine, sx, sy, opts.layer);
    if (opts.showMycelium || opts.layer === 'mycelium') {
      this.drawMycelium(ctx, engine, sx, sy, opts.layer);
    }

    // 9. Percolating subsurface droplets
    if (opts.layer === 'natural' || opts.layer === 'moisture') {
      this.drawSubsurfaceSparkles(ctx, engine, sx, sy, opts.layer === 'moisture');
    }

    // 10. Terrestrial & subterranean fauna (worms, springtails, snails, bees, butterflies)
    this.drawFauna(ctx, engine, sx, sy, opts.layer);

    // 11. Falling rain, splashes, sediment, petals & spores
    if (opts.showRain) {
      this.drawRain(ctx, engine, sx, sy);
    }
    this.drawSplashes(ctx, engine, sx, sy);
    this.drawSpores(ctx, engine, sx, sy);

    // 12. Cursor ring inside world space
    if (opts.hoverGrid) {
      this.drawCursor(ctx, opts.hoverGrid, sx, sy, opts.brushTool);
    }

    ctx.restore();

    // 13. Crisp viewport-anchored scale ticks & horizon labels
    this.drawScaleOverlay(ctx, engine, width, height, sy, offsetY, opts.showLabels);
  }

  private drawSky(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, w: number, h: number, layer: ViewLayer): void {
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

  private drawAtmosphereShafts(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, w: number, h: number): void {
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

  private drawSurfaceWater(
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

  private drawSoilSurfaceEdge(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number, layer: ViewLayer): void {
    ctx.save();
    ctx.beginPath();
    for (let x = 0; x < engine.width; x++) {
      const px = (x + 0.5) * sx;
      const py = engine.surfaceY[x] * sy;
      if (x === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = layer === 'mycelium' ? 'rgba(145, 165, 135, 0.25)' : 'rgba(196, 180, 146, 0.26)';
    ctx.lineWidth = 1.0;
    ctx.stroke();
    ctx.restore();
  }

  private drawSubsurfaceSparkles(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number, boosted: boolean): void {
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

  private drawRoots(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number, layer: ViewLayer): void {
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

  private drawMycelium(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number, layer: ViewLayer): void {
    const spotlight = layer === 'mycelium';
    ctx.save();
    ctx.lineCap = 'round';
    for (const h of engine.hyphae) {
      if (h.parentId !== null) {
        const parent = engine.hyphaMap.get(h.parentId);
        if (parent) {
          ctx.beginPath();
          ctx.moveTo(parent.x * sx, parent.y * sy);
          ctx.quadraticCurveTo(
            ((parent.x + h.x) * 0.5 + (hash2D(h.id, 3.3) - 0.5) * 1.4) * sx,
            ((parent.y + h.y) * 0.5 + (hash2D(h.id, 7.1) - 0.5) * 1.1) * sy,
            h.x * sx,
            h.y * sy,
          );
          const phaseWeight = h.phase === 'Rhizomorph' ? 1.38 : h.phase === 'Mycorrhizal' ? 1.25 : h.phase === 'Germ' ? 0.65 : 1.0;
          const alpha = spotlight ? Math.min(0.96, 0.35 + h.energy * 0.6) : Math.min(0.78, 0.22 + h.energy * 0.44);
          ctx.lineWidth = Math.max(0.55, h.thickness * phaseWeight * (spotlight ? 1.15 : 0.82));
          ctx.strokeStyle =
            h.phase === 'Mycorrhizal' || h.dockedPlantId
              ? `rgba(246, 224, 146, ${alpha})`
              : h.phase === 'Rhizomorph'
                ? `rgba(238, 224, 186, ${alpha})`
                : h.phase === 'Germ'
                  ? `rgba(212, 222, 206, ${alpha * 0.8})`
                  : `rgba(232, 224, 200, ${alpha})`;
          ctx.stroke();
        }
      }
      if (h.anastomosisTargetId !== null) {
        const target = engine.hyphaMap.get(h.anastomosisTargetId);
        if (target) {
          ctx.beginPath();
          ctx.moveTo(h.x * sx, h.y * sy);
          ctx.lineTo(target.x * sx, target.y * sy);
          ctx.lineWidth = spotlight ? 0.85 : 0.55;
          ctx.strokeStyle = spotlight ? 'rgba(220, 212, 180, 0.46)' : 'rgba(222, 214, 188, 0.28)';
          ctx.stroke();
        }
      }
      if (h.isTip) {
        ctx.fillStyle = spotlight ? 'rgba(255, 240, 196, 0.85)' : 'rgba(242, 232, 204, 0.5)';
        ctx.beginPath();
        ctx.arc(h.x * sx, h.y * sy, spotlight ? 1.4 : 0.85, 0, Math.PI * 2);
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

  private drawMushroom(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, m: Mushroom, sx: number, sy: number): void {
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

  private drawPlant(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, p: Plant, sx: number, sy: number): void {
    const wind = engine.getWindAt(p.baseY - 24);
    const swayBase = Math.sin(engine.simTime * 1.35 + p.swayOffset) * (0.01 + Math.abs(wind) * 0.0022) + wind * 0.0018;
    const { fallFactor } = engine.getSeason();
    const leafHueShift = p.species === 'birch' || p.species === 'aspen' ? -fallFactor * 52 : p.species === 'oak' ? -fallFactor * 60 : 0;

    if (p.species === 'moss') {
      this.drawMoss(ctx, p, sx, sy, swayBase);
      return;
    }
    if (p.species === 'grass') {
      this.drawGrass(ctx, p, sx, sy, swayBase);
      return;
    }
    if (p.species === 'fern') {
      this.drawFern(ctx, p, sx, sy, swayBase);
      return;
    }
    if (p.species === 'agave') {
      this.drawAgave(ctx, p, sx, sy, swayBase);
      return;
    }
    if (p.species === 'reed') {
      this.drawReed(ctx, engine, p, sx, sy, swayBase);
      return;
    }
    if (p.species === 'anubias') {
      this.drawAnubias(ctx, engine, p, sx, sy);
      return;
    }
    if (p.species === 'lily') {
      this.drawLily(ctx, engine, p, sx, sy);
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

      if (p.species === 'birch' || p.species === 'aspen') {
        ctx.strokeStyle = n.kind === 'stem' ? `hsl(40, 10%, ${80 - n.depthFactor * 10}%)` : `hsl(32, 12%, 58%)`;
        ctx.lineWidth = Math.max(0.85, n.thickness * 1.25 * (sx / 3));
      } else if (p.species === 'oak') {
        ctx.strokeStyle = `hsl(26, 22%, ${22 + n.depthFactor * 10}%)`;
        ctx.lineWidth = Math.max(0.95, n.thickness * 1.35 * (sx / 3));
      } else if (p.species === 'pine') {
        ctx.strokeStyle = `hsl(20, 28%, ${24 + n.depthFactor * 10}%)`;
        ctx.lineWidth = Math.max(0.9, n.thickness * 1.2 * (sx / 3));
      } else if (p.species === 'willow') {
        ctx.strokeStyle = n.kind === 'weeping' ? `hsla(${p.foliageHue - 10}, 30%, 34%, 0.78)` : `hsl(28, 18%, ${28 + n.depthFactor * 10}%)`;
        ctx.lineWidth = Math.max(0.8, n.thickness * 1.15 * (sx / 3));
      } else {
        ctx.strokeStyle = `hsl(${p.foliageHue - 8}, 30%, 34%)`;
        ctx.lineWidth = Math.max(0.9, n.thickness * 1.25 * (sx / 3));
      }
      ctx.stroke();

      // Iconic birch/aspen horizontal dark bark lenticels!
      if ((p.species === 'birch' || p.species === 'aspen') && n.kind === 'stem' && n.length > 3.5) {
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
          this.drawLeafShape(ctx, fx, fy, wp.angle - 0.8, sz * 1.4, sz * 0.55, `hsla(${p.foliageHue + f * 2}, 38%, ${24 + f * 2}%, 0.94)`);
          this.drawLeafShape(ctx, fx, fy, wp.angle + 0.8, sz * 1.35, sz * 0.52, `hsla(${p.foliageHue}, 36%, ${20 + f * 2}%, 0.94)`);
        }
      } else if (p.species === 'willow' && n.kind === 'weeping') {
        // Slender narrow drooping willow leaflets cascading along the whip
        for (let k = 1; k <= 5; k++) {
          const t = k / 5;
          const lx = lerp(wp.x1, wp.x2, t) * sx;
          const ly = lerp(wp.y1, wp.y2, t) * sy;
          const sz = n.leafSize * n.leafGrowth * (sx * 0.48);
          this.drawLeafShape(ctx, lx, ly, Math.PI * 0.5 + (k % 2 === 0 ? 0.45 : -0.45), sz * 1.85, sz * 0.36, `hsla(${p.foliageHue + leafHueShift}, 40%, ${36 + k * 2}%, 0.88)`);
        }
      } else if (p.species === 'oak' || p.species === 'birch' || p.species === 'aspen') {
        const count = p.species === 'oak' ? 4 : 3;
        for (let k = 0; k < count; k++) {
          const t = (k + 0.4) / count;
          const lx = lerp(wp.x1, wp.x2, t) * sx;
          const ly = lerp(wp.y1, wp.y2, t) * sy;
          const ang = wp.angle + (k % 2 === 0 ? 1 : -1) * (0.65 + k * 0.2);
          const sz = n.leafSize * n.leafGrowth * (sx * 0.44);
          const lit = (p.species === 'birch' || p.species === 'aspen' ? 46 : 30) + k * 4;
          this.drawLeafShape(ctx, lx, ly, ang, sz * 1.4, sz * 0.72, `hsla(${p.foliageHue + leafHueShift + (k - 1) * 6}, 42%, ${lit}%, 0.9)`);
        }
      } else if (p.species === 'shrub' || p.species === 'bush') {
        for (let k = 0; k < 3; k++) {
          const t = 0.35 + k * 0.3;
          const lx = lerp(wp.x1, wp.x2, t) * sx;
          const ly = lerp(wp.y1, wp.y2, t) * sy;
          const sz = n.leafSize * n.leafGrowth * (sx * 0.46);
          this.drawLeafShape(ctx, lx, ly, wp.angle + (k % 2 === 0 ? -0.7 : 0.7), sz * 1.4, sz * 0.74, `hsla(${p.foliageHue}, 38%, ${28 + k * 5}%, 0.92)`);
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
        this.drawLeafShape(ctx, lx, ly, wp.angle + n.leafSide * 0.9, sz * 1.5, sz * 0.74, `hsla(${p.foliageHue}, 42%, 38%, 0.92)`);
      }
    }

    // 3. Blossoms
    for (const n of p.nodes) {
      if (!n.hasFlower || n.flowerGrowth < 0.08) continue;
      const wp = worldPos.get(n.id);
      if (!wp) continue;
      this.drawBlossom(ctx, wp.x2 * sx, wp.y2 * sy, n, sx * 0.78);
    }

    ctx.restore();
  }

  private drawAnubias(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, p: Plant, sx: number, sy: number): void {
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
      this.drawLeafShape(ctx, tx, ty, n.angle + sway, sz * 1.45, sz * 0.85, `hsla(${p.foliageHue}, 52%, 28%, 0.95)`);
    }
    ctx.restore();
  }

  private drawLily(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, p: Plant, sx: number, sy: number): void {
    ctx.save();
    for (const n of p.nodes) {
      if (n.depth === 0) continue;
      const bx = p.baseX * sx;
      const by = p.baseY * sy;
      const targetCol = clamp(Math.floor(p.baseX + Math.cos(n.angle) * n.length), 0, engine.width - 1);
      const ripple = Math.sin(engine.simTime * 2.8 + targetCol * 0.35) * 0.14;
      const waterY = (engine.surfaceY[targetCol] - Math.max(1, engine.surfaceWater[targetCol]) + ripple) * sy;
      const padX = targetCol * sx;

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
        this.drawBlossom(ctx, padX, waterY - ry * 0.85, n, sx * 0.88);
      }
    }
    ctx.restore();
  }

  private drawGrass(ctx: CanvasRenderingContext2D, p: Plant, sx: number, sy: number, swayBase: number): void {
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

  private drawMoss(ctx: CanvasRenderingContext2D, p: Plant, sx: number, sy: number, swayBase: number): void {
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

  private drawReed(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, p: Plant, sx: number, sy: number, swayBase: number): void {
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

  private drawFern(ctx: CanvasRenderingContext2D, p: Plant, sx: number, sy: number, swayBase: number): void {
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
        this.drawLeafShape(ctx, pt.x * sx, pt.y * sy, pt.a - 1.15, leafLen, leafLen * 0.28, `hsla(${p.foliageHue + pt.t * 8}, 44%, ${33 + pt.t * 10}%, 0.92)`);
        this.drawLeafShape(ctx, pt.x * sx, pt.y * sy, pt.a + 1.15, leafLen, leafLen * 0.28, `hsla(${p.foliageHue + pt.t * 8}, 44%, ${36 + pt.t * 10}%, 0.92)`);
      }
    }
    ctx.restore();
  }

  private drawAgave(ctx: CanvasRenderingContext2D, p: Plant, sx: number, sy: number, swayBase: number): void {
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

  private drawLeafShape(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, len: number, wid: number, fill: string): void {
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

  private drawBlossom(ctx: CanvasRenderingContext2D, x: number, y: number, n: PlantNode, sx: number): void {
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

  private drawPondCritters(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number): void {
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

  private drawFauna(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number, layer: ViewLayer): void {
    renderEcosystemFauna(ctx, engine, sx, sy, layer);
  }

  private drawRain(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number): void {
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

  private drawSplashes(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number): void {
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

  private drawSpores(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number): void {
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

  private drawScaleOverlay(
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
    const refSurface = engine.surfaceY[12];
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
    const sTop = engine.surfaceY[engine.width - 20];
    for (const hz of [
      { label: 'O · Litter', y: sTop * sy + offsetY - 12 },
      { label: 'A · Humus', y: (sTop + 14) * sy + offsetY },
      { label: 'B · Alluvium', y: (sTop + 36) * sy + offsetY },
      { label: 'C · Subsoil', y: (sTop + 62) * sy + offsetY },
      { label: 'R · Bedrock', y: (engine.height - 16) * sy + offsetY },
    ]) {
      if (hz.y < 58 || hz.y > height - 56) continue;
      ctx.fillStyle = 'rgba(236, 234, 226, 0.5)';
      ctx.fillText(hz.label, rx, hz.y);
    }
    ctx.restore();
  }

  private drawCursor(ctx: CanvasRenderingContext2D, hover: { x: number; y: number }, sx: number, sy: number, tool: BrushTool): void {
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
}
