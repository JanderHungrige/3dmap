---
id: 03-local-compose
title: Local docker-compose stack
edition: 3dmap2
depends_on: [02-dockerfile]
source_files:
  - docker-compose.yml
  - .env.example
routes: []
models: []
test_files: []
data_flow: greenfield
last_synced: 2026-07-09
status: complete
phase: all
mdd_version: 11
tags: [docker-compose, local-dev, deployment]
path: Platform/Deployment
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues: []
sister_projects: ["/Users/jwh/Code/3DMap (3dmap-server, on_hold)"]
---

# 03 — Local docker-compose stack

## Purpose

Close out Wave 1's demo-state: `docker compose up` runs 3dmap2 locally from the image
built in feature 02, proving the full local dev/test loop before Wave 2 wires CI.

## Architecture

Root `docker-compose.yml`, single `app` service built from the root `Dockerfile`,
`env_file: .env` (real values, gitignored — matches `.env.local`'s existing
gitignore pattern), port `3000:3000`.

## Data Model

N/A

## API Endpoints

N/A — infrastructure only.

## Business Rules

- Unlike 3dmap-server's Mapbox creds (optional, app boots without them), this app's
  core map rendering needs `NEXT_PUBLIC_MAPBOX_TOKEN` to function — `.env.example`
  documents all three vars as required for a meaningful local run, though the
  container will still boot and serve `/api/health` without them.
- `.env.example` is a template with placeholder values (committed); real `.env` is
  gitignored, matching the project's existing `.env*.local` pattern.

## Data Flow

Greenfield.

## Dependencies

- `02-dockerfile` — the image this compose file runs.

## Security

- No secrets in `docker-compose.yml` itself — only variable *names*, values come
  from the gitignored `.env` file, consistent with global rule (never hardcode
  credentials, never commit `.env`).

## Known Issues

(none)

## Verification (real, not simulated) — Wave 1 demo-state confirmed

- `docker compose up -d --build` with placeholder `.env` values (copied from
  `.env.example`, no real Mapbox tokens needed for this check) — built and started
  cleanly.
- `GET http://localhost:3000/api/health` → `{"status":"ok"}`.
- `GET http://localhost:3000/` → 200.
- `docker compose down` — clean teardown, no orphaned containers/networks.

## Bugs

(none yet — populated by /mdd bug when issues are reported)
