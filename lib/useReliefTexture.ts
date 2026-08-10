'use client';

/**
 * The relief lifecycle: ask what is offered, submit when told to, paint the result, and
 * clean up after.
 *
 * Docs 30, 31 and 32 built a producer, a slot and a menu that do not talk to each other.
 * This connects them, and it is the only part of wave 3 with a lifecycle — which is where
 * the interesting failures live. Every rule below has a name: a leaked 64 MB texture, a
 * relief painted on ground it was not rendered from, a poll that repaints a demand-driven
 * frame loop for no visual change.
 *
 * The client and the blob→texture step are injected. Not ceremony: jsdom implements
 * neither `fetch` against a container nor `createImageBitmap`, so without those seams the
 * lifecycle could not be tested at all.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { buildReliefRequest, type PngEncoder } from './reliefRequest';
import { createReliefClient, ReliefError, type ReliefClient } from './reliefClient';
import type { ReliefCapabilities, ReliefJob } from './reliefClient';
import { defaultLevelName } from './reliefLevels';
import type { FilteredTerrain } from './useFilteredTerrain';
import type { BoundingBox } from './tileUtils';

/**
 * Bumped when the shading changes; the service folds it into the cache key.
 *
 * `relief-2`: the saved png is flipped back to row 0 = north (doc 34). Every entry
 * cached under `relief-1` holds an upside-down image, so the bump is what stops one
 * being served as a hit.
 */
export const RELIEF_RENDER_VERSION = 'relief-2';

export type ToTexture = (blob: Blob) => Promise<THREE.Texture>;

export interface UseReliefTextureOptions {
  terrain: FilteredTerrain | null;
  bbox: BoundingBox | null;
  /** From the R3F renderer that will hold the texture (doc 32). Null until probed. */
  maxTextureSize: number | null;
  /** True only while "Rayshader Relief" is the selected texture mode. */
  enabled: boolean;
  client?: ReliefClient;
  toTexture?: ToTexture;
  /** Overridable for tests — the default reaches a canvas, which jsdom does not have. */
  encodePng?: PngEncoder;
}

export interface UseReliefTextureResult {
  texture: THREE.Texture | null;
  capabilities: ReliefCapabilities | null;
  capabilitiesError: string | null;
  job: ReliefJob | null;
  isRendering: boolean;
  error: string | null;
  level: string;
  setLevel: (name: string) => void;
  render: () => Promise<void>;
  cancel: () => void;
}

/**
 * Decode a PNG blob into a texture.
 *
 * `flipY` is left at its three.js default deliberately — the alignment contract in the
 * wave doc is derived against that default, and doc 34 proves the result rather than
 * trusting the derivation.
 */
export const decodeReliefTexture: ToTexture = async (blob) => {
  const bitmap = await createImageBitmap(blob);
  const texture = new THREE.Texture(bitmap);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
};

export function useReliefTexture(options: UseReliefTextureOptions): UseReliefTextureResult {
  const { terrain, bbox, maxTextureSize, enabled, encodePng } = options;

  const clientRef = useRef<ReliefClient>();
  if (!clientRef.current) clientRef.current = options.client ?? createReliefClient();
  const toTexture = options.toTexture ?? decodeReliefTexture;

  const [capabilities, setCapabilities] = useState<ReliefCapabilities | null>(null);
  const [capabilitiesError, setCapabilitiesError] = useState<string | null>(null);
  const [texture, setTexture] = useState<THREE.Texture | null>(null);
  const [job, setJob] = useState<ReliefJob | null>(null);
  const [isRendering, setIsRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [level, setLevel] = useState('');

  const abortRef = useRef<AbortController | null>(null);
  // The live texture, so cleanup can dispose without re-running on every swap.
  const textureRef = useRef<THREE.Texture | null>(null);
  const stageRef = useRef<string | undefined>(undefined);

  /** Replace the painted texture, disposing whatever it supersedes. */
  const applyTexture = useCallback((next: THREE.Texture | null) => {
    // A `crazy` render at 4096² is ~64 MB of GPU memory. Dropping the reference without
    // disposing leaks it, on a box whose dmesg already records one OOM kill.
    textureRef.current?.dispose();
    textureRef.current = next;
    setTexture(next);
  }, []);

  // Ask what this renderer offers this client. Re-runs when the ceiling or the source
  // size changes — both arrive after mount.
  useEffect(() => {
    if (!enabled || !terrain || maxTextureSize === null) return;

    const controller = new AbortController();
    clientRef
      .current!.fetchCapabilities({
        maxTextureSize,
        sourcePixels: terrain.width * terrain.height,
        signal: controller.signal,
      })
      .then((caps) => {
        if (controller.signal.aborted) return;
        setCapabilities(caps);
        setCapabilitiesError(null);
        setLevel((current) => current || defaultLevelName(caps));
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        // `renderer_unreachable` is the expected state on any branch without wave 4's
        // compose wiring — it deserves a sentence, not a silent grey mesh.
        setCapabilities(null);
        setCapabilitiesError(messageFor(err));
      });

    return () => controller.abort();
  }, [enabled, terrain, maxTextureSize]);

  // A relief painted on ground it was not rendered from is a wrong image that looks
  // right — the failure the cache key exists to prevent, arriving through another door.
  useEffect(() => {
    abortRef.current?.abort();
    applyTexture(null);
    setJob(null);
    setError(null);
    stageRef.current = undefined;
  }, [bbox, applyTexture]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      textureRef.current?.dispose();
      textureRef.current = null;
    },
    []
  );

  const cancel = useCallback(() => abortRef.current?.abort(), []);

  const render = useCallback(async () => {
    if (!terrain || !bbox || !capabilities) return;
    const chosen = capabilities.levels[level];
    if (!chosen) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsRendering(true);
    setError(null);
    stageRef.current = undefined;
    setJob(null);

    try {
      const request = await buildReliefRequest(
        { terrain, bbox, renderVersion: RELIEF_RENDER_VERSION },
        encodePng
      );

      const result = await clientRef.current!.renderRelief({
        heightmapPng: request.heightmapPng,
        meta: request.meta,
        params: { max_edge: chosen.max_edge },
        signal: controller.signal,
        onProgress: (next) => {
          // The client polls every 1–5 s. Writing state on every tick repaints a
          // frameloop="demand" scene for no visual change, against the initiative's
          // requirement that navigation stay smooth *during* a render. Only a real
          // stage transition is worth a render.
          if (next.stage === stageRef.current && next.state === 'running') return;
          stageRef.current = next.stage;
          setJob(next);
        },
      });

      if (controller.signal.aborted) return;
      applyTexture(await toTexture(result.blob));
      setJob({ job_id: result.jobId ?? '', state: 'done' });
    } catch (err: unknown) {
      // A cancellation is a decision, not a fault — it does not need a message.
      if (!isAbort(err)) setError(messageFor(err));
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setIsRendering(false);
    }
  }, [terrain, bbox, capabilities, level, applyTexture, toTexture, encodePng]);

  return {
    texture,
    capabilities,
    capabilitiesError,
    job,
    isRendering,
    error,
    level,
    setLevel,
    render,
    cancel,
  };
}

function isAbort(err: unknown): boolean {
  return (
    (err instanceof ReliefError && err.code === 'aborted') ||
    (err instanceof DOMException && err.name === 'AbortError')
  );
}

function messageFor(err: unknown): string {
  if (err instanceof ReliefError) return err.message;
  return err instanceof Error ? err.message : String(err);
}
