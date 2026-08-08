---
id: 27-relief-service-api
title: Relief service API — the renderer answers HTTP
edition: 3dmap2
initiative: rayshader-relief
wave: rayshader-relief-wave-2
wave_status: complete
depends_on: [25-quality-ladder, 26-relief-cache, 22-memory-probe, 23-render-container]
relates: [26-relief-cache, 28-render-job-queue, 29-app-relief-client, 23-render-container]
source_files:
  - scripts/r/service.R
  - scripts/r/service_validate.R
  - scripts/r/serve.R
  - Dockerfile.renderer
  - scripts/r/tests/container_smoke.sh
routes:
  - GET /health
  - GET /capabilities
  - POST /render
  - GET /jobs/<id>
  - GET /jobs/<id>/result
models: []
test_files:
  - scripts/r/tests/test_service.R
  - scripts/r/tests/service_smoke.sh
data_flow: greenfield
last_synced: 2026-08-08
status: complete
phase: all
mdd_version: 11
tags: [plumber, http, api, rayshader, sidecar, validation, network-isolation]
path: Export/Relief
integration_contracts:
  - function: "job_store interface — enqueue(request) / get(id) / result_path(id)"
    when: "doc 28 supplies the real queue; the router must not construct one itself"
    why: "the HTTP surface is testable without a worker only if the store is injected"
satisfies_contracts:
  - from: 26-relief-cache
    function: cache_key(heightmap_path, meta, params)
    when: "before every render, and before every result lookup"
    status: done
    verified_at: "scripts/r/service.R:232"
  - from: 26-relief-cache
    function: cache_get(root, key)
    when: "the POST /render short-circuit and every result lookup"
    status: done
    verified_at: "scripts/r/service.R:233, scripts/r/service.R:334"
  - from: 25-quality-ladder
    function: derive_ladder(...)
    when: "any caller offering render sizes to a user, or accepting a requested size"
    status: done
    verified_at: "scripts/r/service.R:108, scripts/r/service.R:279"
security_read_sites:
  - "scripts/r/service.R — handle_render reads the uploaded heightmap and sidecar from
    the request body into RELIEF_WORK_DIR; filenames are generated, never client-supplied"
  - "scripts/r/service.R — handle_result resolves a job id to a cache path; ids are
    validated against ^[0-9a-f]{32}$ before any path is built"
known_issues:
  - "RESOLVED 2026-08-08 by doc 28. Until the queue landed, serve.R used a stub store and
    POST /render answered 503 queue_full with no queue to be full. job_queue.R now backs
    it and the message is truthful."
  - "FIXED 2026-08-08. GET /jobs/<id>/result served the PNG as application/json: respond()
    set the Content-Type header and returned the raw vector, which the route's JSON
    serializer then re-encoded as base64 (213 KB became 292 KB). It now writes res$body
    and returns the response object, which bypasses serialization. Found by curling the
    container; no unit test could have seen it."

sister_projects: []
---

# 27 — Relief service API

## Purpose

Give the renderer an address. Wave 1 ended with `render_cli.R`, which works and cannot be
called by anything: no port, no way to hand it a heightmap that arrived over HTTP, no way
to ask what it can do before committing to a multi-minute render.

This feature is the HTTP surface and its validation. It is **not** the queue — that is
doc 28. The two are separated by an injected store interface so this layer can be tested
in full without a worker, and so the worker can be replaced without touching routing.

## Architecture

Two files, following the pattern this codebase already uses for the render CLI and (per
CLAUDE.md) for the WebSocket layer: a pure module plus a thin transport shell.

```
serve.R                  the shell — env, deps, plumber routes, serializer. Nothing else.
  └─ service.R           one plain R function per endpoint
       ├─ handle_health()
       ├─ handle_capabilities(query, deps)
       ├─ handle_render(upload, deps)
       ├─ handle_job(id, deps)
       ├─ handle_result(id, deps)
       └─ service_validate.R   turning untrusted input into a value or a 4xx
            ├─ clamp_query()        query numbers
            ├─ png_header()         IHDR, no decode
            ├─ parse_meta()         doc 20 sidecar fields
            ├─ parse_params()       closed set, cores clamped
            ├─ check_heightmap()    upload matches its sidecar
            └─ check_max_edge()     request within the ladder's ceiling
```

Every handler is a plain function taking parsed input and returning
`list(status = <int>, body = <list>)` — or, for the PNG, `list(status, file = <path>)`.
No handler touches a plumber request or response object. That is what makes the whole
API testable with `Rscript` and no server, and it is why the HTTP smoke test can be a
handful of `curl` calls rather than the only way to exercise the contract.

`deps` is a list injected by `serve.R`:

| Key | Supplied by | Purpose |
|-----|-------------|---------|
| `job_store` | doc 28 (a fake in tests) | `enqueue`, `get`, `result_path` |
| `cache_root` | `RELIEF_CACHE_DIR` | doc 26 lookups |
| `work_dir` | `RELIEF_WORK_DIR` | where uploads land |
| `constants` | fitted cost model, env-overridable | feeds `derive_ladder` |
| `usable_bytes_fn` | doc 22 | probed per request, not at boot |
| `memory_info_fn` | doc 22 | the probe's `source` and `limit_bytes`, for the response |
| `max_upload_bytes` / `max_cores` | env | the two caps a client cannot argue past |

## Data Model

No database. In-flight state belongs to the job store (doc 28); durable state is the
cache (doc 26).

## API Endpoints

### `GET /health`

Loads rayshader and reports it. `200 {"status":"ok","rayshader":"<version>"}`, or `503`
with the load error. This is the container's `HEALTHCHECK` — via `curl`, because starting
R every 30 seconds to ask would cost ~190 MB on a 4 GB box.

### `GET /capabilities?max_texture_px=<n>&source_pixels=<n>`

What this box will offer, measured now rather than at boot.

```json
{
  "memory":    { "usable_bytes": 1050000000, "source": "cgroup-v2", "limit_bytes": 1500000000 },
  "bound_by":  "memory",
  "default_level": "high",
  "levels": {
    "low":  { "max_edge": 465, "pixels": 216508, "estimated_seconds": 4.4 },
    "…":    {}
  },
  "constants": { "bytes_per_pixel": 596.2, "seconds_per_pixel": 1.784e-05 },
  "estimates_are_predictions": true
}
```

`503` when `derive_ladder` refuses — a box with no shading budget reports that it cannot
render, rather than offering a ladder that OOMs. The refusal message is passed through.

Both query parameters are **untrusted client input** — see Security.

### `POST /render`

`multipart/form-data`: `heightmap` (the 16-bit PNG), `meta` (the JSON sidecar), `params`
(JSON, optional — defaults to `relief_params()`).

- `202 {"job_id": "<32 hex>", "state": "queued", "cache_key": "<64 hex>"}` — enqueued
- `200 {"job_id": …, "state": "done", "cache_key": …, "cached": true}` — already rendered;
  no job is created and no render runs
- `400` — malformed upload, bad sidecar, unknown or out-of-range parameter
- `503` — the queue is full, or the box has no shading budget at all

**Returns in well under a second regardless of render size.** Decoding and validation
happen before enqueuing; shading does not happen here at all.

### `GET /jobs/<id>`

```json
{ "job_id": "…", "state": "running", "stage": "ray_shade",
  "stages_done": { "resize": 0.3, "sphere_shade": 1.2 }, "queued_at": …, "started_at": … }
```

`state` is `queued` | `running` | `done` | `failed`. On `failed`, `error` carries the
message. `404` for an unknown id.

### `GET /jobs/<id>/result`

The PNG bytes, `Content-Type: image/png`.

- `409` when the job exists but is not `done` — polling a running job must not look like
  a missing one, and a client cannot distinguish "not yet" from "never was" otherwise.
- `410` when the job is `done` but its PNG has since been evicted from the LRU. Honest
  rather than a 404: the render happened, the result is simply gone, and the right client
  response is to ask again — not to conclude the job never existed.
- `404` for an unknown id, `400` for a malformed one.

## Business Rules

**1. Validation happens before enqueuing, never after.** A malformed `metersPerPixel`
discovered three minutes into a render is three minutes this box did not have. The
sidecar is decoded and checked (doc 20's required fields), the params are checked against
the known set, and the heightmap's **IHDR header** is read to confirm it is a PNG of the
declared dimensions — all before a job exists.

The header rather than a decode, deliberately: decoding a 1511 x 1623 heightmap to check
its size would allocate ~80 MB on the HTTP thread, which is the one thread that has to
stay responsive while a render runs. The header is 33 bytes in.

**2. Unknown render parameters are rejected, not ignored.** `relief_params()` has a fixed
field set; a request carrying anything else is a `400`. Silently dropping it would render
something other than what was asked for, and — because doc 26 classifies every parameter
— would also mean caching that result under a key that does not mention it.

**3. The requested size is clamped by the ladder, server-side.** `max_edge` is checked
against the same `derive_ladder()` ceiling `/capabilities` reported. A client that asks
for more than the box can do gets `400` with the ceiling in the message, not an OOM.
The ladder is the only place the three bounds are reconciled (doc 25's contract) — the
service must not compute its own.

**4. A cache hit never creates a job.** `POST /render` computes the key first and returns
`200 … "cached": true` if the PNG is already there. This is what makes the demo-state's
"identical request served instantly" true at the transport level rather than only inside
the worker.

**5. Ids are opaque and validated.** Job ids are 32 hex characters, generated
server-side. Any id not matching `^[0-9a-f]{32}$` is rejected before it is used to look
anything up. Cache keys are doc 26's 64 hex characters, likewise validated there.

**6. The service makes no outbound request, ever.** No tile fetch, no token, no telemetry.
It must pass its smoke test with `--network none`, which is asserted rather than assumed.

**7. Errors are structured and logged with context.** Every non-2xx response is
`{"error": "<code>", "message": "<human text>"}` and is logged to stderr with the route
and the job id. Nothing is swallowed; nothing leaks a filesystem path to the client.

## Data Flow

Greenfield on the R side. The Next.js half arrives in doc 29.

```
POST /render (multipart)
  ├─ decode sidecar ─── invalid ──► 400
  ├─ validate params ── unknown ──► 400
  ├─ clamp vs derive_ladder ─ too big ──► 400
  ├─ cache_key(...)  (doc 26)
  ├─ cache_get ─── hit ──► 200 {cached: true}
  └─ miss ──► job_store$enqueue(...) ──► 202 {job_id}
```

## Dependencies

- `25-quality-ladder` — `derive_ladder()` for `/capabilities` and for the server-side clamp.
- `26-relief-cache` — `cache_key()`/`cache_get()`; the hit path in `POST /render`.
- `22-memory-probe` — `usable_bytes()` at request time.
- `23-render-container` — the image gains `plumber`, `digest`, and `curl`, and its
  `ENTRYPOINT` becomes `serve.R`.

## Security

**Untrusted input.** Everything in the request is attacker-controlled: the uploaded PNG
bytes, the sidecar JSON, the params JSON, the query parameters, and the path ids.

| Input | What a malicious caller could try | Mitigation |
|-------|-----------------------------------|------------|
| `max_texture_px` | a huge value, to move `bound_by` off `texture` | coerced to a finite number and clamped to `[256, 32768]`; the memory and source bounds still apply and are the ones protecting the box |
| `source_pixels` | a huge value, to inflate the ladder | same clamp; the memory bound is unaffected |
| `params.max_edge` | more than the box can shade, to force an OOM | clamped against `derive_ladder()`'s ceiling — rule 3 |
| `params.cores` | a large value, to starve the neighbours | clamped to `[1, RELIEF_MAX_CORES]` (default 1) |
| `params.*` unknown | smuggle a parameter past the cache key | rejected — rule 2 |
| job id / cache key in a path | `../` traversal to read an arbitrary file | both validated against a hex pattern before any path is constructed; upload filenames are generated server-side, never taken from the multipart part name |
| upload size | fill the disk | request body capped at `RELIEF_MAX_UPLOAD_BYTES` (default 64 MB) |

**What the service is not permitted to expose:** filesystem paths, environment contents,
R error stack traces. Client-facing errors carry a code and a sanitised message; the
detail goes to stderr.

**No credentials exist in this container** and none are accepted — there is no auth
because there is nothing to authenticate against and the service is bound to the internal
docker network only. That is a deployment property (doc 29 wires compose; Wave 4 sets the
limits), and it is the reason the service must never be published on a host port.

## Known Issues

(none yet)

## Bugs

(none yet — populated by /mdd bug when issues are reported)
