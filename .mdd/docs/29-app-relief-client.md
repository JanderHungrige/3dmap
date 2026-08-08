---
id: 29-app-relief-client
title: App relief client — the app can ask, and gets an answer
edition: 3dmap2
initiative: rayshader-relief
wave: rayshader-relief-wave-2
wave_status: complete
depends_on: [27-relief-service-api, 28-render-job-queue, 20-heightmap-codec]
relates: [27-relief-service-api, 20-heightmap-codec, 03-local-compose, 12-renderer-runtime-tuning]
source_files:
  - lib/reliefClient.ts
  - app/api/relief/capabilities/route.ts
  - app/api/relief/render/route.ts
  - app/api/relief/jobs/[id]/route.ts
  - app/api/relief/jobs/[id]/result/route.ts
  - app/api/relief/results/[key]/route.ts
  - lib/reliefProxy.ts
  - scripts/relief-compose-driver.mjs
  - docker-compose.yml
routes:
  - GET /api/relief/capabilities
  - POST /api/relief/render
  - GET /api/relief/jobs/[id]
  - GET /api/relief/jobs/[id]/result
  - GET /api/relief/results/[key]
models: []
test_files:
  - lib/__tests__/reliefClient.test.ts
  - scripts/r/tests/compose_smoke.sh
data_flow: mixed
last_synced: 2026-08-08
status: complete
phase: all
mdd_version: 11
tags: [nextjs, proxy, typescript, polling, multipart, docker-compose, webgl]
path: Export/Relief
integration_contracts: []
satisfies_contracts:
  - from: 27-relief-service-api
    function: "GET /capabilities, POST /render, GET /jobs/<id>, GET /jobs/<id>/result, GET /results/<key>"
    when: "the browser needs a render; the sidecar is unreachable from outside"
    status: done
    verified_at: "app/api/relief/capabilities/route.ts:9, app/api/relief/render/route.ts:31, app/api/relief/jobs/[id]/route.ts:11, app/api/relief/jobs/[id]/result/route.ts:10, app/api/relief/results/[key]/route.ts:10"
security_read_sites:
  - "app/api/relief/jobs/[id]/route.ts — the id path segment is validated against
    ^[0-9a-f]{32}$ before it is placed in an upstream URL"
known_issues: []
sister_projects: []
---

# 29 — App relief client

## Purpose

Close the loop the wave's demo-state describes: *the app can ask for a render and get one
back*. The renderer answers HTTP (doc 27) and runs one job at a time (doc 28), but it
listens only on the internal docker network — the browser cannot reach it and must not be
able to.

So this feature is the Next.js half: four proxy routes, one typed client, and the compose
wiring that puts the two containers on the same network.

**No UI.** The Texture-dropdown entry, the `THREE.Texture` and the mesh painting are
Wave 3. This wave is demonstrated with `curl` against the proxy.

## Architecture

```
browser ──► /api/relief/*  (Next.js, published)  ──► http://renderer:8000/*  (internal only)
                                                     no host port, no egress
lib/reliefClient.ts
  ├─ fetchCapabilities(maxTextureSize, sourcePixels)
  ├─ submitRender(packed, params)
  ├─ fetchJob(jobId)
  ├─ fetchResultBlob(jobId)
  └─ renderRelief(...)   submit → poll with backoff → resolve, abortable
```

The client takes its `fetch` as an argument, the same shape doc 11's worker protocol
uses. The whole submit → poll → done sequence is therefore unit-testable against a stub
with no container, no server and no timers left running.

### Why a proxy rather than talking to the renderer directly

The renderer publishes no host port and has `--network none`-grade isolation in every
test. Exposing it so the browser could reach it would undo the property every other
feature in this wave was built to preserve. The proxy is four small handlers whose only
job is to forward and to refuse anything malformed before it reaches the sidecar.

## Data Model

None. The proxy is stateless; job state lives in the renderer (doc 28) and results in the
cache (doc 26).

## API Endpoints

| Route | Forwards to | Notes |
|-------|-------------|-------|
| `GET /api/relief/capabilities` | `GET /capabilities` | passes `max_texture_px`, `source_pixels` |
| `POST /api/relief/render` | `POST /render` | multipart passthrough, body size capped |
| `GET /api/relief/jobs/[id]` | `GET /jobs/<id>` | id validated before it becomes a URL |
| `GET /api/relief/jobs/[id]/result` | `GET /jobs/<id>/result` | streams the PNG, preserves `Content-Type` |
| `GET /api/relief/results/[key]` | `GET /results/<key>` | the only way to collect a cache hit's bytes — it never had a job |

Every route returns the upstream status unchanged. A renderer that is down becomes
`503 {"error":"renderer_unreachable"}` rather than a Next.js stack trace.

## Business Rules

**1. The renderer's address is configuration, never a literal.** `RELIEF_SERVICE_URL`,
defaulting to `http://renderer:8000` — the compose service name. A hardcoded host is how
this breaks the first time it is deployed anywhere.

**2. Ids are validated before they are interpolated into a URL.** `^[0-9a-f]{32}$`, the
same pattern doc 27 enforces on the far side. Validating here as well is cheap and means
a traversal attempt never leaves this process, rather than relying on the sidecar to
catch it.

**3. The proxy adds no interpretation.** It does not re-shape the JSON, invent defaults,
or translate error codes. Doc 27 already returns `{error, message}` with meaningful
statuses; a proxy that "helpfully" rewrote them would make the renderer's contract
untestable from the browser.

**4. Polling backs off, and stops.** The client polls every 1 s for the first 10 s, then
every 2 s, capped at 5 s. It accepts an `AbortSignal`, and every wait is cancellable —
a component that unmounts mid-render must not leave a timer running. There is a hard
`timeoutMs` after which the client gives up and says so, rather than polling a dead job
forever.

**5. A `410` is a distinct outcome, not a failure.** The render happened and its PNG was
evicted (doc 27). The client surfaces `result_evicted` specifically so a caller can
re-submit — which will be a cache miss and a fresh render — instead of reporting an error
to the user.

**6. `MAX_TEXTURE_SIZE` comes from three.js, not from a fresh WebGL context.**
`gl.capabilities.maxTextureSize` on the renderer three.js already owns; the app reaches it
with `useThree((state) => state.gl)`, exactly as `components/CanvasControls.tsx:30`
already does. Creating a throwaway `<canvas>` to call `getParameter` would risk reporting
a different limit than the context that will actually hold the texture. The client takes
the value as an argument and defaults to `4096` when it has none, so nothing in the
library depends on a browser being present.

## Data Flow

```
capabilities        gl.capabilities.maxTextureSize ─┐
                    filtered heightmap w*h ─────────┤
                                                    ▼
                    /api/relief/capabilities ──► renderer ──► ladder (doc 25)

render              packHeightmap() (doc 20) ──► multipart
                    ──► /api/relief/render ──► 202 {job_id} | 200 {cached:true}
                    ──► poll /api/relief/jobs/<id> until done
                    ──► GET .../result ──► Blob (image/png)
```

**Impact on existing code: none.** `app/api/rayshader-render/route.ts`, the
"Generate Rayshader Map" button and the `viewMode === 'rayshader'` branch are all left
working. The wave doc originally said this feature would delete that route; that was a
planning error — the initiative stages the poster removal in Wave 4 precisely because it
is user-visible, and the route still works on a machine with the conda R environment
present. Nothing is removed here.

## Dependencies

- `27-relief-service-api` / `28-render-job-queue` — the upstream this proxies.
- `20-heightmap-codec` — `packHeightmap()` produces the multipart body.
- `03-local-compose` — extended with the `renderer` service and the cache volume.

## Security

The proxy is the only part of this initiative the public internet can reach, so its job is
to be boring.

| Concern | Handling |
|---------|----------|
| Path traversal via `[id]` | validated against `^[0-9a-f]{32}$` before the upstream URL is built |
| Oversized upload | request body capped (`RELIEF_MAX_UPLOAD_BYTES`, default 64 MB) before forwarding; doc 27 caps it again |
| SSRF | the upstream base is read from env at module load and never from the request; no request field influences the URL host |
| Upstream error text | forwarded verbatim — doc 27 already guarantees it carries no paths, and re-writing it here would hide that guarantee rather than enforce it |
| Renderer exposure | compose gives the renderer **no `ports:` mapping**. Wave 4 must not add one. |

No credentials are involved anywhere on this path: the renderer has none, accepts none,
and the proxy forwards none.

## Measured, 2026-08-08

`relief-compose-driver.mjs` against real Next.js route handlers and a real renderer
container (`--cpus 1 --memory 1500m`, emulated), 320 x 320:

```
capabilities through the proxy   bound_by=memory  high=818px  ~11.95s
POST /api/relief/render          176 ms, returned a job id
stages seen through the proxy    sphere_shade -> height_overlay -> ray_shade
                                 -> ambient_shade -> save
result                           image/png, 77662 bytes
identical resubmit               88 ms, cached, no job created
result-by-key                    byte-identical to the by-job result
malformed ids and keys           refused at the proxy
```

Note `memory.source` came back as `cgroup-v2` with `limit_bytes` set, rather than the
`meminfo` fallback seen in doc 27's earlier run — doc 22's probe reading the real
container limit, once `--memory` is actually applied.

**Compose path verified 2026-08-08, second attempt.** `compose_smoke.sh` ran clean end to
end: both images built (`platform: linux/amd64` fixed a hard failure on Apple Silicon —
`rocker/geospatial` has no arm64 manifest), the renderer answered on no host port, and the
app reached it over the compose network by service name (`http://renderer:8000`). All 9
driver checks passed, including the cache-hit collection-by-key path.

```
capabilities            bound_by=memory  high=799px  ~11.40s
POST /api/relief/render 624 ms -> job id
stages through proxy    sphere_shade -> height_overlay -> ray_shade -> ambient_shade
result                  image/png, 77662 bytes, type intact
identical resubmit      168 ms, cached, no job
result-by-key           byte-identical to result-by-job
malformed ids/keys      refused at the proxy
```

Two defects in the compose file itself were found only by running it for real, neither
visible to any unit test: `docker compose build` had no `platform: linux/amd64` on the
renderer, making it **unbuildable** (not slow — impossible) on Apple Silicon; and the
first driver run targeted `127.0.0.1` inside the app container, which answers nothing
because Docker sets `HOSTNAME` to the container id and Next.js standalone binds to
exactly that interface. Both fixed; see `docker-compose.yml` and
`scripts/relief-compose-driver.mjs`.

## Known Issues

- **`docker compose up` fails on a clone with no `.env`.** `env_file: .env` is mandatory
  on Compose < 2.24 (`required: false` was added there; this machine has 2.2.1), so the
  stack cannot start at all until someone copies `.env.example`. Pre-existing — doc 03
  introduced the `env_file` — but Wave 2 is the first thing that makes it bite, because
  the renderer now needs the app container running to be reachable at all.
  `compose_smoke.sh` copies `.env.example` for the duration of a run and removes it again
  only if it created it. A real fix is either bumping the Compose requirement or moving
  the Mapbox variables to `environment:` with `${VAR:-}` defaults.
- The app's standalone image carries no `curl`, no `wget` and no `pngjs` (a
  devDependency). Anything driving it from the inside has to use `node` and its global
  `fetch`, and fixtures have to be built on the host and copied in — which is what
  `compose_smoke.sh` does.

## Bugs

(none yet — populated by /mdd bug when issues are reported)
