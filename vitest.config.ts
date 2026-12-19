import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['packages/**/*.test.ts', 'apps/**/*.test.ts'],
    testTimeout: 180000,
    hookTimeout: 180000,
    fileParallelism: false,
  },
  resolve: {
    alias: {
      '@editor/shared': new URL('./packages/shared/src/index.ts', import.meta.url).pathname.replace(
        /^\/([A-Z]:)/i,
        '$1',
      ),
    },
  },
});
