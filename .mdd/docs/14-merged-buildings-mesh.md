---
id: 14-merged-buildings-mesh
title: Merged buildings mesh — 21,080 draw calls to 8, and memoized
edition: 3dmap2
initiative: performance-optimization
wave: performance-optimization-wave-2
wave_status: complete
depends_on: [13-building-geometry-builder]
relates: [13-building-geometry-builder, 15-building-lifecycle-and-disposal]
source_files:
  - components/Buildings.tsx
  - lib/useMergedBuildings.ts
  - components/CityscapeMap.tsx
routes: []
models: []
test_files:
  - lib/__tests__/useMergedBuildings.test.tsx
data_flow: reads-existing
last_synced: 2026-08-04
status: complete
phase: all
mdd_version: 11
tags: [react-three-fiber, threejs, memoization, buildings, cityscape, draw-calls, performance]
path: Cityscape/Buildings
integration_contracts:
  - from: 13-building-geometry-builder
    function: buildMergedBuildings
    when: "the cityscape needs building geometry for the current bbox and scale settings"
    status: done
    verified_at: "lib/useMergedBuildings.ts:58"
satisfies_contracts: []
security_read_sites: []
known_issues:
  - "Draw calls could not be counted in the headless verification browser — it runs no
    render loop when the tab is not foregrounded, so patched WebGL draw entry points
    register zero calls. The 21,080 -> 8 figure is derived from the geometry (mesh count
    x 2 for the shadow pass), which is exact, but a live gl.info.render.calls reading on
    a real browser is still worth one look. Same limitation as doc 12."
  - "Geometry disposal is not in this feature — doc 15 adds it."
sister_projects: []
---

# 14 — Merged buildings mesh

## Purpose

Doc 13 built the merging machinery. This feature puts it on screen: `CityscapeMap` no
longer renders one `<mesh>` per building.

## What changed

```
before   {buildings.features.map(f => <Building … />)}   10,540 meshes
                                                        10,540 ExtrudeGeometry
                                                        10,540 materials
                                                        rebuilt on every render

after    <Buildings … />                                4 merged meshes
                                                        1 shared material
                                                        rebuilt only when the geometry
                                                        inputs change
```

`components/Buildings.tsx` is a thin react-three-fiber wrapper: it owns the single
shared `meshStandardMaterial` (`0xcccccc`, roughness `0.7`, metalness `0.1` — the same
values every per-building material had), renders one mesh per chunk, and calls
`invalidate()` when the geometry swaps, because Wave 1 put the canvas in
`frameloop="demand"` and a geometry swap is not a repaint on its own.

The memoization lives in `lib/useMergedBuildings.ts`, deliberately **free of any
react-three-fiber import**. That is not tidiness — it is what makes the wave's second
success criterion testable at all. A hook that calls `useThree` needs a WebGL context,
which jsdom does not have; this one can be rendered in a plain test.

Its dependency list is the whole point, and what is *absent* matters most: texture type,
loading flags, filter method and filter progress never reach it.

Removing the old code took 175 lines out of `CityscapeMap.tsx` (`latLonTo3D`,
`polygonToShape` and the `Building` component all now live in `lib/buildingGeometry.ts`),
bringing it from 722 to **559 lines**.

## Verification

**Draw calls and triangles** (`npm run bench:buildings`, real Lower Manhattan payload,
10,540 buildings):

| approach | draw calls | triangles | build |
|----------|-----------|-----------|-------|
| per-building | **21,080** | 324,708 | 118 ms |
| merged chunks | **8** | 324,708 | 154 ms |

Against the wave's targets: "< 20 draw calls" — **8**. "Triangles unchanged" —
324,708 both sides.

**Memoization** — `lib/__tests__/useMergedBuildings.test.tsx` renders the hook and
re-renders it **20 times** with a changed unrelated prop (standing in for exactly one
filter run's progress ticks), asserting the builder ran **once**. It also asserts the
rebuild *does* happen for height exaggeration, scale mode, new building data and new
terrain — so the memo is live, not dead. 6 tests.

**Visual** — verified in the production build against two real cities:

- Zürich centre (2,685 buildings): buildings sit correctly on the terrain, street
  layout and lake read correctly, shadows present.
- Lower Manhattan (10,540 buildings): the full skyline renders — towers, street grid,
  piers — with shadows, on the satellite-textured terrain.

No console errors in either.

That the *image* is unchanged is guaranteed more strongly than by screenshot comparison:
doc 13's parity test asserts the merged vertex stream is bit-identical to the
per-building stream, and the material parameters are unchanged, so the two paths submit
the same triangles with the same shading.

`npm test` — 72 tests pass. `npx tsc --noEmit` clean; `npm run lint` shows only the
pre-existing `<img>` warning.

## What could not be measured

`gl.info.render.calls` was not readable in the verification browser. It runs no render
loop while the tab is unfocused: patching `drawElements`/`drawArrays` on both WebGL
context prototypes and then forcing a resize registered **zero** draw calls, so the
counter cannot distinguish before from after. The 21,080 → 8 figure is arithmetic on
the geometry (one mesh per building, doubled for the shadow pass) rather than a reading
from the renderer, which makes it exact but worth corroborating once on a real browser.
Recorded in `known_issues`, same as doc 12's frameloop caveat.
