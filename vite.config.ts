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
    environment: 'node',
    testTimeout: 60_000,
  },
});
