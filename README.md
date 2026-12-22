# Rhizosphere

An interactive geological and botanical cross-section simulation: rain and
sediment accrue with physics, mycelium networks decompose organic matter and
link plant roots, procedural plants grow, and a multi-trophic fauna community
(worms, arthropods, frogs, robins, moles, wombats, quolls) hunts, burrows and
reproduces in a 320 × 340 cell soil world.

Built with React, TypeScript, Vite and Tailwind CSS. The simulation itself is
framework-free TypeScript under `src/simulation/`.

## Seeded, shareable worlds

Every world is grown from a **seed**. The same seed + preset + parameters
always produces the same world, because:

- all simulation randomness comes from per-subsystem seeded RNG streams
  (`src/simulation/rng.ts`) — weather, ecology, fungi, plants and fauna each
  have their own stream, so changes in one system don't reshuffle the others;
- the simulation advances in **fixed timesteps** (1/60 s of sim time) with an
  accumulator, so results don't depend on frame rate or how frames are
  chunked. Pause, 1×/3×/8× and step-once are preserved; a spiral-of-death cap
  drops backlog after long hitches instead of slowing down further.

In the **World** section of the controls drawer you can:

- type a seed and **Apply** it, or roll a **Random** seed;
- **Share link** — copies a URL encoding seed, preset and any non-default
  parameters, e.g. `?seed=fern-04213&preset=basin&p=…`;
- **Save / Load** — store the full world state in your browser
  (localStorage);
- **Export / Import** — download or upload the full world as a versioned JSON
  snapshot file (~2.6 MB; grid fields are quantised to one byte per cell).
  Corrupt or incompatible snapshots are rejected with an explanation and leave
  the current world untouched.

Resetting or re-selecting a preset regrows the same seeded world.

## Closed resource budgets and plant mortality

Water, soil organic carbon, nutrients and living plant biomass are tracked
in a **budget ledger** with named cumulative fluxes (rain, sediment input,
root uptake, transpiration, evaporation, drainage/leaching, runoff,
photosynthesis, respiration, decomposition, mineral weathering, litterfall,
death return, brush inputs/exports, clamp overflow, …). Units are internal
but consistent: 1 water unit is one saturated soil cell or one unit of
surface-water depth in a column; 1 carbon unit is one cell at organic 1.0
or one unit of plant biomass; 1 nutrient unit is one cell at nutrients 1.0.
Storage is recomputed from world state (soil fields, surface water,
in-flight rain/particles, plant buffers/biomass, mushrooms), so the
**closure error** shown in the controls drawer —
`storage − (initial + in − out)` — exposes any unaccounted creation or
destruction. In practice it stays below ~0.001% of throughput; the residual
is Float32 field rounding.

The main couplings are conserving transfers rather than free creation:

- root uptake depletes soil moisture/nutrients (mycorrhizal roots extract
  faster and from lower concentrations, but still deplete their cells);
  transpiration is an accounted output;
- decomposition consumes organic carbon, respiring most of it and releasing
  a stoichiometric fraction as plant-available nutrients;
- photosynthesis adds biomass carbon, respiration and litterfall remove it,
  and litter/death return biomass and tissue nutrients to the soil;
- rain is partitioned between infiltration and surface water, hydrology
  transfers are limited by source stock and pore space, and anything a cap
  discards is recorded as runoff/clamp overflow;
- sediment, litter, rain/water brushes, planting and fauna deposits are
  accounted external inputs; excavation and particle export are outputs.
  Preset construction is initial storage, not a flux.

Plants have **health and stress** (water, nutrient, light/shade and age).
Sustained drought, starvation or senescence past a species lifespan kills
them: the plant is removed, root carbon decays into its root-zone cells,
shoot carbon returns as surface organic matter, and references from hyphae,
pollinators, bracket fungi, vines and clonal daughters are cleared. Deaths
are counted by cause in the drawer. Default presets stay viable (no deaths
in the first 60 sim-seconds, succession deaths thereafter), while a
no-rain/high-evaporation world shows clear drought mortality. Health
recovers when conditions improve.

Snapshots are format **v2** and persist the ledger plus plant
biomass/health/stress fields. V1 snapshots still load: missing plant fields
are migrated with defaults and a fresh ledger starts from restored storage.

## Controls

- **Presets** (top bar): Watershed Basin, Mineral Terraces, Fresh Bedrock,
  Old Growth, Flat Fertile Flooding, Empty World. Selecting or resetting a preset restores that
  preset's default parameters (playback speed is preserved); slider changes
  made afterwards are kept until the next selection/reset, seed changes keep
  current sliders, and share links encode slider diffs against the preset's
  defaults — so an untouched Empty World link needs no parameter payload.
- **Inspect** tool: drag to pan, scroll/pinch to zoom, hover to probe soil
  moisture, organic matter, nutrients, mycelium, pH, oxygen, compaction and
  burrows.
- **Field tools**: rain, water, sediment, litter, plant (16 species), spore,
  fauna (18 species), carve.
- **View layers** (bottom left): Natural, Moisture, Nutrients, Mycelium,
  Strata, pH.
- **30 parameters** in the controls drawer: atmosphere & weather, geology &
  hydrology, chemistry & substrate, mycology & fauna, botany & growth.
- "Start with empty world" is remembered between visits.

## Flat Fertile Flooding demo

A dead-flat floodplain (identical surface height in every column) with a
**thin rich soil**: 1 cell of litter over 6 cells of fertile, moist loam
(organic ~0.92→0.62, nutrients ~0.82→0.55 with depth), over sand, clay and
bedrock — deliberately not a deep Old Growth profile. Its preset defaults
(`FLOODPLAIN_PARAMS`) are constant strong sun (sunlight 100, cloud cover
18) and steady substantial rain (78), warm temperature, and low
erosion/sediment supply so the flat fertile layer is neither stripped nor
buried. The forest starts with every tree type (oak, birch, pine, willow,
aspen — two of each, mixed maturity) plus understory, rushes/reeds and
other aquatics in the standing sheet water, mycelium colonies with
mycorrhizal links, mushrooms, plentiful worms, arthropods, frogs, robins,
pond critters, pollinators, moles, a wombat and a quoll.

**Regular flooding events** run on a deterministic 60 sim-second cycle
(`FLOOD_CYCLE` in `engine.ts`, phase derived from sim time so snapshots
preserve it): 10 s low water, an 8 s rise to a ~3.4-cell sheet across the
whole plain, 12 s flooded, a 12 s recession to shallow residual water,
then low water until the next event. Flood water in/out is accounted in
the budget ledger (`water.floodIn`/`water.floodOut`), and standing
floodwater deposits a little fertile silt into the surface cells
(`carbon`/`nutrients.floodSediment`). The controls drawer shows the flood
phase and mean depth. Over long runs the forest persists (senescence
succession only, no drought deaths) and budgets close as in other presets.

## Empty World: substrate-creation defaults

Empty World no longer starts inert. Its default parameters
(`EMPTY_WORLD_PARAMS` in `src/simulation/types.ts`) were tuned by headless
experiments maximising a quality-weighted substrate score —
`soil cells + 0.6·loam cells + 2·organic stock + moisture/plants terms` —
averaged over 5 seeds at 3,600 fixed steps (60 sim-seconds) and confirmed at
18,000 steps. Sediment supply dominates, so `sedimentFlux` is 100; heavy
rain with large drops, zero evaporation/drainage/erosion losses, full
infiltration and fast biology maximise wetting, colonisation and
litter-derived substrate on top of it. Measured at 3,600 steps (5 seeds):
tuned defaults score **1277** (585 soil cells, ~10 plants) vs **435** for
global defaults (163 soil cells) and **0** for the old inert empty world
(rainfall/sediment forced to 0). At 18,000 steps: **5678** vs **1733**.
Sediment and rain entering Empty World are accounted as external inputs in
the budget ledger. Switching away from Empty restores the other preset's
defaults rather than leaving the extreme settings running.

## Entity scale

Plants and animals are calibrated relative to the world grid in
`src/simulation/scale.ts`, with a deliberate hierarchy — trees largest, then
shrubs/understory, herbs, aquatics and ground cover; wombats/quolls above
moles, robins and frogs above slugs and snails, arthropods and microfauna
smallest. The factors apply to simulation geometry (segment lengths,
thickness, spacing, reach, speeds) as well as renderer drawing, and tiny
fauna keep minimum readable sizes at default zoom.

Tranche 2 rebalanced two groups: **worms are much smaller**
(`SCALE.worm` 0.72 → 0.46; nightcrawler thickness ~1.33 → ~0.85) **and far
more plentiful** (preset populations: Basin 10 → 38, Terrace 3 → 24,
Old Growth 6 → 42, higher carrying capacity and cocoon throughput, with
per-worm feeding/burrowing effects roughly halved so the larger population
mixes soil without homogenising it). **Trees grow larger for longer**
(`SCALE.tree` 0.72 → 0.88; node budgets oak 78 → 138, pine 68 → 118,
birch/aspen 62 → 108, willow 76 → 132; trunk thickness cap 6.4 → 9.4 ×
scale with lifelong secondary thickening, canopy expansion after the node
cap, larger root systems, and lifespans long enough to use them).

## Development

```sh
npm install
npm run dev         # Vite dev server on port 3000
npm test            # determinism, budgets, mortality, snapshots, empty defaults, scale
npm run typecheck   # tsc --noEmit (also `npm run lint`)
npm run build       # production build
npm run benchmark   # headless per-preset step timing (-- --steps=3600 --seed=x)
```

The controls drawer shows the average fixed-step simulation time (`step … ms`)
for quick in-browser profiling; the benchmark script gives comparable numbers
across commits.

## Layout

- `src/App.tsx` — canvas stage, camera, pointer tools, seed/share/save wiring
- `src/components/ControlPanel.tsx` — controls drawer (time, world, tools, sliders, profile, budgets)
- `src/simulation/engine.ts` — world state, fixed-step loop, systems, snapshots
- `src/simulation/fauna.ts` — fauna behaviour; `faunaRenderer.ts` — fauna drawing
- `src/simulation/renderer.ts` — soil bitmap, sky, plants, particles, overlays
- `src/simulation/rng.ts` — seeded RNG streams
- `src/simulation/scale.ts` — central entity scale calibration
- `src/simulation/snapshot.ts` — versioned snapshot format and validation
- `src/simulation/types.ts` — shared types, species catalogues, parameters
- `tests/` — node:test suite (run via tsx); `scripts/benchmark.ts` — benchmark
