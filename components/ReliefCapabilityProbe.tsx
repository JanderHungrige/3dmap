'use client';

import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';

interface ReliefCapabilityProbeProps {
  onMaxTextureSize: (limit: number) => void;
}

/**
 * Reports the WebGL texture ceiling of the renderer that will actually hold the relief.
 *
 * Doc 29 settled where this number comes from: three.js reads `MAX_TEXTURE_SIZE` at
 * context init and exposes it on `gl.capabilities`. **Not** a throwaway canvas — a second
 * context can report a different limit than the one the texture is uploaded into, and the
 * ladder shown to the user has to be the ladder enforced on submit.
 *
 * Same shape as `CanvasControls`: lives inside the Canvas so it can use `useThree`,
 * renders nothing, and hands the value to the DOM side.
 */
export function ReliefCapabilityProbe({ onMaxTextureSize }: ReliefCapabilityProbeProps) {
  const gl = useThree((state) => state.gl);

  useEffect(() => {
    onMaxTextureSize(gl.capabilities.maxTextureSize);
  }, [gl, onMaxTextureSize]);

  return null;
}
