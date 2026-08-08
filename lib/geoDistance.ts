/**
 * Ground distance, and the one number rayshader needs to scale its shadows.
 *
 * `calculateDistanceMeters` lived twice — in `MapCanvas.tsx` and again in
 * `CityscapeMap.tsx`, whose copy was labelled "EXACT COPY from MapCanvas". Both were
 * used for the same thing (vertical scale at 1:1) and both carried a dead `avgLat`
 * binding. Wave 3 needed a third caller, which is the point at which a duplicated
 * function stops being harmless.
 */

import type { BoundingBox } from './tileUtils';

/** Mean Earth radius. The value the two inline copies used, kept for bit-compatibility. */
const EARTH_RADIUS_M = 6371000;

/**
 * Haversine distance between two lon/lat points, in metres.
 *
 * Spherical rather than ellipsoidal: at this app's bbox sizes the WGS84 correction is
 * far below the elevation noise it would be compared against.
 */
export function calculateDistanceMeters(
  lon1: number,
  lat1: number,
  lon2: number,
  lat2: number
): number {
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return EARTH_RADIUS_M * c;
}

/**
 * Ground metres per heightmap cell — rayshader's `zscale`.
 *
 * Measured east-west at the bbox's **centre** latitude. One scalar cannot be exact for a
 * Web Mercator grid, whose ground resolution shrinks with `cos(latitude)`, so the
 * question is only whether the error matters: measured across a 1° bbox the centre value
 * sits within 0.94 % of either edge, and within 0.09 % for a 0.1° city bbox. That is a
 * sub-1 % change in shadow length — invisible.
 *
 * It is also the latitude `MapCanvas` already measures at for vertical scale, so the
 * relief and the geometry agree by construction rather than by coincidence.
 */
export function metersPerPixelForBbox(bbox: BoundingBox, width: number): number {
  if (!Number.isFinite(width) || width <= 0) {
    throw new Error(`geoDistance: width must be a positive number, got ${width}`);
  }

  const centreLat = (bbox.minLat + bbox.maxLat) / 2;
  const span = calculateDistanceMeters(bbox.minLon, centreLat, bbox.maxLon, centreLat);

  return span / width;
}
