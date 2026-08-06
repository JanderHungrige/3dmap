---
generated: 2026-08-06
doc_count: 17
connection_count: 16
overlap_count: 11
---

# Path Tree

```
Cityscape
└── Buildings
    ├── 13-building-geometry-builder        complete
    ├── 14-merged-buildings-mesh            complete
    └── 15-building-lifecycle-and-disposal  complete
Display
└── Modes
    └── 16-no-texture-mode  complete
Export
└── Printable
    └── 17-printable-solid-builder  complete
Platform
└── Deployment
    ├── 01-standalone-build-health  complete
    ├── 02-dockerfile               complete
    ├── 03-local-compose            complete
    ├── 04-dev-deployment-branch    complete
    ├── 05-build-and-push-workflow  complete
    ├── 06-deploy-compose-envfiles  complete
    ├── 07-auto-deploy-cron         complete
    └── 08-npm-proxy-hosts          complete
Terrain
├── Filtering
│   ├── 09-fast-hampel-filter     complete
│   └── 11-terrain-filter-worker  complete
├── Pipeline
│   └── 10-memoized-terrain-pipeline  complete
└── Rendering
    └── 12-renderer-runtime-tuning  complete
```

# Dependency Graph

```mermaid
graph TD
  classDef complete fill:#00e5cc,color:#000
  classDef in_progress fill:#ffaa00,color:#000
  classDef draft fill:#888,color:#fff
  classDef deprecated fill:#555,color:#aaa
  n13["13-building-geometry-builder"]:::complete
  n14["14-merged-buildings-mesh"]:::complete
  n15["15-building-lifecycle-and-disposal"]:::complete
  n16["16-no-texture-mode"]:::complete
  n17["17-printable-solid-builder"]:::complete
  n01["01-standalone-build-health"]:::complete
  n02["02-dockerfile"]:::complete
  n03["03-local-compose"]:::complete
  n04["04-dev-deployment-branch"]:::complete
  n05["05-build-and-push-workflow"]:::complete
  n06["06-deploy-compose-envfiles"]:::complete
  n07["07-auto-deploy-cron"]:::complete
  n08["08-npm-proxy-hosts"]:::complete
  n09["09-fast-hampel-filter"]:::complete
  n11["11-terrain-filter-worker"]:::complete
  n10["10-memoized-terrain-pipeline"]:::complete
  n12["12-renderer-runtime-tuning"]:::complete
  n13 --> n14
  n14 --> n15
  n01 --> n02
  n02 --> n03
  n01 --> n04
  n02 --> n04
  n03 --> n04
  n04 --> n05
  n02 --> n06
  n05 --> n06
  n06 --> n07
  n07 --> n08
  n09 --> n11
  n10 --> n11
  n09 --> n10
  n10 --> n12
```

# Source File Overlap

| Source file | Docs |
|-------------|------|
| `.github/workflows/deploy.yml` | 05-build-and-push-workflow, 06-deploy-compose-envfiles |
| `Dockerfile` | 02-dockerfile, 06-deploy-compose-envfiles |
| `app/page.tsx` | 16-no-texture-mode, 01-standalone-build-health |
| `components/Buildings.tsx` | 14-merged-buildings-mesh, 15-building-lifecycle-and-disposal, 16-no-texture-mode |
| `components/CanvasControls.tsx` | 01-standalone-build-health, 12-renderer-runtime-tuning |
| `components/CityscapeMap.tsx` | 14-merged-buildings-mesh, 16-no-texture-mode, 11-terrain-filter-worker, 10-memoized-terrain-pipeline, 12-renderer-runtime-tuning |
| `components/MapCanvas.tsx` | 16-no-texture-mode, 11-terrain-filter-worker, 10-memoized-terrain-pipeline, 12-renderer-runtime-tuning |
| `lib/buildingGeometry.ts` | 13-building-geometry-builder, 15-building-lifecycle-and-disposal, 17-printable-solid-builder |
| `lib/terrainFilters.ts` | 09-fast-hampel-filter, 11-terrain-filter-worker |
| `lib/useMergedBuildings.ts` | 14-merged-buildings-mesh, 15-building-lifecycle-and-disposal |
| `lib/useTerrainData.ts` | 16-no-texture-mode, 11-terrain-filter-worker, 10-memoized-terrain-pipeline |

# Warnings

(none)
