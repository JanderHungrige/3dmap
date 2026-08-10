---
id: rayshader-relief-wave-3
title: "Wave 3: Relief on the mesh — the texture, the control, and the alignment proof"
initiative: rayshader-relief
initiative_version: 8
status: in_progress
depends_on: rayshader-relief-wave-2
demo_state: "Choosing \"Rayshader Relief\" and a quality level renders the shaded terrain from the app's own filtered heightmap, paints it on the mesh in provably correct orientation and extent, and the scene orbits, zooms and pans smoothly throughout — including while a render is running."
created: 2026-08-08
hash: 75ad5f03
---

# Wave 3: Relief on the mesh — the texture, the control, and the alignment proof

## Demo-State
Choosing **"Rayshader Relief"** and a **quality level** renders the shaded terrain **from
the app's own filtered heightmap**, paints it on the mesh in **provably correct
orientation and extent**, and the scene **orbits, zooms and pans smoothly throughout** —
including **while a render is running**.
*(This wave is not complete until this can be manually demonstrated.)*

## What this wave adds

Wave 2 ended with a service that answers. `curl` gets capabilities, submits a render,
polls a stage, and collects a PNG — verified on the Netcup host at 170 ms submit and
66 ms worst-case poll. What it cannot do is be *seen*: nothing in the app produces a
heightmap in the wire format, nothing turns the returned PNG into a `THREE.Texture`, and
`TextureType` has no `'relief'` member.

This wave closes exactly that and nothing below or above it. **No deploy, no removal.**
The compose-stack wiring, the container limits and the retirement of the 2D poster path
stay in Wave 4.

### The three gaps between Wave 2 and a painted mesh

Measured against the branch as it stands, not assumed:

| Gap | Evidence |
|-----|----------|
| Nothing produces the wire format | `packHeights()` (`lib/heightmapCodec.ts:62`) has **no caller anywhere in app code** — only its own test |
| Nothing encodes RGBA to PNG bytes | `submitRender` wants `heightmapPng` (`lib/reliefClient.ts:174`); the codec stops at a `Uint8ClampedArray` |
| Nothing computes `metersPerPixel` | Required by the sidecar's meta validation (`scripts/r/heightmap.R:30`); the string appears in the app only as a type field |

Wave 1 defined the format and Wave 2 consumes it. This wave is the first time anything
**writes** it.

## Decisions taken while planning (2026-08-08)

- **Both mesh variants, not one.** `MapCanvas.tsx:231` and `CityscapeMap.tsx:223` each
  resolve `textureType → texture` independently — the shape doc 16 established. The
  Texture dropdown is shared, so an entry that works in one view and silently falls back
  in the other reads as a bug. Both get it.
- **An explicit Render button, never an implicit render.** Selecting the level shows its
  resolution and estimated seconds; a separate action commits. This is where the
  initiative's *"'crazy' is an informed choice rather than a dare"* actually lands — and
  it is also the only thing stopping a dropdown fidget from spending three minutes of a
  2-vCore box shared with three other stacks.
- **The satellite overlay is deferred.** `add_overlay(…, alphalayer=…)` is one
  `relief_params` field and the cache key already refuses unclassified fields, so it can
  land any time. Adding it here widens the parameter surface during the one piece of work
  that must not be rushed.
- **Alignment is asserted end-to-end against the real container, not reasoned about.**
  See below — this is the wave's centre of gravity, not a checklist item.

## The alignment contract, written down

The initiative names this the most likely failure mode of the whole thing: *"a mirrored
or 90°-rotated relief is plausible enough to ship by accident."* There are four
orientation conventions in the chain and each one is a place to lose a flip.

| Stage | Convention | Where |
|-------|-----------|-------|
| App heightmap | row-major, **row 0 = north** | `packHeights`, `lib/heightmapCodec.ts:43` |
| Wire PNG | R = high byte, G = low byte, same row order | `read_heightmap_png`, `scripts/r/heightmap.R:47-48` |
| rayshader matrix | `[col = W→E, row = S→N]` — a transpose **and** a column reversal | `to_rayshader_orientation`, `scripts/r/heightmap.R:68-71` |
| Mesh UV | vertex row 0 samples heights row 0, and carries `uv.y = 1` | `MapCanvas.tsx:170-177` vs. `PlaneGeometry`'s own UV attribute |

Reading that last row forward: the displacement loop indexes `heights[v · (H−1)]` where
`v = 0` at the geometry's local `+y`, while `PlaneGeometry` assigns `uv.y = 1` to that
same edge — and `THREE.Texture` defaults to `flipY: true`, mapping the image's **top row**
to `uv.y = 1`. So the requirement is:

> **The relief PNG must arrive row 0 = north — the same row order as the heightmap that
> produced it, and the same row order the stitched satellite texture already uses.**

That derivation is *plausible*, which is precisely the problem — it is four conventions
composed, and a plausible chain is what ships a mirrored map. The wave does not trust it.
The proof is a **deliberately asymmetric synthetic heightmap** (a ramp plus a single
off-centre corner spike) pushed through the real container, with the returned PNG's
corner brightness asserted numerically. A symmetric fixture proves nothing; every wrong
orientation passes it.

Extent has a cheaper proof and gets it anyway: the relief and the satellite texture are
derived from the same bbox, so **rendering both and toggling between them** is a direct
visual check that no independent crop has drifted. This is the payoff the initiative
predicted from handing the service the app's own array instead of letting it fetch tiles.

## Success Criteria (measured, not impressions)

| Metric | Baseline (2026-08-08) | Target |
|--------|------------------------|--------|
| `packHeights` callers in app code | **0** | the export path is exercised by the UI and by a unit test |
| PNG round trip | untested from the browser side | RGBA → canvas PNG → `read_heightmap_png` recovers the input to within `MAX_ROUND_TRIP_ERROR_M` (0.1 m), asserted against the real R decoder |
| `metersPerPixel` | not computed anywhere | derived once in `lib/`, unit-tested, and **not** duplicated into the two components |
| Texture dropdown | 6 entries, no relief | 7 entries; `'relief'` resolves in **both** `MapCanvas` and `CityscapeMap` |
| Quality menu | none | five levels from `/capabilities`, each showing `max_edge` and `estimated_seconds`, with `high` preselected and `bound_by` surfaced |
| `MAX_TEXTURE_SIZE` source | nothing reads it | `useThree((s) => s.gl).capabilities.maxTextureSize` — the context that will hold the texture, never a throwaway canvas |
| **Orientation** | unproven | asymmetric-fixture round trip: the corner spike lands in the **expected corner** of the applied texture, asserted numerically, not by eye |
| **Extent** | unproven | toggling relief ↔ satellite on the same bbox shows no shift, and no independent crop is computed anywhere in the app path |
| Frame rate during a render | unknown — Wave 2 explicitly deferred this | orbit/zoom/pan stays smooth while a render is in flight; polling causes **no** `invalidate()` except on a real state change under `frameloop="demand"` |
| Repaint on texture apply | n/a | exactly one `invalidate()` per applied texture — the swap is not a repaint on its own (doc 12) |
| Stale relief after bbox change | n/a | changing the bbox **drops** the relief rather than leaving the previous one painted on new ground, and aborts any in-flight render |
| Texture disposal | n/a | replacing or clearing the relief disposes the old `THREE.Texture`; repeated renders show no monotonic GPU-memory growth |
| Cancel | n/a | an in-flight render is abortable from the UI and on unmount, and the abort reaches the client's `AbortSignal` |
| Renderer unreachable | 503 from the proxy (Wave 2) | surfaced as a legible message, not a silent grey mesh or an unhandled rejection |

## Features
| # | Feature | Doc | Status | Depends on |
|---|---------|-----|--------|------------|
| 1 | heightmap-export | [30](../docs/30-heightmap-export.md) | complete | — |
| 2 | relief-texture-mode | [31](../docs/31-relief-texture-mode.md) | complete | — |
| 3 | relief-quality-control | [32](../docs/32-relief-quality-control.md) | complete | — |
| 4 | relief-texture-pipeline | [33](../docs/33-relief-texture-pipeline.md) | complete | heightmap-export, relief-texture-mode, relief-quality-control |
| 5 | relief-alignment-proof | [34](../docs/34-relief-alignment-proof.md) | complete | relief-texture-pipeline |

### 1. heightmap-export
The app finally writes the format Wave 1 defined.

Three small pieces, all pure and all testable without a container:

**The PNG encode.** `packHeights` yields RGBA bytes; `submitRender` wants PNG bytes. The
bridge is `ImageData` → canvas → `toBlob('image/png')`. Two properties are load-bearing
rather than incidental: alpha must stay 255 (the codec comment at `heightmapCodec.ts:96`
already says why — a non-opaque pixel gets premultiplied and the payload is corrupted),
and PNG must stay lossless, so no `toDataURL('image/jpeg')` shortcut and no quality
argument. Prefer `OffscreenCanvas` where available so a 1500² encode does not touch the
DOM; fall back to a detached `<canvas>`.

**`metersPerPixel`.** `calculateDistanceMeters` currently exists **twice**, as a local
function in `MapCanvas.tsx:32` and again in `CityscapeMap.tsx:52`. Adding a third caller
to a function that is already duplicated is how the two views drift. It moves to `lib/`
with a test, and `metersPerPixel = horizontalDistanceMeters / terrainWidth` derives from
it there — one definition, one place to be wrong.

**The submission shape.** A pure `buildReliefRequest(filteredTerrain, bbox, params)`
returning `{ heightmapPng, meta }` — no fetch, no React. The whole export path is then
assertable in Vitest, and the container test in feature 5 can feed the *same* function's
output to the real decoder.

Note the grid handed over is the **filtered** heightmap at tile resolution — the array
the mesh is displaced from, not raw Terrain-RGB. That is the initiative's
elevation-agreement argument, and it is satisfied by construction here or not at all.

### 2. relief-texture-mode
`'relief'` joins the union and the dropdown, in both views.

This is doc 16's shape applied a second time, and the same three behaviours follow:

- **No satellite fetch.** `useTerrainData`'s visual-texture effect early-returns for
  `'heatmap'` and `'none'`; `'relief'` joins them. A mode that replaces the satellite
  texture must not download one.
- **Both resolvers.** `MapCanvas.tsx:231` and `CityscapeMap.tsx:223` both gain the case.
  The `key={texture ? 'textured' : 'flat'}` material remount already handles the
  null↔texture transition; relief↔satellite is a sampler rebind on the same material and
  needs no remount.
- **An honest empty state.** Selecting relief before a render exists is the common case,
  not an edge case — a multi-minute render cannot be implicit. The mesh shows the grey
  model (the `'none'` behaviour, already built) rather than a stale satellite texture,
  which is both the truthful state and a readable prompt to press Render.

The initiative's *"replaces the satellite texture rather than blending with it"* is
satisfied by this being a dropdown entry rather than an overlay checkbox.

### 3. relief-quality-control
The menu that makes the cost visible before it is spent.

On selecting relief, the app calls `GET /api/relief/capabilities` with
`max_texture_px` from `useThree((s) => s.gl).capabilities.maxTextureSize` and
`source_pixels` from the filtered heightmap's own dimensions. Wave 2's open question on
where that number comes from is already answered and recorded (doc 29): three.js reads
`MAX_TEXTURE_SIZE` at context init, and a throwaway canvas can report a different limit
than the context that will actually hold the texture.

Five levels render as a dropdown, each labelled with its edge length and estimated
seconds, `high` preselected. `bound_by` is shown, because *"why is the maximum only
this?"* is the first question the ceiling provokes and the answer differs by client
(`memory` / `texture` / `source`). The estimate is labelled an estimate — Wave 2 made
that a wire-level property with the constants attached, and the UI must not launder it
into a promise.

Then a **Render Relief** button, and while a job runs: the observed stage
(`sphere_shade` / `ray_shade` / `ambient_shade` / `save`), elapsed time, and Cancel.
`ambient_shade` dominates the runtime, so a bare spinner looks hung for most of the
render — reporting the stage is what makes a three-minute wait legible.

Placement follows doc 19: these are Leva controls in the existing panel, appearing under
Texture and only when relief is selected — a quality menu for a texture nobody chose is
noise.

### 4. relief-texture-pipeline
The hook that connects them, and the only place with a lifecycle.

`useReliefTexture` owns: build the request (feature 1), submit through
`createReliefClient()` (`lib/reliefClient.ts` — already abortable, already backing off
1s → 2s → 5s, already `fetch`-injected), decode the returned `Blob` into a
`THREE.Texture`, and hand it to the resolver in feature 2.

The lifecycle is the substance, and each rule below is a failure that has a name:

- **`invalidate()` on apply, and only then.** `frameloop="demand"` (doc 12) means a
  texture swap is not a repaint. The existing effect at `MapCanvas.tsx:240` already does
  this for the current texture set and extends to relief for free — but a poll tick that
  writes React state on every iteration would invalidate the frame loop for no visual
  change. Progress state must change *only* when the stage actually changes.
- **Dispose the old texture.** A `crazy` render at 4096² is ~64 MB of GPU memory.
  Replacing without disposing leaks it, and the initiative's box is the one that already
  has an OOM kill in `dmesg`.
- **Drop the relief when the bbox changes.** A relief painted on ground it was not
  rendered from is a *wrong image that looks right* — the same class of failure the cache
  key was built to prevent, arriving through a different door. Bbox change clears the
  texture and aborts any in-flight job.
- **Abort on unmount**, and surface `ReliefError` by its typed code rather than as a
  console trace: `renderer_unreachable` is the expected state on any branch without the
  Wave 4 compose wiring, and it deserves a sentence, not a silent grey mesh.

Because the client takes `fetch` and `sleep` as arguments, the whole submit → poll →
texture sequence is unit-testable against a stub with no container — the shape doc 11's
worker protocol already uses in this codebase.

### 5. relief-alignment-proof
The feature that exists because the initiative predicted this wave would get it wrong.

**The synthetic fixture.** A heightmap that is asymmetric in both axes — a west→east
ramp with a single spike near one corner — built by the *same* `buildReliefRequest` the
UI calls, pushed through the real container under `--network none`, and the returned PNG
checked numerically: the spike's shadow lands in the expected corner, and the ramp's
bright edge on the expected side. Both a mirror and a 90° rotation fail this. Neither
fails a symmetric fixture, which is why one is not used.

**The extent check.** Render relief and satellite for the same bbox and compare edges:
the app computes no crop of its own and the service computes none either, so any drift
would mean the design has regressed to two independent projections — the exact failure
the initiative's "extent agreement" argument rules out by construction.

**The regression home.** This joins the existing suites (`scripts/r/tests/`,
`compose_smoke.sh`, `queue_smoke.sh`) rather than living as a one-off script, so a later
change to `to_rayshader_orientation`, to `save_png`'s output convention, or to the mesh's
UV mapping fails loudly instead of shipping a mirrored map quietly.

**Not in this wave:** no `deploy/compose.app.yml` renderer service, no `--memory` /
`--cpus` limits, no cron rollout, no removal of the 2D poster button or the
`viewMode === 'rayshader'` branch, no satellite overlay control. All Wave 4.

## Where this stands (2026-08-09)

**All five features are built, documented and tested — the wave is deliberately not
closed.** Every clause of the demo-state is demonstrable locally against the real renderer
container, but nothing here has run on dev or prod, and a wave does not close on a
localhost demo. That is not a gap in the work: `deploy/compose.app.yml` has no `renderer`
service, so `/api/relief/*` returns **503** in both deployed environments. Wiring it is
**Wave 4's** job, which makes dev/prod verification a Wave 4 precondition. Wave 2 is open
for exactly the same reason.

### The alignment proof paid for itself

The wave predicted its own most likely failure and then found it: **the relief was upside
down.** `save_png` wrote north at the bottom, so a north-west plateau came back in the
south-west — east-west correct, north-south mirrored, and entirely plausible. Every other
test passed while it was wrong. Fixed in R (`to_image_orientation`), with
`RELIEF_RENDER_VERSION` bumped to `relief-2` so cached upside-down images cannot be served
as hits. Doc 34 has the detail, including the wrong turn along the way.

### Three more bugs only the live run could find

| Bug | Why unit tests missed it |
|-----|--------------------------|
| The wire key is `very_high`, not `"very high"` | The fixture was invented rather than read from `fit_cost_model.R`, so the real key fell through the unrecognised-level path and sorted `crazy` into the middle of the cost menu. Now guarded by a test that parses the R source. |
| leva keeps stored values across schema rebuilds | `Status` and `Limit` were frozen on their first strings — the render stage would never have been visible, which is most of the point. |
| leva fires `onChange` during initialisation | The empty seed value was written back over the hook's level, leaving every Render press a silent no-op against `levels['']`. |

### Measured

235 tests passing (172 before the wave), typecheck clean, 35 docs and no `connections.md`
warnings.

### Two open research items closed with data

- **Is one `metersPerPixel` scalar honest?** Yes. Measured across a 1° bbox the
  centre-latitude value sits within **0.94 %** of either edge, and within **0.09 %** for a
  0.1° city bbox — a sub-1 % change in shadow length. Recorded in doc 30's data-flow doc.
- **Does `save_png` return row 0 = north?** **No** — that was the bug. It does now.

Still open for Wave 4: the client-side memory ceiling at `crazy`, and which side
downsamples when the filtered grid exceeds the requested `max_edge` (the answer has to be
deterministic or the cache never hits).

## Open Research

- **Does `save_png` return row 0 = north?** The four-convention chain above derives that
  it must, and the derivation is plausible enough to be dangerous. rayshader's hillshade
  array is `[x, y, channel]` and `save_png` (`scripts/r/relief.R:117`) does its own
  interpretation. Answer it by round-tripping the asymmetric fixture through the real
  container and *measuring* the output corners — not by reading rayshader's source and
  concluding.
- **Is one `metersPerPixel` scalar honest across the bbox?** The grid is Web Mercator,
  whose ground metres per pixel scale with `cos(latitude)`; `calculateDistanceMeters`
  measures real ground distance. Across a city bbox the variation is small, but "small"
  is currently an assumption. Quantify the north-edge vs south-edge difference for a
  representative bbox and decide whether the bbox-centre value is the right single
  number, or whether the discrepancy should be recorded in the meta. `zscale` drives the
  shadow lengths, so an error here reads as terrain that is subtly too steep or too flat.
- **What does polling do to `frameloop="demand"`?** Wave 2 answered the interval (1s → 2s
  → 5s, abortable) and explicitly left the frame-loop half to this wave, because it needs
  a UI to observe. Determine whether the progress state can be held outside React (a ref
  plus a stage-change-only setState) and confirm against a render that actually takes
  minutes, not a stubbed one — the requirement is smooth navigation *during* a render,
  and a stub cannot falsify it.
- **What is the client-side memory ceiling at `crazy`?** The ladder bounds the render by
  the server's memory and the GPU's `MAX_TEXTURE_SIZE`, but nothing bounds the
  intermediate cost on the client: a PNG blob, a decoded bitmap and an uploaded texture
  can coexist briefly. Measure the peak at the top level on a mid-range machine and
  decide whether `createImageBitmap` with explicit release is needed, or whether the
  ladder's existing texture bound already covers it.
- **Where does a heightmap larger than the requested `max_edge` get downsampled?** The
  filtered grid is tile-resolution (the last local run was 1511 × 1623) and `low` is
  ~0.15 · N. Sending the full grid and letting R downsample wastes upload and decode on
  every level; downsampling in the browser changes the bytes that feed the cache key, so
  the same bbox at the same level must produce byte-identical input or the cache never
  hits. Settle which side resizes, and make it deterministic.

## Notes

Wave 2 sits on `feat/rayshader-relief-wave-2`, pushed and **deliberately unmerged** — the
`/api/relief/*` routes return 503 in the deploy stack because `deploy/compose.app.yml` has
no renderer service, and that wiring is Wave 4's. Wave 3 branches from Wave 2, not from
`dev-deployment`, or none of the transport it depends on is present.

`CLAUDE.md` and `RAYSHADER_SETUP.md` still describe the route as a placeholder returning
fake SVGs and still name the host as Hetzner. Both were wrong before this wave and remain
wrong after it; Wave 4 retires the route and is the honest moment to fix them.
