'use client';

import { useControls, button, Leva } from 'leva';
import { LEVA_GOLD_THEME } from '@/lib/levaTheme';
import { FilterMethod } from '@/lib/terrainFilters';
import type { TextureType } from '@/lib/useTerrainData';
import {
  DEFAULT_BASE_THICKNESS_MM,
  DEFAULT_MODEL_WIDTH_MM,
  type PrintSettings,
} from '@/lib/sceneExport';
import { useRef } from 'react';

type ExportFormat = 'jpeg' | 'png' | 'glb' | 'obj' | 'stl' | 'svg';
const DEFAULT_EXPORT_FORMAT: ExportFormat = 'png';

/**
 * The only formats the millimetre settings mean anything for.
 *
 * PNG and JPEG are framebuffer captures — their size is the canvas resolution. GLB
 * exports the live scene in world units, as a visualisation format. SVG is a wireframe.
 * Only STL and OBJ go through `buildPrintableSolid`, which is the sole reader of
 * `modelWidthMm` and `baseThicknessMm`, so the two controls are shown only for those.
 */
const PRINTABLE_FORMATS: readonly ExportFormat[] = ['stl', 'obj'];

interface ControlsPanelProps {
  textureType: TextureType;
  onTextureChange: (type: TextureType) => void;
  heightExaggeration: number;
  onHeightChange: (height: number) => void;
  autoRotate: boolean;
  onAutoRotateChange: (rotate: boolean) => void;
  meshResolution: 128 | 256 | 512 | 1024;
  onMeshResolutionChange: (res: 128 | 256 | 512 | 1024) => void;
  filterMethod: FilterMethod;
  onFilterMethodChange: (method: FilterMethod) => void;
  useRealScale: boolean;
  onUseRealScaleChange: (value: boolean) => void;
  showBuildings?: boolean;
  onShowBuildingsChange?: (show: boolean) => void;
  onExportJPEG: () => void;
  onExportPNG: () => void;
  onExportGLB: () => void;
  /** Printable solid — takes the print settings owned by this panel. */
  onExportOBJ: (settings: PrintSettings) => void;
  /** Printable solid — takes the print settings owned by this panel. */
  onExportSTL: (settings: PrintSettings) => void;
  onExportSVG: () => void;
}

export default function ControlsPanel({
  textureType,
  onTextureChange,
  heightExaggeration,
  onHeightChange,
  autoRotate,
  onAutoRotateChange,
  meshResolution,
  onMeshResolutionChange,
  filterMethod,
  onFilterMethodChange,
  useRealScale,
  onUseRealScaleChange,
  showBuildings,
  onShowBuildingsChange,
  onExportJPEG,
  onExportPNG,
  onExportGLB,
  onExportOBJ,
  onExportSTL,
  onExportSVG,
}: ControlsPanelProps) {
  /**
   * Everything the Save button reads lives in refs, never in state.
   *
   * Leva's `button` registers its callback once, on the render that created it. A
   * callback that reads component *state* therefore sees that first render's values
   * forever. `exportFormat` used to be `useState`, so Save always took the `'png'`
   * branch: picking STL updated the dropdown and the state, and still downloaded
   * terrain-map.png. Every non-default format was unreachable from the UI.
   *
   * Refs are read at click time, so they are always current. Nothing here needs to
   * trigger a re-render either — Leva owns the visible values.
   */
  const exportFormat = useRef<ExportFormat>(DEFAULT_EXPORT_FORMAT);
  const printSettings = useRef<PrintSettings>({
    modelWidthMm: DEFAULT_MODEL_WIDTH_MM,
    baseThicknessMm: DEFAULT_BASE_THICKNESS_MM,
  });

  const handleExport = () => {
    switch (exportFormat.current) {
      case 'jpeg':
        onExportJPEG();
        break;
      case 'png':
        onExportPNG();
        break;
      case 'glb':
        onExportGLB();
        break;
      case 'obj':
        onExportOBJ({ ...printSettings.current });
        break;
      case 'stl':
        onExportSTL({ ...printSettings.current });
        break;
      case 'svg':
        onExportSVG();
        break;
    }
  };

  useControls({
    Texture: {
      value: textureType,
      options: {
        'Satellite (Original)': 'satellite',
        'Satellite (Processed)': 'satellite-v9',
        'Satellite (Hybrid)': 'satellite-streets',
        'Streets': 'streets',
        'Elevation Heatmap': 'heatmap',
        'Rayshader Relief': 'relief',
        'No Texture (Grey Model)': 'none',
      },
      onChange: (value) => onTextureChange(value as TextureType),
    },
    'Mesh Resolution': {
      value: meshResolution,
      options: {
        'Low (Mobile)': 128,
        'Medium (Fast)': 256,
        'High (Detailed)': 512,
        'Ultra (Sharp) ⚠️': 1024,
      },
      onChange: (value) => {
        const numValue = value as number;
        if (numValue === 1024 && meshResolution !== 1024) {
          // Show warning but allow change
          const confirmed = window.confirm(
            '⚠️ Ultra resolution (1024 segments) is performance-heavy and may cause lag on slower devices. Continue?'
          );
          if (!confirmed) {
            // User cancelled - don't change
            return;
          }
        }
        onMeshResolutionChange(numValue as 128 | 256 | 512 | 1024);
      },
    },
    'Height Exaggeration': {
      value: heightExaggeration,
      min: 1,
      max: 5,
      step: 0.1,
      onChange: onHeightChange,
    },
    'Artifact Filter': {
      value: filterMethod,
      options: {
        'None (Raw Data)': 'none',
        'Capping (Fast Clip)': 'capping',
        'Hampel (Robust Outlier Filter)': 'median',
      },
      onChange: (value) => onFilterMethodChange(value as FilterMethod),
    },
    'Auto Rotate': {
      value: autoRotate,
      onChange: onAutoRotateChange,
    },
    ...(showBuildings !== undefined && onShowBuildingsChange ? {
      'Show Buildings': {
        value: showBuildings,
        onChange: onShowBuildingsChange,
      },
    } : {}),
    'Export Format': {
      value: DEFAULT_EXPORT_FORMAT,
      options: {
        'PNG (Lossless Image)': 'png',
        'JPEG (Compressed Image)': 'jpeg',
        'GLB (3D Model)': 'glb',
        'OBJ (Universal 3D)': 'obj',
        'STL (3D Printing)': 'stl',
        'SVG (Wireframe)': 'svg',
      },
      onChange: (value) => {
        exportFormat.current = value as ExportFormat;
      },
    },
    // Shown only for STL and OBJ. `render` reads the store directly, so the visibility
    // follows the dropdown without any React state — the same reason the Save button
    // reads refs. STL carries no unit, so the printed object is whatever size the slicer
    // assumes; naming the millimetres is what makes the export concrete.
    'Model size (mm)': {
      value: DEFAULT_MODEL_WIDTH_MM,
      min: 20,
      max: 500,
      step: 1,
      render: (get) => PRINTABLE_FORMATS.includes(get('Export Format') as ExportFormat),
      onChange: (value) => {
        printSettings.current.modelWidthMm = value as number;
      },
    },
    'Base thickness (mm)': {
      value: DEFAULT_BASE_THICKNESS_MM,
      min: 0.5,
      max: 20,
      step: 0.5,
      render: (get) => PRINTABLE_FORMATS.includes(get('Export Format') as ExportFormat),
      onChange: (value) => {
        printSettings.current.baseThicknessMm = value as number;
      },
    },
    'Save': button(() => handleExport()),
  });

  // Rendering the panel explicitly is what lets it be themed — left implicit, Leva
  // auto-mounts its own with the stock blue.
  return <Leva theme={LEVA_GOLD_THEME} />;
}

