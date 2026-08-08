---
generated: 2026-08-08
doc_count: 30
connection_count: 36
overlap_count: 18
---

# Path Tree

- Cityscape/Buildings
  ├── 13-building-geometry-builder  complete
  ├── 14-merged-buildings-mesh  complete
  ├── 15-building-lifecycle-and-disposal  complete
- Display/Controls
  ├── 19-controls-panel-ux  complete
- Display/Modes
  ├── 16-no-texture-mode  complete
- Export/Printable
  ├── 17-printable-solid-builder  complete
  ├── 18-printable-export-wiring  complete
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
- Meta/Schema
  ├── 00-frontmatter-spec  complete
- Platform/Deployment
  ├── 01-standalone-build-health  complete
  ├── 02-dockerfile  complete
  ├── 03-local-compose  complete
  ├── 04-dev-deployment-branch  complete
  ├── 05-build-and-push-workflow  complete
  ├── 06-deploy-compose-envfiles  complete
  ├── 07-auto-deploy-cron  complete
  ├── 08-npm-proxy-hosts  complete
- Terrain/Filtering
  ├── 09-fast-hampel-filter  complete
  ├── 11-terrain-filter-worker  complete
- Terrain/Pipeline
  ├── 10-memoized-terrain-pipeline  complete
- Terrain/Rendering
  ├── 12-renderer-runtime-tuning  complete

## Dependency Graph (Mermaid)
```mermaid
graph TD
  classDef complete fill:#00e5cc,color:#000
  classDef in_progress fill:#ffaa00,color:#000
  classDef draft fill:#888,color:#fff
  classDef deprecated fill:#555,color:#aaa
  n_00_frontmatter_spec["00-frontmatter-spec"]:::complete
  n_01_standalone_build_health["01-standalone-build-health"]:::complete
  n_02_dockerfile["02-dockerfile"]:::complete
  n_03_local_compose["03-local-compose"]:::complete
  n_04_dev_deployment_branch["04-dev-deployment-branch"]:::complete
  n_05_build_and_push_workflow["05-build-and-push-workflow"]:::complete
  n_06_deploy_compose_envfiles["06-deploy-compose-envfiles"]:::complete
  n_07_auto_deploy_cron["07-auto-deploy-cron"]:::complete
  n_08_npm_proxy_hosts["08-npm-proxy-hosts"]:::complete
  n_09_fast_hampel_filter["09-fast-hampel-filter"]:::complete
  n_10_memoized_terrain_pipeline["10-memoized-terrain-pipeline"]:::complete
  n_11_terrain_filter_worker["11-terrain-filter-worker"]:::complete
  n_12_renderer_runtime_tuning["12-renderer-runtime-tuning"]:::complete
  n_13_building_geometry_builder["13-building-geometry-builder"]:::complete
  n_14_merged_buildings_mesh["14-merged-buildings-mesh"]:::complete
  n_15_building_lifecycle_and_disposal["15-building-lifecycle-and-disposal"]:::complete
  n_16_no_texture_mode["16-no-texture-mode"]:::complete
  n_17_printable_solid_builder["17-printable-solid-builder"]:::complete
  n_18_printable_export_wiring["18-printable-export-wiring"]:::complete
  n_19_controls_panel_ux["19-controls-panel-ux"]:::complete
  n_20_heightmap_codec["20-heightmap-codec"]:::complete
  n_21_relief_render_script["21-relief-render-script"]:::complete
  n_22_memory_probe["22-memory-probe"]:::complete
  n_23_render_container["23-render-container"]:::complete
  n_24_cost_calibration["24-cost-calibration"]:::complete
  n_25_quality_ladder["25-quality-ladder"]:::complete
  n_26_relief_cache["26-relief-cache"]:::complete
  n_27_relief_service_api["27-relief-service-api"]:::complete
  n_28_render_job_queue["28-render-job-queue"]:::complete
  n_29_app_relief_client["29-app-relief-client"]:::complete
  n_01_standalone_build_health --> n_02_dockerfile
  n_02_dockerfile --> n_03_local_compose
  n_01_standalone_build_health --> n_04_dev_deployment_branch
  n_02_dockerfile --> n_04_dev_deployment_branch
  n_03_local_compose --> n_04_dev_deployment_branch
  n_04_dev_deployment_branch --> n_05_build_and_push_workflow
  n_02_dockerfile --> n_06_deploy_compose_envfiles
  n_05_build_and_push_workflow --> n_06_deploy_compose_envfiles
  n_06_deploy_compose_envfiles --> n_07_auto_deploy_cron
  n_07_auto_deploy_cron --> n_08_npm_proxy_hosts
  n_09_fast_hampel_filter --> n_10_memoized_terrain_pipeline
  n_09_fast_hampel_filter --> n_11_terrain_filter_worker
  n_10_memoized_terrain_pipeline --> n_11_terrain_filter_worker
  n_10_memoized_terrain_pipeline --> n_12_renderer_runtime_tuning
  n_13_building_geometry_builder --> n_14_merged_buildings_mesh
  n_14_merged_buildings_mesh --> n_15_building_lifecycle_and_disposal
  n_17_printable_solid_builder --> n_18_printable_export_wiring
  n_18_printable_export_wiring --> n_19_controls_panel_ux
  n_20_heightmap_codec --> n_21_relief_render_script
  n_21_relief_render_script --> n_23_render_container
  n_23_render_container --> n_24_cost_calibration
  n_22_memory_probe --> n_24_cost_calibration
  n_22_memory_probe --> n_25_quality_ladder
  n_24_cost_calibration --> n_25_quality_ladder
  n_20_heightmap_codec --> n_26_relief_cache
  n_21_relief_render_script --> n_26_relief_cache
  n_25_quality_ladder --> n_27_relief_service_api
  n_26_relief_cache --> n_27_relief_service_api
  n_22_memory_probe --> n_27_relief_service_api
  n_23_render_container --> n_27_relief_service_api
  n_27_relief_service_api --> n_28_render_job_queue
  n_26_relief_cache --> n_28_render_job_queue
  n_21_relief_render_script --> n_28_render_job_queue
  n_27_relief_service_api --> n_29_app_relief_client
  n_28_render_job_queue --> n_29_app_relief_client
  n_20_heightmap_codec --> n_29_app_relief_client
```

## Source File Overlap
- `.github/workflows/deploy.yml`: 05-build-and-push-workflow, 06-deploy-compose-envfiles
- `Dockerfile`: 02-dockerfile, 06-deploy-compose-envfiles
- `Dockerfile.renderer`: 23-render-container, 27-relief-service-api
- `app/page.tsx`: 01-standalone-build-health, 16-no-texture-mode, 18-printable-export-wiring, 19-controls-panel-ux
- `components/Buildings.tsx`: 14-merged-buildings-mesh, 15-building-lifecycle-and-disposal, 16-no-texture-mode
- `components/CanvasControls.tsx`: 01-standalone-build-health, 12-renderer-runtime-tuning, 18-printable-export-wiring
- `components/CityscapeMap.tsx`: 10-memoized-terrain-pipeline, 11-terrain-filter-worker, 12-renderer-runtime-tuning, 14-merged-buildings-mesh, 16-no-texture-mode, 18-printable-export-wiring
- `components/ControlsPanel.tsx`: 16-no-texture-mode, 18-printable-export-wiring, 19-controls-panel-ux
- `components/MapCanvas.tsx`: 10-memoized-terrain-pipeline, 11-terrain-filter-worker, 12-renderer-runtime-tuning, 16-no-texture-mode, 18-printable-export-wiring
- `docker-compose.yml`: 03-local-compose, 29-app-relief-client
- `lib/buildingGeometry.ts`: 13-building-geometry-builder, 15-building-lifecycle-and-disposal, 17-printable-solid-builder, 18-printable-export-wiring
- `lib/terrainFilters.ts`: 09-fast-hampel-filter, 11-terrain-filter-worker
- `lib/useMergedBuildings.ts`: 14-merged-buildings-mesh, 15-building-lifecycle-and-disposal
- `lib/useTerrainData.ts`: 10-memoized-terrain-pipeline, 11-terrain-filter-worker, 16-no-texture-mode
- `scripts/calibrate.sh`: 24-cost-calibration, 25-quality-ladder
- `scripts/r/fit_cost_model.R`: 24-cost-calibration, 25-quality-ladder
- `scripts/r/relief.R`: 21-relief-render-script, 28-render-job-queue
- `scripts/r/serve.R`: 27-relief-service-api, 28-render-job-queue

## Warnings
(none)
