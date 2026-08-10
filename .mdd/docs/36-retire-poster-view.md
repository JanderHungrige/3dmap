---
id: 36-retire-poster-view
title: Retire the 2D poster view — the old render path, and the docs that described it
edition: 3dmap2
initiative: rayshader-relief
wave: rayshader-relief-wave-4
wave_status: complete
depends_on: [33-relief-texture-pipeline]
relates: [21-relief-render-script, 33-relief-texture-pipeline, 31-relief-texture-mode]
source_files:
  - app/page.tsx
  - CLAUDE.md
  - RAYSHADER_SETUP.md
  - TODO.md
routes: []
models: []
test_files:
  - lib/__tests__/posterRetired.test.ts
data_flow: reads-existing
last_synced: 2026-08-09
status: complete
phase: all
mdd_version: 11
tags: [cleanup, dead-code, rayshader, removal, documentation, nextjs]
path: Display/Relief
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues: []
sister_projects: []
---

# 36 — Retire the 2D poster view

## Purpose

The initiative decided in its first session to retire the 2D poster view, and staged the
removal for Wave 4 *because it is user-visible*. Wave 3 delivered the replacement — relief
painted on the mesh, navigable with the OrbitControls the app already had. This feature
removes what it replaced, and fixes the documents that still describe the old path as
though it were current.

## What goes, and why each piece

| Removed | Size | Why |
|---------|------|-----|
| `app/api/rayshader-render/route.ts` | 129 lines | A blocking POST that spawns a hardcoded macOS conda `Rscript` path (`:33`). Dead in any container since it was written, and the blocking transport could never survive the proxy timeouts a multi-minute render implies. |
| `scripts/render_map.R` | 182 lines | Fetches its own Mapbox tiles and re-derives zoom, mosaic and crop — the duplicate computation the initiative removed by handing the service the app's own array. Its only caller was the route. |
| The "Generate Rayshader Map (High Quality)" button | ~20 lines | The entry point to a path that no longer exists. |
| The `viewMode === 'rayshader'` branch | ~35 lines | Loading spinner, error state, retry button and `<img>` — a whole second display mode. |
| `rayshaderImage` / `rayshaderLoading` / `rayshaderError` state, and `handleGenerateRayshader` | 4 vars + a handler | Only ever read by the above. |

`viewMode` narrows from `'r3f' | 'rayshader' | 'cityscape'` to `'r3f' | 'cityscape'`, which
is what makes this removal checkable by the type system rather than by grep.

## The documents matter as much as the code

Three files describe the old path as current, and have been wrong for the entire life of
this initiative:

- **`CLAUDE.md`** still says *"`app/api/rayshader-render/route.ts` is dead code"* and that
  Wave 2 deletes it — both now stale in different directions. It also predates the
  renderer being deployed at all.
- **`RAYSHADER_SETUP.md`** predates the working script entirely: it describes the route as
  *"a placeholder that generates fake SVG images"*, which stopped being true before Wave 1.
  Its "Option 3" sidecar proposal is what the initiative actually built, so the useful
  content is now spread across docs 23, 27 and 35. **Retired rather than rewritten** — a
  setup guide for a thing that is now deployed by `deploy/SERVER-SETUP.md` is a second
  source of truth, and this one has been the wrong one since the beginning.
- **`TODO.md`** item 4 describes the dead route as outstanding work. Done, so it goes.

A stale document that contradicts the code is worse than no document, because it is
believed. This is the moment they stop being wrong.

## Business Rules

- **Nothing user-facing is lost.** The 3D view already exports PNG and JPEG, so a poster is
  a screenshot of a better scene — and unlike the old path it is navigable first.
- **The removal is total.** No commented-out blocks, no `.bak`, no unreferenced R script
  left "for reference". An unreferenced 182-line script that still fetches Mapbox tiles is
  an invitation to wire it back up.
- **The type system does the checking.** Narrowing the `viewMode` union means a missed
  reference is a compile error, not something a reviewer has to spot.
- **A test asserts the absence**, so the removal cannot quietly regress in a later merge.

## Data Flow

Removes a flow rather than adding one: `page.tsx → POST /api/rayshader-render → spawn
Rscript → scripts/render_map.R → PNG → <img>` no longer exists. The replacement flow
(doc 33) shares only the word "rayshader".

## Dependencies

- **33-relief-texture-pipeline** — the replacement had to exist and be demonstrated before
  this could be removed. It does, and it was (doc 33's verification).

## Security

Strictly a reduction. The removed route spawned a child process with an
environment-derived binary path and passed user-supplied bbox values into it. Nothing
replaces that: the new path talks HTTP to a container that holds no credentials.

## Verification (2026-08-09)

**477 lines of code and stale documentation removed**, 57 added (the absence test):

| File | Lines removed |
|------|---------------|
| `scripts/render_map.R` | 182 (deleted) |
| `app/api/rayshader-render/route.ts` | 129 (deleted) |
| `app/page.tsx` | 106 net |
| `RAYSHADER_SETUP.md` | 58 (deleted) |

- **`npm run build` succeeds**, and the route table confirms it: `/api/rayshader-render`
  is absent while all five `/api/relief/*` routes are present. A production build was run
  rather than trusting `tsc` alone, because this was a structural JSX change — the
  three-arm view ternary collapsed to two.
- **243/243 tests**, including the 8 new ones asserting the absence.
- The collapsed ternary was re-read to confirm the arms did not invert:
  `bbox ? (viewMode === 'r3f' ? <MapCanvas> : <CityscapeMap>) : <empty state>`.
- Narrowing `viewMode` to `'r3f' | 'cityscape'` means any missed reference is a compile
  error. There were none.

## Known Issues

(none)

## Bugs

(none yet — populated by /mdd bug when issues are reported)
