import { defineConfig } from 'vite';

// Relative base so the build runs from an itch.io zip (served from a subpath).
export default defineConfig({
  base: './',
  build: { target: 'es2020', chunkSizeWarningLimit: 1000 },
});
