/**
 * Experiment mode core: fork a world into control (A) and treatment (B),
 * run both in lockstep, sample their histories, diff them, export CSV,
 * and run headless parameter sweeps. Framework-free so the UI, the sweep
 * script and tests all share one implementation.
 *
 * Forking uses TerrariumEngine.clone() (exact deep copy, no snapshot
 * quantisation), so A and B start bit-identical and stay identical while
 * their parameters match — any divergence is caused by the treatment.
 */
import { TerrariumEngine } from './engine';
import { DEFAULT_PARAMS, PresetId, SimMetrics, SimParams } from './types';

/** Parameters that can be a treatment (everything except playback speed). */
export type TreatmentParamKey = Exclude<keyof SimParams, 'timeScale'>;

export const TREATMENT_PARAM_KEYS = (Object.keys(DEFAULT_PARAMS) as Array<keyof SimParams>).filter(
  (key): key is TreatmentParamKey => key !== 'timeScale',
);

/** Valid range for a parameter, matching the drawer sliders / URL clamping. */
export function paramRange(key: keyof SimParams): { min: number; max: number } {
  if (key === 'timeScale') return { min: 0, max: 8 };
  if (key === 'wind') return { min: -100, max: 100 };
  if (key === 'targetPh') return { min: 40, max: 85 };
  return { min: 0, max: 100 };
}

export function clampParamValue(key: keyof SimParams, value: number): number {
  const { min, max } = paramRange(key);
  return Math.min(max, Math.max(min, value));
}

/** Shannon diversity (nats) over plant species counts. */
export function shannonDiversity(speciesCounts: Record<string, number>): number {
  let total = 0;
  for (const count of Object.values(speciesCounts)) total += count;
  if (total <= 0) return 0;
  let h = 0;
  for (const count of Object.values(speciesCounts)) {
    if (count <= 0) continue;
    const p = count / total;
    h -= p * Math.log(p);
  }
  return h;
}

export function faunaTotal(m: SimMetrics): number {
  let total =
    m.wormCount +
    m.flatwormCount +
    m.springtailCount +
    m.slugCount +
    m.snailCount +
    m.frogCount +
    m.robinCount +
    m.pondCount +
    m.pollinatorCount;
  for (const count of Object.values(m.arthropodCounts)) total += count;
  for (const count of Object.values(m.mammalCounts)) total += count;
  return total;
}

function maxClosureRelative(m: SimMetrics): number {
  return Math.max(
    m.budgets.water.closureRelative,
    m.budgets.carbon.closureRelative,
    m.budgets.nitrogen.closureRelative,
    m.budgets.phosphorus.closureRelative,
    m.budgets.biomass.closureRelative,
  );
}

export interface ExperimentMetricDef {
  key: string;
  label: string;
  /** Decimal places for display/CSV. */
  digits: number;
  extract: (m: SimMetrics) => number;
}

/** Metrics sampled into experiment history, charted and exported. */
export const EXPERIMENT_METRICS: ExperimentMetricDef[] = [
  { key: 'plants', label: 'Plants', digits: 0, extract: (m) => m.plantCount },
  { key: 'trees', label: 'Trees', digits: 0, extract: (m) => m.treeCount },
  { key: 'biomass', label: 'Biomass', digits: 1, extract: (m) => m.totalBiomass },
  { key: 'diversity', label: 'Diversity (Shannon)', digits: 3, extract: (m) => shannonDiversity(m.speciesCounts) },
  { key: 'health', label: 'Plant health', digits: 3, extract: (m) => m.avgPlantHealth },
  { key: 'deaths', label: 'Plant deaths', digits: 0, extract: (m) => m.plantDeaths },
  { key: 'hyphae', label: 'Hyphae', digits: 0, extract: (m) => m.hyphaCount },
  { key: 'mycoLinks', label: 'Mycorrhizal links', digits: 0, extract: (m) => m.mycorrhizalLinks },
  { key: 'mushrooms', label: 'Mushrooms', digits: 0, extract: (m) => m.mushroomCount },
  { key: 'genets', label: 'Fungal genets', digits: 0, extract: (m) => m.genetCount },
  { key: 'spores', label: 'Fungal spores', digits: 0, extract: (m) => m.sporeCount },
  { key: 'groundLight', label: 'Ground light (frac.)', digits: 3, extract: (m) => m.avgGroundLight },
  { key: 'fungalBiomass', label: 'Fungal biomass', digits: 2, extract: (m) => m.fungalBiomass },
  { key: 'fungalReserve', label: 'Fungal reserve C', digits: 2, extract: (m) => m.fungalReserve },
  { key: 'fungalTradeCarbon', label: 'Plant C paid to fungi', digits: 2, extract: (m) => m.budgetFluxes['carbon.fungalTrade'] ?? 0 },
  { key: 'fungalNitrogenDelivered', label: 'Fungal N delivered', digits: 2, extract: (m) => m.budgetFluxes['nitrogen.fungalDelivery'] ?? 0 },
  { key: 'fungalPhosphorusDelivered', label: 'Fungal P delivered', digits: 2, extract: (m) => m.budgetFluxes['phosphorus.fungalDelivery'] ?? 0 },
  { key: 'worms', label: 'Worms', digits: 0, extract: (m) => m.wormCount },
  { key: 'fauna', label: 'Fauna total', digits: 0, extract: faunaTotal },
  { key: 'moisture', label: 'Soil moisture %', digits: 1, extract: (m) => m.avgMoisture },
  { key: 'surfaceWater', label: 'Surface water', digits: 1, extract: (m) => m.surfaceWaterVol },
  { key: 'organic', label: 'Humus %', digits: 1, extract: (m) => m.avgOrganic },
  { key: 'nitrogen', label: 'Nitrogen %', digits: 1, extract: (m) => m.avgNitrogen },
  { key: 'phosphorus', label: 'Phosphorus %', digits: 1, extract: (m) => m.avgPhosphorus },
  { key: 'avgPh', label: 'Avg soil pH', digits: 2, extract: (m) => m.avgPh },
  { key: 'nitrogenLimited', label: 'N-limited plants', digits: 0, extract: (m) => m.nitrogenLimitedPlants },
  { key: 'phosphorusLimited', label: 'P-limited plants', digits: 0, extract: (m) => m.phosphorusLimitedPlants },
  { key: 'waterStorage', label: 'Water storage', digits: 1, extract: (m) => m.budgets.water.storage },
  { key: 'carbonStorage', label: 'Carbon storage', digits: 1, extract: (m) => m.budgets.carbon.storage },
  { key: 'nitrogenStorage', label: 'Nitrogen storage', digits: 1, extract: (m) => m.budgets.nitrogen.storage },
  { key: 'phosphorusStorage', label: 'Phosphorus storage', digits: 1, extract: (m) => m.budgets.phosphorus.storage },
  { key: 'closure', label: 'Budget closure (rel.)', digits: 6, extract: maxClosureRelative },
  { key: 'sediment', label: 'Sediment Δ cm', digits: 1, extract: (m) => m.sedimentAccrued },
  { key: 'floodDepth', label: 'Flood depth', digits: 2, extract: (m) => m.floodDepth },
];

export const EXPERIMENT_METRIC_KEYS = EXPERIMENT_METRICS.map((d) => d.key);

export type MetricValues = Record<string, number>;

export function extractMetricValues(m: SimMetrics): MetricValues {
  const values: MetricValues = {};
  for (const def of EXPERIMENT_METRICS) values[def.key] = def.extract(m);
  return values;
}

export interface ExperimentSample {
  /** Absolute sim time (seconds) shared by both worlds. */
  t: number;
  a: MetricValues;
  b: MetricValues;
  phaseA: string;
  phaseB: string;
}

export interface ExperimentOptions {
  /** Sim-seconds between history samples. */
  sampleInterval?: number;
  /** Maximum retained samples (oldest dropped). */
  capacity?: number;
}

/**
 * A forked pair of worlds. A is the caller's engine (control, identity
 * preserved so exiting experiment mode continues the original world);
 * B is an exact clone (treatment). Both advance with the same rawDt and
 * timeScale, so they stay in lockstep.
 */
export class ExperimentSession {
  readonly a: TerrariumEngine;
  readonly b: TerrariumEngine;
  readonly forkTime: number;
  readonly samples: ExperimentSample[] = [];
  private readonly sampleInterval: number;
  private readonly capacity: number;
  private lastSampleTime: number;

  constructor(control: TerrariumEngine, options: ExperimentOptions = {}) {
    this.a = control;
    this.b = control.clone();
    this.forkTime = control.simTime;
    this.sampleInterval = options.sampleInterval ?? 1;
    this.capacity = options.capacity ?? 1800;
    this.lastSampleTime = control.simTime;
    this.recordSample();
  }

  /** Sim-seconds since the fork. */
  get elapsed(): number {
    return this.a.simTime - this.forkTime;
  }

  /** Apply a treatment value to world B only. */
  setTreatment(key: TreatmentParamKey, value: number): void {
    this.b.params[key] = clampParamValue(key, value);
  }

  /** Parameters where B currently differs from A (the active treatment). */
  treatmentDiffs(): Array<{ key: TreatmentParamKey; a: number; b: number }> {
    const diffs: Array<{ key: TreatmentParamKey; a: number; b: number }> = [];
    for (const key of TREATMENT_PARAM_KEYS) {
      if (this.a.params[key] !== this.b.params[key]) {
        diffs.push({ key, a: this.a.params[key], b: this.b.params[key] });
      }
    }
    return diffs;
  }

  /** Copy A's parameters onto B, clearing the treatment. */
  resetTreatment(): void {
    const timeScale = this.b.params.timeScale;
    this.b.params = { ...this.a.params, timeScale };
  }

  /** Playback speed is shared: pause/1×/3×/8× applies to both worlds. */
  setTimeScale(timeScale: number): void {
    this.a.params.timeScale = timeScale;
    this.b.params.timeScale = timeScale;
  }

  /** Advance both worlds by one rendered frame's worth of real time. */
  step(rawDt: number): void {
    this.b.params.timeScale = this.a.params.timeScale;
    this.a.step(rawDt);
    this.b.step(rawDt);
    this.maybeSample();
  }

  /** Advance both worlds by exactly `count` fixed steps (tests/headless). */
  advanceFixedSteps(count: number): void {
    // Sample at the same cadence as live stepping so headless histories
    // match what the UI would record.
    const stepsPerSample = Math.max(1, Math.round(this.sampleInterval * 60));
    let remaining = Math.max(0, Math.floor(count));
    while (remaining > 0) {
      const chunk = Math.min(stepsPerSample, remaining);
      this.a.advanceFixedSteps(chunk);
      this.b.advanceFixedSteps(chunk);
      remaining -= chunk;
      this.maybeSample(true);
    }
  }

  /** Step-once (3 fixed steps) on both worlds, even when paused. */
  stepOnce(): void {
    this.a.stepOnce();
    this.b.stepOnce();
    this.maybeSample(true);
  }

  private maybeSample(force = false): void {
    if (!force && this.a.simTime - this.lastSampleTime < this.sampleInterval - 1e-9) return;
    if (this.a.simTime <= this.lastSampleTime && this.samples.length > 0) return;
    this.recordSample();
  }

  private recordSample(): void {
    const metricsA = this.a.computeMetrics();
    const metricsB = this.b.computeMetrics();
    this.samples.push({
      t: this.a.simTime,
      a: extractMetricValues(metricsA),
      b: extractMetricValues(metricsB),
      phaseA: metricsA.ecosystemPhase,
      phaseB: metricsB.ecosystemPhase,
    });
    if (this.samples.length > this.capacity) {
      this.samples.splice(0, this.samples.length - this.capacity);
    }
    this.lastSampleTime = this.a.simTime;
  }

  /** Latest sample, or null before the first (never null in practice). */
  latest(): ExperimentSample | null {
    return this.samples.length ? this.samples[this.samples.length - 1] : null;
  }
}

export interface DiffRow {
  key: string;
  label: string;
  digits: number;
  a: number;
  b: number;
  delta: number;
  /** Percentage change B vs A; null when A is (near) zero. */
  deltaPct: number | null;
}

export function diffRows(sample: ExperimentSample): DiffRow[] {
  return EXPERIMENT_METRICS.map((def) => {
    const a = sample.a[def.key] ?? 0;
    const b = sample.b[def.key] ?? 0;
    const delta = b - a;
    return {
      key: def.key,
      label: def.label,
      digits: def.digits,
      a,
      b,
      delta,
      deltaPct: Math.abs(a) > 1e-9 ? (delta / Math.abs(a)) * 100 : null,
    };
  });
}

function formatNumber(value: number, digits: number): string {
  if (!Number.isFinite(value)) return '';
  return value.toFixed(digits);
}

/**
 * Tidy CSV of the recorded history: one row per world per sample, with
 * treatment/preset/seed context columns so files are self-describing.
 * Deterministic for a given run (fixed formatting, no timestamps).
 */
export function experimentCsv(
  samples: ExperimentSample[],
  meta: { preset: string; seed: string; forkTime: number; treatment: string },
): string {
  const header = [
    't_sim_s',
    'elapsed_s',
    'world',
    'preset',
    'seed',
    'treatment',
    'ecosystem_phase',
    ...EXPERIMENT_METRIC_KEYS,
  ].join(',');
  const lines = [header];
  for (const sample of samples) {
    for (const world of ['A_control', 'B_treatment'] as const) {
      const values = world === 'A_control' ? sample.a : sample.b;
      const phase = world === 'A_control' ? sample.phaseA : sample.phaseB;
      const cells = [
        sample.t.toFixed(3),
        (sample.t - meta.forkTime).toFixed(3),
        world,
        meta.preset,
        meta.seed,
        meta.treatment,
        phase,
        ...EXPERIMENT_METRICS.map((def) => formatNumber(values[def.key] ?? 0, def.digits)),
      ];
      lines.push(cells.map(csvCell).join(','));
    }
  }
  return lines.join('\n') + '\n';
}

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Human-readable treatment summary, e.g. "rainfall 44->100". */
export function treatmentSummary(session: ExperimentSession): string {
  const diffs = session.treatmentDiffs();
  if (diffs.length === 0) return 'none (identical parameters)';
  return diffs.map((d) => `${d.key} ${d.a}->${d.b}`).join('; ');
}

// ---------------------------------------------------------------------------
// Headless parameter sweep
// ---------------------------------------------------------------------------

export interface SweepOptions {
  preset: PresetId;
  param: TreatmentParamKey;
  values: number[];
  seeds: string[];
  steps: number;
}

export interface SweepRow {
  preset: PresetId;
  seed: string;
  param: TreatmentParamKey;
  value: number;
  steps: number;
  simTime: number;
  ecosystemPhase: string;
  metrics: MetricValues;
}

/**
 * Run one parameter across values × seeds for a preset, from fresh seeded
 * worlds, and summarise final metrics per run. Pure/headless: the sweep
 * script is a thin CLI over this.
 */
export function runSweep(options: SweepOptions): SweepRow[] {
  const rows: SweepRow[] = [];
  for (const value of options.values) {
    for (const seed of options.seeds) {
      const engine = new TerrariumEngine(options.preset, seed);
      engine.params[options.param] = clampParamValue(options.param, value);
      engine.advanceFixedSteps(options.steps);
      const metrics = engine.computeMetrics();
      rows.push({
        preset: options.preset,
        seed,
        param: options.param,
        value: clampParamValue(options.param, value),
        steps: options.steps,
        simTime: engine.simTime,
        ecosystemPhase: metrics.ecosystemPhase,
        metrics: extractMetricValues(metrics),
      });
    }
  }
  return rows;
}

export function sweepCsv(rows: SweepRow[]): string {
  const header = [
    'preset',
    'seed',
    'param',
    'value',
    'steps',
    'sim_time_s',
    'ecosystem_phase',
    ...EXPERIMENT_METRIC_KEYS,
  ].join(',');
  const lines = [header];
  for (const row of rows) {
    const cells = [
      row.preset,
      row.seed,
      row.param,
      String(row.value),
      String(row.steps),
      row.simTime.toFixed(3),
      row.ecosystemPhase,
      ...EXPERIMENT_METRICS.map((def) => formatNumber(row.metrics[def.key] ?? 0, def.digits)),
    ];
    lines.push(cells.map(csvCell).join(','));
  }
  return lines.join('\n') + '\n';
}
