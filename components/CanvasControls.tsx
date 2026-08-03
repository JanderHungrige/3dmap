'use client';

import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';

interface CanvasControlsProps {
  onExportReady: (exports: {
    exportJPEG: () => void;
    exportPNG: () => void;
    exportGLB: () => void;
    exportOBJ: () => void;
    exportSTL: () => void;
    exportSVG: () => void;
  }) => void;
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

    const exportAsOBJ = () => {
      try {
        // Find the terrain mesh in the scene
        const terrainMesh = scene.children.find(
          (child) => child.type === 'Mesh' && child.userData.isTerrain
        ) || scene.children.find((child) => child.type === 'Mesh');

        if (!terrainMesh) {
          console.error('No terrain mesh found in scene');
          return;
        }

        const exporter = new OBJExporter();
        const objString = exporter.parse(terrainMesh);
        
        const blob = new Blob([objString], { type: 'text/plain' });
        const link = document.createElement('a');
        link.download = 'terrain-map.obj';
        link.href = URL.createObjectURL(blob);
        link.click();
      } catch (error) {
        console.error('Error exporting OBJ:', error);
      }
    };

    const exportAsSTL = () => {
      try {
        // Find the terrain mesh in the scene
        const terrainMesh = scene.children.find(
          (child) => child.type === 'Mesh' && child.userData.isTerrain
        ) || scene.children.find((child) => child.type === 'Mesh');

        if (!terrainMesh) {
          console.error('No terrain mesh found in scene');
          return;
        }

        const exporter = new STLExporter();
        // Use binary format for smaller file sizes (standard for 3D printing)
        const stlBinary = exporter.parse(terrainMesh, { binary: true });

        // STLExporter's binary output is backed by a plain ArrayBuffer at runtime;
        // this cast just satisfies TS's stricter ArrayBufferLike/BlobPart typing.
        const blob = new Blob([stlBinary.buffer as ArrayBuffer], { type: 'application/octet-stream' });
        const link = document.createElement('a');
        link.download = 'terrain-map.stl';
        link.href = URL.createObjectURL(blob);
        link.click();
      } catch (error) {
        console.error('Error exporting STL:', error);
      }
    };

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

