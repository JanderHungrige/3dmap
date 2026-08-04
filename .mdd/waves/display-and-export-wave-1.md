---
id: display-and-export-wave-1
title: "Wave 1: Grey model mode & printable solid export"
initiative: display-and-export
initiative_version: 1
status: planned
depends_on: none
demo_state: "Selecting \"No Texture\" shows a grey model with the height profile and fetches no map tiles; exporting STL produces a watertight solid — terrain only from Generate 3D Map, terrain plus buildings from Generate Cityscape — at a stated size in millimetres."
created: 2026-08-04
hash: f07dff4a
---

# Wave 1: Grey model mode & printable solid export

## Demo-State
Selecting **"No Texture"** shows a grey model with the height profile and fetches no
map tiles; exporting STL produces a **watertight solid** — terrain only from *Generate
3D Map*, terrain plus buildings from *Generate Cityscape (3D Buildings)* — at a stated
size in millimetres.
*(This wave is not complete until this can be manually demonstrated.)*

## Success Criteria (measured, not impressions)

| Metric | Baseline (2026-08-04) | Target |
|--------|-----------------------|--------|
| Map-tile requests when "No Texture" is selected | one stitched style fetch per switch | **0** style tile requests |
| Terrain re-filters on a texture change | 0 (held from perf Wave 1) | **still 0** |
| Boundary edges in the exported mesh | **> 0** (open sheet — every edge of the plane's border) | **0** |
| Non-manifold edges (shared by ≠ 2 triangles) | n/a (already open) | **0** |
| Buildings present in exported STL, Cityscape mode | **absent** | **present**, triangle count matches the rendered chunks |
| Buildings present in exported STL, 3D Map mode | absent | **absent** (unchanged) |
| Exported model width | arbitrary world units (planeWidth = 10) | **configured mm ± 0.01 mm** |
| Base thickness under the lowest terrain point | none | **≥ configured minimum**, > 0 |

"Watertight" is checked numerically: build an edge map over the exported triangles and
assert every undirected edge is shared by exactly two triangles. That is the property a
slicer actually needs, and it is cheap to assert in a test — far more reliable than
eyeballing a preview.

## Features
| # | Feature | Doc | Status | Depends on |
|---|---------|-----|--------|------------|
| 1 | no-texture-mode | — | planned | — |
| 2 | printable-solid-builder | — | planned | — |
| 3 | printable-export-wiring | — | planned | printable-solid-builder |

### 1. no-texture-mode
Add `'none'` to the `TextureType` union in `lib/useTerrainData.ts` and surface it in
`ControlsPanel.tsx` as **"No Texture (Grey Model)"**, alongside the existing entries.

Three touch points, all small:

- **Skip the fetch.** `useTerrainData`'s visual-texture effect already early-returns for
  `'heatmap'` (`lib/useTerrainData.ts:126`); extend that condition. No network request
  should be made for a mode that shows no texture.
- **Resolve to no map.** Both `TerrainMesh` variants currently pick
  `textureType === 'heatmap' ? heatmapTexture : mapTexture`. This becomes a three-way
  choice ending in `null` for `'none'` — otherwise a previously-loaded satellite texture
  would keep showing.
- **Give the material a grey.** With no map, `meshStandardMaterial` renders white; set
  an explicit terrain grey (start at `0xb8b8b8`, slightly darker than the buildings'
  existing `0xcccccc` so the two read apart under the same lighting). The height profile
  comes entirely from shading, which is why the existing lights and shadows must not
  change.

The heatmap legend stays gated on `'heatmap'` and must not appear in this mode.

Deliberately **not** in scope: a background colour change. The user described "grey on
the grey base canvas" — the existing dark canvas gradient already provides that
contrast, and changing it would affect every other mode.

### 2. printable-solid-builder
A pure module, `lib/printableSolid.ts`, that turns the rendered terrain into a closed
manifold. No React, no renderer — so it can be tested properly.

Input: the displaced terrain `BufferGeometry` (the exact one on screen, so the print
matches the preview), plus optional building chunks and a target size in millimetres.

It must produce:
- **The terrain surface**, triangles unchanged.
- **Skirt walls** from the boundary ring of the plane grid straight down to a base
  plane at `minY − baseThickness`.
- **A bottom cap** closing the base plane.
- **Consistent outward winding** across all three, so normals do not flip at the seams.

Then a uniform scale from world units (`planeWidth = 10`) to the requested millimetre
width, applied to everything including the buildings.

Buildings are appended as-is: they are already closed prisms with the mesh transform
baked into their vertices (perf Wave 2, doc 13), so they arrive in the same coordinate
space and need no boolean union — slicers resolve overlapping closed volumes.

Tests: edge-manifold assertion on the terrain solid alone and with buildings; boundary
edge count 0; bounding-box width equals the requested mm within tolerance; base
thickness respected; a degenerate 2×2 grid does not throw; and the terrain triangles in
the output are unchanged from the input.

### 3. printable-export-wiring
Point the existing STL and OBJ exports at the solid builder instead of
`scene.children.find(… userData.isTerrain)`.

- **Find the geometry through the scene, not a single mesh.** Collect the terrain mesh
  and — when present — the building group tagged `userData.isBuildings` (perf Wave 2
  added that marker). Presence of the group is exactly the *Generate Cityscape* case, so
  the export contents follow the view with no extra control, as decided.
- **Expose the model size.** A "Model size (mm)" number in the controls panel, default
  **150 mm** across the long edge. The label is what makes STL's unitless convention
  visible to the user.
- **Base thickness** as a second setting, default **3 mm**, so the model has something
  to sit on.
- **Keep GLB untouched** — it exports the live scene and is a visualisation format.

Verification must include loading the exported STL back in and re-asserting
manifoldness, so the check covers the serialisation, not just the builder's in-memory
geometry.

## Open Research
- Confirm whether `STLExporter` binary output preserves triangle order and winding
  exactly, or whether it re-derives normals — the manifold check must run on what is
  actually written to the file, not on the geometry handed to the exporter.
- Establish whether the skirt should drop from the terrain's *boundary vertices* or from
  a rectangle at the bbox edges. They differ once displacement moves the border
  vertices vertically; the former guarantees a seam with no gaps, the latter gives a
  cleaner straight-sided model. Decide by building both and looking at the seam.
- Check what a real slicer says about a model with ~325,000 terrain triangles plus a
  city of building prisms — triangle count may need reduction before this is practical
  to print, which would become its own feature.
