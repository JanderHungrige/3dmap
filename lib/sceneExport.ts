import * as THREE from 'three';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import { buildPrintableSolid, type PrintableSolid } from './printableSolid';

/**
 * Turn what is on screen into the file a slicer accepts.
 *
 * Wave 2 built the solid; this is the part that finds its inputs in the live scene and
 * hands the result to an exporter. It is deliberately DOM-free — `CanvasControls` keeps
 * only the blob and the download click — so the whole selection-and-solid path is
 * testable against the bytes that get written.
 *
 * The scene *is* the mode switch. `Generate 3D Map` never mounts `<Buildings>`, so there
 * is no `isBuildings` group and the export is terrain only; `Generate Cityscape` mounts
 * it and the buildings come along. What you exported is what you were looking at, with
 * no separate control to get out of sync.
 */

/** Default long-edge size of the printed model. */
export const DEFAULT_MODEL_WIDTH_MM = 150;
/** Default solid base below the lowest terrain point. */
export const DEFAULT_BASE_THICKNESS_MM = 3;

export interface PrintSettings {
  /** Target size of the model's long horizontal edge, in millimetres. */
  modelWidthMm: number;
  /** Solid base below the lowest terrain point, in millimetres. */
  baseThicknessMm: number;
}

export type CollectResult =
  | { ok: true; terrain: THREE.BufferGeometry; buildings: THREE.BufferGeometry[] }
  | { ok: false; reason: string };

export type BuildResult =
  | { ok: true; mesh: THREE.Mesh; solid: PrintableSolid }
  | { ok: false; reason: string };

const IDENTITY = new THREE.Matrix4();

/**
 * Find the geometry to print by walking the scene graph.
 *
 * `traverse`, not `scene.children.find`: the terrain sits under whatever grouping R3F
 * and the map components happen to produce, and the previous lookup only saw direct
 * children. It also had a `|| find(type === 'Mesh')` fallback — exporting the first
 * arbitrary mesh in the scene as if it were the terrain, which is worse than saying
 * there is nothing to export.
 */
export function collectPrintableGeometry(root: THREE.Object3D): CollectResult {
  // frameloop="demand" (doc 12): matrixWorld is only refreshed by a render, so an export
  // from an idle canvas would otherwise read stale transforms. Geometry itself is
  // CPU-side and always current.
  root.updateMatrixWorld(true);

  let terrain: THREE.BufferGeometry | null = null;
  let buildingsRoot: THREE.Object3D | null = null;

  root.traverse((object) => {
    if (!terrain && object.userData?.isTerrain && (object as THREE.Mesh).isMesh) {
      terrain = (object as THREE.Mesh).geometry;
    }
    if (!buildingsRoot && object.userData?.isBuildings) {
      buildingsRoot = object;
    }
  });

  if (!terrain) {
    return {
      ok: false,
      reason: 'No terrain in the scene yet — generate a map before exporting a printable file.',
    };
  }

  return { ok: true, terrain, buildings: buildingsRoot ? worldGeometries(buildingsRoot) : [] };
}

/**
 * Every mesh under `root`, in world space.
 *
 * The merged building chunks already carry their transform baked in (see
 * lib/buildingGeometry.ts) and the group holds no transform of its own, so this is
 * normally a straight read. The matrix is applied only when it is not identity, so a
 * future wrapping transform cannot silently shift the buildings off the ground.
 */
function worldGeometries(root: THREE.Object3D): THREE.BufferGeometry[] {
  const geometries: THREE.BufferGeometry[] = [];
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    geometries.push(
      mesh.matrixWorld.equals(IDENTITY)
        ? mesh.geometry
        : mesh.geometry.clone().applyMatrix4(mesh.matrixWorld)
    );
  });
  return geometries;
}

/**
 * The scene's printable solid, wrapped in a mesh an exporter will accept.
 *
 * The mesh is never added to the scene, so its `matrixWorld` is identity — both
 * exporters apply that per vertex, which leaves the already-baked millimetre
 * coordinates untouched.
 */
export function buildPrintableExportMesh(
  root: THREE.Object3D,
  settings: PrintSettings
): BuildResult {
  const collected = collectPrintableGeometry(root);
  if (!collected.ok) return collected;

  try {
    const solid = buildPrintableSolid({
      terrain: collected.terrain,
      buildings: collected.buildings.length > 0 ? collected.buildings : undefined,
      modelWidthMm: settings.modelWidthMm,
      baseThicknessMm: settings.baseThicknessMm,
    });
    return { ok: true, mesh: new THREE.Mesh(solid.geometry), solid };
  } catch (error) {
    // Never swallow it: the geometry reason matters for diagnosing a bad terrain grid.
    console.error('Failed to build the printable solid:', error);
    return {
      ok: false,
      reason: `Could not build a printable solid: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
}

/** Binary STL — the standard interchange format for slicers. */
export function serializePrintableSTL(mesh: THREE.Mesh): ArrayBuffer {
  const written = new STLExporter().parse(mesh, { binary: true });
  // The binary branch returns a DataView over a plain ArrayBuffer at runtime; the cast
  // only satisfies TS's union-typed `parse` signature.
  return (written as unknown as DataView).buffer as ArrayBuffer;
}

/** OBJ — the same solid, in the universal text format. */
export function serializePrintableOBJ(mesh: THREE.Mesh): string {
  return new OBJExporter().parse(mesh);
}
