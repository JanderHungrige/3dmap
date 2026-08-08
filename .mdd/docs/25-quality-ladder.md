---
id: 25-quality-ladder
title: Quality ladder — what the box will actually let you ask for
edition: 3dmap2
initiative: rayshader-relief
wave: rayshader-relief-wave-2
wave_status: complete
depends_on: [22-memory-probe, 24-cost-calibration]
relates: [22-memory-probe, 23-render-container, 24-cost-calibration]
source_files:
  - scripts/r/fit_cost_model.R
  - scripts/calibrate.sh
routes: []
models: []
test_files:
  - scripts/r/tests/test_fit_cost_model.R
data_flow: mixed
last_synced: 2026-08-08
status: complete
phase: all
mdd_version: 11
tags: [quality-ladder, cost-model, memory, capacity, webgl, texture-limit, rayshader]
path: Export/Relief
integration_contracts:
  - function: derive_ladder(usable_bytes, bytes_per_pixel, source_pixels, max_texture_px, memory_intercept_bytes, ...)
    when: "any caller offering render sizes to a user, or accepting a requested size"
    why: "the ladder is the only place the three bounds are reconciled; a caller that
          computes its own size bypasses the memory bound and the texture bound at once"
satisfies_contracts: []
security_read_sites: []
known_issues:
  - "max_texture_px still defaults to 4096. Nothing in the app reads
    gl.getParameter(gl.MAX_TEXTURE_SIZE) yet, so the default is what is actually used
    until doc 29 wires the real value."
sister_projects: []
---

# 25 — Quality ladder

## Purpose

Decide what render sizes this box can honestly offer, and attach to each one the two
numbers that make it a choice rather than a guess: how many pixels, and how many seconds.

Wave 1 measured the constants. This feature is the arithmetic on top of them — corrected,
because the version Wave 1 shipped has a recorded bug, and relocated, because the half
that computes estimated time currently lives inside a shell heredoc where no service can
reach it.

## Architecture

`derive_ladder()` in `scripts/r/fit_cost_model.R` is the single place the three bounds are
reconciled. Everything else consumes its output.

```
probe_memory()          memory.R      cgroup v2 → v1 → /proc/meminfo
   └─ usable_bytes()    memory.R:104  × safety 0.7
                                   │
   fitted constants     doc 24      │  bytes_per_pixel 596.2, intercept 189.5 MB
   (from calibration)               │  seconds_per_pixel 1.784e-05
                                   ▼
   client MAX_TEXTURE_SIZE ───► derive_ladder() ◄─── source heightmap pixels
                                   │
                                   ├─ calibrate.sh   (prints the table)
                                   └─ /capabilities  (doc 27, next feature)
```

The function stays free of I/O — no file reads, no probing, no environment. It takes
measurements and returns a decision, which is what makes every branch testable from plain
numbers.

## Data Model

No database. The returned structure is the wire shape `/capabilities` will serialise:

```r
list(
  ceiling_pixels = <numeric>,
  bound_by       = "memory" | "texture" | "source",
  default_level  = "high",
  levels = list(
    low = list(pixels =, max_edge =, fraction =, estimated_seconds =), 
    mid = ..., high = ..., very_high = ..., crazy = ...
  ),
  budget = list(
    usable_bytes           = <what the probe reported, after safety factor>,
    memory_intercept_bytes = <subtracted before dividing>,
    shading_bytes          = <usable − intercept, floored at 0>,
    max_texture_px         =,
    source_pixels          =
  ),
  constants = list(
    bytes_per_pixel   =,
    seconds_per_pixel =,   # NA when unmeasured
    seconds_intercept =
  )
)
```

`constants` travels with the answer deliberately. A ladder computed from a coefficient
fitted on a different box is wrong in a way nothing downstream can detect — carrying the
inputs makes it inspectable at the point of use rather than requiring a trip back to
doc 24.

`estimated_seconds` is `seconds_intercept + seconds_per_pixel · pixels`. It is `NA` when
`seconds_per_pixel` was not supplied, and callers must render that as "unknown" rather
than as zero.

## API Endpoints

None directly. This feature is consumed by `/capabilities` in doc 27.

## Business Rules

**1. The intercept is subtracted before dividing.** The fitted model is
`peak_bytes = intercept + bytes_per_pixel · pixels`. The intercept is R's own footprint
plus the loaded packages and heightmap — resident before a single pixel is shaded, and
measured at **189.5 MB** on the host. Wave 1's version computed
`usable_bytes / bytes_per_pixel`, which spent that 189.5 MB on pixels a second time.

Correct, and what ships now:

```
shading_bytes = max(usable_bytes − memory_intercept_bytes, 0)
by_memory     = shading_bytes / bytes_per_pixel
```

The error is proportional to how tight the budget is, which is exactly backwards from
safe. Against the 1–1.5 GB container limit doc 24 recommends for Wave 4, and the 0.7
safety factor `usable_bytes()` already applies, the old formula overstates the safe pixel
count by roughly **22–37%**. Measured against the host's real 10-run sweep replayed
through the fitted model, at the 1.5 GB cap: **+22.0%** (1,761,240 px claimed against
1,443,388 px actually affordable).

**2. Three bounds, smallest wins.** Unchanged from Wave 1: memory, the client's WebGL
`MAX_TEXTURE_SIZE` squared, and the source heightmap's own pixel count. Shading beyond
the source invents detail; rendering beyond the texture limit is work that then fails to
upload. `bound_by` names which one bound, because "why is the maximum only this?" is the
first question the number provokes.

**3. Five levels as fractions of the ceiling.**
`low` 0.15 · `mid` 0.3 · **`high` 0.5 (default)** · `very_high` 0.75 · `crazy` 1.0.
`high` is deliberately not the maximum so the default leaves headroom.

**4. A ladder that cannot be honoured is refused, not shrunk.** Two failure conditions,
both errors rather than a silently tiny ladder:

- `shading_bytes <= 0` — the intercept alone exceeds the budget. There is no memory to
  shade with; offering `low` would promise a render that OOMs on start.
- the resulting `low` level falls below `min_edge` (default **64** px) — below this the
  output is a thumbnail, not a relief. `min_edge` is a parameter, not a constant, because
  every other number in this system is measured and this one is a judgement.

**5. An unmeasured constant is an error, not a default.** `bytes_per_pixel` must be
finite and positive — inherited from Wave 1 and kept. A hardcoded fallback would be
precisely the "hardcoded resolution cap" the initiative forbids.

**6. `max_edge` is the square-equivalent edge**, `floor(sqrt(pixels))`, because that is
what `relief_params(max_edge=)` takes. Levels are monotonically non-decreasing in
`max_edge`.

## Data Flow

| Value | Origin | Transport | Consumed |
|-------|--------|-----------|----------|
| `usable_bytes` | `usable_bytes(probe_memory(), safety=0.7)` — `scripts/r/memory.R:104` | in-process argument | `derive_ladder` |
| `bytes_per_pixel` | `fit_cost_model()$bytes_per_pixel$slope` — measured 596.2 | in-process argument | `derive_ladder` |
| `memory_intercept_bytes` | `fit_cost_model()$bytes_per_pixel$intercept` — measured 189.5 MB | **new argument** | `derive_ladder` |
| `seconds_per_pixel` | `fit_cost_model()$seconds_total$slope` — measured 1.784e-05 | **new argument** | `derive_ladder` |
| `max_texture_px` | browser `gl.getParameter(gl.MAX_TEXTURE_SIZE)` | not yet wired — see Known Issues | `derive_ladder` (default 4096) |
| `source_pixels` | the app's filtered heightmap grid | in-process argument | `derive_ladder` |
| `estimated_seconds` | **was** `calibrate.sh:167`, a shell heredoc | **moves into** `derive_ladder` | `calibrate.sh` and `/capabilities` |

**Impact.** `derive_ladder` has exactly one caller today, `scripts/calibrate.sh:145`, and
it is updated in the same change: it passes the intercept and the timing constants, and
its printed table reads `estimated_seconds` off the ladder instead of recomputing it. The
sweep's printed numbers will therefore **change** — they were overstated. That is the
point of the fix, and doc 24's recorded measurements are historical records of the old
formula, not regressions.

## Dependencies

- `22-memory-probe` — supplies `usable_bytes`. Not called from here; passed in.
- `24-cost-calibration` — supplies all four constants and owns the sweep that fits them.

## Security

No external input, no I/O, no network, no credentials. The function is pure arithmetic
over caller-supplied numbers.

One boundary note that matters for doc 27: `max_texture_px` arrives from the **browser**
and is therefore untrusted. A hostile or broken client could send a huge value and shift
`bound_by` away from `texture`. This is not a vulnerability here — the memory and source
bounds still apply and are the ones that protect the box — but the caller must coerce it
to a finite positive number and clamp it to a sane range before passing it in. That
validation belongs at the HTTP boundary (doc 27), not in this function.

## Known Issues

- `max_texture_px` still defaults to 4096. Nothing in the app reads
  `gl.getParameter(gl.MAX_TEXTURE_SIZE)` yet, so the default is what is actually used
  until doc 29 wires the real value. Recorded as open research on the wave.

## Bugs

(none yet — populated by /mdd bug when issues are reported)
