/**
 * The shared ground-distance helper, extracted from two byte-identical copies.
 *
 * The extraction has to be behaviour-preserving, so the first test pins the exact
 * function both components were using. The rest cover what the new caller needs:
 * `metersPerPixel` as rayshader's `zscale`.
 */
import { describe, it, expect } from 'vitest';
import { calculateDistanceMeters, metersPerPixelForBbox } from '../geoDistance';

describe('calculateDistanceMeters', () => {
  it('matches the haversine the two components computed inline', () => {
    // One degree of latitude on a 6371 km sphere.
    const d = calculateDistanceMeters(0, 0, 0, 1);
    expect(d).toBeCloseTo((6371000 * Math.PI) / 180, 3);
  });

  it('shrinks an east-west span as latitude increases', () => {
    const equator = calculateDistanceMeters(0, 0, 1, 0);
    const high = calculateDistanceMeters(0, 60, 1, 60);
    expect(high).toBeLessThan(equator);
    // cos(60°) = 0.5, so the span halves.
    expect(high / equator).toBeCloseTo(0.5, 3);
  });

  it('is zero for a degenerate span and symmetric in argument order', () => {
    expect(calculateDistanceMeters(8.5, 47.4, 8.5, 47.4)).toBe(0);
    expect(calculateDistanceMeters(8.5, 47.35, 8.6, 47.45)).toBeCloseTo(
      calculateDistanceMeters(8.6, 47.45, 8.5, 47.35),
      6
    );
  });
});

describe('metersPerPixelForBbox', () => {
  const zurich = { minLon: 8.5, minLat: 47.35, maxLon: 8.6, maxLat: 47.45 };

  it('divides the centre-latitude east-west span by the grid width', () => {
    const width = 1024;
    const centreLat = (zurich.minLat + zurich.maxLat) / 2;
    const span = calculateDistanceMeters(zurich.minLon, centreLat, zurich.maxLon, centreLat);
    expect(metersPerPixelForBbox(zurich, width)).toBeCloseTo(span / width, 9);
  });

  it('stays within 1% of both bbox edges, which is why one scalar is honest', () => {
    const width = 1024;
    const centre = metersPerPixelForBbox(zurich, width);
    const south = calculateDistanceMeters(zurich.minLon, zurich.minLat, zurich.maxLon, zurich.minLat) / width;
    const north = calculateDistanceMeters(zurich.minLon, zurich.maxLat, zurich.maxLon, zurich.maxLat) / width;
    expect(Math.abs(south - centre) / centre).toBeLessThan(0.01);
    expect(Math.abs(north - centre) / centre).toBeLessThan(0.01);
  });

  it('scales inversely with grid width', () => {
    expect(metersPerPixelForBbox(zurich, 512)).toBeCloseTo(
      2 * metersPerPixelForBbox(zurich, 1024),
      9
    );
  });

  it('rejects a non-positive width rather than returning Infinity', () => {
    // A non-finite metersPerPixel is rejected three minutes late, by R.
    expect(() => metersPerPixelForBbox(zurich, 0)).toThrow(/width/i);
    expect(() => metersPerPixelForBbox(zurich, -1)).toThrow(/width/i);
  });
});
