import path from 'node:path';
import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts so tests run without the Devvit build plugin.
export default defineConfig({
  resolve: {
    alias: {
      '@devvit/web/server': path.resolve(import.meta.dirname, 'local/devvit-server.ts'),
    },
  },
  test: { include: ['tests/**/*.test.ts'] },
});
