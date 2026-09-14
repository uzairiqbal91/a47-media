import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

import { asAdmin, asRole, closePool, getPool, seedUser, seedWorkspace } from './db'

afterAll(closePool)

const commitSql = `SELECT * FROM public.commit_mission_control_preview_state($1, $2, $3, $4, $5, $6)`
const rpcSignature = 'public.commit_mission_control_preview_state(uuid,uuid,text,integer,jsonb,jsonb)'
const privateTables = ['mission_control_preview_sessions', 'mission_control_preview_mutations'] as const

async function arrange() {
  return asAdmin(async (db) => {
    const actor = await seedUser(db, { isStaff: true })
    const otherActor = await seedUser(db, { isStaff: true })
    const workspace = await seedWorkspace(db, actor)
    await db.query(`UPDATE client_workspaces SET workspace_kind = 'mission_control_preview' WHERE id = $1`, [workspace])
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO mission_control_preview_sessions (actor_user_id, workspace_id, seed_version, state, expires_at)
       VALUES ($1, $2, 'v1', '{"value":0}', clock_timestamp() + interval '1 hour') RETURNING id`,
      [actor, workspace],
    )
    return { actor, otherActor, workspace, session: rows[0].id }
  })
}

type CommitResult = { revision: number; patch: unknown; created: boolean }

function commit(db: PoolClient, session: string, actor: string | null, options: {
  key?: string | null
  revision?: number | null
  state?: unknown
  patch?: unknown
} = {}) {
  return db.query<CommitResult>(commitSql, [
    session,
    actor,
    options.key === undefined ? 'mutation-1' : options.key,
    options.revision === undefined ? 0 : options.revision,
    JSON.stringify(options.state === undefined ? { value: 1 } : options.state),
    JSON.stringify(options.patch === undefined ? { value: 1 } : options.patch),
  ])
}

async function committedService<T>(fn: (db: PoolClient) => Promise<T>): Promise<T> {
  const db = await getPool().connect()
  try {
    await db.query('BEGIN')
    await db.query(`SET LOCAL ROLE service_role`)
    await db.query(`SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true)`)
    const result = await fn(db)
    await db.query('COMMIT')
    return result
  } finally {
    await db.query('ROLLBACK')
    db.release()
  }
}

describe('Mission Control preview workspace boundary', () => {
  it('defaults to standard and only admits the two workspace kinds', async () => {
    const actor = await asAdmin((db) => seedUser(db, { isStaff: true }))
    await asRole('service_role', null, async (db) => {
      const workspace = await seedWorkspace(db, actor)
      expect((await db.query('SELECT workspace_kind FROM client_workspaces WHERE id = $1', [workspace])).rows)
        .toEqual([{ workspace_kind: 'standard' }])
      await expect(db.query(`UPDATE client_workspaces SET workspace_kind = 'test' WHERE id = $1`, [workspace]))
        .rejects.toMatchObject({ code: '23514' })
    })
  })

  it('blocks authenticated staff from assigning the preview kind on INSERT', async () => {
    const actor = await asAdmin((db) => seedUser(db, { isStaff: true }))
    await expect(asRole('authenticated', actor, (db) => db.query(
      `INSERT INTO client_workspaces (name, slug, created_by, workspace_kind)
       VALUES ('Forged preview', $1, $2, 'mission_control_preview')`, [randomUUID(), actor],
    ))).rejects.toMatchObject({ code: '42501', message: 'column is server-managed' })
  })

  it('blocks authenticated staff from promoting a standard workspace to preview', async () => {
    const fixture = await asAdmin(async (db) => {
      const actor = await seedUser(db, { isStaff: true })
      return { actor, workspace: await seedWorkspace(db, actor) }
    })
    await expect(asRole('authenticated', fixture.actor, (db) => db.query(
      `UPDATE client_workspaces SET workspace_kind = 'mission_control_preview' WHERE id = $1`, [fixture.workspace],
    ))).rejects.toMatchObject({ code: '42501', message: 'column is server-managed' })
  })

  it('preserves ordinary staff-owned workspace creation, reads and edits', async () => {
    const actor = await asAdmin((db) => seedUser(db, { isStaff: true }))
    await asRole('authenticated', actor, async (db) => {
      const workspace = await seedWorkspace(db, actor)
      const { rows } = await db.query(
        `UPDATE client_workspaces SET name = 'Updated standard' WHERE id = $1 RETURNING workspace_kind`, [workspace],
      )
      expect(rows).toEqual([{ workspace_kind: 'standard' }])
    })
  })

  it.each([
    ['onboarding_status', "'onboarded'"], ['onboarded_at', 'now()'],
    ['onboarded_by', 'created_by'], ['content_language', "'en'"],
    ['is_personal', 'true'], ['content_languages', "ARRAY['en']"],
    ['website_url', "'https://example.com'"],
  ])('preserves the existing %s UPDATE guard', async (column, value) => {
    const fixture = await asAdmin(async (db) => {
      const actor = await seedUser(db, { isStaff: true })
      return { actor, workspace: await seedWorkspace(db, actor) }
    })
    await expect(asRole('authenticated', fixture.actor, (db) => db.query(
      `UPDATE client_workspaces SET ${column} = ${value} WHERE id = $1`, [fixture.workspace],
    ))).rejects.toMatchObject({ code: '42501', message: 'column is server-managed' })
  })

  it.each([
    ['onboarding_status', "'onboarded'"], ['onboarded_at', 'now()'],
    ['onboarded_by', '$2'], ['content_language', "'en'"],
    ['is_personal', 'true'], ['content_languages', "ARRAY['en']"],
    ['website_url', "'https://example.com'"],
  ])('preserves the existing %s INSERT guard', async (column, value) => {
    const actor = await asAdmin((db) => seedUser(db, { isStaff: true }))
    await expect(asRole('authenticated', actor, (db) => db.query(
      `INSERT INTO client_workspaces (name, slug, created_by, ${column}) VALUES ('Forged', $1, $2, ${value})`,
      [randomUUID(), actor],
    ))).rejects.toMatchObject({ code: '42501', message: 'column is server-managed' })
  })

  it('allows one active preview per owner and frees the slot on archival', async () => {
    const { actor, workspace } = await arrange()
    await expect(asRole('service_role', null, (db) => db.query(
      `INSERT INTO client_workspaces (name, slug, created_by, workspace_kind)
       VALUES ('Duplicate', $1, $2, 'mission_control_preview')`, [randomUUID(), actor],
    ))).rejects.toMatchObject({ code: '23505' })
    await asRole('service_role', null, async (db) => {
      await db.query('UPDATE client_workspaces SET archived_at = now() WHERE id = $1', [workspace])
      const next = await seedWorkspace(db, actor)
      await db.query(`UPDATE client_workspaces SET workspace_kind = 'mission_control_preview' WHERE id = $1`, [next])
      expect((await db.query(`SELECT id FROM client_workspaces WHERE created_by = $1 AND workspace_kind = 'mission_control_preview'`, [actor])).rows)
        .toHaveLength(2)
    })
  })

  it.each(['anon', 'authenticated'] as const)('hides preview anchors from %s, including staff owners', async (role) => {
    const { actor, workspace } = await arrange()
    await asRole(role, actor, async (db) => {
      expect((await db.query('SELECT id FROM client_workspaces WHERE id = $1', [workspace])).rows).toEqual([])
      expect((await db.query(`UPDATE client_workspaces SET name = 'Forged' WHERE id = $1 RETURNING id`, [workspace])).rows)
        .toEqual([])
    })
  })
})

describe('private preview grants', () => {
  it.each(privateTables)('%s has RLS and no effective browser table privileges', async (table) => {
    await asAdmin(async (db) => {
      for (const role of ['anon', 'authenticated']) {
        const { rows } = await db.query(
          `SELECT privilege FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) privilege
           WHERE has_table_privilege($1, $2, privilege)`, [role, `public.${table}`],
        )
        expect(rows).toEqual([])
      }
      expect((await db.query('SELECT relrowsecurity FROM pg_class WHERE oid = $1::regclass', [`public.${table}`])).rows)
        .toEqual([{ relrowsecurity: true }])
    })
  })

  it.each(['anon', 'authenticated'] as const)('denies %s direct session/receipt writes and reads', async (role) => {
    const { actor, session, workspace } = await arrange()
    const queries: [string, unknown[]][] = [
      ['SELECT * FROM mission_control_preview_sessions WHERE id = $1', [session]],
      ["UPDATE mission_control_preview_sessions SET state = '{}' WHERE id = $1", [session]],
      [`INSERT INTO mission_control_preview_sessions (actor_user_id, workspace_id, seed_version, state, expires_at)
        VALUES ($1, $2, 'v1', '{}', now() + interval '1 hour')`, [actor, workspace]],
      ['SELECT * FROM mission_control_preview_mutations WHERE session_id = $1', [session]],
      ["UPDATE mission_control_preview_mutations SET patch = '{}' WHERE session_id = $1", [session]],
      [`INSERT INTO mission_control_preview_mutations (session_id, mutation_key, patch, committed_revision)
        VALUES ($1, 'forged', '{}', 1)`, [session]],
    ]
    for (const [sql, params] of queries) {
      await expect(asRole(role, actor, (db) => db.query(sql, params))).rejects.toMatchObject({ code: '42501' })
    }
    await expect(asRole(role, actor, (db) => commit(db, session, actor))).rejects.toMatchObject({ code: '42501' })
  })

  it('grants RPC and trigger execution only to service_role', async () => {
    await asAdmin(async (db) => {
      for (const signature of [rpcSignature, 'public.client_workspaces_block_client_writes()']) {
        for (const role of ['anon', 'authenticated', 'service_role']) {
          const { rows } = await db.query('SELECT has_function_privilege($1, $2, \'EXECUTE\') AS allowed', [role, signature])
          expect(rows[0].allowed).toBe(role === 'service_role')
        }
      }
    })
  })

  it('uses a fixed empty search path for the SECURITY DEFINER commit function', async () => {
    await asAdmin(async (db) => {
      expect((await db.query('SELECT prosecdef, proconfig FROM pg_proc WHERE oid = $1::regprocedure', [rpcSignature])).rows)
        .toEqual([{ prosecdef: true, proconfig: ['search_path=""'] }])
    })
  })
})

describe('atomic preview state commits', () => {
  it('commits the state, revision, timestamp and receipt together', async () => {
    const { actor, session } = await arrange()
    await asRole('service_role', null, async (db) => {
      await db.query(`UPDATE mission_control_preview_sessions SET updated_at = now() - interval '1 day' WHERE id = $1`, [session])
      expect((await commit(db, session, actor)).rows).toEqual([{ revision: 1, patch: { value: 1 }, created: true }])
      expect((await db.query(`SELECT state, revision, updated_at > now() - interval '1 minute' AS updated
        FROM mission_control_preview_sessions WHERE id = $1`, [session])).rows)
        .toEqual([{ state: { value: 1 }, revision: 1, updated: true }])
      expect((await db.query('SELECT mutation_key, committed_revision, patch FROM mission_control_preview_mutations WHERE session_id = $1', [session])).rows)
        .toEqual([{ mutation_key: 'mutation-1', committed_revision: 1, patch: { value: 1 } }])
    })
  })

  it.each(['other actor', 'null actor', 'missing session', 'expired session'] as const)('rejects %s', async (reason) => {
    const { actor, otherActor, session } = await arrange()
    if (reason === 'expired session') {
      await asAdmin((db) => db.query('UPDATE mission_control_preview_sessions SET expires_at = clock_timestamp() WHERE id = $1', [session]))
    }
    await expect(asRole('service_role', null, (db) => commit(
      db, reason === 'missing session' ? randomUUID() : session,
      reason === 'other actor' ? otherActor : reason === 'null actor' ? null : actor,
    ))).rejects.toMatchObject({ code: '42501' })
  })

  it.each([1, -1, null])('rejects an incorrect or null expected revision (%s)', async (revision) => {
    const { actor, session } = await arrange()
    await expect(asRole('service_role', null, (db) => commit(db, session, actor, { revision })))
      .rejects.toMatchObject({ code: '40001' })
  })

  it('returns the original receipt before checking a stale revision, without overwriting state', async () => {
    const { actor, session } = await arrange()
    await asRole('service_role', null, async (db) => {
      await commit(db, session, actor)
      await commit(db, session, actor, { key: 'mutation-2', revision: 1, state: { value: 2 } })
      expect((await commit(db, session, actor, { state: { value: 99 }, patch: { value: 99 } })).rows)
        .toEqual([{ revision: 1, patch: { value: 1 }, created: false }])
      expect((await db.query('SELECT revision, state FROM mission_control_preview_sessions WHERE id = $1', [session])).rows)
        .toEqual([{ revision: 2, state: { value: 2 } }])
    })
  })

  it('checks ownership and expiry even when the mutation receipt already exists', async () => {
    const { actor, otherActor, session } = await arrange()
    await committedService((db) => commit(db, session, actor))
    await expect(asRole('service_role', null, (db) => commit(db, session, otherActor)))
      .rejects.toMatchObject({ code: '42501' })
    await asAdmin((db) => db.query('UPDATE mission_control_preview_sessions SET expires_at = clock_timestamp() WHERE id = $1', [session]))
    await expect(asRole('service_role', null, (db) => commit(db, session, actor)))
      .rejects.toMatchObject({ code: '42501' })
  })

  it.each(['', 'x'.repeat(201), null])('rejects invalid mutation key length (%s)', async (key) => {
    const { actor, session } = await arrange()
    await expect(asRole('service_role', null, (db) => commit(db, session, actor, { key })))
      .rejects.toMatchObject({ code: '22023' })
  })

  it.each([{ state: [] }, { state: null }, { state: 'text' }])('rejects non-object state ($state)', async ({ state }) => {
    const { actor, session } = await arrange()
    await expect(asRole('service_role', null, (db) => commit(db, session, actor, { state })))
      .rejects.toMatchObject({ code: '22023' })
  })

  it('rejects SQL NULL state and patch values without changing the session', async () => {
    const { actor, session } = await arrange()
    for (const [state, patch] of [[null, '{}'], ['{}', null]]) {
      await expect(asRole('service_role', null, (db) => db.query(commitSql, [session, actor, 'null', 0, state, patch])))
        .rejects.toMatchObject({ code: '22023' })
    }
    await asRole('service_role', null, async (db) => {
      expect((await db.query('SELECT state, revision FROM mission_control_preview_sessions WHERE id = $1', [session])).rows)
        .toEqual([{ state: { value: 0 }, revision: 0 }])
      expect((await db.query('SELECT * FROM mission_control_preview_mutations WHERE session_id = $1', [session])).rows).toEqual([])
    })
  })

  it('measures UTF-8 state and patch limits, accepting exact boundaries', async () => {
    const { actor, session } = await arrange()
    // jsonb text renders this object with a single space after the colon (9 bytes of framing).
    const state = { x: 'a'.repeat(262_144 - 9) }
    const patch = { x: 'a'.repeat(32_768 - 9) }
    await asRole('service_role', null, async (db) => {
      expect((await commit(db, session, actor, { key: 'x'.repeat(200), state, patch })).rows[0].created).toBe(true)
    })
    for (const options of [
      { state: { x: 'a'.repeat(262_144 - 8) } },
      { state: { x: 'é'.repeat(131_072) } },
      { patch: { x: 'a'.repeat(32_768 - 8) } },
      { patch: { x: 'é'.repeat(16_384) } },
    ]) {
      await expect(asRole('service_role', null, (db) => commit(db, session, actor, options)))
        .rejects.toMatchObject({ code: '22023' })
    }
  })

  it('commits concurrent duplicate attempts once', async () => {
    const { actor, session } = await arrange()
    const results = await Promise.all([
      committedService((db) => commit(db, session, actor)),
      committedService((db) => commit(db, session, actor)),
    ])
    expect(results.map((result) => result.rows[0].created).sort()).toEqual([false, true])
    expect(results.map((result) => result.rows[0].revision)).toEqual([1, 1])
    await asRole('service_role', null, async (db) => {
      expect((await db.query('SELECT revision FROM mission_control_preview_sessions WHERE id = $1', [session])).rows)
        .toEqual([{ revision: 1 }])
      expect((await db.query('SELECT * FROM mission_control_preview_mutations WHERE session_id = $1', [session])).rowCount).toBe(1)
    })
  })

  it('rejects one of two concurrent distinct mutations at the same revision', async () => {
    const { actor, session } = await arrange()
    const results = await Promise.allSettled([
      committedService((db) => commit(db, session, actor, { key: 'first' })),
      committedService((db) => commit(db, session, actor, { key: 'second' })),
    ])
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((result) => result.status === 'rejected'))
      .toEqual([expect.objectContaining({ reason: expect.objectContaining({ code: '40001' }) })])
    await asRole('service_role', null, async (db) => {
      expect((await db.query('SELECT revision FROM mission_control_preview_sessions WHERE id = $1', [session])).rows)
        .toEqual([{ revision: 1 }])
      expect((await db.query('SELECT * FROM mission_control_preview_mutations WHERE session_id = $1', [session])).rowCount).toBe(1)
    })
  })

  it('rejects a session that expires while waiting for its lock', async () => {
    const { actor, session } = await arrange()
    const locker = await getPool().connect()
    const waiter = await getPool().connect()
    try {
      await locker.query('BEGIN')
      await locker.query('SELECT id FROM mission_control_preview_sessions WHERE id = $1 FOR UPDATE', [session])
      await waiter.query('BEGIN')
      await waiter.query('SET LOCAL ROLE service_role')
      const { rows: [{ pid }] } = await waiter.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      const pending = commit(waiter, session, actor).then(() => null, (error: unknown) => error)
      let blocked = false
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const { rows } = await locker.query<{ blocked: boolean }>(
          'SELECT cardinality(pg_blocking_pids($1)) > 0 AS blocked', [pid],
        )
        if (rows[0].blocked) {
          blocked = true
          break
        }
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      expect(blocked).toBe(true)
      await locker.query('UPDATE mission_control_preview_sessions SET expires_at = clock_timestamp() WHERE id = $1', [session])
      await locker.query('COMMIT')
      expect(await pending).toMatchObject({ code: '42501' })
    } finally {
      await locker.query('ROLLBACK')
      await waiter.query('ROLLBACK')
      locker.release()
      waiter.release()
    }
  })
})
