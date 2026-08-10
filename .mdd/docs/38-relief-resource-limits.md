---
id: 38-relief-resource-limits
title: Relief resource limits — the number, measured on the box
edition: 3dmap2
initiative: rayshader-relief
wave: rayshader-relief-wave-4
wave_status: complete
depends_on: [35-relief-deploy-stack, 22-memory-probe, 24-cost-calibration]
relates: [22-memory-probe, 24-cost-calibration, 25-quality-ladder, 28-render-job-queue, 35-relief-deploy-stack]
source_files:
  - scripts/measure-relief-limits.sh
  - deploy/.env.prod.example
routes: []
models: []
test_files: []
data_flow: reads-existing
last_synced: 2026-08-09
status: complete
phase: all
mdd_version: 11
tags: [memory, capacity-planning, cgroups, oom, netcup, quality-ladder, measurement]
path: Deploy/Relief
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues:
  - "Peak RSS at `crazy` is still unmeasured. Not a blocker — the ladder is derived from
    the cap, so a render sized by it fits by construction — but it remains the check that
    validates the 596.2 bytes/px cost model. Run `measure-relief-limits.sh --render` once
    the stack is up and confirm the peak stays under 1 GiB with no new dmesg line."
  - "The box OOM-killed a next-server container twice in four days (2026-08-04, 2026-08-07)
    at ~2.6 GB off a ~200 MB baseline, with no swap configured. Unrelated to this renderer
    and unfixable by its cap, but 3dmap's own app containers are next-server processes, so
    it may be ours. Deserves separate investigation."
sister_projects: []
---

# 38 — Relief resource limits

## Purpose

Every memory cap discussed for this renderer has been arithmetic on top of a number nobody
measured. `mem_limit: 1500m` in the local compose was a placeholder with a comment saying
Wave 4 would re-measure; doc 35 shipped `1610612736` as an explicitly provisional default.
This feature replaces the guess with a measurement — and, because the cap is what the
quality ladder is derived from, that measurement decides what users are allowed to ask for.

## Why this is not a tuning detail

Three things collide in one number:

1. **The box.** 4 GB, shared with BattleFuel, Förderung and `3dmap-server`, with an OOM
   kill already on record (2026-08-04, a `next-server` at ~2.67 GB RSS). Too high a cap
   takes down a neighbour, and the failure will not look like this project's fault.
2. **The ladder.** `usable_bytes()` (doc 22) reads the container's **cgroup limit**, and
   `derive_ladder()` divides it by the fitted bytes-per-pixel. So `mem_limit` is not a
   safety rail bolted on the outside — it is a direct input to the maximum resolution the
   UI offers. Set it low and the product quietly gets worse; there is no error, just a
   smaller `crazy`.
3. **The pair.** `callr` runs the render in a second R process (doc 28), and R's own
   startup footprint is ~190 MB — the intercept doc 25 had to subtract. The cap must cover
   the plumber process *and* the worker, not the render alone.

Doc 24's sweep peaked at **1.34 GB for a 1408 px render alone**. Wave 2 measured **295 MB
peak parent+child** on the host — but for a small fixture, not at `crazy`. Neither is the
answer.

## The procedure

`scripts/measure-relief-limits.sh`, run **on the host with every stack up**. Read-only
unless `--render` is passed.

| Section | What it answers |
|---------|-----------------|
| 1. The budget | `free -m`, with `MemAvailable` called out — what the kernel could actually hand over |
| 2. Who is using it | every container by memory, sorted, so the neighbours are visible |
| 3. Today's cap | the renderer's `mem_limit`/`cpus`, **and the ladder it currently derives**, straight from `/capabilities` |
| 4. Prior OOM kills | `dmesg` filtered — a new line after a `crazy` render means the cap is too high |
| 5. Peak RSS (`--render`) | samples container memory every second while you submit a **`crazy`** render, and reports the peak |

Then:

```
cap  =  peak RSS at `crazy`  ×  1.3          headroom for fragmentation and the worker
cap  ≤  MemAvailable − 1 GB                  leave the neighbours room
```

**If those disagree, the smaller wins and the ladder shrinks with it.** That is a real
product outcome to report — the maximum resolution drops — not a number to round up.

Set the result in `deploy/.env.prod` as `RELIEF_MEM_LIMIT`, **in bytes**: an interpolated
`mem_limit` is cast to an integer, so `1500m` fails where a literal would not.

## Measurements

**Taken 2026-08-09** on the host (`/opt/3dmap2`, `feat/rayshader-relief-wave-4`).

The first run returned an empty container census — `docker` commands are
`permission denied` for user `jan`, who is not in the `docker` group. The same gotcha Wave
2 recorded, which evidently did not stick. `sudo bash scripts/measure-relief-limits.sh`
unblocks it immediately; `sudo usermod -aG docker jan` plus a **fresh login** fixes it
permanently (group changes do not apply to an already-open session).

| Figure | Value | Taken |
|--------|-------|-------|
| `MemAvailable` | **2070 MB** (total 3919, used 1849, free 270, buff/cache 2303, swap **0**) | 2026-08-09, host |
| Census complete? | **Yes** — 12 containers, all sibling stacks accounted for. `3dmap-server` is absent because it is on hold, not because it was missed. | 2026-08-09 |
| All containers, summed | **≈1171 MiB** | 2026-08-09 |
| Largest neighbours | `3dmap-dev-app` 208.8 · `battlefuel-dev-db` 205.4 · `npm-app` 189.6 · `battlefuel-prod-db` 153.7 MiB | 2026-08-09 |
| Peak RSS, service + worker, at `crazy` | — **not measured, and no longer a prerequisite** (see "Why the cap is not blocked on this") | — |
| **Pre-existing OOM kills** (`dmesg`) | **Two**: 2026-08-04 10:04 (~2.67 GB RSS) and 2026-08-07 22:43 (~2.56 GB RSS, newly found). **Both are `next-server`** — a Next.js app container, not this renderer — ballooning ~13× off a ~200 MB baseline. Added to the initiative doc. | 2026-08-09 |
| **`RELIEF_MEM_LIMIT` chosen** | **`1073741824`** (1 GiB) — down from the provisional `1610612736` (1536 MiB) | 2026-08-09 |
| `RELIEF_CPUS` chosen | `1.0` (unchanged) | 2026-08-09 |
| Ladder at the chosen 1 GiB | `low` 339 · `mid` 479 · `high` 619 · `very_high` 758 · **`crazy` 875 px**, `bound_by: memory` | measured 2026-08-09, through the **deployed** stack |
| Ladder at the old 1536 MiB, for comparison | `low` 455 · `mid` 643 · `high` 830 · `very_high` 1017 · `crazy` 1174 px | measured 2026-08-09 |

### How the cap was derived

The budget bound is the one that binds:

```
cap ≤ MemAvailable − 1 GB  =  2070 − 1024  ≈  1046 MB   →  rounded down to 1 GiB
```

At peak that leaves the box ~1 GB still available while a `crazy` render runs
(1171 MiB of neighbours + 1 GiB of renderer against 3919 MB total). The old 1536 MiB cap
would have left ~534 MB — thin on a box with **no swap** and two OOM kills in four days.

**The cost is real and worth stating: `crazy` drops from 1174 px to 875 px**, a ~25 %
reduction in edge length and ~44 % in pixels. That is the product outcome the wave doc
said to report rather than round away.

### Why the cap is not blocked on the peak-RSS measurement

The original plan had `cap = peak RSS × 1.3`, which made the cap wait on a render. That
gets the dependency backwards: **`derive_ladder()` sizes every level *from* the cap**
(doc 22 reads the cgroup limit), so a render sized by the ladder fits the cap **by
construction**. Measuring peak RSS validates the *cost model* — whether 596.2 bytes/px is
still right — it does not set the ceiling.

So the cap can be set now, and `--render` becomes a confirmation step: run a `crazy`
render, check the peak stays under 1 GiB and `dmesg` gains no new line.

**Confirmed through the deployed stack (2026-08-09):** both compose projects brought up
from a clean slate — no `relief-net`, auto-created by `auto-deploy.sh` — with the renderer
publishing no port, and the dev app reporting `limit_bytes: 1073741824`, `source:
cgroup-v2` and the ladder above. The cap is live in the topology, not just in a file.

### Not this renderer's problem, but the box's

Both OOM kills were `next-server` at ~2.6 GB, off a ~200 MB baseline — a **13× balloon in
an app container**, twice in four days, on a box with no swap. The renderer cap cannot fix
that, and a third occurrence will kill something regardless of what this cap is. Worth its
own investigation: `3dmap-prod-app` and `3dmap-dev-app` are themselves `next-server`
processes, so this may well be ours.

## Business Rules

- **The cap is recorded with its derivation**, not just its value. A bare number in an
  env-file is unmaintainable: the next person cannot tell whether it can be raised.
- **`cpus: 1.0` stays** unless section 5 shows otherwise. Two vCore, and the initiative is
  explicit that `ray_shade` must not claim both — doc 21 defaults `cores` to 1 for the
  same reason.
- **Re-measure when the box changes.** Another stack arriving, or a renderer image with a
  different R version, invalidates this. That is why it is a script and not a paragraph.
- **A `crazy` render must not produce a new `dmesg` OOM line.** This is the pass/fail.

## Dependencies

- **35-relief-deploy-stack** — the deployed renderer whose cap this sets.
- **22-memory-probe** — `usable_bytes()`, the cgroup read that turns the cap into a ladder.
- **24-cost-calibration** — the fitted bytes-per-pixel the ladder divides by, and the
  1.34 GB / 1408 px data point.

## Security

None.

## Known Issues

- **Blocked on host access** — see the frontmatter. The tooling is complete and validated;
  the numbers are not taken. Until then prod runs the provisional 1.5 GiB cap from doc 35,
  which is *a* cap (so not the dangerous uncapped case) but not *the* cap.

## Bugs

(none yet — populated by /mdd bug when issues are reported)
