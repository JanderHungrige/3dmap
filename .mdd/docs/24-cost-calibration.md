---
id: 24-cost-calibration
title: Cost calibration — the measured constants the quality ladder rests on
edition: 3dmap2
initiative: rayshader-relief
wave: rayshader-relief-wave-1
wave_status: active
depends_on: [23-render-container, 22-memory-probe]
relates: [21-relief-render-script, 22-memory-probe, 23-render-container]
source_files:
  - scripts/calibrate.sh
  - scripts/r/fit_cost_model.R
routes: []
models: []
test_files:
  - scripts/r/tests/test_fit_cost_model.R
data_flow: greenfield
last_synced: 2026-08-07
status: draft
phase: 3
mdd_version: 11
tags: [calibration, benchmark, cost-model, memory, rayshader, capacity-planning]
path: Export/Relief
integration_contracts: []
satisfies_contracts:
  - from: 21-relief-render-script
    function: render_relief
    when: "the sweep needs per-stage timings"
    status: pending
    verified_at: ""
security_read_sites: []
known_issues: []
sister_projects: []
---

# 24 — Cost calibration

## Purpose

Wave 1's actual deliverable. Every level in the quality ladder is arithmetic on two
numbers — bytes per pixel and seconds per pixel — and nobody has measured either. This
measures them, on whichever machine it is run.

Without it, Wave 2 cannot honestly offer "High — 2048 px, ~3 min", and a hardcoded guess
would be wrong on the next box anyway, which is exactly what the user asked to avoid.

## What it produces

`calibration-<host>.json`:

```
{
  "host":        { "cores", "memory_limit_bytes", "memory_source", "arch", "emulated" },
  "runs":        [ { "pixels", "peak_bytes", "timings": { … }, "params" }, … ],
  "model":       {
     "bytes_per_pixel":   { "estimate", "intercept", "residual_pct" },
     "seconds_per_pixel": { "sphere_shade", "ray_shade", "ambient_shade", … }
  },
  "ladder":      { "low", "mid", "high", "very_high", "crazy" }
}
```

The **ladder** is derived, not chosen: `usable_bytes()` (doc 22) divided by the measured
bytes-per-pixel gives the largest safe pixel count, and the levels are fractions of it,
with `high` deliberately below the maximum so the default leaves headroom.

## How peak memory is measured

Not `/usr/bin/time -v`, which reports the R process only. With `multicore = TRUE`,
`ray_shade` and `ambient_shade` fork workers whose memory is invisible to it.

The number that predicts an OOM kill is the **container's** cgroup peak, so each run
reads `/sys/fs/cgroup/memory.peak` after the render and reports that. This settles one of
the wave's open research questions with a measurement rather than a preference.

## Why the sweep uses real terrain

`ray_shade` exits early when a ray escapes the heightfield, so smooth ground is
systematically cheaper than rough ground. A sweep over flat synthetic noise would fit a
model that is optimistic in exactly the places real mountains are not.

The harness therefore renders a terrain fixture with genuine relief, and sweeps **two
contrasting roughness levels** so the spread between them is visible. If that spread is
large, the ladder needs a roughness term rather than one constant — the sweep is designed
so the data can say so.

## The host is where the numbers come from

This is designed to be run **by you, on the Hetzner host, in one command**, printing a
table you can paste back:

```bash
scripts/calibrate.sh
```

There are two reasons it cannot be done from here:

1. **No shell on that box.** I cannot reach it.
2. **Local numbers would be fiction.** `rocker/geospatial` publishes amd64 only (doc 23),
   so on Apple Silicon the renderer runs under emulation. It proves correctness and says
   nothing about speed. The harness detects this and stamps `emulated: true` into the
   report so an emulated run can never be mistaken for a real one.

A local run still has a job: it validates the harness end to end and establishes the
model's *shape*. The host run supplies the coefficients.

## Business Rules

- **An emulated run is labelled as such**, in the JSON and in the printed table. A cost
  model fitted on QEMU timings would be confidently wrong, and the report must make that
  impossible to miss.
- **Every run records the parameters that produced it.** A measurement without its
  settings is not reusable.
- **A run that OOMs is data, not an error.** It marks the ceiling. The harness records the
  failure and continues rather than aborting the sweep.
- **The fit reports its residuals.** A model nobody checked is a guess with extra steps.
- **Concurrency 1.** The sweep runs one render at a time, as production will.

## Security

No network, no credentials. Runs the same container as production, with the same
`--network none`.

## Known Issues

(none yet)

## Bugs

(none yet — populated by /mdd bug when issues are reported)
