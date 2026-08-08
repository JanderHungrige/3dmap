---
generated: 2026-08-08
doc_count: 24
connection_count: 19
overlap_count: 5
---

# Connections

Generated from `.mdd/docs/*.md` frontmatter only.

## Path Tree

```
├── Cityscape
│   └── Buildings
│       ├── Buildings  13-building-geometry-builder  complete
│       ├── Buildings  14-merged-buildings-mesh  complete
│       └── Buildings  15-building-lifecycle-and-disposal  complete
├── Display
│   ├── Controls
│   │   └── Controls  19-controls-panel-ux  complete
│   └── Modes
│       └── Modes  16-no-texture-mode  complete
├── Export
│   ├── Printable
│   │   ├── Printable  17-printable-solid-builder  complete
│   │   └── Printable  18-printable-export-wiring  complete
│   └── Relief
│       ├── Relief  20-heightmap-codec  complete
│       ├── Relief  21-relief-render-script  complete
│       ├── Relief  22-memory-probe  complete
│       ├── Relief  23-render-container  complete
│       └── Relief  24-cost-calibration  complete
├── Platform
│   └── Deployment
│       ├── Deployment  01-standalone-build-health  complete
│       ├── Deployment  02-dockerfile  complete
│       ├── Deployment  03-local-compose  complete
│       ├── Deployment  04-dev-deployment-branch  complete
│       ├── Deployment  05-build-and-push-workflow  complete
│       ├── Deployment  06-deploy-compose-envfiles  complete
│       ├── Deployment  07-auto-deploy-cron  complete
│       └── Deployment  08-npm-proxy-hosts  complete
└── Terrain
    ├── Filtering
    │   ├── Filtering  09-fast-hampel-filter  complete
    │   └── Filtering  11-terrain-filter-worker  complete
    ├── Pipeline
    │   └── Pipeline  10-memoized-terrain-pipeline  complete
    └── Rendering
        └── Rendering  12-renderer-runtime-tuning  complete
```

## Dependency Graph

```mermaid
graph TD
  d01[01-standalone-build-health]:::complete
  d02[02-dockerfile]:::complete
  d03[03-local-compose]:::complete
  d04[04-dev-deployment-branch]:::complete
  d05[05-build-and-push-workflow]:::complete
  d06[06-deploy-compose-envfiles]:::complete
  d07[07-auto-deploy-cron]:::complete
  d08[08-npm-proxy-hosts]:::complete
  d09[09-fast-hampel-filter]:::complete
  d10[10-memoized-terrain-pipeline]:::complete
  d11[11-terrain-filter-worker]:::complete
  d12[12-renderer-runtime-tuning]:::complete
  d13[13-building-geometry-builder]:::complete
  d14[14-merged-buildings-mesh]:::complete
  d15[15-building-lifecycle-and-disposal]:::complete
  d16[16-no-texture-mode]:::complete
  d17[17-printable-solid-builder]:::complete
  d18[18-printable-export-wiring]:::complete
  d19[19-controls-panel-ux]:::complete
  d20[20-heightmap-codec]:::complete
  d21[21-relief-render-script]:::complete
  d22[22-memory-probe]:::complete
  d23[23-render-container]:::complete
  d24[24-cost-calibration]:::complete

  d02 --> d01
  d03 --> d02
  d04 --> d01
  d04 --> d02
  d04 --> d03
  d05 --> d04
  d06 --> d02
  d06 --> d05
  d07 --> d06
  d08 --> d07
  d10 --> d09
  d11 --> d09
  d11 --> d10
  d12 --> d10
  d14 --> d13
  d15 --> d14
  d18 --> d17
  d19 --> d18
  d21 --> d20
  d23 --> d21
  d24 --> d23
  d24 --> d22

  classDef complete fill:#00e5cc,color:#000
  classDef in_progress fill:#ffaa00,color:#000
  classDef draft fill:#888,color:#fff
  classDef deprecated fill:#555,color:#aaa
```

## Source File Overlap

Files referenced by 2+ docs:

| File | Docs |
|------|------|
| `components/CityscapeMap.tsx` | 14-merged-buildings-mesh, 15-building-lifecycle-and-disposal, 16-no-texture-mode, 18-printable-export-wiring |
| `components/MapCanvas.tsx` | 10-memoized-terrain-pipeline, 12-renderer-runtime-tuning, 16-no-texture-mode, 18-printable-export-wiring |
| `components/CanvasControls.tsx` | 12-renderer-runtime-tuning, 18-printable-export-wiring |
| `components/ControlsPanel.tsx` | 18-printable-export-wiring, 19-controls-panel-ux |
| `lib/buildingGeometry.ts` | 13-building-geometry-builder, 17-printable-solid-builder, 18-printable-export-wiring |

## Warnings

None. Every `depends_on` target exists, no cycles, every doc has a `path`.
