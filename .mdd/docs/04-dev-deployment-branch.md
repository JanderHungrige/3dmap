---
id: 04-dev-deployment-branch
title: Create dev-deployment branch
edition: 3dmap2
depends_on: [01-standalone-build-health, 02-dockerfile, 03-local-compose]
source_files: []
routes: []
models: []
test_files: []
data_flow: greenfield
last_synced: 2026-07-11
status: complete
phase: all
mdd_version: 11
tags: [github, git, branching, infra]
path: Platform/Deployment
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues: []
sister_projects: ["/Users/jwh/Code/3DMap (3dmap-server, on_hold)"]
---

# 04 — Create dev-deployment branch

## Purpose

Establish the two-branch convention (`main` / prod, `dev-deployment` / dev) used by
BattleFuel and `3dmap-server`, giving Wave 2's CI workflow (feature 05) a `:dev` tag
trigger to build from.

## Architecture

N/A — branch setup only.

## Data Model

N/A

## API Endpoints

N/A

## Business Rules

- `dev-deployment` branched directly from `main` (which already had Wave 1 merged),
  pushed to `origin` immediately. No other long-lived branches.

## Data Flow

Greenfield.

## Dependencies

- `01-standalone-build-health`, `02-dockerfile`, `03-local-compose` — this is the
  code now present on both `main` and `dev-deployment`.

## Security

N/A

## Known Issues

(none)

## Bugs

(none yet — populated by /mdd bug when issues are reported)
