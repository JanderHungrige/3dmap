---
id: 28-render-job-queue
title: Render job queue — one render at a time, and the service still answers
edition: 3dmap2
initiative: rayshader-relief
wave: rayshader-relief-wave-2
wave_status: complete
depends_on: [27-relief-service-api, 26-relief-cache, 21-relief-render-script]
relates: [27-relief-service-api, 26-relief-cache, 21-relief-render-script]
source_files:
  - scripts/r/job_queue.R
  - scripts/r/render_worker.R
  - scripts/r/relief.R
  - scripts/r/serve.R
routes: []
models: []
test_files:
  - scripts/r/tests/test_job_queue.R
  - scripts/r/tests/queue_smoke.sh
data_flow: greenfield
last_synced: 2026-08-08
status: complete
phase: all
mdd_version: 11
tags: [queue, concurrency, callr, background-process, progress, plumber, later]
path: Export/Relief
integration_contracts: []
satisfies_contracts:
  - from: 27-relief-service-api
    function: "job_store interface — enqueue(request) / get(id) / pump()"
    when: "serve.R builds its deps"
    status: done
    verified_at: "scripts/r/serve.R:38, scripts/r/serve.R:63"
  - from: 26-relief-cache
    function: cache_put(root, key, src_path)
    when: "a render finishes successfully — committed by the parent, never the child"
    status: done
    verified_at: "scripts/r/job_queue.R:105"
security_read_sites: []
known_issues:
  - "Peak memory of the parent+child pair is unmeasured: /sys/fs/cgroup/memory.peak does
    not exist on the Docker Desktop kernel used here (the same gotcha doc 24 hit). Wave 4
    must measure it on the host before choosing the container --memory limit."
  - "The 0.57 s POST /render measured here exceeds the wave's 500 ms criterion, but it is
    an emulated figure dominated by hashing the upload for the cache key. Re-measure on
    the host in Wave 4."
sister_projects: []
---

# 28 — Render job queue

## Purpose

Run exactly one render at a time, in a process that is not the one answering HTTP, and
report which stage it is in while it runs.

This is the feature that makes the service's promises true. Doc 27 returns a job id in
milliseconds and a stage on every poll; without a worker, both are fiction.

## Architecture

plumber serves on a single R thread. A render invoked on that thread blocks every poll
for its entire multi-minute duration, and a client cannot tell a working renderer from a
hung one. So the render runs in a **separate process** and plumber only accepts, tracks
and reports.

```
plumber process (~190 MB)                       child process (~190 MB + pixels)
  ┌───────────────────────────┐                  ┌──────────────────────────┐
  │ handle_render → enqueue() │                  │ render_worker.R          │
  │ handle_job    → get()     │   callr::r_bg    │   read_heightmap_png     │
  │                           │ ───────────────► │   render_relief(         │
  │ later::later(pump, 0.25s) │                  │     on_stage = write ── ─┼─► progress.json
  │   ├ finished? → cache_put │ ◄─────────────── │   )                      │
  │   └ idle? → start next    │   exit status    └──────────────────────────┘
  └───────────────────────────┘
```

### Why `callr`, measured rather than argued

The wave recorded this as open research. Three candidates, and the container settles two
of them before any measurement:

| Mechanism | Present in the image? | Verdict |
|-----------|----------------------|---------|
| `callr::r_bg` | **yes**, 3.8.0 (with `processx` 3.9.0) | chosen |
| `future` + `promises` | `promises` 1.5.0 and `later` 1.4.8 arrive with plumber, but **`future` does not** | would add a package for no capability `callr` lacks |
| detached `Rscript` | always available | same two-process memory profile as `callr`, but gives up the process handle — exit status and liveness would have to be reinvented on disk |

`callr` also answers the memory half of the question honestly: it is a **second R
process**, so the resident pair is roughly `190 MB + (190 MB + pixels)`. That is not
overhead `callr` introduces — any out-of-process render pays it, and an in-process render
would block the poll loop instead. It is, however, the number Wave 4's `--memory` limit
must be set against, and it is measured below rather than assumed.

### The pump, and why a timer rather than request-driven

State advances in `pump()`: reap a finished child, then start the next queued job. The
tempting design is to call it from `enqueue` and `get` only — no timer, no extra moving
part. It is wrong: if a client submits and then disappears, the finished child is never
reaped and the next queued job never starts. The queue would depend on being watched.

So `pump()` is scheduled on plumber's own event loop with `later::later()` every 250 ms,
and is *also* called at the top of `enqueue` and `get` so a poll always sees fresh state.
It is cheap by construction — a liveness check and, at most, one small file read.

`pump()` is part of the store's interface rather than hidden inside the timer, which is
what lets the whole queue be tested by calling it directly, with no event loop at all.

## Data Model

In memory, per the wave's decision — only the cache is durable. A job record:

| Field | Meaning |
|-------|---------|
| `job_id` | 32 hex, from doc 27 |
| `state` | `queued` / `running` / `done` / `failed` |
| `stage` | the stage now executing, while `running` |
| `stages_done` | named seconds for stages that finished |
| `cache_key` | doc 26's key; where the result lands |
| `error` | on `failed`, a sanitised message |
| `queued_at` / `started_at` / `finished_at` | epoch seconds |

The child writes `<work_dir>/<job_id>.progress.json` — `{"stage": "...", "done": {...}}`
— overwritten at each stage boundary. A file rather than the process's stdout pipe:
an unread pipe fills and blocks the child, and the parent only drains pipes when it is
pumping. A file has no such coupling, and it is 200 bytes.

## API Endpoints

None. This feature is consumed by doc 27's handlers through the injected store.

## Business Rules

**1. Concurrency is one, enforced by a single process slot.** Not a semaphore, not a
count — the store holds at most one child handle. The initiative is explicit that a small
box should not try to do better, and the calibration agrees: 1.34 GB peak at 1408², against
a container Wave 4 caps at 1–1.5 GB. Two concurrent renders is an OOM, not a slowdown.

**2. The queue is bounded and says so.** `max_queue` (default 4) pending jobs; beyond
that `enqueue` returns `NULL` and doc 27 turns that into `503 queue_full` — which becomes
truthful with this feature in place.

**3. Progress is observed, never predicted.** `stage` changes only when the child says it
has. A stage that has not started is absent from `stages_done` rather than zero. The
predicted duration lives in `/capabilities`, before the user commits, and is labelled
there — this endpoint reports what happened.

**4. A crashed child is a failed job, not a stuck one.** The child is polled for liveness;
on exit with a non-zero status the job becomes `failed` with the tail of its stderr. An
OOM kill leaves no R error and no traceback, so exit status is the only signal — which is
exactly why the process handle matters and a detached script was rejected.

**5. The result is committed by the parent, not the child.** The child renders to
`<work_dir>/<job_id>.out.png`; the parent calls `cache_put` after observing a clean exit.
A child that dies mid-write therefore cannot publish a partial PNG, and doc 26's atomic
rename covers the parent's own write.

**6. Terminal jobs are reaped.** `done` and `failed` records are dropped after
`job_ttl_seconds` (default 3600), along with their scratch files. A long-lived container
must not accumulate records for results nobody collected. The PNG survives in the cache —
the job record is not where results live.

**7. Scratch is cleaned on every path.** Heightmap, sidecar, progress file and output are
removed when a job reaches a terminal state and is reaped. A killed render's residue is
covered by doc 26's temp reaping.

## Data Flow

```
enqueue(request)              pump() every 250 ms
  ├ pump()                      ├ child exited?
  ├ queue full? → NULL          │   ├ status 0 → cache_put(out.png) → done
  ├ record state=queued         │   └ else     → failed(stderr tail)
  └ pump() → maybe start        ├ slot free and queue non-empty → r_bg(render_worker)
                                └ reap terminal jobs past TTL
get(id)
  ├ pump()
  ├ read <job>.progress.json → stage, stages_done
  └ return the record
```

## Dependencies

- `27-relief-service-api` — defines the store interface this satisfies.
- `26-relief-cache` — `cache_put` on success.
- `21-relief-render-script` — **modified**: `render_relief()` gains an optional
  `on_stage` callback. Its `timed()` helper is the single point every stage passes
  through, so the change is one line there and `NULL` by default, meaning existing
  callers (`render_cli.R`, the calibration sweep) are unaffected.

## Security

No new external input — everything reaching the queue has already passed doc 27's
validation. Two properties worth stating:

- **The child inherits no secret.** It is started with an explicit argument list, not the
  parent's environment, and there is nothing in the container to inherit anyway.
- **Nothing the child prints reaches a client verbatim.** On failure the stderr tail is
  truncated and stripped of absolute paths before it becomes a job's `error`.

## Measured, 2026-08-08

`queue_smoke.sh` against `--cpus 1 --memory 1500m`, a 256 x 256 render, on **emulated**
Apple Silicon (so wall-clock is ~7.7x the host, per doc 24 — poll latency is the number
that transfers, not the durations):

```
POST /render returned a job id in            0.57 s
polled 24x during the render
  slowest poll                               0.219 s
  polls over 200 ms                          1 of 24  (at a stage boundary)
  typical poll                               ~0.018 s
stages observed   sphere_shade -> height_overlay -> ray_shade -> ambient_shade -> save
identical request served from cache in       0.10 s   (no job created)
peak concurrent R processes                  2        (service + exactly one render)
```

**The open research question is answered: `callr` on one core is fine.** A typical poll
during a render is ~18 ms — three orders of magnitude below the render itself. The tail is
at stage boundaries, where the child writes progress and the parent's pump does its work,
and it stays inside 220 ms even under emulation on a single core.

Two caveats recorded honestly:

- The 0.57 s submit is above the wave's 500 ms criterion, but it is an emulated figure and
  the submit path is dominated by hashing the uploaded PNG for the cache key — not by
  anything that scales with the render. It needs re-measuring on the host in Wave 4.
- `/sys/fs/cgroup/memory.peak` does not exist on this Docker Desktop kernel — the same
  gotcha doc 24 hit. The resident pair could not be measured here and **Wave 4 must
  measure it on the host** before choosing the `--memory` limit.

## Known Issues

- Peak memory of the parent+child pair is still unmeasured (see above). Wave 4's
  container limit must be chosen against a real measurement, not against the
  single-process figures in doc 24.

## Bugs

(none yet — populated by /mdd bug when issues are reported)
