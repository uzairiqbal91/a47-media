import { defineConfig } from 'vitest/config'
import path from 'node:path'

/**
 * The real-Postgres suite (U7). Separate from `vitest.config.ts` because it needs a node
 * environment (not jsdom), a real database, and a global setup that builds one — none of
 * which should slow down or flake the 1,400-test unit run.
 *
 * Run it with `npm run test:integration`. It builds a scratch database from
 * `supabase/baseline/` on every run and fails loud if Postgres is unreachable, rather than
 * skipping: a suite that silently skips is a suite that passes everything.
 */
export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    include: ['__tests__/integration/**/*.{test,spec}.ts'],
    globalSetup: ['./__tests__/integration/global-setup.ts'],
    // Serial. These tests share one database, and the concurrency test deliberately races
    // two connections against a single row — parallel files would make failures unreadable.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      // Same stub the unit config uses, so the two configs cannot disagree about whether a
      // server-only module is importable.
      //
      // Round 4, finding 6: the previous comment justified this with a CLAUDE.md mandate and an
      // integration test that this change does not contain, and described a "whole server-only
      // surface" that is currently ONE file — `carousel-ocr-worker.ts` is the only `import
      // 'server-only'` in src/. The entry is unexercised today and kept deliberately: a config pair
      // that diverges on module resolution is how a suite ends up green on one runner and
      // unimportable on the other.
      'server-only': path.resolve(__dirname, './vitest.server-only-stub.ts'),
    },
  },
})
