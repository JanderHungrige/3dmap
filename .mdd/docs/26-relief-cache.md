---
id: 26-relief-cache
title: Relief cache — an LRU whose key is provably closed
edition: 3dmap2
initiative: rayshader-relief
wave: rayshader-relief-wave-2
wave_status: complete
depends_on: [20-heightmap-codec, 21-relief-render-script]
relates: [21-relief-render-script, 23-render-container, 27-relief-service-api]
source_files:
  - scripts/r/cache.R
routes: []
models: []
test_files:
  - scripts/r/tests/test_cache.R
  - scripts/r/tests/test_cache_cores.R
data_flow: greenfield
last_synced: 2026-08-08
status: complete
phase: all
mdd_version: 11
tags: [cache, lru, eviction, sha256, atomic-write, rayshader, docker-volume]
path: Export/Relief
integration_contracts:
  - function: cache_key(heightmap_path, meta, params)
    when: "before every render, and before every result lookup"
    why: "the key is the only guard against serving a PNG that does not match the request;
          a caller that constructs its own key defeats the closed-enumeration check"
satisfies_contracts: []
security_read_sites:
  - "scripts/r/cache.R — cache_get/cache_put resolve entry paths under a caller-supplied
    root; keys are hex sha256 by construction, never caller strings"
known_issues: []
sister_projects: []
---

# 26 — Relief cache

## Purpose

Make the second identical render free. A relief takes minutes; the same bbox at the same
quality asked for twice should cost one render, not two, on a box that has no spare
minutes.

The cache is easy. The **key** is the feature: anything that changes the output pixels and
is not in the key ships a silently wrong PNG, and a shaded relief is exactly the kind of
image that looks plausible when it is wrong.

## Architecture

A flat directory on a named docker volume. One file per entry, named for its key.

```
/cache/
  3f9a…c1.png        a complete entry — the name is the key
  .tmp-3f9a…c1-42-x  a render in flight; never matches the entry pattern
```

Three properties do the work:

- **The entry filename is the key**, which is a hex sha256. There is no index to fall out
  of sync with the directory, and no caller string ever becomes a path component.
- **Writes are atomic.** Render to `.tmp-…` in the same directory, then `file.rename()`.
  A killed render leaves a temp file, which the entry pattern excludes from every lookup.
- **Recency is mtime.** `cache_get` touches the file on a hit; eviction deletes oldest
  first. No sidecar to keep consistent, and it survives a restart because it lives in the
  filesystem rather than in a process.

## Data Model

No database. On disk:

| Path | Meaning |
|------|---------|
| `<root>/<key>.png` | a complete cache entry; `<key>` is 64 hex chars |
| `<root>/.tmp-<key>-<pid>-<n>` | an in-flight write; invisible to lookups |

`cache_stats(root)` returns `list(entries, bytes, temp_files, temp_bytes)`.
`cache_sweep(root, cap_bytes)` returns `list(evicted, bytes_before, bytes_after)`.

## API Endpoints

None directly. Consumed by `/render` and `/jobs/:id/result` in doc 27.

## Business Rules

### 1. The key enumeration is closed, and enforced

Every field of `relief_params()` is classified exactly once — either it is in the key or
it is on the explicit exclusion list. A field in neither is a **hard error**, not a
silent omission:

```
cache_key: unclassified render parameter(s): <name>
  Add to CACHE_KEY_PARAMS if it changes the output pixels,
  or to CACHE_EXCLUDED_PARAMS if it does not.
```

This is the whole answer to "is the cache key complete?". The list cannot drift, because
adding a parameter to `relief_params()` without deciding about the cache fails loudly the
first time a key is computed — at test time, not in production three weeks later with a
directory full of wrong PNGs.

**In the key** (each changes pixels):

| Source | Fields |
|--------|--------|
| heightmap file | sha256 of the PNG bytes — covers the grid and its dimensions |
| sidecar | `width`, `height`, `minElevation`, `scale`, `metersPerPixel`, `renderVersion` |
| params | `max_edge`, `texture`, `height_alpha`, `ray_maxsearch`, `ray_sunaltitude`, `ray_sunangle`, `ambient`, `ambient_sunbreaks` |

**Excluded**, deliberately:

| Field | Why |
|-------|-----|
| `cores` | Parallelism, not geometry. `ray_shade`/`ambient_shade` split rows across workers and recombine them; the per-pixel result does not depend on how many workers computed it. Including it would cause a spurious miss every time the service changed its own concurrency. |

The `cores` exclusion is the one claim here that could be wrong, so it is **tested rather
than asserted**. `scripts/r/tests/test_cache_cores.R` renders the same 96 × 80 heightmap
at `cores = 1` and `cores = 2` and compares sha256 of the output PNGs.

Verified 2026-08-08 in the renderer container with `--cpus 2`: **identical**. The suite
also asserts that `relief.R` still passes `multicore = params$cores > 1`, so the proof
cannot silently decay into a comparison of two serial renders. If either test fails,
`cores` belongs in the key and this table is wrong.

`renderVersion` is **required**. It is the mechanism by which changing the R script
invalidates every entry automatically, so a key computed without it would outlive the
shading stack that produced it.

### 2. The canonical string is unambiguous

The key is `sha256` of a sorted, newline-joined `name=value` string. Numbers are
formatted with `%.17g` — full double precision — because `0.1` and `0.100000000000000006`
are different renders and must not collide, and because `as.character()` on a double is
locale- and options-dependent. Logicals render as `TRUE`/`FALSE`, never `1`/`0`, so a
future numeric field cannot alias an existing boolean.

The string is prefixed with a format version (`v1`). Changing how the key is built is
itself a cache invalidation.

### 3. A partial write is never a hit

`cache_get` matches `^[0-9a-f]{64}\.png$` and nothing else. A `.tmp-` file — the residue
of an OOM kill or a container restart mid-render — cannot satisfy a lookup, cannot be
evicted as if it were an entry, and is reaped by the sweep once older than
`temp_ttl_seconds` (default 3600).

### 4. Eviction is least-recently-used, swept on write

Default cap **2 GB**, overridable by `RELIEF_CACHE_MAX_BYTES`. The sweep runs after each
`cache_put`, not on a timer — a timer is a second thing that can be dead without anyone
noticing, and the only moment the cache can exceed its cap is immediately after a write.

Oldest mtime is evicted first. The entry just written is the newest, so a single entry
larger than the whole cap leaves the cache holding exactly that entry rather than
deleting it and reporting a hit that isn't there.

### 5. The cache never invents a root

`cache_put` creates the root directory if absent; `cache_get` on a missing root returns
`NULL` rather than erroring. A cache that is not mounted degrades to no caching, which is
slow — never to a crash, and never to a wrong answer.

## Data Flow

Greenfield — no existing code is modified. The consumers arrive in doc 27:

```
POST /render
  ├─ cache_key(heightmap_png, meta, params)
  ├─ cache_get(root, key) ─── hit ──► return the PNG, no job created
  └─ miss ──► enqueue ──► render to .tmp ──► cache_put ──► sweep
```

## Dependencies

- `20-heightmap-codec` — defines the sidecar fields that enter the key.
- `21-relief-render-script` — defines `relief_params()`, whose fields the closed
  enumeration classifies. **These two move together:** adding a field to either without
  updating `CACHE_KEY_PARAMS` is the failure this design makes loud.

## Security

The cache stores rendered terrain imagery — no credentials, no personal data, nothing to
mask before storage.

The one boundary that matters is **path construction**. Entry paths are
`file.path(root, paste0(key, ".png"))` where `key` is the hex output of `digest::digest`,
so it is 64 characters of `[0-9a-f]` by construction and cannot contain `/`, `..`, or a
null byte regardless of what the caller supplied as heightmap or params. `cache_get` and
`cache_put` additionally reject any key that does not match `^[0-9a-f]{64}$` — a cheap
assertion that keeps the guarantee local rather than depending on every caller having
gone through `cache_key()`.

`root` itself is trusted configuration, not user input; it comes from an environment
variable set at container start.

## Known Issues

- `test_cache_cores.R` needs the `magick` R package (via `add_overlay`) and therefore
  runs only in the renderer container, not against a bare local R install. The rest of
  `test_cache.R` is pure arithmetic and file handling and runs anywhere.

## Bugs

(none yet — populated by /mdd bug when issues are reported)
