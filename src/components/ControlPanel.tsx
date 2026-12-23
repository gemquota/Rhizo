import {
  Bug,
  ChevronDown,
  CloudRain,
  Droplets,
  Eye,
  Leaf,
  Mountain,
  Pause,
  Play,
  Shovel,
  Sparkles,
  StepForward,
  Trees,
  X,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import {
  BrushTool,
  FAUNA_CATALOG,
  FaunaBrushId,
  FaunaCategory,
  FloraCategory,
  PlantSpecies,
  SPECIES_CATALOG,
  SimMetrics,
  SimParams,
} from '../simulation/types';
import { SLIDER_GROUPS } from './paramDefs';
import { VERSION_INFO } from '../version';

interface ControlPanelProps {
  /** Layout orientation: side drawer (landscape) or bottom panel (portrait). */
  orientation?: 'portrait' | 'landscape';
  open: boolean;
  onClose: () => void;
  params: SimParams;
  onParamChange: <K extends keyof SimParams>(key: K, value: SimParams[K]) => void;
  onStepOnce: () => void;
  tool: BrushTool;
  onToolChange: (tool: BrushTool) => void;
  species: PlantSpecies;
  onSpeciesChange: (species: PlantSpecies) => void;
  faunaSpecies: FaunaBrushId;
  onFaunaSpeciesChange: (id: FaunaBrushId) => void;
  showRain: boolean;
  onToggleRain: () => void;
  showMycelium: boolean;
  onToggleMycelium: () => void;
  showLabels: boolean;
  onToggleLabels: () => void;
  startEmpty: boolean;
  onToggleStartEmpty: () => void;
  seed: string;
  onApplySeed: (seed: string) => void;
  onRandomSeed: () => void;
  onCopyShareLink: () => void;
  onSaveWorld: () => void;
  onLoadWorld: () => void;
  onExportWorld: () => void;
  onImportWorld: (file: File) => void;
  worldStatus: string;
  perfMs: number;
  metrics: SimMetrics;
  /** Experiment-mode section, rendered between World and Field Tools. */
  experimentSection?: React.ReactNode;
}

const TOOLS: Array<{ id: BrushTool; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'inspect', label: 'Inspect', icon: Eye },
  { id: 'rain', label: 'Rain', icon: CloudRain },
  { id: 'water', label: 'Water', icon: Droplets },
  { id: 'sediment', label: 'Sediment', icon: Mountain },
  { id: 'litter', label: 'Litter', icon: Leaf },
  { id: 'plant', label: 'Plant', icon: Trees },
  { id: 'spore', label: 'Spore', icon: Sparkles },
  { id: 'fauna', label: 'Fauna', icon: Bug },
  { id: 'excavate', label: 'Carve', icon: Shovel },
];

const FLORA_CATEGORIES: FloraCategory[] = ['Trees', 'Understory', 'Aquatic', 'Ground'];
const FAUNA_CATEGORIES: FaunaCategory[] = ['Soil', 'Bugs', 'Mammals', 'Predators'];

const SPEEDS = [1, 3, 8];

interface SliderRowProps {
  label: string;
  value: number;
  displayValue: string;
  min: number;
  max: number;
  onChange: (value: number) => void;
}

function SliderRow({ label, value, displayValue, min, max, onChange }: SliderRowProps) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-[#c5c4bc]">{label}</span>
        <span className="font-mono tabular-nums text-[#eceae2]">{displayValue}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="specimen-slider"
        aria-label={label}
      />
    </div>
  );
}

export function ControlPanel({
  orientation = 'landscape',
  open,
  onClose,
  params,
  onParamChange,
  onStepOnce,
  tool,
  onToolChange,
  species,
  onSpeciesChange,
  faunaSpecies,
  onFaunaSpeciesChange,
  showRain,
  onToggleRain,
  showMycelium,
  onToggleMycelium,
  showLabels,
  onToggleLabels,
  startEmpty,
  onToggleStartEmpty,
  seed,
  onApplySeed,
  onRandomSeed,
  onCopyShareLink,
  onSaveWorld,
  onLoadWorld,
  onExportWorld,
  onImportWorld,
  worldStatus,
  perfMs,
  metrics,
  experimentSection,
}: ControlPanelProps) {
  const [seedDraft, setSeedDraft] = useState(seed);
  useEffect(() => setSeedDraft(seed), [seed]);
  const isPaused = params.timeScale === 0;
  const [speciesCat, setSpeciesCat] = useState<FloraCategory>('Trees');
  const [faunaCat, setFaunaCat] = useState<FaunaCategory>('Soil');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    atmosphere: true,
    geology: true,
    chemistry: false,
    mycology: false,
    botany: false,
  });

  const toggleGroup = (id: string) => {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const visibleSpecies = SPECIES_CATALOG.filter((s) => s.category === speciesCat);
  const visibleFauna = FAUNA_CATALOG.filter((f) => f.category === faunaCat);

  return (
    <aside
      className={`z-30 flex shrink-0 flex-col bg-[#101412]/88 backdrop-blur-md transition-all duration-200 ease-out ${
        orientation === 'portrait'
          ? `w-full border-t border-[#273029]/90 ${open ? 'h-[min(44dvh,440px)] pointer-events-auto' : 'h-0 overflow-hidden pointer-events-none'}`
          : `h-full border-l border-[#273029]/90 ${open ? 'w-[min(324px,92vw)] pointer-events-auto' : 'w-0 overflow-hidden pointer-events-none'}`
      }`}
      aria-label="Simulation controls"
      aria-hidden={!open}
    >
      {/* Drawer Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-[#242b26]/80 px-4 py-2.5">
        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#9aa39a]">
          Controls · 30 Parameters
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close controls panel"
          className="flex h-6 w-6 items-center justify-center rounded text-[#8e978e] transition-colors hover:bg-[#1e2520] hover:text-[#eceae2] cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto specimen-scroll">
        {/* Time & Playback */}
        <section className="border-b border-[#242b26]/80 px-4 py-3">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-xs font-medium text-[#9aa39a]">Time</h2>
            <span className="font-mono text-[11px] tabular-nums text-[#b5bdb4]">
              {metrics.season} · Day {metrics.elapsedDays}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onParamChange('timeScale', isPaused ? 1 : 0)}
              className={`flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isPaused
                  ? 'bg-[#52a675] text-[#0c120e] hover:bg-[#62b886]'
                  : 'bg-[#202822] text-[#eceae2] hover:bg-[#2a342c]'
              }`}
            >
              {isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              {isPaused ? 'Resume' : 'Pause'}
            </button>
            <button
              type="button"
              onClick={onStepOnce}
              title="Advance one step"
              aria-label="Advance one step"
              className="flex items-center justify-center rounded-md bg-[#1b211d] px-2 py-1.5 text-[#c5c4bc] transition-colors hover:bg-[#252e27] hover:text-[#eceae2] cursor-pointer"
            >
              <StepForward className="h-3.5 w-3.5" />
            </button>
            <div className="ml-auto flex items-center gap-0.5 rounded-md border border-[#242b26] bg-[#0e1210]/80 p-0.5">
              {SPEEDS.map((spd) => {
                const active = params.timeScale === spd;
                return (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => onParamChange('timeScale', spd)}
                    className={`rounded px-2 py-1 font-mono text-[11px] tabular-nums transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-[#273129] text-[#eceae2]'
                        : 'text-[#899289] hover:text-[#d0cfc6]'
                    }`}
                  >
                    {spd}×
                  </button>
                );
              })}
            </div>
          </div>
          <label className="mt-2.5 flex items-center justify-between border-t border-[#202622]/70 pt-2 text-[11px] text-[#a7b0a6] cursor-pointer select-none">
            <span>Start with empty world</span>
            <input
              type="checkbox"
              checked={startEmpty}
              onChange={onToggleStartEmpty}
              className="h-3.5 w-3.5 accent-[#52a675] cursor-pointer"
            />
          </label>
        </section>

        {/* World: seed, share, save/load */}
        <section className="border-b border-[#242b26]/80 px-4 py-3">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-xs font-medium text-[#9aa39a]">World</h2>
            <span className="font-mono text-[10px] tabular-nums text-[#7f897f]" title="Average fixed-step simulation time">
              step {perfMs.toFixed(2)} ms
            </span>
          </div>
          <label className="block text-[11px] text-[#a7b0a6]">
            Seed
            <span className="mt-1 flex gap-1.5">
              <input
                type="text"
                value={seedDraft}
                onChange={(e) => setSeedDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onApplySeed(seedDraft);
                }}
                maxLength={64}
                aria-label="World seed"
                className="min-w-0 flex-1 rounded-md border border-[#2c362e] bg-[#0e1210]/80 px-2 py-1.5 font-mono text-[11px] text-[#eceae2] outline-none focus:border-[#52a675]/70"
              />
              <button
                type="button"
                onClick={() => onApplySeed(seedDraft)}
                className="shrink-0 rounded-md bg-[#243128] px-2.5 py-1.5 text-[11px] font-medium text-[#eceae2] transition-colors hover:bg-[#2c3b30] cursor-pointer"
              >
                Apply
              </button>
              <button
                type="button"
                onClick={onRandomSeed}
                className="shrink-0 rounded-md bg-[#1b211d] px-2.5 py-1.5 text-[11px] text-[#c5c4bc] transition-colors hover:bg-[#252e27] hover:text-[#eceae2] cursor-pointer"
              >
                Random
              </button>
            </span>
          </label>
          <div className="mt-2 grid grid-cols-3 gap-1">
            <button type="button" onClick={onCopyShareLink} className="rounded-md bg-[#181e1a]/90 px-2 py-1.5 text-[11px] text-[#c5c4bc] transition-colors hover:bg-[#202722] hover:text-[#e2e0d7] cursor-pointer">
              Share link
            </button>
            <button type="button" onClick={onSaveWorld} className="rounded-md bg-[#181e1a]/90 px-2 py-1.5 text-[11px] text-[#c5c4bc] transition-colors hover:bg-[#202722] hover:text-[#e2e0d7] cursor-pointer">
              Save
            </button>
            <button type="button" onClick={onLoadWorld} className="rounded-md bg-[#181e1a]/90 px-2 py-1.5 text-[11px] text-[#c5c4bc] transition-colors hover:bg-[#202722] hover:text-[#e2e0d7] cursor-pointer">
              Load
            </button>
            <button type="button" onClick={onExportWorld} className="rounded-md bg-[#181e1a]/90 px-2 py-1.5 text-[11px] text-[#c5c4bc] transition-colors hover:bg-[#202722] hover:text-[#e2e0d7] cursor-pointer">
              Export
            </button>
            <label className="rounded-md bg-[#181e1a]/90 px-2 py-1.5 text-center text-[11px] text-[#c5c4bc] transition-colors hover:bg-[#202722] hover:text-[#e2e0d7] cursor-pointer">
              Import
              <input
                type="file"
                accept="application/json,.json"
                className="hidden"
                aria-label="Import world snapshot file"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onImportWorld(file);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
          {worldStatus && (
            <p className="mt-2 text-[11px] leading-relaxed text-[#8ecf96]" aria-live="polite">
              {worldStatus}
            </p>
          )}
          <p className="mt-1.5 text-[10px] leading-relaxed text-[#727c73]">
            Same seed + preset + parameters always grows the same world. Share links encode those;
            Save/Export store the full world state.
          </p>
        </section>

        {experimentSection}

        {/* Field Tools */}
        <section className="border-b border-[#242b26]/80 px-4 py-3">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-xs font-medium text-[#9aa39a]">Field Tools</h2>
            <span className="text-[10px] text-[#7f897f]">
              {tool === 'inspect'
                ? 'Drag to pan · hover to probe'
                : tool === 'plant' || tool === 'spore' || tool === 'worm' || tool === 'fauna'
                  ? 'Tap canvas'
                  : 'Hold & drag'}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {TOOLS.map((t) => {
              const Icon = t.icon;
              const active = tool === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onToolChange(t.id)}
                  className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-[#243128] text-[#eceae2] ring-1 ring-[#52a675]/60'
                      : 'bg-[#181e1a]/90 text-[#98a198] hover:bg-[#202722] hover:text-[#e2e0d7]'
                  }`}
                >
                  <Icon className="h-3 w-3 shrink-0" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          {tool === 'plant' && (
            <div className="mt-2.5 border-t border-[#222923] pt-2.5">
              <div className="mb-1.5 flex items-center gap-1">
                {FLORA_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSpeciesCat(cat)}
                    className={`flex-1 rounded py-1 text-[10px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      speciesCat === cat
                        ? 'bg-[#263229] text-[#eceae2]'
                        : 'bg-[#151a17] text-[#838c83] hover:text-[#cfcec6]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-1">
                {visibleSpecies.map((s) => {
                  const active = species === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => onSpeciesChange(s.id)}
                      title={s.clonal ? `${s.label} · clonal colony organism (spreads via runners/rhizomes)` : s.label}
                      className={`flex items-center justify-between rounded px-2 py-1 text-[11px] transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-[#2b3b2f] text-[#eceae2] ring-1 ring-[#64b585]/55'
                          : 'bg-[#181e1a]/85 text-[#98a198] hover:text-[#e2e0d7]'
                      }`}
                    >
                      <span>{s.label}</span>
                      {s.clonal && (
                        <span
                          className="ml-1 font-mono text-[9px] text-[#7ea888]"
                          aria-label="clonal colony"
                        >
                          *
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-[10px] text-[#727c73]">* spreads via underground runners or rhizomes</p>
            </div>
          )}

          {tool === 'fauna' && (
            <div className="mt-2.5 border-t border-[#222923] pt-2.5">
              <div className="mb-1.5 flex items-center gap-1">
                {FAUNA_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setFaunaCat(cat)}
                    className={`flex-1 rounded py-1 text-[10px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      faunaCat === cat
                        ? 'bg-[#263229] text-[#eceae2]'
                        : 'bg-[#151a17] text-[#838c83] hover:text-[#cfcec6]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-1">
                {visibleFauna.map((f) => {
                  const active = faunaSpecies === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => onFaunaSpeciesChange(f.id)}
                      title={f.note}
                      className={`flex items-center justify-between rounded px-2 py-1 text-[11px] transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-[#2f3428] text-[#eceae2] ring-1 ring-[#a8b564]/55'
                          : 'bg-[#181e1a]/85 text-[#98a198] hover:text-[#e2e0d7]'
                      }`}
                    >
                      <span>{f.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Display Toggles */}
        <section className="border-b border-[#242b26]/80 px-4 py-2.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleRain}
              className={`flex-1 rounded py-1.5 text-[11px] transition-colors whitespace-nowrap cursor-pointer ${
                showRain
                  ? 'bg-[#212b28] text-[#bfe3f0]'
                  : 'bg-[#171c18]/80 text-[#7c857c] hover:text-[#c7c6be]'
              }`}
            >
              Raindrops
            </button>
            <button
              type="button"
              onClick={onToggleMycelium}
              className={`flex-1 rounded py-1.5 text-[11px] transition-colors whitespace-nowrap cursor-pointer ${
                showMycelium
                  ? 'bg-[#2b2a20] text-[#ebdcae]'
                  : 'bg-[#171c18]/80 text-[#7c857c] hover:text-[#c7c6be]'
              }`}
            >
              Hyphae
            </button>
            <button
              type="button"
              onClick={onToggleLabels}
              className={`flex-1 rounded py-1.5 text-[11px] transition-colors whitespace-nowrap cursor-pointer ${
                showLabels
                  ? 'bg-[#232924] text-[#eceae2]'
                  : 'bg-[#171c18]/80 text-[#7c857c] hover:text-[#c7c6be]'
              }`}
            >
              Horizons
            </button>
          </div>
        </section>

        {/* 5 Collapsible Accordion Groups (30 Sliders) */}
        <section className="border-b border-[#242b26]/80">
          {SLIDER_GROUPS.map((group) => {
            const isOpen = !!expanded[group.id];
            return (
              <div key={group.id} className="border-b border-[#202622]/70 last:border-b-0">
                <button
                  type="button"
                  onClick={() => toggleGroup(group.id)}
                  className="flex w-full items-center justify-between px-4 py-2.5 text-left transition-colors hover:bg-[#171d19]/70 cursor-pointer"
                  aria-expanded={isOpen}
                >
                  <span className="text-xs font-medium text-[#b5bdb4]">{group.title}</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-[#7f897f] transition-transform duration-150 ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {isOpen && (
                  <div className="space-y-2.5 px-4 pb-3.5 pt-0.5">
                    {group.sliders.map((s) => (
                      <SliderRow
                        key={s.key}
                        label={s.label}
                        value={params[s.key]}
                        displayValue={s.format(params[s.key])}
                        min={s.min}
                        max={s.max}
                        onChange={(v) => onParamChange(s.key, v)}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </section>

        {/* Substrate & Ecology Profile */}
        <section className="space-y-2.5 px-4 py-3.5">
          <div className="flex items-baseline justify-between">
            <h2 className="text-xs font-medium text-[#9aa39a]">Substrate Profile</h2>
            <span className="text-[11px] text-[#74b98d]">{metrics.ecosystemPhase}</span>
          </div>

          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[11px]">
            <div className="flex items-baseline justify-between border-b border-[#1f2621] pb-1">
              <span className="text-[#8e978e]">Moisture</span>
              <span className="font-mono tabular-nums text-[#9ed0e4]">{metrics.avgMoisture}%</span>
            </div>
            <div className="flex items-baseline justify-between border-b border-[#1f2621] pb-1">
              <span className="text-[#8e978e]">Humus</span>
              <span className="font-mono tabular-nums text-[#cfa878]">{metrics.avgOrganic}%</span>
            </div>
            <div className="flex items-baseline justify-between border-b border-[#1f2621] pb-1">
              <span className="text-[#8e978e]">Nitrogen / P</span>
              <span className="font-mono tabular-nums text-[#8ecf96]">{metrics.avgNitrogen}% / {metrics.avgPhosphorus}%</span>
            </div>
            <div className="flex items-baseline justify-between border-b border-[#1f2621] pb-1">
              <span className="text-[#8e978e]">Avg pH</span>
              <span className="font-mono tabular-nums text-[#d8cf9c]">{metrics.avgPh.toFixed(1)}</span>
            </div>
            <div className="flex items-baseline justify-between border-b border-[#1f2621] pb-1">
              <span className="text-[#8e978e]">Sediment Δ</span>
              <span className="font-mono tabular-nums text-[#eceae2]">
                {metrics.sedimentAccrued >= 0 ? '+' : ''}
                {metrics.sedimentAccrued.toFixed(1)} cm
              </span>
            </div>
            {metrics.floodPhase !== 'none' && (
              <div className="flex items-baseline justify-between border-b border-[#1f2621] pb-1">
                <span className="text-[#8e978e]">Flood</span>
                <span className="font-mono tabular-nums text-[#9ed0e4]">
                  {metrics.floodPhase} · {metrics.floodDepth.toFixed(1)} cells
                </span>
              </div>
            )}
            <div className="flex items-baseline justify-between border-b border-[#1f2621] pb-1">
              <span className="text-[#8e978e]">Hyphae</span>
              <span className="font-mono tabular-nums text-[#e6d7ae]">{metrics.hyphaCount}</span>
            </div>
            <div className="flex items-baseline justify-between border-b border-[#1f2621] pb-1">
              <span className="text-[#8e978e]">Root links</span>
              <span className="font-mono tabular-nums text-[#ecd896]">{metrics.mycorrhizalLinks}</span>
            </div>
            <div className="flex items-baseline justify-between border-b border-[#1f2621] pb-1">
              <span className="text-[#8e978e]">Mushrooms</span>
              <span className="font-mono tabular-nums text-[#e0c79e]">{metrics.mushroomCount}</span>
            </div>
            <div className="flex items-baseline justify-between pb-0.5">
              <span className="text-[#8e978e]">Flora</span>
              <span className="font-mono tabular-nums text-[#95cf9f]">{metrics.plantCount}</span>
            </div>
            <div className="flex items-baseline justify-between pb-0.5">
              <span className="text-[#8e978e]">Year</span>
              <span className="font-mono tabular-nums text-[#c5c4bc]">{metrics.elapsedYears.toFixed(2)}</span>
            </div>
          </div>

          <div className="border-t border-[#202622]/70 pt-2">
            <div className="mb-1 flex items-baseline justify-between">
              <h3 className="text-[11px] font-medium text-[#9aa39a]">Resource Budgets</h3>
              <span className="font-mono text-[10px] tabular-nums text-[#7f897f]">
                health {Math.round(metrics.avgPlantHealth * 100)}% · biomass {metrics.totalBiomass.toFixed(0)}
              </span>
            </div>
            <div className="space-y-1 text-[11px]">
              {(
                [
                  ['Water', metrics.budgets.water, 'text-[#9ed0e4]'],
                  ['Carbon', metrics.budgets.carbon, 'text-[#cfa878]'],
                  ['Nitrogen', metrics.budgets.nitrogen, 'text-[#8ecf96]'],
                  ['Phosphorus', metrics.budgets.phosphorus, 'text-[#e0a8d8]'],
                  ['Biomass', metrics.budgets.biomass, 'text-[#95cf9f]'],
                ] as const
              ).map(([label, budget, colour]) => (
                <div key={label} className="flex items-baseline justify-between gap-2 border-b border-[#1f2621] pb-1">
                  <span className="text-[#8e978e]">{label}</span>
                  <span className={`font-mono tabular-nums ${colour}`}>
                    {budget.storage >= 1000 ? `${(budget.storage / 1000).toFixed(1)}k` : budget.storage.toFixed(0)}
                  </span>
                  <span className="font-mono tabular-nums text-[#7c857c]" title="Cumulative inputs / outputs since world creation">
                    +{budget.input >= 1000 ? `${(budget.input / 1000).toFixed(1)}k` : budget.input.toFixed(0)}
                    {' / −'}
                    {budget.output >= 1000 ? `${(budget.output / 1000).toFixed(1)}k` : budget.output.toFixed(0)}
                  </span>
                  <span
                    className="font-mono tabular-nums text-[#7c857c]"
                    title="Budget closure error: storage minus (initial + in − out), relative to throughput"
                  >
                    Δ{(budget.closureRelative * 100).toFixed(3)}%
                  </span>
                </div>
              ))}
            </div>
            <p className="mt-1.5 text-[10px] leading-relaxed text-[#727c73]">
              Storage · cumulative in/out · closure error. Plant deaths {metrics.plantDeaths} (
              {metrics.plantDeathsByCause.drought} drought · {metrics.plantDeathsByCause.waterlogging}{' '}
              waterlogging · {metrics.plantDeathsByCause.starvation} starvation ·{' '}
              {metrics.plantDeathsByCause.shade} shade · {metrics.plantDeathsByCause.ph} pH ·{' '}
              {metrics.plantDeathsByCause.senescence} senescence · {metrics.plantDeathsByCause.burial ?? 0} burial). Ground light{' '}
              {Math.round(metrics.avgGroundLight * 100)}% of incoming under the canopy. Liebig-limited: {metrics.nitrogenLimitedPlants} plants by N, {metrics.phosphorusLimitedPlants} by P.
            </p>
          </div>

          {metrics.genets.length > 0 && (
            <div className="border-t border-[#202622]/70 pt-2">
              <div className="mb-1 flex items-baseline justify-between">
                <h3 className="text-[11px] font-medium text-[#9aa39a]">Fungal genets</h3>
                <span className="font-mono text-[10px] tabular-nums text-[#7f897f]">
                  biomass {metrics.fungalBiomass.toFixed(1)} · reserve {metrics.fungalReserve.toFixed(1)} C
                </span>
              </div>
              <div className="space-y-1 text-[11px]">
                {metrics.genets.slice(0, 6).map((genet) => (
                  <div
                    key={genet.id}
                    className="flex items-baseline justify-between gap-2 border-b border-[#1f2621] pb-1"
                    title={`Saprotrophy ${genet.saprotrophy.toFixed(2)} · trade efficiency ${genet.tradeEfficiency.toFixed(2)} · moisture optimum ${Math.round(genet.moistureOptimum * 100)}% · aggressiveness ${genet.aggressiveness.toFixed(2)}`}
                  >
                    <span className="flex items-center gap-1.5 text-[#8e978e]">
                      <span
                        className="inline-block h-2 w-2 rounded-full"
                        style={{ backgroundColor: `hsl(${genet.hue}, 52%, 70%)` }}
                      />
                      #{genet.id} ·{' '}
                      {genet.stage === 'established'
                        ? `${genet.nodeCount} hyphae`
                        : `${genet.stage} ${Math.round(genet.germination * 100)}%`}
                    </span>
                    <span className="font-mono tabular-nums text-[#e6d7ae]">
                      {genet.linkedPlants} plants · {genet.dockedLinks} links
                    </span>
                    <span className="font-mono tabular-nums text-[#7c857c]">
                      C {genet.carbonReceived.toFixed(1)}→ · N {genet.nitrogenDelivered.toFixed(1)} P {genet.phosphorusDelivered.toFixed(1)}←
                      {genet.starvation > 0.25 ? ' · starving' : ''}
                    </span>
                  </div>
                ))}
              </div>
              <p className="mt-1.5 text-[10px] leading-relaxed text-[#727c73]">
                Genets start as spores and germinate where moisture/organic/hosts suit; plants pay
                carbon (C→) for nutrients/water delivered (N←); seedlings get a nurse
                discount and carbon subsidy. Reserve {metrics.fungalReserve.toFixed(2)} C · nutrient
                N pool {metrics.fungalNitrogenPool.toFixed(2)} · P pool {metrics.fungalPhosphorusPool.toFixed(2)} · water pool{' '}
                {metrics.fungalWaterPool.toFixed(2)}.
              </p>
            </div>
          )}

          <p className="pt-0.5 text-[11px] leading-relaxed text-[#7c857c]">
            {metrics.treeCount} trees · {metrics.aquaticCount} aquatic · {metrics.groundCount} ground ·{' '}
            {Math.max(0, metrics.plantCount - metrics.treeCount - metrics.aquaticCount - metrics.groundCount)} understory
          </p>
          <p className="text-[11px] leading-relaxed text-[#8d968a]">
            {metrics.wormSpeciesCounts.nightcrawler} nightcrawlers · {metrics.wormSpeciesCounts.red_wiggler} wigglers ·{' '}
            {metrics.wormSpeciesCounts.pot_worm} pot worms · {metrics.cocoonCount} cocoons ·{' '}
            {metrics.flatwormCount} flatworms
          </p>
          <p className="text-[11px] leading-relaxed text-[#838d82]">
            {metrics.slugCount} slugs · {metrics.snailCount} snails · {metrics.springtailCount} springtails ·{' '}
            {metrics.arthropodCounts.cockroach} roaches · {metrics.arthropodCounts.woodlouse} woodlice ·{' '}
            {metrics.arthropodCounts.termite} termites · {metrics.arthropodCounts.millipede} millipedes
          </p>
          <p className="text-[11px] leading-relaxed text-[#969182]">
            {metrics.arthropodCounts.centipede} centipedes · {metrics.arthropodCounts.ground_beetle} beetles ·{' '}
            {metrics.arthropodCounts.spider} spiders · {metrics.frogCount} frogs · {metrics.robinCount} robins
          </p>
          <p className="text-[11px] leading-relaxed text-[#9e9484]">
            {metrics.mammalCounts.mole} moles · {metrics.mammalCounts.wombat} wombats ·{' '}
            {metrics.mammalCounts.quoll} quolls · {metrics.pondCount} pond · {metrics.pollinatorCount} pollinators
          </p>
        </section>
      </div>
      <footer className="shrink-0 border-t border-[#242b26]/80 px-4 py-2 font-mono text-[10px] text-[#7c857c]">
        {VERSION_INFO.label} · world {VERSION_INFO.world} units
      </footer>
    </aside>
  );
}
