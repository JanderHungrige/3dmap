'use client';

import { useControls, button, folder } from 'leva';
import { useEffect, useRef } from 'react';
import {
  levelOptions,
  defaultLevelName,
  describeBoundBy,
  formatJobStatus,
} from '@/lib/reliefLevels';
import type { ReliefCapabilities, ReliefJob } from '@/lib/reliefClient';

export interface ReliefControlsProps {
  /** What the renderer offers this client. Null while the probe is in flight. */
  capabilities: ReliefCapabilities | null;
  /** Why capabilities could not be read — a dead sidecar is the expected case pre-wave-4. */
  capabilitiesError: string | null;
  job: ReliefJob | null;
  isRendering: boolean;
  level: string;
  onLevelChange: (name: string) => void;
  onRender: () => void;
  onCancel: () => void;
}

/**
 * The relief panel: pick a cost, see it, then commit to it.
 *
 * Mounted only while the Texture dropdown is on "Rayshader Relief" — a quality menu for
 * a texture nobody chose is noise (doc 19). Leva merges controls across components, so
 * these appear in the same panel without pushing `ControlsPanel` past the file-size gate.
 *
 * Every label here comes from `lib/reliefLevels.ts` rather than being built inline, so
 * the rules that matter — an estimate marked as an estimate, a null time that does not
 * become "0 s" — are unit-tested instead of eyeballed.
 */
export function ReliefControls({
  capabilities,
  capabilitiesError,
  job,
  isRendering,
  level,
  onLevelChange,
  onRender,
  onCancel,
}: ReliefControlsProps) {
  // Leva's `button` closes over its callback exactly once, so reading a prop directly
  // inside one pins it to the value at mount. Refs are the only safe read.
  const renderRef = useRef(onRender);
  const cancelRef = useRef(onCancel);
  const levelRef = useRef(onLevelChange);
  useEffect(() => {
    renderRef.current = onRender;
    cancelRef.current = onCancel;
    levelRef.current = onLevelChange;
  }, [onRender, onCancel, onLevelChange]);

  const options = capabilities ? levelOptions(capabilities) : [];
  // Leva wants { label: value }; the label carries the edge and the time estimate.
  const optionMap = Object.fromEntries(options.map((o) => [o.label, o.name]));
  const status = capabilitiesError
    ? `unavailable — ${capabilitiesError}`
    : capabilities
      ? formatJobStatus(job) || 'ready'
      : 'reading renderer capabilities…';
  const limit = capabilities ? describeBoundBy(capabilities) : '—';

  const [values, set] = useControls(
    () => ({
      [FOLDER]: folder(
        {
          // Deliberately no `onChange`: leva treats a control that declares one as
          // transient, excluding it from both the returned values and `set`. Without
          // `set`, the empty seed value leva stores before capabilities arrive can never
          // be corrected — and leva fires onChange on initialisation, so that empty
          // value was also being written back over the hook's chosen level, leaving
          // every Render press a silent no-op against `levels['']`.
          Quality: {
            value: level || (capabilities ? defaultLevelName(capabilities) : ''),
            options: optionMap,
            disabled: options.length === 0 || isRendering,
          },
          Limit: { value: limit, editable: false },
          Status: { value: status, editable: false },
          Render: button(() => renderRef.current(), {
            disabled: options.length === 0 || isRendering,
          }),
          Cancel: button(() => cancelRef.current(), { disabled: !isRendering }),
        },
        { collapsed: false }
      ),
    }),
    // Only the schema-shaping inputs. Text values are pushed below, because leva keys
    // its store by control path and keeps the existing value when a schema is rebuilt —
    // rebuilding alone would leave Status frozen on its first string, which is the whole
    // point of having a Status.
    [optionMapKey(optionMap), isRendering]
  );

  // The hook owns these values; leva's store only mirrors them. `value:` in the schema
  // is a seed that leva keeps across rebuilds, so anything that changes after the first
  // render has to be pushed.
  useEffect(() => {
    set({ Status: status, Limit: limit });
  }, [set, status, limit]);

  // Quality is the ONE control leva owns, and it is seeded exactly once.
  //
  // A continuous push-down races the user and always wins. Picking a level writes leva's
  // store immediately, but the hook's `level` is still the *previous* value on that
  // render — so `values.Quality !== level` is true for the wrong reason and the effect
  // writes the old level straight back. The visible result is the checkmark moving to
  // the new option while the field snaps back to the old one, and `render()` then using
  // the level the user did not pick. Seeding once removes the second writer entirely.
  const seededRef = useRef(false);
  useEffect(() => {
    if (seededRef.current || !capabilities || options.length === 0) return;
    seededRef.current = true;
    const seed = level || defaultLevelName(capabilities);
    if (seed && values.Quality !== seed) set({ Quality: seed });
  }, [set, capabilities, options.length, level, values.Quality]);

  useEffect(() => {
    const chosen = values.Quality;
    if (chosen && chosen !== level) levelRef.current(chosen);
  }, [values.Quality, level]);

  return null;
}

const FOLDER = 'Rayshader Relief';

/** A stable primitive for the deps array — the object identity changes every render. */
function optionMapKey(optionMap: Record<string, string>): string {
  return Object.keys(optionMap).join('|');
}
