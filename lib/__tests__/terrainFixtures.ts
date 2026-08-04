/**
 * Synthetic Terrain-RGB fixtures shared by the parity test and the benchmark.
 */

const ENCODE_MIN = -10000;

/** Deterministic PRNG so fixtures are reproducible across runs and machines. */
export function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    // xorshift32
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0x100000000;
  };
}

/** Encode a height in metres into a Terrain-RGB triple. */
function encodeHeight(metres: number): [number, number, number] {
  const v = Math.max(0, Math.min(0xffffff, Math.round((metres - ENCODE_MIN) * 10)));
  return [(v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
}

/**
 * Minimal ImageData stand-in. The filters only ever read `.data`, so a plain
 * object avoids pulling in a DOM environment for what is pure array maths.
 */
export function makeImageData(
  width: number,
  height: number,
  heightAt: (x: number, y: number) => number
): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = encodeHeight(heightAt(x, y));
      const idx = (y * width + x) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 255;
    }
  }
  return { data, width, height, colorSpace: 'srgb' } as unknown as ImageData;
}

export type Terrain = { name: string; make: (w: number, h: number) => ImageData };

export const TERRAINS: Terrain[] = [
  {
    name: 'random',
    make: (w, h) => {
      const rng = makeRng(0x1234abcd);
      return makeImageData(w, h, () => rng() * 4000 - 200);
    },
  },
  {
    name: 'constant',
    make: (w, h) => makeImageData(w, h, () => 512.5),
  },
  {
    name: 'gradient',
    make: (w, h) => makeImageData(w, h, (x, y) => (x / w) * 2000 + (y / h) * 500),
  },
  {
    name: 'spikes',
    // Smooth base with rare extreme spikes — the case the Hampel filter exists for.
    make: (w, h) => {
      const rng = makeRng(0x0badc0de);
      return makeImageData(w, h, (x, y) => {
        const base = Math.sin(x / 7) * 120 + Math.cos(y / 11) * 80 + 900;
        return rng() < 0.02 ? base + 9000 : base;
      });
    },
  },
  {
    name: 'above-absolute-cap',
    // Every value exceeds ABSOLUTE_MAX_HEIGHT, exercising the pre-cap path.
    make: (w, h) => makeImageData(w, h, (x, y) => 9000 + ((x * 31 + y * 17) % 500)),
  },
];
