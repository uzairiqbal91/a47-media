import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'node:path';

// Vitest config — bootstrap test infrastructure for this repo.
// Uses jsdom so React 19 component tests work out of the box.
// Path alias `@` mirrors tsconfig.json so existing imports resolve in tests.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./vitest.setup.ts'],
    css: false,
    // A dozen tests assert route contracts by `await import()`-ing a Next.js route module, which
    // drags in that route's whole dependency graph on a cold module cache. Vitest's 5s default
    // was always marginal for those, and it tipped over the moment node_modules grew — they pass
    // one-file-at-a-time and time out in a full run, which is the signature of a budget, not a bug.
    testTimeout: 20_000,
    hookTimeout: 20_000,
    include: [
      '__tests__/**/*.{test,spec}.{ts,tsx}',
      'scripts/**/*.{test,spec}.{ts,tsx}',
      'src/**/*.{test,spec}.{ts,tsx}',
    ],
    // The real-Postgres suite lives in __tests__/integration and needs a node environment,
    // a database, and a global setup that builds one. It runs under
    // `npm run test:integration` (vitest.integration.config.ts), never here.
    // Src-importing agent contract tests live in __tests__/agent/ (unit suite) — see ENG-222.
    exclude: [
      'node_modules',
      '.next',
      'dist',
      'design-ref',
      'worker',
      '__tests__/integration/**',
    ],
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
