// @vitest-environment jsdom
/**
 * The Quality control must keep the level the user picked.
 *
 * It did not. A push-down effect kept leva's store in sync with the hook's `level`, and
 * that effect races the user: picking a level writes leva first, while the hook's state
 * is still the previous value on that render — so the effect wrote the old level back.
 * On screen the checkmark moved to `low` and the field snapped back to `high`, and
 * `render()` then used `high`. Reported from the deployed dev environment 2026-08-11.
 *
 * leva's widgets ignore synthetic events, so the store is driven directly — the only
 * reliable way to exercise one of these controls.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';
import { levaStore } from 'leva';
import { ReliefControls } from '../ReliefControls';
import type { ReliefCapabilities } from '@/lib/reliefClient';

const CAPS: ReliefCapabilities = {
  memory: { usable_bytes: 669488332, source: 'cgroup-v2', limit_bytes: 1073741824 },
  bound_by: 'memory',
  default_level: 'high',
  levels: {
    low: { max_edge: 347, pixels: 120733, estimated_seconds: 2.1 },
    mid: { max_edge: 491, pixels: 241466, estimated_seconds: 4.3 },
    high: { max_edge: 619, pixels: 383161, estimated_seconds: 6.8 },
    very_high: { max_edge: 758, pixels: 574564, estimated_seconds: 10.2 },
    crazy: { max_edge: 875, pixels: 765625, estimated_seconds: 13.7 },
  },
  constants: { bytes_per_pixel: 596.2, seconds_per_pixel: 1.784e-5, seconds_intercept: 0 },
  estimates_are_predictions: true,
};

const QUALITY = 'Rayshader Relief.Quality';

function setup(level: string, onLevelChange = vi.fn()) {
  const props = {
    capabilities: CAPS,
    capabilitiesError: null,
    job: null,
    isRendering: false,
    level,
    onLevelChange,
    onRender: vi.fn(),
    onCancel: vi.fn(),
  };
  const view = render(<ReliefControls {...props} />);
  return { ...view, props, onLevelChange };
}

afterEach(() => levaStore.dispose());

describe('ReliefControls — Quality selection', () => {
  it('seeds from the level the hook already holds', () => {
    setup('high');
    expect(levaStore.get(QUALITY)).toBe('high');
  });

  it('keeps the user’s pick instead of snapping back — the reported bug', () => {
    const { onLevelChange, rerender, props } = setup('high');
    expect(levaStore.get(QUALITY)).toBe('high');

    // The user picks `low`.
    act(() => {
      levaStore.setValueAtPath(QUALITY, 'low', true);
    });
    expect(onLevelChange).toHaveBeenCalledWith('low');

    // The parent re-renders BEFORE its state has caught up — this is the exact window
    // the old push-down effect used to overwrite the selection in.
    rerender(<ReliefControls {...props} level="high" />);

    expect(levaStore.get(QUALITY)).toBe('low');
  });

  it('still reads low once the hook has caught up', () => {
    const { rerender, props } = setup('high');
    act(() => {
      levaStore.setValueAtPath(QUALITY, 'low', true);
    });
    rerender(<ReliefControls {...props} level="low" />);

    expect(levaStore.get(QUALITY)).toBe('low');
  });

  it('lifts every subsequent change up, not just the first', () => {
    const { onLevelChange, rerender, props } = setup('high');

    act(() => levaStore.setValueAtPath(QUALITY, 'low', true));
    rerender(<ReliefControls {...props} level="low" />);
    act(() => levaStore.setValueAtPath(QUALITY, 'crazy', true));

    expect(onLevelChange).toHaveBeenCalledWith('crazy');
    expect(levaStore.get(QUALITY)).toBe('crazy');
  });
});
