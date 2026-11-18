import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  server: { host: '0.0.0.0', port: 5173, strictPort: true, watch: { ignored: ['**/release/**', '**/artifacts/**', '**/dist-server/**', '**/.data/**'] }, proxy: { '/ws': { target: 'ws://127.0.0.1:8787', ws: true }, '/health': 'http://127.0.0.1:8787', '/api': 'http://127.0.0.1:8787' } },
  build: { target: 'es2022' }
});
