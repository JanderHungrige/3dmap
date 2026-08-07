---
id: display-and-export-wave-3
title: "Wave 3: Printable export wiring"
initiative: display-and-export
initiative_version: 1
status: in_progress
depends_on: display-and-export-wave-2
demo_state: "Choosing STL and clicking Save downloads a watertight solid at the model size shown in the controls — terrain only when the scene came from Generate 3D Map, terrain plus buildings when it came from Generate Cityscape — and re-loading the downloaded file confirms zero boundary edges."
created: 2026-08-04
hash: b4a613ed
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
| 1 | printable-export-wiring | .mdd/docs/18-printable-export-wiring.md | complete | — |
| 2 | controls-panel-ux | .mdd/docs/19-controls-panel-ux.md | complete | printable-export-wiring |

Feature 2 was added mid-wave from user feedback on the running app: show the millimetre
settings only for the formats that use them, remember the last bounding box, and put the
panel in the app's gold rather than Leva's blue.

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

- **[answered]** `STLExporter`'s binary output preserves triangle order and winding —
  it iterates the index buffer in order (`STLExporter.js:80-101`) — and derives each
  *face* normal from that winding rather than from the geometry's vertex normals
  (`:154-159`). Vertices are written as `Float32` and the solid's positions are already
  a `Float32BufferAttribute`, so the round-trip is bit-exact. The check needs **no**
  reordering tolerance; a test asserts vertex-for-vertex identity on the first triangle.
- **[still open — human step]** A Lower Manhattan Cityscape at 150 mm writes 203,208
  triangles / 10.2 MB of binary STL. It re-parses cleanly, but no slicer has been timed
  on it. If that turns out impractical, terrain-triangle reduction becomes its own wave
  rather than being smuggled in here.
- **[answered]** Exporting before terrain has loaded now reports
  *"No terrain in the scene yet — generate a map before exporting a printable file."*
  via `window.alert`, instead of a silent `console.error`. The old
  `|| scene.children.find(c => c.type === 'Mesh')` fallback — which would export the
  first arbitrary mesh as if it were the terrain — is removed.

## Found while wiring — 2: Save only ever exported PNG

Reported from the running app. `ControlsPanel` kept the chosen format in `useState`, and
Leva registers a `button`'s callback **once**, on the render that created it — so Save's
closure held the initial `'png'` forever. Picking STL updated the dropdown and the state
and still downloaded `terrain-map.png`; no format but the default had ever been reachable
from the UI. Fixed by moving `exportFormat` into a ref read at click time, pinned by
`lib/__tests__/controlsPanelExport.test.tsx` (5 of its 6 cases failed before the fix).

## Found while wiring — 1

The first STL the running app produced had **8 boundary edges**, all in the plane
`z = -75`. Cause: `bboxClip` shaved a building straddling the bbox edge into a sliver,
which `ExtrudeGeometry` extruded into an open shell. Wave 2's `capTriangulationIsComplete`
guard only ran on shapes with interior rings, so it never looked. Fixed in
`lib/buildingGeometry.ts` — the check now runs on every polygon, and uncappable footprints
are dropped. No unit test could have caught this; it needed an end-to-end run on a real
bbox. Full write-up in doc 18.
