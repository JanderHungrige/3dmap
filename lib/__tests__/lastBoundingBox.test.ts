/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { loadLastBoundingBox, saveLastBoundingBox } from '../lastBoundingBox';

const BBOX = '-74.017, 40.703, -74.005, 40.715';

describe('lastBoundingBox', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns an empty string when nothing was ever stored', () => {
    expect(loadLastBoundingBox()).toBe('');
  });

  it('round-trips the coordinates a user typed', () => {
    saveLastBoundingBox(BBOX);
    expect(loadLastBoundingBox()).toBe(BBOX);
  });

  it('overwrites rather than accumulating', () => {
    saveLastBoundingBox(BBOX);
    saveLastBoundingBox('1, 2, 3, 4');
    expect(loadLastBoundingBox()).toBe('1, 2, 3, 4');
  });

  it('clears the entry when the field is emptied', () => {
    saveLastBoundingBox(BBOX);
    saveLastBoundingBox('');

    expect(loadLastBoundingBox()).toBe('');
    // Genuinely removed, not stored as an empty string.
    expect(window.localStorage.length).toBe(0);
  });

  it('caps the length, so a paste of a whole document cannot fill storage', () => {
    saveLastBoundingBox('9'.repeat(5000));
    expect(loadLastBoundingBox()).toHaveLength(200);
  });

  it('survives storage that throws on write — private mode, blocked site data', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError');
    });

    expect(() => saveLastBoundingBox(BBOX)).not.toThrow();
  });

  it('survives storage that throws on read', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('SecurityError');
    });

    expect(loadLastBoundingBox()).toBe('');
  });
});
