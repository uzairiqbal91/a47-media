/**
 * The confirmed writer-constraints helpers, against a real Postgres (U2 · R1, R4, R6).
 *
 * ─── Why this file exists alongside the mocked one ───
 *
 * KTD3 leaves the helper's own scoping as the ONLY control on the write path: staff sessions run as
 * `service_role`, so the database guard never fires for our routes. `__tests__/lib/clients/
 * lens-writer-constraints.test.ts` asserts that the helper *applies* those filters; a mock cannot
 * tell you what they SELECT. A `.eq('lens_type', 'master')` that names a column that does not exist,
 * or a filter combination that matches a row it should not, passes every mock ever written.
 *
 * So the helper runs here unmodified, over real rows, through a thin adapter that turns its
 * PostgREST chain into SQL. The adapter is deliberately minimal — `select`/`update`, `eq`, `is`,
 * `maybeSingle` — and it is NOT a Supabase reimplementation. Its job is to make the helper's own
 * filters decide the WHERE clause, so that removing one from the helper changes what the database
 * matches. That property is checked by mutation, not asserted here.
 *
 * ─── R4 is the headline ───
 *
 * "Editing a lens leaves the new version unconfirmed, with the previous version's confirmation still
 * attached to the version it was made against" is a Definition-of-Done line, and it is obtained by
 * NOT writing code — the record lives on the version row, so a new row is born NULL. A claim like
 * that deserves to be shown happening to real rows rather than argued from a schema.
 */
import { describe, it, expect, afterAll } from 'vitest'
import type { PoolClient } from 'pg'
import type { SupabaseClient } from '@supabase/supabase-js'
import { asAdmin, asRole, closePool, seedUser, seedWorkspace } from './db'
import {
  WRITER_CONSTRAINT_SELECT,
  loadConfirmedConstraints,
  recordConfirmedConstraints,
  resolveWriterConstraints,
  type WriterConstraintValues,
} from '@/lib/clients/lens-writer-constraints'

afterAll(closePool)

// ────────────────────────────────────────────────────────────────────────────
// A PostgREST-shaped adapter over one `pg` connection.
//
// Only what the helper calls. Anything else throws rather than returning a plausible-looking empty
// result: a silently-ignored filter is precisely the failure this file is here to rule out, so an
// unsupported operator must be a loud error, never a no-op.
// ────────────────────────────────────────────────────────────────────────────
type Filter = { column: string; op: 'eq' | 'is'; value: unknown }

/**
 * Hand the helper JSON, because that is what it actually receives.
 *
 * `pg` decodes `timestamptz` into a JavaScript `Date`; PostgREST serialises the row and the browser
 * client gets an ISO-8601 STRING. The helper's reader tests `typeof confirmedAt === 'string'`, which
 * is right for production and wrong for a raw `pg` row — so without this the adapter would be less
 * faithful than the thing it stands in for, and the first run failed for exactly that reason.
 *
 * Fixed HERE rather than by widening the reader to accept a `Date`: loosening production code so a
 * harness passes is how a type check stops being a check. (The write's read-back guard is what
 * surfaced it — it threw on the first run instead of quietly returning a half-parsed record.)
 */
function asJson(row: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(row)) as Record<string, unknown>
}

function pgSupabase(db: PoolClient): SupabaseClient {
  return {
    from(table: string) {
      let op: 'select' | 'update' = 'select'
      let columns = '*'
      let payload: Record<string, unknown> = {}
      const filters: Filter[] = []

      const where = (params: unknown[]): string => {
        if (filters.length === 0) return ''
        const parts = filters.map((f) => {
          if (f.op === 'is') {
            if (f.value !== null) throw new Error(`adapter: .is() supports NULL only, got ${f.value}`)
            return `${f.column} IS NULL`
          }
          params.push(f.value)
          return `${f.column} = $${params.length}`
        })
        return ` WHERE ${parts.join(' AND ')}`
      }

      const run = async () => {
        const params: unknown[] = []
        let sql: string
        if (op === 'update') {
          const sets = Object.entries(payload).map(([col, val]) => {
            params.push(val)
            return `${col} = $${params.length}`
          })
          sql = `UPDATE ${table} SET ${sets.join(', ')}${where(params)} RETURNING ${columns}`
        } else {
          sql = `SELECT ${columns} FROM ${table}${where(params)}`
        }
        try {
          const res = await db.query(sql, params)
          if (res.rows.length > 1) {
            // PostgREST's own behaviour for `maybeSingle` on multiple rows. Matching it matters:
            // a helper relying on "at most one" must fail here, not silently take the first.
            return { data: null, error: { message: 'PGRST116: multiple rows returned' } }
          }
          return { data: res.rows[0] ? asJson(res.rows[0]) : null, error: null }
        } catch (err) {
          return { data: null, error: { message: (err as Error).message } }
        }
      }

      const builder: Record<string, unknown> = {
        select: (cols?: string) => {
          columns = cols ?? '*'
          return builder
        },
        update: (next: Record<string, unknown>) => {
          op = 'update'
          payload = next
          return builder
        },
        eq: (column: string, value: unknown) => {
          filters.push({ column, op: 'eq', value })
          return builder
        },
        is: (column: string, value: unknown) => {
          filters.push({ column, op: 'is', value })
          return builder
        },
        maybeSingle: () => run(),
      }
      return builder
    },
  } as unknown as SupabaseClient
}

// ────────────────────────────────────────────────────────────────────────────
// Fixtures
// ────────────────────────────────────────────────────────────────────────────
interface Fixture {
  ownerId: string
  workspaceId: string
  lensId: string
  versionId: string
}

async function seedLens(
  db: PoolClient,
  opts: { lensType?: string; workspaceId?: string; ownerId?: string } = {},
): Promise<Fixture> {
  const ownerId = opts.ownerId ?? (await seedUser(db, { isStaff: true }))
  const workspaceId = opts.workspaceId ?? (await seedWorkspace(db, ownerId))

  const { rows: lens } = await db.query<{ id: string }>(
    `INSERT INTO lenses (publisher_id, name, client_workspace_id, lens_type)
     VALUES ($1, 'Master Lens', $2, $3) RETURNING id`,
    [ownerId, workspaceId, opts.lensType ?? 'master'],
  )
  const { rows: version } = await db.query<{ id: string }>(
    `INSERT INTO lens_versions (lens_id, version_number, json_payload, is_current, lens_type, created_by)
     VALUES ($1, 1, '{"master_lens_md": "# Lens"}'::jsonb, true, $2, $3) RETURNING id`,
    [lens[0].id, opts.lensType ?? 'master', ownerId],
  )

  return { ownerId, workspaceId, lensId: lens[0].id, versionId: version[0].id }
}

const VALUES: WriterConstraintValues = {
  maxSentenceWords: 18,
  maxParagraphSentences: 3,
  maxParagraphWords: 45,
  forbidBodyQuestions: true,
  forbidBodyExclamations: false,
  openingSummaryEnabled: true,
  openingSummaryBulletCount: 3,
  openingSummaryMaxWordsPerBullet: 35,
  researchPosture: 'evergreen',
  articleMinWords: null,
  articleMaxWords: null,
}

/** Are all constraint and attribution columns still NULL? The "nothing was written" assertion. */
async function isUntouched(db: PoolClient, versionId: string): Promise<boolean> {
  const { rows } = await db.query<{ untouched: boolean }>(
    `SELECT (writer_max_sentence_words IS NULL
             AND writer_max_paragraph_sentences IS NULL
             AND writer_max_paragraph_words IS NULL
             AND writer_forbid_body_questions IS NULL
             AND writer_forbid_body_exclamations IS NULL
             AND writer_opening_summary_enabled IS NULL
             AND writer_opening_summary_bullet_count IS NULL
             AND writer_opening_summary_max_words_per_bullet IS NULL
             AND writer_research_posture IS NULL
             AND writer_constraints_confirmed_at IS NULL
             AND writer_constraints_confirmed_by IS NULL
             AND writer_constraints_confirmed_by_name IS NULL) AS untouched
       FROM lens_versions WHERE id = $1`,
    [versionId],
  )
  return rows[0].untouched
}

/**
 * Everything runs inside one `service_role` transaction, rolled back afterwards — the identity the
 * application actually writes as, and the one the database guard exempts.
 */
function inService<T>(fn: (db: PoolClient, sb: SupabaseClient) => Promise<T>): Promise<T> {
  return asRole('service_role', null, (db) => fn(db, pgSupabase(db)))
}

describe('the write persists exactly what was confirmed', () => {
  it('round-trips through the database and reads back version-pinned', async () => {
    const f = await asAdmin(seedLens)

    const { result, stored } = await inService(async (db, sb) => {
      const result = await recordConfirmedConstraints(sb, {
        workspaceId: f.workspaceId,
        lensId: f.lensId,
        versionId: f.versionId,
        values: VALUES,
        confirmedByUserId: f.ownerId,
        confirmedByName: 'Andre',
      })
      // Read the row directly, not through the helper: asserting the helper's output against the
      // helper's own read would prove the two agree, never that either matches the table.
      const { rows } = await db.query(
        `SELECT writer_max_sentence_words AS w, writer_max_paragraph_sentences AS s,
                writer_max_paragraph_words AS p,
                writer_forbid_body_questions AS q, writer_forbid_body_exclamations AS e,
                writer_opening_summary_enabled AS opening_enabled,
                writer_opening_summary_bullet_count AS bullet_count,
                writer_opening_summary_max_words_per_bullet AS bullet_words,
                writer_research_posture AS research_posture,
                writer_constraints_confirmed_by AS "by", writer_constraints_confirmed_by_name AS name,
                writer_constraints_confirmed_at IS NOT NULL AS stamped
           FROM lens_versions WHERE id = $1`,
        [f.versionId],
      )
      return { result, stored: rows[0] }
    })

    expect(result.status).toBe('ok')
    expect(stored).toEqual({
      w: 18,
      s: 3,
      p: 45,
      q: true,
      e: false,
      opening_enabled: true,
      bullet_count: 3,
      bullet_words: 35,
      research_posture: 'evergreen',
      by: f.ownerId,
      name: 'Andre',
      stamped: true,
    })
  })

  it('is read back as confirmed by the read half', async () => {
    const f = await asAdmin(seedLens)

    const read = await inService(async (_db, sb) => {
      await recordConfirmedConstraints(sb, {
        workspaceId: f.workspaceId,
        lensId: f.lensId,
        versionId: f.versionId,
        values: VALUES,
        confirmedByUserId: f.ownerId,
        confirmedByName: 'Andre',
      })
      return loadConfirmedConstraints(sb, f.versionId)
    })

    expect(read.status).toBe('confirmed')
    if (read.status !== 'confirmed') return
    expect(read.constraints.confirmationCoverage).toBe('complete')
    if (read.constraints.confirmationCoverage !== 'complete') return
    expect({
      versionId: read.constraints.versionId,
      versionNumber: read.constraints.versionNumber,
      maxSentenceWords: read.constraints.maxSentenceWords,
      maxParagraphSentences: read.constraints.maxParagraphSentences,
      maxParagraphWords: read.constraints.maxParagraphWords,
      forbidBodyQuestions: read.constraints.forbidBodyQuestions,
      forbidBodyExclamations: read.constraints.forbidBodyExclamations,
      openingSummaryEnabled: read.constraints.openingSummaryEnabled,
      openingSummaryBulletCount: read.constraints.openingSummaryBulletCount,
      openingSummaryMaxWordsPerBullet: read.constraints.openingSummaryMaxWordsPerBullet,
      researchPosture: read.constraints.researchPosture,
    }).toEqual({
      versionId: f.versionId,
      versionNumber: 1,
      maxSentenceWords: 18,
      maxParagraphSentences: 3,
      maxParagraphWords: 45,
      forbidBodyQuestions: true,
      forbidBodyExclamations: false,
      openingSummaryEnabled: true,
      openingSummaryBulletCount: 3,
      openingSummaryMaxWordsPerBullet: 35,
      researchPosture: 'evergreen',
    })
  })

  it('resolves to the confirmed values through the shared select, marked as this publication’s', async () => {
    // The consumers' path: the row is loaded with `WRITER_CONSTRAINT_SELECT` and handed to the
    // resolver, exactly as the pipeline does it.
    const f = await asAdmin(seedLens)

    const resolved = await inService(async (db, sb) => {
      await recordConfirmedConstraints(sb, {
        workspaceId: f.workspaceId,
        lensId: f.lensId,
        versionId: f.versionId,
        values: VALUES,
        confirmedByUserId: f.ownerId,
        confirmedByName: 'Andre',
      })
      const { rows } = await db.query(
        `SELECT ${WRITER_CONSTRAINT_SELECT} FROM lens_versions WHERE id = $1`,
        [f.versionId],
      )
      // `asJson` for the same reason the adapter uses it: this row came from raw `pg`, and the
      // consumers receive PostgREST JSON.
      return resolveWriterConstraints(asJson(rows[0]))
    })

    expect(resolved.provenance).toBe('confirmed')
    expect(resolved.confirmedForVersionId).toBe(f.versionId)
    expect(resolved.constraints.maxSentenceWords).toBe(18)
    expect(resolved.constraints.forbidBodyQuestions).toBe(true)
  })

  it('resolves an unconfirmed real row to house defaults, without throwing', async () => {
    // The select-shape guard must not fire on ordinary data. `WRITER_CONSTRAINT_SELECT` names every
    // column, so the keys are present and null — which is a client nobody confirmed, not a select
    // that forgot.
    const f = await asAdmin(seedLens)

    const resolved = await inService(async (db) => {
      const { rows } = await db.query(
        `SELECT ${WRITER_CONSTRAINT_SELECT} FROM lens_versions WHERE id = $1`,
        [f.versionId],
      )
      return resolveWriterConstraints(asJson(rows[0]))
    })

    expect(resolved.provenance).toBe('house')
    expect(resolved.constraints.maxSentenceWords).toBe(20)
  })
})

describe('the scoping refuses, and refuses by not writing', () => {
  it('refuses a lens belonging to another workspace', async () => {
    const f = await asAdmin(seedLens)
    const stranger = await asAdmin(async (db) => {
      const otherOwner = await seedUser(db, { isStaff: true })
      return seedWorkspace(db, otherOwner)
    })

    const { result, untouched } = await inService(async (db, sb) => {
      const result = await recordConfirmedConstraints(sb, {
        // A staff session is is_staff-WIDE, so naming someone else's workspace is a request the
        // route's own auth cannot refuse. This check is what does.
        workspaceId: stranger,
        lensId: f.lensId,
        versionId: f.versionId,
        values: VALUES,
        confirmedByUserId: f.ownerId,
        confirmedByName: 'Andre',
      })
      return { result, untouched: await isUntouched(db, f.versionId) }
    })

    expect(result.status).toBe('lens_workspace_mismatch')
    expect(untouched).toBe(true)
  })

  it('refuses a lens whose type is not master', async () => {
    const f = await asAdmin((db) => seedLens(db, { lensType: 'qa' }))

    const { result, untouched } = await inService(async (db, sb) => {
      const result = await recordConfirmedConstraints(sb, {
        workspaceId: f.workspaceId,
        lensId: f.lensId,
        versionId: f.versionId,
        values: VALUES,
        confirmedByUserId: f.ownerId,
        confirmedByName: 'Andre',
      })
      return { result, untouched: await isUntouched(db, f.versionId) }
    })

    expect(result.status).toBe('lens_workspace_mismatch')
    expect(untouched).toBe(true)
  })

  /**
   * The two re-pins on the UPDATE get one fixture EACH, and the split is not cosmetic.
   *
   * The first version of this block used a single fixture — a `sample` version on a sibling lens —
   * and BOTH mutations survived it: `lens_id` alone refuses that row (wrong lens), and `lens_type`
   * alone refuses it too (wrong type). A fixture that trips some other refusal first passes whether
   * or not the branch under test works, which is the rule this plan's Verification Contract states
   * outright. Each fixture below satisfies every predicate except the one it is aimed at, so
   * deleting that `.eq()` from the helper turns it red — checked by mutation, both directions.
   */
  it('refuses a MASTER version on a different lens — isolating the lens_id re-pin', async () => {
    // Master-typed and current, in another workspace: `.eq('lens_type', 'master')` is SATISFIED, so
    // the only thing standing between this call and a cross-tenant write is `.eq('lens_id', …)`.
    // The lens check passes because the lens NAMED in the params really is this workspace's master;
    // it says nothing about where the version id came from.
    const f = await asAdmin(async (db) => {
      const ours = await seedLens(db)
      const victim = await seedLens(db)
      return { ours, victim }
    })

    const { result, untouched } = await inService(async (db, sb) => {
      const result = await recordConfirmedConstraints(sb, {
        workspaceId: f.ours.workspaceId,
        lensId: f.ours.lensId,
        versionId: f.victim.versionId,
        values: VALUES,
        confirmedByUserId: f.ours.ownerId,
        confirmedByName: 'Andre',
      })
      return { result, untouched: await isUntouched(db, f.victim.versionId) }
    })

    expect(result.status).toBe('not_found')
    expect(untouched).toBe(true)
  })

  it('refuses a non-master version on the RIGHT lens — isolating the lens_type re-pin', async () => {
    // `lens_versions.lens_type` is per ROW, and `is_current` is scoped per (lens_id, lens_type), so
    // one lens legitimately carries sample, qa and master versions. This row's `lens_id` matches,
    // so `.eq('lens_id', …)` is SATISFIED and only `.eq('lens_type', 'master')` refuses it.
    //
    // It matters beyond tidiness: a confirmation written onto a qa version is invisible to every
    // consumer — they resolve from the master version — so it would read as a silent no-op that
    // told the operator their values were saved.
    const f = await asAdmin(async (db) => {
      const master = await seedLens(db)
      const { rows } = await db.query<{ id: string }>(
        // `version_number` is UNIQUE per lens (`lens_versions_lens_id_version_number_key`) — it is
        // not scoped by type the way `is_current` is — so the qa row takes 2, not another 1.
        `INSERT INTO lens_versions (lens_id, version_number, is_current, lens_type, created_by)
         VALUES ($1, 2, true, 'qa', $2) RETURNING id`,
        [master.lensId, master.ownerId],
      )
      return { master, qaVersionId: rows[0].id }
    })

    const { result, untouched } = await inService(async (db, sb) => {
      const result = await recordConfirmedConstraints(sb, {
        workspaceId: f.master.workspaceId,
        lensId: f.master.lensId,
        versionId: f.qaVersionId,
        values: VALUES,
        confirmedByUserId: f.master.ownerId,
        confirmedByName: 'Andre',
      })
      return { result, untouched: await isUntouched(db, f.qaVersionId) }
    })

    expect(result.status).toBe('not_found')
    expect(untouched).toBe(true)
  })
})

describe('R4 — a confirmation stays attached to the prose it was confirmed against', () => {
  it('leaves a newly generated version unconfirmed while the old one keeps its record', async () => {
    // The Definition-of-Done line, shown happening. `master-lens-saver` carries forward only
    // `is_definitive` when it inserts a new version, so this is R4 obtained by writing no code —
    // and that is exactly the kind of claim worth checking against real rows rather than arguing
    // from a schema.
    const f = await asAdmin(seedLens)

    const outcome = await inService(async (db, sb) => {
      await recordConfirmedConstraints(sb, {
        workspaceId: f.workspaceId,
        lensId: f.lensId,
        versionId: f.versionId,
        values: VALUES,
        confirmedByUserId: f.ownerId,
        confirmedByName: 'Andre',
      })

      // The edit: demote the current row and insert v2, the statement sequence `saveMasterLens`
      // issues. Nothing here mentions the constraint columns, which is the point.
      await db.query(`UPDATE lens_versions SET is_current = false WHERE id = $1`, [f.versionId])
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO lens_versions (lens_id, version_number, json_payload, is_current, lens_type, created_by)
         VALUES ($1, 2, '{"master_lens_md": "# Edited"}'::jsonb, true, 'master', $2) RETURNING id`,
        [f.lensId, f.ownerId],
      )

      return {
        v1: await loadConfirmedConstraints(sb, f.versionId),
        v2: await loadConfirmedConstraints(sb, rows[0].id),
      }
    })

    expect(outcome.v2.status).toBe('unconfirmed')
    expect(outcome.v1.status).toBe('confirmed')
  })

  it('a confirmation on a sibling version does not answer for THIS version (KTD5)', async () => {
    // "Confirmed values exist for a version of this lens" must not clear a question about *this*
    // version. A read keyed on `lens_id` — the shape the sibling client-confirmation reader uses,
    // for its own good reasons — would return the v1 record here and present it as v2's.
    const f = await asAdmin(seedLens)

    const outcome = await inService(async (db, sb) => {
      await recordConfirmedConstraints(sb, {
        workspaceId: f.workspaceId,
        lensId: f.lensId,
        versionId: f.versionId,
        values: VALUES,
        confirmedByUserId: f.ownerId,
        confirmedByName: 'Andre',
      })
      await db.query(`UPDATE lens_versions SET is_current = false WHERE id = $1`, [f.versionId])
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO lens_versions (lens_id, version_number, is_current, lens_type, created_by)
         VALUES ($1, 2, true, 'master', $2) RETURNING id`,
        [f.lensId, f.ownerId],
      )
      const { rows: fresh } = await db.query(
        `SELECT ${WRITER_CONSTRAINT_SELECT} FROM lens_versions WHERE id = $1`,
        [rows[0].id],
      )
      return {
        read: await loadConfirmedConstraints(sb, rows[0].id),
        resolved: resolveWriterConstraints(asJson(fresh[0])),
      }
    })

    expect(outcome.read.status).toBe('unconfirmed')
    // And the consumer side agrees: the current version's prompt gets house defaults, not the
    // limits a person confirmed against prose that has since been rewritten.
    expect(outcome.resolved.provenance).toBe('house')
  })
})
