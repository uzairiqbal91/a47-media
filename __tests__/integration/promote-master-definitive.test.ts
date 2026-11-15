/**
 * `promote_master_to_definitive` — the double-promote path, against a real Postgres.
 *
 * ─── Why a mock could not catch this (ENG-122) ───
 *
 * `__tests__/lib/clients/master-lens-definitive.test.ts` already asserts the
 * `already_definitive` path and has passed continuously since 2026-05-11 — while the
 * deployed function raised `record "v_target_row" has no field "updated_at"` every single
 * time that branch executed. It passed because it asserts a stubbed `.rpc()` response: the
 * mock returns whatever shape the test author wrote down, so it proves the JS mapping and
 * nothing about the SQL. The branch only runs on a *second* promotion, so no first-submit
 * ever reached it, and the defect sat in production for two months until an AM double-clicked
 * Submit on 2026-07-24 and got four 500s in ninety seconds.
 *
 * Only executing the real function body catches a reference to a column that does not exist —
 * plpgsql resolves record fields at run time, so even `CREATE FUNCTION` accepts it. Hence this
 * file. Every assertion below would pass against a `vi.fn()` chain regardless of whether the
 * database behaves this way, which is exactly the point.
 *
 * ─── Why the grant assertions are here too ───
 *
 * The fix is a `CREATE OR REPLACE` on a SECURITY DEFINER RPC that takes a caller-supplied
 * `p_user_id`, and this project's baseline carries `ALTER DEFAULT PRIVILEGES FOR ROLE postgres
 * … GRANT ALL ON FUNCTIONS TO anon, authenticated` with migrations running *as* postgres —
 * the sec-new-01 footgun that once left this exact function callable by any signed-in user
 * (issue #270).
 *
 * Measured on PG17: a `CREATE OR REPLACE` of an EXISTING function PRESERVES its ACL, so a
 * replace alone does not re-open it. `DROP` + `CREATE` — what a signature change is — does.
 * These assertions therefore are not "the thing that catches a missing footer on a replace";
 * they catch the signature-change case, and they hold the function to its documented
 * service-role-only contract however it comes to be redefined. The harness reproduces the
 * footgun for real (`rls-smoke.test.ts` proves REVOKE FROM PUBLIC is insufficient here), so a
 * false pass is not on the table.
 */
import { describe, it, expect, afterAll } from 'vitest'
import type { PoolClient } from 'pg'
import { asAdmin, closePool, seedUser, seedWorkspace } from './db'

afterAll(closePool)

const FN_SIG = 'public.promote_master_to_definitive(uuid,uuid,uuid)'

interface PromoteRow {
  status: string
  definitive_version_id: string | null
  definitive_at: string | null
  am_name: string | null
  previous_definitive_version_id: string | null
}

interface MasterLensFixture {
  userId: string
  workspaceId: string
  lensId: string
  versionId: string
}

/**
 * A Master Lens ready to promote: publisher, workspace WITH `am_user_id` set, a master
 * `lenses` row pointed at that workspace, and a current, not-yet-Definitive `lens_versions`
 * row.
 *
 * `am_user_id` is not optional scaffolding — the `no_am` guard sits between the stale guard
 * and the write, so a workspace without an AM short-circuits before the branch under test
 * ever runs and the whole file would go green on a function that still raises.
 */
async function seedMasterLens(
  db: PoolClient,
  opts: { withAm?: boolean; isCurrent?: boolean; creatorIsStaff?: boolean; isPersonal?: boolean; origin?: string } = {},
): Promise<MasterLensFixture> {
  const userId = await seedUser(db, { isStaff: opts.creatorIsStaff ?? true })
  const workspaceId = await seedWorkspace(db, userId)
  if (opts.isPersonal) {
    await db.query(`UPDATE client_workspaces SET is_personal = true WHERE id = $1`, [workspaceId])
  }
  if (opts.origin) {
    await db.query(`UPDATE client_workspaces SET origin = $2 WHERE id = $1`, [workspaceId, opts.origin])
  }

  if (opts.withAm ?? true) {
    await db.query(`UPDATE client_workspaces SET am_user_id = $1 WHERE id = $2`, [
      userId,
      workspaceId,
    ])
  }

  const { rows: lens } = await db.query<{ id: string }>(
    `INSERT INTO lenses (publisher_id, name, client_workspace_id, lens_type)
     VALUES ($1, 'Master Lens', $2, 'master') RETURNING id`,
    [userId, workspaceId],
  )

  const { rows: version } = await db.query<{ id: string }>(
    `INSERT INTO lens_versions (lens_id, version_number, json_payload, is_current, is_definitive, lens_type, created_by)
     VALUES ($1, 1, '{"voice": "test"}'::jsonb, $2, false, 'master', $3) RETURNING id`,
    [lens[0].id, opts.isCurrent ?? true, userId],
  )

  return { userId, workspaceId, lensId: lens[0].id, versionId: version[0].id }
}

function promote(db: PoolClient, f: Pick<MasterLensFixture, 'lensId' | 'versionId' | 'userId'>) {
  return db.query<PromoteRow>(
    `SELECT * FROM promote_master_to_definitive($1, $2, $3)`,
    [f.lensId, f.versionId, f.userId],
  )
}

/** Run `fn` inside a transaction that is always rolled back, so tests cannot see each other's writes. */
async function inRolledBackTxn<T>(fn: (db: PoolClient) => Promise<T>): Promise<T> {
  return asAdmin(async (db) => {
    await db.query('BEGIN')
    try {
      return await fn(db)
    } finally {
      await db.query('ROLLBACK').catch(() => {})
    }
  })
}

describe('promote_master_to_definitive — the already_definitive branch (ENG-122)', () => {
  it('promotes once with status=ok, then returns already_definitive instead of raising', async () => {
    const { first, second } = await inRolledBackTxn(async (db) => {
      const fixture = await seedMasterLens(db)
      const first = await promote(db, fixture)
      // Same transaction, same arguments — this is the exact shape of the AM's second click.
      const second = await promote(db, fixture)
      return { first: first.rows[0], second: second.rows[0], versionId: fixture.versionId }
    })

    expect(first.status).toBe('ok')
    expect(first.definitive_version_id).not.toBeNull()
    expect(first.definitive_at).not.toBeNull()

    // The regression. Before the 20260725 migration this line was never reached: the SELECT
    // above threw `record "v_target_row" has no field "updated_at"` (SQLSTATE 42703).
    expect(second.status).toBe('already_definitive')
    expect(second.definitive_version_id).toBe(first.definitive_version_id)
    expect(second.previous_definitive_version_id).toBe(first.definitive_version_id)
    // KTD1: NULL, not created_at — created_at is when the draft was written, not when it was
    // promoted, so returning it would be quietly wrong. The route already hardcodes null here.
    expect(second.definitive_at).toBeNull()
    expect(second.am_name).toBe('Test User')
  })

  it('names the regression if it ever comes back, rather than failing on a shape mismatch', async () => {
    // A future `CREATE OR REPLACE` that reintroduces a non-existent record field would
    // otherwise surface as an opaque pg error somewhere downstream. Assert on the error text
    // so the next person reads the cause instead of re-deriving it.
    const error = await inRolledBackTxn(async (db) => {
      const fixture = await seedMasterLens(db)
      await promote(db, fixture)
      try {
        await promote(db, fixture)
        return null
      } catch (err) {
        return err as Error & { code?: string }
      }
    })

    expect(error).toBeNull()
    expect(String((error as Error | null)?.message ?? '')).not.toContain('has no field')
  })

  it('stays idempotent on a third consecutive call, not just the second', async () => {
    const third = await inRolledBackTxn(async (db) => {
      const fixture = await seedMasterLens(db)
      await promote(db, fixture)
      await promote(db, fixture)
      const res = await promote(db, fixture)
      return res.rows[0]
    })

    expect(third.status).toBe('already_definitive')
    expect(third.definitive_at).toBeNull()
  })

  it('writes exactly one audit row across three promotions — the no-op branch does not re-audit', async () => {
    const auditCount = await inRolledBackTxn(async (db) => {
      const fixture = await seedMasterLens(db)
      await promote(db, fixture)
      await promote(db, fixture)
      await promote(db, fixture)
      const { rows } = await db.query<{ n: string }>(
        `SELECT count(*) AS n FROM client_workspace_audit_log
          WHERE client_workspace_id = $1 AND field = 'definitive_transition'`,
        [fixture.workspaceId],
      )
      return Number(rows[0].n)
    })

    expect(auditCount).toBe(1)
  })
})

describe('promote_master_to_definitive — the sibling guards survived the verbatim body copy', () => {
  // U1 rewrites the whole function body (Postgres cannot patch one in place). These three
  // assertions are the drift detector: they fail if the copy disturbed a guard it should not
  // have touched.

  it('still returns stale for a version that is not is_current', async () => {
    const row = await inRolledBackTxn(async (db) => {
      const fixture = await seedMasterLens(db, { isCurrent: false })
      const res = await promote(db, fixture)
      return res.rows[0]
    })

    expect(row.status).toBe('stale')
    expect(row.definitive_version_id).toBeNull()
  })

  it('still returns not_found for a version id that does not exist', async () => {
    const row = await inRolledBackTxn(async (db) => {
      const fixture = await seedMasterLens(db)
      const res = await promote(db, {
        ...fixture,
        versionId: '00000000-0000-0000-0000-000000000000',
      })
      return res.rows[0]
    })

    expect(row.status).toBe('not_found')
  })

  it('still returns no_am when the workspace has no account manager', async () => {
    const row = await inRolledBackTxn(async (db) => {
      const fixture = await seedMasterLens(db, { withAm: false })
      const res = await promote(db, fixture)
      return res.rows[0]
    })

    expect(row.status).toBe('no_am')
    expect(row.definitive_version_id).toBeNull()
  })
})

describe('promote_master_to_definitive — a customer approves their own brand (ENG-2115)', () => {
  it('the customer who created the brand (no account manager) gets ok', async () => {
    const row = await inRolledBackTxn(async (db) => {
      const fixture = await seedMasterLens(db, { withAm: false, creatorIsStaff: false, origin: 'chat' })
      return (await promote(db, fixture)).rows[0]
    })
    expect(row.status).toBe('ok')
  })

  it('another customer approving it gets no_am', async () => {
    const row = await inRolledBackTxn(async (db) => {
      const fixture = await seedMasterLens(db, { withAm: false, creatorIsStaff: false, origin: 'chat' })
      const stranger = await seedUser(db, { isStaff: false })
      return (await promote(db, { ...fixture, userId: stranger })).rows[0]
    })
    expect(row.status).toBe('no_am')
  })

  it('ENG-2109: a non-staff creator\'s workspace NOT made in chat still needs an account manager', async () => {
    const row = await inRolledBackTxn(async (db) => {
      const fixture = await seedMasterLens(db, { withAm: false, creatorIsStaff: false })
      return (await promote(db, fixture)).rows[0]
    })
    expect(row.status).toBe('no_am')
  })

  it('a personal workspace is not a self-serve brand: no_am', async () => {
    const row = await inRolledBackTxn(async (db) => {
      const fixture = await seedMasterLens(db, { withAm: false, creatorIsStaff: false, isPersonal: true, origin: 'chat' })
      return (await promote(db, fixture)).rows[0]
    })
    expect(row.status).toBe('no_am')
  })

  it('a staff-created brand still needs an account manager, even when its creator approves', async () => {
    const row = await inRolledBackTxn(async (db) => {
      const fixture = await seedMasterLens(db, { withAm: false, creatorIsStaff: true, origin: 'chat' })
      return (await promote(db, fixture)).rows[0]
    })
    expect(row.status).toBe('no_am')
  })
})

describe('promote_master_to_definitive — the CREATE OR REPLACE did not re-open EXECUTE', () => {
  it('is un-executable as anon and authenticated, and executable as service_role', async () => {
    // AE2. Holds the function to its service-role-only contract however it is redefined —
    // in particular a signature change, which is a DROP + CREATE and does re-attach the
    // default privileges. See this file's header for the measured behaviour.
    const grants = await asAdmin(async (db) => {
      const { rows } = await db.query<{ anon: boolean; auth: boolean; svc: boolean }>(
        `SELECT has_function_privilege('anon', '${FN_SIG}', 'EXECUTE') AS anon,
                has_function_privilege('authenticated', '${FN_SIG}', 'EXECUTE') AS auth,
                has_function_privilege('service_role', '${FN_SIG}', 'EXECUTE') AS svc`,
      )
      return rows[0]
    })

    expect(grants.anon).toBe(false)
    expect(grants.auth).toBe(false)
    expect(grants.svc).toBe(true)
  })

  it('carries no reference to v_target_row.updated_at anywhere in its deployed body', async () => {
    // Belt-and-braces on the branch tests above: those prove the *reachable* path is fixed,
    // this proves the column reference is gone from the definition entirely.
    const def = await asAdmin(async (db) => {
      const { rows } = await db.query<{ def: string }>(
        `SELECT pg_get_functiondef(p.oid) AS def
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public' AND p.proname = 'promote_master_to_definitive'`,
      )
      return rows[0].def
    })

    expect(def).not.toContain('v_target_row.updated_at')
    expect(def).toContain("'already_definitive'::text, p_version_id, NULL::timestamptz")
  })
})
