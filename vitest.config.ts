import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  // esbuild's automatic JSX runtime is enough for tests — no need for the react
  // plugin (Fast Refresh is meaningless here, and it conflicts on vite versions).
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  test: {
    // Node by default; hook tests opt into jsdom with a per-file
    // `@vitest-environment jsdom` docblock.
    environment: 'node',
    include: ['lib/**/*.test.{ts,tsx}', 'components/**/*.test.{ts,tsx}', 'app/**/*.test.{ts,tsx}'],
  },
});
