import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { DOM_TS_TEST_FILES } from './vitest.dom-files';

// ENG-2307 — sharp (libvips) uses every core for each operation by default. With Vitest's ~9 workers that is
// close to 100 threads on a 10-core machine, and CPU-bound tests time out in a full run that pass alone
// (26 failures in one full run, 11 with this set). One libvips thread per worker; tests only, the app is
// unchanged. Set here, before any worker starts, so every worker inherits it.
if (!process.env.VIPS_CONCURRENCY) process.env.VIPS_CONCURRENCY = '1';

// Vitest config for the unit suite. Two projects (ENG-1963): `node` for plain-logic tests and
// `dom` (jsdom) for screen tests, so React 19 component tests still work out of the box.
// Path alias `@` mirrors tsconfig.json so existing imports resolve in tests.
const TEST_ROOTS = ['__tests__', 'scripts', 'src'];

// The real-Postgres suite lives in __tests__/integration and needs a node environment, a
// database, and a global setup that builds one. It runs under `npm run test:integration`
// (vitest.integration.config.ts), never here.
// Src-importing agent contract tests live in __tests__/agent/ (unit suite) — see ENG-222.
const BASE_EXCLUDE = ['node_modules', '.next', 'dist', '__tests__/integration/**'];

// ENG-1963: two projects instead of one jsdom-for-everything run. Only screen tests (and the
// handful of `.ts` tests listed in vitest.dom-files.ts) pay for jsdom + jest-dom; the ~1,650
// plain-logic files run in Node. `npm run test:run`, `npx vitest run <file>` and watch mode work
// the same as before — Vitest picks the right project for each file.
export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    css: false,
    // A dozen tests assert route contracts by `await import()`-ing a Next.js route module, which
    // drags in that route's whole dependency graph on a cold module cache. Vitest's 5s default
    // was always marginal for those, and it tipped over the moment node_modules grew — they pass
    // one-file-at-a-time and time out in a full run, which is the signature of a budget, not a bug.
    testTimeout: 20_000,
    hookTimeout: 20_000,
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          setupFiles: ['./vitest.setup.ts'],
          include: TEST_ROOTS.map((root) => `${root}/**/*.{test,spec}.ts`),
          exclude: [...BASE_EXCLUDE, ...DOM_TS_TEST_FILES],
        },
      },
      {
        extends: true,
        test: {
          name: 'dom',
          environment: 'jsdom',
          setupFiles: ['./vitest.setup.ts', './vitest.setup.dom.ts'],
          include: [...TEST_ROOTS.map((root) => `${root}/**/*.{test,spec}.tsx`), ...DOM_TS_TEST_FILES],
          exclude: BASE_EXCLUDE,
        },
      },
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
