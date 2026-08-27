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
      // Same stub the unit config uses. ENG-427 review finding 6: adding it there alone left every
      // server-only module still unimportable HERE, and CLAUDE.md mandates an integration test for
      // at least one seam that carries the marker.
      'server-only': path.resolve(__dirname, './vitest.server-only-stub.ts'),
    },
  },
})
