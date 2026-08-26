/**
 * ENG-421 U2/U3 — the two prepared migrations, executed against real Postgres.
 *
 * These scripts are hand-run by an operator in the Supabase SQL Editor. Nothing else in the repo
 * executes them, which means a typo, a constraint that does not do what its comment claims, or an
 * RLS policy that lets a client forge a row would be discovered by the operator, on production, at
 * the moment they paste it in.
 *
 * So this suite applies both files inside an always-rolled-back transaction and asserts the
 * guarantees the units are built on: the partial unique indexes that ARE the concurrency and
 * idempotency mechanisms, the CHECKs that stop a dead-end row from wearing a friendly label, and
 * the deny-by-default write posture.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

import { asAdmin, asRole, closePool, seedUser, seedWorkspace } from './db'

afterAll(async () => {
  // The scratch database is rebuilt per run, but this suite is not the last file to execute and a
  // table it invented must not be visible to one that enumerates the schema.
  await asAdmin(async (db) => {
    await db.query('DROP TABLE IF EXISTS public.onboarding_chain_runs CASCADE')
    await db.query('DROP TABLE IF EXISTS public.guideline_regen_runs CASCADE')
  })
  await closePool()
})

/**
 * The file's own `BEGIN;`/`COMMIT;` are stripped.
 *
 * `asAdmin` hands out a raw autocommit connection, so the outer transaction the scripts declare
 * would COMMIT mid-suite and the `BEGIN` would leave the connection in a transaction the pool then
 * hands to the next test. Each statement runs on its own instead, which is what the SQL Editor
 * does anyway; the `afterAll` below drops both tables so nothing leaks into a sibling suite.
 */
function preparedSql(filename: string): string {
  const source = readFileSync(
    path.resolve(process.cwd(), 'supabase/prepared', filename),
    'utf8',
  )
  return source
    .split('\n')
    .filter((line) => !/^\s*(BEGIN|COMMIT)\s*;\s*$/i.test(line))
    .join('\n')
}

const CHAIN_SQL = preparedSql('PREPARED_20260826_onboarding_chain_runs.sql')
const REGEN_SQL = preparedSql('PREPARED_20260826_guideline_regen_runs.sql')

async function arrange(db: PoolClient, sql: string): Promise<{ workspaceId: string; actor: string }> {
  await db.query(sql)
  const actor = await seedUser(db, { isStaff: true })
  const workspaceId = await seedWorkspace(db, actor)
  return { workspaceId, actor }
}

describe('onboarding_chain_runs (U2)', () => {
  it('applies cleanly', async () => {
    await asAdmin(async (db) => {
      await db.query(CHAIN_SQL)
      const { rows } = await db.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'onboarding_chain_runs'`,
      )
      expect(rows[0].count).toBe('1')
    })
  })

  it('allows only ONE running run per step — the double-enqueue guard', async () => {
    await asAdmin(async (db) => {
      const { workspaceId } = await arrange(db, CHAIN_SQL)
      await db.query(
        `INSERT INTO onboarding_chain_runs (client_workspace_id, step, dedupe_key)
         VALUES ($1, 'master_lens', 'interview:x')`,
        [workspaceId],
      )
      await expect(
        db.query(
          `INSERT INTO onboarding_chain_runs (client_workspace_id, step, dedupe_key)
           VALUES ($1, 'master_lens', 'interview:x')`,
          [workspaceId],
        ),
      ).rejects.toMatchObject({ code: '23505' })
    })
  })

  it('lets a DIFFERENT step run at the same time', async () => {
    // The chain is sequential, but the board's rows are not: a website read and a sample voice
    // legitimately overlap, and an index keyed on the workspace alone would serialise them.
    await asAdmin(async (db) => {
      const { workspaceId } = await arrange(db, CHAIN_SQL)
      await db.query(
        `INSERT INTO onboarding_chain_runs (client_workspace_id, step, dedupe_key)
         VALUES ($1, 'sample_lens', 'intake')`,
        [workspaceId],
      )
      await expect(
        db.query(
          `INSERT INTO onboarding_chain_runs (client_workspace_id, step, dedupe_key)
           VALUES ($1, 'interview_questions', 'sample_version:v1')`,
          [workspaceId],
        ),
      ).resolves.toBeTruthy()
    })
  })

  it('allows only ONE completed run per subject — a re-enqueue must not bill twice', async () => {
    await asAdmin(async (db) => {
      const { workspaceId } = await arrange(db, CHAIN_SQL)
      await db.query(
        `INSERT INTO onboarding_chain_runs (client_workspace_id, step, dedupe_key, status, finished_at)
         VALUES ($1, 'master_lens', 'interview:x', 'completed', now())`,
        [workspaceId],
      )
      await expect(
        db.query(
          `INSERT INTO onboarding_chain_runs (client_workspace_id, step, dedupe_key, status, finished_at)
           VALUES ($1, 'master_lens', 'interview:x', 'completed', now())`,
          [workspaceId],
        ),
      ).rejects.toMatchObject({ code: '23505' })
    })
  })

  it('lets a DIFFERENT subject complete the same step — a repaired interview must be able to re-run', async () => {
    await asAdmin(async (db) => {
      const { workspaceId } = await arrange(db, CHAIN_SQL)
      await db.query(
        `INSERT INTO onboarding_chain_runs (client_workspace_id, step, dedupe_key, status, finished_at)
         VALUES ($1, 'interview_questions', 'sample_version:v1', 'completed', now())`,
        [workspaceId],
      )
      await expect(
        db.query(
          `INSERT INTO onboarding_chain_runs (client_workspace_id, step, dedupe_key, status, finished_at)
           VALUES ($1, 'interview_questions', 'sample_version:v2', 'completed', now())`,
          [workspaceId],
        ),
      ).resolves.toBeTruthy()
    })
  })

  it('refuses a needs_input row that does not say what is missing (R8/AE9)', async () => {
    // A dead end wearing a friendlier label than `failed` is worse than `failed`.
    await asAdmin(async (db) => {
      const { workspaceId } = await arrange(db, CHAIN_SQL)
      await expect(
        db.query(
          `INSERT INTO onboarding_chain_runs (client_workspace_id, step, dedupe_key, status)
           VALUES ($1, 'qa_lens', 'interview:x', 'needs_input')`,
          [workspaceId],
        ),
      ).rejects.toMatchObject({ code: '23514' })
    })
  })

  it('refuses a failed row with no reason', async () => {
    await asAdmin(async (db) => {
      const { workspaceId } = await arrange(db, CHAIN_SQL)
      await expect(
        db.query(
          `INSERT INTO onboarding_chain_runs (client_workspace_id, step, dedupe_key, status)
           VALUES ($1, 'qa_lens', 'interview:x', 'failed')`,
          [workspaceId],
        ),
      ).rejects.toMatchObject({ code: '23514' })
    })
  })

  it('refuses a step the board has no row for', async () => {
    await asAdmin(async (db) => {
      const { workspaceId } = await arrange(db, CHAIN_SQL)
      await expect(
        db.query(
          `INSERT INTO onboarding_chain_runs (client_workspace_id, step, dedupe_key)
           VALUES ($1, 'some_future_step', 'x')`,
          [workspaceId],
        ),
      ).rejects.toMatchObject({ code: '23514' })
    })
  })

  it('does not let a signed-in user write one', async () => {
    // A forged "master lens completed" row is what would let the board hand an operator a receipt
    // for a generation that never ran. The table has no INSERT policy at all, so RLS denies it.
    const setup = await asAdmin(async (db) => arrange(db, CHAIN_SQL))

    await asRole('authenticated', setup.actor, async (db) => {
      await expect(
        db.query(
          `INSERT INTO onboarding_chain_runs (client_workspace_id, step, dedupe_key)
           VALUES ($1, 'sample_lens', 'intake')`,
          [setup.workspaceId],
        ),
      ).rejects.toMatchObject({ code: '42501' })
    })
  })

  it('lets the workspace owner READ its runs', async () => {
    // The read policy is the one the board depends on. A table nobody can select from would make
    // every row render `unknown` forever.
    const setup = await asAdmin(async (db) => {
      const arranged = await arrange(db, CHAIN_SQL)
      await db.query(
        `INSERT INTO onboarding_chain_runs (client_workspace_id, step, dedupe_key)
         VALUES ($1, 'sample_lens', 'intake')`,
        [arranged.workspaceId],
      )
      return arranged
    })

    await asRole('authenticated', setup.actor, async (db) => {
      const { rows } = await db.query(
        `SELECT id FROM onboarding_chain_runs WHERE client_workspace_id = $1`,
        [setup.workspaceId],
      )
      expect(rows).toHaveLength(1)
    })
  })
})

describe('guideline_regen_runs (U3)', () => {
  it('applies cleanly', async () => {
    await asAdmin(async (db) => {
      await db.query(REGEN_SQL)
      const { rows } = await db.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'guideline_regen_runs'`,
      )
      expect(rows[0].count).toBe('1')
    })
  })

  it('allows only ONE running regeneration per workspace — the coalescing mechanism', async () => {
    await asAdmin(async (db) => {
      const { workspaceId } = await arrange(db, REGEN_SQL)
      await db.query(
        `INSERT INTO guideline_regen_runs (client_workspace_id) VALUES ($1)`,
        [workspaceId],
      )
      await expect(
        db.query(`INSERT INTO guideline_regen_runs (client_workspace_id) VALUES ($1)`, [workspaceId]),
      ).rejects.toMatchObject({ code: '23505' })
    })
  })

  it('frees the slot when the run finishes, so the trailing pass can start', async () => {
    await asAdmin(async (db) => {
      const { workspaceId } = await arrange(db, REGEN_SQL)
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO guideline_regen_runs (client_workspace_id) VALUES ($1) RETURNING id`,
        [workspaceId],
      )
      await db.query(
        `UPDATE guideline_regen_runs SET status = 'completed', finished_at = now() WHERE id = $1`,
        [rows[0].id],
      )
      await expect(
        db.query(`INSERT INTO guideline_regen_runs (client_workspace_id) VALUES ($1)`, [workspaceId]),
      ).resolves.toBeTruthy()
    })
  })

  it('defaults rerun_requested to false, so a fresh run never claims a phantom trailing pass', async () => {
    await asAdmin(async (db) => {
      const { workspaceId } = await arrange(db, REGEN_SQL)
      const { rows } = await db.query<{ rerun_requested: boolean }>(
        `INSERT INTO guideline_regen_runs (client_workspace_id) VALUES ($1)
         RETURNING rerun_requested`,
        [workspaceId],
      )
      expect(rows[0].rerun_requested).toBe(false)
    })
  })

  it('refuses a failed row with no reason', async () => {
    await asAdmin(async (db) => {
      const { workspaceId } = await arrange(db, REGEN_SQL)
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO guideline_regen_runs (client_workspace_id) VALUES ($1) RETURNING id`,
        [workspaceId],
      )
      await expect(
        db.query(`UPDATE guideline_regen_runs SET status = 'failed' WHERE id = $1`, [rows[0].id]),
      ).rejects.toMatchObject({ code: '23514' })
    })
  })
})
