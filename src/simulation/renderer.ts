import type { TerrariumEngine } from './engine';
import { renderEcosystemFauna } from './faunaRenderer';
import { drawAtmosphereShafts as drawAtmosphereShaftsImpl, drawMycelium as drawMyceliumImpl, drawRoots as drawRootsImpl, drawSky as drawSkyImpl, drawSoilSurfaceEdge as drawSoilSurfaceEdgeImpl, drawSubsurfaceSparkles as drawSubsurfaceSparklesImpl, drawSurfaceWater as drawSurfaceWaterImpl } from './sceneRenderer';
import { drawAgave as drawAgaveImpl, drawAnubias as drawAnubiasImpl, drawBlossom as drawBlossomImpl, drawFern as drawFernImpl, drawGrass as drawGrassImpl, drawLeafShape as drawLeafShapeImpl, drawLily as drawLilyImpl, drawMoss as drawMossImpl, drawMushroom as drawMushroomImpl, drawPlant as drawPlantImpl, drawReed as drawReedImpl } from './floraRenderer';
import { drawCursor as drawCursorImpl, drawPondCritters as drawPondCrittersImpl, drawRain as drawRainImpl, drawScaleOverlay as drawScaleOverlayImpl, drawSplashes as drawSplashesImpl, drawSpores as drawSporesImpl } from './particleRenderer';
import { advanceDisplayedSurface, smoothedSurfaceProfile } from './smoothing';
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
  zoom: number; // 1.0 .. 18 (4x deeper than tranche 6)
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
  /** Per-cell colour scratch; expanded 2x into soilImg (tranche 7
   * doubled terrain rendering resolution: 640x680 bitmap with
   * bilinear material-boundary blending and sub-cell grain, while the
   * simulation grid stays 320x340 — see README tranche 7). */
  private cellColours = new Uint8ClampedArray(GRID_W * GRID_H * 4);
  private lastRenderedLayer: ViewLayer | null = null;
  private lastLightVersion = -1;
  /** Highest surface row drawn into the soil bitmap last rebuild; rows
   * above the current highest surface are all Air and are skipped, with
   * alpha cleared for any rows that were soil last time. */
  private lastSoilTopRow = 0;
  /** Displayed (eased) smoothed surface profile, render-only. Each
   * renderer instance owns its own, so experiment split view worlds
   * smooth independently. Null until first frame / after resize. */
  private displayedSurface: Float32Array | null = null;

  constructor() {
    this.soilCanvas = document.createElement('canvas');
    this.soilCanvas.width = GRID_W * 2;
    this.soilCanvas.height = GRID_H * 2;
    const ctx = this.soilCanvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable');
    this.soilCtx = ctx;
    this.soilImg = ctx.createImageData(GRID_W * 2, GRID_H * 2);
  }

  private rebuildSoilBitmap(engine: TerrariumEngine, layer: ViewLayer): void {
    const data = this.cellColours;
    const W = engine.width;
    const H = engine.height;
    const material = engine.material;
    const grainSeed = engine.grainSeed;
    const moisture = engine.moisture;
    const organic = engine.organic;
    const nitrogen = engine.nitrogen;
    const phosphorus = engine.phosphorus;
    const myceliumField = engine.myceliumField;
    const strataLayer = engine.strataLayer;
    const surfaceY = engine.surfaceY;
    const phField = engine.phField;
    const burrowField = engine.burrowField;
    const rootStabilization = engine.rootStabilization;
    const MAT_AIR = Material.Air;
    const MAT_BEDROCK = Material.Bedrock;
    const MAT_CLAY = Material.Clay;
    const MAT_SAND = Material.Sand;
    const MAT_LOAM = Material.Loam;

    // No solid cell sits above its column's surfaceY, so rows above the
    // highest surface are uniformly Air (alpha 0). Skip them, clearing
    // alpha only where a previous rebuild drew soil. Pixel-identical.
    let topRow = H;
    for (let x = 0; x < W; x++) if (surfaceY[x] < topRow) topRow = surfaceY[x];
    for (let y = this.lastSoilTopRow; y < topRow; y++) {
      const rowBase = y * W * 4;
      for (let x = 0; x < W; x++) data[rowBase + x * 4 + 3] = 0;
    }
    this.lastSoilTopRow = topRow;

    for (let y = topRow; y < H; y++) {
      const rowBase = y * W;
      for (let x = 0; x < W; x++) {
        const i = rowBase + x;
        const p = i * 4;
        const mat = material[i] as Material;
        if (mat === MAT_AIR) {
          data[p + 3] = 0;
          continue;
        }

        const g = grainSeed[i];
        const m = moisture[i];
        const o = organic[i];
        const n = nitrogen[i] + phosphorus[i];
        const pRatio = phosphorus[i] / Math.max(0.01, nitrogen[i] + phosphorus[i]);
        const myc = myceliumField[i];
        const strata = strataLayer[i];
        const sy = surfaceY[x];
        const isSurface = y === sy;
        const depthFromSurface = y > sy ? y - sy : 0;

        let r = 0;
        let gr = 0;
        let b = 0;

        if (layer === 'moisture') {
          if (mat === MAT_BEDROCK) {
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
          if (mat === MAT_BEDROCK) {
            r = 24 + g * 6;
            gr = 27 + g * 6;
            b = 30 + g * 7;
          } else {
            // Liebig fertility: limited by scarcer of N/P vs tissue ratio;
            // P-scarce cells tint magenta, N-scarce stay amber-green.
            const liebig = Math.min(nitrogen[i] / 0.72, phosphorus[i] / 0.28);
            const t = clamp(liebig * 0.72 + o * 0.28, 0, 1);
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
            if (pRatio < 0.2) { r = lerp(r, 196, 0.45); b = lerp(b, 168, 0.45); }
          }
        } else if (layer === 'ph') {
          // Soil pH ramp: Acidic 4.5 (amber-coral) -> Neutral 6.5 (olive-sage) -> Alkaline 8.5 (cerulean)
          if (mat === MAT_BEDROCK) {
            r = 38 + g * 8;
            gr = 44 + g * 8;
            b = 56 + g * 8;
          } else {
            const t = clamp((phField[i] - 4.5) / 4.0, 0, 1);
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
        } else if (layer === 'light') {
          // Ground/canopy light arriving at this cell: deep blue-green
          // shade through canopy green to warm full sun. Below the
          // surface the arriving light is the ground-light value.
          const t = clamp(engine.lightField[i], 0, 1);
          if (t < 0.5) {
            const u = t * 2;
            r = lerp(20, 61, u) + (g - 0.5) * 6;
            gr = lerp(32, 107, u) + (g - 0.5) * 6;
            b = lerp(46, 79, u) + (g - 0.5) * 6;
          } else {
            const u = (t - 0.5) * 2;
            r = lerp(61, 242, u) + (g - 0.5) * 6;
            gr = lerp(107, 208, u) + (g - 0.5) * 6;
            b = lerp(79, 107, u) + (g - 0.5) * 6;
          }
          if (depthFromSurface > 2) {
            const dim = Math.max(0.35, 1 - depthFromSurface * 0.03);
            r *= dim; gr *= dim; b *= dim;
          }
        } else if (layer === 'mycelium') {
          const lum = mat === MAT_BEDROCK ? 16 : mat === MAT_CLAY ? 26 : mat === MAT_SAND ? 32 : 22;
          r = lum + o * 10 + (g - 0.5) * 6;
          gr = lum + o * 8 + myc * 22 + (g - 0.5) * 6;
          b = lum - 2 + m * 12 + myc * 14 + (g - 0.5) * 5;
        } else if (layer === 'strata') {
          if (mat === MAT_BEDROCK) {
            r = 44 + g * 10;
            gr = 48 + g * 10;
            b = 54 + g * 12;
          } else {
            const band = Math.sin(strata * Math.PI * 14) * 0.5 + 0.5;
            const edge = Math.abs(Math.sin(strata * Math.PI * 14)) < 0.08 ? 0.72 : 1.0;
            const br = mat === MAT_CLAY ? 148 : mat === MAT_SAND ? 196 : mat === MAT_LOAM ? 104 : 146;
            const bg = mat === MAT_CLAY ? 108 : mat === MAT_SAND ? 162 : mat === MAT_LOAM ? 136 : 108;
            const bb = mat === MAT_CLAY ? 86 : mat === MAT_SAND ? 118 : mat === MAT_LOAM ? 88 : 64;
            r = (br + (band - 0.5) * 28 + (g - 0.5) * 10) * edge;
            gr = (bg + (band - 0.5) * 24 + (g - 0.5) * 10) * edge;
            b = (bb + (band - 0.5) * 20 + (g - 0.5) * 10) * edge;
          }
        } else {
          const band = Math.sin(strata * Math.PI * 9 + x * 0.025) * 0.5 + 0.5;
          const pebble = g > 0.94 ? 1 : g < 0.04 ? -1 : 0;
          if (mat === MAT_BEDROCK) {
            const crack = Math.sin(x * 0.16 + y * 0.28 + g * 1.4) > 0.92 ? -14 : 0;
            r = 46 + band * 12 + (g - 0.5) * 12 + crack + pebble * 14;
            gr = 49 + band * 12 + (g - 0.5) * 12 + crack + pebble * 13;
            b = 53 + band * 13 + (g - 0.5) * 12 + crack + pebble * 12;
          } else if (mat === MAT_CLAY) {
            r = 114 + band * 16 + (g - 0.5) * 14 + pebble * 18;
            gr = 86 + band * 12 + (g - 0.5) * 12 + pebble * 14;
            b = 64 + band * 10 + (g - 0.5) * 10 + pebble * 11;
          } else if (mat === MAT_SAND) {
            r = 168 + band * 18 + (g - 0.5) * 20 + pebble * 22;
            gr = 140 + band * 16 + (g - 0.5) * 18 + pebble * 18;
            b = 104 + band * 12 + (g - 0.5) * 14 + pebble * 14;
          } else if (mat === MAT_LOAM) {
            r = 88 + (g - 0.5) * 16 + pebble * 16;
            gr = 68 + (g - 0.5) * 14 + pebble * 12;
            b = 49 + (g - 0.5) * 10 + pebble * 8;
          } else {
            r = 112 + (g - 0.5) * 28;
            gr = 84 + (g - 0.5) * 22;
            b = 48 + (g - 0.5) * 14;
          }

          if (mat !== MAT_BEDROCK) {
            const hDark = o * 0.44;
            r = lerp(r, 40, hDark);
            gr = lerp(gr, 32, hDark);
            b = lerp(b, 24, hDark);
          }

          const wet = m * (mat === MAT_BEDROCK ? 0.25 : 0.36);
          r *= 1 - wet * 0.68;
          gr *= 1 - wet * 0.58;
          b *= 1 - wet * 0.44;

          const ao = 1 - Math.min(0.32, depthFromSurface * 0.005);
          r *= ao;
          gr *= ao;
          b *= ao;

          if (isSurface && mat !== MAT_BEDROCK) {
            if (m > 0.36 && rootStabilization[x] > 0.22) {
              r = lerp(r, 78, 0.34);
              gr = lerp(gr, 114, 0.42);
              b = lerp(b, 62, 0.28);
            } else {
              r += 16;
              gr += 14;
              b += 10;
            }
          }

          if (myc > 0.14 && mat !== MAT_BEDROCK) {
            const mt = Math.min(0.45, myc * 0.42);
            r = lerp(r, 214, mt);
            gr = lerp(gr, 202, mt);
            b = lerp(b, 170, mt);
          }

          const bur = burrowField[i];
          if (bur > 0.08 && mat !== MAT_BEDROCK) {
            const bt = Math.min(0.32, bur * 0.34);
            r = lerp(r, 22, bt);
            gr = lerp(gr, 17, bt);
            b = lerp(b, 14, bt);
          }
        }

        // Inline clamp+round (Math.round semantics for finite values).
        data[p] = r <= 0 ? 0 : r >= 255 ? 255 : (r + 0.5) | 0;
        data[p + 1] = gr <= 0 ? 0 : gr >= 255 ? 255 : (gr + 0.5) | 0;
        data[p + 2] = b <= 0 ? 0 : b >= 255 ? 255 : (b + 0.5) | 0;
        data[p + 3] = 255;
      }
    }

    // Expand per-cell colours to the 2x bitmap: bilinear blend across
    // material boundaries plus deterministic sub-cell grain, so deep
    // zoom shows half-cell terrain detail instead of big flat squares.
    const out = this.soilImg.data;
    const outW = W * 2;
    for (let y = this.lastSoilTopRow * 2; y < H * 2; y++) {
      const cy = y >> 1;
      const fy = (y & 1) * 0.5 - 0.25; // subpixel centre offset in cells
      const y0 = Math.max(0, Math.min(H - 1, cy + (fy < 0 ? -1 : 0)));
      const y1 = Math.max(0, Math.min(H - 1, y0 + 1));
      const ty = fy < 0 ? fy + 1 : fy;
      for (let x = 0; x < outW; x++) {
        const cx = x >> 1;
        const fx = (x & 1) * 0.5 - 0.25;
        const x0 = Math.max(0, Math.min(W - 1, cx + (fx < 0 ? -1 : 0)));
        const x1 = Math.max(0, Math.min(W - 1, x0 + 1));
        const tx = fx < 0 ? fx + 1 : fx;
        const i00 = (y0 * W + x0) * 4;
        const i10 = (y0 * W + x1) * 4;
        const i01 = (y1 * W + x0) * 4;
        const i11 = (y1 * W + x1) * 4;
        const o = (y * outW + x) * 4;
        // Sub-cell grain: integer hash of subpixel coords, +-5%.
        let hsh = (x * 374761393 + y * 668265263) | 0;
        hsh = (hsh ^ (hsh >> 13)) | 0;
        hsh = Math.imul(hsh, 1274126177);
        const grain = 0.95 + (((hsh ^ (hsh >> 16)) >>> 0) / 4294967295) * 0.1;
        for (let c = 0; c < 3; c++) {
          const top = data[i00 + c] + (data[i10 + c] - data[i00 + c]) * tx;
          const bot = data[i01 + c] + (data[i11 + c] - data[i01 + c]) * tx;
          out[o + c] = (top + (bot - top) * ty) * grain;
        }
        const aTop = data[i00 + 3] + (data[i10 + 3] - data[i00 + 3]) * tx;
        const aBot = data[i01 + 3] + (data[i11 + 3] - data[i01 + 3]) * tx;
        out[o + 3] = aTop + (aBot - aTop) * ty;
      }
    }
    this.soilCtx.putImageData(this.soilImg, 0, 0);
    this.lastRenderedLayer = layer;
    engine.soilDirty = false;
  }

  // Clamp camera so viewport ALWAYS stays 100% inside [0..GRID_W] x [0..GRID_H]
  clampCamera(cam: CameraState, cssW: number, cssH: number): CameraState {
    const zoom = clamp(cam.zoom, 1, 18); // tranche 7: 4x more zoom (was 4.5)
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
    if (
      engine.soilDirty ||
      this.lastRenderedLayer !== opts.layer ||
      (opts.layer === 'light' && this.lastLightVersion !== engine.lightVersion)
    ) {
      this.rebuildSoilBitmap(engine, opts.layer);
      this.lastLightVersion = engine.lightVersion;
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

    // 6. Soil cross-section bitmap (320x192). Bilinear interpolation at
    // every zoom (tranche 6) so material boundaries and layer edges
    // blend between cells instead of reading as hard blocks; the
    // bitmap itself and its cache invalidation are unchanged.
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.soilCanvas, 0, 0, engine.width * sx, engine.height * sy);
    ctx.restore();

    // 7. Smoothed soil horizon contour: slope-aware profile eased over
    // a few frames so erosion/sediment cell flips glide; cliffs and
    // preset loads snap (see smoothing.ts). Render-only.
    const targetProfile = smoothedSurfaceProfile(engine.surfaceY);
    if (!this.displayedSurface || this.displayedSurface.length !== targetProfile.length) {
      this.displayedSurface = targetProfile;
    } else {
      advanceDisplayedSurface(this.displayedSurface, targetProfile);
    }
    this.drawSoilSurfaceEdge(ctx, engine, sx, sy, opts.layer, this.displayedSurface);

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
    drawSkyImpl(ctx, engine, w, h, layer);
  }

  private drawAtmosphereShafts(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, w: number, h: number): void {
    drawAtmosphereShaftsImpl(ctx, engine, w, h);
  }

  private drawSurfaceWater(
    ctx: CanvasRenderingContext2D,
    engine: TerrariumEngine,
    sx: number,
    sy: number,
    layer: ViewLayer,
    pass: 'back' | 'meniscus',
  ): void {
    drawSurfaceWaterImpl(ctx, engine, sx, sy, layer, pass);
  }

  private drawSoilSurfaceEdge(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number, layer: ViewLayer, profile?: Float32Array): void {
    drawSoilSurfaceEdgeImpl(ctx, engine, sx, sy, layer, profile);
  }

  private drawSubsurfaceSparkles(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number, boosted: boolean): void {
    drawSubsurfaceSparklesImpl(ctx, engine, sx, sy, boosted);
  }

  private drawRoots(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number, layer: ViewLayer): void {
    drawRootsImpl(ctx, engine, sx, sy, layer);
  }

  private drawMycelium(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number, layer: ViewLayer): void {
    drawMyceliumImpl(ctx, engine, sx, sy, layer);
  }

  private drawMushroom(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, m: Mushroom, sx: number, sy: number): void {
    drawMushroomImpl(ctx, engine, m, sx, sy);
  }

  private drawPlant(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, p: Plant, sx: number, sy: number): void {
    drawPlantImpl(ctx, engine, p, sx, sy);
  }

  private drawAnubias(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, p: Plant, sx: number, sy: number): void {
    drawAnubiasImpl(ctx, engine, p, sx, sy);
  }

  private drawLily(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, p: Plant, sx: number, sy: number): void {
    drawLilyImpl(ctx, engine, p, sx, sy);
  }

  private drawGrass(ctx: CanvasRenderingContext2D, p: Plant, sx: number, sy: number, swayBase: number): void {
    drawGrassImpl(ctx, p, sx, sy, swayBase);
  }

  private drawMoss(ctx: CanvasRenderingContext2D, p: Plant, sx: number, sy: number, swayBase: number): void {
    drawMossImpl(ctx, p, sx, sy, swayBase);
  }

  private drawReed(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, p: Plant, sx: number, sy: number, swayBase: number): void {
    drawReedImpl(ctx, engine, p, sx, sy, swayBase);
  }

  private drawFern(ctx: CanvasRenderingContext2D, p: Plant, sx: number, sy: number, swayBase: number): void {
    drawFernImpl(ctx, p, sx, sy, swayBase);
  }

  private drawAgave(ctx: CanvasRenderingContext2D, p: Plant, sx: number, sy: number, swayBase: number): void {
    drawAgaveImpl(ctx, p, sx, sy, swayBase);
  }

  private drawLeafShape(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, len: number, wid: number, fill: string): void {
    drawLeafShapeImpl(ctx, x, y, angle, len, wid, fill);
  }

  private drawBlossom(ctx: CanvasRenderingContext2D, x: number, y: number, n: PlantNode, sx: number): void {
    drawBlossomImpl(ctx, x, y, n, sx);
  }

  private drawPondCritters(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number): void {
    drawPondCrittersImpl(ctx, engine, sx, sy);
  }

  private drawRain(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number): void {
    drawRainImpl(ctx, engine, sx, sy);
  }

  private drawSplashes(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number): void {
    drawSplashesImpl(ctx, engine, sx, sy);
  }

  private drawSpores(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number): void {
    drawSporesImpl(ctx, engine, sx, sy);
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
    drawScaleOverlayImpl(ctx, engine, width, height, sy, offsetY, showLabels);
  }

  private drawCursor(ctx: CanvasRenderingContext2D, hover: { x: number; y: number }, sx: number, sy: number, tool: BrushTool): void {
    drawCursorImpl(ctx, hover, sx, sy, tool);
  }

  private drawFauna(ctx: CanvasRenderingContext2D, engine: TerrariumEngine, sx: number, sy: number, layer: ViewLayer): void {
    renderEcosystemFauna(ctx, engine, sx, sy, layer);
  }

}
