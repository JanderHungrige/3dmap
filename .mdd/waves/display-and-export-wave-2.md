---
id: display-and-export-wave-2
title: "Wave 2: Printable solid builder"
initiative: display-and-export
initiative_version: 1
status: complete
depends_on: none
demo_state: "Running `npm run print:sample` writes an STL from real terrain that opens in a slicer or mesh viewer as one closed solid — zero boundary edges, zero non-manifold edges — at the requested millimetre size, with a base to stand on, and with buildings included when they are supplied."
created: 2026-08-04
hash: 71cf25b8
---

# Wave 2: Printable solid builder

## Demo-State
Running `npm run print:sample` writes an STL from real terrain that opens in a slicer
or mesh viewer as **one closed solid** — zero boundary edges, zero non-manifold edges —
at the requested millimetre size, with a base to stand on, and with buildings included
when they are supplied.
*(This wave is not complete until this can be manually demonstrated.)*

**Verified 2026-08-04.** The user opened the generated STL in a slicer and it was
accepted. Note the first artifact shipped for this check was wrong — the buildings were
invisible because `scripts/print-sample.ts` passed `terrainImageData: null` and
`useRealScale: false` (the branch the app never uses). The builder was correct
throughout; the demo script was not. See doc 17 for the full account and the latent
app-side scale bug it surfaced.

**Why this wave has a CLI demo-state.** The builder is a pure module with no UI; Wave 3
is what puts it behind the Save button. Rather than declare a wave that cannot be shown,
the sample script *is* the demonstration — it produces a file you can drop into a slicer
and see accepted. That is a stronger demonstration than a screenshot anyway.

## Success Criteria (measured, not impressions)

| Metric | Baseline (2026-08-04) | Target |
|--------|-----------------------|--------|
| Boundary edges (edge used by exactly 1 triangle) | **> 0** — a displaced `PlaneGeometry` is an open sheet, its whole border is boundary | **0** |
| Non-manifold edges, **ground solid** (edge used by ≠ 2 triangles) | n/a (already open) | **0** |
| Inconsistently wound edges, **ground solid** | n/a | **0** |
| Signed volume | n/a | **positive** (a closed mesh can still be inside-out) |
| Terrain triangles in the output | — | **identical** to the input geometry's, position for position |
| Model width | world units (`planeWidth` = 10) | **configured mm ± 0.01 mm** |
| Base thickness below the lowest terrain point | none | **≥ configured minimum**, and > 0 |
| Buildings appended when supplied | absent | **present**, triangle count equal to the supplied chunks |
| Degenerate input (2×2 grid, zero-area footprints) | — | **does not throw** |

"Watertight" is checked numerically: build a map of undirected edges over the output
triangles and assert every one is shared by exactly two triangles. That is precisely
what a slicer needs, and it is far more reliable than eyeballing a preview.

**Criteria refined during the build (2026-08-04).** Two changes, both because the
original wording was not achievable or not sufficient:

1. *Non-manifold edges were scoped to the **ground solid**.* The printable model is a
   **set** of closed volumes — the ground plus one prism per building — and adjacent
   buildings genuinely abut, so their shared faces register as non-manifold on the union.
   Driving that to zero would need boolean CSG, which this initiative explicitly ruled
   out (slicers union overlapping solids themselves). `boundaryEdges` and `signedVolume`
   *do* stay meaningful on the union and are still required to be 0 and positive.
2. *Signed volume was added.* The first implementation was watertight **and inside-out**:
   0 boundary edges, 0 non-manifold edges, and every face pointing the wrong way. Edge
   counting alone cannot see that, so orientation is now checked directly.

## Features
| # | Feature | Doc | Status | Depends on |
|---|---------|-----|--------|------------|
| 1 | printable-solid-builder | .mdd/docs/17-printable-solid-builder.md | complete | — |

### 1. printable-solid-builder
A pure module, `lib/printableSolid.ts` — no React, no renderer — so manifoldness is
testable rather than merely hoped for.

Input: the displaced terrain `BufferGeometry` (the exact one on screen, so the print
matches the preview), optional building chunks, a target width in millimetres and a base
thickness in millimetres.

Output: one closed `BufferGeometry` made of

- **the terrain surface**, triangles unchanged;
- **skirt walls** dropped from the boundary ring of the plane grid to a base plane at
  `minY − baseThickness`;
- **a bottom cap** closing that plane;
- **consistent outward winding** across all three, so normals do not flip at the seams.

Then a uniform scale from world units to the requested millimetre width, applied to
everything including the buildings.

Buildings are appended as-is. They are already closed prisms with the mesh transform
baked into their vertices (perf Wave 2, doc 13), so they arrive in the same coordinate
space and need no boolean union — a slicer resolves overlapping closed volumes.

Ships with `scripts/print-sample.ts` (`npm run print:sample`) writing a real STL to disk,
which is both the demo-state and the way the numbers above get measured outside a browser.

## Open Research
- Whether the skirt should drop from the terrain's **boundary vertices** or from a
  rectangle at the bbox edges. They differ once displacement moves the border vertices
  vertically: the former guarantees a gap-free seam, the latter gives a cleaner
  straight-sided model. Decide by building both and looking at the seam.
- Whether `mergeGeometries` is the right join here or whether the solid should be
  assembled directly into typed arrays. The terrain alone is ~325k triangles at full
  resolution, so an extra full copy may matter.
