import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  build: { target: 'chrome111', cssTarget: ['chrome111', 'safari16.4'], chunkSizeWarningLimit: 1200 },
  test: { environment: 'jsdom', include: ['tests/**/*.test.ts'] },
});
