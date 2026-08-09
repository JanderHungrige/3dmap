---
id: 38-relief-resource-limits
title: Relief resource limits — the number, measured on the box
edition: 3dmap2
initiative: rayshader-relief
wave: rayshader-relief-wave-4
wave_status: active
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
status: in_progress
phase: integration-pending
mdd_version: 11
tags: [memory, capacity-planning, cgroups, oom, netcup, quality-ladder, measurement]
path: Deploy/Relief
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues:
  - "BLOCKED on host access. The cap currently deployed is the provisional 1610612736
    (1.5 GiB) from doc 35, not a measured value. scripts/measure-relief-limits.sh produces
    every number needed; the Measurements table below is deliberately empty until it has
    been run on 159.195.148.193."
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

> **Not yet taken.** This table is the deliverable and it is deliberately empty. The
> session that built this feature had no SSH access to `159.195.148.193`, and inventing
> plausible figures here would be worse than leaving it blank — they would be believed,
> and the whole point of this feature is that the last three numbers in circulation were
> guesses.

| Figure | Value | Taken |
|--------|-------|-------|
| `MemAvailable`, all stacks up | — | — |
| Largest neighbour container | — | — |
| Peak RSS, service + worker, at `crazy` | — | — |
| New OOM kills during that render | — | — |
| **`RELIEF_MEM_LIMIT` chosen** | — (deployed: `1610612736`, provisional) | — |
| `RELIEF_CPUS` chosen | — (deployed: `1.0`) | — |
| Ladder offered at that cap (`low`…`crazy`) | — | — |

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
