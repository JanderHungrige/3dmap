'use client';

import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import type * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import {
  buildPrintableExportMesh,
  serializePrintableOBJ,
  serializePrintableSTL,
  type PrintSettings,
} from '@/lib/sceneExport';

export interface CanvasExports {
  exportJPEG: () => void;
  exportPNG: () => void;
  exportGLB: () => void;
  /** Printable solid — terrain, plus buildings when the scene has them. */
  exportOBJ: (settings: PrintSettings) => void;
  /** Printable solid — terrain, plus buildings when the scene has them. */
  exportSTL: (settings: PrintSettings) => void;
  exportSVG: () => void;
}

interface CanvasControlsProps {
  onExportReady: (exports: CanvasExports) => void;
}

export function CanvasControls({ onExportReady }: CanvasControlsProps) {
  const { gl, scene, camera } = useThree();

  useEffect(() => {
    /**
     * Read the framebuffer on demand.
     *
     * The canvas used to be created with `preserveDrawingBuffer: true`, which makes
     * the driver retain the backbuffer after every single frame just so a
     * `toDataURL()` that may never come can read it. Instead we render explicitly
     * and read back in the *same* task, before the browser clears the buffer — which
     * is the only requirement `toDataURL` actually has.
     */
    const captureDataURL = (type: string, quality?: number): string => {
      gl.render(scene, camera);
      return gl.domElement.toDataURL(type, quality);
    };

    const download = (dataURL: string, filename: string) => {
      const link = document.createElement('a');
      link.download = filename;
      link.href = dataURL;
      link.click();
    };

    const exportAsJPEG = () => {
      download(captureDataURL('image/jpeg', 0.95), 'terrain-map.jpg');
    };

    const exportAsPNG = () => {
      // PNG is lossless - no compression artifacts, perfect for maps with sharp lines and text
      download(captureDataURL('image/png'), 'terrain-map.png');
    };

    const exportAsGLB = async () => {
      try {
        const exporter = new GLTFExporter();
        exporter.parse(
          scene,
          (result) => {
            if (result instanceof ArrayBuffer) {
              const blob = new Blob([result], { type: 'model/gltf-binary' });
              const link = document.createElement('a');
              link.download = 'terrain-map.glb';
              link.href = URL.createObjectURL(blob);
              link.click();
            } else if (typeof result === 'string') {
              // JSON format
              const blob = new Blob([result], { type: 'application/json' });
              const link = document.createElement('a');
              link.download = 'terrain-map.gltf';
              link.href = URL.createObjectURL(blob);
              link.click();
            }
          },
          (error) => {
            console.error('Error exporting GLB:', error);
          },
          { binary: true }
        );
      } catch (error) {
        console.error('Error exporting GLB:', error);
      }
    };

    const downloadBlob = (blob: Blob, filename: string) => {
      const link = document.createElement('a');
      link.download = filename;
      const url = URL.createObjectURL(blob);
      link.href = url;
      link.click();
      // A printable solid is tens of megabytes, so the object URL is worth releasing —
      // but not synchronously: revoking before the browser has started the download
      // cancels it. A generous delay costs nothing and cannot race.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    };

    /**
     * Both geometry exports write the same watertight solid (doc 17) — the difference is
     * only serialisation. A failure is reported to the user: the old code logged to a
     * console nobody has open and left the Save button looking broken.
     */
    const exportPrintable = (
      settings: PrintSettings,
      write: (mesh: THREE.Mesh) => { blob: Blob; filename: string }
    ) => {
      const built = buildPrintableExportMesh(scene, settings);
      if (!built.ok) {
        window.alert(built.reason);
        return;
      }
      try {
        const { blob, filename } = write(built.mesh);
        downloadBlob(blob, filename);
      } finally {
        // The solid is a throwaway copy of the terrain — up to a few hundred thousand
        // triangles — and nothing else holds a reference to it.
        built.mesh.geometry.dispose();
      }
    };

    const exportAsOBJ = (settings: PrintSettings) =>
      exportPrintable(settings, (mesh) => ({
        blob: new Blob([serializePrintableOBJ(mesh)], { type: 'text/plain' }),
        filename: 'terrain-map.obj',
      }));

    const exportAsSTL = (settings: PrintSettings) =>
      exportPrintable(settings, (mesh) => ({
        // Binary STL — smaller, and the standard slicers expect.
        blob: new Blob([serializePrintableSTL(mesh)], { type: 'application/octet-stream' }),
        filename: 'terrain-map.stl',
      }));

    const exportAsSVG = () => {
      // Create SVG wireframe view
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('width', gl.domElement.width.toString());
      svg.setAttribute('height', gl.domElement.height.toString());
      svg.setAttribute('viewBox', `0 0 ${gl.domElement.width} ${gl.domElement.height}`);

      // This is a simplified wireframe - in production you'd want to extract actual mesh edges
      const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
      style.textContent = `
        .wireframe { fill: none; stroke: #00ff00; stroke-width: 0.5; }
      `;
      svg.appendChild(style);

      // For now, create a placeholder wireframe
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('x', '0');
      rect.setAttribute('y', '0');
      rect.setAttribute('width', gl.domElement.width.toString());
      rect.setAttribute('height', gl.domElement.height.toString());
      rect.setAttribute('class', 'wireframe');
      svg.appendChild(rect);

      const serializer = new XMLSerializer();
      const svgString = serializer.serializeToString(svg);
      const blob = new Blob([svgString], { type: 'image/svg+xml' });
      const link = document.createElement('a');
      link.download = 'terrain-wireframe.svg';
      link.href = URL.createObjectURL(blob);
      link.click();
    };

    onExportReady({
      exportJPEG: exportAsJPEG,
      exportPNG: exportAsPNG,
      exportGLB: exportAsGLB,
      exportOBJ: exportAsOBJ,
      exportSTL: exportAsSTL,
      exportSVG: exportAsSVG,
    });
  }, [gl, scene, camera, onExportReady]);

  return null;
}

