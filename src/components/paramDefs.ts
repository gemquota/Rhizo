import { SimParams } from '../simulation/types';

/**
 * Drawer slider metadata for the 30 simulation parameters. Shared by the
 * control panel (world A / single world) and experiment mode (treatment
 * picker for world B), so both always cover exactly the same parameters.
 */

export type ParamKey = Exclude<keyof SimParams, 'timeScale'>;

export interface SliderDef {
  key: ParamKey;
  label: string;
  min: number;
  max: number;
  format: (v: number) => string;
}

export interface AccordionGroup {
  id: string;
  title: string;
  sliders: SliderDef[];
}

export const SLIDER_GROUPS: AccordionGroup[] = [
  {
    id: 'atmosphere',
    title: 'Atmosphere & Weather',
    sliders: [
      { key: 'rainfall', label: 'Rainfall', min: 0, max: 100, format: (v) => `${v}%` },
      { key: 'raindropSize', label: 'Raindrop size', min: 0, max: 100, format: (v) => `${(1.2 + v * 0.032).toFixed(1)} mm` },
      { key: 'cloudCover', label: 'Cloud cover', min: 0, max: 100, format: (v) => `${v}%` },
      { key: 'wind', label: 'Wind', min: -100, max: 100, format: (v) => `${(v / 10).toFixed(1)} m/s` },
      { key: 'temperature', label: 'Temperature', min: 0, max: 100, format: (v) => `${Math.round(2 + (v / 100) * 34)} °C` },
      { key: 'evaporation', label: 'Evaporation', min: 0, max: 100, format: (v) => `${v}%` },
    ],
  },
  {
    id: 'geology',
    title: 'Geology & Hydrology',
    sliders: [
      { key: 'sedimentFlux', label: 'Sediment flux', min: 0, max: 100, format: (v) => `${v}%` },
      { key: 'erosionStrength', label: 'Erosion strength', min: 0, max: 100, format: (v) => `${v}%` },
      { key: 'infiltrationRate', label: 'Infiltration rate', min: 0, max: 100, format: (v) => `${v}%` },
      { key: 'drainageRate', label: 'Drainage rate', min: 0, max: 100, format: (v) => `${v}%` },
      { key: 'compactionRate', label: 'Compaction', min: 0, max: 100, format: (v) => `${v}%` },
      { key: 'angleOfRepose', label: 'Angle of repose', min: 0, max: 100, format: (v) => `${Math.round(20 + v * 0.35)}°` },
    ],
  },
  {
    id: 'chemistry',
    title: 'Chemistry & Substrate',
    sliders: [
      { key: 'humusDecay', label: 'Humus decay', min: 0, max: 100, format: (v) => `${v}%` },
      { key: 'mineralWeathering', label: 'Mineral weathering', min: 0, max: 100, format: (v) => `${v}%` },
      { key: 'nutrientLeaching', label: 'Nutrient leaching', min: 0, max: 100, format: (v) => `${v}%` },
      { key: 'targetPh', label: 'Target pH', min: 40, max: 85, format: (v) => (v / 10).toFixed(1) },
      { key: 'oxygenation', label: 'Oxygenation', min: 0, max: 100, format: (v) => `${v}%` },
      { key: 'rootStabilization', label: 'Root stabilization', min: 0, max: 100, format: (v) => `${v}%` },
    ],
  },
  {
    id: 'mycology',
    title: 'Mycology & Fauna',
    sliders: [
      { key: 'myceliumActivity', label: 'Mycelium activity', min: 0, max: 100, format: (v) => `${v}%` },
      { key: 'anastomosisRate', label: 'Hyphal fusion', min: 0, max: 100, format: (v) => `${v}%` },
      { key: 'decompositionRate', label: 'Decomposition', min: 0, max: 100, format: (v) => `${v}%` },
      { key: 'fruitingRate', label: 'Fruiting rate', min: 0, max: 100, format: (v) => `${v}%` },
      { key: 'wormActivity', label: 'Earthworm activity', min: 0, max: 100, format: (v) => `${v}%` },
      { key: 'pollinatorDensity', label: 'Pollinator density', min: 0, max: 100, format: (v) => `${v}%` },
    ],
  },
  {
    id: 'botany',
    title: 'Botany & Growth',
    sliders: [
      { key: 'sunlight', label: 'Sunlight', min: 0, max: 100, format: (v) => `${v}%` },
      { key: 'growthRate', label: 'Growth rate', min: 0, max: 100, format: (v) => `${v}%` },
      { key: 'branchingBias', label: 'Branching bias', min: 0, max: 100, format: (v) => `${v}%` },
      { key: 'phototropism', label: 'Phototropism', min: 0, max: 100, format: (v) => `${v}%` },
      { key: 'seedDispersal', label: 'Seed dispersal', min: 0, max: 100, format: (v) => `${v}%` },
      { key: 'litterShedding', label: 'Litter shedding', min: 0, max: 100, format: (v) => `${v}%` },
    ],
  },
];


/** All 30 parameter sliders flattened, in drawer order. */
export const ALL_SLIDERS: SliderDef[] = SLIDER_GROUPS.flatMap((g) => g.sliders);

export function sliderDefFor(key: ParamKey): SliderDef {
  return ALL_SLIDERS.find((s) => s.key === key) ?? ALL_SLIDERS[0];
}
