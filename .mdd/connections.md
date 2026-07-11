---
generated: 2026-07-11
doc_count: 8
connection_count: 10
overlap_count: 0
---

# Path Tree

```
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
```

# Dependency Graph

```mermaid
graph TD
  classDef complete fill:#00e5cc,color:#000
  classDef in_progress fill:#ffaa00,color:#000
  classDef draft fill:#888,color:#fff
  classDef deprecated fill:#555,color:#aaa

  n01["01-standalone-build-health"]:::complete
  n02["02-dockerfile"]:::complete
  n03["03-local-compose"]:::complete
  n04["04-dev-deployment-branch"]:::complete
  n05["05-build-and-push-workflow"]:::complete
  n06["06-deploy-compose-envfiles"]:::complete
  n07["07-auto-deploy-cron"]:::complete
  n08["08-npm-proxy-hosts"]:::complete
  n02 --> n01
  n03 --> n02
  n04 --> n01
  n04 --> n02
  n04 --> n03
  n05 --> n04
  n06 --> n02
  n06 --> n05
  n07 --> n06
  n08 --> n07
```

# Source File Overlap

- `Dockerfile` — 02-dockerfile, 06-deploy-compose-envfiles (build-arg amendment)
- `.github/workflows/deploy.yml` — 05-build-and-push-workflow, 06-deploy-compose-envfiles (build-arg amendment)

# Warnings

(none)
