import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const backend = process.env.CODESYNC_BACKEND_URL ?? 'http://127.0.0.1:3001';

export default defineConfig({
  plugins: [react()],
  resolve: {
    // y-monaco still imports Monaco's legacy API path; use the current export.
    alias: [{ find: 'monaco-editor/esm/vs/editor/editor.api.js', replacement: 'monaco-editor/editor' }],
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': backend,
      '/collaboration': { target: backend, ws: true },
    },
  },
  worker: { format: 'es' },
});
