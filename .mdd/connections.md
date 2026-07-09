---
generated: 2026-07-09
doc_count: 3
connection_count: 2
overlap_count: 0
---

# Path Tree

```
Platform
└── Deployment
    ├── 01-standalone-build-health  complete
    ├── 02-dockerfile               complete
    └── 03-local-compose            complete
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
  n02 --> n01
  n03 --> n02
```

# Source File Overlap

(none)

# Warnings

(none)
