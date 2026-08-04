---
id: display-and-export-wave-1
title: "Wave 1: No-texture grey model mode"
initiative: display-and-export
initiative_version: 1
status: in_progress
depends_on: none
demo_state: "Selecting \"No Texture (Grey Model)\" renders terrain and buildings as a plain grey model whose relief is readable from shading alone, fetches zero map tiles, and leaves the terrain heightmap untouched."
created: 2026-08-04
hash: 9336f222
---

# Wave 1: No-texture grey model mode

## Demo-State
Selecting **"No Texture (Grey Model)"** renders terrain and buildings as a plain grey
model whose relief is readable from shading alone, fetches **zero** map tiles, and
leaves the terrain heightmap untouched.
*(This wave is not complete until this can be manually demonstrated.)*

## Success Criteria (measured, not impressions)

| Metric | Baseline (2026-08-04) | Target |
|--------|-----------------------|--------|
| `api.mapbox.com` style-tile requests when switching to No Texture | one stitched fetch (9+ tile requests) | **0** |
| Terrain-RGB requests on the switch | 0 (held from perf Wave 1) | **still 0** |
| Terrain filter runs on the switch | 0 (held from perf Wave 1) | **still 0** |
| Previously loaded satellite texture after switching | would remain mapped | **not visible** — material has no map |
| Heatmap legend in this mode | n/a | **absent** |
| Rendered relief | — | visible from shading; screenshot shows terrain contours and building volumes distinct |

The first three are read the same way as perf Wave 1: a `PerformanceObserver` on
`resource` counting requests by URL, plus the dev-only `[terrain] filter …` console line
that marks each filter pass.

## Features
| # | Feature | Doc | Status | Depends on |
|---|---------|-----|--------|------------|
| 1 | no-texture-mode | .mdd/docs/16-no-texture-mode.md | complete | — |

### 1. no-texture-mode
Add `'none'` to the `TextureType` union in `lib/useTerrainData.ts` and surface it in
`ControlsPanel.tsx` as **"No Texture (Grey Model)"**, alongside the existing texture
entries.

Three touch points, all small:

- **Skip the fetch.** `useTerrainData`'s visual-texture effect already early-returns for
  `'heatmap'` (`lib/useTerrainData.ts:126`); extend that condition. A mode that shows no
  texture must issue no request.
- **Resolve to no map.** Both `TerrainMesh` variants currently pick
  `textureType === 'heatmap' ? heatmapTexture : mapTexture`. This becomes a three-way
  choice ending in `null` for `'none'` — otherwise a previously loaded satellite texture
  keeps showing.
- **Give the material a grey.** With no map, `meshStandardMaterial` renders white; set an
  explicit terrain grey (start at `0xb8b8b8`, slightly darker than the buildings'
  existing `0xcccccc` so the two read apart under the same lighting). The height profile
  comes entirely from shading, so the existing lights and shadow setup must not change.

The heatmap legend stays gated on `'heatmap'` and must not appear here.

Deliberately **not** in scope: changing the canvas background. The user described "grey
on the grey base canvas"; the existing dark gradient already supplies that contrast, and
changing it would affect every other mode.

## Open Research
- Confirm the chosen greys separate terrain from buildings under the current two-light
  setup at a range of sun angles — if buildings vanish into the ground on flat terrain,
  the values need adjusting (or the buildings need a subtle edge treatment).
