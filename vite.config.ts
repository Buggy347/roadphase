import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  // Relative asset paths so the built game also loads from file:// inside Electron or Tauri.
  base: './',
  build: {
    rollupOptions: {
      input: {
        main: `${root}index.html`,
        sandbox: `${root}sandbox.html`,
      },
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    environment: 'node',
    // Whole-plan scoring runs take tens of seconds each, more when the test files run side by side.
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});
