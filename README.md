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

## Controls

- **Presets** (top bar): Watershed Basin, Mineral Terraces, Fresh Bedrock,
  Old Growth, Empty World.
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

## Entity scale

Plants and animals are calibrated relative to the world grid in
`src/simulation/scale.ts`. Everything is smaller than the first release, with
a deliberate hierarchy — trees largest, then shrubs/understory, herbs,
aquatics and ground cover; wombats/quolls above moles, robins and frogs above
slugs and snails, arthropods and microfauna smallest. The factors apply to
simulation geometry (segment lengths, thickness, spacing, reach, speeds) as
well as renderer drawing, and tiny fauna keep minimum readable sizes at
default zoom.

## Development

```sh
npm install
npm run dev         # Vite dev server on port 3000
npm test            # determinism, presets, snapshot round-trip/corruption, scale
npm run typecheck   # tsc --noEmit (also `npm run lint`)
npm run build       # production build
npm run benchmark   # headless per-preset step timing (-- --steps=3600 --seed=x)
```

The controls drawer shows the average fixed-step simulation time (`step … ms`)
for quick in-browser profiling; the benchmark script gives comparable numbers
across commits.

## Layout

- `src/App.tsx` — canvas stage, camera, pointer tools, seed/share/save wiring
- `src/components/ControlPanel.tsx` — controls drawer (time, world, tools, sliders, profile)
- `src/simulation/engine.ts` — world state, fixed-step loop, systems, snapshots
- `src/simulation/fauna.ts` — fauna behaviour; `faunaRenderer.ts` — fauna drawing
- `src/simulation/renderer.ts` — soil bitmap, sky, plants, particles, overlays
- `src/simulation/rng.ts` — seeded RNG streams
- `src/simulation/scale.ts` — central entity scale calibration
- `src/simulation/snapshot.ts` — versioned snapshot format and validation
- `src/simulation/types.ts` — shared types, species catalogues, parameters
- `tests/` — node:test suite (run via tsx); `scripts/benchmark.ts` — benchmark
