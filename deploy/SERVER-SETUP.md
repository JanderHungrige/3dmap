# 3dmap2 — Server Rollout Runbook

How to get 3dmap2 running on the Netcup host (`159.195.148.193`, the same box already
running BattleFuel + funding-tender-tracker) and keep it auto-updating on every push.
Two environments:

| Env  | Branch           | Image tag | Host port | Domain (via NPM)                    |
|------|------------------|-----------|-----------|-------------------------------------|
| prod | `main`           | `:main`   | 3006      | `3dmap.jeanquestenterprise.de`      |
| dev  | `dev-deployment` | `:dev`    | 3005      | `3dmap-dev.jeanquestenterprise.de`  |

The host uses the **exact same pattern** as `funding-tender-tracker`: a prebuilt GHCR
image, a per-env `docker compose` stack, and a cron job (`auto-deploy.sh`) that rolls
new images. Nginx Proxy Manager (already running on the host) terminates TLS and points
each domain at the host port.

---

## 0. One-time: the GitHub Actions secret (do this first, from anywhere)

The client-side Mapbox map token is baked into the image **at build time** by CI, so it
must exist as a repo secret before the images are useful:

```bash
gh secret set NEXT_PUBLIC_MAPBOX_TOKEN --repo JanderHungrige/3dmap
# paste the PUBLIC Mapbox token (pk....) when prompted
```

(It's a public token — URL-restrict it in the Mapbox dashboard to the two domains
above.) After setting it, re-run the CI once per branch so the images get rebuilt WITH
the token baked in — e.g. push an empty commit, or re-run the latest workflow:

```bash
gh workflow run build-and-push --repo JanderHungrige/3dmap --ref main
gh workflow run build-and-push --repo JanderHungrige/3dmap --ref dev-deployment
```

---

## 1. On the host: clone the repo

```bash
ssh <you>@159.195.148.193
sudo mkdir -p /opt/3dmap2 && sudo chown "$USER" /opt/3dmap2
git clone https://github.com/JanderHungrige/3dmap.git /opt/3dmap2
cd /opt/3dmap2
```

## 2. One-time: log in to GHCR (for private image pulls)

```bash
# Use a GitHub PAT with read:packages scope as the password.
echo <YOUR_GHCR_PAT> | docker login ghcr.io -u JanderHungrige --password-stdin
```

(If the host is already logged in to GHCR for BattleFuel/funding-tender-tracker, this is
already done — the login is host-wide, not per-repo.)

## 2b. One-time: create the shared relief network

```bash
docker network create relief-net
```

The rayshader renderer (doc 35) runs **once** for the whole box, inside the **prod** stack,
and the dev app reaches it across compose projects over this network. Two renderers at
~1.5 GB would not fit alongside BattleFuel, Förderung and `3dmap-server`.

`auto-deploy.sh` also creates it on every tick (idempotently), so a host rebuild cannot
lose it. Running it here just means the first manual `up -d` works before any cron tick
has happened. Creating it twice is harmless.

It is declared `external: true` in `compose.app.yml` so compose can never invent a
*project-scoped* substitute — that would give dev its own `renderer` DNS namespace and
silently break the one-renderer-for-both-environments design. If the network is genuinely
missing, `up` fails with `network relief-net declared as external, but could not be found`
and starts nothing. Note `docker compose config` does **not** catch this — only `up` does.

## 3. Create the env-files (real values, gitignored)

```bash
cp deploy/.env.prod.example deploy/.env.prod
cp deploy/.env.dev.example  deploy/.env.dev
```

Edit each and fill in the Mapbox values (these feed the **server-side** API routes;
the client map token is already baked into the image from step 0):

```
# deploy/.env.prod   (and .env.dev — same keys, different COMPOSE_PROJECT_NAME/port/tag)
NEXT_PUBLIC_MAPBOX_TOKEN=pk....      # same public token as the GH secret
MAPBOX_SECRET_TOKEN=sk....           # secret token, for the mapbox-usage route (optional)
MAPBOX_USERNAME=<your-mapbox-user>   # for the mapbox-usage route (optional)
```

`APP_PORT`, `IMAGE_TAG`, and `COMPOSE_PROJECT_NAME` are already correct in the examples
(3006/main/3dmap-prod and 3005/dev/3dmap-dev) — don't change them.

## 4. First manual bring-up (both envs)

```bash
docker compose --env-file deploy/.env.prod -f deploy/compose.app.yml up -d   # :3006
docker compose --env-file deploy/.env.dev  -f deploy/compose.app.yml up -d   # :3005
```

Verify locally on the host (before touching DNS/NPM):

```bash
curl -s http://localhost:3006/api/health   # -> {"status":"ok"}
curl -s http://localhost:3005/api/health   # -> {"status":"ok"}
```

## 5. Install the auto-deploy cron

The cron runs under **root's** crontab — the deploy user is not in the `docker` group,
matching the sibling apps — with a `sleep 45` offset so 3dmap2's pulls do not collide with
the other projects' ticks at `:00` and `:30`:

```bash
sudo touch /var/log/3dmap2-deploy.log && sudo chown "$USER" /var/log/3dmap2-deploy.log
( sudo crontab -l 2>/dev/null | grep -v 3dmap2; \
  echo '* * * * * sleep 45; cd /opt/3dmap2 && /usr/bin/env bash deploy/auto-deploy.sh deploy/.env.prod >> /var/log/3dmap2-deploy.log 2>&1'; \
  echo '* * * * * sleep 45; cd /opt/3dmap2 && /usr/bin/env bash deploy/auto-deploy.sh deploy/.env.dev  >> /var/log/3dmap2-deploy.log 2>&1' \
) | sudo crontab -
```

Each tick rolls whatever the environment's active profiles select — `app` for dev, `app`
**and** `renderer` for prod (doc 37). Two entries, one script, one host-wide lock.

From now on, every push to `main`/`dev-deployment` → CI builds+pushes the image → the
cron picks it up within a minute and rolls the container. Confirm it's ticking:

```bash
tail -f /var/log/3dmap2-deploy.log
```

## 6. Nginx Proxy Manager — add two proxy hosts

In the NPM web UI (the same instance fronting BattleFuel/funding-tender-tracker):

**Proxy Host 1 — prod**
- Domain: `3dmap.jeanquestenterprise.de`
- Scheme: `http`, Forward Host: `159.195.148.193` (or `127.0.0.1`), Forward Port: `3006`
- Block Common Exploits: on. Websockets Support: **not required** (this app has none).
- SSL tab: request a Let's Encrypt cert (or use the existing wildcard), Force SSL on.

**Proxy Host 2 — dev**
- Domain: `3dmap-dev.jeanquestenterprise.de`
- Scheme: `http`, Forward Host: `159.195.148.193`, Forward Port: `3005`
- Same SSL settings.

## 7. DNS

Both subdomains need an A record → `159.195.148.193`. If `*.jeanquestenterprise.de` is
already wildcarded (as it appears to be for BattleFuel's subdomains), nothing to add —
just confirm they resolve:

```bash
dig +short 3dmap.jeanquestenterprise.de
dig +short 3dmap-dev.jeanquestenterprise.de
```

## 8. Final verification (the Wave 3 demo-state)

```bash
curl -s https://3dmap.jeanquestenterprise.de/api/health       # {"status":"ok"}
curl -s https://3dmap-dev.jeanquestenterprise.de/api/health   # {"status":"ok"}
```

Then open each domain in a browser and confirm the **map actually renders** (this is
what the build-time token in step 0 buys you — if the map is blank, the secret wasn't
set or the image wasn't rebuilt after setting it).

---

## Updating later

- **App code:** just push to `main` (prod) or `dev-deployment` (dev). CI + cron handle
  the rest.
- **A new Mapbox token:** update the `NEXT_PUBLIC_MAPBOX_TOKEN` GH secret, re-run CI so
  the image rebuilds with it, and update the host env-files for the server routes.
- **Manual roll right now:** `cd /opt/3dmap2 && deploy/auto-deploy.sh deploy/.env.prod`.
