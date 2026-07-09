---
id: 01-standalone-build-health
title: Standalone build output + health route
edition: 3dmap2
depends_on: []
source_files:
  - next.config.js
  - app/api/health/route.ts
  - app/page.tsx
  - app/api/mapbox-usage/route.ts
  - components/CanvasControls.tsx
  - package.json
routes:
  - "GET /api/health"
models: []
test_files: []
data_flow: greenfield
last_synced: 2026-07-09
status: complete
phase: all
mdd_version: 11
tags: [nextjs, docker, health-check, standalone]
path: Platform/Deployment
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues: []
sister_projects: ["/Users/jwh/Code/3DMap (3dmap-server, on_hold)"]
---

# 01 — Standalone build output + health route

## Purpose

Two small prerequisites for a lean Docker build (feature 02): Next.js's
`output: 'standalone'` mode (traces only the files each page actually needs into
`.next/standalone`, so the final image doesn't need `node_modules` or the source
tree), and a `/api/health` route, since Next.js has no built-in health endpoint and
Docker `HEALTHCHECK` / NPM's upstream health check need one.

## Architecture

`next.config.js` gets `output: 'standalone'` added to the existing config (Mapbox
image domain allowlist untouched). `app/api/health/route.ts` is a new, trivial route
handler following the same `NextRequest`/`NextResponse` pattern as the existing
`app/api/*` routes.

## Data Model

N/A

## API Endpoints

| Method | Path | Response |
|--------|------|----------|
| GET | `/api/health` | `{"status": "ok"}`, 200 |

## Business Rules

- Health route has no auth, no external calls — pure liveness check.
- `npm run build` (`next build`) runs ESLint + `tsc` as hard gates — `next build`
  fails on lint/type **errors** (not just warnings). This project had never actually
  been production-built before (dev-only), so four pre-existing errors surfaced and
  were fixed as a prerequisite (see `known_issues` — these are pre-existing bugs, not
  introduced by this feature, fixed because they block the demo-state entirely):
  1. Four unescaped `"` characters in JSX text in `app/page.tsx` (`react/no-unescaped-entities`).
  2. `app/api/mapbox-usage/route.ts`: `typeof value === 'object'` is true for `null`
     too — TS correctly flagged `'requests' in value` as unsafe; added `value !== null`.
  3. `components/CanvasControls.tsx`: `GLTFExporter.parse()` call was missing its
     required `onError` callback argument (was passing `{ binary: true }` in that
     position instead) — added the callback, moved options to the correct 4th arg.
  4. `components/CanvasControls.tsx`: `STLExporter.parse()`'s binary output type
     (`DataView<ArrayBufferLike>`) doesn't satisfy `BlobPart` under strict TS DOM
     lib types (`SharedArrayBuffer` vs `ArrayBuffer`) — cast `.buffer as ArrayBuffer`
     (safe at runtime; STLExporter always allocates a plain `ArrayBuffer` internally).
  5. `@mapbox/tilebelt` had no type declarations — installed
     `@types/mapbox__tilebelt` as a dev dependency (mirrors the existing
     `@types/mapbox__vector-tile` pattern already in `package.json`).

## Data Flow

Greenfield.

## Dependencies

None — first feature doc in this project.

## Security

N/A — no input, no secrets, no external calls.

## Known Issues

- `npm audit` reports 16 vulnerabilities (7 moderate, 8 high, 1 critical) in the
  existing dependency tree — pre-existing, not introduced or fixed here (didn't run
  `npm audit fix --force`, which can be breaking, without discussing scope first).
  Worth a dedicated look before this goes further into production use.
- Build-time console warning `Mapbox API error: 404` during static generation
  (likely `/api/mapbox-usage` being touched during prerendering without a valid
  token in the build environment) — didn't block the build, not investigated
  further; revisit if it turns out to affect the deployed build's static output.

## Bugs

(none yet — populated by /mdd bug when issues are reported)
