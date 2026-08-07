---
id: 19-controls-panel-ux
title: Controls panel UX — remembered coordinates, gold theme, context-relevant settings
edition: 3dmap2
initiative: display-and-export
wave: display-and-export-wave-3
wave_status: active
depends_on: [18-printable-export-wiring]
relates: [18-printable-export-wiring]
source_files:
  - lib/lastBoundingBox.ts
  - lib/levaTheme.ts
  - components/ControlsPanel.tsx
  - app/page.tsx
routes: []
models: []
test_files:
  - lib/__tests__/lastBoundingBox.test.ts
  - lib/__tests__/controlsPanelExport.test.tsx
data_flow: reads-existing
last_synced: 2026-08-07
status: complete
phase: all
mdd_version: 11
tags: [leva, theming, localstorage, controls, ux, export]
path: Display/Controls
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues: []
sister_projects: []
---

# 19 — Controls panel UX

Three user-reported irritations with the controls panel, all in the same component.

## 1. The millimetre settings appear only where they mean something

`Model size (mm)` and `Base thickness (mm)` are read by exactly one function —
`buildPrintableSolid` — which only STL and OBJ go through. For every other format they
are inert decoration that implies an effect that does not exist:

| Format | Why the settings do nothing |
|--------|-----------------------------|
| PNG, JPEG | framebuffer captures; size is the canvas resolution |
| GLB | `GLTFExporter` walks the live scene in world units — a visualisation format, never scaled to mm |
| SVG | placeholder wireframe |

Both controls now carry
`render: (get) => PRINTABLE_FORMATS.includes(get('Export Format'))`. Leva's `render`
reads the store directly, so visibility follows the dropdown with **no React state and no
re-render** — the same reason the Save button reads refs (doc 18). Values survive being
hidden and re-shown, because hiding does not unregister the input.

## 2. The coordinates are remembered

Reported as: the field *shows* coordinates after a reload, then blanks the moment you
press Generate.

That is the browser's own form restoration putting the old text back into the DOM while
React's `bboxInput` state was still `''`. The field looked usable and was not: the first
re-render after the click reconciled the input back to empty, so the coordinates vanished
exactly when you tried to use them.

`lib/lastBoundingBox.ts` persists the field to `localStorage` on every change and
restores it into React state in a mount effect — deliberately an effect and not a
`useState` initialiser, because `localStorage` does not exist while Next prerenders the
page and seeding from it would desync server and client markup.

Both accessors swallow their errors: storage is absent during SSR and can throw outright
with site data blocked or in private mode, and none of that is a reason to take the page
down over a convenience. The stored value is length-capped so a stray paste cannot fill
storage.

## 3. The panel is gold, not blue

Leva ships a blue-grey theme — `accent*` around #007bff, elevations #292d39/#181c20/
#373c4b, all blue-tinted — which sat oddly in a UI that is otherwise entirely warm.
`lib/levaTheme.ts` restates it in the exact Tailwind values already used across the app
(yellow-700/600/500 and amber-500 for accents, `stone` for the elevations) rather than
approximations, so the panel and the buttons behind it are the same gold.

Theming requires rendering `<Leva theme={…} />` explicitly; left implicit, Leva
auto-mounts its own panel with the stock blue.

### The panel had to come out of its wrapper

`ControlsPanel` used to `return null`, and `app/page.tsx` rendered it inside
`<div className="absolute bottom-6 right-6"><div className="glass …">` — an **empty glass
box**, harmless only because nothing rendered into it. Once the component returned a real
panel, that positioned ancestor captured Leva's floating root and pinned it to the bottom
edge, clipped. The wrapper is gone; `<ControlsPanel />` renders at the top level of
`<main>` and Leva floats and drags as designed.

## Verification

`lib/__tests__/lastBoundingBox.test.ts` — round-trip, overwrite, clear, length cap, and
both throwing-storage paths.

`lib/__tests__/controlsPanelExport.test.tsx` — the visibility rules driven through
`levaStore.getVisiblePaths()`: hidden for PNG/JPEG/SVG, hidden for GLB, shown for STL and
OBJ, value preserved across hide/re-show, other controls unaffected.

Confirmed on the production build: coordinates survive reload **and** the subsequent
Generate; panel renders gold at top-right with the two settings absent under PNG and
present under STL; Save still downloads `terrain-map.stl`.
