/**
 * ENG-404 KD19 — a lens edit must not revoke what the client agreed to.
 *
 * This is the guarantee that was broken in production: `save_master_lens_version` carried one writer
 * column onto each new version and left the other fourteen NULL, so every ordinary edit silently
 * reverted that client to `HOUSE_DEFAULT_CONSTRAINTS`.
 *
 * It is an INTEGRATION test on purpose. The carry-forward lives inside a PL/pgSQL function body; a
 * mocked saver will happily agree with whatever the TypeScript believes and would have passed
 * throughout the entire period the bug was live.
 */
import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

import { asAdmin, closePool, seedUser, seedWorkspace } from './db'

afterAll(closePool)

/** Every writer column a new version must inherit, and a distinctive value for each. */
const CONFIRMED = {
  writer_article_min_words: 600,
  writer_article_max_words: 800,
  writer_max_sentence_words: 20,
  writer_max_paragraph_sentences: 3,
  writer_max_paragraph_words: 90,
  writer_forbid_body_questions: true,
  writer_forbid_body_exclamations: true,
  writer_opening_summary_enabled: true,
  writer_opening_summary_bullet_count: 4,
  writer_opening_summary_max_words_per_bullet: 30,
  writer_research_posture: 'current_news',
  writer_constraints_confirmed_by_name: 'pengu',
} as const

async function seedConfirmedMasterLens(
  db: PoolClient,
  opts: { definitive: boolean; confirmed: boolean },
): Promise<{ lensId: string; versionNumber: number; actor: string }> {
  const actor = await seedUser(db, { isStaff: true })
  await seedWorkspace(db, actor)
  const { rows: lens } = await db.query<{ id: string }>(
    `INSERT INTO lenses (publisher_id, name, lens_type) VALUES ($1, $2, 'master') RETURNING id`,
    [actor, `Lens ${Math.random().toString(36).slice(2, 10)}`],
  )

  const cols = Object.keys(CONFIRMED)
  const vals = Object.values(CONFIRMED)
  const confirmedCols = opts.confirmed
    ? `, writer_constraints_confirmed_at, writer_constraints_confirmed_by, ${cols.join(', ')}`
    : ''
  const confirmedVals = opts.confirmed
    ? `, '2026-08-17T00:00:00Z', $3, ${vals.map((_, i) => `$${i + 4}`).join(', ')}`
    : ''

  await db.query(
    `INSERT INTO lens_versions (lens_id, version_number, is_current, is_definitive, lens_type,
                                 json_payload, writer_target_article_words${confirmedCols})
     VALUES ($1, 1, true, $2, 'master', '{"master_lens_md":"# Lens"}'::jsonb, 700${confirmedVals})`,
    opts.confirmed ? [lens[0].id, opts.definitive, actor, ...vals] : [lens[0].id, opts.definitive],
  )

  return { lensId: lens[0].id, versionNumber: 1, actor }
}

async function save(db: PoolClient, lensId: string, expected: number, actor: string) {
  const { rows } = await db.query<{ status: string; version_id: string; is_definitive: boolean }>(
    `SELECT * FROM save_master_lens_version($1, $2, '{"master_lens_md":"# Lens edited"}'::jsonb, $3, 700)`,
    [lensId, expected, actor],
  )
  return rows[0]
}

describe('a master-lens save carries the client’s agreement forward', () => {
  it('the new version inherits ALL fourteen confirmed columns', async () => {
    await asAdmin(async (db) => {
      const { lensId, versionNumber, actor } = await seedConfirmedMasterLens(db, {
        definitive: true,
        confirmed: true,
      })
      const saved = await save(db, lensId, versionNumber, actor)
      expect(saved.status).toBe('ok')

      const { rows } = await db.query(
        `SELECT ${Object.keys(CONFIRMED).join(', ')}, writer_constraints_confirmed_at
           FROM lens_versions WHERE id = $1`,
        [saved.version_id],
      )
      const row = rows[0] as Record<string, unknown>
      for (const [col, value] of Object.entries(CONFIRMED)) {
        expect(row[col], `${col} was not carried forward`).toBe(value)
      }
      // The ORIGINAL date, not today's: re-stamping would record an attestation that never happened.
      expect(new Date(row.writer_constraints_confirmed_at as string).toISOString())
        .toBe('2026-08-17T00:00:00.000Z')
    })
  })

  it('carries `is_definitive` across, so an onboarded client’s writer reads the new version', async () => {
    await asAdmin(async (db) => {
      const { lensId, versionNumber, actor } = await seedConfirmedMasterLens(db, {
        definitive: true,
        confirmed: true,
      })
      const saved = await save(db, lensId, versionNumber, actor)
      expect(saved.is_definitive).toBe(true)

      // Exactly one definitive version — the partial unique index would reject two, but assert the
      // count anyway so a future body that forgets the demote fails HERE rather than on insert.
      const { rows } = await db.query(
        `SELECT count(*)::int AS n FROM lens_versions WHERE lens_id = $1 AND is_definitive`,
        [lensId],
      )
      expect((rows[0] as { n: number }).n).toBe(1)
    })
  })

  it('ENG-421 U3: promoting the version a save just created leaves all fifteen columns intact', async () => {
    // U3 makes a save on a LIVE workspace promote the saved version before regenerating the
    // rulebook. Promotion is a second SQL function writing the same row moments after the carry
    // ran, so it is exactly the kind of neighbour that can undo a carry without any TypeScript
    // changing — the failure mode KD19 already cost this codebase once, from the other side.
    await asAdmin(async (db) => {
      const { lensId, versionNumber, actor } = await seedConfirmedMasterLens(db, {
        definitive: false,
        confirmed: true,
      })
      // The promotion RPC hard-requires an AM on the workspace.
      await db.query(
        `UPDATE client_workspaces SET am_user_id = $1, lens_id = $2 WHERE created_by = $1`,
        [actor, lensId],
      )
      const saved = await save(db, lensId, versionNumber, actor)
      expect(saved.status).toBe('ok')

      const { rows: promoted } = await db.query<{ status: string }>(
        `SELECT status FROM promote_master_to_definitive($1, $2, $3)`,
        [lensId, saved.version_id, actor],
      )
      expect(promoted[0].status).toBe('ok')

      const { rows } = await db.query(
        `SELECT ${Object.keys(CONFIRMED).join(', ')}, writer_constraints_confirmed_at, writer_target_article_words
           FROM lens_versions WHERE id = $1`,
        [saved.version_id],
      )
      const row = rows[0] as Record<string, unknown>
      for (const [col, value] of Object.entries(CONFIRMED)) {
        expect(row[col], `${col} did not survive promotion`).toBe(value)
      }
      expect(row.writer_target_article_words).toBe(700)
      // The resolver keys on the attestation: a dropped `confirmed_at` reads as "confirmed
      // nothing" and reverts the client to HOUSE_DEFAULT_CONSTRAINTS.
      expect(new Date(row.writer_constraints_confirmed_at as string).toISOString())
        .toBe('2026-08-17T00:00:00.000Z')
    })
  })

  it('an onboarding client’s edit stays a draft — nothing goes live before the AM promotes', async () => {
    await asAdmin(async (db) => {
      const { lensId, versionNumber, actor } = await seedConfirmedMasterLens(db, {
        definitive: false,
        confirmed: true,
      })
      const saved = await save(db, lensId, versionNumber, actor)
      expect(saved.is_definitive).toBe(false)
    })
  })

  it('a client who never confirmed still has no attestation afterwards', async () => {
    // The other half of KD19: carry-forward must not INVENT an agreement. A workspace that
    // confirmed nothing still gets house defaults, which is the correct outcome for them.
    await asAdmin(async (db) => {
      const { lensId, versionNumber, actor } = await seedConfirmedMasterLens(db, {
        definitive: true,
        confirmed: false,
      })
      const saved = await save(db, lensId, versionNumber, actor)
      const { rows } = await db.query(
        `SELECT writer_constraints_confirmed_at, writer_article_min_words, writer_forbid_body_questions
           FROM lens_versions WHERE id = $1`,
        [saved.version_id],
      )
      const row = rows[0] as Record<string, unknown>
      expect(row.writer_constraints_confirmed_at).toBeNull()
      expect(row.writer_article_min_words).toBeNull()
      expect(row.writer_forbid_body_questions).toBeNull()
    })
  })

  it('a stale expected version writes nothing', async () => {
    await asAdmin(async (db) => {
      const { lensId, actor } = await seedConfirmedMasterLens(db, {
        definitive: true,
        confirmed: true,
      })
      const saved = await save(db, lensId, 99, actor)
      expect(saved.status).toBe('stale')
      const { rows } = await db.query(
        `SELECT count(*)::int AS n FROM lens_versions WHERE lens_id = $1`,
        [lensId],
      )
      expect((rows[0] as { n: number }).n).toBe(1)
    })
  })
})
