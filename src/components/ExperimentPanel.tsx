import { Download, FlaskConical, GitFork, RotateCcw, X } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import {
  diffRows,
  EXPERIMENT_METRICS,
  ExperimentSample,
  TreatmentParamKey,
} from '../simulation/experiment';
import { SimParams } from '../simulation/types';
import { ALL_SLIDERS, ParamKey, sliderDefFor } from './paramDefs';

export type ExperimentView = 'split' | 'a' | 'b';

export interface ExperimentPanelProps {
  active: boolean;
  view: ExperimentView;
  onViewChange: (view: ExperimentView) => void;
  onFork: () => void;
  onRefork: () => void;
  /** Exit experiment mode; adopt=true keeps world B as the main world. */
  onExit: (adopt: boolean) => void;
  /** World A (control) parameters — the main drawer sliders edit these. */
  paramsA: SimParams;
  /** World B (treatment) parameters. */
  paramsB: SimParams | null;
  treatmentKey: ParamKey;
  onTreatmentKeyChange: (key: ParamKey) => void;
  onTreatmentValueChange: (key: TreatmentParamKey, value: number) => void;
  onResetTreatment: () => void;
  samples: ExperimentSample[];
  /** Bumped whenever a new sample is recorded, to re-render charts. */
  historyVersion: number;
  elapsed: number;
  onExportCsv: () => void;
}

const QUICK_TREATMENTS: Array<{ key: ParamKey; label: string; value: (a: number) => number }> = [
  { key: 'rainfall', label: 'No rain', value: () => 0 },
  { key: 'rainfall', label: 'Deluge', value: () => 100 },
  { key: 'sunlight', label: 'Dark', value: () => 0 },
  { key: 'temperature', label: 'Heatwave', value: () => 100 },
  { key: 'erosionStrength', label: 'Severe erosion', value: () => 100 },
  { key: 'decompositionRate', label: 'No decomposition', value: () => 0 },
];

function formatValue(value: number, digits: number): string {
  if (Math.abs(value) >= 10000) return `${(value / 1000).toFixed(1)}k`;
  return value.toFixed(digits);
}

/** Overlaid A/B line chart as inline SVG; no chart dependency. */
function MetricChart({
  samples,
  metricKey,
  digits,
  historyVersion,
}: {
  samples: ExperimentSample[];
  metricKey: string;
  digits: number;
  historyVersion: number;
}) {
  const width = 268;
  const height = 84;
  const pad = 4;
  const { pointsA, pointsB, min, max } = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of samples) {
      lo = Math.min(lo, s.a[metricKey] ?? 0, s.b[metricKey] ?? 0);
      hi = Math.max(hi, s.a[metricKey] ?? 0, s.b[metricKey] ?? 0);
    }
    if (!Number.isFinite(lo)) {
      lo = 0;
      hi = 1;
    }
    if (hi - lo < 1e-9) {
      hi = lo + 1;
    }
    const t0 = samples.length ? samples[0].t : 0;
    const t1 = samples.length ? samples[samples.length - 1].t : 1;
    const span = Math.max(1e-9, t1 - t0);
    const project = (world: 'a' | 'b') =>
      samples
        .map((s) => {
          const x = pad + ((s.t - t0) / span) * (width - pad * 2);
          const y = height - pad - (((s[world][metricKey] ?? 0) - lo) / (hi - lo)) * (height - pad * 2);
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(' ');
    return { pointsA: project('a'), pointsB: project('b'), min: lo, max: hi };
    // historyVersion: samples is a mutated ring buffer, identity is stable.
  }, [samples, metricKey, historyVersion]);

  if (samples.length < 2) {
    return (
      <p className="py-3 text-center text-[11px] text-[#727c73]">
        Recording history — chart appears after a few sim-seconds.
      </p>
    );
  }
  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full rounded-md border border-[#242b26] bg-[#0e1210]/80"
        role="img"
        aria-label="Experiment metric history chart, control versus treatment"
      >
        <polyline points={pointsA} fill="none" stroke="#64b585" strokeWidth="1.6" />
        <polyline points={pointsB} fill="none" stroke="#e0a458" strokeWidth="1.6" />
      </svg>
      <div className="mt-1 flex items-center justify-between font-mono text-[10px] tabular-nums text-[#7f897f]">
        <span>
          <span className="text-[#64b585]">— A control</span>{' '}
          <span className="text-[#e0a458]">— B treatment</span>
        </span>
        <span>
          {formatValue(min, digits)} … {formatValue(max, digits)}
        </span>
      </div>
    </div>
  );
}

export function ExperimentPanel({
  active,
  view,
  onViewChange,
  onFork,
  onRefork,
  onExit,
  paramsA,
  paramsB,
  treatmentKey,
  onTreatmentKeyChange,
  onTreatmentValueChange,
  onResetTreatment,
  samples,
  historyVersion,
  elapsed,
  onExportCsv,
}: ExperimentPanelProps) {
  const [chartMetric, setChartMetric] = useState('biomass');
  const def = sliderDefFor(treatmentKey);
  const latest = samples.length ? samples[samples.length - 1] : null;
  const rows = useMemo(() => (latest ? diffRows(latest) : []), [latest]);
  const chartDef = EXPERIMENT_METRICS.find((m) => m.key === chartMetric) ?? EXPERIMENT_METRICS[0];
  const diffCount = paramsB
    ? ALL_SLIDERS.filter((s) => paramsA[s.key] !== paramsB[s.key]).length
    : 0;

  return (
    <section className="border-b border-[#242b26]/80 px-4 py-3" aria-label="Experiment mode">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="flex items-center gap-1.5 text-xs font-medium text-[#9aa39a]">
          <FlaskConical className="h-3.5 w-3.5 text-[#88c49c]" />
          Experiment
        </h2>
        {active && (
          <span className="font-mono text-[10px] tabular-nums text-[#7f897f]">
            {elapsed.toFixed(0)} sim-s since fork · {samples.length} samples
          </span>
        )}
      </div>

      {!active && (
        <>
          <p className="mb-2 text-[11px] leading-relaxed text-[#8d968a]">
            Fork this world into A (control) and B (treatment) from identical state, change
            parameters for B only, and watch both run in lockstep with charted history.
          </p>
          <button
            type="button"
            onClick={onFork}
            className="flex w-full items-center justify-center gap-1.5 rounded-md bg-[#243128] px-3 py-1.5 text-xs font-medium text-[#eceae2] transition-colors hover:bg-[#2c3b30] cursor-pointer"
          >
            <GitFork className="h-3.5 w-3.5 text-[#88c49c]" />
            Fork experiment
          </button>
        </>
      )}

      {active && paramsB && (
        <div className="space-y-2.5">
          {/* View switch */}
          <div className="flex items-center gap-0.5 rounded-md border border-[#242b26] bg-[#0e1210]/80 p-0.5" role="group" aria-label="Experiment view">
            {(
              [
                ['split', 'Split A|B'],
                ['a', 'A control'],
                ['b', 'B treatment'],
              ] as Array<[ExperimentView, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => onViewChange(id)}
                aria-pressed={view === id}
                className={`flex-1 rounded px-2 py-1 text-[11px] transition-colors whitespace-nowrap cursor-pointer ${
                  view === id ? 'bg-[#273129] text-[#eceae2]' : 'text-[#899289] hover:text-[#d0cfc6]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Treatment picker: any of the 30 parameters, B only */}
          <label className="block text-[11px] text-[#a7b0a6]">
            Treatment parameter (world B only)
            <select
              value={treatmentKey}
              onChange={(e) => onTreatmentKeyChange(e.target.value as ParamKey)}
              aria-label="Treatment parameter"
              className="mt-1 w-full rounded-md border border-[#2c362e] bg-[#0e1210]/80 px-2 py-1.5 text-[11px] text-[#eceae2] outline-none focus:border-[#52a675]/70"
            >
              {ALL_SLIDERS.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                  {paramsA[s.key] !== paramsB[s.key] ? ' •' : ''}
                </option>
              ))}
            </select>
          </label>
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#c5c4bc]">
                B {def.label}
                <span className="text-[#7f897f]"> · A is {def.format(paramsA[treatmentKey])}</span>
              </span>
              <span className="font-mono tabular-nums text-[#e0a458]">
                {def.format(paramsB[treatmentKey])}
              </span>
            </div>
            <input
              type="range"
              min={def.min}
              max={def.max}
              value={paramsB[treatmentKey]}
              onChange={(e) => onTreatmentValueChange(treatmentKey, Number(e.target.value))}
              className="specimen-slider"
              aria-label={`Treatment ${def.label} for world B`}
            />
          </div>
          <div className="flex flex-wrap gap-1">
            {QUICK_TREATMENTS.map((q) => (
              <button
                key={q.label}
                type="button"
                onClick={() => {
                  onTreatmentKeyChange(q.key);
                  onTreatmentValueChange(q.key, q.value(paramsA[q.key]));
                }}
                className="rounded bg-[#181e1a]/90 px-2 py-1 text-[10px] text-[#c5c4bc] transition-colors hover:bg-[#202722] hover:text-[#e2e0d7] cursor-pointer"
              >
                {q.label}
              </button>
            ))}
          </div>
          <p className="text-[10px] leading-relaxed text-[#727c73]">
            {diffCount === 0
              ? 'B currently matches A exactly — set a treatment to diverge.'
              : `Treatment: ${diffCount} parameter${diffCount === 1 ? '' : 's'} differ${diffCount === 1 ? 's' : ''} from A (marked •).`}{' '}
            Main sliders edit A; pause/speed/step apply to both. Brushes apply to the world where
            the drag starts (left half A, right half B in split view).
          </p>
          {diffCount > 0 && (
            <button
              type="button"
              onClick={onResetTreatment}
              className="flex items-center gap-1 rounded bg-[#181e1a]/90 px-2 py-1 text-[10px] text-[#c5c4bc] transition-colors hover:bg-[#202722] hover:text-[#e2e0d7] cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" /> Reset B parameters to A
            </button>
          )}

          {/* Chart */}
          <label className="block text-[11px] text-[#a7b0a6]">
            Chart metric
            <select
              value={chartMetric}
              onChange={(e) => setChartMetric(e.target.value)}
              aria-label="Chart metric"
              className="mt-1 w-full rounded-md border border-[#2c362e] bg-[#0e1210]/80 px-2 py-1.5 text-[11px] text-[#eceae2] outline-none focus:border-[#52a675]/70"
            >
              {EXPERIMENT_METRICS.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <MetricChart samples={samples} metricKey={chartMetric} digits={chartDef.digits} historyVersion={historyVersion} />

          {/* Diff table */}
          {latest && (
            <div className="overflow-hidden rounded-md border border-[#242b26]">
              <table className="w-full text-[10px]" aria-label="Control versus treatment differences">
                <thead>
                  <tr className="bg-[#141a16] text-left text-[#8e978e]">
                    <th className="px-2 py-1 font-medium">Metric</th>
                    <th className="px-1 py-1 text-right font-medium text-[#64b585]">A</th>
                    <th className="px-1 py-1 text-right font-medium text-[#e0a458]">B</th>
                    <th className="px-2 py-1 text-right font-medium">Δ%</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.key} className="border-t border-[#1d241f]">
                      <td className="px-2 py-0.5 text-[#a7b0a6]">{row.label}</td>
                      <td className="px-1 py-0.5 text-right font-mono tabular-nums text-[#c5c4bc]">
                        {formatValue(row.a, row.digits)}
                      </td>
                      <td className="px-1 py-0.5 text-right font-mono tabular-nums text-[#eceae2]">
                        {formatValue(row.b, row.digits)}
                      </td>
                      <td
                        className={`px-2 py-0.5 text-right font-mono tabular-nums ${
                          row.deltaPct === null || Math.abs(row.deltaPct) < 0.05
                            ? 'text-[#7c857c]'
                            : row.deltaPct > 0
                              ? 'text-[#8ecf96]'
                              : 'text-[#e0a458]'
                        }`}
                      >
                        {row.deltaPct === null
                          ? '—'
                          : `${row.deltaPct >= 0 ? '+' : ''}${row.deltaPct.toFixed(1)}%`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="border-t border-[#1d241f] px-2 py-1 text-[10px] text-[#727c73]">
                Phase A {latest.phaseA} · B {latest.phaseB}
              </p>
            </div>
          )}

          {/* Actions */}
          <div className="grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={onExportCsv}
              className="flex items-center justify-center gap-1 rounded-md bg-[#181e1a]/90 px-2 py-1.5 text-[11px] text-[#c5c4bc] transition-colors hover:bg-[#202722] hover:text-[#e2e0d7] cursor-pointer"
            >
              <Download className="h-3 w-3" /> Export CSV
            </button>
            <button
              type="button"
              onClick={onRefork}
              className="flex items-center justify-center gap-1 rounded-md bg-[#181e1a]/90 px-2 py-1.5 text-[11px] text-[#c5c4bc] transition-colors hover:bg-[#202722] hover:text-[#e2e0d7] cursor-pointer"
            >
              <GitFork className="h-3 w-3" /> Re-fork from A
            </button>
            <button
              type="button"
              onClick={() => onExit(true)}
              className="rounded-md bg-[#243128] px-2 py-1.5 text-[11px] font-medium text-[#eceae2] transition-colors hover:bg-[#2c3b30] cursor-pointer"
            >
              Adopt B as world
            </button>
            <button
              type="button"
              onClick={() => onExit(false)}
              className="flex items-center justify-center gap-1 rounded-md bg-[#181e1a]/90 px-2 py-1.5 text-[11px] text-[#c5c4bc] transition-colors hover:bg-[#202722] hover:text-[#e2e0d7] cursor-pointer"
            >
              <X className="h-3 w-3" /> Exit, keep A
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
