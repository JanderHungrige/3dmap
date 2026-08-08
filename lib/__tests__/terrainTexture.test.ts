/**
 * The texture-resolution mapping, which lived twice as an inline ternary and was
 * therefore never tested. A wrong branch here is a wrong image under a correct label.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { resolveTerrainTexture } from '../terrainTexture';
import type { TextureType } from '../useTerrainData';

const map = new THREE.Texture();
const heat = new THREE.Texture();
const relief = new THREE.Texture();
const all = { mapTexture: map, heatmapTexture: heat, reliefTexture: relief };

describe('resolveTerrainTexture', () => {
  it('maps each satellite and streets mode to the fetched map texture', () => {
    const satellites: TextureType[] = [
      'satellite',
      'satellite-v9',
      'satellite-streets',
      'streets',
    ];
    for (const type of satellites) expect(resolveTerrainTexture(type, all)).toBe(map);
  });

  it('maps heatmap to the heatmap texture', () => {
    expect(resolveTerrainTexture('heatmap', all)).toBe(heat);
  });

  it('maps relief to the relief texture', () => {
    expect(resolveTerrainTexture('relief', all)).toBe(relief);
  });

  it('maps the grey model to null', () => {
    expect(resolveTerrainTexture('none', all)).toBeNull();
  });

  it('returns null for relief before a render exists, never the stale satellite', () => {
    // The failure this guards: a satellite image showing under a "Rayshader Relief"
    // label reads as a successful render.
    const noRelief = { ...all, reliefTexture: null };
    expect(resolveTerrainTexture('relief', noRelief)).toBeNull();
  });

  it('returns null for heatmap before its texture is generated', () => {
    expect(resolveTerrainTexture('heatmap', { ...all, heatmapTexture: null })).toBeNull();
  });

  it('never leaks one mode texture into another', () => {
    expect(resolveTerrainTexture('relief', all)).not.toBe(map);
    expect(resolveTerrainTexture('relief', all)).not.toBe(heat);
    expect(resolveTerrainTexture('heatmap', all)).not.toBe(relief);
    expect(resolveTerrainTexture('satellite', all)).not.toBe(relief);
  });
});
