# 3D Terrain Map Generator

![3D Terrain Map Generator rendering satellite-textured terrain with 3D buildings](docs/images/3d-terrain-demo.png)
<img width="1330" height="753" alt="image" src="https://github.com/user-attachments/assets/293d6a79-c8b1-4739-8840-eb96a2cbcbea" />

A Next.js application that generates photorealistic 3D terrain maps based on GPS coordinates. Input a bounding box, and the app renders a 3D mesh of that area with interchangeable textures (Satellite vs. Map Data).

## Features

- **Interactive 3D Terrain Visualization** - Render realistic 3D terrain using Mapbox Terrain-RGB elevation data
- **Texture Switching** - Toggle between Satellite and Streets/Outdoors textures
- **Height Exaggeration Control** - Adjust elevation scale for better visualization
- **Export Options** - Save as JPEG, GLB (3D model), or SVG wireframe
- **Auto-rotation** - Optional automatic camera rotation for presentation
- **Tile Stitching** - Automatically fetches and stitches multiple map tiles for seamless coverage
- **Artifact Filtering** - Hampel filter for robust outlier detection and removal
- **Resolution Control** - Adjustable mesh resolution (128-1024 segments) for performance vs quality tradeoff

## Tech Stack

- **Framework:** Next.js 14+ (App Router)
- **Styling:** Tailwind CSS
- **3D Rendering:** Three.js, React Three Fiber, Drei
- **Geospatial:** Mapbox Tilebelt
- **UI Controls:** Leva
- **Icons:** Lucide React

## Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Set up Mapbox token:**
   - Get a free Mapbox token from [mapbox.com](https://www.mapbox.com/)
   - Create a `.env.local` file in the root directory:
     ```
     NEXT_PUBLIC_MAPBOX_TOKEN=your_mapbox_token_here
     ```

3. **Run the development server:**
   ```bash
   npm run dev
   ```

4. **Open your browser:**
   Navigate to [http://localhost:3000](http://localhost:3000)

## Usage

1. **Get Bounding Box Coordinates:**
   - Click the "Get Coordinates" button to open the bounding box tool
   - Select your area of interest
   - Copy the coordinates (format: minLon, minLat, maxLon, maxLat)

2. **Generate 3D Map:**
   - Paste the coordinates into the input field
   - Click "Generate 3D Map"
   - Wait for tiles to load and process

3. **Customize:**
   - Use the controls panel to switch textures
   - Adjust height exaggeration slider
   - Toggle auto-rotation
   - Export your map in various formats

## Example Coordinates

- San Francisco Bay Area: `-122.5, 37.7, -122.3, 37.8`
- Grand Canyon: `-112.1, 36.0, -111.9, 36.2`
- Mount Everest: `86.9, 27.9, 87.0, 28.0`

## How It Works

1. **Tile Calculation:** The app calculates the optimal zoom level and required tile coordinates to cover your bounding box
2. **Tile Fetching:** Downloads Mapbox Terrain-RGB (elevation), Satellite, and Streets tiles
3. **Stitching:** Combines multiple tiles into seamless textures on HTML Canvas
4. **Height Mapping:** Converts Terrain-RGB values to elevation data using true vertex displacement
5. **3D Rendering:** Creates a high-resolution mesh with vertex displacement using React Three Fiber

## Terrain-RGB to Elevation Conversion

The application uses Mapbox Terrain-RGB tiles to extract elevation data. Each pixel's RGB values are converted to height in meters using the following formula:

```
height = -10000 + ((R * 256 * 256 + G * 256 + B) * 0.1)
```

Where:
- **R** = Red channel value (0-255)
- **G** = Green channel value (0-255)
- **B** = Blue channel value (0-255)

### How It Works:

1. **RGB to Decimal Conversion:**
   - The RGB values are combined into a single decimal number: `R * 256² + G * 256 + B`
   - This gives a value from 0 to 16,777,215

2. **Scale to Meters:**
   - Multiply by `0.1` to convert the encoded value to decimeters, then to meters

3. **Offset:**
   - Subtract `10000` meters to handle negative elevations (below sea level)
   - This allows encoding elevations from -10,000m to +6,777,721.5m

### Example:

If a pixel has RGB values: `R=100, G=50, B=25`

```
height = -10000 + ((100 * 256 * 256 + 50 * 256 + 25) * 0.1)
height = -10000 + ((6,553,600 + 12,800 + 25) * 0.1)
height = -10000 + 656,642.5
height = 646,642.5 meters
```

### Safety Cap:

The code applies a hard cap at **8000 meters** (`ABSOLUTE_MAX_HEIGHT`) to filter extreme outliers, as elevations above this are likely data artifacts (only Mount Everest reaches ~8,848m).

This is the standard Mapbox Terrain-RGB encoding format.

## Height Exaggeration Slider

The Height Exaggeration slider (range: 0.1 to 1.0) multiplies the final elevation value after Terrain-RGB conversion and scaling. It does not modify the formula itself, but scales the visualization result.

### Complete Calculation Flow:

1. **Terrain-RGB to meters** (formula):
   ```
   elevationMeters = -10000 + ((R * 256 * 256 + G * 256 + B) * 0.1)
   ```

2. **Apply base scaling** (for 3D visualization):
   - **Real Scale Mode**: `baseScale = 0.1` (1 meter = 0.1 units in 3D space)
   - **Normalized Scale Mode**: `baseScale = (planeWidth * 0.25) / elevationRange` (scales elevation range to 25% of plane width)

3. **Apply height exaggeration** (slider value):
   ```
   finalElevation = elevationMeters * baseScale * heightExaggeration
   ```
   
   Or in Normalized Mode:
   ```
   finalElevation = (elevationMeters - minElevation) * baseScale * heightExaggeration
   ```

### What the Slider Does:

The slider value acts as a multiplier:

- **Value = 1.0**: Uses the calculated elevation as-is (no exaggeration, true-to-scale in Real Scale mode)
- **Value = 0.5**: Reduces elevation to 50% (flatter terrain)
- **Value = 0.1**: Reduces elevation to 10% (very flat terrain)

### Example:

If the formula calculates `elevationMeters = 1000m`:

- With slider at **1.0**: `finalElevation = 1000 * 0.1 * 1.0 = 100 units` (Real Scale mode)
- With slider at **0.5**: `finalElevation = 1000 * 0.1 * 0.5 = 50 units` (half height)
- With slider at **0.1**: `finalElevation = 1000 * 0.1 * 0.1 = 10 units` (very flat)

The slider allows you to adjust terrain visibility without changing the underlying elevation data from the Terrain-RGB tiles.

## Project Structure

```
├── app/
│   ├── page.tsx          # Main page component
│   ├── layout.tsx         # Root layout
│   └── globals.css        # Global styles
├── components/
│   ├── MapCanvas.tsx     # 3D canvas component
│   ├── ControlsPanel.tsx # Leva controls panel
│   └── CanvasControls.tsx # Export functions
├── lib/
│   ├── tileUtils.ts      # Tile calculation utilities
│   └── tileStitcher.ts   # Tile fetching and stitching
└── package.json
```

## Server Deployment

Production deployment runs on a shared Hetzner host (`159.195.148.193`, alongside other
projects) using the same pattern as its sibling apps: a prebuilt image on GitHub
Container Registry (GHCR), one Docker Compose stack per environment, and a host cron job
(`deploy/auto-deploy.sh`) that polls GHCR and rolls new images. TLS + domains are handled
by Nginx Proxy Manager (NPM).

| Env  | Branch           | Image tag | Host port | Domain                              |
|------|------------------|-----------|-----------|-------------------------------------|
| prod | `main`           | `:main`   | 3006      | `3dmap.jeanquestenterprise.de`      |
| dev  | `dev-deployment` | `:dev`    | 3005      | `3dmap-dev.jeanquestenterprise.de`  |

Pushing to `main` or `dev-deployment` triggers `.github/workflows/deploy.yml`, which
builds the `Dockerfile` and pushes `ghcr.io/janderhungrige/3dmap:<tag>`. The host cron
picks up the new image within ~1 minute. The canonical step-by-step runbook lives in
[`deploy/SERVER-SETUP.md`](deploy/SERVER-SETUP.md); the essentials are below.

### The Mapbox token (build-time, not runtime)

Next.js inlines `NEXT_PUBLIC_*` variables into the **client bundle at build time**, so
the map token must be present when the image is built in CI — a runtime container env var
does **not** reach the compiled browser code (the map would render blank). It is therefore
passed as a Docker `--build-arg` sourced from a GitHub Actions secret:

```bash
# One-time, from a machine with `gh` authenticated (paste the PUBLIC pk.… token):
gh secret set NEXT_PUBLIC_MAPBOX_TOKEN --repo JanderHungrige/3dmap
```

After setting or changing the secret, re-run CI so the images rebuild with it baked in:

```bash
gh run rerun --repo JanderHungrige/3dmap $(gh run list --repo JanderHungrige/3dmap -b main -L 1 --json databaseId -q '.[0].databaseId')
gh run rerun --repo JanderHungrige/3dmap $(gh run list --repo JanderHungrige/3dmap -b dev-deployment -L 1 --json databaseId -q '.[0].databaseId')
```

URL-restrict this public token in the Mapbox dashboard to the two domains above — it ships
in the client bundle by design. (The runtime `MAPBOX_SECRET_TOKEN` / `MAPBOX_USERNAME` are
server-side only, for the `/api/*` routes, and are supplied via the host env-files.)

### First-time host setup

```bash
ssh <user>@159.195.148.193
sudo mkdir -p /opt/3dmap2 && sudo chown "$USER" /opt/3dmap2
git clone https://github.com/JanderHungrige/3dmap.git /opt/3dmap2
cd /opt/3dmap2

# Log in to GHCR once for private pulls (host-wide — skip if already done for a sibling app):
echo <GITHUB_PAT_with_read:packages> | docker login ghcr.io -u JanderHungrige --password-stdin

# Create the env-files (gitignored) and fill in the Mapbox values for the server routes:
cp deploy/.env.prod.example deploy/.env.prod   # then edit
cp deploy/.env.dev.example  deploy/.env.dev    # then edit
```

### Bring the stacks up

```bash
docker compose --env-file deploy/.env.prod -f deploy/compose.app.yml up -d   # :3006
docker compose --env-file deploy/.env.dev  -f deploy/compose.app.yml up -d   # :3005

curl -s http://localhost:3006/api/health && echo   # -> {"status":"ok"}
curl -s http://localhost:3005/api/health && echo   # -> {"status":"ok"}
```

> **Note — containerd pull race:** on a shared host, two image pulls hitting the registry
> at the same instant can corrupt the containerd content store
> (`failed commit on ref … no such file or directory`). If a pull fails this way, just
> retry it; if it persists, `sudo systemctl restart docker` then retry.

### Auto-deploy cron

The cron runs under **root's** crontab (matching the sibling apps — the deploy user isn't
in the `docker` group), with a `sleep 45` offset so 3dmap2's pulls don't collide with the
other projects' cron ticks (which run at :00 and :30):

```bash
sudo touch /var/log/3dmap2-deploy.log && sudo chown "$USER" /var/log/3dmap2-deploy.log
( sudo crontab -l 2>/dev/null | grep -v 3dmap2; \
  echo '* * * * * sleep 45; cd /opt/3dmap2 && /usr/bin/env bash deploy/auto-deploy.sh deploy/.env.prod >> /var/log/3dmap2-deploy.log 2>&1'; \
  echo '* * * * * sleep 45; cd /opt/3dmap2 && /usr/bin/env bash deploy/auto-deploy.sh deploy/.env.dev  >> /var/log/3dmap2-deploy.log 2>&1' \
) | sudo crontab -
```

Verify it's ticking cleanly (no `permission denied`):

```bash
sudo tail -n 20 -f /var/log/3dmap2-deploy.log
```

To roll the latest images immediately instead of waiting for the next tick:

```bash
sudo bash -c 'cd /opt/3dmap2 && ./deploy/auto-deploy.sh deploy/.env.prod && ./deploy/auto-deploy.sh deploy/.env.dev'
```

### Nginx Proxy Manager

In the NPM admin UI, add two Proxy Hosts:

- `3dmap.jeanquestenterprise.de` → `http` → `127.0.0.1:3006` (prod)
- `3dmap-dev.jeanquestenterprise.de` → `http` → `127.0.0.1:3005` (dev)

Enable **Block Common Exploits** and, on the SSL tab, request/attach a certificate and
**Force SSL**. WebSocket support is not required. Confirm DNS resolves to the host
(`dig +short 3dmap.jeanquestenterprise.de`), then verify end-to-end:

```bash
curl -s https://3dmap.jeanquestenterprise.de/api/health && echo
```

### Updating later

Push to `main` (prod) or `dev-deployment` (dev) — CI builds and pushes the image, and the
host cron rolls it within a minute. For a new Mapbox token, update the GitHub secret, re-run
CI (see above), and update the host env-files for the server routes.

## License

MIT

