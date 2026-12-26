import { devvit } from '@devvit/start/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    devvit({
      // Files, not data: links, so the drawings load under Reddit's content rules.
      client: { build: { assetsInlineLimit: 0, sourcemap: false } },
    }),
  ],
});
