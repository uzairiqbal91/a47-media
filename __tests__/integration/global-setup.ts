/**
 * Builds the real-Postgres test database, once per `test:integration` run.
 *
 * The repo has zero real-Postgres tests — its own `__tests__/README.md` logs this as known
 * gap `test-009`, and every Supabase test is a hand-rolled `vi.fn()` chain. A mock will
 * happily prove a broken CAS claim correct: this codebase once shipped
 * `SET status='processing' WHERE status='processing'`, where both racers matched and the
 * mock said it was fine. A mock cannot prove an RLS policy denies, a `SECURITY DEFINER`
 * grant is really revoked, or a paid tool call is claimed exactly once. The agent runtime
 * depends on all three.
 *
 * ─── Why a baseline, and not `supabase/migrations/` ───
 *
 * There are ~130 incremental deltas and NO baseline: no `CREATE TABLE` for `content_outputs`,
 * `runs` or `publishers` anywhere. Point a fresh container at the migrations directory and
 * the first `ALTER TABLE` fails on a table that was never created. `supabase/baseline/`
 * holds a verified `pg_dump` of production instead — see its README.
 *
 * ─── Why psql, and not node-postgres ───
 *
 * The dump carries `\restrict` / `\unrestrict` psql meta-commands (newer `pg_dump` emits
 * them). `pg` would choke on those. `psql -v ON_ERROR_STOP=1 -f` is also what the baseline
 * was verified with, so the harness applies it exactly the way it was proven.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Migrations written AFTER the 2026-07-14 baseline snapshot, in filename (= apply) order.
 *
 * ═══ THE INVARIANT ═══
 *
 * `supabase/migrations/` now holds ONLY post-baseline deltas — every pre-baseline file was
 * archived to `supabase/migrations-archive/` (its effect is already inside the baseline dump;
 * see that directory's README). So the scratch DB is built exactly the way CI's fresh-replay
 * job builds its database: baseline first, then **every** file in `supabase/migrations/` in
 * filename order. Globbing (instead of the old hand-curated list) keeps the two harnesses
 * keyed to the same migration set by construction — a new migration is exercised here and in
 * CI automatically, with no registration step to forget.
 *
 * A harness whose schema quietly differs from prod gives every test a false pass, which is
 * worse than having no harness. Two corollaries:
 *
 *   - A migration whose effect is already in the baseline must be ARCHIVED, not left in
 *     `supabase/migrations/` — replaying it fails (duplicate objects) or silently diverges
 *     the scratch schema.
 *   - Filename order IS apply order, here and in CI and (by convention) in prod. Name new
 *     migrations so they sort after everything they depend on — the precedent is
 *     `20260716_client_onboarding_status_block_writes.sql`, deliberately not `block_*`, so it
 *     sorts after `20260716_client_onboarding_status.sql` which creates the columns it needs.
 *   - A migration that writes outside the `public` schema (e.g. `storage.buckets`) cannot go
 *     in `supabase/migrations/` — the baseline is `public`-only and the replay would die on a
 *     missing relation. That class is infrastructure, not schema under test (the precedent:
 *     `20260715_brand_kit_assets_bucket` was kept out of the tree for exactly this reason).
 */
function postBaselineMigrations(root: string): string[] {
  return readdirSync(join(root, 'supabase/migrations'))
    .filter((f) => f.endsWith('.sql'))
    .sort()
}

/** The scratch database. Dropped and rebuilt on every run — never point this at anything real. */
export const TEST_DB_NAME = process.env.TEST_DB_NAME ?? 'a47_integration_test'

/**
 * Where to reach Postgres. A local `brew install postgresql@17 pgvector` is the expected
 * setup; CI can override. The maintenance DB is only used to CREATE/DROP the scratch one.
 */
const ADMIN_URL = process.env.TEST_ADMIN_DATABASE_URL ?? 'postgres://localhost:5432/postgres'

/**
 * The harness connects — and creates objects — as `postgres`, because production's
 * migrations do, and that is the ONLY way the default-privilege footgun reproduces.
 *
 * The dump's rule is `ALTER DEFAULT PRIVILEGES **FOR ROLE postgres** IN SCHEMA public GRANT
 * ALL ON FUNCTIONS TO anon, authenticated`. It attaches grants to functions created *by
 * `postgres`*, and to nothing else. Connect as Homebrew's default superuser (named after
 * the OS user) instead, and a `CREATE FUNCTION` in a test picks up no grants at all — so
 * `REVOKE ... FROM PUBLIC` would appear to lock the function down, the security tests would
 * all pass, and they would be lying: in production those functions stay wide open to `anon`.
 *
 * A harness that certifies safety it does not have is worse than no harness. So: connect as
 * postgres, own the objects as postgres, reproduce the bug.
 */
function withRole(url: string, role: string): string {
  const u = new URL(url)
  u.username = role
  return u.toString()
}

export function testDatabaseUrl(): string {
  const url = new URL(withRole(ADMIN_URL, 'postgres'))
  url.pathname = `/${TEST_DB_NAME}`
  return url.toString()
}

/** psql from Homebrew's postgresql@17 keg, which is not on PATH by default. */
function psqlBin(): string {
  const keg = '/opt/homebrew/opt/postgresql@17/bin/psql'
  return existsSync(keg) ? keg : 'psql'
}

function psql(url: string, args: string[]): string {
  try {
    return execFileSync(psqlBin(), ['-v', 'ON_ERROR_STOP=1', '-q', url, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string; message: string }
    throw new Error(
      `psql failed.\n${e.stderr ?? ''}${e.stdout ?? ''}\n${e.message}`,
    )
  }
}

export default async function setup(): Promise<void> {
  const root = process.cwd()
  const prelude = join(root, 'supabase/baseline/0000_supabase_prelude.sql')
  const schema = join(root, 'supabase/baseline/0001_public_schema.sql')

  for (const f of [prelude, schema]) {
    if (!existsSync(f)) throw new Error(`Missing baseline file: ${f}`)
  }

  // Fail loud, with the fix, rather than skipping. A suite that silently skips when there
  // is no database is a suite that passes everything — worse than not having one.
  try {
    psql(ADMIN_URL, ['-c', 'SELECT 1'])
  } catch (err) {
    throw new Error(
      `Cannot reach Postgres at ${ADMIN_URL}.\n\n` +
        `  brew install postgresql@17 pgvector\n` +
        `  brew services start postgresql@17\n\n` +
        `Or set TEST_ADMIN_DATABASE_URL to a reachable server.\n\n${(err as Error).message}`,
    )
  }

  // The `postgres` role. Docker's postgres image ships with it; Homebrew names its
  // superuser after the OS user instead, so the dump dies on its first
  // `ALTER DEFAULT PRIVILEGES FOR ROLE postgres`. Create it, and — critically — own and run
  // everything as it, so the footgun reproduces. See the note on `withRole` above.
  psql(ADMIN_URL, [
    '-c',
    `DO $$ BEGIN
       IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN
         CREATE ROLE postgres LOGIN SUPERUSER;
       END IF;
     END $$;`,
  ])

  // A clean room every run. Terminate stragglers first — a leaked connection from a killed
  // run would otherwise block the DROP and the failure would read as a schema problem.
  psql(ADMIN_URL, [
    '-c',
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${TEST_DB_NAME}' AND pid <> pg_backend_pid()`,
  ])
  psql(ADMIN_URL, ['-c', `DROP DATABASE IF EXISTS ${TEST_DB_NAME}`])
  psql(ADMIN_URL, ['-c', `CREATE DATABASE ${TEST_DB_NAME} OWNER postgres`])

  const url = testDatabaseUrl()
  psql(url, ['-f', prelude])
  psql(url, ['-f', schema])

  // Post-baseline deltas stack on top of the baseline, in filename order — the whole
  // directory, exactly as CI's fresh-replay job applies it. A migration written after the
  // snapshot has not been hand-run yet, and this is the only place it can be exercised
  // before it is: DDL lands in prod by hand (R-S1), so without this a new table would be
  // untestable until after it ships, which is exactly backwards.
  const migrations = postBaselineMigrations(root)
  if (migrations.length === 0) {
    throw new Error('supabase/migrations/ contains no .sql files — the tree is broken, not empty')
  }
  // Date floor: the tree's contract is post-2026-07-14-baseline deltas ONLY. A stray
  // pre-baseline filename (e.g. a regenerated dump defaulting into this directory) would be
  // silently replayed onto a baseline that already contains it — fail loud instead. (The old
  // curated list was inert to stray files; a glob is not, so the guard replaces the list.)
  const strays = migrations.filter((f) => f < '20260714')
  if (strays.length > 0) {
    throw new Error(
      `supabase/migrations/ contains pre-baseline filenames — move them to supabase/migrations-archive/: ${strays.join(', ')}`,
    )
  }
  for (const migration of migrations) {
    psql(url, ['-f', join(root, 'supabase/migrations', migration)])
  }

  // Assert the restore actually produced production's schema. A partially-applied dump that
  // still "worked" would give every downstream test a false pass — and the numbers below are
  // the ones the baseline README verified against prod.
  const counts = psql(url, [
    '-t',
    '-A',
    '-c',
    `SELECT
       (SELECT count(*) FROM pg_tables WHERE schemaname = 'public') AS tables,
       (SELECT count(*) FROM pg_policies WHERE schemaname = 'public') AS policies,
       (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.prosecdef) AS secdef`,
  ]).trim()

  // Expected fingerprint dropped from ~83/~184 to ~81/~171 on 2026-07-20 when the
  // Figma-template retirement (plan 2026-07-20-003) dropped 5 RLS-protected tables
  // (figma_templates, figma_template_layers, system_templates, system_template_layers,
  // templates) and their ~13 policies. Floors keep the original ~4 slack below real.
  const [tables, policies, secdef] = counts.split('|').map(Number)
  if (tables < 78 || policies < 167 || secdef < 19) {
    throw new Error(
      `Baseline restored but looks wrong: ${tables} tables, ${policies} policies, ` +
        `${secdef} SECURITY DEFINER functions (expected ~81 / ~171 / ~23). ` +
        `Do not trust a suite running against a half-built schema.`,
    )
  }

  process.env.TEST_DATABASE_URL = url
}
