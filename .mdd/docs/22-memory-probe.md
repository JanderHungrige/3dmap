---
id: 22-memory-probe
title: Memory probe — how much RAM this render may actually use
edition: 3dmap2
initiative: rayshader-relief
wave: rayshader-relief-wave-1
wave_status: complete
depends_on: []
relates: [21-relief-render-script, 24-cost-calibration]
source_files:
  - scripts/r/memory.R
routes: []
models: []
test_files:
  - scripts/r/tests/test_memory.R
data_flow: greenfield
last_synced: 2026-08-07
status: complete
phase: all
mdd_version: 11
tags: [cgroups, memory, containers, capacity, oom]
path: Export/Relief
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues: []
sister_projects: []
---

# 22 — Memory probe

## Purpose

The quality ladder is derived from available memory at runtime rather than hardcoded, so
that moving to a different box changes the offered levels instead of producing an
OOM kill. This is the measurement half of that: how much memory does this process
actually have?

## Why `/proc/meminfo` is the wrong answer

Inside a container, `/proc/meminfo` reports the **host's** memory. A probe that trusts it
on a 64 GB host with a 512 MB container limit will happily plan a render forty times
larger than the cgroup permits, and the first the process learns of it is SIGKILL. The
symptom is a job that dies with no R error, no stack, and nothing in the log — the
hardest possible thing to diagnose after the fact.

So the limit is read from the cgroup, and `/proc/meminfo` is only the fallback for
running outside one.

## Architecture

Three sources, first usable one wins:

| Order | Source | Notes |
|-------|--------|-------|
| 1 | cgroup v2 — `memory.max`, `memory.current` | the modern layout; `max` means unlimited, so fall through |
| 2 | cgroup v1 — `memory/memory.limit_in_bytes`, `memory/memory.usage_in_bytes` | unlimited is a huge sentinel (`PAGE_COUNTER_MAX`, commonly `9223372036854771712`), not a word |
| 3 | `/proc/meminfo` `MemAvailable` | no container limit in force — the honest answer is the host's spare memory |

Both cgroup paths are read relative to a configurable root, and `/proc/meminfo` from a
configurable path, so every branch is testable from fixture directories without needing a
container to reproduce each layout.

## API

```r
probe_memory(cgroup_root = "/sys/fs/cgroup", meminfo_path = "/proc/meminfo")
  -> list(limit_bytes, used_bytes, available_bytes, source)

usable_bytes(probe, safety = 0.7) -> numeric
```

`source` is returned so the caller can report *how* it knows, which matters when a
number looks wrong: "meminfo" appearing on a box you believed was containerised is the
finding, not a detail.

## Business Rules

- **Unlimited is not a number.** cgroup v2's literal `max` and v1's `PAGE_COUNTER_MAX`
  sentinel both mean "no limit" and must fall through to the next source rather than be
  treated as an astronomically large allowance.
- **`available` is limit minus current usage**, never the raw limit. The R process, its
  loaded packages and the heightmap are already resident when the probe runs.
- **A safety factor is applied by the caller, not baked in.** `usable_bytes()` defaults to
  0.7 because peak RSS during shading is not the same as steady-state, and being wrong
  here costs a killed job rather than a slow one.
- **Never throws.** A missing, unreadable or malformed file is a reason to try the next
  source, not to take the service down. If every source fails, return a conservative
  floor and say so via `source`.
- **Pure with respect to its inputs.** Paths are parameters, so tests cover v1, v2,
  unlimited, malformed and absent layouts from fixtures.

## Verified against a real container

Fixtures cover the branches; this is the number that proves the premise.
`docker run --memory=512m r-base:4.4.2`:

| Reading | Value |
|---------|-------|
| `source` | `cgroup-v2` |
| `memory.max` | 512 MB — exactly the flag |
| available | 453 MB |
| usable at 0.7 | 317 MB |
| **`MemAvailable` in the same container** | **1.32 GB** |

The last row is the point. `/proc/meminfo` overstated the allowance by **2.6×**; a
planner trusting it would have scheduled a render two and a half times larger than the
kernel permits. Note also that R and its packages were already holding 59 MB before any
shading started, which is why `available` is limit-minus-current rather than the limit.

Docker Desktop on this machine uses cgroup **v2**, and the v1 paths are absent entirely —
so the v1 branch is exercised by fixtures rather than by a live container. That is a
deliberate limit of this verification: v1 will first meet a real kernel on the Netcup
host.

## Security

Reads two well-known pseudo-filesystems. No user input reaches the paths.

## Known Issues

(none yet)

## Bugs

(none yet — populated by /mdd bug when issues are reported)
