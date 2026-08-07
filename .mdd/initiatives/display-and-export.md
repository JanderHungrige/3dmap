---
id: display-and-export
title: 3dmap2 Display Modes & Printable Export
status: active
version: 2
hash: 4c5af82b
created: 2026-08-04
---

# 3dmap2 Display Modes & Printable Export

## Overview

Two user-facing capabilities that are not performance work and therefore do not belong
in `performance-optimization` (both of whose waves are complete):

1. **A texture-free display mode.** Seen by accident during Wave 2 testing, before the
   satellite tiles had loaded: grey buildings standing on a grey height profile. It
   reads as a physical model rather than a photo, and it is worth having deliberately.
2. **Export a genuinely 3D-printable file.** The app already offers STL and OBJ, but
   neither currently produces something a slicer can print (see below).

These are related more than they look: the grey model *is* what the printed object
looks like, so the display mode doubles as a print preview.

## What the export situation actually is (measured 2026-08-04)

`components/CanvasControls.tsx` already wires `STLExporter` (binary) and `OBJExporter`.
Two problems make the output unprintable:

| Problem | Location | Consequence |
|---------|----------|-------------|
| Exports a single mesh found by `userData.isTerrain` | `CanvasControls.tsx:89`, `:114` | Buildings are excluded. Since Wave 2 they live inside a `<group>`, so the `scene.children.find(child => child.type === 'Mesh' …)` lookup would miss them regardless. |
| The terrain is a displaced `THREE.PlaneGeometry` | `MapCanvas.tsx`, `CityscapeMap.tsx` | An **open surface with a boundary** — a zero-thickness sheet. Not a solid, so a slicer has nothing to fill. `side: DoubleSide` is a material setting and changes no geometry. |

So "add 3D print export" is not a new exporter. It is **making a watertight solid**:
the terrain surface, skirt walls dropped from its boundary to a base plane, and a
bottom cap — then scaled to real millimetres.

The individual building prisms are already closed volumes (`ExtrudeGeometry` with
`bevelEnabled: false` produces caps plus side walls), so once the ground is a solid,
buildings union with it correctly at slice time. They do not need boolean CSG.

GLB is unaffected — `GLTFExporter` walks the whole scene, so it already includes
buildings. It is a visualisation format, not a print format.

## Product Decisions (settled with the user, 2026-08-04)

- [x] Where does this work live? **A new initiative**, planned and built next — "in
      between" in time rather than bolted onto a render-performance initiative.
- [x] What goes into the printable file? **It follows the generated view.**
      *Generate 3D Map* → terrain solid only. *Generate Cityscape (3D Buildings)* →
      terrain solid + buildings. No extra toggle: what you exported is what you were
      looking at.
- [x] Is the grey mode a new dropdown entry or a separate control? **A dropdown entry**
      alongside the existing textures, labelled for what it does.

## Open Product Questions

- [x] Should OBJ also become the solid, or stay a surface export? **Both STL and OBJ
      export the solid.** Two mesh formats disagreeing about what "the model" is would
      be a trap, and today's OBJ (terrain surface only, no buildings) is not behaviour
      anyone can plausibly be relying on. GLB stays the visualisation format and keeps
      exporting the live scene.
- [x] Should the app offer 3MF as well? **Not in Wave 1.** STL carries no units and
      every slicer assumes millimetres, so Wave 1 removes the ambiguity the cheap way:
      the export control states the model size in mm. 3MF (units declared in the file)
      is a candidate for a later wave — see Deferred below.
- [x] Minimum printable feature size? **Out of scope for Wave 1**, deferred rather than
      guessed — see Deferred below.

## Deferred (not blocking Wave 1)

- **3MF export.** Explicit units, so a mis-scaled print becomes impossible rather than
  merely unlikely.
- ~~**Minimum feature size handling.**~~ Promoted to **Wave 4** (`unprintable-building-cull`)
  on 2026-08-04. The answer is *cull*, not auto-thicken: thickening changes the model's
  shape and would silently misrepresent the city.
- **Hollowing / infill-friendly base.** A solid terrain block prints slowly and uses a
  lot of filament; a shelled version would print faster. Only worth doing once someone
  has actually printed one.

## Waves

Split into one wave per feature so each lands, gets verified on dev and is closed on its
own rather than as a three-feature batch.

| Wave | File | Demo-state | Status |
|------|------|------------|--------|
| Wave 1 | waves/display-and-export-wave-1.md | Selecting "No Texture (Grey Model)" renders terrain and buildings as a plain grey model whose relief is readable from shading alone, fetches zero map tiles, and leaves the terrain heightmap untouched. | complete |
| Wave 2 | waves/display-and-export-wave-2.md | `npm run print:sample` writes an STL from real terrain that opens in a slicer as one closed solid — zero boundary edges, zero non-manifold edges — at the requested millimetre size, with a base, and with buildings included when supplied. | complete |
| Wave 3 | waves/display-and-export-wave-3.md | Choosing STL and clicking Save downloads a watertight solid at the model size shown in the controls — terrain only from *Generate 3D Map*, terrain plus buildings from *Generate Cityscape* — and re-loading the file confirms zero boundary edges. | complete |
| Wave 4 | waves/display-and-export-wave-4.md | Exporting a dense city at a chosen print detail level produces an STL under a stated triangle budget that is still watertight, opens in a slicer without repair, and reports how much height accuracy was traded away. | planned |

Wave 1 was independent and is complete. Wave 3 depends on Wave 2, and Wave 4 on Wave 3.
Wave 2 deliberately carries a CLI demo-state (`npm run print:sample`) rather than being
declared undemonstrable, so the solid can be opened in a real slicer before any UI work.

Wave 4 was added after Wave 3's open research surfaced the size problem: a Manhattan
export is ~325,000 terrain triangles plus ~10,540 building prisms, and at a 150 mm model
width one terrain grid cell is ~0.3 mm — below a typical 0.4 mm nozzle. Reduction is
therefore its own wave rather than something smuggled into the export wiring.

Further work (the deferred items above, plus the existing `TODO.md` backlog) will be
promoted to waves as it is picked up.
