/**
 * U1 — the definitive flag, and the three columns the unlock gate reads with it.
 *
 * ─── Why this file runs against a real Postgres ───
 *
 * After KD11 the workspace unlock gate certifies that a Definitive master lens EXISTS for a
 * workspace, not that a human read it. The database guard (R16, R30) and the workspace-scoped
 * predicate (R17) are therefore the only controls left on the gate. A mocked `.rpc()` or a
 * `vi.fn()` chain returns whatever the test author wrote down; it cannot tell you whether the
 * trigger fires, whether the index rejects, or whether a `REVOKE` actually revoked. This
 * repository has a two-month-old scar from exactly that (`promote-master-definitive.test.ts`
 * header). So: real rows, real roles, real refusals.
 *
 * ─── The false negative this file is built to avoid ───
 *
 * `SET LOCAL ROLE authenticated` re-enables RLS, and a BEFORE trigger never fires on a row RLS
 * filtered out. A probe that forges a write against a row it cannot see reports a *working*
 * guard as broken and — worse — reports a MISSING guard as working, because zero rows updated
 * looks like nothing happened. Every refusal assertion below therefore pairs with a
 * reachability assertion: the same actor, on the same row, writing an UNGUARDED column, must
 * get `rowCount === 1`. If that pair ever inverts, the probe is lying and says so.
 * See docs/solutions/database-issues/supabase-before-update-guard-verification-set-role-false-negative.md.
 *
 * ─── Where the plan's test scenarios landed ───
 *
 * U1's scenario list asks for "the service identity's carry-forward insert succeeds while a
 * prior version of the same lens is still Definitive — the case a real save always presents",
 * AND for "a second version of the same lens cannot be set definitive once the index exists".
 * Those two cannot both be literally true: the partial unique index is precisely what makes
 * two simultaneously-Definitive rows impossible. The first scenario describes the save as it
 * behaved BEFORE KTD5 — which is why KTD5 reorders the saver to demote before it inserts.
 * Both intents are kept, split across `demote-then-insert is what a real save now does` (the
 * new order succeeds and leaves exactly one Definitive row) and `the OLD insert-then-demote
 * order is rejected by the index` — the latter being the proof that the reorder in
 * `master-lens-saver.ts` is load-bearing rather than cosmetic.
 */
import { describe, it, expect, afterAll } from 'vitest'
import type { PoolClient } from 'pg'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { asAdmin, asRole, closePool, pgErrorCode, seedUser, seedWorkspace } from './db'

afterAll(closePool)

const GUARD_FNS = [
  'public.lens_versions_block_client_definitive_writes()',
  'public.lenses_block_client_gate_writes()',
] as const

const MIGRATION = join(
  process.cwd(),
  'supabase/migrations/20260805_lens_definitive_guard_and_uniqueness.sql',
)

/**
 * Pull a statement block out of the shipped migration by its marker comments.
 *
 * The remediation test below has to run the dedupe for real, and a hand-copied duplicate of it
 * in this file would drift from the migration the day someone edits one and not the other —
 * leaving a green test for SQL that no longer ships. Reading the file binds the two together.
 */
function migrationBlock(marker: string): string {
  const sql = readFileSync(MIGRATION, 'utf8')
  const open = `-- ══ ${marker} ══`
  const close = `-- ══ /${marker} ══`
  const start = sql.indexOf(open)
  const end = sql.indexOf(close)
  if (start === -1 || end === -1) {
    throw new Error(
      `Migration is missing the ${marker} markers this test extracts. Do not delete them: ` +
        `they are what keeps the remediation assertion bound to the SQL that actually ships.`,
    )
  }
  return sql.slice(start + open.length, end).trim()
}

interface LensFixture {
  ownerId: string
  workspaceId: string
  lensId: string
  versionId: string
}

/** A master lens scoped to a workspace the owner created — the shape the gate will read. */
async function seedMasterLens(
  db: PoolClient,
  opts: { definitive?: boolean; isStaff?: boolean } = {},
): Promise<LensFixture> {
  const ownerId = await seedUser(db, { isStaff: opts.isStaff ?? true })
  const workspaceId = await seedWorkspace(db, ownerId)
  await db.query(`UPDATE client_workspaces SET am_user_id = $1 WHERE id = $2`, [
    ownerId,
    workspaceId,
  ])

  const { rows: lens } = await db.query<{ id: string }>(
    `INSERT INTO lenses (publisher_id, name, client_workspace_id, lens_type)
     VALUES ($1, 'Master Lens', $2, 'master') RETURNING id`,
    [ownerId, workspaceId],
  )
  const { rows: version } = await db.query<{ id: string }>(
    `INSERT INTO lens_versions (lens_id, version_number, json_payload, is_current, is_definitive, lens_type, created_by)
     VALUES ($1, 1, '{"master_lens_md": "# Lens"}'::jsonb, true, $2, 'master', $3) RETURNING id`,
    [lens[0].id, opts.definitive ?? false, ownerId],
  )

  return { ownerId, workspaceId, lensId: lens[0].id, versionId: version[0].id }
}

/**
 * A legacy operator lens — `client_workspace_id` and `lens_type` both NULL — carrying a
 * Definitive `qa` version. Production holds 50 of these (created 2026-01-28 … 2026-06-30,
 * before the Clients pipeline), every one owned by an ordinary publisher who can reach it
 * through `lenses_update_own` / `lens_versions_update_own`. They are the raw material for the
 * R30 attack: retype the version, rescope the lens, and a workspace unlocks on a lens nobody
 * ever promoted.
 */
async function seedLegacyDefinitiveLens(db: PoolClient): Promise<LensFixture> {
  const ownerId = await seedUser(db, { isStaff: false })
  const workspaceId = await seedWorkspace(db, ownerId)

  const { rows: lens } = await db.query<{ id: string }>(
    `INSERT INTO lenses (publisher_id, name) VALUES ($1, 'Legacy Lens') RETURNING id`,
    [ownerId],
  )
  const { rows: version } = await db.query<{ id: string }>(
    `INSERT INTO lens_versions (lens_id, version_number, is_current, is_definitive, lens_type, created_by)
     VALUES ($1, 1, true, true, 'qa', $2) RETURNING id`,
    [lens[0].id, ownerId],
  )

  return { ownerId, workspaceId, lensId: lens[0].id, versionId: version[0].id }
}

interface Attempt {
  /** SQLSTATE of the refusal, or undefined if the write was allowed through. */
  code: string | undefined
  /** Rows the forged write touched. 0 with no error means RLS ate it — see the header. */
  rowCount: number
  /** Rows an UNGUARDED write by the same actor on the same row touched. Must be 1. */
  reachable: number
}

/**
 * Run a forged write as a token-bearing owner, and prove in the same breath that the actor
 * could actually reach the row. `reachable` is the anti-false-negative half.
 */
async function forge(
  ownerId: string,
  forgedSql: string,
  forgedParams: unknown[],
  reachabilitySql: string,
  reachabilityParams: unknown[],
): Promise<Attempt> {
  return asRole('authenticated', ownerId, async (db) => {
    const probe = await db.query(reachabilitySql, reachabilityParams)
    const reachable = probe.rowCount ?? 0
    try {
      const res = await db.query(forgedSql, forgedParams)
      return { code: undefined, rowCount: res.rowCount ?? 0, reachable }
    } catch (err) {
      return { code: pgErrorCode(err), rowCount: 0, reachable }
    }
  })
}

describe('R16 — the definitive flag is not writable by a token-bearing caller', () => {
  it('refuses an owner flipping is_definitive true on UPDATE (AE5)', async () => {
    const f = await asAdmin((db) => seedMasterLens(db, { definitive: false }))

    const attempt = await forge(
      f.ownerId,
      `UPDATE lens_versions SET is_definitive = true WHERE id = $1`,
      [f.versionId],
      // Unguarded column, same row, same actor: json_payload. If this is 0, the actor never
      // reached the row and the refusal assertion below would be meaningless.
      `UPDATE lens_versions SET json_payload = '{"master_lens_md": "# Edited"}'::jsonb WHERE id = $1`,
      [f.versionId],
    )

    expect(attempt.reachable).toBe(1)
    expect(attempt.code).toBe('42501')
  })

  it('refuses an owner INSERTing a row born Definitive', async () => {
    const f = await asAdmin((db) => seedMasterLens(db, { definitive: false }))

    const attempt = await forge(
      f.ownerId,
      `INSERT INTO lens_versions (lens_id, version_number, is_current, is_definitive, lens_type)
       VALUES ($1, 99, false, true, 'master')`,
      [f.lensId],
      // The INSERT arm's reachability probe is an insert the guard must NOT block: same
      // table, same lens, flag false. If THIS is refused the guard has become a blanket
      // write block and the refusal above proves nothing about is_definitive.
      `INSERT INTO lens_versions (lens_id, version_number, is_current, is_definitive, lens_type)
       VALUES ($1, 98, false, false, 'master')`,
      [f.lensId],
    )

    expect(attempt.reachable).toBe(1)
    expect(attempt.code).toBe('42501')
  })

  it('leaves an unguarded column writable — the guard is not a blanket block', async () => {
    const f = await asAdmin((db) => seedMasterLens(db, { definitive: true }))

    const res = await asRole('authenticated', f.ownerId, (db) =>
      db.query(`UPDATE lens_versions SET json_payload = '{"x": 1}'::jsonb WHERE id = $1`, [
        f.versionId,
      ]),
    )

    expect(res.rowCount).toBe(1)
  })
})

describe('R16 — the four legitimate service-identity writes still succeed', () => {
  it('admits the always-false insert (insertLensVersion)', async () => {
    const f = await asAdmin((db) => seedMasterLens(db))

    const res = await asRole('service_role', null, (db) =>
      db.query(
        `INSERT INTO lens_versions (lens_id, version_number, is_current, is_definitive, lens_type)
         VALUES ($1, 2, true, false, 'master')`,
        [f.lensId],
      ),
    )

    expect(res.rowCount).toBe(1)
  })

  it('admits the carry-forward insert that preserves Definitive across an edit', async () => {
    // The trigger's service arm, isolated from the index: the prior Definitive row has already
    // been demoted, which is the order KTD5 puts the saver in.
    const f = await asAdmin((db) => seedMasterLens(db, { definitive: true }))

    const res = await asRole('service_role', null, async (db) => {
      await db.query(`UPDATE lens_versions SET is_definitive = false WHERE lens_id = $1`, [
        f.lensId,
      ])
      return db.query(
        `INSERT INTO lens_versions (lens_id, version_number, is_current, is_definitive, lens_type)
         VALUES ($1, 2, true, true, 'master')`,
        [f.lensId],
      )
    })

    expect(res.rowCount).toBe(1)
  })

  it('admits the sibling-demote update', async () => {
    const f = await asAdmin((db) => seedMasterLens(db, { definitive: true }))

    const res = await asRole('service_role', null, (db) =>
      db.query(`UPDATE lens_versions SET is_definitive = false WHERE id = $1`, [f.versionId]),
    )

    expect(res.rowCount).toBe(1)
  })

  it('admits the promotion routine, and leaves its target Definitive', async () => {
    // `promote_master_to_definitive` is SECURITY DEFINER, which changes the USER but not
    // `auth.role()` — that reads request.jwt.claims, which the caller owns. So the trigger
    // fires inside the function body with the caller's role, and a promotion issued by a
    // service client takes the exempt arm. This test is the one that would go red if the
    // guard were written against `current_user` instead.
    const promoted = await asAdmin(async (db) => {
      const f = await seedMasterLens(db, { definitive: false })
      return { f }
    }).then(({ f }) =>
      asRole('service_role', null, async (db) => {
        const { rows } = await db.query<{ status: string }>(
          `SELECT status FROM promote_master_to_definitive($1, $2, $3)`,
          [f.lensId, f.versionId, f.ownerId],
        )
        const { rows: after } = await db.query<{ is_definitive: boolean }>(
          `SELECT is_definitive FROM lens_versions WHERE id = $1`,
          [f.versionId],
        )
        return { status: rows[0].status, isDefinitive: after[0].is_definitive }
      }),
    )

    expect(promoted.status).toBe('ok')
    expect(promoted.isDefinitive).toBe(true)
  })

  it('admits a claim-less ops session, so hand-run migrations keep working', async () => {
    // auth.role() IS NULL is the escape hatch every guard in this repo carries. Without it the
    // migration that creates the trigger could not run its own remediation UPDATE.
    const res = await asAdmin(async (db) => {
      const f = await seedMasterLens(db, { definitive: false })
      return db.query(`UPDATE lens_versions SET is_definitive = true WHERE id = $1`, [f.versionId])
    })

    expect(res.rowCount).toBe(1)
  })
})

describe('R30 — the gate cannot be satisfied by retyping or rescoping', () => {
  it('refuses an owner retyping a Definitive version to master', async () => {
    const f = await asAdmin((db) => seedLegacyDefinitiveLens(db))

    const attempt = await forge(
      f.ownerId,
      `UPDATE lens_versions SET lens_type = 'master' WHERE id = $1`,
      [f.versionId],
      `UPDATE lens_versions SET json_payload = '{"x": 1}'::jsonb WHERE id = $1`,
      [f.versionId],
    )

    expect(attempt.reachable).toBe(1)
    expect(attempt.code).toBe('42501')
  })

  it('refuses an owner rescoping a lens into a workspace', async () => {
    const f = await asAdmin((db) => seedLegacyDefinitiveLens(db))

    const attempt = await forge(
      f.ownerId,
      `UPDATE lenses SET client_workspace_id = $1 WHERE id = $2`,
      [f.workspaceId, f.lensId],
      `UPDATE lenses SET name = 'renamed' WHERE id = $1`,
      [f.lensId],
    )

    expect(attempt.reachable).toBe(1)
    expect(attempt.code).toBe('42501')
  })

  it('refuses an owner retyping a lens row to master', async () => {
    const f = await asAdmin((db) => seedLegacyDefinitiveLens(db))

    const attempt = await forge(
      f.ownerId,
      `UPDATE lenses SET lens_type = 'master' WHERE id = $1`,
      [f.lensId],
      `UPDATE lenses SET name = 'renamed' WHERE id = $1`,
      [f.lensId],
    )

    expect(attempt.reachable).toBe(1)
    expect(attempt.code).toBe('42501')
  })

  it('refuses an owner re-parenting a Definitive version onto another lens they own', async () => {
    // The same rescope one table over: move the Definitive row itself rather than the lens
    // under it. Nothing in the application ever rewrites `lens_id` — the three insert sites
    // and every update site leave it alone — so closing it costs nothing and it is the one
    // variant that survives pinning `lens_type` on both tables.
    //
    // The DESTINATION lens must belong to the SAME owner. Re-parenting onto a stranger's lens
    // is already refused by `lens_versions_update_own`'s WITH CHECK, with the same SQLSTATE
    // (42501) the guard raises — so that version of this test passes identically with and
    // without U1 and proves nothing. Both lenses owned by the actor is the case only the
    // guard can refuse.
    const f = await asAdmin(async (db) => {
      const victim = await seedLegacyDefinitiveLens(db)
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO lenses (publisher_id, name, client_workspace_id, lens_type)
         VALUES ($1, 'Own Master Lens', $2, 'master') RETURNING id`,
        [victim.ownerId, victim.workspaceId],
      )
      return { ...victim, destinationLensId: rows[0].id }
    })

    const attempt = await forge(
      f.ownerId,
      `UPDATE lens_versions SET lens_id = $1 WHERE id = $2`,
      [f.destinationLensId, f.versionId],
      `UPDATE lens_versions SET json_payload = '{"x": 1}'::jsonb WHERE id = $1`,
      [f.versionId],
    )

    expect(attempt.reachable).toBe(1)
    expect(attempt.rowCount).toBe(0)
    expect(attempt.code).toBe('42501')
  })

  it('refuses a signup INSERTing a lens that squats another workspace master slot', async () => {
    // The INSERT arm, and the one arm of either trigger that had no behavioural test — only the
    // `pg_trigger` registration assertion, which proves the trigger is ATTACHED to INSERT, not
    // that it REFUSES anything. A silently weakened INSERT branch would have kept this file green.
    //
    // This is the hole the migration header calls the cross-tenant squat: `lenses_insert_own`'s
    // WITH CHECK pins `publisher_id` and says nothing about which workspace the row points at,
    // while `idx_lenses_workspace_type_unique` is UNIQUE on (client_workspace_id, lens_type) —
    // the exact key `upsertLensForType` get-or-creates on. So before U1 any signed-in user could
    // permanently occupy a stranger's master slot, and that client's next Master Lens generation
    // would write their brand voice into a row owned by the squatter.
    //
    // The victim workspace belongs to a DIFFERENT owner, which is the whole point: an attacker
    // pointing at their own workspace proves nothing about tenancy.
    const f = await asAdmin(async (db) => {
      const victimOwnerId = await seedUser(db, { isStaff: false })
      const victimWorkspaceId = await seedWorkspace(db, victimOwnerId)
      const attackerId = await seedUser(db, { isStaff: false })
      return { attackerId, victimWorkspaceId }
    })

    const attempt = await forge(
      f.attackerId,
      `INSERT INTO lenses (publisher_id, name, client_workspace_id, lens_type)
       VALUES ($1, 'Squat', $2, 'master')`,
      [f.attackerId, f.victimWorkspaceId],
      // Reachability: the SAME actor inserting a legacy-shaped lens (both guarded columns NULL)
      // must still succeed. Without this half a guard that refused every INSERT — or an RLS policy
      // that silently ate the write — would read identically to a correctly targeted guard.
      `INSERT INTO lenses (publisher_id, name) VALUES ($1, 'Legitimate')`,
      [f.attackerId],
    )

    expect(attempt.reachable).toBe(1)
    expect(attempt.rowCount).toBe(0)
    expect(attempt.code).toBe('42501')
  })

  it('refuses an owner INSERTing a lens typed master even in their own workspace', async () => {
    // The `OR` half of the same predicate. Squatting is refused by `client_workspace_id`; this
    // pins that `lens_type` alone is equally refused, so the arm cannot be satisfied by setting
    // only one of the two columns.
    const f = await asAdmin(async (db) => {
      const ownerId = await seedUser(db, { isStaff: false })
      const workspaceId = await seedWorkspace(db, ownerId)
      return { ownerId, workspaceId }
    })

    const attempt = await forge(
      f.ownerId,
      `INSERT INTO lenses (publisher_id, name, lens_type) VALUES ($1, 'Typed', 'master')`,
      [f.ownerId],
      `INSERT INTO lenses (publisher_id, name) VALUES ($1, 'Legitimate')`,
      [f.ownerId],
    )

    expect(attempt.reachable).toBe(1)
    expect(attempt.rowCount).toBe(0)
    expect(attempt.code).toBe('42501')
  })

  it('leaves the service identity free to INSERT a scoped master lens, so upsertLensForType still runs', async () => {
    // Every `lenses` INSERT in the application runs through `upsertLensForType` on a service
    // client. If the INSERT arm caught that too, Master Lens generation would 500 for every
    // client workspace — so this is the reachability half of the two refusals above, at the
    // identity that actually matters.
    const f = await asAdmin(async (db) => {
      const ownerId = await seedUser(db, { isStaff: true })
      const workspaceId = await seedWorkspace(db, ownerId)
      return { ownerId, workspaceId }
    })

    const res = await asRole('service_role', null, (db) =>
      db.query(
        `INSERT INTO lenses (publisher_id, name, client_workspace_id, lens_type)
         VALUES ($1, 'Real Master Lens', $2, 'master')`,
        [f.ownerId, f.workspaceId],
      ),
    )

    expect(res.rowCount).toBe(1)
  })

  it('leaves the service identity free to rescope, so workspace-migration still runs', async () => {
    // `migratePublisherToWorkspaces` moves legacy lenses NULL → workspace through a service
    // client. If the guard blocked that, the migration route would 500 on every legacy account.
    const f = await asAdmin((db) => seedLegacyDefinitiveLens(db))

    const res = await asRole('service_role', null, (db) =>
      db.query(`UPDATE lenses SET client_workspace_id = $1 WHERE id = $2`, [
        f.workspaceId,
        f.lensId,
      ]),
    )

    expect(res.rowCount).toBe(1)
  })
})

describe('R22 — one Definitive per lens is a database fact', () => {
  it('rejects a second Definitive version once the index exists', async () => {
    const f = await asAdmin((db) => seedMasterLens(db, { definitive: true }))

    const err = await asRole('service_role', null, async (db) => {
      try {
        await db.query(
          `INSERT INTO lens_versions (lens_id, version_number, is_current, is_definitive, lens_type)
           VALUES ($1, 2, true, true, 'master')`,
          [f.lensId],
        )
        return undefined
      } catch (e) {
        return pgErrorCode(e)
      }
    })

    expect(err).toBe('23505')
  })

  it('demote-then-insert is what a real save now does, and it leaves exactly one Definitive', async () => {
    // KTD5's ordering, replayed as the statement sequence `saveMasterLens` issues.
    const state = await asAdmin(async (db) => {
      const f = await seedMasterLens(db, { definitive: true })
      return f
    }).then((f) =>
      asRole('service_role', null, async (db) => {
        await db.query(
          `UPDATE lens_versions SET is_current = false
             WHERE lens_id = $1 AND is_current = true AND version_number = 1`,
          [f.lensId],
        )
        await db.query(
          `UPDATE lens_versions SET is_definitive = false
             WHERE lens_id = $1 AND is_definitive = true`,
          [f.lensId],
        )
        await db.query(
          `INSERT INTO lens_versions (lens_id, version_number, is_current, is_definitive, lens_type)
           VALUES ($1, 2, true, true, 'master')`,
          [f.lensId],
        )
        const { rows } = await db.query<{ n: string }>(
          `SELECT count(*) AS n FROM lens_versions WHERE lens_id = $1 AND is_definitive`,
          [f.lensId],
        )
        return Number(rows[0].n)
      }),
    )

    expect(state).toBe(1)
  })

  it('rejects the OLD insert-then-demote order, which is why the saver was reordered', async () => {
    // The regression detector for KTD5. If someone restores the pre-U1 ordering in
    // `master-lens-saver.ts`, every save of a Definitive lens 500s — this is that failure,
    // reproduced at the statement level so the cause is named rather than rediscovered.
    const err = await asAdmin((db) => seedMasterLens(db, { definitive: true })).then((f) =>
      asRole('service_role', null, async (db) => {
        await db.query(
          `UPDATE lens_versions SET is_current = false WHERE lens_id = $1 AND is_current = true`,
          [f.lensId],
        )
        try {
          await db.query(
            `INSERT INTO lens_versions (lens_id, version_number, is_current, is_definitive, lens_type)
             VALUES ($1, 2, true, true, 'master')`,
            [f.lensId],
          )
          return undefined
        } catch (e) {
          return pgErrorCode(e)
        }
      }),
    )

    expect(err).toBe('23505')
  })

  it('remediates a lens carrying two Definitive rows rather than failing the migration', async () => {
    // Production was clean when U1 was written (65 lenses, one Definitive each, none across
    // types — probed 2026-08-05), so the remediation has nothing to do there. It still has to
    // be correct: the migration replays into this harness and into CI's fresh-replay job, and
    // it is the statement standing between a dirty environment and a failed index build.
    //
    // The index is dropped so the duplicate can be seeded at all, then rebuilt after the
    // remediation — which is also the assertion that the remediation left the data indexable.
    // Index DDL is transactional in Postgres, so the rollback puts it all back.
    const outcome = await asAdmin(async (db) => {
      await db.query('BEGIN')
      try {
        const f = await seedMasterLens(db, { definitive: true })
        await db.query('DROP INDEX IF EXISTS lens_versions_one_definitive_per_lens')
        await db.query(
          `INSERT INTO lens_versions (lens_id, version_number, is_current, is_definitive, lens_type)
           VALUES ($1, 2, true, true, 'master')`,
          [f.lensId],
        )

        await db.query(migrationBlock('REMEDIATE'))
        await db.query(migrationBlock('INDEX'))

        const { rows } = await db.query<{ n: string; kept: number }>(
          `SELECT count(*) AS n, max(version_number) AS kept
             FROM lens_versions WHERE lens_id = $1 AND is_definitive`,
          [f.lensId],
        )
        return { survivors: Number(rows[0].n), kept: rows[0].kept }
      } finally {
        await db.query('ROLLBACK').catch(() => {})
      }
    })

    expect(outcome.survivors).toBe(1)
    // The current version wins — demoting it and keeping the superseded draft would strip
    // Definitive from the lens the workspace is actually running on.
    expect(outcome.kept).toBe(2)
  })
})

describe('the guard functions carry their revoke footer', () => {
  it('is un-executable as anon and authenticated, and executable as service_role', async () => {
    // `rls-smoke.test.ts` has a standing audit that every SECURITY DEFINER function in public
    // is un-executable as anon/authenticated. This is the same assertion, named, so a failure
    // points at U1 rather than at a repo-wide list.
    const grants = await asAdmin(async (db) => {
      const { rows } = await db.query<{ fn: string; anon: boolean; auth: boolean; svc: boolean }>(
        `SELECT fn,
                has_function_privilege('anon', fn, 'EXECUTE') AS anon,
                has_function_privilege('authenticated', fn, 'EXECUTE') AS auth,
                has_function_privilege('service_role', fn, 'EXECUTE') AS svc
           FROM unnest($1::text[]) AS fn`,
        [GUARD_FNS as unknown as string[]],
      )
      return rows
    })

    expect(grants).toHaveLength(GUARD_FNS.length)
    for (const g of grants) {
      expect({ fn: g.fn, anon: g.anon, auth: g.auth, svc: g.svc }).toEqual({
        fn: g.fn,
        anon: false,
        auth: false,
        svc: true,
      })
    }
  })

  it('attaches both triggers for INSERT and UPDATE, not UPDATE alone', async () => {
    // The publishers guard shipped BEFORE UPDATE only and left a DELETE+INSERT self-promotion
    // path open for months. tgtype bit 2 = BEFORE ROW, 4 = INSERT, 16 = UPDATE.
    const triggers = await asAdmin(async (db) => {
      const { rows } = await db.query<{ tgname: string; ins: boolean; upd: boolean }>(
        `SELECT tgname, (tgtype & 4) <> 0 AS ins, (tgtype & 16) <> 0 AS upd
           FROM pg_trigger
          WHERE tgrelid IN ('public.lens_versions'::regclass, 'public.lenses'::regclass)
            AND NOT tgisinternal
          ORDER BY tgname`,
      )
      return rows
    })

    // Sorted in JS, not by the database: `ORDER BY` here is collation-dependent (the underscore
    // in `lens_versions_…` sorts either side of the `e` in `lenses_…` depending on the locale),
    // and a test that fails on the server's collation teaches nothing about triggers.
    expect(triggers.map((t) => t.tgname).sort()).toEqual([
      'lens_versions_block_client_definitive_writes_trg',
      'lenses_block_client_gate_writes_trg',
    ])
    for (const t of triggers) {
      expect({ tgname: t.tgname, ins: t.ins, upd: t.upd }).toEqual({
        tgname: t.tgname,
        ins: true,
        upd: true,
      })
    }
  })
})

/**
 * R35 — the client-confirmation columns, against a real database.
 *
 * ─── Why these exist, and what they replace ───
 *
 * `20260806_lens_client_confirmation_columns.sql` extends this same guard to five new columns, and
 * the only checks on those arms were regexes over the .sql FILE. Review proved that insufficient by
 * mutation: relocating either new arm to dead code after `RETURN NEW;` left every file-scanning
 * assertion green. A text match cannot tell a guarded column from a commented-out one, and it
 * cannot tell the checked-in file from what is actually deployed.
 *
 * So the arms get the same treatment U1's did: real rows, a real `authenticated` role, real
 * refusals — each paired with the reachability probe the file header explains, because a refusal
 * assertion against a row RLS hid would pass for a guard that does not exist.
 *
 * These run against the scratch database built from `supabase/baseline/` plus every file in
 * `supabase/migrations/`, so the R35 migration is exercised here exactly as CI's fresh-replay job
 * applies it.
 */
describe('R35 — the client-confirmation columns are server-managed', () => {
  const CONFIRMATION_COLUMNS = [
    'client_confirmed_at',
    'client_confirmed_by_name',
    'client_confirmation_recorded_by',
    'client_confirmation_recorded_by_name',
    'client_confirmation_note',
  ] as const

  /** A DIFFERENT non-null literal, for the value -> value tampering probe. */
  const TAMPERED: Record<string, string> = {
    client_confirmed_at: `now() + interval '1 day'`,
    client_confirmed_by_name: `'The CEO of ClientCo'`,
    client_confirmation_recorded_by: `gen_random_uuid()`,
    client_confirmation_recorded_by_name: `'Someone Else Entirely'`,
    client_confirmation_note: `'tampered note'`,
  }

  /** A literal the column will accept, per its type. */
  const VALUE: Record<string, string> = {
    client_confirmed_at: `now()`,
    client_confirmed_by_name: `'Forged Client Contact'`,
    client_confirmation_recorded_by: `gen_random_uuid()`,
    client_confirmation_recorded_by_name: `'Forged Recorder'`,
    client_confirmation_note: `'forged note'`,
  }

  for (const col of CONFIRMATION_COLUMNS) {
    it(`refuses an owner WRITING ${col} on UPDATE — forgery`, async () => {
      const f = await asAdmin((db) => seedMasterLens(db))

      const attempt = await forge(
        f.ownerId,
        `UPDATE lens_versions SET ${col} = ${VALUE[col]} WHERE id = $1`,
        [f.versionId],
        `UPDATE lens_versions SET json_payload = '{"probe": 1}'::jsonb WHERE id = $1`,
        [f.versionId],
      )

      expect(attempt.reachable).toBe(1)
      expect(attempt.code).toBe('42501')
    })

    it(`refuses an owner CLEARING ${col} on UPDATE — erasure`, async () => {
      // The other direction, and the reason the UPDATE arm uses IS DISTINCT FROM rather than a
      // one-way "is being set" test. A guard that only refused writes would let an owner delete an
      // inconvenient confirmation, which is the same defect with the sign flipped.
      const f = await asAdmin(async (db) => {
        const fixture = await seedMasterLens(db)
        await db.query(
          `UPDATE lens_versions
              SET client_confirmed_at = now(),
                  client_confirmed_by_name = 'Real Contact',
                  client_confirmation_recorded_by_name = 'Real Recorder',
                  client_confirmation_note = 'real note',
                  client_confirmation_recorded_by = $2
            WHERE id = $1`,
          [fixture.versionId, fixture.ownerId],
        )
        return fixture
      })

      const attempt = await forge(
        f.ownerId,
        `UPDATE lens_versions SET ${col} = NULL WHERE id = $1`,
        [f.versionId],
        `UPDATE lens_versions SET json_payload = '{"probe": 1}'::jsonb WHERE id = $1`,
        [f.versionId],
      )

      expect(attempt.reachable).toBe(1)
      expect(attempt.code).toBe('42501')
    })

    it(`refuses an owner OVERWRITING an existing ${col} with a different value`, async () => {
      // The third transition, and the one the first version of these probes missed. Forgery and
      // erasure both cross a NULL boundary, so a guard weakened to `IS DISTINCT FROM ... AND
      // (NEW.col IS NULL OR OLD.col IS NULL)` refuses both while leaving value -> DIFFERENT value
      // open. Adversarial review passed exactly that mutation through all forty probes.
      //
      // Rewriting a recorded client's name in place is forgery in its purest form: the record still
      // looks legitimate, and nothing about it says it was altered.
      const f = await asAdmin(async (db) => {
        const fixture = await seedMasterLens(db)
        await db.query(
          `UPDATE lens_versions
              SET client_confirmed_at = now(),
                  client_confirmed_by_name = 'Real Contact',
                  client_confirmation_recorded_by_name = 'Real Recorder',
                  client_confirmation_note = 'real note',
                  client_confirmation_recorded_by = $2
            WHERE id = $1`,
          [fixture.versionId, fixture.ownerId],
        )
        return fixture
      })

      const attempt = await forge(
        f.ownerId,
        `UPDATE lens_versions SET ${col} = ${TAMPERED[col]} WHERE id = $1`,
        [f.versionId],
        `UPDATE lens_versions SET json_payload = '{"probe": 1}'::jsonb WHERE id = $1`,
        [f.versionId],
      )

      expect(attempt.reachable).toBe(1)
      expect(attempt.code).toBe('42501')
    })

    it(`refuses an owner INSERTing a row born carrying ${col}`, async () => {
      const f = await asAdmin((db) => seedMasterLens(db))

      const attempt = await forge(
        f.ownerId,
        `INSERT INTO lens_versions (lens_id, version_number, is_current, lens_type, ${col})
         VALUES ($1, 97, false, 'master', ${VALUE[col]})`,
        [f.lensId],
        // Same insert without the confirmation column. If THIS is refused the guard has become a
        // blanket write block and the refusal above proves nothing about this column.
        `INSERT INTO lens_versions (lens_id, version_number, is_current, lens_type)
         VALUES ($1, 96, false, 'master')`,
        [f.lensId],
      )

      expect(attempt.reachable).toBe(1)
      expect(attempt.code).toBe('42501')
    })
  }

  it('lets service_role write the confirmation — the route path still works', async () => {
    // The refusals above are only meaningful if the legitimate writer is unaffected. This is the
    // exact write `recordClientConfirmation` issues.
    const f = await asAdmin((db) => seedMasterLens(db))

    const res = await asRole('service_role', null, (db) =>
      db.query(
        `UPDATE lens_versions
            SET client_confirmed_at = now(),
                client_confirmed_by_name = $2,
                client_confirmation_recorded_by = $3,
                client_confirmation_recorded_by_name = $4,
                client_confirmation_note = $5
          WHERE id = $1`,
        [f.versionId, 'Client Contact', f.ownerId, 'Staff Recorder', 'sounds like us'],
      ),
    )

    expect(res.rowCount).toBe(1)
  })

  it('keeps U1’s own arms refusing after the CREATE OR REPLACE', async () => {
    // The regression the R35 migration risks: it replaces the ENTIRE function body, so U1's
    // protections must still REFUSE, not merely still appear in the file.
    const f = await asAdmin((db) => seedMasterLens(db, { definitive: false }))

    const attempt = await forge(
      f.ownerId,
      `UPDATE lens_versions SET is_definitive = true WHERE id = $1`,
      [f.versionId],
      `UPDATE lens_versions SET json_payload = '{"probe": 1}'::jsonb WHERE id = $1`,
      [f.versionId],
    )

    expect(attempt.reachable).toBe(1)
    expect(attempt.code).toBe('42501')
  })

  it('the five columns exist and are all nullable', async () => {
    const rows = await asAdmin(async (db) => {
      const { rows } = await db.query<{ column_name: string; is_nullable: string }>(
        `SELECT column_name, is_nullable
           FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'lens_versions'
            AND column_name LIKE 'client_conf%'
          ORDER BY column_name`,
      )
      return rows
    })

    expect(rows.map((r) => r.column_name)).toEqual([...CONFIRMATION_COLUMNS].sort())
    for (const r of rows) expect({ [r.column_name]: r.is_nullable }).toEqual({ [r.column_name]: 'YES' })
  })
})

/**
 * R1 / R4 — the confirmed writer-constraint columns, against a real database.
 *
 * `20260807_lens_writer_constraints_columns.sql` extends this same guard again, to seven more
 * columns. The same argument the R35 block makes applies unchanged and is not repeated: a regex over
 * the .sql FILE cannot tell a guarded column from a commented-out one, and cannot tell the
 * checked-in file from what is deployed. Review proved that by mutation on the R35 arms.
 *
 * ─── What is different here, and why it is worth its own block ───
 *
 * These four values are the ones the enforcement plan will REWRITE COPY against. An
 * `writer_max_sentence_words = 8` forged onto a client's lens version is not a bad suggestion; it is
 * an instruction to rewrite every sentence that client publishes to eight words, delivered under a
 * heading asserting their own lens asked for it (R7). The failure is silent — the piece simply reads
 * differently.
 *
 * Two of the seven are BOOLEANS, which is the one place this block's assertions are not a copy of
 * R35's. `writer_forbid_body_questions = false` is a CLAIM ("an operator confirmed this publication
 * permits rhetorical questions in body text"), not an absence — so the INSERT arm tests `IS NOT
 * NULL`, not `IS TRUE`, and the probe below forges exactly `false` to prove it. An `IS TRUE` arm
 * would pass every other test in this file and leave half of each boolean forgeable.
 */
describe('R1 — the confirmed writer-constraint columns are server-managed', () => {
  const CONSTRAINT_COLUMNS = [
    'writer_max_sentence_words',
    'writer_max_paragraph_sentences',
    'writer_max_paragraph_words',
    'writer_forbid_body_questions',
    'writer_forbid_body_exclamations',
    'writer_opening_summary_enabled',
    'writer_opening_summary_bullet_count',
    'writer_opening_summary_max_words_per_bullet',
    'writer_research_posture',
    'writer_constraints_confirmed_at',
    'writer_constraints_confirmed_by',
    'writer_constraints_confirmed_by_name',
  ] as const

  /**
   * A literal the column will accept, per its type.
   *
   * The booleans forge `false` deliberately. `true` would pass against an `IS TRUE` INSERT arm too,
   * so a probe using it could not tell the shipped guard from the weakened one — and `false` is the
   * more damaging forgery anyway: it silently licenses a device the client's lens forbids.
   */
  const VALUE: Record<string, string> = {
    writer_max_sentence_words: `8`,
    writer_max_paragraph_sentences: `1`,
    writer_max_paragraph_words: `45`,
    writer_forbid_body_questions: `false`,
    writer_forbid_body_exclamations: `false`,
    writer_opening_summary_enabled: `false`,
    writer_opening_summary_bullet_count: `3`,
    writer_opening_summary_max_words_per_bullet: `35`,
    writer_research_posture: `'evergreen'`,
    writer_constraints_confirmed_at: `now()`,
    writer_constraints_confirmed_by: `gen_random_uuid()`,
    writer_constraints_confirmed_by_name: `'Forged Operator'`,
  }

  /** A DIFFERENT non-null literal, for the value -> value tampering probe. */
  const TAMPERED: Record<string, string> = {
    writer_max_sentence_words: `6`,
    writer_max_paragraph_sentences: `2`,
    writer_max_paragraph_words: `55`,
    writer_forbid_body_questions: `false`,
    writer_forbid_body_exclamations: `false`,
    writer_opening_summary_enabled: `false`,
    writer_opening_summary_bullet_count: `4`,
    writer_opening_summary_max_words_per_bullet: `45`,
    writer_research_posture: `'current_news'`,
    writer_constraints_confirmed_at: `now() + interval '1 day'`,
    writer_constraints_confirmed_by: `gen_random_uuid()`,
    writer_constraints_confirmed_by_name: `'Someone Else Entirely'`,
  }

  /** Seed a version carrying a REAL confirmation, so clearing and overwriting have something to hit. */
  async function seedConfirmed(db: PoolClient): Promise<LensFixture> {
    const fixture = await seedMasterLens(db)
    await db.query(
      `UPDATE lens_versions
          SET writer_max_sentence_words = 18,
              writer_max_paragraph_sentences = 3,
              writer_max_paragraph_words = 45,
              writer_forbid_body_questions = true,
              writer_forbid_body_exclamations = true,
              writer_opening_summary_enabled = true,
              writer_opening_summary_bullet_count = 3,
              writer_opening_summary_max_words_per_bullet = 35,
              writer_research_posture = 'evergreen',
              writer_constraints_confirmed_at = now(),
              writer_constraints_confirmed_by = $2,
              writer_constraints_confirmed_by_name = 'Real Operator'
        WHERE id = $1`,
      [fixture.versionId, fixture.ownerId],
    )
    return fixture
  }

  for (const col of CONSTRAINT_COLUMNS) {
    it(`refuses an owner WRITING ${col} on UPDATE — forgery`, async () => {
      const f = await asAdmin((db) => seedMasterLens(db))

      const attempt = await forge(
        f.ownerId,
        `UPDATE lens_versions SET ${col} = ${VALUE[col]} WHERE id = $1`,
        [f.versionId],
        `UPDATE lens_versions SET json_payload = '{"probe": 1}'::jsonb WHERE id = $1`,
        [f.versionId],
      )

      expect(attempt.reachable).toBe(1)
      expect(attempt.code).toBe('42501')
    })

    it(`refuses an owner CLEARING ${col} on UPDATE — erasure`, async () => {
      // The quieter direction, and the reason the UPDATE arm uses IS DISTINCT FROM rather than a
      // one-way "is being set" test. Clearing a confirmed value returns that client to house
      // defaults with nothing about the resulting copy saying a limit went missing.
      const f = await asAdmin(seedConfirmed)

      const attempt = await forge(
        f.ownerId,
        `UPDATE lens_versions SET ${col} = NULL WHERE id = $1`,
        [f.versionId],
        `UPDATE lens_versions SET json_payload = '{"probe": 1}'::jsonb WHERE id = $1`,
        [f.versionId],
      )

      expect(attempt.reachable).toBe(1)
      expect(attempt.code).toBe('42501')
    })

    it(`refuses an owner OVERWRITING an existing ${col} with a different value`, async () => {
      // The third transition. Forgery and erasure both cross a NULL boundary, so a guard weakened
      // to `IS DISTINCT FROM ... AND (NEW.col IS NULL OR OLD.col IS NULL)` refuses both while
      // leaving value -> DIFFERENT value open. Adversarial review passed exactly that mutation
      // through all forty of the R35 probes.
      //
      // The fixture seeds the booleans TRUE and the probe writes FALSE, so both boolean columns are
      // genuinely value -> different value here rather than value -> same value (which the guard
      // correctly permits, and which would make this assertion vacuous).
      const f = await asAdmin(seedConfirmed)

      const attempt = await forge(
        f.ownerId,
        `UPDATE lens_versions SET ${col} = ${TAMPERED[col]} WHERE id = $1`,
        [f.versionId],
        `UPDATE lens_versions SET json_payload = '{"probe": 1}'::jsonb WHERE id = $1`,
        [f.versionId],
      )

      expect(attempt.reachable).toBe(1)
      expect(attempt.code).toBe('42501')
    })

    it(`refuses an owner INSERTing a row born carrying ${col}`, async () => {
      const f = await asAdmin((db) => seedMasterLens(db))

      const attempt = await forge(
        f.ownerId,
        `INSERT INTO lens_versions (lens_id, version_number, is_current, lens_type, ${col})
         VALUES ($1, 95, false, 'master', ${VALUE[col]})`,
        [f.lensId],
        // Same insert without the constraint column. If THIS is refused the guard has become a
        // blanket write block and the refusal above proves nothing about this column.
        `INSERT INTO lens_versions (lens_id, version_number, is_current, lens_type)
         VALUES ($1, 94, false, 'master')`,
        [f.lensId],
      )

      expect(attempt.reachable).toBe(1)
      expect(attempt.code).toBe('42501')
    })
  }

  it('lets an owner keep editing the lens prose — the guard is not a blanket block', async () => {
    // The plan's "an unrelated client-role UPDATE still succeeds" scenario, on a row that already
    // CARRIES a confirmation. The reachability probes above run against unconfirmed rows, so a
    // guard that refused every write to a confirmed row would pass all of them: `IS DISTINCT FROM`
    // must compare the columns, not merely notice that they are populated.
    const f = await asAdmin(seedConfirmed)

    const res = await asRole('authenticated', f.ownerId, (db) =>
      db.query(`UPDATE lens_versions SET json_payload = '{"master_lens_md": "# Edited"}'::jsonb WHERE id = $1`, [
        f.versionId,
      ]),
    )

    expect(res.rowCount).toBe(1)
  })

  it('lets service_role write the confirmation — KTD3, the trigger does not police our own routes', async () => {
    // The exact write `recordConfirmedConstraints` issues. Staff sessions run as service_role
    // (`createStaffWorkspaceSession` opens with `createServiceClient()`), so this arm is the one
    // the application actually takes — which is why the plan says to review that helper's scoping
    // as if this trigger did not exist. It does not fire there.
    const f = await asAdmin((db) => seedMasterLens(db))

    const res = await asRole('service_role', null, (db) =>
      db.query(
        `UPDATE lens_versions
            SET writer_max_sentence_words = $2,
                writer_max_paragraph_sentences = $3,
                writer_max_paragraph_words = $4,
                writer_forbid_body_questions = $5,
                writer_forbid_body_exclamations = $6,
                writer_opening_summary_enabled = $7,
                writer_opening_summary_bullet_count = $8,
                writer_opening_summary_max_words_per_bullet = $9,
                writer_research_posture = $10,
                writer_constraints_confirmed_at = now(),
                writer_constraints_confirmed_by = $11,
                writer_constraints_confirmed_by_name = $12
          WHERE id = $1`,
        [f.versionId, 18, 3, 45, true, false, true, 3, 35, 'evergreen', f.ownerId, 'Staff Operator'],
      ),
    )

    expect(res.rowCount).toBe(1)
  })

  it('keeps the U1 and R35 arms refusing after this CREATE OR REPLACE', async () => {
    // The regression this migration risks: it replaces the ENTIRE function body, so every earlier
    // protection must still REFUSE, not merely still appear in the file. Both predecessors are
    // checked, because a bad reproduction can drop either one silently.
    const f = await asAdmin((db) => seedMasterLens(db, { definitive: false }))

    const definitive = await forge(
      f.ownerId,
      `UPDATE lens_versions SET is_definitive = true WHERE id = $1`,
      [f.versionId],
      `UPDATE lens_versions SET json_payload = '{"probe": 1}'::jsonb WHERE id = $1`,
      [f.versionId],
    )
    const confirmation = await forge(
      f.ownerId,
      `UPDATE lens_versions SET client_confirmed_by_name = 'Forged' WHERE id = $1`,
      [f.versionId],
      `UPDATE lens_versions SET json_payload = '{"probe": 2}'::jsonb WHERE id = $1`,
      [f.versionId],
    )

    expect({ reachable: definitive.reachable, code: definitive.code }).toEqual({
      reachable: 1,
      code: '42501',
    })
    expect({ reachable: confirmation.reachable, code: confirmation.code }).toEqual({
      reachable: 1,
      code: '42501',
    })
  })

  it('the confirmed constraint columns exist, are all nullable, and carry the types the module reads', async () => {
    // Types are asserted, not just presence: `loadConfirmedConstraints` reads the numerics as
    // numbers and the two flags as booleans, and a column typed `text` would satisfy a
    // presence-only check while silently handing the resolver strings.
    const rows = await asAdmin(async (db) => {
      const { rows } = await db.query<{
        column_name: string
        is_nullable: string
        data_type: string
      }>(
        `SELECT column_name, is_nullable, data_type
           FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'lens_versions'
            AND column_name LIKE 'writer\\_%'
          ORDER BY column_name`,
      )
      return rows
    })

    expect(
      rows.map((r) => ({ [r.column_name]: `${r.data_type}/${r.is_nullable}` })),
    ).toEqual([
      // §15 U9 — the confirmed ARTICLE word band. Its OWN all-or-nothing group in
      // `readConfirmationFromRow`, never folded into the five ENG-241 migrated fields: every
      // already-confirmed row on production has those five present and these two NULL, so folding
      // them in would read every live confirmation as "mixed", throw, and break generation for
      // every confirmed client the moment the columns landed.
      //
      // Unlike `writer_target_article_words` these ARE written by `buildConfirmationPatch`. A
      // target is what the writer is asked for; a band REFUSES a client's article at publish, and
      // a refusal needs somebody to have agreed to the number.
      { writer_article_max_words: 'integer/YES' },
      { writer_article_min_words: 'integer/YES' },
      { writer_constraints_confirmed_at: 'timestamp with time zone/YES' },
      { writer_constraints_confirmed_by: 'uuid/YES' },
      { writer_constraints_confirmed_by_name: 'text/YES' },
      { writer_forbid_body_exclamations: 'boolean/YES' },
      { writer_forbid_body_questions: 'boolean/YES' },
      { writer_max_paragraph_sentences: 'integer/YES' },
      { writer_max_paragraph_words: 'integer/YES' },
      { writer_max_sentence_words: 'integer/YES' },
      { writer_opening_summary_bullet_count: 'integer/YES' },
      { writer_opening_summary_enabled: 'boolean/YES' },
      { writer_opening_summary_max_words_per_bullet: 'integer/YES' },
      { writer_research_posture: 'text/YES' },
      // Article length. NULLABLE like its neighbours, and for the same reason stated more strongly:
      // null is not "not filled in yet", it is the permanent, correct answer for a publication that
      // states no length — and readers must then omit the instruction rather than substitute one.
      //
      // It is in `WRITER_CONSTRAINT_COLUMNS` (so a select that drops it fails loudly) but NOT in
      // `buildConfirmationPatch`, because a confirmation is a person vouching for the four voice
      // rules that rewrite prose. See `COLUMNS_NOT_WRITTEN_BY_CONFIRMATION`.
      { writer_target_article_words: 'integer/YES' },
    ])
  })
})
