import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'
import { asAdmin, asRole, closePool, getPool, seedUser, seedWorkspace } from './db'

afterAll(closePool)
const rpc = 'SELECT * FROM public.create_mission_control_preview_turn($1,$2,$3,$4,$5,$6,$7)'
const signature = 'public.create_mission_control_preview_turn(uuid,uuid,text,uuid,uuid,uuid,text)'
type Fixture = { actor: string; workspace: string; session: string; secondSession: string }
type Turn = { task_id: string; conversation_id: string; message_id: string; created: boolean; accepted_messages: number; remaining_messages: number; resets_at: Date }

async function arrange(): Promise<Fixture> {
  return asAdmin(async (db) => {
    const actor = await seedUser(db, { isStaff: true })
    const workspace = await seedWorkspace(db, actor)
    await db.query("UPDATE client_workspaces SET workspace_kind = 'mission_control_preview' WHERE id = $1", [workspace])
    const { rows } = await db.query(`INSERT INTO mission_control_preview_sessions(actor_user_id, workspace_id, seed_version, state, expires_at)
      SELECT $1, $2, 'mission-control-preview-v1', '{"clients":{"meranti-coffee":{},"lumen-health":{}}}', clock_timestamp() + interval '1 hour'
      FROM generate_series(1,2) RETURNING id`, [actor, workspace])
    return { actor, workspace, session: rows[0].id, secondSession: rows[1].id }
  })
}

function turn(db: PoolClient, f: Fixture, options: { request?: string; session?: string; conversation?: string; client?: string; instruction?: string } = {}) {
  return db.query<Turn>(rpc, [f.workspace, options.session ?? f.session, options.client ?? 'meranti-coffee', options.conversation ?? null,
    f.actor, options.request ?? randomUUID(), options.instruction ?? 'Draft a short coffee update'])
}

async function committed<T>(fn: (db: PoolClient) => Promise<T>) {
  const db = await getPool().connect()
  try {
    await db.query('BEGIN')
    await db.query('SET LOCAL ROLE service_role')
    const result = await fn(db)
    await db.query('COMMIT')
    return result
  } finally { await db.query('ROLLBACK'); db.release() }
}

async function finish(id: string) {
  await asAdmin((db) => db.query("UPDATE agent_tasks SET status = 'completed' WHERE id = $1", [id]))
}

describe('atomic preview turns and account quota', () => {
  it('accepts ten across sessions and refreshes, rejects eleven, and returns the UTC reset', async () => {
    const f = await arrange()
    let reset: Date | undefined
    for (let n = 1; n <= 10; n++) {
      const { rows: [receipt] } = await committed((db) => turn(db, f, { session: n % 2 ? f.session : f.secondSession }))
      expect(receipt).toMatchObject({ created: true, accepted_messages: n, remaining_messages: 10 - n })
      expect(receipt.resets_at.toISOString()).toMatch(/T00:00:00.000Z$/)
      if (reset) expect(receipt.resets_at).toEqual(reset)
      reset = receipt.resets_at
      await finish(receipt.task_id)
    }
    await expect(committed((db) => turn(db, f))).rejects.toMatchObject({ code: 'PM001' })
  })

  it('replays parallel requests once, including at the limit, with exact binding', async () => {
    const f = await arrange()
    const request = randomUUID()
    const results = await Promise.all([committed((db) => turn(db, f, { request })), committed((db) => turn(db, f, { request }))])
    expect(results.map((r) => r.rows[0].created).sort()).toEqual([false, true])
    const first = results[0].rows[0]
    expect(results[1].rows[0].task_id).toBe(first.task_id)
    expect(results.map((r) => r.rows[0].accepted_messages)).toEqual([1, 1])
    for (const options of [{ session: f.secondSession }, { client: 'lumen-health' }, { instruction: 'Different' }, { conversation: randomUUID() }]) {
      await expect(committed((db) => turn(db, f, { request, ...options }))).rejects.toMatchObject({ code: '23514' })
    }
    await asAdmin((db) => db.query('UPDATE mission_control_preview_daily_usage SET accepted_messages = 10 WHERE actor_user_id = $1', [f.actor]))
    const replay = await committed((db) => turn(db, f, { request }))
    expect(replay.rows[0]).toMatchObject({ task_id: first.task_id, created: false, accepted_messages: 10, remaining_messages: 0 })
  })

  it('allows one active winner across parallel sessions, and frees capacity on completion', async () => {
    const f = await arrange()
    const results = await Promise.allSettled([committed((db) => turn(db, f)), committed((db) => turn(db, f, { session: f.secondSession }))])
    const winners = results.filter((r) => r.status === 'fulfilled')
    expect(winners).toHaveLength(1)
    expect(results.filter((r) => r.status === 'rejected')).toEqual([expect.objectContaining({ reason: expect.objectContaining({ code: 'PM002' }) })])
    await finish(winners[0].value.rows[0].task_id)
    expect((await committed((db) => turn(db, f))).rows[0]).toMatchObject({ accepted_messages: 2 })
  })

  it('returns the same active-turn error when reusing an active conversation', async () => {
    const f = await arrange()
    const first = (await committed((db) => turn(db, f))).rows[0]
    await expect(committed((db) => turn(db, f, { conversation: first.conversation_id }))).rejects.toMatchObject({ code: 'PM002' })
  })

  it('validates every supplied conversation identity and instruction boundary', async () => {
    const f = await arrange()
    const other = await arrange()
    const first = (await committed((db) => turn(db, f))).rows[0]
    await finish(first.task_id)
    for (const [fixture, options] of [
      [f, { session: f.secondSession }], [f, { client: 'lumen-health' }], [other, {}],
    ] as const) {
      await expect(committed((db) => turn(db, fixture, { ...options, conversation: first.conversation_id }))).rejects.toMatchObject({ code: '23514' })
    }
    for (const instruction of ['', '   ', 'a'.repeat(4001)]) {
      await expect(committed((db) => turn(db, f, { instruction }))).rejects.toMatchObject({ code: '22023' })
    }
    await expect(committed((db) => turn(db, f, { client: 'unknown' }))).rejects.toMatchObject({ code: '22023' })
    const next = (await committed((db) => turn(db, f, { conversation: first.conversation_id, instruction: ' a '.repeat(1333).trim() }))).rows[0]
    expect(next.conversation_id).toBe(first.conversation_id)
  })

  it('rolls back quota, conversation, message and task when the transaction fails', async () => {
    const f = await arrange()
    await expect(committed(async (db) => { await turn(db, f); await db.query('SELECT 1 / 0') })).rejects.toMatchObject({ code: '22012' })
    await asRole('service_role', null, async (db) => {
      expect((await db.query('SELECT * FROM mission_control_preview_daily_usage WHERE actor_user_id = $1', [f.actor])).rowCount).toBe(0)
      expect((await db.query('SELECT * FROM agent_conversations WHERE workspace_id = $1', [f.workspace])).rowCount).toBe(0)
    })
    expect((await committed((db) => turn(db, f))).rows[0].accepted_messages).toBe(1)
  })

  it('fails closed for missing identities, other actors, standard anchors and expired sessions', async () => {
    const f = await arrange()
    const other = await arrange()
    const args = [f.workspace, f.session, 'meranti-coffee', null, f.actor, randomUUID(), 'Hello']
    for (const index of [0, 1, 4, 5]) {
      const invalid = [...args]; invalid[index] = null
      await expect(committed((db) => db.query(rpc, invalid))).rejects.toMatchObject({ code: '22004' })
    }
    await expect(committed((db) => turn(db, { ...f, actor: other.actor }))).rejects.toMatchObject({ code: '42501' })
    await asAdmin((db) => db.query("UPDATE client_workspaces SET workspace_kind = 'standard' WHERE id = $1", [f.workspace]))
    await expect(committed((db) => turn(db, f))).rejects.toMatchObject({ code: '42501' })
    await asAdmin(async (db) => {
      await db.query("UPDATE client_workspaces SET workspace_kind = 'mission_control_preview' WHERE id = $1", [f.workspace])
      await db.query('UPDATE mission_control_preview_sessions SET expires_at = clock_timestamp() WHERE id = $1', [f.session])
    })
    await expect(committed((db) => turn(db, f))).rejects.toMatchObject({ code: 'PM003' })
  })

  it('keeps the RPC and usage private, including Supabase default grants', async () => {
    for (const role of ['anon', 'authenticated'] as const) {
      await asAdmin(async (db) => {
        expect((await db.query('SELECT has_function_privilege($1,$2,\'EXECUTE\') AS allowed', [role, signature])).rows[0].allowed).toBe(false)
      })
      await expect(asRole(role, null, (db) => db.query('SELECT * FROM mission_control_preview_daily_usage'))).rejects.toMatchObject({ code: '42501' })
    }
  })

  it('rejects a session that expires while waiting for the workspace lock', async () => {
    const f = await arrange()
    const locker = await getPool().connect()
    const waiter = await getPool().connect()
    try {
      await locker.query("UPDATE mission_control_preview_sessions SET expires_at = clock_timestamp() + interval '1 second' WHERE id = $1", [f.session])
      await locker.query('BEGIN')
      await locker.query('SELECT id FROM client_workspaces WHERE id = $1 FOR UPDATE', [f.workspace])
      await waiter.query('BEGIN')
      await waiter.query('SET LOCAL ROLE service_role')
      const { rows: [{ pid }] } = await waiter.query('SELECT pg_backend_pid() AS pid')
      const pending = turn(waiter, f).then(() => null, (error: unknown) => error)
      let blocked = false
      for (let n = 0; n < 100; n++) {
        blocked = (await locker.query('SELECT cardinality(pg_blocking_pids($1)) > 0 AS blocked', [pid])).rows[0].blocked
        if (blocked) break
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      expect(blocked).toBe(true)
      await locker.query('SELECT pg_sleep(GREATEST(0, EXTRACT(EPOCH FROM (expires_at - clock_timestamp()))) + 0.02) FROM mission_control_preview_sessions WHERE id = $1', [f.session])
      await locker.query('COMMIT')
      expect(await pending).toMatchObject({ code: 'PM003' })
    } finally {
      await locker.query('ROLLBACK'); await waiter.query('ROLLBACK')
      locker.release(); waiter.release()
    }
  })

  it('uses UTC for quota and reset even when the database session is in another time zone', async () => {
    const f = await arrange()
    await committed(async (db) => {
      await db.query("SET LOCAL TIME ZONE 'Pacific/Kiritimati'")
      const receipt = (await turn(db, f)).rows[0]
      const { rows: [clock] } = await db.query("SELECT (clock_timestamp() AT TIME ZONE 'UTC')::date::text AS day, (((clock_timestamp() AT TIME ZONE 'UTC')::date + 1)::timestamp AT TIME ZONE 'UTC') AS reset")
      const { rows: [usage] } = await db.query('SELECT usage_date::text FROM mission_control_preview_daily_usage WHERE actor_user_id = $1', [f.actor])
      expect(usage.usage_date).toBe(clock.day)
      expect(receipt.resets_at).toEqual(clock.reset)
    })
  })

  it('blocks the generic RPC on preview anchors and retains normal turn creation', async () => {
    const f = await arrange()
    const normal = await asAdmin((db) => seedWorkspace(db, f.actor))
    const generic = 'SELECT * FROM create_agent_turn($1::uuid,null::uuid,$2::uuid,$3::uuid,$4::text)'
    await expect(committed((db) => db.query(generic, [f.workspace, f.actor, randomUUID(), 'Hello']))).rejects.toMatchObject({ code: '42501' })
    expect((await committed((db) => db.query(generic, [normal, f.actor, randomUUID(), 'Hello']))).rows[0].created).toBe(true)
  })

  it('rejects direct effects and approvals at the database boundary', async () => {
    const f = await arrange()
    const receipt = (await committed((db) => turn(db, f))).rows[0]
    // The private ledger also denies service_role direct writes; use its owning role to prove the trigger independently.
    await expect(asAdmin((db) => db.query(`INSERT INTO agent_runtime.effects(task_id,workspace_id,actor_user_id,tool_call_id,tool_name,tool_version,canonical_args_hash,state,provider_idempotency_key)
      VALUES ($1,$2,$3,'call','publish',1,'hash','pending',$4)`, [receipt.task_id, f.workspace, f.actor, randomUUID()]))).rejects.toMatchObject({ code: '23514' })
    await expect(committed((db) => db.query(`INSERT INTO agent_approval_requests(task_id,workspace_id,requested_by,tool_call_id,action_type,safe_summary,action_hash,expires_at)
      VALUES ($1,$2,$3,'call','publish','summary','hash',clock_timestamp() + interval '1 hour')`, [receipt.task_id, f.workspace, f.actor]))).rejects.toMatchObject({ code: '23514' })
  })

  it('hides all preview runtime history from owner and staff browsers while keeping normal history', async () => {
    const f = await arrange()
    const preview = (await committed((db) => turn(db, f))).rows[0]
    const staff = await asAdmin((db) => seedUser(db, { isStaff: true }))
    const normal = await asAdmin(async (db) => {
      const workspace = await seedWorkspace(db, f.actor)
      const result = await db.query('SELECT * FROM create_agent_turn($1::uuid,null::uuid,$2::uuid,$3::uuid,$4::text)', [workspace, f.actor, randomUUID(), 'Hello'])
      const task = result.rows[0].task_id
      for (const [taskId, workspaceId] of [[preview.task_id, f.workspace], [task, workspace]]) {
        await db.query(`INSERT INTO agent_task_inputs(workspace_id,task_id,wait_sequence,client_request_id,actor_user_id,content)
          VALUES ($1,$2,1,$3,$4,'{}')`, [workspaceId, taskId, randomUUID(), f.actor])
      }
      // Represent legacy preview approval history that predates the insert guard.
      await db.query('BEGIN')
      try {
        await db.query('ALTER TABLE agent_approval_requests DISABLE TRIGGER preview_task_no_approval')
        for (const [taskId, workspaceId] of [[preview.task_id, f.workspace], [task, workspace]]) {
          await db.query(`INSERT INTO agent_approval_requests(workspace_id,task_id,requested_by,tool_call_id,action_type,safe_summary,action_hash,expires_at)
            VALUES ($1,$2,$3,'history','publish','summary','hash',clock_timestamp() + interval '1 hour')`, [workspaceId, taskId, f.actor])
        }
        await db.query('ALTER TABLE agent_approval_requests ENABLE TRIGGER preview_task_no_approval')
        await db.query('COMMIT')
      } catch (error) { await db.query('ROLLBACK'); throw error }
      return workspace
    })
    for (const actor of [f.actor, staff]) {
      await asRole('authenticated', actor, async (db) => {
        for (const table of ['agent_conversations', 'agent_messages', 'agent_tasks', 'agent_task_events', 'agent_task_inputs', 'agent_approval_requests']) {
          expect((await db.query(`SELECT * FROM ${table} WHERE workspace_id = $1`, [f.workspace])).rows).toEqual([])
          const normalCount = (await db.query(`SELECT * FROM ${table} WHERE workspace_id = $1`, [normal])).rowCount
          expect(normalCount, table).toBeGreaterThan(0)
        }
      })
    }
  })
})
