---
id: display-and-export-wave-4
title: "Wave 4: Printable triangle reduction"
initiative: display-and-export
initiative_version: 1
status: planned
depends_on: display-and-export-wave-3
demo_state: "Exporting a dense city at a chosen print detail level produces an STL under a stated triangle budget that is still watertight, opens in a slicer without repair, and reports how much height accuracy was traded away."
created: 2026-08-04
hash: 596938f5
---

# Wave 4: Printable triangle reduction

## Demo-State
Exporting a dense city at a chosen **print detail** level produces an STL **under a
stated triangle budget** that is still watertight, opens in a slicer without repair, and
**reports how much height accuracy was traded away**.
*(This wave is not complete until this can be manually demonstrated.)*

## Why this wave exists

Wave 3's export is faithful but large. A Lower Manhattan cityscape is ~325,000 terrain
triangles at mesh resolution 512, plus ~10,540 building prisms — before the skirt and
base. That is a big STL to slice, and most of the detail is below what an FDM printer can
resolve anyway: at a 150 mm model width, one terrain grid cell is ~0.3 mm across, well
under a typical 0.4 mm nozzle.

So this is not only a file-size problem. **Detail that cannot be printed still costs
slicing time and print time**, and in the building case it produces walls thinner than
the nozzle, which slicers either drop silently or turn into artefacts.

## Success Criteria (measured, not impressions)

| Metric | Baseline (Wave 3 export, Manhattan @ 512) | Target |
|--------|-------------------------------------------|--------|
| Terrain triangles at the coarsest level | ~325,000 | **≤ 20,000** |
| Total triangles vs the chosen budget | n/a | **≤ budget**, every level |
| Boundary edges after reduction | 0 (Wave 2 guarantee) | **still 0** |
| Non-manifold edges after reduction | 0 | **still 0** |
| Max height error vs the full-resolution surface | 0 (identical) | **reported**, and ≤ 1 % of the model's vertical extent at the default level |
| RMS height error | 0 | **reported** |
| Buildings dropped below the printable-size threshold | 0 (all kept) | **reported as a count**, and none dropped when the threshold is 0 |
| STL still accepted by a slicer without repair | yes | **yes** |

The error figures are *reported*, not merely bounded — the point of a reduction feature is
that the user can see what it cost. A number that is never surfaced is a number nobody
checks.

## Features
| # | Feature | Doc | Status | Depends on |
|---|---------|-----|--------|------------|
| 1 | terrain-grid-resampling | — | planned | — |
| 2 | unprintable-building-cull | — | planned | — |
| 3 | print-detail-control | — | planned | terrain-grid-resampling, unprintable-building-cull |

### 1. terrain-grid-resampling
Resample the heightfield onto a coarser regular grid before the solid is built, rather
than simplifying the finished mesh.

This is deliberately **not** a general mesh simplifier. `SimplifyModifier` (quadric error
metrics) is slow at this scale, has no triangle-budget guarantee, and — the disqualifying
part — can produce non-manifold output, which would break the one property Wave 2 exists
to guarantee. A regular grid resampled to a coarser regular grid is still a regular grid:
manifoldness is preserved by construction, the skirt still has a clean boundary ring to
attach to, and the result is deterministic.

Resampling samples the *filtered heightmap* (not the displaced vertices), so it composes
with the artifact filter rather than fighting it. It reports max and RMS height error
against the full-resolution surface, computed over the original grid points.

Open question for the build: whether to pick the coarse grid by **target resolution**
(128/256/…) or by **triangle budget** and derive the resolution. Budget is friendlier to
the user; resolution is easier to reason about. Decide with real numbers in hand.

### 2. unprintable-building-cull
Drop buildings whose printed footprint would be below a stated minimum feature size.

At a given model width in millimetres, every building's footprint has a real printed
size. Buildings narrower than the threshold are not "small detail" — they are geometry
the slicer cannot honour, and they inflate the triangle count for nothing.

Must report the count dropped, and must be a no-op at threshold 0 so the behaviour is
provably opt-in. This also settles the initiative's deferred "minimum feature size"
question for the printing path — the answer is *cull*, not *auto-thicken*, because
thickening changes the model's shape and would silently misrepresent the city.

### 3. print-detail-control
Surface it: a **Print detail** setting next to the existing model-size control, with the
resulting triangle count and height error shown so the trade is visible before exporting.

Levels should map onto the existing mesh-resolution vocabulary the app already uses
(Low / Medium / High / Ultra) rather than inventing a second one — but note these are
*print* levels, independent of the on-screen `meshResolution`. Exporting coarse while
viewing sharp is a legitimate and probably common combination.

## Open Research
- Establish the actual printable-detail floor empirically: at 150 mm model width, what
  terrain grid resolution stops being visible in a print? Below that, more triangles are
  pure cost. This wants a real print, or at least a slicer preview, not a guess.
- Whether the skirt and base should also be coarsened. They are flat, so they contribute
  few triangles — but the skirt's vertex count is tied to the terrain's boundary ring, so
  it follows the terrain resolution automatically. Confirm that does not open a seam.
- Whether building footprints themselves are worth simplifying (collinear-point removal
  on the polygon rings) or whether culling alone is enough. Measure the triangle share
  buildings actually contribute at each detail level first.
