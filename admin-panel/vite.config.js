import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    sourcemap: false,
    emptyOutDir: true
  },
  server: {
    host: '0.0.0.0',
    port: 4174,
    strictPort: true
  }
});