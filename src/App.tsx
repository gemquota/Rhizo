import { Maximize2, Minus, Monitor, Plus, RotateCcw, SlidersHorizontal, Smartphone } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ControlPanel } from './components/ControlPanel';
import { ExperimentPanel, ExperimentView } from './components/ExperimentPanel';
import { ParamKey } from './components/paramDefs';
import {
  ExperimentSession,
  experimentCsv,
  TreatmentParamKey,
  treatmentSummary,
} from './simulation/experiment';
import { TerrariumEngine } from './simulation/engine';
import { DEFAULT_SEED, normaliseSeed } from './simulation/rng';
import { CameraState, TerrariumRenderer } from './simulation/renderer';
import {
  BrushTool,
  DEFAULT_PARAMS,
  FaunaBrushId,
  WORLD_H,
  WORLD_W,
  Material,
  PRESETS,
  presetParams,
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
  { id: 'nutrients', label: 'N/P' },
  { id: 'mycelium', label: 'Mycelium' },
  { id: 'strata', label: 'Strata' },
  { id: 'ph', label: 'pH' },
  { id: 'light', label: 'Light' },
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
    left: 'Depleted / P-scarce',
    right: 'N+P bioavailable',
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
  light: {
    left: 'Deep shade',
    right: 'Full sun',
    gradient: 'linear-gradient(90deg, #14202e 0%, #3d6b4f 55%, #f2d06b 100%)',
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
  genetCount: 0,
  sporeCount: 0,
  avgGroundLight: 1,
  incomingLight: 0,
  fungalBiomass: 0,
  fungalReserve: 0,
  fungalNitrogenPool: 0,
  fungalPhosphorusPool: 0,
  fungalWaterPool: 0,
  genets: [],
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
  avgNitrogen: 0,
  avgPhosphorus: 0,
  nitrogenLimitedPlants: 0,
  phosphorusLimitedPlants: 0,
  avgPh: 6.4,
  surfaceWaterVol: 0,
  floodDepth: 0,
  floodPhase: 'none',
  sedimentAccrued: 0,
  ecosystemPhase: 'Colonizing',
  budgets: {
    water: { initial: 0, storage: 0, input: 0, output: 0, closureError: 0, closureRelative: 0 },
    carbon: { initial: 0, storage: 0, input: 0, output: 0, closureError: 0, closureRelative: 0 },
    nitrogen: { initial: 0, storage: 0, input: 0, output: 0, closureError: 0, closureRelative: 0 },
    phosphorus: { initial: 0, storage: 0, input: 0, output: 0, closureError: 0, closureRelative: 0 },
    biomass: { initial: 0, storage: 0, input: 0, output: 0, closureError: 0, closureRelative: 0 },
  },
  budgetFluxes: {},
  plantDeaths: 0,
  plantDeathsByCause: { drought: 0, waterlogging: 0, starvation: 0, senescence: 0, shade: 0, ph: 0, burial: 0 },
  avgPlantHealth: 1,
  totalBiomass: 0,
};

const DEFAULT_CAMERA: CameraState = {
  zoom: 1,
  panX: WORLD_W * 0.5,
  panY: WORLD_H * 0.64,
};

const START_EMPTY_KEY = 'rhizosphere:startEmpty';

export type OrientationMode = 'portrait' | 'landscape';
const ORIENTATION_KEY = 'rhizosphere:orientation';

/** Stored orientation choice, else auto from viewport aspect. */
function readOrientationPref(): OrientationMode {
  try {
    const stored = window.localStorage.getItem(ORIENTATION_KEY);
    if (stored === 'portrait' || stored === 'landscape') return stored;
  } catch {
    // fall through to auto
  }
  return typeof window !== 'undefined' && window.innerHeight > window.innerWidth
    ? 'portrait'
    : 'landscape';
}

function readStartEmptyPref(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(START_EMPTY_KEY) === '1';
  } catch {
    return false;
  }
}

const SAVE_KEY = 'rhizosphere:save:v1';
const PRESET_IDS: PresetId[] = ['basin', 'terrace', 'barren', 'oldgrowth', 'floodplain', 'empty'];

interface UrlWorldState {
  seed: string;
  preset: PresetId | null;
  params: Partial<SimParams>;
}

function clampParam(key: keyof SimParams, value: number): number {
  if (key === 'timeScale') return Math.min(8, Math.max(0, value));
  if (key === 'wind') return Math.min(100, Math.max(-100, value));
  if (key === 'targetPh') return Math.min(85, Math.max(40, value));
  return Math.min(100, Math.max(0, value));
}

/** Read ?seed=&preset=&p= (base64url JSON of non-default params) from the URL. */
function readUrlWorldState(): UrlWorldState {
  const fallback: UrlWorldState = { seed: DEFAULT_SEED, preset: null, params: {} };
  if (typeof window === 'undefined') return fallback;
  try {
    const query = new URLSearchParams(window.location.search);
    const seed = normaliseSeed(query.get('seed'));
    const presetRaw = query.get('preset');
    const preset = PRESET_IDS.includes(presetRaw as PresetId) ? (presetRaw as PresetId) : null;
    const params: Partial<SimParams> = {};
    const encoded = query.get('p');
    if (encoded) {
      const json = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
      const parsed = JSON.parse(json) as Record<string, unknown>;
      for (const key of Object.keys(DEFAULT_PARAMS) as Array<keyof SimParams>) {
        const value = parsed[key];
        if (typeof value === 'number' && Number.isFinite(value)) {
          params[key] = clampParam(key, value);
        }
      }
    }
    return { seed, preset, params };
  } catch {
    return fallback;
  }
}

function encodeParamsForUrl(params: SimParams, preset: PresetId): string | null {
  // Diffs are against the preset's own defaults, so an untouched Empty
  // World (with its substrate-creation tuning) needs no encoded params,
  // while explicit slider changes still travel in the link.
  const base = presetParams(preset);
  const diff: Partial<SimParams> = {};
  for (const key of Object.keys(DEFAULT_PARAMS) as Array<keyof SimParams>) {
    if (params[key] !== base[key]) diff[key] = params[key];
  }
  if (Object.keys(diff).length === 0) return null;
  return btoa(JSON.stringify(diff)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export default function App() {
  const engineRef = useRef<TerrariumEngine | null>(null);
  const rendererRef = useRef<TerrariumRenderer | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const [startEmpty, setStartEmpty] = useState<boolean>(() => readStartEmptyPref());
  const [seed, setSeed] = useState<string>(() => readUrlWorldState().seed);
  const [worldStatus, setWorldStatus] = useState<string>('');
  const [perfMs, setPerfMs] = useState<number>(0);
  const [preset, setPreset] = useState<PresetId>(() => {
    const url = readUrlWorldState();
    return url.preset ?? (readStartEmptyPref() ? 'empty' : 'basin');
  });
  const [params, setParams] = useState<SimParams>(() => {
    const url = readUrlWorldState();
    const initialPreset = url.preset ?? (readStartEmptyPref() ? 'empty' : 'basin');
    return { ...presetParams(initialPreset), ...url.params };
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
  const [orientation, setOrientation] = useState<OrientationMode>(() => readOrientationPref());
  const orientationRef = useRef<OrientationMode>(orientation);
  useEffect(() => {
    orientationRef.current = orientation;
  }, [orientation]);
  const toggleOrientation = useCallback(() => {
    setOrientation((prev) => {
      const next: OrientationMode = prev === 'portrait' ? 'landscape' : 'portrait';
      try {
        window.localStorage.setItem(ORIENTATION_KEY, next);
      } catch {
        // persistence is best-effort
      }
      return next;
    });
  }, []);
  const [zoomPct, setZoomPct] = useState(100);
  const [probe, setProbe] = useState<ProbeReading | null>(null);
  const [probePos, setProbePos] = useState<{ x: number; y: number } | null>(null);
  const [metrics, setMetrics] = useState<SimMetrics>(INITIAL_METRICS);
  const [experimentActive, setExperimentActive] = useState(false);
  const [experimentView, setExperimentView] = useState<ExperimentView>('split');
  const [treatmentKey, setTreatmentKey] = useState<ParamKey>('rainfall');
  const [paramsB, setParamsB] = useState<SimParams | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [experimentElapsed, setExperimentElapsed] = useState(0);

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
  const sessionRef = useRef<ExperimentSession | null>(null);
  const experimentViewRef = useRef<ExperimentView>('split');
  const rendererBRef = useRef<TerrariumRenderer | null>(null);
  const offscreenARef = useRef<HTMLCanvasElement | null>(null);
  const offscreenBRef = useRef<HTMLCanvasElement | null>(null);
  const brushEngineRef = useRef<TerrariumEngine | null>(null);
  const lastSampleCountRef = useRef(0);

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
    if (sessionRef.current) {
      sessionRef.current.b.activeFaunaBrush = faunaSpecies;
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
  useEffect(() => {
    experimentViewRef.current = experimentView;
  }, [experimentView]);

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
      const nextZoom = Math.min(18, Math.max(1, cur.zoom * factor));
      const nextScale = Math.max(w / WORLD_W, h / WORLD_H) * nextZoom;
      const nextPanX = worldBefore.x - (sx - w * 0.5) / nextScale;
      const nextPanY = worldBefore.y - (sy - h * 0.5) / nextScale;
      applyClampedCamera({ zoom: nextZoom, panX: nextPanX, panY: nextPanY });
    },
    [applyClampedCamera],
  );

  // Initialize engine, renderer, resize observer, and RAF loop
  useEffect(() => {
    const url = readUrlWorldState();
    const initialPreset: PresetId = url.preset ?? (readStartEmptyPref() ? 'empty' : 'basin');
    const engine = new TerrariumEngine(initialPreset, url.seed);
    Object.assign(engine.params, url.params);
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

      // The main engine can be swapped (adopting experiment world B), so
      // always step/render through the ref, not the initial engine.
      const mainEngine = engineRef.current ?? engine;
      const session = sessionRef.current;

      // Apply continuous brush drag (to the world under the pointer)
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
            (brushEngineRef.current ?? mainEngine).applyBrush(
              activeTool,
              hoverGridRef.current.x,
              hoverGridRef.current.y,
              speciesRef.current,
              false,
            );
          }
        }
      }

      // Experiment mode steps both worlds in lockstep with the same rawDt;
      // each engine's fixed-step cap prevents spiralling at 8x.
      if (session) session.step(rawDt);
      else mainEngine.step(rawDt);

      const { w, h } = stageSizeRef.current;
      const renderOpts = {
        layer: layerRef.current,
        showLabels: showLabelsRef.current,
        showRain: showRainRef.current,
        showMycelium: showMyceliumRef.current,
        hoverGrid: isPanningRef.current ? null : hoverGridRef.current,
        brushTool: toolRef.current,
        camera: cameraRef.current,
      };
      if (session && experimentViewRef.current === 'split') {
        // Split view: render each world full-frame into a reused offscreen
        // canvas (separate renderers keep separate soil-bitmap caches),
        // then composite the left half of A and right half of B.
        if (!rendererBRef.current) rendererBRef.current = new TerrariumRenderer();
        if (!offscreenARef.current) offscreenARef.current = document.createElement('canvas');
        if (!offscreenBRef.current) offscreenBRef.current = document.createElement('canvas');
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        for (const [off, eng, rend] of [
          [offscreenARef.current, session.a, renderer],
          [offscreenBRef.current, session.b, rendererBRef.current],
        ] as const) {
          if (off.width !== canvas.width || off.height !== canvas.height) {
            off.width = canvas.width;
            off.height = canvas.height;
          }
          const offCtx = off.getContext('2d');
          if (offCtx) {
            offCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
            rend.render(offCtx, eng, w, h, renderOpts);
          }
        }
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        if (orientationRef.current === 'portrait') {
          // Portrait: A stacked over B.
          const half = Math.floor(canvas.height / 2);
          ctx.drawImage(offscreenARef.current, 0, 0, canvas.width, half, 0, 0, canvas.width, half);
          ctx.drawImage(
            offscreenBRef.current,
            0,
            half,
            canvas.width,
            canvas.height - half,
            0,
            half,
            canvas.width,
            canvas.height - half,
          );
        } else {
          const half = Math.floor(canvas.width / 2);
          ctx.drawImage(offscreenARef.current, 0, 0, half, canvas.height, 0, 0, half, canvas.height);
          ctx.drawImage(
            offscreenBRef.current,
            half,
            0,
            canvas.width - half,
            canvas.height,
            half,
            0,
            canvas.width - half,
            canvas.height,
          );
        }
        ctx.restore();
      } else if (session && experimentViewRef.current === 'b') {
        if (!rendererBRef.current) rendererBRef.current = new TerrariumRenderer();
        rendererBRef.current.render(ctx, session.b, w, h, renderOpts);
      } else {
        renderer.render(ctx, mainEngine, w, h, renderOpts);
      }

      metricsAccum += rawDt;
      if (metricsAccum >= 0.35) {
        metricsAccum = 0;
        setMetrics(mainEngine.computeMetrics());
        setPerfMs(
          mainEngine.getPerformanceStats().stepMs +
            (session ? session.b.getPerformanceStats().stepMs : 0),
        );
        if (session) {
          setParamsB({ ...session.b.params });
          setExperimentElapsed(session.elapsed);
          if (session.samples.length !== lastSampleCountRef.current) {
            lastSampleCountRef.current = session.samples.length;
            setHistoryVersion((v) => v + 1);
          }
        }
        if (hoverGridRef.current && toolRef.current === 'inspect' && !isPanningRef.current) {
          const probeEngine = brushEngineRef.current ?? mainEngine;
          setProbe(probeEngine.probeAt(hoverGridRef.current.x, hoverGridRef.current.y));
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
        // Playback speed is shared across experiment worlds; every other
        // drawer slider edits world A (control) only.
        if (key === 'timeScale' && sessionRef.current) {
          sessionRef.current.setTimeScale(value as number);
        }
        return next;
      });
    },
    [],
  );

  // --- Experiment mode ---
  const endExperiment = useCallback((adopt: boolean) => {
    const session = sessionRef.current;
    if (!session) return;
    sessionRef.current = null;
    brushEngineRef.current = null;
    setExperimentActive(false);
    setParamsB(null);
    setExperimentElapsed(0);
    lastSampleCountRef.current = 0;
    // Force soil-bitmap rebuild: the main renderer may hold the other
    // world's cached bitmap.
    session.a.soilDirty = true;
    session.b.soilDirty = true;
    if (adopt) {
      engineRef.current = session.b;
      setSeed(session.b.seed);
      setPreset(session.b.preset);
      setParams({ ...session.b.params });
      setMetrics(session.b.computeMetrics());
      setWorldStatus('Adopted treatment world B as the main world.');
    } else {
      setMetrics(session.a.computeMetrics());
    }
  }, []);

  const handleSelectPreset = useCallback((id: PresetId) => {
    if (sessionRef.current) endExperiment(false);
    setPreset(id);
    const engine = engineRef.current;
    if (engine) {
      // loadPreset restores the preset's default parameters (Empty World
      // gets its substrate-creation tuning; leaving Empty restores the
      // global defaults), preserving playback speed.
      engine.loadPreset(id, seed);
      setParams({ ...engine.params });
      setMetrics(engine.computeMetrics());
    }
    applyClampedCamera({ ...DEFAULT_CAMERA });
  }, [applyClampedCamera, seed, endExperiment]);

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
    if (sessionRef.current) endExperiment(false);
    const engine = engineRef.current;
    if (engine) {
      engine.loadPreset(preset, seed);
      setParams({ ...engine.params });
      setMetrics(engine.computeMetrics());
    }
    applyClampedCamera({ ...DEFAULT_CAMERA });
  }, [preset, seed, applyClampedCamera, endExperiment]);

  const handleStepOnce = useCallback(() => {
    const session = sessionRef.current;
    if (session) {
      session.stepOnce();
      setMetrics(session.a.computeMetrics());
      setExperimentElapsed(session.elapsed);
      setHistoryVersion((v) => v + 1);
      return;
    }
    const engine = engineRef.current;
    if (engine) {
      engine.stepOnce();
      setMetrics(engine.computeMetrics());
    }
  }, []);

  const startExperiment = useCallback((keepTreatment: boolean) => {
    const engine = engineRef.current;
    if (!engine) return;
    const previousDiffs =
      keepTreatment && sessionRef.current ? sessionRef.current.treatmentDiffs() : [];
    const session = new ExperimentSession(engine);
    sessionRef.current = session;
    if (previousDiffs.length > 0) {
      for (const diff of previousDiffs) session.setTreatment(diff.key, diff.b);
    } else {
      // A visible default treatment so divergence shows immediately;
      // reset it in the panel for an identical-parameters control run.
      const aRain = engine.params.rainfall;
      session.setTreatment('rainfall', aRain >= 90 ? 20 : Math.min(100, aRain + 40));
      setTreatmentKey('rainfall');
    }
    session.b.activeFaunaBrush = engine.activeFaunaBrush;
    lastSampleCountRef.current = session.samples.length;
    setExperimentActive(true);
    setExperimentView('split');
    setParamsB({ ...session.b.params });
    setExperimentElapsed(0);
    setHistoryVersion((v) => v + 1);
    setWorldStatus(
      `Experiment forked: A control vs B treatment (${treatmentSummary(session)}).`,
    );
  }, []);

  const handleForkExperiment = useCallback(() => startExperiment(false), [startExperiment]);
  const handleReforkExperiment = useCallback(() => startExperiment(true), [startExperiment]);

  const handleTreatmentValue = useCallback((key: TreatmentParamKey, value: number) => {
    const session = sessionRef.current;
    if (!session) return;
    session.setTreatment(key, value);
    setParamsB({ ...session.b.params });
  }, []);

  const handleResetTreatment = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    session.resetTreatment();
    setParamsB({ ...session.b.params });
    setWorldStatus('Treatment cleared: B parameters match A again.');
  }, []);

  const handleExportExperimentCsv = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    const csv = experimentCsv(session.samples, {
      preset: session.a.preset,
      seed: session.a.seed,
      forkTime: session.forkTime,
      treatment: treatmentSummary(session),
    });
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `rhizosphere-experiment-${session.a.seed}-${session.a.preset}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    setWorldStatus(`Experiment history exported (${session.samples.length} samples, A + B).`);
  }, []);

  const syncFromEngine = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    setSeed(engine.seed);
    setPreset(engine.preset);
    setParams({ ...engine.params });
    setMetrics(engine.computeMetrics());
  }, []);

  const handleApplySeed = useCallback(
    (rawSeed: string) => {
      if (sessionRef.current) endExperiment(false);
      const nextSeed = normaliseSeed(rawSeed);
      setSeed(nextSeed);
      const engine = engineRef.current;
      if (engine) {
        engine.loadPreset(preset, nextSeed);
        Object.assign(engine.params, params);
        setMetrics(engine.computeMetrics());
      }
      setWorldStatus(`World regenerated from seed “${nextSeed}”.`);
      applyClampedCamera({ ...DEFAULT_CAMERA });
    },
    [preset, params, applyClampedCamera, endExperiment],
  );

  const handleRandomSeed = useCallback(() => {
    const words = ['fern', 'basalt', 'mycelium', 'watershed', 'humus', 'spore', 'alluvium', 'canopy'];
    const bytes = new Uint32Array(1);
    crypto.getRandomValues(bytes);
    handleApplySeed(`${words[bytes[0] % words.length]}-${(bytes[0] % 100000).toString().padStart(5, '0')}`);
  }, [handleApplySeed]);

  const handleCopyShareLink = useCallback(async () => {
    const url = new URL(window.location.href);
    url.searchParams.set('seed', seed);
    url.searchParams.set('preset', preset);
    const encoded = encodeParamsForUrl(params, preset);
    if (encoded) url.searchParams.set('p', encoded);
    else url.searchParams.delete('p');
    window.history.replaceState(null, '', url.toString());
    try {
      await navigator.clipboard.writeText(url.toString());
      setWorldStatus('Share link copied — it encodes seed, preset and parameters.');
    } catch {
      setWorldStatus('Share link is in the address bar — copy it to share this world.');
    }
  }, [seed, preset, params]);

  const handleSaveWorld = useCallback(() => {
    if (sessionRef.current) endExperiment(false);
    const engine = engineRef.current;
    if (!engine) return;
    try {
      window.localStorage.setItem(SAVE_KEY, JSON.stringify(engine.serializeSnapshot()));
      setWorldStatus(`Saved world (seed “${engine.seed}”, day ${engine.computeMetrics().elapsedDays}).`);
    } catch {
      setWorldStatus('Save failed — browser storage is full or unavailable. Try Export instead.');
    }
  }, []);

  const handleLoadWorld = useCallback(() => {
    if (sessionRef.current) endExperiment(false);
    const engine = engineRef.current;
    if (!engine) return;
    try {
      const saved = window.localStorage.getItem(SAVE_KEY);
      if (!saved) {
        setWorldStatus('No saved world found in this browser yet.');
        return;
      }
      engine.restoreSnapshot(saved);
      syncFromEngine();
      setWorldStatus(`Loaded saved world (seed “${engine.seed}”).`);
      applyClampedCamera({ ...DEFAULT_CAMERA });
    } catch (error) {
      setWorldStatus(error instanceof Error ? `Load failed: ${error.message}` : 'Load failed: corrupt save.');
    }
  }, [syncFromEngine, applyClampedCamera, endExperiment]);

  const handleExportWorld = useCallback(() => {
    if (sessionRef.current) endExperiment(false);
    const engine = engineRef.current;
    if (!engine) return;
    const blob = new Blob([JSON.stringify(engine.serializeSnapshot())], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `rhizosphere-${engine.seed}-${engine.preset}.json`;
    link.click();
    URL.revokeObjectURL(url);
    setWorldStatus('World exported as a JSON snapshot file.');
  }, []);

  const handleImportWorld = useCallback(
    async (file: File) => {
      if (sessionRef.current) endExperiment(false);
      const engine = engineRef.current;
      if (!engine) return;
      try {
        engine.restoreSnapshot(await file.text());
        syncFromEngine();
        setWorldStatus(`Imported world (seed “${engine.seed}”, preset ${engine.preset}).`);
        applyClampedCamera({ ...DEFAULT_CAMERA });
      } catch (error) {
        setWorldStatus(error instanceof Error ? `Import failed: ${error.message}` : 'Import failed: corrupt file.');
      }
    },
    [syncFromEngine, applyClampedCamera],
  );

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

  /** World under the pointer: B in B view, by half in split view
   * (right half in landscape, bottom half in portrait), else A. */
  const engineForPointer = useCallback((lx: number, stageWidth: number, ly = 0, stageHeight = 0) => {
    const session = sessionRef.current;
    if (!session) return engineRef.current;
    if (experimentViewRef.current === 'b') return session.b;
    if (experimentViewRef.current === 'split') {
      const inB =
        orientationRef.current === 'portrait' ? ly >= stageHeight / 2 : lx >= stageWidth / 2;
      if (inB) return session.b;
    }
    return session.a;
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
      brushEngineRef.current = engineForPointer(coords.lx, coords.w, coords.ly, coords.h);
      hoverGridRef.current = { x: coords.gx, y: coords.gy };
      panLastRef.current = { x: coords.lx, y: coords.ly };

      // Middle/right button or inspect mode pans inside strictly clamped bounds
      if (e.button === 1 || e.button === 2 || toolRef.current === 'inspect') {
        isPanningRef.current = true;
        if (toolRef.current === 'inspect' && e.button === 0) {
          setProbe((brushEngineRef.current ?? engine).probeAt(coords.gx, coords.gy));
          setProbePos({ x: coords.lx, y: coords.ly });
        }
        return;
      }

      isPanningRef.current = false;
      const target = brushEngineRef.current ?? engine;
      target.applyBrush(toolRef.current, coords.gx, coords.gy, speciesRef.current, true);
      setMetrics(engine.computeMetrics());
    },
    [pointerToGrid, engineForPointer],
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
          const targetZoom = Math.min(18, Math.max(1, pinchStartZoomRef.current * (dist / pinchStartDistRef.current)));
          const { w, h } = stageSizeRef.current;
          const worldBefore = renderer.screenToWorld(midX, midY, w, h, cameraRef.current);
          const nextScale = Math.max(w / WORLD_W, h / WORLD_H) * targetZoom;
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
        const scale = Math.max(w / WORLD_W, h / WORLD_H) * cameraRef.current.zoom;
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
      if (!isPointerDownRef.current) {
        brushEngineRef.current = engineForPointer(coords.lx, coords.w, coords.ly, coords.h);
      }
      setProbePos({ x: coords.lx, y: coords.ly });
      if (toolRef.current === 'inspect') {
        setProbe((brushEngineRef.current ?? engine).probeAt(coords.gx, coords.gy));
      } else {
        setProbe(null);
      }
    },
    [pointerToGrid, applyClampedCamera, engineForPointer],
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

  const portrait = orientation === 'portrait';
  const drawerOffsetRight = 'right-3';

  return (
    <div className="fixed inset-0 flex h-dvh w-screen flex-col overflow-hidden bg-[#0e1210] text-[#eceae2]">
      <header className="pointer-events-auto relative z-40 flex h-12 shrink-0 items-center justify-between gap-4 border-b border-[#242b26]/70 bg-[#0f1311]/72 px-4 backdrop-blur-md">
        {/* Zone 1: Wordmark */}
        <h1 className="font-[family-name:var(--font-display)] text-lg font-medium tracking-tight text-[#eceae2] whitespace-nowrap shrink-0">
          Rhizosphere
        </h1>

        {/* Zone 2: Preset selector links */}
        <nav className={`${portrait ? 'hidden' : 'hidden md:flex'} items-center gap-4 lg:gap-6`} aria-label="Terrain presets">
          {PRESETS.map((p) => {
            const active = preset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => handleSelectPreset(p.id)}
                title={p.summary}
                className={`relative py-1 text-[11px] lg:text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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
            onClick={toggleOrientation}
            aria-pressed={portrait}
            title={portrait ? 'Switch to landscape layout' : 'Switch to portrait layout'}
            aria-label={portrait ? 'Switch to landscape layout' : 'Switch to portrait layout'}
            className="flex items-center gap-1.5 rounded-md border border-[#2c362e] bg-[#161c18]/85 px-2.5 py-1.5 text-xs font-medium text-[#eceae2] transition-colors hover:bg-[#232c25] whitespace-nowrap shrink-0 cursor-pointer"
          >
            {portrait ? (
              <Smartphone className="h-3.5 w-3.5 text-[#88c49c]" />
            ) : (
              <Monitor className="h-3.5 w-3.5 text-[#88c49c]" />
            )}
            <span className="hidden sm:inline">{portrait ? 'Portrait' : 'Landscape'}</span>
          </button>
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
      <div className={`flex min-h-0 flex-1 ${portrait ? 'flex-col' : 'flex-row'}`}>
        <div ref={stageRef} className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
      <canvas
        ref={canvasRef}
        onPointerMove={handlePointerMove}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        onDoubleClick={handleDoubleClick}
        onContextMenu={(e) => e.preventDefault()}
        className={`absolute inset-0 block h-full w-full touch-none select-none ${
          tool === 'inspect' ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
        }`}
        aria-label="Full-screen interactive soil, rainfall, mycelium, and botanical simulation canvas"
      />
      {/* Mobile Preset Strip (below md) */}
      <div className={`pointer-events-auto absolute top-2 left-2.5 right-2.5 z-20 ${portrait ? 'flex' : 'flex md:hidden'} items-center gap-1 overflow-x-auto pb-0.5`}>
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

      {/* Experiment world labels + split divider */}
      {experimentActive && experimentView === 'split' && (
        <>
          <div className={`pointer-events-none absolute z-10 bg-[#eceae2]/35 ${portrait ? 'left-0 right-0 top-1/2 h-px' : 'top-0 bottom-0 left-1/2 w-px'}`} aria-hidden="true" />
          <div className="pointer-events-none absolute top-12 left-3 z-20 rounded border border-[#52a675]/60 bg-[#101412]/80 px-2 py-0.5 font-mono text-[10px] text-[#95cf9f] backdrop-blur-sm">
            A · control
          </div>
          <div className={`pointer-events-none absolute z-20 rounded border border-[#e0a458]/60 bg-[#101412]/80 px-2 py-0.5 font-mono text-[10px] text-[#e0a458] backdrop-blur-sm ${portrait ? 'left-3 top-[calc(50%+8px)]' : 'right-3 top-12'}`}>
            B · treatment
          </div>
        </>
      )}
      {experimentActive && experimentView !== 'split' && (
        <div
          className={`pointer-events-none absolute top-12 left-3 z-20 rounded border bg-[#101412]/80 px-2 py-0.5 font-mono text-[10px] backdrop-blur-sm ${
            experimentView === 'a'
              ? 'border-[#52a675]/60 text-[#95cf9f]'
              : 'border-[#e0a458]/60 text-[#e0a458]'
          }`}
        >
          {experimentView === 'a' ? 'A · control' : 'B · treatment'}
        </div>
      )}

      {/* Bottom-left View Layer Switcher */}
      <div className="pointer-events-auto absolute bottom-3 left-3 z-20 flex max-w-[calc(100%-24px)] items-center gap-0.5 overflow-x-auto rounded-md border border-[#2a332c]/90 bg-[#101412]/80 p-0.5 backdrop-blur-md">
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
        className={`pointer-events-auto absolute bottom-3 z-20 hidden sm:flex items-center gap-2 ${drawerOffsetRight}`}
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

      {/* Quiet Crosshair Soil Probe Tooltip */}
      {showProbeCard && probe && probePos && (
        <div
          className="pointer-events-none absolute z-20 w-[196px] rounded-md border border-[#2e3830] bg-[#101512]/90 px-3 py-2 text-[11px] backdrop-blur-md"
          style={{
            left: Math.min(Math.max(12, probePos.x + 14), Math.max(12, stageSizeRef.current.w - 212)),
            top: Math.min(Math.max(12, probePos.y - 12), Math.max(12, stageSizeRef.current.h - 178)),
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
            <span className="text-[#8e978e]">Nitrogen</span>
            <span className="text-right font-mono tabular-nums text-[#8ecf96]">{probe.nitrogen}%</span>
            <span className="text-[#8e978e]">Phosphorus</span>
            <span className="text-right font-mono tabular-nums text-[#e0a8d8]">{probe.phosphorus}%</span>
            <span className="text-[#8e978e]">Mycelium</span>
            <span className="text-right font-mono tabular-nums text-[#e6d7ae]">{probe.mycelium}%</span>
            <span className="text-[#8e978e]">pH</span>
            <span className="text-right font-mono tabular-nums text-[#d8cf9c]">{probe.ph.toFixed(1)}</span>
            <span className="text-[#8e978e]">Oxygen</span>
            <span className="text-right font-mono tabular-nums text-[#94d4c6]">{probe.oxygen}%</span>
            <span className="text-[#8e978e]">Light</span>
            <span className="text-right font-mono tabular-nums text-[#f2d06b]">{probe.light}%</span>
            <span className="text-[#8e978e]">Compaction</span>
            <span className="text-right font-mono tabular-nums text-[#c5c4bc]">{probe.compaction}%</span>
            <span className="text-[#8e978e]">Burrow</span>
            <span className="text-right font-mono tabular-nums text-[#b8a28a]">{probe.burrow}%</span>
          </div>
        </div>
      )}
        </div>
      <ControlPanel
        orientation={orientation}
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
        seed={seed}
        onApplySeed={handleApplySeed}
        onRandomSeed={handleRandomSeed}
        onCopyShareLink={handleCopyShareLink}
        onSaveWorld={handleSaveWorld}
        onLoadWorld={handleLoadWorld}
        onExportWorld={handleExportWorld}
        onImportWorld={handleImportWorld}
        worldStatus={worldStatus}
        perfMs={perfMs}
        metrics={metrics}
        experimentSection={
          <ExperimentPanel
            active={experimentActive}
            view={experimentView}
            onViewChange={setExperimentView}
            onFork={handleForkExperiment}
            onRefork={handleReforkExperiment}
            onExit={endExperiment}
            paramsA={params}
            paramsB={paramsB}
            treatmentKey={treatmentKey}
            onTreatmentKeyChange={setTreatmentKey}
            onTreatmentValueChange={handleTreatmentValue}
            onResetTreatment={handleResetTreatment}
            samples={sessionRef.current?.samples ?? []}
            historyVersion={historyVersion}
            elapsed={experimentElapsed}
            onExportCsv={handleExportExperimentCsv}
          />
        }
      />
      </div>
    </div>
  );
}
