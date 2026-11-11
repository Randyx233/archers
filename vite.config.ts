import { defineConfig } from 'vite';

// base './' keeps the build path-agnostic so it works under /archers/ or anywhere else.
export default defineConfig({
  base: './',
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/ws': { target: 'ws://localhost:8201', ws: true },
    },
  },
  build: { outDir: 'dist', chunkSizeWarningLimit: 1200 },
});
