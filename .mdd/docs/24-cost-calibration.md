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
status: complete
phase: all
mdd_version: 11
tags: [calibration, benchmark, cost-model, memory, rayshader, capacity-planning]
path: Export/Relief
integration_contracts: []
satisfies_contracts:
  - from: 21-relief-render-script
    function: render_relief
    when: "the sweep needs per-stage timings"
    status: done
    verified_at: "scripts/calibrate.sh:89"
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

The number that predicts an OOM kill is the **container's own** cgroup usage, so that is
what each run measures. Not by reading `memory.peak`, which turned out to need kernel
5.19+ and is absent on this Docker Desktop VM — the first sweep reported `NA` for every
size. Instead a 50 ms sampler tracks the maximum of `memory.current`, which exists on
cgroup v1 and v2 alike.

This settles one of the wave's open research questions with a measurement rather than a
preference, and the answer is not the one the question assumed.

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

## Harness validated (2026-08-07, emulated — numbers are NOT the model)

A three-point sweep proved the pipeline end to end:

```
  128 x 128   peak=218390528 bytes  total=2.6s
  192 x 192   peak=214757376 bytes  total=5.299s
  256 x 256   peak=248180736 bytes  total=9.281s

  bytes/pixel   : 642  (intercept 201.7 MB, residual 3.32 %)
  seconds/pixel : 0.0001361  (residual 0.694 %)
  bound by      : source
```

What this validates: sampling, fitting, residuals, ladder derivation, the `bound_by`
selection, and the emulation stamp. **What it does not give you is the cost model** —
these are QEMU timings, `bound_by: source` only because the sweep topped out at 256 px,
and the intercept is dominated by R's own footprint.

Two bugs it caught, both of which would have made the host run useless:

- **`/sys/fs/cgroup/memory.peak` does not exist here.** It needs kernel 5.19+ and this
  Docker Desktop VM is older, so every run reported `NA` and the fit had nothing to work
  with. Replaced with a 50 ms sampler over `memory.current`, which works on cgroup v1 and
  v2 alike.
- **`NA` and bare `true` are not JSON or R.** The failure record emitted `"peak_bytes":NA`
  (invalid JSON), and `emulated = $EMULATED` interpolated bash's lowercase `true`, which R
  parses as a missing symbol. Both now normalise at the boundary.

## What to run on the host

**From the repository root** — `/opt/3dmap2` per `deploy/SERVER-SETUP.md`. The script
mounts `$PWD/scripts/r` into the container, so it cannot find the R modules from a
subdirectory.

The image comes from GHCR rather than being built on the host, via
`.github/workflows/build-renderer.yml` (pulled forward from Wave 4 so Wave 1 can be
finished). The workflow has a `workflow_dispatch` trigger precisely so an image can be
produced from a feature branch without merging anything prematurely.

```bash
cd /opt/3dmap2
git fetch origin && git checkout feat/rayshader-relief-wave-1
docker pull ghcr.io/janderhungrige/3dmap-renderer:feat-rayshader-relief-wave-1
scripts/calibrate.sh ghcr.io/janderhungrige/3dmap-renderer:feat-rayshader-relief-wave-1
```

The checkout is needed for `scripts/r/` and `scripts/calibrate.sh` themselves; the image
supplies R and rayshader.

Defaults sweep 256–1408 px at two roughness levels with a 1500 MB cap. On a tight box,
lower them:

```bash
SIZES="256 512 768" RUN_MEMORY=800m scripts/calibrate.sh <image>
```

A run that OOMs is recorded as data marking the ceiling, so an over-ambitious sweep
degrades into a finding rather than a failure. Paste back the printed table or the JSON
and Wave 2's ladder gets real numbers.

## Security

No network, no credentials. Runs the same container as production, with the same
`--network none`.

## Known Issues

(none yet)

## Bugs

(none yet — populated by /mdd bug when issues are reported)
