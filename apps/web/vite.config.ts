import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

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
      '/api': 'http://127.0.0.1:3001',
      '/collaboration': { target: 'ws://127.0.0.1:3001', ws: true },
    },
  },
  worker: { format: 'es' },
});
