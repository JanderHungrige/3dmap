---
id: 33-relief-texture-pipeline
title: Relief texture pipeline — submit, poll, paint, and clean up after
edition: 3dmap2
initiative: rayshader-relief
wave: rayshader-relief-wave-3
wave_status: complete
depends_on: [30-heightmap-export, 31-relief-texture-mode, 32-relief-quality-control, 29-app-relief-client]
relates: [30-heightmap-export, 31-relief-texture-mode, 32-relief-quality-control, 12-renderer-runtime-tuning]
source_files:
  - lib/useReliefTexture.ts
  - app/page.tsx
  - components/MapCanvas.tsx
  - components/CityscapeMap.tsx
routes: []
models: []
test_files:
  - lib/__tests__/useReliefTexture.test.tsx
data_flow: mixed
last_synced: 2026-08-09
status: complete
phase: all
mdd_version: 11
tags: [threejs, texture, polling, lifecycle, disposal, abort, rayshader, react-hooks]
path: Display/Relief
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues: []
sister_projects: []
---

# 33 — Relief texture pipeline

## Purpose

Docs 30, 31 and 32 built a producer, a slot and a menu. None of them talk to each other:
nothing submits a render, nothing turns the returned PNG into a `THREE.Texture`, and
nothing decides what happens when the bbox changes halfway through. This is the hook that
connects them — and the only part of the wave with a lifecycle.

## Architecture

```
filteredTerrain ──┐
bbox ─────────────┼──► buildReliefRequest()   (doc 30)
level ────────────┘         │
                            ▼
              client.renderRelief()           (doc 29)
              submit → poll → Blob             onProgress: stage
                            │
                            ▼
                   toTexture(blob)  ──► THREE.Texture
                            │
                            ▼
              reliefTexture prop ──► resolveTerrainTexture()  (doc 31)
                                          │
                                          ▼
                                   mesh material.map
```

`filteredTerrain` lives inside `MapCanvas`/`CityscapeMap`, where `useTerrainData` computes
it; `bbox` lives in `app/page.tsx`. Rather than lifting the whole terrain pipeline up — a
large, risky refactor of working code — the components report their terrain upward through
`onTerrainReady`, the same shape `onExportReady` and `onMaxTextureSize` already use. The
hook then lives in `page.tsx`, where `textureType` and `bbox` already are.

**Two seams are injected**, for the same reason as everywhere else in this initiative:

- `client` — a `ReliefClient`, so the submit→poll→collect sequence is testable against a
  stub with no container.
- `toTexture` — blob → `THREE.Texture`. The production path uses `createImageBitmap`,
  which jsdom does not implement; without this seam the hook could not be tested at all.

## Business Rules

Each of these is a failure with a name, not a preference.

- **Dispose the texture it replaces.** A `crazy` render at 4096² is ~64 MB of GPU memory.
  Replacing without disposing leaks it, on a box whose `dmesg` already records one OOM
  kill.
- **A bbox change drops the relief and aborts the render.** A relief painted on ground it
  was not rendered from is a *wrong image that looks right* — the same class of failure
  the cache key was built to prevent, arriving through a different door.
- **Progress state changes only when the stage changes.** `frameloop="demand"` (doc 12)
  means React state updates can drive repaints. The client polls every 1–5 s; writing
  state on every tick would repaint for no visual change, against an initiative
  requirement that navigation stay smooth *during* a render. The poll result is compared
  and dropped when the stage is unchanged.
- **Abort on unmount**, and on a second Render press superseding the first.
- **Errors are typed, not thrown into the console.** `ReliefError.code` distinguishes
  `renderer_unreachable` — the *expected* state on any branch without Wave 4's compose
  wiring — from `render_failed`, `timeout` and `aborted`. Each gets a sentence the panel
  shows.
- **Capabilities are re-read when the client's limits change**, not once at mount:
  `maxTextureSize` arrives asynchronously from the probe, and `source_pixels` changes with
  every new bbox.
- **The texture is configured for a map, not a photo.** `colorSpace = SRGBColorSpace` so
  the relief's tones are not double-corrected, and `flipY` left at its default — the
  alignment contract depends on the default, and doc 34 proves it.

## Data Flow

New upward flow: `FilteredTerrain` from `useTerrainData` inside each canvas →
`onTerrainReady` → `page.tsx` state. New downward flow: `THREE.Texture | null` →
`reliefTexture` prop → `resolveTerrainTexture` → `material.map`.

## Dependencies

- **30-heightmap-export** — `buildReliefRequest`, the producer.
- **31-relief-texture-mode** — the `reliefTexture` prop and the resolver that consumes it.
- **32-relief-quality-control** — the level selection, the Render press, the status labels.
- **29-app-relief-client** — `createReliefClient`, `ReliefError`, the polling backoff.

## Security

No new external input. The renderer's address stays server-side in the proxy routes; the
browser never learns it.

## Verification (2026-08-09)

Run end to end in the browser against the **real renderer container**, not a stub: the
`3dmap2-renderer:local` image on a loopback-published port with
`RELIEF_SERVICE_URL` pointed at it. Bbox 8.52, 47.36, 8.56, 47.40 (Zurich).

Observed, in order:

1. Selecting "Rayshader Relief" swapped the satellite image for `TERRAIN_GREY` — which
   also closes doc 31's deferred visual check.
2. `/capabilities` returned through the proxy; the menu filled with five levels, ordered
   `low · mid · high · very high · crazy`, each labelled with its edge and estimate, with
   **`high — 717 px, ~9 s` preselected** and `Limit` reading *"capped by the renderer's
   measured memory (meminfo)"*.
3. Pressing **Render** ran a real render, reporting observed stages as they changed:
   `resize` → `height_overlay` → `ambient_shade` → `done`. That is the wave's "the stage
   changes at least twice" criterion, met against real timings.
4. The returned PNG was decoded and painted: the mesh went from grey to the hypsometric
   tint with ray-traced shading.

### Three bugs this found that the unit tests could not

- **`very_high`, not `"very high"`.** The wire key comes from `LADDER_FRACTIONS` in
  `scripts/r/fit_cost_model.R:74`. The invented test fixture used a space, so the real key
  fell through the "unrecognised level" path and sorted the *most expensive* level after
  `crazy` — the exact ordering failure `LADDER_ORDER` exists to prevent. Now guarded by a
  test that parses the R source, which cannot drift.
- **Leva keeps stored values across schema rebuilds.** `Status` and `Limit` were frozen on
  their first strings — so the stage would never have been visible during a render, which
  is most of the point. Values are now pushed with `set` rather than re-seeded.
- **Leva fires `onChange` on initialisation.** The empty seed value written before
  capabilities arrived was fed back into the hook's `level`, leaving every Render press a
  silent no-op against `levels['']`. The control is now a plain value control synced both
  ways — a control declaring `onChange` is transient in leva and cannot be `set` at all.

### A note for whoever verifies next

The Browser pane renders only when visible. While hidden, the R3F canvas stays at its
default 300×150, R3F never mounts its scene children, and `CanvasControls` therefore never
fires `onExportReady` — so the whole Leva panel is absent and it looks like a bug in
whatever you just changed. Take a screenshot first to force layout; the canvas jumps to
its real size and the panel appears.

## Known Issues

(none)

## Bugs

(none yet — populated by /mdd bug when issues are reported)
