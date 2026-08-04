---
id: 16-no-texture-mode
title: No Texture (Grey Model) display mode
edition: 3dmap2
initiative: display-and-export
wave: display-and-export-wave-1
wave_status: complete
depends_on: []
relates: []
source_files:
  - lib/useTerrainData.ts
  - lib/displayColors.ts
  - components/MapCanvas.tsx
  - components/CityscapeMap.tsx
  - components/Buildings.tsx
  - components/ControlsPanel.tsx
  - app/page.tsx
routes: []
models: []
test_files: []
data_flow: reads-existing
last_synced: 2026-08-04
status: complete
phase: all
mdd_version: 11
tags: [threejs, react-three-fiber, materials, texture, display-mode, cityscape, ui]
path: Display/Modes
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues:
  - "The two greys (terrain 0xb8b8b8, buildings 0xcccccc) were chosen by eye against the
    current two-light setup and verified at one sun angle. On very flat terrain under a
    different light direction the buildings could still read faint; the values live in
    lib/displayColors.ts so they can be tuned in one place."
sister_projects: []
---

# 16 — No Texture (Grey Model) mode

## Purpose

Spotted by accident during Wave 2 testing, before the satellite tiles had loaded: grey
buildings standing on a grey height profile, reading as a physical model rather than a
photograph. This makes it a deliberate mode — and it doubles as a preview of what the
printable export (waves 2 and 3) will produce.

## What it does

`'none'` joins the `TextureType` union and appears in the Texture dropdown as
**"No Texture (Grey Model)"**. Three behaviours follow:

- **No fetch.** `useTerrainData`'s visual-texture effect already early-returned for
  `'heatmap'`; the condition now also covers `'none'`. A mode that shows no texture must
  not download one.
- **No map.** Both `TerrainMesh` variants resolve the texture three ways, ending at
  `null` for `'none'` — otherwise a previously loaded satellite texture keeps showing.
- **An explicit grey.** With no map, `meshStandardMaterial` would render bare white, so
  the terrain takes `TERRAIN_GREY`. Where a map *is* present the colour stays white,
  since `color` multiplies the map.

The relief comes entirely from shading, which is why nothing about the lights or shadow
setup changed. The heatmap legend stays gated on `'heatmap'`.

## The bug this feature walked into

The first implementation looked right and was wrong: the dropdown switched, the
buildings went grey, and **the terrain kept its satellite texture**.

Two react-three-fiber facts caused it, both worth writing down:

1. `map={texture || undefined}` — passing `undefined` does **not** clear a material
   property that is already set. R3F treats it as "no change".
2. Adding or removing a map changes the **shader program**, not just a uniform. Even
   assigning `material.map = null` needs the material rebuilt or `needsUpdate` set.

The fix is a `key` on the material that flips only when map *presence* changes:

```tsx
key={texture ? 'textured' : 'flat'}
map={texture}
```

So switching between two textures keeps the same material and just rebinds the sampler
(cheap), while switching to or from the grey model remounts it (correct). Both
directions are verified below, because a fix for one direction can easily break the
other.

## Incidental cleanup

The texture union was written out longhand in five places (`app/page.tsx`,
`ControlsPanel.tsx` twice, `CityscapeMap.tsx`, plus the real `TextureType`). Adding a
sixth member to five copies is exactly the maintenance hazard that would have bitten
later, so they all now import `TextureType`. Building and terrain greys moved to
`lib/displayColors.ts` so the two tones can be tuned against each other in one place.

## Verification

Production build, Chrome, Zürich `8.53, 47.36, 8.55, 47.38`, Cityscape mode
(2,685 buildings). A `PerformanceObserver` on `resource` counts requests by host.

| Action | style-tile requests | terrain-RGB requests |
|--------|--------------------|----------------------|
| Initial cityscape load (baseline) | 12 | 12 |
| **Switch to No Texture** | **0** | **0** |
| Switch back to Satellite | 12 (must refetch the texture) | **0** |

Zero on the switch is the wave's headline criterion; zero terrain requests in the last
row confirms perf Wave 1's split still holds — changing style never re-downloads
terrain.

Heatmap legend, counted as a positioned `.glass` panel whose heading is "Elevation
Heatmap":

| Mode | Legend |
|------|--------|
| Elevation Heatmap | **1** |
| No Texture | **0** |

Visual, both canvases:
- **Cityscape** (`CityscapeMap`): grey terrain and grey buildings, street layout and
  building volumes clearly separated by shading alone.
- **3D Map** (`MapCanvas`): grey terrain with the relief readable, no buildings — as
  that mode has none.
- Switching back to Satellite restores the imagery in both.

No console errors. `npm test` — 78 tests pass (unchanged; this feature adds no logic
that a unit test can meaningfully hold). `npx tsc --noEmit` clean; `npm run lint` shows
only the pre-existing `<img>` warning.

## Note on test coverage

No tests were added. The behaviour here is a material property and a fetch guard —
neither is meaningfully assertable without a WebGL context, and a test that only checked
"the union contains 'none'" would assert the implementation rather than the behaviour.
The request counts above are the real evidence, and the mode is visible at a glance if
it ever regresses.
