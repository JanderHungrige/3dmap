/**
 * @vitest-environment jsdom
 *
 * The Save button must dispatch to the format the dropdown is showing.
 *
 * It did not. `button(() => handleExport())` registers its callback once, on the render
 * that created it, and `handleExport` closed over the `exportFormat` *state* of that
 * render — always the `'png'` default. Selecting STL updated the store, the dropdown and
 * the React state, and Save still wrote terrain-map.png. Every non-default format was
 * unreachable from the UI, which is why the STL path could look wired and be dead.
 *
 * Found by hand on the running app in Wave 3; this is the regression test.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import { levaStore } from 'leva';
import ControlsPanel from '@/components/ControlsPanel';
import { DEFAULT_BASE_THICKNESS_MM, DEFAULT_MODEL_WIDTH_MM } from '@/lib/sceneExport';

function handlers() {
  return {
    onExportJPEG: vi.fn(),
    onExportPNG: vi.fn(),
    onExportGLB: vi.fn(),
    onExportOBJ: vi.fn(),
    onExportSTL: vi.fn(),
    onExportSVG: vi.fn(),
  };
}

function renderPanel(exports: ReturnType<typeof handlers>) {
  return render(
    <ControlsPanel
      textureType="satellite"
      onTextureChange={vi.fn()}
      heightExaggeration={1}
      onHeightChange={vi.fn()}
      autoRotate={false}
      onAutoRotateChange={vi.fn()}
      meshResolution={256}
      onMeshResolutionChange={vi.fn()}
      filterMethod="median"
      onFilterMethodChange={vi.fn()}
      useRealScale
      onUseRealScaleChange={vi.fn()}
      showBuildings
      onShowBuildingsChange={vi.fn()}
      {...exports}
    />
  );
}

/** Click Save the way the panel's own button does. */
function clickSave() {
  const button = screen.getByText('Save');
  button.click();
}

/** Change a control exactly as the panel UI does. */
function setControl(path: string, value: unknown) {
  levaStore.setValueAtPath(path, value, true);
}

describe('ControlsPanel — Save dispatches to the selected format', () => {
  beforeEach(() => {
    levaStore.dispose();
  });
  afterEach(cleanup);

  it('exports PNG by default', () => {
    const exports = handlers();
    renderPanel(exports);

    clickSave();

    expect(exports.onExportPNG).toHaveBeenCalledTimes(1);
    expect(exports.onExportSTL).not.toHaveBeenCalled();
  });

  it('exports STL after the dropdown is switched to STL', () => {
    const exports = handlers();
    renderPanel(exports);

    setControl('Export Format', 'stl');
    clickSave();

    expect(exports.onExportSTL).toHaveBeenCalledTimes(1);
    expect(exports.onExportPNG).not.toHaveBeenCalled();
  });

  it('passes the current print settings to STL, not the defaults captured at mount', () => {
    const exports = handlers();
    renderPanel(exports);

    setControl('Export Format', 'stl');
    setControl('Model size (mm)', 220);
    setControl('Base thickness (mm)', 8);
    clickSave();

    expect(exports.onExportSTL).toHaveBeenCalledWith({
      modelWidthMm: 220,
      baseThicknessMm: 8,
    });
  });

  it('exports OBJ with print settings too', () => {
    const exports = handlers();
    renderPanel(exports);

    setControl('Export Format', 'obj');
    clickSave();

    expect(exports.onExportOBJ).toHaveBeenCalledWith({
      modelWidthMm: DEFAULT_MODEL_WIDTH_MM,
      baseThicknessMm: DEFAULT_BASE_THICKNESS_MM,
    });
  });

  it('reaches every remaining format', () => {
    const cases = [
      ['jpeg', 'onExportJPEG'],
      ['glb', 'onExportGLB'],
      ['svg', 'onExportSVG'],
    ] as const;

    for (const [format, handler] of cases) {
      levaStore.dispose();
      const exports = handlers();
      renderPanel(exports);

      setControl('Export Format', format);
      clickSave();

      expect(exports[handler], `format ${format}`).toHaveBeenCalledTimes(1);
      cleanup();
    }
  });

  it('honours a format switched twice — the last selection wins', () => {
    const exports = handlers();
    renderPanel(exports);

    setControl('Export Format', 'stl');
    setControl('Export Format', 'obj');
    clickSave();

    expect(exports.onExportOBJ).toHaveBeenCalledTimes(1);
    expect(exports.onExportSTL).not.toHaveBeenCalled();
  });
});

describe('ControlsPanel — the millimetre settings are shown only where they apply', () => {
  beforeEach(() => {
    levaStore.dispose();
  });
  afterEach(cleanup);

  const PRINT_CONTROLS = ['Model size (mm)', 'Base thickness (mm)'];
  const visible = () => levaStore.getVisiblePaths();

  it('hides them for the image formats, which have no millimetres', () => {
    renderPanel(handlers());

    for (const format of ['png', 'jpeg', 'svg'] as const) {
      setControl('Export Format', format);
      for (const control of PRINT_CONTROLS) {
        expect(visible(), `${control} while ${format} is selected`).not.toContain(control);
      }
    }
  });

  it('hides them for GLB, which exports the live scene in world units', () => {
    renderPanel(handlers());

    setControl('Export Format', 'glb');

    for (const control of PRINT_CONTROLS) expect(visible()).not.toContain(control);
  });

  it('shows them for STL and OBJ', () => {
    renderPanel(handlers());

    for (const format of ['stl', 'obj'] as const) {
      setControl('Export Format', format);
      for (const control of PRINT_CONTROLS) {
        expect(visible(), `${control} while ${format} is selected`).toContain(control);
      }
    }
  });

  it('keeps the value across a hide and re-show', () => {
    const exports = handlers();
    renderPanel(exports);

    setControl('Export Format', 'stl');
    setControl('Model size (mm)', 250);
    setControl('Export Format', 'png'); // hidden here
    setControl('Export Format', 'stl'); // and back
    clickSave();

    expect(exports.onExportSTL).toHaveBeenCalledWith({
      modelWidthMm: 250,
      baseThicknessMm: DEFAULT_BASE_THICKNESS_MM,
    });
  });

  it('leaves the other controls visible regardless of format', () => {
    renderPanel(handlers());

    setControl('Export Format', 'png');

    expect(visible()).toContain('Texture');
    expect(visible()).toContain('Export Format');
    expect(visible()).toContain('Save');
  });
});
