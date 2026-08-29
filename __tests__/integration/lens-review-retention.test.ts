/**
 * ENG-404 U12 (R25; KD22) — what the DATABASE guarantees about review runs.
 *
 * Everything here is a claim the engine's unit tests cannot make: cascades, partial unique indexes
 * and CHECK constraints live in Postgres, and a mock will agree with whatever the code believes.
 *
 * The cascade is proven BY MUTATION — delete the workspace, then read the children back in a fresh
 * statement. A re-read inside a transaction that is about to roll back proves the rows were visible,
 * not that they were removed.
 */
import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

import { asAdmin, asRole, closePool, pgErrorCode, seedUser, seedWorkspace } from './db'

afterAll(closePool)

async function seedLensAndVersion(
  db: PoolClient,
  publisherId: string,
): Promise<{ lensId: string; versionId: string }> {
  const { rows: lens } = await db.query<{ id: string }>(
    `INSERT INTO lenses (publisher_id, name, lens_type) VALUES ($1, $2, 'master') RETURNING id`,
    [publisherId, `Lens ${Math.random().toString(36).slice(2, 10)}`],
  )
  const { rows: version } = await db.query<{ id: string }>(
    `INSERT INTO lens_versions (lens_id, version_number, is_current, is_definitive, lens_type)
     VALUES ($1, 1, true, true, 'master') RETURNING id`,
    [lens[0].id],
  )
  return { lensId: lens[0].id, versionId: version[0].id }
}

async function seedRunWithFinding(
  db: PoolClient,
  opts: { startedAt?: string } = {},
): Promise<{ workspaceId: string; runId: string; findingId: string }> {
  const actor = await seedUser(db, { isStaff: true })
  const workspaceId = await seedWorkspace(db, actor)
  const { lensId, versionId } = await seedLensAndVersion(db, actor)

  const { rows: run } = await db.query<{ id: string }>(
    `INSERT INTO lens_review_runs
       (client_workspace_id, lens_id, lens_version_id, trigger, status, finished_at, started_at)
     VALUES ($1, $2, $3, 'auto', 'completed', now(), COALESCE($4::timestamptz, now()))
     RETURNING id`,
    [workspaceId, lensId, versionId, opts.startedAt ?? null],
  )
  const { rows: finding } = await db.query<{ id: string }>(
    `INSERT INTO lens_review_findings (run_id, category, summary, evidence)
     VALUES ($1, 'self_contradiction', 'two rules disagree',
             '[{"source":"master_lens","quote":"Never use the first person."}]'::jsonb)
     RETURNING id`,
    [run[0].id],
  )
  return { workspaceId, runId: run[0].id, findingId: finding[0].id }
}

describe('retention (KD22)', () => {
  it('deleting the workspace removes its runs AND their stored quotes', async () => {
    const { workspaceId, runId, findingId } = await asAdmin(seedRunWithFinding)

    // Committed delete, then a fresh read. The stored quotes are the client's own words about their
    // own voice; "we delete your data with your account" has to be true of these rows too.
    await asAdmin(async (db) => {
      await db.query(`DELETE FROM client_workspaces WHERE id = $1`, [workspaceId])
    })

    await asAdmin(async (db) => {
      const runs = await db.query(`SELECT 1 FROM lens_review_runs WHERE id = $1`, [runId])
      const findings = await db.query(`SELECT 1 FROM lens_review_findings WHERE id = $1`, [findingId])
      expect(runs.rowCount).toBe(0)
      expect(findings.rowCount).toBe(0)
    })
  })

  it('the twelve-month cleanup removes an old run and leaves a recent one', async () => {
    const old = await asAdmin((db) =>
      seedRunWithFinding(db, { startedAt: '2024-01-01T00:00:00Z' }),
    )
    const recent = await asAdmin((db) => seedRunWithFinding(db))

    await asAdmin(async (db) => {
      await db.query(
        `DELETE FROM lens_review_runs WHERE started_at < now() - interval '12 months'`,
      )
    })

    await asAdmin(async (db) => {
      const gone = await db.query(`SELECT 1 FROM lens_review_runs WHERE id = $1`, [old.runId])
      const kept = await db.query(`SELECT 1 FROM lens_review_runs WHERE id = $1`, [recent.runId])
      const goneFinding = await db.query(
        `SELECT 1 FROM lens_review_findings WHERE id = $1`,
        [old.findingId],
      )
      expect(gone.rowCount).toBe(0)
      expect(goneFinding.rowCount).toBe(0)
      expect(kept.rowCount).toBe(1)
    })
  })
})

describe('the constraints the engine relies on', () => {
  it('refuses a SECOND running review for the same lens', async () => {
    // The engine reads 23505 here as `already_running`. If the index were missing, the auto-trigger
    // and an operator pressing the button at the same moment would both run and both persist.
    await asAdmin(async (db) => {
      const actor = await seedUser(db, { isStaff: true })
      const workspaceId = await seedWorkspace(db, actor)
      const { lensId, versionId } = await seedLensAndVersion(db, actor)

      await db.query(
        `INSERT INTO lens_review_runs (client_workspace_id, lens_id, lens_version_id, trigger)
         VALUES ($1, $2, $3, 'auto')`,
        [workspaceId, lensId, versionId],
      )
      const second = db.query(
        `INSERT INTO lens_review_runs (client_workspace_id, lens_id, lens_version_id, trigger)
         VALUES ($1, $2, $3, 'on_demand')`,
        [workspaceId, lensId, versionId],
      )
      await expect(second).rejects.toSatisfy((e) => pgErrorCode(e) === '23505')
    })
  })

  it('allows a NEW review once the previous one finished', async () => {
    // The index is partial on `status = 'running'`. A full unique index would let one crashed review
    // block a lens forever, which is the failure the reaper exists to prevent.
    await asAdmin(async (db) => {
      const actor = await seedUser(db, { isStaff: true })
      const workspaceId = await seedWorkspace(db, actor)
      const { lensId, versionId } = await seedLensAndVersion(db, actor)

      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO lens_review_runs (client_workspace_id, lens_id, lens_version_id, trigger)
         VALUES ($1, $2, $3, 'auto') RETURNING id`,
        [workspaceId, lensId, versionId],
      )
      await db.query(
        `UPDATE lens_review_runs SET status='completed', finished_at=now() WHERE id=$1`,
        [rows[0].id],
      )
      const second = await db.query(
        `INSERT INTO lens_review_runs (client_workspace_id, lens_id, lens_version_id, trigger)
         VALUES ($1, $2, $3, 'on_demand') RETURNING id`,
        [workspaceId, lensId, versionId],
      )
      expect(second.rowCount).toBe(1)
    })
  })

  it('a failed run must name its reason', async () => {
    // R24 makes the review advisory, so a failed review must never be indistinguishable from a
    // review that found nothing.
    await asAdmin(async (db) => {
      const { runId } = await seedRunWithFinding(db)
      const bad = db.query(`UPDATE lens_review_runs SET status='failed' WHERE id=$1`, [runId])
      await expect(bad).rejects.toSatisfy((e) => pgErrorCode(e) === '23514')
    })
  })

  it('an edited rewrite cannot be recorded without the operator’s wording', async () => {
    await asAdmin(async (db) => {
      const { findingId } = await seedRunWithFinding(db)
      const bad = db.query(
        `UPDATE lens_review_findings SET outcome='accepted_edited' WHERE id=$1`,
        [findingId],
      )
      await expect(bad).rejects.toSatisfy((e) => pgErrorCode(e) === '23514')
    })
  })

  it('rejects a category outside the four R21 checks', async () => {
    await asAdmin(async (db) => {
      const { runId } = await seedRunWithFinding(db)
      const bad = db.query(
        `INSERT INTO lens_review_findings (run_id, category, summary, evidence)
         VALUES ($1, 'style_nit', 's', '[]'::jsonb)`,
        [runId],
      )
      await expect(bad).rejects.toSatisfy((e) => pgErrorCode(e) === '23514')
    })
  })
})

describe('RLS — a client cannot author a record about their own voice', () => {
  it('refuses an authenticated INSERT even from the workspace owner', async () => {
    const { workspaceId, lensId, versionId, owner } = await asAdmin(async (db) => {
      const owner = await seedUser(db, { isStaff: false })
      const workspaceId = await seedWorkspace(db, owner)
      const { lensId, versionId } = await seedLensAndVersion(db, owner)
      return { workspaceId, lensId, versionId, owner }
    })

    await asRole('authenticated', owner, async (db) => {
      const bad = db.query(
        `INSERT INTO lens_review_runs (client_workspace_id, lens_id, lens_version_id, trigger)
         VALUES ($1, $2, $3, 'auto')`,
        [workspaceId, lensId, versionId],
      )
      await expect(bad).rejects.toSatisfy((e) => pgErrorCode(e) === '42501')
    })
  })

  it('a STAFF user reads the review runs', async () => {
    const { runId, staff } = await asAdmin(async (db) => {
      const owner = await seedUser(db, { isStaff: true })
      const workspaceId = await seedWorkspace(db, owner)
      const { lensId, versionId } = await seedLensAndVersion(db, owner)
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO lens_review_runs (client_workspace_id, lens_id, lens_version_id, trigger,
                                        status, finished_at)
         VALUES ($1, $2, $3, 'auto', 'completed', now()) RETURNING id`,
        [workspaceId, lensId, versionId],
      )
      return { runId: rows[0].id, staff: owner }
    })

    await asRole('authenticated', staff, async (db) => {
      const { rowCount } = await db.query(`SELECT 1 FROM lens_review_runs WHERE id = $1`, [runId])
      expect(rowCount).toBe(1)
    })
  })

  it('a NON-staff workspace owner sees nothing — the parent table gates it first', async () => {
    // Not a quirk of this policy: `client_workspaces` own policy is
    // `created_by = auth.uid() AND is_staff(auth.uid())`, so a non-staff owner cannot read the
    // workspace row at all. Our EXISTS runs under the caller's RLS, so its `created_by` branch can
    // never fire on its own. Asserted rather than left implicit, because the policy text reads as
    // though an owner could — and a future widening of the parent table would silently turn that
    // branch on. This test is where that shows up.
    const { runId, owner } = await asAdmin(async (db) => {
      const owner = await seedUser(db, { isStaff: false })
      const workspaceId = await seedWorkspace(db, owner)
      const { lensId, versionId } = await seedLensAndVersion(db, owner)
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO lens_review_runs (client_workspace_id, lens_id, lens_version_id, trigger,
                                        status, finished_at)
         VALUES ($1, $2, $3, 'auto', 'completed', now()) RETURNING id`,
        [workspaceId, lensId, versionId],
      )
      return { runId: rows[0].id, owner }
    })

    await asRole('authenticated', owner, async (db) => {
      const { rowCount } = await db.query(`SELECT 1 FROM lens_review_runs WHERE id = $1`, [runId])
      expect(rowCount).toBe(0)
    })
  })

  it('hides another client’s review runs', async () => {
    const { runId, stranger } = await asAdmin(async (db) => {
      const owner = await seedUser(db, { isStaff: false })
      const stranger = await seedUser(db, { isStaff: false })
      const workspaceId = await seedWorkspace(db, owner)
      const { lensId, versionId } = await seedLensAndVersion(db, owner)
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO lens_review_runs (client_workspace_id, lens_id, lens_version_id, trigger,
                                        status, finished_at)
         VALUES ($1, $2, $3, 'auto', 'completed', now()) RETURNING id`,
        [workspaceId, lensId, versionId],
      )
      return { runId: rows[0].id, stranger }
    })

    await asRole('authenticated', stranger, async (db) => {
      const { rowCount } = await db.query(`SELECT 1 FROM lens_review_runs WHERE id = $1`, [runId])
      expect(rowCount).toBe(0)
    })
  })
})
