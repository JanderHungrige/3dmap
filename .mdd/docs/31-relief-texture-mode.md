---
id: 31-relief-texture-mode
title: Relief texture mode — 'relief' joins the dropdown, in both views
edition: 3dmap2
initiative: rayshader-relief
wave: rayshader-relief-wave-3
wave_status: complete
depends_on: [16-no-texture-mode]
relates: [16-no-texture-mode, 19-controls-panel-ux, 12-renderer-runtime-tuning, 33-relief-texture-pipeline]
source_files:
  - lib/terrainTexture.ts
  - lib/useTerrainData.ts
  - components/MapCanvas.tsx
  - components/CityscapeMap.tsx
  - components/ControlsPanel.tsx
routes: []
models: []
test_files:
  - lib/__tests__/terrainTexture.test.ts
data_flow: reads-existing
last_synced: 2026-08-08
status: complete
phase: all
mdd_version: 11
tags: [threejs, texture, display-mode, dropdown, rayshader, leva, ui]
path: Display/Modes
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues: []
sister_projects: []
---

# 31 — Relief texture mode

## Purpose

`TextureType` has no `'relief'` member, so there is nowhere to put a rendered relief even
once one exists. This feature adds the mode — the union entry, the dropdown label, the
no-fetch rule, and the resolution in **both** mesh variants — without needing a render to
exist yet.

It ships useful on its own: selecting it shows the grey model, which is the honest state
before anything has been rendered and a readable prompt to press Render.

## Architecture

Doc 16 established the shape when it added `'none'`, and this is that shape applied a
second time. One thing is done differently: the three-way resolution ternary existed
**twice**, once in `MapCanvas.tsx:206` and once in `CityscapeMap.tsx:223`. Adding a fourth
branch in two places is how the two views drift — exactly what the wave decided against
when it chose to support both. So the resolution moves to a pure function:

```
resolveTerrainTexture(textureType, { mapTexture, heatmapTexture, reliefTexture })
   'heatmap' → heatmapTexture
   'relief'  → reliefTexture   (null until doc 33 supplies one)
   'none'    → null
   otherwise → mapTexture
```

Both `TerrainMesh` variants call it. It takes plain values and returns a texture or null,
so the mapping is unit-testable without mounting a canvas — the first time this logic has
been testable at all.

`reliefTexture` arrives as a prop defaulting to `null`. That is what lets this feature
land before doc 33 exists: the wiring is complete and the value is simply always null, so
the mode renders the grey model.

## Business Rules

- **No fetch.** `useTerrainData`'s visual-texture effect early-returns for `'heatmap'` and
  `'none'` (`lib/useTerrainData.ts:129`); `'relief'` joins them. A mode that *replaces*
  the satellite texture must not download one — the initiative's "replaces rather than
  blends" decision, enforced at the fetch rather than at the sampler.
- **Both variants, always.** The Texture dropdown is shared between the two views. An
  entry that resolves in one and silently falls back in the other reads as a bug, so the
  resolver is shared rather than the branch being copied.
- **Grey, not stale.** With no relief rendered, the texture is `null` and the terrain
  takes `TERRAIN_GREY` — never the previously loaded satellite image. A stale texture
  under a "Rayshader Relief" label is a wrong image that looks right.
- **The material remount rule still holds.** `key={texture ? 'textured' : 'flat'}` stays:
  adding or removing a map changes the shader program, while swapping between two
  textures rebinds the sampler on the same material. Relief↔satellite is a swap; relief
  (null) ↔ satellite is a remount. Both are already handled by the existing key.
- **`invalidate()` on change.** `frameloop="demand"` (doc 12) means a texture swap is not
  a repaint. The existing effect keyed on `texture` covers relief for free, because the
  resolver's output *is* that dependency.

## Data Flow

Reads existing state only. `textureType` flows `app/page.tsx:21` → `ControlsPanel` →
`MapCanvas`/`CityscapeMap` → `TerrainMesh`. This feature adds one branch to how that value
is interpreted and one prop (`reliefTexture`) that is null until doc 33.

## Dependencies

- **16-no-texture-mode** — established the union-plus-three-behaviours pattern, the
  `TERRAIN_GREY` fallback, and the no-fetch early return this extends.

## Security

None. No input, no network, no storage.

## Verification (2026-08-08)

Confirmed in the running dev app, not only in unit tests:

- The Texture dropdown carries **7 entries**, "Rayshader Relief" among them.
- Switching to it issues **zero network fetches** — measured by wrapping `window.fetch`
  and switching modes, not inferred from the early-return's source.

Deferred to doc 33's verification, where there is an actual texture to look at: confirming
on-screen that the material's `map` is null and the terrain renders `TERRAIN_GREY`. R3F
keeps its scene in a separate reconciler tree from the DOM fiber, so the store is not
reachable from page JavaScript; the practical route to real pixels is the existing
`sceneExport` path, which renders on demand and returns a PNG. That check is more
meaningful once a relief exists to swap against.

## Known Issues

(none)

## Bugs

(none yet — populated by /mdd bug when issues are reported)
