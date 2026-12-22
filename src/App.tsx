import { Maximize2, Minus, Plus, RotateCcw, SlidersHorizontal } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ControlPanel } from './components/ControlPanel';
import { TerrariumEngine } from './simulation/engine';
import { CameraState, TerrariumRenderer } from './simulation/renderer';
import {
  BrushTool,
  DEFAULT_PARAMS,
  FaunaBrushId,
  GRID_H,
  GRID_W,
  Material,
  PRESETS,
  PlantSpecies,
  PresetId,
  ProbeReading,
  SimMetrics,
  SimParams,
  ViewLayer,
} from './simulation/types';

const LAYERS: Array<{ id: ViewLayer; label: string }> = [
  { id: 'natural', label: 'Natural' },
  { id: 'moisture', label: 'Moisture' },
  { id: 'nutrients', label: 'Nutrients' },
  { id: 'mycelium', label: 'Mycelium' },
  { id: 'strata', label: 'Strata' },
  { id: 'ph', label: 'pH' },
];

const LAYER_LEGENDS: Record<
  Exclude<ViewLayer, 'natural'>,
  { left: string; right: string; gradient: string }
> = {
  moisture: {
    left: 'Dry pore',
    right: 'Saturated',
    gradient: 'linear-gradient(90deg, #34312e 0%, #1c94ce 65%, #96e0f5 100%)',
  },
  nutrients: {
    left: 'Depleted',
    right: 'Bioavailable',
    gradient: 'linear-gradient(90deg, #262426 0%, #b87e34 50%, #60ca76 100%)',
  },
  mycelium: {
    left: 'Carbon flux',
    right: 'Nutrient flux',
    gradient: 'linear-gradient(90deg, #f6da94 0%, #e8e0c8 50%, #84e8ae 100%)',
  },
  strata: {
    left: 'Bedrock R',
    right: 'Alluvial Top',
    gradient: 'linear-gradient(90deg, #30343a 0%, #946c56 40%, #c4a276 72%, #688858 100%)',
  },
  ph: {
    left: 'Acidic 4.5',
    right: 'Alkaline 8.5',
    gradient: 'linear-gradient(90deg, #c66640 0%, #72a86c 50%, #4886c6 100%)',
  },
};

const INITIAL_METRICS: SimMetrics = {
  elapsedYears: 0,
  elapsedDays: 0,
  season: 'Spring',
  plantCount: 0,
  treeCount: 0,
  aquaticCount: 0,
  groundCount: 0,
  speciesCounts: {
    oak: 0,
    birch: 0,
    pine: 0,
    willow: 0,
    aspen: 0,
    shrub: 0,
    bush: 0,
    grass: 0,
    fern: 0,
    wildflower: 0,
    vine: 0,
    agave: 0,
    reed: 0,
    anubias: 0,
    lily: 0,
    moss: 0,
  },
  hyphaCount: 0,
  mycorrhizalLinks: 0,
  mushroomCount: 0,
  wormCount: 0,
  wormSpeciesCounts: { nightcrawler: 0, red_wiggler: 0, pot_worm: 0 },
  cocoonCount: 0,
  flatwormCount: 0,
  springtailCount: 0,
  slugCount: 0,
  snailCount: 0,
  arthropodCounts: {
    cockroach: 0,
    woodlouse: 0,
    termite: 0,
    millipede: 0,
    centipede: 0,
    ground_beetle: 0,
    spider: 0,
  },
  mammalCounts: { mole: 0, wombat: 0, quoll: 0 },
  frogCount: 0,
  robinCount: 0,
  pondCount: 0,
  pollinatorCount: 0,
  avgMoisture: 0,
  avgOrganic: 0,
  avgNutrients: 0,
  avgPh: 6.4,
  surfaceWaterVol: 0,
  sedimentAccrued: 0,
  ecosystemPhase: 'Colonizing',
};

const DEFAULT_CAMERA: CameraState = {
  zoom: 1,
  panX: GRID_W * 0.5,
  panY: GRID_H * 0.64,
};

const START_EMPTY_KEY = 'rhizosphere:startEmpty';

function readStartEmptyPref(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(START_EMPTY_KEY) === '1';
  } catch {
    return false;
  }
}

export default function App() {
  const engineRef = useRef<TerrariumEngine | null>(null);
  const rendererRef = useRef<TerrariumRenderer | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const [startEmpty, setStartEmpty] = useState<boolean>(() => readStartEmptyPref());
  const [preset, setPreset] = useState<PresetId>(() => (readStartEmptyPref() ? 'empty' : 'basin'));
  const [params, setParams] = useState<SimParams>(() => {
    const empty = readStartEmptyPref();
    return empty ? { ...DEFAULT_PARAMS, rainfall: 0, sedimentFlux: 0 } : { ...DEFAULT_PARAMS };
  });
  const [layer, setLayer] = useState<ViewLayer>('natural');
  const [tool, setTool] = useState<BrushTool>('inspect');
  const [species, setSpecies] = useState<PlantSpecies>('oak');
  const [faunaSpecies, setFaunaSpecies] = useState<FaunaBrushId>('nightcrawler');
  const [showRain, setShowRain] = useState(true);
  const [showMycelium, setShowMycelium] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : false,
  );
  const [zoomPct, setZoomPct] = useState(100);
  const [probe, setProbe] = useState<ProbeReading | null>(null);
  const [probePos, setProbePos] = useState<{ x: number; y: number } | null>(null);
  const [metrics, setMetrics] = useState<SimMetrics>(INITIAL_METRICS);

  const cameraRef = useRef<CameraState>({ ...DEFAULT_CAMERA });
  const stageSizeRef = useRef<{ w: number; h: number }>({ w: 1280, h: 720 });
  const hoverGridRef = useRef<{ x: number; y: number } | null>(null);
  const isPointerDownRef = useRef(false);
  const isPanningRef = useRef(false);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef<number>(1);
  const panLastRef = useRef<{ x: number; y: number } | null>(null);
  const brushTimerRef = useRef(0);

  // Refs synced with UI state so animation loop stays completely allocation-free
  const layerRef = useRef(layer);
  const toolRef = useRef(tool);
  const speciesRef = useRef(species);
  const showRainRef = useRef(showRain);
  const showMyceliumRef = useRef(showMycelium);
  const showLabelsRef = useRef(showLabels);

  useEffect(() => {
    layerRef.current = layer;
  }, [layer]);
  useEffect(() => {
    toolRef.current = tool;
  }, [tool]);
  useEffect(() => {
    speciesRef.current = species;
  }, [species]);
  useEffect(() => {
    if (engineRef.current) {
      engineRef.current.activeFaunaBrush = faunaSpecies;
    }
  }, [faunaSpecies]);
  useEffect(() => {
    showRainRef.current = showRain;
  }, [showRain]);
  useEffect(() => {
    showMyceliumRef.current = showMycelium;
  }, [showMycelium]);
  useEffect(() => {
    showLabelsRef.current = showLabels;
  }, [showLabels]);

  const applyClampedCamera = useCallback((next: CameraState) => {
    const renderer = rendererRef.current;
    const { w, h } = stageSizeRef.current;
    const clamped = renderer ? renderer.clampCamera(next, w, h) : next;
    cameraRef.current = clamped;
    setZoomPct(Math.round(clamped.zoom * 100));
    return clamped;
  }, []);

  const zoomAtScreenPoint = useCallback(
    (factor: number, sx: number, sy: number) => {
      const renderer = rendererRef.current;
      const { w, h } = stageSizeRef.current;
      if (!renderer) return;
      const cur = renderer.clampCamera(cameraRef.current, w, h);
      const worldBefore = renderer.screenToWorld(sx, sy, w, h, cur);
      const nextZoom = Math.min(4.5, Math.max(1, cur.zoom * factor));
      const nextScale = Math.max(w / GRID_W, h / GRID_H) * nextZoom;
      const nextPanX = worldBefore.x - (sx - w * 0.5) / nextScale;
      const nextPanY = worldBefore.y - (sy - h * 0.5) / nextScale;
      applyClampedCamera({ zoom: nextZoom, panX: nextPanX, panY: nextPanY });
    },
    [applyClampedCamera],
  );

  // Initialize engine, renderer, resize observer, and RAF loop
  useEffect(() => {
    const initialPreset: PresetId = readStartEmptyPref() ? 'empty' : 'basin';
    const engine = new TerrariumEngine(initialPreset);
    if (initialPreset === 'empty') {
      engine.params.rainfall = 0;
      engine.params.sedimentFlux = 0;
    }
    const renderer = new TerrariumRenderer();
    engineRef.current = engine;
    rendererRef.current = renderer;
    setMetrics(engine.computeMetrics());

    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      const rect = stage.getBoundingClientRect();
      const cssW = Math.max(240, Math.floor(rect.width));
      const cssH = Math.max(240, Math.floor(rect.height));
      stageSizeRef.current = { w: cssW, h: cssH };
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(cssW * dpr);
      canvas.height = Math.floor(cssH * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cameraRef.current = renderer.clampCamera(cameraRef.current, cssW, cssH);
      setZoomPct(Math.round(cameraRef.current.zoom * 100));
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(stage);

    let lastTime = performance.now();
    let metricsAccum = 0;
    let rafId = 0;

    const tick = (now: number) => {
      const rawDt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      // Apply continuous brush drag
      if (isPointerDownRef.current && !isPanningRef.current && hoverGridRef.current) {
        brushTimerRef.current += rawDt;
        if (brushTimerRef.current >= 0.04) {
          brushTimerRef.current = 0;
          const activeTool = toolRef.current;
          if (
            activeTool === 'rain' ||
            activeTool === 'water' ||
            activeTool === 'sediment' ||
            activeTool === 'litter' ||
            activeTool === 'excavate'
          ) {
            engine.applyBrush(
              activeTool,
              hoverGridRef.current.x,
              hoverGridRef.current.y,
              speciesRef.current,
              false,
            );
          }
        }
      }

      engine.step(rawDt);

      const { w, h } = stageSizeRef.current;
      renderer.render(ctx, engine, w, h, {
        layer: layerRef.current,
        showLabels: showLabelsRef.current,
        showRain: showRainRef.current,
        showMycelium: showMyceliumRef.current,
        hoverGrid: isPanningRef.current ? null : hoverGridRef.current,
        brushTool: toolRef.current,
        camera: cameraRef.current,
      });

      metricsAccum += rawDt;
      if (metricsAccum >= 0.35) {
        metricsAccum = 0;
        setMetrics(engine.computeMetrics());
        if (hoverGridRef.current && toolRef.current === 'inspect' && !isPanningRef.current) {
          setProbe(engine.probeAt(hoverGridRef.current.x, hoverGridRef.current.y));
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, []);

  // Native non-passive wheel listener for smooth zoom clamped to world bounds
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const lx = e.clientX - rect.left;
      const ly = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
      zoomAtScreenPoint(factor, lx, ly);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [zoomAtScreenPoint]);

  const handleParamChange = useCallback(
    <K extends keyof SimParams>(key: K, value: SimParams[K]) => {
      setParams((prev) => {
        const next = { ...prev, [key]: value };
        if (engineRef.current) {
          engineRef.current.params[key] = value;
        }
        return next;
      });
    },
    [],
  );

  const handleSelectPreset = useCallback((id: PresetId) => {
    setPreset(id);
    const engine = engineRef.current;
    if (engine) {
      if (id === 'empty') {
        engine.params.rainfall = 0;
        engine.params.sedimentFlux = 0;
        setParams((prev) => ({ ...prev, rainfall: 0, sedimentFlux: 0 }));
      } else if (engine.params.rainfall === 0 && engine.params.sedimentFlux === 0) {
        engine.params.rainfall = DEFAULT_PARAMS.rainfall;
        engine.params.sedimentFlux = DEFAULT_PARAMS.sedimentFlux;
        setParams((prev) => ({
          ...prev,
          rainfall: DEFAULT_PARAMS.rainfall,
          sedimentFlux: DEFAULT_PARAMS.sedimentFlux,
        }));
      }
      engine.loadPreset(id);
      setMetrics(engine.computeMetrics());
    }
    applyClampedCamera({ ...DEFAULT_CAMERA });
  }, [applyClampedCamera]);

  const handleToggleStartEmpty = useCallback(() => {
    setStartEmpty((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(START_EMPTY_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage errors in sandboxed frames
      }
      return next;
    });
  }, []);

  const handleReset = useCallback(() => {
    const engine = engineRef.current;
    if (engine) {
      engine.loadPreset(preset);
      setMetrics(engine.computeMetrics());
    }
    applyClampedCamera({ ...DEFAULT_CAMERA });
  }, [preset, applyClampedCamera]);

  const handleStepOnce = useCallback(() => {
    const engine = engineRef.current;
    if (engine) {
      engine.stepOnce();
      setMetrics(engine.computeMetrics());
    }
  }, []);

  const pointerToGrid = useCallback((clientX: number, clientY: number) => {
    const stage = stageRef.current;
    const renderer = rendererRef.current;
    if (!stage || !renderer) return null;
    const rect = stage.getBoundingClientRect();
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    const world = renderer.screenToWorld(lx, ly, rect.width, rect.height, cameraRef.current);
    return { gx: world.x, gy: world.y, lx, ly, w: rect.width, h: rect.height };
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const coords = pointerToGrid(e.clientX, e.clientY);
      const engine = engineRef.current;
      if (!coords || !engine) return;
      e.currentTarget.setPointerCapture(e.pointerId);

      activePointersRef.current.set(e.pointerId, { x: coords.lx, y: coords.ly });

      // Two-finger pinch start
      if (activePointersRef.current.size === 2) {
        const pts = Array.from(activePointersRef.current.values());
        pinchStartDistRef.current = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        pinchStartZoomRef.current = cameraRef.current.zoom;
        isPanningRef.current = true;
        isPointerDownRef.current = false;
        setProbe(null);
        return;
      }

      isPointerDownRef.current = true;
      hoverGridRef.current = { x: coords.gx, y: coords.gy };
      panLastRef.current = { x: coords.lx, y: coords.ly };

      // Middle/right button or inspect mode pans inside strictly clamped bounds
      if (e.button === 1 || e.button === 2 || toolRef.current === 'inspect') {
        isPanningRef.current = true;
        if (toolRef.current === 'inspect' && e.button === 0) {
          setProbe(engine.probeAt(coords.gx, coords.gy));
          setProbePos({ x: coords.lx, y: coords.ly });
        }
        return;
      }

      isPanningRef.current = false;
      engine.applyBrush(toolRef.current, coords.gx, coords.gy, speciesRef.current, true);
      setMetrics(engine.computeMetrics());
    },
    [pointerToGrid],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const coords = pointerToGrid(e.clientX, e.clientY);
      const engine = engineRef.current;
      const renderer = rendererRef.current;
      if (!coords || !engine || !renderer) return;

      if (activePointersRef.current.has(e.pointerId)) {
        activePointersRef.current.set(e.pointerId, { x: coords.lx, y: coords.ly });
      }

      // Pinch zoom + pan with 2 active touch pointers
      if (activePointersRef.current.size === 2 && pinchStartDistRef.current !== null) {
        const pts = Array.from(activePointersRef.current.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const midX = (pts[0].x + pts[1].x) * 0.5;
        const midY = (pts[0].y + pts[1].y) * 0.5;
        if (pinchStartDistRef.current > 8) {
          const targetZoom = Math.min(4.5, Math.max(1, pinchStartZoomRef.current * (dist / pinchStartDistRef.current)));
          const { w, h } = stageSizeRef.current;
          const worldBefore = renderer.screenToWorld(midX, midY, w, h, cameraRef.current);
          const nextScale = Math.max(w / GRID_W, h / GRID_H) * targetZoom;
          applyClampedCamera({
            zoom: targetZoom,
            panX: worldBefore.x - (midX - w * 0.5) / nextScale,
            panY: worldBefore.y - (midY - h * 0.5) / nextScale,
          });
        }
        return;
      }

      if (isPanningRef.current && panLastRef.current) {
        const dx = coords.lx - panLastRef.current.x;
        const dy = coords.ly - panLastRef.current.y;
        panLastRef.current = { x: coords.lx, y: coords.ly };
        const { w, h } = stageSizeRef.current;
        const scale = Math.max(w / GRID_W, h / GRID_H) * cameraRef.current.zoom;
        applyClampedCamera({
          zoom: cameraRef.current.zoom,
          panX: cameraRef.current.panX - dx / scale,
          panY: cameraRef.current.panY - dy / scale,
        });
        if (toolRef.current === 'inspect') {
          setProbe(null);
        }
        return;
      }

      hoverGridRef.current = { x: coords.gx, y: coords.gy };
      setProbePos({ x: coords.lx, y: coords.ly });
      if (toolRef.current === 'inspect') {
        setProbe(engine.probeAt(coords.gx, coords.gy));
      } else {
        setProbe(null);
      }
    },
    [pointerToGrid, applyClampedCamera],
  );

  const handlePointerUp = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchStartDistRef.current = null;
    }
    if (activePointersRef.current.size === 0) {
      isPointerDownRef.current = false;
      isPanningRef.current = false;
      panLastRef.current = null;
    }
  }, []);

  const handlePointerLeave = useCallback(() => {
    if (activePointersRef.current.size === 0) {
      isPointerDownRef.current = false;
      isPanningRef.current = false;
      panLastRef.current = null;
      hoverGridRef.current = null;
      setProbe(null);
      setProbePos(null);
    }
  }, []);

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (toolRef.current !== 'inspect') return;
      const stage = stageRef.current;
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      if (cameraRef.current.zoom > 1.3) {
        applyClampedCamera({ ...DEFAULT_CAMERA });
      } else {
        zoomAtScreenPoint(2.0, e.clientX - rect.left, e.clientY - rect.top);
      }
    },
    [applyClampedCamera, zoomAtScreenPoint],
  );

  const legend = layer !== 'natural' ? LAYER_LEGENDS[layer] : null;
  const showProbeCard =
    probe !== null &&
    probePos !== null &&
    tool === 'inspect' &&
    !isPanningRef.current &&
    probe.material !== Material.Air;

  const drawerOffsetRight = drawerOpen ? 'lg:right-[336px]' : 'right-3';

  return (
    <div
      ref={stageRef}
      className="fixed inset-0 h-screen w-screen overflow-hidden bg-[#0e1210] text-[#eceae2]"
    >
      {/* Edge-to-Edge Full-Screen Canvas */}
      <canvas
        ref={canvasRef}
        onPointerMove={handlePointerMove}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        onDoubleClick={handleDoubleClick}
        onContextMenu={(e) => e.preventDefault()}
        className={`block h-full w-full touch-none select-none ${
          tool === 'inspect' ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
        }`}
        aria-label="Full-screen interactive soil, rainfall, mycelium, and botanical simulation canvas"
      />

      {/* Minimal Floating 3-Zone Top Bar */}
      <header className="pointer-events-auto fixed top-0 left-0 right-0 z-40 flex h-12 items-center justify-between gap-4 border-b border-[#242b26]/70 bg-[#0f1311]/72 px-4 backdrop-blur-md">
        {/* Zone 1: Wordmark */}
        <h1 className="font-[family-name:var(--font-display)] text-lg font-medium tracking-tight text-[#eceae2] whitespace-nowrap shrink-0">
          Rhizosphere
        </h1>

        {/* Zone 2: Preset selector links */}
        <nav className="hidden md:flex items-center gap-6" aria-label="Terrain presets">
          {PRESETS.map((p) => {
            const active = preset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => handleSelectPreset(p.id)}
                title={p.summary}
                className={`relative py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active ? 'text-[#eceae2]' : 'text-[#9aa39a] hover:text-[#e6e4dc]'
                }`}
              >
                {p.label}
                {active && (
                  <span className="absolute inset-x-0 -bottom-[11px] h-[1.5px] bg-[#64b585]" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Drawer toggle & Reset */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            aria-expanded={drawerOpen}
            className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              drawerOpen
                ? 'border-[#52a675]/60 bg-[#1e2a22]/90 text-[#eceae2]'
                : 'border-[#2c362e] bg-[#161c18]/85 text-[#d4d3cb] hover:bg-[#222b24]'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#88c49c]" />
            <span>Controls</span>
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="flex items-center gap-1.5 rounded-md border border-[#2c362e] bg-[#161c18]/85 px-2.5 py-1.5 text-xs font-medium text-[#eceae2] transition-colors hover:bg-[#232c25] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5 text-[#9fb3a3]" />
            <span className="hidden sm:inline">Reset</span>
          </button>
        </div>
      </header>

      {/* Mobile Preset Strip (below md) */}
      <div className="pointer-events-auto fixed top-14 left-2.5 right-2.5 z-20 flex md:hidden items-center gap-1 overflow-x-auto pb-0.5">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => handleSelectPreset(p.id)}
            className={`rounded border px-2.5 py-1 text-[11px] whitespace-nowrap shrink-0 backdrop-blur-sm ${
              preset === p.id
                ? 'border-[#52a675]/70 bg-[#1b261e]/88 text-[#eceae2]'
                : 'border-[#2b342d]/80 bg-[#101412]/76 text-[#9aa39a]'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* Bottom-left View Layer Switcher */}
      <div className="pointer-events-auto fixed bottom-3 left-3 z-20 flex max-w-[calc(100vw-24px)] items-center gap-0.5 overflow-x-auto rounded-md border border-[#2a332c]/90 bg-[#101412]/80 p-0.5 backdrop-blur-md">
        {LAYERS.map((l) => {
          const active = layer === l.id;
          return (
            <button
              key={l.id}
              type="button"
              onClick={() => setLayer(l.id)}
              className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active ? 'bg-[#2a352d] text-[#eceae2]' : 'text-[#9aa39a] hover:text-[#e6e4dc]'
              }`}
            >
              {l.label}
            </button>
          );
        })}
      </div>

      {/* Bottom-right Zoom HUD & Analytical Legend (shifts cleanly left of open desktop drawer) */}
      <div
        className={`pointer-events-auto fixed bottom-3 z-20 hidden sm:flex items-center gap-2 transition-all duration-200 ${drawerOffsetRight}`}
      >
        {legend && (
          <div className="pointer-events-none flex items-center gap-2 rounded-md border border-[#2a332c]/90 bg-[#101412]/80 px-2.5 py-1.5 backdrop-blur-md">
            <span className="font-mono text-[10px] text-[#a6afa5]">{legend.left}</span>
            <span className="h-2 w-20 rounded-sm" style={{ background: legend.gradient }} />
            <span className="font-mono text-[10px] text-[#a6afa5]">{legend.right}</span>
          </div>
        )}
        <div className="flex items-center gap-0.5 rounded-md border border-[#2a332c]/90 bg-[#101412]/80 p-0.5 backdrop-blur-md">
          <button
            type="button"
            onClick={() =>
              zoomAtScreenPoint(1 / 1.25, stageSizeRef.current.w * 0.5, stageSizeRef.current.h * 0.5)
            }
            aria-label="Zoom out"
            className="flex h-6 w-6 items-center justify-center rounded text-[#9aa39a] hover:bg-[#222a24] hover:text-[#eceae2] cursor-pointer"
          >
            <Minus className="h-3 w-3" />
          </button>
          <span className="min-w-[40px] text-center font-mono text-[10px] tabular-nums text-[#d8d6ce]">
            {zoomPct}%
          </span>
          <button
            type="button"
            onClick={() =>
              zoomAtScreenPoint(1.25, stageSizeRef.current.w * 0.5, stageSizeRef.current.h * 0.5)
            }
            aria-label="Zoom in"
            className="flex h-6 w-6 items-center justify-center rounded text-[#9aa39a] hover:bg-[#222a24] hover:text-[#eceae2] cursor-pointer"
          >
            <Plus className="h-3 w-3" />
          </button>
          {zoomPct > 102 && (
            <button
              type="button"
              onClick={() => applyClampedCamera({ ...DEFAULT_CAMERA })}
              title="Reset view"
              aria-label="Fit simulation to viewport"
              className="flex h-6 items-center gap-1 rounded px-1.5 text-[10px] text-[#9aa39a] hover:bg-[#222a24] hover:text-[#eceae2] cursor-pointer"
            >
              <Maximize2 className="h-3 w-3" />
              <span>Fit</span>
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Floating Glass Controls Drawer */}
      <ControlPanel
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        params={params}
        onParamChange={handleParamChange}
        onStepOnce={handleStepOnce}
        tool={tool}
        onToolChange={setTool}
        species={species}
        onSpeciesChange={setSpecies}
        faunaSpecies={faunaSpecies}
        onFaunaSpeciesChange={setFaunaSpecies}
        showRain={showRain}
        onToggleRain={() => setShowRain((v) => !v)}
        showMycelium={showMycelium}
        onToggleMycelium={() => setShowMycelium((v) => !v)}
        showLabels={showLabels}
        onToggleLabels={() => setShowLabels((v) => !v)}
        startEmpty={startEmpty}
        onToggleStartEmpty={handleToggleStartEmpty}
        metrics={metrics}
      />

      {/* Quiet Crosshair Soil Probe Tooltip */}
      {showProbeCard && probe && probePos && (
        <div
          className="pointer-events-none fixed z-20 w-[196px] rounded-md border border-[#2e3830] bg-[#101512]/90 px-3 py-2 text-[11px] backdrop-blur-md"
          style={{
            left: Math.min(Math.max(12, probePos.x + 14), stageSizeRef.current.w - (drawerOpen && stageSizeRef.current.w >= 1024 ? 540 : 212)),
            top: Math.min(Math.max(56, probePos.y - 12), stageSizeRef.current.h - 178),
          }}
        >
          <div className="mb-1.5 flex items-baseline justify-between border-b border-[#232b25] pb-1">
            <span className="font-medium text-[#eceae2]">{probe.materialLabel}</span>
            <span className="font-mono tabular-nums text-[#8f998f]">-{probe.depthCm} cm</span>
          </div>
          <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px]">
            <span className="text-[#8e978e]">Moisture</span>
            <span className="text-right font-mono tabular-nums text-[#9ed0e4]">{probe.moisture}%</span>
            <span className="text-[#8e978e]">Organic</span>
            <span className="text-right font-mono tabular-nums text-[#cfa878]">{probe.organic}%</span>
            <span className="text-[#8e978e]">Nutrients</span>
            <span className="text-right font-mono tabular-nums text-[#8ecf96]">{probe.nutrients}%</span>
            <span className="text-[#8e978e]">Mycelium</span>
            <span className="text-right font-mono tabular-nums text-[#e6d7ae]">{probe.mycelium}%</span>
            <span className="text-[#8e978e]">pH</span>
            <span className="text-right font-mono tabular-nums text-[#d8cf9c]">{probe.ph.toFixed(1)}</span>
            <span className="text-[#8e978e]">Oxygen</span>
            <span className="text-right font-mono tabular-nums text-[#94d4c6]">{probe.oxygen}%</span>
            <span className="text-[#8e978e]">Compaction</span>
            <span className="text-right font-mono tabular-nums text-[#c5c4bc]">{probe.compaction}%</span>
            <span className="text-[#8e978e]">Burrow</span>
            <span className="text-right font-mono tabular-nums text-[#b8a28a]">{probe.burrow}%</span>
          </div>
        </div>
      )}
    </div>
  );
}
