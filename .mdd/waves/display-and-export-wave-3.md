---
id: display-and-export-wave-3
title: "Wave 3: Printable export wiring"
initiative: display-and-export
initiative_version: 1
status: planned
depends_on: display-and-export-wave-2
demo_state: "Choosing STL and clicking Save downloads a watertight solid at the model size shown in the controls — terrain only when the scene came from Generate 3D Map, terrain plus buildings when it came from Generate Cityscape — and re-loading the downloaded file confirms zero boundary edges."
created: 2026-08-04
hash: ffd9a7f0
---

# Wave 3: Printable export wiring

## Demo-State
Choosing **STL** and clicking **Save** downloads a watertight solid at the model size
shown in the controls — terrain only when the scene came from *Generate 3D Map*, terrain
plus buildings when it came from *Generate Cityscape (3D Buildings)* — and re-loading the
downloaded file confirms zero boundary edges.
*(This wave is not complete until this can be manually demonstrated.)*

## Success Criteria (measured, not impressions)

| Metric | Baseline (2026-08-04) | Target |
|--------|-----------------------|--------|
| Boundary edges in the **downloaded** STL | > 0 (open sheet) | **0** |
| Buildings in the STL, Cityscape mode | **absent** | **present**, triangle count matching the rendered chunks |
| Buildings in the STL, 3D Map mode | absent | **absent** (unchanged) |
| Model width in the downloaded file | arbitrary world units | **equal to the "Model size (mm)" control ± 0.01 mm** |
| OBJ export | terrain surface only, no buildings | **same solid as STL** |
| GLB export | whole live scene | **unchanged** |
| Export while the canvas is idle (`frameloop="demand"`) | — | **works** — export must not depend on a frame having just been drawn |

The manifold check runs on the **bytes that were written**, not on the geometry handed
to the exporter. That is the point of doing it here as well as in Wave 2: it covers
serialisation, winding and any normal re-derivation `STLExporter` performs.

## Features
| # | Feature | Doc | Status | Depends on |
|---|---------|-----|--------|------------|
| 1 | printable-export-wiring | — | planned | — |

### 1. printable-export-wiring
Point the existing STL and OBJ exports at the Wave 2 solid builder instead of
`scene.children.find(… userData.isTerrain)` (`CanvasControls.tsx:89`, `:114`).

- **Find the geometry through the scene, not one mesh.** Collect the terrain mesh and,
  when present, the building group tagged `userData.isBuildings` (added by perf Wave 2).
  The presence of that group *is* the Cityscape case, so export contents follow the view
  with no extra control — as decided with the user.
- **Expose the model size.** A "Model size (mm)" number in the controls panel, default
  **150 mm** across the long edge. The visible label is what makes STL's unitless
  convention concrete for the user.
- **Base thickness** as a second setting, default **3 mm**.
- **Keep GLB untouched** — it exports the live scene and is a visualisation format, not a
  print format.

Note the export path must keep working under `frameloop="demand"` (perf Wave 1, doc 12):
image export renders on demand before reading back, and geometry export must likewise not
assume a recent frame.

## Open Research
- Confirm whether `STLExporter`'s binary output preserves triangle order and winding, or
  re-derives normals — this determines whether the downloaded-file manifold check needs
  to tolerate reordering.
- A Manhattan model is ~325,000 terrain triangles plus a city of prisms. Establish what a
  real slicer does with that; if it is impractical, terrain-triangle reduction becomes its
  own wave rather than being smuggled in here.
- Decide what happens when the user exports before any terrain has loaded — today the
  export silently logs an error and produces nothing.
