/**
 * ENG-421 U2/U3 — the guarantees the run tables give, against real Postgres.
 *
 * ─── What changed on 2026-08-26 ───
 *
 * These started life as PREPARED scripts nothing in the repo executed, so this suite loaded and ran
 * the files itself — the only way a typo or a constraint that did not do what its comment claimed
 * would surface anywhere but production, at the moment the operator pasted it in.
 *
 * Both are now applied to prod and graduated into `supabase/migrations/`, which the harness
 * replays. So the suite no longer creates anything: it asserts against THE SAME SCHEMA PRODUCTION
 * HAS, which is strictly stronger — a divergence between the file and the deployed schema now
 * shows up as a failing guard rather than as a passing test of a script nobody applied.
 *
 * What is pinned: the partial unique indexes that ARE the concurrency and idempotency mechanisms,
 * the CHECKs that stop a dead-end row from wearing a friendly label, and the deny-by-default write
 * posture.
 */
import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

import { asAdmin, asRole, closePool, seedUser, seedWorkspace } from './db'

afterAll(closePool)

/**
 * A staff owner and their workspace.
 *
 * No DDL: both tables are part of the replayed schema now. Each test gets a FRESH workspace so the
 * partial unique indexes — which are scoped per workspace — cannot collide across tests.
 */
async function arrange(db: PoolClient): Promise<{ workspaceId: string; actor: string }> {
  const actor = await seedUser(db, { isStaff: true })
  const workspaceId = await seedWorkspace(db, actor)
  return { workspaceId, actor }
}

describe('onboarding_chain_runs (U2 — applied to prod 2026-08-26)', () => {
  it('is part of the replayed schema, with its indexes and its read policy', async () => {
    await asAdmin(async (db) => {
      const { rows } = await db.query<{ tables: string; indexes: string; policies: string }>(
        `SELECT
           (SELECT count(*)::text FROM information_schema.tables
             WHERE table_schema='public' AND table_name='onboarding_chain_runs') AS tables,
           (SELECT count(*)::text FROM pg_indexes
             WHERE schemaname='public' AND tablename='onboarding_chain_runs') AS indexes,
           (SELECT count(*)::text FROM pg_policy
             WHERE polrelid='public.onboarding_chain_runs'::regclass) AS policies`,
      )
      // The same counts the migration's own verify block asserts against production.
      expect(rows[0]).toEqual({ tables: '1', indexes: '5', policies: '1' })
    })
  })

  it('allows only ONE running run per step — the double-enqueue guard', async () => {
    await asAdmin(async (db) => {
      const { workspaceId } = await arrange(db)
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
      const { workspaceId } = await arrange(db)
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
      const { workspaceId } = await arrange(db)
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
      const { workspaceId } = await arrange(db)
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
      const { workspaceId } = await arrange(db)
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
      const { workspaceId } = await arrange(db)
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
      const { workspaceId } = await arrange(db)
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
    const setup = await asAdmin(async (db) => arrange(db))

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
      const arranged = await arrange(db)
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

describe('guideline_regen_runs (U3 — applied to prod 2026-08-26)', () => {
  it('is part of the replayed schema, with its indexes and its read policy', async () => {
    await asAdmin(async (db) => {
      const { rows } = await db.query<{ tables: string; indexes: string; policies: string }>(
        `SELECT
           (SELECT count(*)::text FROM information_schema.tables
             WHERE table_schema='public' AND table_name='guideline_regen_runs') AS tables,
           (SELECT count(*)::text FROM pg_indexes
             WHERE schemaname='public' AND tablename='guideline_regen_runs') AS indexes,
           (SELECT count(*)::text FROM pg_policy
             WHERE polrelid='public.guideline_regen_runs'::regclass) AS policies`,
      )
      expect(rows[0]).toEqual({ tables: '1', indexes: '4', policies: '1' })
    })
  })

  it('allows only ONE running regeneration per workspace — the coalescing mechanism', async () => {
    await asAdmin(async (db) => {
      const { workspaceId } = await arrange(db)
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
      const { workspaceId } = await arrange(db)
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
      const { workspaceId } = await arrange(db)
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
      const { workspaceId } = await arrange(db)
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
