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

  useControls(
    () => ({
      'Rayshader Relief': folder(
        {
          Quality: {
            value: level || (capabilities ? defaultLevelName(capabilities) : ''),
            options: optionMap,
            disabled: options.length === 0 || isRendering,
            onChange: (value: string) => levelRef.current(value),
          },
          Limit: {
            value: capabilities ? describeBoundBy(capabilities) : '—',
            editable: false,
          },
          Status: { value: status, editable: false },
          Render: button(() => renderRef.current(), {
            disabled: options.length === 0 || isRendering,
          }),
          Cancel: button(() => cancelRef.current(), { disabled: !isRendering }),
        },
        { collapsed: false }
      ),
    }),
    // Rebuild when the offered ladder, the run state, or the displayed status changes.
    [optionMapKey(optionMap), isRendering, status, level]
  );

  return null;
}

/** A stable primitive for the deps array — the object identity changes every render. */
function optionMapKey(optionMap: Record<string, string>): string {
  return Object.keys(optionMap).join('|');
}
