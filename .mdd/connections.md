---
generated: 2026-08-09
doc_count: 39
connection_count: 58
overlap_count: 26
---

# Path Tree

- Cityscape/Buildings
  ├── 13-building-geometry-builder  complete
  ├── 14-merged-buildings-mesh  complete
  └── 15-building-lifecycle-and-disposal  complete
- Deploy/Relief
  ├── 35-relief-deploy-stack  complete
  ├── 37-relief-rollout  complete
  └── 38-relief-resource-limits  in_progress
- Display/Controls
  └── 19-controls-panel-ux  complete
- Display/Modes
  ├── 16-no-texture-mode  complete
  └── 31-relief-texture-mode  complete
- Display/Relief
  ├── 32-relief-quality-control  complete
  ├── 33-relief-texture-pipeline  complete
  ├── 34-relief-alignment-proof  complete
  └── 36-retire-poster-view  complete
- Export/Printable
  ├── 17-printable-solid-builder  complete
  └── 18-printable-export-wiring  complete
- Export/Relief
  ├── 20-heightmap-codec  complete
  ├── 21-relief-render-script  complete
  ├── 22-memory-probe  complete
  ├── 23-render-container  complete
  ├── 24-cost-calibration  complete
  ├── 25-quality-ladder  complete
  ├── 26-relief-cache  complete
  ├── 27-relief-service-api  complete
  ├── 28-render-job-queue  complete
  ├── 29-app-relief-client  complete
  └── 30-heightmap-export  complete
- Meta/Schema
  └── 00-frontmatter-spec  complete
- Platform/Deployment
  ├── 01-standalone-build-health  complete
  ├── 02-dockerfile  complete
  ├── 03-local-compose  complete
  ├── 04-dev-deployment-branch  complete
  ├── 05-build-and-push-workflow  complete
  ├── 06-deploy-compose-envfiles  complete
  ├── 07-auto-deploy-cron  complete
  └── 08-npm-proxy-hosts  complete
- Terrain/Filtering
  ├── 09-fast-hampel-filter  complete
  └── 11-terrain-filter-worker  complete
- Terrain/Pipeline
  └── 10-memoized-terrain-pipeline  complete
- Terrain/Rendering
  └── 12-renderer-runtime-tuning  complete

# Dependency Graph

```mermaid
graph TD
  D00["00-frontmatter-spec"]:::complete
  D01["01-standalone-build-health"]:::complete
  D02["02-dockerfile"]:::complete
  D03["03-local-compose"]:::complete
  D04["04-dev-deployment-branch"]:::complete
  D05["05-build-and-push-workflow"]:::complete
  D06["06-deploy-compose-envfiles"]:::complete
  D07["07-auto-deploy-cron"]:::complete
  D08["08-npm-proxy-hosts"]:::complete
  D09["09-fast-hampel-filter"]:::complete
  D10["10-memoized-terrain-pipeline"]:::complete
  D11["11-terrain-filter-worker"]:::complete
  D12["12-renderer-runtime-tuning"]:::complete
  D13["13-building-geometry-builder"]:::complete
  D14["14-merged-buildings-mesh"]:::complete
  D15["15-building-lifecycle-and-disposal"]:::complete
  D16["16-no-texture-mode"]:::complete
  D17["17-printable-solid-builder"]:::complete
  D18["18-printable-export-wiring"]:::complete
  D19["19-controls-panel-ux"]:::complete
  D20["20-heightmap-codec"]:::complete
  D21["21-relief-render-script"]:::complete
  D22["22-memory-probe"]:::complete
  D23["23-render-container"]:::complete
  D24["24-cost-calibration"]:::complete
  D25["25-quality-ladder"]:::complete
  D26["26-relief-cache"]:::complete
  D27["27-relief-service-api"]:::complete
  D28["28-render-job-queue"]:::complete
  D29["29-app-relief-client"]:::complete
  D30["30-heightmap-export"]:::complete
  D31["31-relief-texture-mode"]:::complete
  D32["32-relief-quality-control"]:::complete
  D33["33-relief-texture-pipeline"]:::complete
  D34["34-relief-alignment-proof"]:::complete
  D35["35-relief-deploy-stack"]:::complete
  D36["36-retire-poster-view"]:::complete
  D37["37-relief-rollout"]:::complete
  D38["38-relief-resource-limits"]:::in_progress
  D01 --> D02
  D02 --> D03
  D01 --> D04
  D02 --> D04
  D03 --> D04
  D04 --> D05
  D02 --> D06
  D05 --> D06
  D06 --> D07
  D07 --> D08
  D09 --> D10
  D09 --> D11
  D10 --> D11
  D10 --> D12
  D13 --> D14
  D14 --> D15
  D17 --> D18
  D18 --> D19
  D20 --> D21
  D21 --> D23
  D23 --> D24
  D22 --> D24
  D22 --> D25
  D24 --> D25
  D20 --> D26
  D21 --> D26
  D25 --> D27
  D26 --> D27
  D22 --> D27
  D23 --> D27
  D27 --> D28
  D26 --> D28
  D21 --> D28
  D27 --> D29
  D28 --> D29
  D20 --> D29
  D20 --> D30
  D29 --> D30
  D16 --> D31
  D25 --> D32
  D29 --> D32
  D19 --> D32
  D30 --> D33
  D31 --> D33
  D32 --> D33
  D29 --> D33
  D33 --> D34
  D30 --> D34
  D21 --> D34
  D06 --> D35
  D23 --> D35
  D29 --> D35
  D33 --> D36
  D35 --> D37
  D07 --> D37
  D35 --> D38
  D22 --> D38
  D24 --> D38
  classDef complete fill:#00e5cc,color:#000
  classDef in_progress fill:#ffaa00,color:#000
  classDef draft fill:#888,color:#fff
  classDef deprecated fill:#555,color:#aaa
```

# Source File Overlap

- `.github/workflows/deploy.yml` — 05-build-and-push-workflow, 06-deploy-compose-envfiles
- `Dockerfile` — 02-dockerfile, 06-deploy-compose-envfiles
- `Dockerfile.renderer` — 23-render-container, 27-relief-service-api
- `app/page.tsx` — 01-standalone-build-health, 16-no-texture-mode, 18-printable-export-wiring, 19-controls-panel-ux, 33-relief-texture-pipeline, 36-retire-poster-view
- `components/Buildings.tsx` — 14-merged-buildings-mesh, 15-building-lifecycle-and-disposal, 16-no-texture-mode
- `components/CanvasControls.tsx` — 01-standalone-build-health, 12-renderer-runtime-tuning, 18-printable-export-wiring
- `components/CityscapeMap.tsx` — 10-memoized-terrain-pipeline, 11-terrain-filter-worker, 12-renderer-runtime-tuning, 14-merged-buildings-mesh, 16-no-texture-mode, 18-printable-export-wiring, 30-heightmap-export, 31-relief-texture-mode, 33-relief-texture-pipeline
- `components/ControlsPanel.tsx` — 16-no-texture-mode, 18-printable-export-wiring, 19-controls-panel-ux, 31-relief-texture-mode, 32-relief-quality-control
- `components/MapCanvas.tsx` — 10-memoized-terrain-pipeline, 11-terrain-filter-worker, 12-renderer-runtime-tuning, 16-no-texture-mode, 18-printable-export-wiring, 30-heightmap-export, 31-relief-texture-mode, 33-relief-texture-pipeline
- `deploy/.env.dev.example` — 06-deploy-compose-envfiles, 35-relief-deploy-stack
- `deploy/.env.prod.example` — 06-deploy-compose-envfiles, 35-relief-deploy-stack, 38-relief-resource-limits
- `deploy/SERVER-SETUP.md` — 08-npm-proxy-hosts, 35-relief-deploy-stack, 37-relief-rollout
- `deploy/auto-deploy.sh` — 07-auto-deploy-cron, 37-relief-rollout
- `deploy/compose.app.yml` — 06-deploy-compose-envfiles, 35-relief-deploy-stack
- `deploy/crontab.example` — 07-auto-deploy-cron, 37-relief-rollout
- `docker-compose.yml` — 03-local-compose, 29-app-relief-client
- `lib/buildingGeometry.ts` — 13-building-geometry-builder, 15-building-lifecycle-and-disposal, 17-printable-solid-builder, 18-printable-export-wiring
- `lib/terrainFilters.ts` — 09-fast-hampel-filter, 11-terrain-filter-worker
- `lib/useMergedBuildings.ts` — 14-merged-buildings-mesh, 15-building-lifecycle-and-disposal
- `lib/useReliefTexture.ts` — 33-relief-texture-pipeline, 34-relief-alignment-proof
- `lib/useTerrainData.ts` — 10-memoized-terrain-pipeline, 11-terrain-filter-worker, 16-no-texture-mode, 31-relief-texture-mode
- `scripts/calibrate.sh` — 24-cost-calibration, 25-quality-ladder
- `scripts/r/fit_cost_model.R` — 24-cost-calibration, 25-quality-ladder
- `scripts/r/heightmap.R` — 20-heightmap-codec, 34-relief-alignment-proof
- `scripts/r/relief.R` — 21-relief-render-script, 28-render-job-queue, 34-relief-alignment-proof
- `scripts/r/serve.R` — 27-relief-service-api, 28-render-job-queue

# Warnings

(none)
