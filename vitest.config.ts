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
      // `server-only` is a build-time MARKER: Next resolves it to a module that throws if a client
      // bundle ever imports it, and it is not installed as a real package here. Vitest could not
      // resolve the specifier at all, so every module carrying the marker was UNTESTABLE — the
      // import failed before a single test ran, and the natural response was to not write the test.
      //
      // ENG-427 is what that cost: `carousel-ocr-worker.ts` carries the marker, had no test, and
      // shipped a worker that hung its caller forever when its runtime was missing from the lambda.
      // Aliasing the marker to an empty module makes the whole server-only surface testable.
      'server-only': path.resolve(__dirname, './vitest.server-only-stub.ts'),
    },
  },
});
