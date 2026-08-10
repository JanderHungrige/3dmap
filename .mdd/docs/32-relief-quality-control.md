---
id: 32-relief-quality-control
title: Relief quality control — the menu that makes the cost visible before it is spent
edition: 3dmap2
initiative: rayshader-relief
wave: rayshader-relief-wave-3
wave_status: complete
depends_on: [25-quality-ladder, 29-app-relief-client, 19-controls-panel-ux]
relates: [25-quality-ladder, 29-app-relief-client, 31-relief-texture-mode, 33-relief-texture-pipeline]
source_files:
  - lib/reliefLevels.ts
  - components/ReliefControls.tsx
  - components/ControlsPanel.tsx
  - components/ReliefCapabilityProbe.tsx
routes: []
models: []
test_files:
  - lib/__tests__/reliefLevels.test.ts
data_flow: reads-existing
last_synced: 2026-08-08
status: complete
phase: all
mdd_version: 11
tags: [quality-ladder, leva, ui, capabilities, webgl, texture-limit, rayshader]
path: Display/Relief
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues:
  - "ReliefControls and ReliefCapabilityProbe are built and typechecked but not yet
    mounted — doc 33 owns the state they need (capabilities fetch, job, render trigger)
    and mounts them. Verified in the browser as part of doc 33's verification, not here."
  - "Pre-existing, not introduced by this feature: components/MapCanvas.tsx (478 lines)
    and components/CityscapeMap.tsx (560 lines) are both over CLAUDE.md's 300-line gate.
    Wave 3 added roughly six lines to each. Splitting them is its own change — the two
    files are near-duplicates of one another, so the real fix is extracting the shared
    TerrainMesh rather than cutting each in half."
sister_projects: []
---

# 32 — Relief quality control

## Purpose

Doc 25 built a ladder that reports, for each of five levels, the largest safe matrix edge
and a fitted time estimate. Nothing displays it. This feature is the menu — and the
**explicit Render button** that stops a dropdown fidget from spending three minutes of a
2-vCore box shared with three other stacks.

The initiative's requirement that *"'crazy' is an informed choice rather than a dare"* is
satisfied here or nowhere: it is the difference between a level named `crazy` and a level
labelled `crazy — 2048 px, ~75 s`.

## Architecture

Everything that turns `ReliefCapabilities` into strings lives in `lib/reliefLevels.ts` as
pure functions. The React component reads them and renders Leva controls. That split is
what makes the labelling testable — the formatting rules below are assertions, not
eyeballing.

```
GET /api/relief/capabilities?max_texture_px=…&source_pixels=…
        │
        ▼
  ReliefCapabilities { levels, bound_by, constants, estimates_are_predictions }
        │
        ▼
  levelOptions(caps)        → ordered [{ name, label, maxEdge, estimatedSeconds }]
  describeBoundBy(caps)     → "capped by this browser's 4096 px texture limit"
  formatJobStatus(job)      → "ambient_shade · 1 m 12 s"
        │
        ▼
  <ReliefControls>  — Leva: Quality select, Render button, live status, Cancel
```

`max_texture_px` comes from `useThree((s) => s.gl).capabilities.maxTextureSize` — the
renderer that will actually hold the texture. Doc 29 already recorded why not a throwaway
canvas: a second context can report a different limit than the one the texture is uploaded
into, and the ladder shown to the user must be the ladder enforced on submit.

## Business Rules

- **Order is explicit, never the object's.** `levels` arrives as a `Record`, and relying on
  JSON key order to sort a menu from cheapest to most expensive is a bug waiting for a
  serialiser change. `LADDER_ORDER` fixes it, and any level the server sends that is not in
  that list is appended rather than dropped — a new level must not vanish silently.
- **`high` is preselected**, per the initiative. If the server's `default_level` disagrees,
  the server wins: it is the side that measured the memory.
- **An estimate is labelled an estimate.** `estimates_are_predictions` is a wire-level
  field (doc 25) precisely so the UI cannot launder a fitted number into a promise. The
  label carries `~`, and the panel says the durations are predictions from a fitted model.
- **A missing estimate is not zero.** `estimated_seconds` is nullable — "the renderer has
  no measured timing constant" — and renders as *"time unknown"*. A confident `0 s` on a
  three-minute render is worse than no number.
- **`bound_by` is shown, always.** "Why is the maximum only this?" is the first question a
  ceiling provokes, and the answer differs per client: `memory` (the box), `texture` (this
  browser's GPU), or `source` (the heightmap's own resolution). Showing it turns a
  frustrating cap into an explanation.
- **Nothing renders without a press.** Selecting a level changes only the label. This is
  the wave's explicit-trigger decision, and it is the only thing standing between a
  dropdown and a shared box's CPU.
- **The stage is what is displayed, not a percentage.** Doc 28 emits observed stage
  boundaries; `ambient_shade` dominates, so a bare spinner reads as hung for most of a
  render. A predicted percentage would look smoother and lie whenever the box is busy.

## Data Flow

Reads `ReliefCapabilities` from the proxy route doc 29 built. Writes nothing. The selected
level name and a render-request signal are lifted to the parent, which doc 33 consumes —
this feature deliberately does not execute a render.

## Dependencies

- **25-quality-ladder** — the level arithmetic, `bound_by`, and the fitted constants.
- **29-app-relief-client** — `fetchCapabilities`, the typed shapes, and the proxy route.
- **19-controls-panel-ux** — where controls live and how they are grouped.

## Security

No user input reaches the service from here beyond a level name, which is validated
against the ladder the server itself returned.

## Known Issues

(none)

## Bugs

(none yet — populated by /mdd bug when issues are reported)
