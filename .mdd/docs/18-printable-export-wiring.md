---
id: 18-printable-export-wiring
title: Printable export wiring — Save actually downloads the solid
edition: 3dmap2
initiative: display-and-export
wave: display-and-export-wave-3
wave_status: active
depends_on: [17-printable-solid-builder]
relates: [13-building-geometry-builder, 12-renderer-runtime-tuning, 16-no-texture-mode]
source_files:
  - lib/sceneExport.ts
  - components/CanvasControls.tsx
  - components/ControlsPanel.tsx
  - components/MapCanvas.tsx
  - components/CityscapeMap.tsx
  - lib/buildingGeometry.ts
  - app/page.tsx
routes: []
models: []
test_files:
  - lib/__tests__/sceneExport.test.ts
  - lib/__tests__/controlsPanelExport.test.tsx
  - lib/__tests__/buildingGeometry.test.ts
data_flow: .mdd/audits/flow-printable-export-wiring-2026-08-06.md
last_synced: 2026-08-06
status: complete
phase: all
mdd_version: 11
tags: [stl, obj, export, 3d-printing, threejs, manifold, leva, frameloop-demand]
path: Export/Printable
integration_contracts: []
satisfies_contracts:
  - from: 17-printable-solid-builder
    function: buildPrintableSolid
    when: "the user exports STL or OBJ"
    status: done
    verified_at: "lib/sceneExport.ts:116"
security_read_sites: []
known_issues:
  - "`Mesh Resolution`'s onChange still reads the `meshResolution` prop from the render
    that registered it, so the 'Ultra is heavy, continue?' confirm compares against a
    stale value. Same stale-closure class as the Save bug fixed here, but harmless — the
    worst case is the warning appearing when it need not. Not fixed, to keep this change
    scoped."
  - "A dense city is ~203,000 triangles / 10 MB of binary STL at 150 mm. It writes and
    re-parses fine, but no slicer has been timed on it yet — see Open Research in the
    wave doc. Terrain decimation is deliberately left to a later wave rather than
    smuggled in here."
sister_projects: []
---

# 18 — Printable export wiring

## Purpose

Wave 2 built a watertight solid but nothing in the app called it: the Save button still
exported `scene.children.find(… userData.isTerrain)` — one open sheet, no buildings.
This feature points STL and OBJ at `buildPrintableSolid`, adds the two settings that make
millimetres meaningful, and makes a failed export say so instead of logging to a console
nobody has open.

GLB is deliberately untouched. It exports the live scene and is a visualisation format,
not a print format.

## Architecture

```
ControlsPanel  ── Model size (mm) 150, Base thickness (mm) 3 ──┐
   (Save button)                                               │  passed as arguments
        │  onExportSTL(settings) / onExportOBJ(settings)       │  at click time
        ▼                                                      ▼
CanvasControls ──► lib/sceneExport.ts
                     collectPrintableGeometry(scene)
                       terrain   = traverse → userData.isTerrain
                       buildings = traverse → userData.isBuildings group's meshes
                     buildPrintableExportMesh(scene, settings)
                       → buildPrintableSolid (doc 17) → THREE.Mesh
                          │
                          ├── STLExporter { binary: true } → .stl
                          └── OBJExporter                  → .obj
```

The settings travel as **function arguments, not props**. The export callbacks are
created inside the R3F `<Canvas>` and handed upward (`onExportReady` → `app/page.tsx` →
`ControlsPanel`), and the Save button lives in `ControlsPanel` — the same component that
owns the two numbers. Making them parameters removes the entire
`page → MapCanvas/CityscapeMap → CanvasControls` prop chain. The two map components
change by exactly one line each: both re-declared the export shape inline in their own
props, so both now import the shared `CanvasExports` type instead.

`lib/sceneExport.ts` is a plain module that takes a `THREE.Object3D` and returns
geometry. It touches no DOM, so the whole selection-and-solid path is unit-testable in
the `node` vitest environment; `CanvasControls` keeps only blob creation and the download
click.

## Data Model

None — no persistence. The two settings are Leva component state and reset with the page.

## API Endpoints

None.

## Business Rules

- **Export contents follow the generated view.** The presence of the `isBuildings` group
  *is* the Cityscape case. *Generate 3D Map* → terrain solid only; *Generate Cityscape*
  → terrain solid + buildings. There is no separate export toggle, by product decision.
  The existing **Show Buildings** control still applies: buildings hidden on screen are
  absent from the group and therefore absent from the file, which is the intent —
  what you exported is what you were looking at.
- **Model size (mm)** — default **150**, range 20–500, applied to the model's *long*
  horizontal edge (`buildPrintableSolid` uses `max(x, z)` extent). The visible label is
  what makes STL's unitless convention concrete.
- **Base thickness (mm)** — default **3**, range 0.5–20, measured below the lowest
  terrain point.
- **STL and OBJ export the identical solid.** OBJ is no longer a bare surface.
- **GLB, PNG, JPEG, SVG are unchanged.**
- **No terrain in the scene → a visible error.** Previously
  `console.error('No terrain mesh found in scene')` and a Save button that silently did
  nothing. Now the collector returns a typed failure and `CanvasControls` surfaces the
  reason with `window.alert`, matching how the rest of the app reports failures.
- **The fallback is removed.** The old code fell back to
  `scene.children.find(c => c.type === 'Mesh')` — the first arbitrary mesh in the scene.
  Exporting an unrelated mesh as if it were the terrain is worse than reporting nothing
  to export.

## Data Flow

Full trace in `.mdd/audits/flow-printable-export-wiring-2026-08-06.md`. Summary:

| Value | Origin | Transport | Consumed |
|-------|--------|-----------|----------|
| `modelWidthMm` | Leva number, `ControlsPanel` | argument to `onExportSTL`/`onExportOBJ` | `scale = modelWidthMm / worldWidth`, `printableSolid.ts:225` |
| `baseThicknessMm` | Leva number, `ControlsPanel` | same | `baseY = bb.min.y − baseThicknessMm / scale`, `printableSolid.ts:226` |
| terrain geometry | `MapCanvas.tsx:258` / `CityscapeMap.tsx:250`, `userData.isTerrain` | `scene.traverse` | `PrintableSolidOptions.terrain` |
| building chunks | `Buildings.tsx:48`, `userData.isBuildings` group | `scene.traverse` | `PrintableSolidOptions.buildings` |

### `frameloop="demand"` (doc 12)

Geometry is CPU-side and current as soon as React has committed, so the export has no
frame dependency. The one frame-coupled value is `Object3D.matrixWorld`, refreshed during
a render — so `collectPrintableGeometry` calls `scene.updateMatrixWorld(true)` first and
an export from a fully idle canvas is identical to one taken mid-render. This is the
geometry counterpart of the existing image-export fix, which renders explicitly before
reading the framebuffer (`CanvasControls.tsx:33-36`).

The terrain needs no world matrix at all: `buildPrintableSolid` bakes the rotation itself
via `TERRAIN_MESH_MATRIX` (`printableSolid.ts:22`), which is exactly the
`rotation={[-Math.PI/2, 0, 0]}` both map components set. The building meshes carry no
transform, so their geometry is already the world space the builder expects; the
collector applies `matrixWorld` only when it is not identity, so a future wrapping
transform cannot silently break the export.

## Dependencies

- **17-printable-solid-builder** — `buildPrintableSolid`, `analyzeManifold`,
  `TERRAIN_MESH_MATRIX`. This feature is the call site doc 17 was waiting on.
- **13-building-geometry-builder** (indirect) — the merged chunks reaching the scene.
- **12-renderer-runtime-tuning** — `frameloop="demand"`, see above.

## Verification

The wave's success criteria are asserted against the **bytes that were written**, not
the geometry handed to the exporter — parsing the produced STL back with `STLLoader` and
running `analyzeManifold` on the result. That covers serialisation, winding, and any
normal re-derivation the exporter performs.

Resolved research question: `STLExporter` writes triangles in index-buffer order with the
source winding preserved (`STLExporter.js:80-101`), and derives each *face* normal from
that winding rather than from the geometry's vertex normals
(`STLExporter.js:154-159`). Vertices are written as `Float32`, and the solid's positions
are already a `Float32BufferAttribute`, so the round-trip is bit-exact and the check needs
no reordering tolerance.

## Security

Not applicable. No external input, no network, no filesystem, no persistence — a
client-side blob download from geometry the app itself generated.

## What the wiring found — a hole no unit test could see

The first STL the running app produced was **not** watertight: 8 boundary edges, all in
the plane `z = -75` (the model's own bbox edge), forming two closed 4-cycles at
`y = 1.126` and `y = 4.385`.

Isolating it by hiding the buildings gave a perfect ground solid — 0 boundary edges,
0 non-manifold edges, 150.0000 mm, positive volume — so the hole was one building.

`bboxClip` had shaved a building straddling the bounding box edge into a **sliver**:
a footprint roughly 1.3 mm wide and under 3e-5 plane units deep. `ExtrudeGeometry`
raised walls for it and earcut capped nothing, so it extruded into an open shell.
On screen it is a coplanar sliver nobody would notice.

Wave 2 added `capTriangulationIsComplete` for exactly this failure — but ran it only on
shapes **with interior rings**, as a deliberate cost saving. This footprint had no holes,
so the guard never looked at it. The fix runs the check on every polygon, and drops the
polygon outright when even the hole-free contour cannot be capped
(`lib/buildingGeometry.ts`, `droppedFootprints`). `npm run bench:buildings` shows no
build-time change and an identical triangle count on the 150-building fixture, so the
extra triangulation costs nothing measurable.

Worth recording *why* this survived Wave 2: the fixture's degenerate cases were all
interior rings, and no test built a scene from a bbox that cut through a real building.
Only the end-to-end check — on bytes the live app wrote, from a bbox chosen at random —
had a chance of hitting it.

## The second thing wiring found: Save only ever exported PNG

Reported from the running app — selecting STL and pressing Save downloaded
`terrain-map.png`.

`ControlsPanel` held the chosen format in `useState` and registered the button as
`'Save': button(() => handleExport())`. **Leva registers a button's callback once, on the
render that created it**, so `handleExport` closed over that first render's
`exportFormat` — permanently `'png'`. Reading the live app's fiber confirmed it exactly:
the Leva store said `stl`, the React state said `stl`, and Save still wrote a PNG.

So no format other than the default had *ever* been reachable from the UI. That is why
Wave 2 could truthfully say "nothing in the app calls this": the call existed, the button
could not get to it.

This is the same trap the print settings were already written around — the fix is to move
`exportFormat` into a ref as well, read at click time. The state is gone entirely; Leva
owns the displayed value, so nothing needed a re-render.

`lib/__tests__/controlsPanelExport.test.tsx` pins it: render the panel, drive
`levaStore.setValueAtPath('Export Format', …)` exactly as the dropdown does, click the
real Save button, assert which handler fired. Before the fix, 5 of its 6 cases failed and
the only passing one was "exports PNG by default".

This also retires the earlier claim that "select STL, then click Save" was a human-only
step — it is now covered by that test, and was additionally confirmed by hand in the
browser (dropdown → STL, model size 200 mm, real Save click → `terrain-map.stl`,
200.0000 mm, 0 boundary edges).

## Verification performed

Against the **production build** (`next build` + `next start`), Lower Manhattan bbox
`-74.017, 40.703, -74.005, 40.715`, blob captured from the app's own download path:

| Check | Result |
|-------|--------|
| Cityscape STL, boundary edges | **0** ✅ |
| Cityscape STL, signed volume | +273,950 mm³ ✅ |
| Cityscape STL, degenerate triangles | 0 ✅ |
| Buildings present in Cityscape STL | 203,208 tris vs 134,144 terrain-only ✅ |
| Buildings absent with the group hidden | 134,144 = 256²·2 + skirt + cap ✅ |
| Model width at 150 mm | 150.0000 mm ✅ |
| Model width at 220 mm | 220.0000 mm ✅ |
| Base thickness 3 → 8 mm | +2.455 mm at 150 mm-equivalent scale ✅ |
| OBJ faces vs STL triangles | 203,208 = 203,208 ✅ |
| Leva "Model size" slider → export settings | dragged to 444, ref read back 444 ✅ |
| Export with the canvas idle (`frameloop="demand"`) | works — no render needed ✅ |
| Dropdown → STL → real Save click | `terrain-map.stl`, 200.0000 mm, 0 boundary edges ✅ |

The 4,304 non-manifold edges in the Cityscape model are coincident faces between
touching buildings — expected, and exactly what doc 17 documents as meaningless on a
union of closed volumes. Slicers union them.

## Known Issues

See `known_issues` in the frontmatter: the Export Format dropdown is a human-only
verification step, and slicer behaviour on a ~203k-triangle model is still unmeasured.

## Bugs

(none yet — populated by /mdd bug when issues are reported)
