---
id: 08-npm-proxy-hosts
title: Server rollout runbook + NPM proxy hosts
edition: 3dmap2
depends_on: [07-auto-deploy-cron]
source_files:
  - deploy/SERVER-SETUP.md
routes: []
models: []
test_files: []
data_flow: greenfield
last_synced: 2026-07-11
status: complete
phase: all
mdd_version: 11
tags: [nginx-proxy-manager, dns, tls, deployment, runbook]
path: Platform/Deployment
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues: []
sister_projects: ["/Users/jwh/Code/battlefuel (NPM subdomain pattern)"]
---

# 08 — Server rollout runbook + NPM proxy hosts

## Purpose

The human-executed half of Wave 3: the exact host-side steps to bring the two
environments up, wire them into cron, and expose them via Nginx Proxy Manager +
TLS. Captured as a committed runbook (`deploy/SERVER-SETUP.md`) because these steps
run on `159.195.148.193`, which is not reachable from the build session — they are
performed by the user (same person/box that already runs BattleFuel + funding-tender-tracker).

## Architecture

Two NPM proxy hosts, TLS-terminated, forwarding to the host ports the compose stacks
publish:

```
3dmap.jeanquestenterprise.de      --NPM/TLS-->  159.195.148.193:3006  (prod, :main image)
3dmap-dev.jeanquestenterprise.de  --NPM/TLS-->  159.195.148.193:3005  (dev,  :dev image)
```

No WebSocket support needed (unlike BattleFuel). Same NPM instance and (likely) the same
`*.jeanquestenterprise.de` wildcard DNS already used by the sibling projects.

## Business Rules

- The full ordered procedure lives in `deploy/SERVER-SETUP.md` (steps 0–8): GH secret →
  clone → `docker login ghcr.io` → env-files → first `up -d` → local health check →
  crontab → NPM proxy hosts → DNS → live verification.
- **Step 0 (the GH secret + CI rebuild) must happen before the map works** — otherwise
  the images ship a token-less client bundle and the map renders blank.

## Data Flow

Greenfield.

## Dependencies

- `07-auto-deploy-cron` — the cron/script that keeps the NPM-fronted stacks current.

## Security

- TLS via NPM/Let's Encrypt. No app-level auth (single-user tool, same posture as the
  sibling projects) — the app is exposed publicly at the two domains; nothing sensitive
  is served (the secret Mapbox token stays server-side and is never returned to clients).

## Known Issues

- This feature's demo-state (live on the real domains) can only be completed by the
  user on the host — the build session can't reach `159.195.148.193` or the NPM UI.
  Wave 3 is "code complete" (all repo-side artifacts written + locally verified) but is
  not "demonstrated live" until the runbook is executed on the server.

## Bugs

(none yet — populated by /mdd bug when issues are reported)
