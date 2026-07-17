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
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Migrations written AFTER the 2026-07-14 baseline snapshot, in apply order.
 *
 * ═══ THE INVARIANT ═══
 *
 * This list exists to make the scratch DB a replay of **production**. Every migration prod has
 * run since the snapshot belongs here. A harness whose schema quietly differs from prod gives
 * every test in this file a false pass, which is worse than having no harness — and the two
 * that were missing are both cases where the *divergence itself* was the thing worth catching.
 *
 * `20260715_harden_brand_kit_ingest_grants` is listed even though `20260715_brand_kit_ingest`
 * was fixed at source and already reaches the same end state. Prod ran the unfixed version and
 * then the corrective, so listing both replays production rather than an idealised history.
 * Both are idempotent; running them in sequence is a standing check that the corrective is too.
 *
 * ═══ Deliberately ABSENT — one entry, one reason ═══
 *
 *   - `20260715_brand_kit_assets_bucket` — it writes to `storage.buckets`, and **the baseline
 *     dump is `public` only; there is no `storage` schema here.** Adding it fails the whole
 *     harness on a missing relation. The bucket is infrastructure, not schema under test.
 *
 * (`20260714_drop_document_chunks` used to be listed here as deliberately absent, on the grounds
 * that "the harness needs `document_chunks` to exist for the tests that predate its removal".
 * That was false — `grep -rn document_chunks __tests__/` matched nothing but the comment itself.
 * The baseline snapshot predates the drop, so skipping it left the scratch DB carrying a table
 * production does not have. It is applied now.)
 */
const POST_BASELINE_MIGRATIONS: string[] = [
  // Brand RAG is torn out and the table is gone from prod. The baseline snapshot still has it,
  // so without this the scratch DB carries a table production dropped.
  '20260714_drop_document_chunks.sql',
  '20260715_brand_kit_ingest.sql',
  '20260715_agent_runtime_schema.sql',
  '20260715_harden_brand_kit_ingest_grants.sql',
  // The schema-wide TRUNCATE revoke. The baseline was dumped while `anon` and `authenticated`
  // still held TRUNCATE on ~80 tables, so without this the scratch DB reproduces the footgun and
  // the assertion that guards it ("no table in public grants TRUNCATE") would fail against a
  // schema that no longer matches prod.
  '20260715_revoke_truncate_public_grants.sql',
  // Stage 2b: adds brand_kits.visual_identity (additive, nullable). Keeps the scratch schema
  // matching prod even though no test queries the column yet.
  '20260715_brand_kit_visual_identity.sql',
  // Run #1: publisher_id becomes nullable + a partial unique on client_workspace_id, so a brand kit
  // can be per-CLIENT (publisher-less) instead of per-user. Matches prod after the collision fix.
  '20260715_brand_kit_per_client_publisher_optional.sql',
  // O1: client onboarding lifecycle columns (onboarding_status/onboarded_at/onboarded_by/
  // content_language) + grandfather backfill. resolveWorkspaceActor now SELECTs onboarding_status
  // and content_language, so the scratch schema must carry them or every actor lookup 42703s.
  '20260716_client_onboarding_status.sql',
  // O5: brand_research_runs table (staff-triggered deep-research ledger) with its full REVOKE/GRANT
  // footer. Registered so the scratch schema matches prod and the grant-footprint assertion holds.
  '20260716_brand_research_runs.sql',
  // O1 follow-up: the BEFORE INSERT OR UPDATE trigger that stops a client forging the onboarding
  // gate columns via direct PostgREST. Registered because the property it enforces is only
  // observable against real Postgres — a mock would happily "block" nothing.
  //
  // The filename is `client_onboarding_status_block_writes` and NOT `block_...` so that it sorts
  // AFTER `20260716_client_onboarding_status.sql`, which creates the columns its FK references.
  // This array is hand-ordered, but the Supabase CLI replays supabase/migrations/ by FILENAME —
  // a `block_*` name sorts first and would fail a fresh replay on "column onboarded_by does not
  // exist". Keep the two orderings agreeing.
  '20260716_client_onboarding_status_block_writes.sql',
  // Story Studio camera_move guard (applied to prod 2026-07-16 by Ken). Registered late —
  // the scratch DB was missing it for two days, exactly the divergence this list's invariant
  // ("every migration prod has run since the snapshot belongs here") exists to prevent.
  '20260716_extend_story_block_client_writes_camera_move.sql',
  // #369 free-form "Custom Text" base spec seed (applied to prod 2026-07-17). Idempotent via
  // UNIQUE (format, spec_name). Registered so runs.format_spec_id lookups against the scratch
  // DB see the same spec rows production has.
  '20260717_add_custom_text_freeform_spec.sql',
  // #357: owner_all gains its is_staff() arm (applied to prod 2026-07-18). Registered so the
  // rls-smoke staff-gate suite proves the same policy prod runs, not the baseline's open one.
  '20260718_harden_client_workspaces_owner_all_staff_gate.sql',
  // #365: story_shots_insert loses its always-true self-comparison (applied to prod
  // 2026-07-18). Registered so the rls-smoke episode-consistency probe runs against the
  // corrected predicate, not the baseline's no-op one.
  '20260718_fix_story_shots_insert_episode_check.sql',
  // #378: agent-native video (Phase 1a). Both additive columns, applied to prod 2026-07-18.
  // Registered so the scratch schema carries brand_kits.video_config and
  // ai_avatar_generations.client_workspace_id — the media-bridge + video-config paths read/write them
  // (both depend only on baseline tables, so order among the 20260718_* entries is immaterial).
  '20260718_add_brand_kit_video_config.sql',
  '20260718_add_ai_avatar_workspace_id.sql',
]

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

  // Migrations dated AFTER the baseline snapshot stack on top of it.
  //
  // Listed explicitly rather than globbed. The baseline is a pg_dump of prod as of
  // 2026-07-14 and it already CONTAINS what the ~130 historical deltas did — replaying those
  // on top would fail. But a migration written after the snapshot has not been hand-run yet,
  // and this is the only place it can be exercised before it is: DDL lands in prod by hand
  // (R-S1), so without this list a new table is untestable until after it ships, which is
  // exactly backwards.
  //
  // Add each new migration here as you write it. A file that is already in the baseline must
  // NOT be listed (it would fail on the duplicate object), which is why this is a hand-curated
  // list and not a date filter.
  for (const migration of POST_BASELINE_MIGRATIONS) {
    const path = join(root, 'supabase/migrations', migration)
    if (!existsSync(path)) {
      throw new Error(`POST_BASELINE_MIGRATIONS names a file that does not exist: ${migration}`)
    }
    psql(url, ['-f', path])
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

  const [tables, policies, secdef] = counts.split('|').map(Number)
  if (tables < 80 || policies < 180 || secdef < 19) {
    throw new Error(
      `Baseline restored but looks wrong: ${tables} tables, ${policies} policies, ` +
        `${secdef} SECURITY DEFINER functions (expected ~83 / ~184 / 19). ` +
        `Do not trust a suite running against a half-built schema.`,
    )
  }

  process.env.TEST_DATABASE_URL = url
}
