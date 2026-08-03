---
id: 12-renderer-runtime-tuning
title: Renderer runtime tuning — lazy geometry, demand frameloop, on-demand capture
edition: 3dmap2
initiative: performance-optimization
wave: performance-optimization-wave-1
wave_status: complete
depends_on: [10-memoized-terrain-pipeline]
relates: [10-memoized-terrain-pipeline]
source_files:
  - components/MapCanvas.tsx
  - components/CityscapeMap.tsx
  - components/CanvasControls.tsx
routes: []
models: []
test_files: []
data_flow: reads-existing
last_synced: 2026-08-03
status: complete
phase: all
mdd_version: 11
tags: [react-three-fiber, threejs, frameloop, webgl, export, memory]
path: Terrain/Rendering
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues:
  - "The idle-fps saving from frameloop=\"demand\" could not be measured in the headless
    browser used for verification: it runs no render loop when the tab is not
    foregrounded (rAF fired 0 times, 0 WebGL draw calls even with frameloop=\"always\").
    Correctness was verified instead. Worth one look on a real foregrounded browser."
  - "JPEG export shares the exact captureDataURL path with PNG (only the MIME type and
    quality argument differ) but was not separately exercised — the Leva export-format
    control could not be driven through the automation harness."
sister_projects: []
---

# 12 — Renderer runtime tuning

## Purpose

Four cheap wins in the React Three Fiber setup, applied to both canvases. None of them
changes what is rendered — only how often and at what cost.

## 1. Lazy-init the geometry refs

```ts
const geometryRef = useRef<THREE.PlaneGeometry>(
  new THREE.PlaneGeometry(planeWidth, planeHeight, meshResolution, meshResolution)
);
```

`useRef(x)` evaluates `x` on **every** render and discards the result on all but the
first — so every render of `TerrainMesh` was allocating a full `PlaneGeometry` (up to
~1 M vertices at resolution 1024) and immediately throwing it away, unreferenced and
un-`dispose()`d. Now the ref starts `null` and the existing effect owns creation; the
mesh takes `geometryRef.current ?? undefined` so the first paint gets R3F's default
geometry for the one frame before the effect runs.

## 2. `frameloop="demand"`

An idle scene no longer re-renders at 60 fps. `frameloop={autoRotate ? 'always' : 'demand'}`
— auto-rotate genuinely needs a continuous loop, so the toggle switches the mode rather
than breaking rotation, exactly as the wave doc specified.

Demand mode's failure mode is stale frames: anything that mutates three.js objects
outside React's reconciler has to ask for a repaint. Four places do:

| Mutation | Where `invalidate()` is called |
|----------|-------------------------------|
| Geometry rebuilt on resolution change | end of the geometry effect |
| Vertex positions rewritten | end of the displacement effect |
| Texture swapped (style or heatmap) | effect keyed on the resolved `texture` |
| Camera reset on scale-mode change | `CameraReset` |

drei's `OrbitControls` already calls `invalidate()` on its change event, so camera
interaction needs nothing from us.

## 3. Drop `preserveDrawingBuffer: true`

That flag forces the driver to retain the backbuffer after **every** frame, on the
chance a `toDataURL()` might arrive. `CanvasControls` now renders explicitly and reads
back in the same task instead:

```ts
const captureDataURL = (type: string, quality?: number) => {
  gl.render(scene, camera);
  return gl.domElement.toDataURL(type, quality);
};
```

Same-task read-back is the only thing `toDataURL` actually requires; the flag existed
to paper over reads that happened later. This also works in demand mode, where the
buffer is otherwise guaranteed stale.

## 4. Per-pass `console.log`s

Already removed — see doc 10. They serialised large objects on every displacement and
referenced props the doc-10 refactor deleted, so they could not survive it.

## Verification

Production build, Chrome, alpine bbox, **auto-rotate off** so the canvas is genuinely
in `frameloop="demand"` for every check below.

**No stale frames.** Each mutation path was driven and the result screenshotted:
- Texture swap (Satellite → Streets): repainted, new texture visible, silhouette identical.
- Displacement (filter Hampel → None → Hampel): repainted both ways — raw spikes appeared,
  then disappeared. This is the same displacement effect and the same `invalidate()`
  call a height-slider change goes through.
- Geometry path shares the mechanism with the above.

**Export still works without `preserveDrawingBuffer`.** `<a download>` clicks were
intercepted and the resulting data URL decoded and sampled rather than downloaded:

```
terrain-map.png  2800x1800  4,397,734 bytes data URL
1403 distinct colours sampled, 1539 non-black samples
```

A blank or cleared framebuffer would give a single colour and zero non-black samples.
Captured with auto-rotate **off**, i.e. in demand mode — the case that would fail if
the read-back were not in the same task as the render.

`npm test` — 51 tests pass (39 parity, 7 progress-contract, 5 memoization).
`npx tsc --noEmit` clean; `npm run lint` shows only the pre-existing `<img>` warning.
No console errors across the session.

## What is not measured

The actual point of `frameloop="demand"` — fewer frames when idle — could not be
measured here. The headless browser used for verification does not run a render loop
when the tab is not foregrounded: a `requestAnimationFrame` heartbeat fired **zero**
times over ten seconds, and a patched `WebGLRenderingContext.drawElements` counted
**zero** draw calls even with `frameloop="always"`. Both modes therefore measure
identically at zero, which proves nothing either way. The change is correct (no stale
frames, verified above) and the mechanism is not in doubt, but the fps saving deserves
one look in a real foregrounded browser — recorded in `known_issues`.

Out of scope by explicit wave decision: shadow-map size, dpr caps and `@2x`→`@1x` tile
fetching, all of which change visual output and belong to the "quality knobs" item in
`TODO.md`.
