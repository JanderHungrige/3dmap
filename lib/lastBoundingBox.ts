/**
 * Remember the bounding box the user last typed, across reloads.
 *
 * The field was not just empty on reload — it looked *filled* and then blanked the
 * moment you pressed Generate. That is the browser's own form restoration putting the
 * old text back into the DOM while React's `bboxInput` state was still `''`: the first
 * re-render after the click reconciled the input back to empty, so the coordinates
 * appeared to vanish exactly when you tried to use them.
 *
 * Restoring the value into React state on mount fixes both halves — the field is
 * genuinely populated, and it is populated with a value the app will actually parse.
 */

const STORAGE_KEY = '3dmap2:last-bbox';

/** Longest input worth keeping — four coordinates and separators, generously. */
const MAX_LENGTH = 200;

/**
 * The stored value, or `''` when there is none.
 *
 * Never throws. `localStorage` is absent during SSR and prerendering, and access can
 * throw outright in a browser with site data blocked or in private mode — neither is a
 * reason to take the page down over a convenience feature.
 */
export function loadLastBoundingBox(): string {
  if (typeof window === 'undefined') return '';
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (typeof stored !== 'string') return '';
    return stored.slice(0, MAX_LENGTH);
  } catch {
    return '';
  }
}

/** Store the current input. Empty clears it. Never throws — see above. */
export function saveLastBoundingBox(value: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (value === '') window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, value.slice(0, MAX_LENGTH));
  } catch {
    // Storage full, blocked, or unavailable — the app works fine without it.
  }
}
