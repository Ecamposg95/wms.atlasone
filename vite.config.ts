import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // En desarrollo el frontend habla con la API del WMS (npm run dev:api).
  server: { proxy: { '/api': 'http://localhost:8787' } },
  test: { include: ['src/**/*.test.ts', 'server/test/**/*.test.ts'] },
});
