import type { LevaRootProps } from 'leva/dist/declarations/src/components/Leva/LevaRoot';

/**
 * Leva's panel in the app's gold, instead of its default blue.
 *
 * Leva ships a blue-grey theme (`accent*` #007bff-ish, elevations #292d39/#181c20/#373c4b
 * — all blue-tinted), which sat oddly next to a UI that is otherwise entirely warm: the
 * header gradient, every button and every link use Tailwind yellow/amber.
 *
 * Colours are the exact Tailwind values already used elsewhere in the app rather than
 * approximations, so the panel and the buttons behind it are the same gold:
 *   yellow-700 #a16207 · yellow-600 #ca8a04 · yellow-500 #eab308 · amber-500 #f59e0b
 *
 * Elevations move from blue-grey to warm near-black (Tailwind `stone`), which is what
 * makes the panel read as part of the glass UI rather than a widget dropped on top.
 */
export const LEVA_GOLD_THEME: LevaRootProps['theme'] = {
  colors: {
    // Warm near-black, replacing Leva's blue-grey greys.
    elevation1: '#1c1917', // stone-900 — panel surround
    elevation2: '#0c0a09', // stone-950 — panel body
    elevation3: '#292524', // stone-800 — input wells

    // The gold. accent2 is the one that shows most: slider fill, button, checkbox.
    accent1: '#a16207', // yellow-700 — borders, focus ring
    accent2: '#ca8a04', // yellow-600 — filled controls, Save button
    accent3: '#eab308', // yellow-500 — hover
    vivid1: '#f59e0b', // amber-500 — the accent Leva uses for emphasis

    highlight1: '#78716c', // stone-500 — dimmed text
    highlight2: '#d6d3d1', // stone-300 — labels
    highlight3: '#fafaf9', // stone-50  — values, the brightest text

    folderWidgetColor: '#ca8a04',
    folderTextColor: '#e7e5e4', // stone-200
    toolTipBackground: '#1c1917',
    toolTipText: '#fafaf9',
  },
};
