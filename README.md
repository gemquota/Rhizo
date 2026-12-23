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
in-flight rain/particles, plant buffers/biomass, mushrooms and fungal
genet biomass/reserve/transport pools), so the
**closure error** shown in the controls drawer —
`storage − (initial + in − out)` — exposes any unaccounted creation or
destruction. In practice it stays below ~0.001% of throughput; the residual
is Float32 field rounding.

The main couplings are conserving transfers rather than free creation:

- root uptake depletes soil moisture/nutrients (mycorrhizal roots extract
  faster and from lower concentrations, but still deplete their cells);
  transpiration is an accounted output;
- decomposition consumes organic carbon, respiring most of it and releasing
  a stoichiometric fraction as plant-available nutrients (where a fungal
  genet owns the cell, part is captured into its reserve/transport pool
  instead — see the mycelium economy below);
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
Deaths are attributed to drought, waterlogging, starvation or senescence
by cumulative stress exposure; snapshots taken before the waterlogging
cause existed load with that count defaulted to zero.

## Rainfall bites: water stress, waterlogging, seedling succession

A headless sweep once showed rainfall was ecologically near-cosmetic:
Basin at rainfall 0 vs 44 vs 100 over 600 sim-seconds ended with biomass
~228/~224/~227 and health ~0.90 in all three, even though surface water
went 43/138/482. Diagnosis, in budget units: a Basin world starts with
~14,900 units of water (surface pond ~1,390, top-5-cells ~730, root zone
5–30 cells ~3,340, deeper ~9,480), while transpiration drew only
~0.33 units/s and evaporation ~0.9–1.2 units/s against ~2.6 units/s of
rain at the default 44. Root uptake capacity was so high that plant
water buffers stayed full at any soil moisture above ~0.05, and the
drought-stress formula weighted the buffer so heavily that a full buffer
alone exceeded the stress threshold — dry soil literally could not
stress a plant. Soil oxygen also ignored saturation, so excess water
never stressed anything either.

The coupling is now through the root zone, not the rainfall slider:

- **Transpiration demand** scales with canopy leaf area, maturity and
  species water need, driven by sunlight, temperature and season. A
  developing forest transpires ~1 unit/s — the same order as default
  rainfall input — and every unit is a named ledger output.
- **Root uptake** conducts only water above a wilting point (~0.12
  moisture; ~0.09 for mycorrhizal roots) at finite conductance, so a
  drying root zone genuinely cannot meet demand and buffers drain.
- **Soil evaporation** draws from the top four cells, depth-attenuated
  and moisture-limited, instead of only the surface cell. Weak
  **capillary rise** lets deep storage act as a slow drought reserve.
- **Drought stress** is driven primarily by root-zone moisture relative
  to the species' adapted moisture (`waterNeed`), with the stored-water
  buffer secondary. It penalises photosynthesis and growth before it
  damages health, and sustained exposure kills with drought attribution.
- **Waterlogging/anoxia stress**: saturated soil now trends anoxic
  (oxygen equilibrium falls with moisture, which also slows
  decomposition there), and species have a `wetTolerance` — root-zone
  moisture above it, amplified by low root oxygen or base submergence,
  stresses the plant. Willow (0.95), reed (0.98) and aquatics (1.0)
  tolerate a soaked root zone; fern/moss 0.88–0.90; oak/vine 0.78;
  grass 0.80; shrub/bush 0.75; birch 0.72; aspen/wildflower 0.70;
  pine 0.62; agave 0.45. Floodplain trees accumulate some waterlogging
  exposure each flood cycle (pine most) but tolerate it; sustained
  saturation in an upland preset is what kills.
- **Germination** is moisture-gated probabilistically, so rainfall
  regime shifts colonisation and composition, not just adult stress.
  Decomposition already scaled with moisture × oxygen and is now
  hump-shaped: dry soil decomposes slowly, saturated soil goes anoxic.

**All preset flora start as seedlings** in every preset — low maturity
(<0.22), age and biomass, small shoot/root — with species composition,
counts, mycelium and fauna unchanged. Succession is the point: e.g.
Basin starts at ~23 biomass and reaches ~119 by 600 sim-seconds with
trees ~0.87 mature; Floodplain starts ~28 and reaches ~278 with trees
~0.88 mature (defaults, 2 seeds). Fresh Bedrock stays a sparse pioneer
moss carpet (~20 plants, biomass ~2.5) rather than collapsing to bare
rock; Empty World substrate creation is unaffected (~15,500 soil cells
and 99–110 colonising plants by 600 sim-seconds).

Sweep evidence after the change (600 sim-seconds, 3 seeds, means;
seedling starts, so absolute biomass is lower than the old mature-start
worlds):

| preset | rainfall | biomass | health | plants | deaths | moisture |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Basin | 0 | 124 | 0.88 | 110 | 14.7 | 36% |
| Basin | 22 | 122 | 0.88 | 110 | 14.7 | 36% |
| Basin | 44 (default) | 119 | 0.90 | 110 | 14.7 | 38% |
| Basin | 100 | 136 | 0.94 | 110 | 13.7 | 43% |
| Terrace | 0 | 47 | 0.84 | 92 | 8.0 | 32% |
| Terrace | 22 | 47 | 0.86 | 96 | 7.0 | 33% |
| Terrace | 44 (default) | 57 | 0.90 | 109 | 5.7 | 34% |
| Terrace | 100 | 74 | 0.94 | 110 | 5.7 | 40% |

It is a gradient, not a cliff at zero: health, deaths, plant count,
diversity and moisture move monotonically with rainfall, clearest on
Terrace (no pond buffer) and in Basin health/deaths. Known limitations:
the 110-plant cap and fast herb turnover mask biomass differences in
Basin/Old Growth (biomass is noisy across seeds while health/stress
separate cleanly); deluge waterlogging in Basin is mild because the
pond expands over already-wet-tolerant species rather than saturating
upland root zones — its excess-water effects show up as erosion,
leaching and composition shift; and the Floodplain flood cycle still
masks rainfall there by design (flood input dwarfs rain), though its
forest now visibly rides each cycle with waterlogging exposure.

## Mycelium transport economy (tranche 4)

Mycelium is a paid transport economy, not decorative pulses. Each colony
is a **genet** with heritable traits (saprotrophy, trade efficiency,
moisture optimum, aggressiveness, renderer hue) and three mobile pools —
reserve carbon, transported nutrients and transported water — plus
structural biomass in its hyphae. All pools are inside the budget
storage, so closure still exposes unaccounted mass (observed
~10⁻⁵ relative over 600 sim-seconds).

- **Income.** Where a genet owns a decomposing cell it captures part of
  the decomposed carbon into reserve and part of the mineralised
  nutrients into its transport pool (scaled by saprotrophy, moisture fit
  and mycelium activity, capped by pool room). Sparse source sampling
  (about one hypha in seven per economy tick) also absorbs nutrients
  from rich cells, water from wet cells, and a little organic matter by
  direct enzymatic foraging.
- **Costs.** Hyphal growth is paid from reserve, maintenance is charged
  per node, and fruiting bodies are built from reserve only when the
  genet holds a surplus above its maintenance floor and is not starving.
  A genet that cannot pay maintenance accumulates starvation and
  **regresses**: tips/leaves are pruned, structural carbon partly returns
  to soil organic matter (the rest is respired) and pool shares are
  released. Switching mycelium activity to 0 starves the network away
  entirely rather than freezing it for free. Growth is soft-capped by
  saprotrophy, linked hosts and reserve, so networks equilibrate below
  the 2,600-node hard cap (Basin/Old Growth ~1,800–1,900 hyphae at
  600 sim-seconds; Floodplain ~2,300; Terrace ~1,100).
- **Source–sink trade.** Every ~0.7 sim-seconds the economy tick
  allocates each genet's nutrient/water pools to linked plants by
  demand (nutrient deficit against a size-scaled target, drought stress,
  seedling/shade nurse weighting), rationed by supply and attenuated by
  conductance: docked-link count helps with diminishing returns, while
  transport distance from the genet centroid and mean hyphal depth
  attenuate exponentially (`fungalConductance` in `engine.ts`). Plants
  pay carbon per unit delivered at a scarcity/efficiency price
  (`fungalNutrientPrice`); mature hosts also pay a small standing
  allocation. Seedlings and shaded plants get a nurse discount and can
  receive a direct carbon subsidy funded by mature hosts plus
  saprotrophic income. Earned **fungal support** (recent trade × network
  vigour) drives the mycorrhizal root-conductance and growth bonuses, so
  the benefit disappears when fungi are off or starved instead of being
  a permanent flag on roots. Pulses in the mycelium layer now include
  actual delivery/payment events.
- **Competing genets.** Territory is owned per cell by the strongest
  recent stamper. Growth scoring avoids rival territory, growing into a
  rival's strong cells triggers boundary combat (both genets pay reserve;
  the weaker/less aggressive tip usually fails), and anastomosis fuses
  only within a genet. Genets are subtly hue-distinguished in the
  mycelium view layer, and the drawer lists per-genet hyphae, linked
  plants/links, carbon received, nutrients delivered and starvation.
  Experiment history/sweeps include genet count, fungal biomass/reserve
  and cumulative trade carbon/nutrients delivered.
- **Plant nutrient demand** now scales with size/canopy (buffer target
  and incorporation rate), so soil nutrients genuinely constrain mature
  growth and fungal delivery — which bypasses root conductance — has
  measurable value.

Sweep evidence (`myceliumActivity` 0 vs 74, 300 sim-seconds, 3 seeds,
means; reproduce with `npm run sweep -- --preset=oldgrowth
--param=myceliumActivity --values=0,74 --seeds=3 --steps=18000`):

| preset | activity | biomass | health | hyphae | trade C paid | nutrients delivered |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Basin | 0 | 87.1 | 0.987 | 0 | 0 | 0 |
| Basin | 74 | 87.8 | 0.984 | 1,815 | 2.3 | 3.3 |
| Old Growth | 0 | 99.4 | 0.985 | 0 | 0 | 0 |
| Old Growth | 74 | 107.1 | 0.986 | 1,831 | 1.9 | 3.2 |

The benefit is clearest where nutrients bind (Old Growth, +7.7% mean
biomass); in Basin it is small at 300 sim-seconds because water/light
and the 110-plant cap bind first, and single-seed biomass is noisy —
the mean effect and the paid-trade fluxes are the claim. All six presets
stay viable at defaults over 600 sim-seconds (2 seeds): Basin ~131
biomass/health 0.90, Terrace ~57/0.92, Old Growth ~177/0.93, Floodplain
~301/0.94 with 12 trees, Fresh Bedrock a sparse pioneer carpet, Empty
World colonising to ~110 plants. Barren/Empty start without fungi (use
the spore brush to inoculate; founding reserve is an accounted import).

Snapshots persist genets; snapshots from before genets existed are
migrated by synthesising a genet per hyphal colony with defaulted pools
and restarting the ledger from restored storage. Experiment forks clone
genet state bit-identically. Limitations: transport distance is
centroid/depth-attenuated rather than true pathfinding along hyphal
graph edges; territory ownership is rebuilt from hyphae on snapshot
restore rather than persisted per cell; and dormant genets retain a
small reserve after full regression (a spore bank) instead of being
deleted.


## Light field, canopy competition, spores and slower growth (tranche 6)

**Real light field.** The old neighbour-shade approximation is replaced by
a canopy light field (`src/simulation/light.ts`). Incoming light combines
the sunlight and cloud-cover sliders with season intensity (spring 0.92,
summer 1.0, autumn 0.84, winter 0.64) and a seasonal sun slant, so winter
light arrives weaker and more angled. Each plant stamps its leaf area —
by node height/position, species leaf density and health — into a canopy
density grid, and a top-down sweep attenuates light through it
(Beer–Lambert, extinction 0.62), interpolating the slant between columns.
A plant's photosynthesis, growth, transpiration and light stress are driven
by the light actually arriving at its own leaves, so taller plants
intercept first: competition is asymmetric. In Old Growth at 300
sim-seconds trees intercept ~0.54 against ~0.44 for fern/moss/grass/
wildflower understory (incoming ~0.61), and mean ground light falls from
1.00 at seedling start to ~0.70–0.72 under the developed canopy
(Floodplain ~0.67, Basin ~0.75, Terrace ~0.85).

**Shade tolerance.** Every species carries a shade-tolerance trait (moss
0.92, fern 0.90, anubias 0.85, vine 0.65, shrub 0.60, oak/bush 0.55,
willow 0.45, grass/reed/lily 0.35, birch/wildflower 0.30, aspen 0.28,
pine 0.25, agave 0.15) that lowers its light compensation point and
half-saturation: at 0.15 light, fern photosynthetic response is ~0.48
against pine ~0.20 and agave ~0.17. Sustained light starvation is a
recorded death cause (`shade`) alongside drought, waterlogging,
starvation and senescence. Ground light also gates colonisation — deep
shade (<0.32) on organic soil germinates fern/moss instead of the open
grass/wildflower/tree mix — and scales soil evaporation (shaded soil
dries slower; ledger-safe). The **Light** view layer renders the field
(deep shade → full sun) and the probe reports light %. The mycelium nurse
subsidy keys off real intercepted-light stress, so shaded seedlings get
the discount/subsidy exactly when the canopy is winning.

Light bites: Terrace sunlight sweep, 600 sim-seconds, 2 seeds — sunlight
10/40/70/100 gives biomass 13/25/34/45, health 0.85/0.94/0.93/0.87, and
at sunlight 10 all ~11.5 mean deaths are shade deaths.

**Mycelium starts from spores.** No preset loads a pre-grown network:
Basin/Old Growth seed 5 spores, Terrace 3, Floodplain 6; Barren and Empty
stay fungus-free until the spore brush (which now drops a cluster of 3
spores, not a colony) or landed spore rain. At t=0 every preset has 0
hyphae, 0 mycorrhizal links and 0 mushrooms. A spore carries a small
accounted reserve and germinates over ~10–30 sim-seconds when moisture,
organic matter, temperature and host proximity suit (germ tube forages
organic matter at 68% assimilation, ledger-accounted); unsuitable or
activity-off conditions leave it waiting, and a fully regressed genet
returns to a dormant spore-bank state that can re-germinate. Mushrooms
fruit only from established genets with reserve surplus. Establishment
(mean of 2 seeds, hyphae/links): Basin 0/0 → 518/234 at 60 sim-seconds →
778/596 at 300 → 809/658 at 600; Old Growth 0 → 664/249 → 1,228/610 →
1,426/702; Floodplain 0 → 880/328 → 1,564/738 → 1,848/746; Terrace
0 → 294/77 → 451/229 → 498/363. Spore stage/germination/position persist
in snapshots and experiment clones; pre-spore snapshots migrate (genets
with hyphae become established, empty ones dormant).

**Plants grow half as fast.** A global 0.5x growth scale
(`PLANT_GROWTH_RATE_SCALE`) multiplies the per-plant growth factor driving
node extension, leaf/flower growth, thickening, node/root spawn rates and
clonal timers — maturity and biomass progress at half rate under identical
conditions (verified by a controlled 0.5x-vs-1.0x clone test). Lifespans,
final sizes/node caps, germination and mortality rules are unchanged, and
calibration shows senescence does not pre-empt maturity: mean maturity
reaches ~0.88–0.97 by 600 sim-seconds in the forested presets. All six
presets stay viable at defaults over 600 sim-seconds (2 seeds): Basin
~104 biomass/health 0.92, Terrace ~34/0.93, Old Growth ~131/0.95,
Floodplain ~250/0.96 with 10–11 trees, Fresh Bedrock a sparse pioneer
carpet (~12 plants), Empty colonising to 72–91 plants; at 1,200
sim-seconds Basin/Old Growth/Floodplain hold 81–109 plants with biomass
113–221 as senescence opens the canopy (ground light rises again) and
Empty reaches ~107 plants. Budget closure stays ≤1.8e-5 relative at 600
sim-seconds (≤2.6e-5 at 1,200). Golden fingerprints updated deliberately
to `e561f6d1` / `ff55bbe6`.

**Smooth rendering (render-only).** Hypha segments extend gradually: each
segment is drawn at partial length easing from its parent to full length
over ~0.9 sim-seconds, fading/thickening in, with render-time
interpolation inside the current fixed step so tips move continuously at
any speed without lagging sim state; regressed/severed hyphae shrink and
fade as ghosts instead of vanishing. Terrain draws a slope-aware smoothed
surface contour (quadratic spline through an eased profile): gentle
slopes and erosion/sediment cell flips interpolate between columns, the
flat floodplain stays exactly flat, and excavated cliffs stay sharp
(neighbour weight collapses across large height steps; large changes
snap). Soil bitmap interpolation is bilinear at every zoom so material
boundaries blend. None of this touches sim state, snapshots or
determinism; probe/brushes still map to true grid cells. Verified by unit
tests on the pure helpers (progress bounds/monotonicity, flat/cliff
preservation, ease-vs-snap) — not yet visually checked in a live browser.

Limitations: canopy density is stamped per plant tick and the light sweep
is a column model with fractional slant, not ray-traced shadows; ground
light does not yet drive a surface-temperature model; spore germination
suitability is a simple moisture/organic/host/temperature fit; snapshot
restore carries a small pre-existing carbon-ledger offset (~3–6e-3,
present before this tranche; live-run closure is ~1e-5).


## Soil chemistry, drainage and structure (tranche 7)

Parameter sweeps after tranche 6 found two decorative sliders: targetPh
4.0 vs 8.5 produced bit-identical ecology (pH fed only the view layer
and probe), and drainageRate 0 vs 100 was bit-identical in Basin and
Floodplain (the old code only fired on a bedrock-adjacent cell above
0.65 moisture, which apparently never occurs). Tranche 7 makes both
bite, splits nutrients into nitrogen/phosphorus, and rebuilds
root/mycelium structure at finer resolution.

### pH coupling (`src/simulation/chemistry.ts`)

Each species has a pH optimum and tolerance (pine 5.0, moss 5.2, fern
5.4 … grass 6.6, aspen 6.8, agave 7.3). Root-zone pH away from the
optimum cuts uptake efficiency and photosynthesis and builds pH stress
(its own death cause, shown in the drawer); germination is pH-gated.
Phosphorus availability peaks near pH 6.5 and falls off in acid
(Fe/Al fixation) and alkaline (Ca fixation) soil; nitrogen
availability is milder. Bacterial decomposition peaks near neutral
while fungi are acid-tolerant (genets carry a heritable pH optimum
~5.1–6.4), so acid soil shifts decomposition toward the mycelium.
Soil pH relaxes toward targetPh modified by organic matter, mycelium,
clay buffering and leaching.

Basin, 300 sim-seconds, 3 seeds (means): targetPh 4.0 / 6.4 / 8.5 →
biomass 51 / 69 / 56, health 0.88 / 0.96 / 0.88, plants 87 / 103 / 90.
Composition sorts: acidophile biomass (pine/moss/fern/birch) 15.7 →
17.8 → 9.8, calcicole biomass (agave/aspen/grass/wildflower) 6.1 →
12.3 → 11.7. Acid soil also flips limitation: N-limited/P-limited
plants 7/3 at defaults vs 6/15 at pH 4.0 (phosphorus fixation).

### Nitrogen / phosphorus split

The single nutrient pool is now nitrogen (mobile: leaches down-profile
and out with drainage, replenished by decomposition, fauna
mineralisation, flood silt, sediment and a small rain deposition) and
phosphorus (sorbed: barely leaches, replenished mainly by mineral
weathering of clay/sand — bedrock is apatite-bearing — plus
decomposition). Soil fields, plant buffers/stores, genet trade pools
and delivery (P priced 1.55x, fungi mine P preferentially),
decomposition release and the closed budget ledger all carry N and P
separately; closure stays ~1e-5. Tissue demand is species-specific
(N share 0.62 moss … 0.78 grass of the old nutrient unit; legacy
snapshots/particles split 72:28 on migration, snapshot v3). Growth is
Liebig-limited by whichever nutrient is scarcer relative to its buffer
target; each plant records its limiting nutrient and the drawer/sweep
metrics count N- vs P-limited plants. Root conductance was lowered so
limitation actually binds: at Basin defaults ~7 plants are N-limited
and ~3 P-limited, and acid soil switches the majority to P-limited
(above). The N/P view layer shows Liebig fertility with P-scarce cells
tinted magenta; probe and drawer report N and P separately.

### Drainage

Deep soil water above field capacity (by texture: sand 0.26, loam
0.46, litter 0.55, clay 0.62) now percolates out of the profile at a
rate set by drainageRate, texture permeability, compaction/burrows and
depth — a ledger water out-flux carrying dissolved nitrogen but
little phosphorus. Basin 300 sim-seconds: drainage 0 / 35 / 100 →
surface water 310 / 186 / 10, mean moisture 40 / 39 / 38, drainage
flux 0 / 378 / 1084 units. Floodplain: drainage 0 → 100 drops surface
water 123 → 31 and moisture 71 → 68 while the flood cycle and biomass
(~120) hold; soil N% falls 28 → 25 from leaching.

### Roots and mycelium structure

Tranche 6 render interpolation was smooth, but segments were long,
straight and rounded, and roots read as a single tap root (the old
model literally had one root chain per plant — tips never branched).
Now growth is in the model: every hypha/root segment carries
`growProgress` advancing at a tip speed (hyphae 1.7, roots 0.85
cells/sim-second), children only spawn from near-complete parents, and
the renderer interpolates within the current fixed step — max tip
displacement per rendered frame at 1x is ~0.03 cells. Hypha segments
are short (mean ~1.6 cells, was 3.2–5.4), meander (frequent small
direction wander plus per-segment bend), taper from parent diameter to
a pointed tip, and branch laterally at 35–60° with density rising in
organic-rich soil (dense exploitation, sparse exploration); order-0
hyphae thicken into rhizomorph cords while frontier hyphae stay fine,
septa show at deep zoom, and chemotropism scores moisture/organic/P/
host gradients. Roots branch by species architecture (taproot pine/oak/
agave, fibrous grass/reed, shallow willow/birch/aquatics, heart
shrub/fern), with multiple primary roots fanning from the crown as the
plant matures (mature floodplain trees carry 5–8 primaries, spread
comparable to canopy), branching orders tapering to fine rootlets with
root hairs at deep zoom, gravitropism plus hydro/nutrient foraging
(proliferate in rich/wet patches, avoid dry/anoxic/bedrock), and
uptake weighted by root order and tip progress so structure drives
uptake. Roots render brighter/thicker so laterals are visible at
normal zoom; mycorrhizal docking dots sit on fine roots.

### Terrain resolution, fauna size, zoom

Zoom max is 4x deeper (4.5 → 18; wheel, pinch and buttons; the
renderer camera clamp was the binding constraint). Worms and
insects/arthropods are half size (worm scale 0.46 → 0.23, arthropod
0.6 → 0.3, microfauna 0.7 → 0.35; worm cap 150 → 260 and springtail
populations up ~1.7x to compensate; larger fauna unchanged). The soil
bitmap is rendered at doubled resolution (640x680, bilinear
material-boundary blending plus deterministic sub-cell grain) so deep
zoom shows half-cell terrain detail.

The simulation grid itself remains 320x340. Doubling it to 640x680
with the same physical world size is a coordinate-system refactor:
~390 geometry sites (196 surfaceY reads, 146 width/height uses, preset
terrain profiles and spawn positions in absolute cells, fauna/root/
hypha lengths and speeds, brush radii, flood depths, light-field
stamps) plus budget-unit rescaling (field storage would quadruple at
equal concentrations) and snapshot upsampling. Field loops already
dominate step cost in soil-heavy presets, so 4x cells would also push
step time from ~0.7 ms toward ~2 ms (experiment pair ~4 ms/step,
before the 2x bitmap expansion), squeezing the 8x speed setting. That
refactor deserves its own tranche with byte-level migration tests
rather than riding along with chemistry; the doubled render bitmap,
finer hypha/root geometry and 4x zoom deliver the visible resolution
gain now. Old snapshots migrate (nutrients split 72:28) and seed codes
are unchanged.

Limitations: transport distance is still centroid-attenuated, not
hyphal-graph pathfinding; soil N:P ratio drifts slowly because pools
are large relative to fluxes, so limitation switching is clearest via
pH fixation and species demand ratios rather than weathering alone;
visual smoothness/structure cannot be fully proven headlessly (segment
lengths, tip displacement and branching are unit-tested; the look
needs a live check).


## Double-resolution grid, orientation, version (tranche 8)

The simulation grid is now 640x680 half-unit cells over the same
320x340 world. Design: **entity coordinates stay in world units**
(320x340); cells are 0.5 units (`CELL_SIZE`), so preset spawns,
root/hypha lengths, fauna sizes/speeds and brush radii kept their
physical meaning and only cell-space code changed. Constants live in
`src/simulation/types.ts` (`WORLD_W/H`, `GRID_W/H`, `CELLS_PER_UNIT`,
`CELL_AREA = 0.25`, `COLUMN_WIDTH = 0.5`); `surfaceY` stores row
indices per grid column, with `surfaceAt(worldX)`, `colAt`, `rowAt`
and `cellIndexAt` helpers converting at the boundary.

Unit rescaling: field values remain concentrations (0..1 thresholds
unchanged); a cell holds concentration x `CELL_AREA` budget mass and
a surface-water depth `d` in a column holds `d x COLUMN_WIDTH`, so
budget storage, ledger fluxes and closure stay in tranche-7 units.
Point interactions that acted on one old cell act on a 2x2 block
(`addToBlock`/`takeFromBlock`), preserving mass transferred and
per-cell concentration deltas. Percolation and biogeochemistry run
on a rotating stride-4 row schedule with doubled per-visit rates;
infiltration, soil evaporation and light stamps cover the same
physical depth/footprint at double row/column counts.

Snapshots are **v4** (640x680 fields, ~6.4 MB JSON). v1-v3 snapshots
at 320x340 upsample 2x2 (byte replication) on restore and keep
simulating; legacy combined nutrients still split 72:28. Seed codes
are unchanged and produce comparable worlds (RNG streams re-map at
the new resolution, so worlds are not identical to tranche 7).
Experiment clone remains bit-identical. Golden fingerprints were
deliberately updated.

Also in tranche 8:

- **Portrait/landscape toggle** (header): forces a tall canvas with
  controls below, or a wide canvas with side controls, regardless of
  device orientation. Defaults to auto from viewport aspect until
  toggled; choice persists in localStorage. Experiment split is
  side-by-side in landscape, stacked A-over-B in portrait.
- **Version info** in the settings drawer footer, from
  `src/version.ts`: app version, tranche, grid dimensions, snapshot
  format version and world size.
- **Flatworms quarter size** (`SCALE.flatworm = 0.1625`, a quarter of
  the old mollusk scale; body length ~2.2 units, slower cruise,
  population cap 5 -> 10). Other small fauna unchanged from tranche 7:
  worm 0.23, arthropod 0.3, microfauna 0.35, slugs/snails 0.65.
- **Roots attach to the plant**: every plant has a root crown node at
  the stem base and all primaries are crown children (before, primaries
  were parentless endpoints offset below the base and the renderer
  skipped them, so roots appeared detached). Crown follows the base
  as terrain shifts; renderer draws a root collar/flare and attachment
  segments for legacy snapshots. Branching deepened to orders 0-4
  with higher lateral probabilities, finer rootlets, denser root
  hairs at deep zoom, structural thickening and fine-root turnover;
  root caps raised (trees 340, herbs 110).

- **Tree developmental morphology** (`src/simulation/morphology.ts`):
  data-driven species profiles (oak/birch/pine/willow/aspen) for node
  counts, branch arrangement/angle/asymmetry/droop, leaf shape
  (lobed/triangular/needle/lanceolate/round), bark colours/texture
  and root architecture (spread/depth, primary count, branching and
  root-hair density, wired into root growth and erosion binding).
  Seedlings are leafy from emergence (stem leaf + leaf pair, solid
  green stem, 1-4 trunk nodes), saplings have small leaves and
  lighter-than-adult bark, and adult size/canopy requires the
  species' 2-8 trunk nodes (individual target by seeded hash).
  Every trunk node bears two branches (pine: whorls); leaves unfurl
  from buds/dots and maximum leaf size scales with tree maturity, so
  existing leaves enlarge as the tree grows. Bark interpolates
  green -> light sapling -> adult, base darkest, tip greenest.
  Light-field stamps use the same leaf growth/size as rendering.
- **Burial/sedimentation**: plants are anchored at the root crown;
  deposition no longer lifts them (the old base-drift separated
  shoot from roots). Burial depth is tracked; the plant elongates
  stem through sediment at a carbon cost and species rate
  (willow/reed fast, pine/agave poor), buried stem renders pale and
  continuous crown-to-tip, prolonged deep burial stresses and can
  kill (`burial` death cause), and sustained burial sprouts
  adventitious roots from buried nodes (willow/aspen high, pine
  low). Bare sediment without roots or hyphae erodes ~2.3x faster;
  root + hyphal binding shields sediment, slowing net surface rise.
- **Terrain bitmap glitch fixed**: the tranche-7 doubled bitmap
  left stale RGB in air pixels (alpha-only clearing), which bled
  through bilinear filtering as ghost terrain/dark fringe after
  erosion, carving or preset switches, with uncorrelated grain
  speckling strata. Tranche 8 writes the native 640x680 bitmap
  directly, clears air/vacated rows to fully transparent black,
  uses correlated low-amplitude grain and low smoothing quality
  (no double filtering). Pixel tests cover preset switch high->low,
  cliff sharpness and flat-floodplain uniformity.

- **Fauna wander + size fixes**: angle steering lerped across the
  +/-pi wrap and vertical bounces forced rightward headings, piling
  worms/flatworms/moles into the bottom-right corner (mean worm x
  was 313/320). Steering is now wrap-aware, bounces preserve
  horizontal direction, and walls steer fauna back inward; mean
  worm x is ~155 with none in the bottom-right. Fauna body scale
  was clamped (0.75-2.2) while zoom grew to 18, so creatures
  shrank relative to terrain when zooming; body size is now exactly
  proportional to zoom (constant in world units) for all fauna.

Limitations: mycelium field stamps are sparser per cell (same
physical footprint); stride-4 staggering means a given row's
chemistry updates every fourth step at doubled rate; snapshot JSON
roughly quadrupled; visual look (root attachment, flatworm size,
orientation layouts) needs a live check.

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
  Light, Strata, pH.
- **30 parameters** in the controls drawer: atmosphere & weather, geology &
  hydrology, chemistry & substrate, mycology & fauna, botany & growth.
- "Start with empty world" is remembered between visits.

## Experiment mode

The **Experiment** section of the controls drawer forks the current world
into **A (control)** and **B (treatment)** from identical state — an exact
deep clone (`TerrariumEngine.clone()`), not a quantised snapshot, so the
two worlds are bit-identical at the fork and stay identical while their
parameters match. Any divergence is caused by the treatment. Forking
applies a default rainfall treatment to B so divergence is visible
immediately; reset it for an identical-parameters control run.

- **Treatment**: pick any of the 30 parameters and set its value for B
  only (quick treatments included: no rain, deluge, dark, heatwave, severe
  erosion, no decomposition). Several parameters can differ at once;
  differing ones are marked in the picker. The main drawer sliders edit A;
  pause, speed and step-once apply to both worlds, which always advance in
  lockstep with the same fixed timesteps.
- **Views**: split A|B (left half control, right half treatment, same
  camera), or A or B full-frame. Brushes and the probe apply to the world
  where the drag starts — in split view, the half under the pointer.
- **History**: both worlds are sampled every sim-second (bounded ring
  buffer, 1,800 samples) — plants, trees, biomass, Shannon diversity over
  plant species, health, deaths, hyphae, mycorrhizal links, mushrooms,
  worms, total fauna, moisture, surface water, humus, nutrients, fungal
genets/biomass/reserve and cumulative trade, budget
  storages and closure, sediment and flood depth. The drawer charts any
  metric as overlaid A/B lines and tabulates A, B and Δ% for all of them.
- **Export CSV** downloads the recorded history in tidy form (one row per
  world per sample, with preset/seed/treatment context columns).
  Deterministic for a given run.
- **Exit** keeps A and discards B; **Adopt B** makes the treatment world
  the main world. **Re-fork** restarts the experiment from A's current
  state, keeping the treatment. Selecting a preset, resetting, applying a
  seed, or save/load/export/import exits experiment mode first (keeping A).
  Experiment state is not persisted across reloads.

Two engines stepping costs roughly 2.1× a single world including history
sampling (Basin ≈1.19 vs 0.56 ms per fixed-step pair, measured headlessly);
at 8× that is ~9.5 ms of simulation per 60 fps frame, and each engine's
fixed-step cap still prevents spiralling on slower machines.

### Headless parameter sweeps

`npm run sweep` runs one parameter across values × seeds from fresh seeded
worlds and emits final metrics as CSV (same metric set as experiment
history), leveraging determinism for reproducible comparisons:

```sh
npm run sweep -- --preset=floodplain --param=rainfall --values=0,40,78,100 --seeds=3 --steps=3600
npm run sweep -- --preset=basin --param=temperature --values=20,54,90 --seeds=alpha,beta --out=heat.csv
```

Defaults: basin, rainfall 0–100 in steps of 25, 3 seeds, 1,800 steps
(30 sim-seconds). CSV goes to stdout unless `--out` is given.

## Flat Fertile Flooding demo

A dead-flat floodplain (identical surface height in every column) with a
**thin rich soil**: 1 cell of litter over 6 cells of fertile, moist loam
(organic ~0.92→0.62, nutrients ~0.82→0.55 with depth), over sand, clay and
bedrock — deliberately not a deep Old Growth profile. Its preset defaults
(`FLOODPLAIN_PARAMS`) are constant strong sun (sunlight 100, cloud cover
18) and steady substantial rain (78), warm temperature, and low
erosion/sediment supply so the flat fertile layer is neither stripped nor
buried. The forest starts with every tree type (oak, birch, pine, willow,
aspen — two of each, all starting as seedlings like every preset's
flora) plus understory, rushes/reeds and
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
npm test            # determinism, budgets, mortality, snapshots, experiment mode, scale
npm run typecheck   # tsc --noEmit (also `npm run lint`)
npm run build       # production build
npm run benchmark   # headless per-preset step timing (-- --steps=3600 --seed=x)
npm run profile     # warm subsystem profile (hydrology/fauna/plants/… share of step)
npm run longrun     # 36,000-step stability invariants per preset (out of suite: runtime)
npm run sweep -- --param=rainfall --values=0,50,100  # headless parameter sweep CSV
```

The controls drawer shows the average fixed-step simulation time (`step … ms`)
for quick in-browser profiling; the benchmark script gives comparable numbers
across commits, and `npm run profile` breaks a warm step down by subsystem.

## Architecture (tranche 5: performance, behaviour-preserving)

The engine was split from one ~6,000-line class into subsystem modules.
Each module exports functions taking the engine as first argument (the
pattern `fauna.ts` already used); `TerrariumEngine` keeps world state, the
fixed-step loop, the budget ledger and clone, plus thin delegating methods
with the original names/visibility. Fields marked `@internal` are public
only so subsystem modules can reach them. The split and the accompanying
optimisations (interior mycelium-field stamping, reused shade-pass scratch
buffers, hoisted material lookups, soil-bitmap rebuild skipping air rows)
were verified byte-identical: golden trajectory fingerprints unchanged, and
snapshot (minus `savedAt`) + metrics hashes identical across all six
presets at 1,800 steps before/after; soil bitmap pixels identical across
layers and surface-changing brushes.

No spatial index was added: the profile showed cost spread across
hydrology (~20-35%), fauna (~20%), plants, biogeochemistry and the
mycelium field with no neighbour-scan hotspot (fauna scans already
axis-prefilter, shade uses a sorted sweep, fungal docking buckets by
column), so an index would have risked tie-order changes for no measured
gain.

The simulation does **not** run in a Web Worker. Measured reason: the
renderer reads the live world every frame (~5.3 MB of typed-array fields
plus entity graphs; cloning a subset took ~9.5 ms, the JSON snapshot is
~2.5 MB), so posting render state per frame would cost more than the
~0.4-0.6 ms/step simulation it offloads, and brushes/probe/metrics/
experiment lockstep are synchronous today. The preparatory step is done:
`src/simulation/commands.ts` defines a JSON-safe command/query protocol
with a main-thread `applyEngineCommand` path pinned identical to direct
calls by test. A real migration needs transferable double-buffered render
state (or OffscreenCanvas in the worker), async request/response queries,
two-world experiment stepping over the same protocol, and packaging care
for the single-page Rhizo Space build — see the header of `commands.ts`.

## Layout

- `src/App.tsx` — canvas stage, camera, pointer tools, seed/share/save wiring
- `src/components/ControlPanel.tsx` — controls drawer (time, world, tools, sliders, profile, budgets)
- `src/components/ExperimentPanel.tsx` — experiment fork/treatment/chart/diff UI; `paramDefs.ts` — shared slider metadata
- `src/simulation/engine.ts` — world state, fixed-step loop, ledger, clone, delegating methods
- `src/simulation/constants.ts` — caps, species traits, flood cycle, fungal trade formulas (re-exported from engine)
- `src/simulation/presets.ts` — preset construction/seeding; `weather.ts` — rain, sediment, flood cycle
- `src/simulation/soil.ts` — hydrology + biogeochemistry; `mycelium.ts` — network growth + transport economy
- `src/simulation/plants.ts` — flora growth/mortality; `light.ts` — canopy light field; `smoothing.ts` — render-only growth/terrain interpolation
- `src/simulation/faunaSpawns.ts` — fauna spawning + springtails/pond/pollinators
- `src/simulation/fauna.ts` — multi-trophic fauna behaviour; `interactions.ts` — brushes + probe
- `src/simulation/snapshotIo.ts` — snapshot serialise/restore + metrics; `snapshot.ts` — snapshot format/validation
- `src/simulation/commands.ts` — serialisable engine command/query boundary (worker preparation)
- `src/simulation/experiment.ts` — experiment session, history, CSV, sweep core
- `src/simulation/renderer.ts` — soil bitmap, camera, frame composition; `sceneRenderer.ts` — sky/water/roots/mycelium
- `src/simulation/floraRenderer.ts` — mushroom/plant drawing; `faunaRenderer.ts` — fauna drawing; `particleRenderer.ts` — particles/overlays
- `src/simulation/rng.ts` — seeded RNG streams; `scale.ts` — entity scale calibration
- `src/simulation/types.ts` — shared types, species catalogues, parameters
- `tests/` — node:test suite (run via tsx); `scripts/` — benchmark, profile, longrun, sweep CLIs
