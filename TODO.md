# TODO / Backlog

Deferred work, roughly in priority order. Items here are **not** planned in detail —
promote one to an MDD wave (`/mdd plan-wave …`) when picking it up.

Active work lives in `.mdd/initiatives/` — currently
[`performance-optimization`](.mdd/initiatives/performance-optimization.md): Wave 1
(terrain pipeline + filter speed) is complete and live on dev; Wave 2 (cityscape
buildings overhaul) is planned.

---

## Performance

### 1. Buildings overhaul (cityscape mode) — PROMOTED to Wave 2 (2026-08-04)
> Now planned in
> [`performance-optimization-wave-2`](.mdd/waves/performance-optimization-wave-2.md).
> Measured baseline: Lower Manhattan = 10,540 buildings, 324,708 triangles,
> **21,080 draw calls/frame**. Kept here for context until that wave lands.

Every building is rendered as its own `<mesh>` with a freshly-constructed
`THREE.ExtrudeGeometry` and its own material, created **inline during render** and
never disposed (`components/CityscapeMap.tsx:457-476`, mapped at `:685`).

Consequences: thousands of draw calls per frame (doubled by shadow casting); all
building geometry is re-extruded on **every** re-render; discarded geometries leak
GPU memory over time.

Fix: memoize on the building data, merge geometries into a few batched meshes
(`BufferGeometryUtils.mergeGeometries`) or use `InstancedMesh`, share one material,
and dispose properly on unmount/change. Expect thousands of draw calls → a handful.

*No longer deferred:* the user confirmed on 2026-08-03, after Wave 1 went live on dev,
that cityscape mode is still computation-heavy.

### 2. Server-side buildings caching — the one genuinely server-bound item
`app/api/fetch-mapbox-buildings/route.ts` fetches and parses vector tiles, then clips
every polygon with Turf, on **every** request with no cache and no cap on feature
count. This runs on the Netcup host (2 vCore, shared with three other stacks), which is
weaker than a dev laptop — so this is the place where server CPU genuinely matters.

Fix: cache responses keyed by bounding box (in-memory LRU, or Next's route cache /
`revalidate`), and cap or simplify feature count for very large bboxes.

### 3. Quality/performance knobs (changes visual output — discuss first)
Each of these trades fidelity for speed, so they need a decision rather than a silent
change:
- Cap `dpr` (~1.5) on the R3F canvases.
- Reduce shadow maps from 2048² to 1024², or drop shadow casting on the terrain mesh.
- Fetch `@1x` tiles instead of `@2x`: `lib/tileStitcher.ts` requests 1024 px tiles and
  then draws them at 512 px (`:24`, `:65`) — 4× the bandwidth and decode cost for
  pixels that are thrown away.
- Adaptive mesh resolution (drop resolution while orbiting, restore when idle).

---

## Correctness / maintenance

### 0. Normalized-scale mode has a terrain/building scale mismatch
`app/page.tsx:24` hardcodes `useRealScale = true` ("Always use Real Scale mode"), which
is the only branch where terrain displacement and building base elevation share a scale
factor. In the `false` branch, terrain uses a computed `baseScale` (range normalised to
25% of plane width, offset by `minElevation`) while buildings use a fixed `0.01` with no
offset — a ~4x disagreement on a high-relief terrain, with buildings floating above the
ground. Harmless today because the branch is unreachable; **must be fixed before any UI
re-exposes normalized scale.** Found while building the printable solid (doc 17).

### 4. Rayshader render route is dead code — being replaced by the `rayshader-relief` initiative
`app/api/rayshader-render/route.ts` hardcodes a local-machine R path
(`/Users/jwh/miniconda3/envs/3dmap/bin/Rscript`) that cannot exist on the server, so the
route is unreachable in every deployed environment.

This is now an initiative rather than a TODO. Wave 1 (complete) built the renderer as a
separate, network-free container — no GPU and no mesa/OpenGL needed, because the script
is 2D only. Wave 2 (planned) puts an HTTP service in front of it and **deletes this
route**. See `.mdd/initiatives/rayshader-relief.md` and `RAYSHADER_SETUP.md`.

### 5. Dependency vulnerabilities
`npm audit` reports 16 vulnerabilities (7 moderate, 8 high, 1 critical) in the existing
tree. Not touched during the deploy work because `npm audit fix --force` can be
breaking. Needs a deliberate pass with the build re-verified afterwards.

### 6. `MapCanvas.tsx` / `CityscapeMap.tsx` duplication — mostly DONE in Wave 1
The shared terrain pipeline was extracted into `lib/useTerrainData.ts` +
`lib/useFilteredTerrain.ts` (doc 10), and `generateHeatmapTexture` into
`lib/heatmapTexture.ts`. MapCanvas is now 467 lines. **`CityscapeMap.tsx` is still 722
lines**, over the 300-line project limit — the remaining bulk is building extrusion
(Wave 2 moves it to `lib/buildingGeometry.ts`) and deck.gl camera sync.

---

## Docs / deploy loose ends

### 7. Sync `deploy/SERVER-SETUP.md` with what actually worked
The runbook still shows the original `crontab -e` instructions. Live rollout proved the
cron must run under **root's** crontab (the deploy user is not in the `docker` group)
with a `sleep 45` offset so its GHCR pulls don't collide with the sibling projects'
cron ticks (which fire at :00 and :30). `README.md` already documents the corrected
version — the runbook should match.

### 8. ~~Close out `docker-deploy` Wave 3~~ — DONE 2026-08-04
Wave 3 and the `docker-deploy` initiative are both `complete`. Live rollout confirmed:
both domains answer `200` on `/api/health`, and the cron auto-deploy was demonstrated
end to end during the `performance-optimization` waves (pushed bundle rolled onto the
host with no manual step).
