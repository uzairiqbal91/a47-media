import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'
import { asAdmin, asRole, closePool, getPool, pgErrorCode, seedUser, seedWorkspace } from './db'

/**
 * ENG-851 — the reconciler's read of the private effect ledger, against real Postgres.
 *
 * The reconciler used to read `agent_runtime.effects` over REST as service_role. That can never
 * work: PostgREST does not expose the schema and service_role has no USAGE on it. The first test
 * below pins that premise, so nobody "fixes" this by going back to a direct read. The rest pin the
 * replacement: a service-role-only SECURITY DEFINER function that returns only the rows the
 * reconciler acts on.
 *
 * The name is repeated here rather than imported from the reconciler (whose import graph pulls in
 * the Workflow runtime); `agent-runtime-not-read-over-rest.test.ts` pins the reconciler's constant
 * to this migration.
 */
const FN = 'list_agent_task_effects_to_observe'

async function serviceConnection<T>(fn: (db: PoolClient) => Promise<T>): Promise<T> {
  const db = await getPool().connect()
  try {
    await db.query('SET ROLE service_role')
    return await fn(db)
  } finally {
    await db.query('RESET ROLE').catch(() => {})
    db.release()
  }
}

async function seedTaskWithEffects(
  states: string[],
): Promise<{ taskId: string; effectIds: string[] }> {
  return asAdmin(async (db) => {
    const actor = await seedUser(db, { isStaff: true })
    const workspace = await seedWorkspace(db, actor)
    const { rows: task } = await db.query<{ id: string }>(
      `INSERT INTO agent_tasks
        (workspace_id, triggered_by, trigger_type, status, task_type, runtime, runtime_version,
         current_stage)
       VALUES ($1, $2, 'chat', 'running', 'agent_turn', 'workflow-agent-v1', 1, 'effect_submitted')
       RETURNING id`,
      [workspace, actor],
    )
    const effectIds: string[] = []
    for (const [index, state] of states.entries()) {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO agent_runtime.effects
          (task_id, tool_call_id, workspace_id, actor_user_id, tool_name, tool_version,
           canonical_args_hash, state, provider_idempotency_key,
           claim_attempts, submit_attempts, cancel_attempts, reconcile_attempts,
           quoted_credits, deducted_credits, refunded_credits, settled_credits,
           created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'research_topic', 1, 'sha256:args', $5, $6,
                 0, 0, 0, 0, 0, 0, 0, 0,
                 now() - make_interval(secs => $7), now())
         RETURNING id`,
        [
          task[0].id,
          `call-${index}`,
          workspace,
          actor,
          state,
          `provider-${crypto.randomUUID()}`,
          states.length - index,
        ],
      )
      effectIds.push(rows[0].id)
    }
    return { taskId: task[0].id, effectIds }
  })
}

afterAll(closePool)

describe('reconciler effect read (ENG-851)', () => {
  it('service_role cannot read the ledger directly, so a REST read was never going to work', async () => {
    const { taskId } = await seedTaskWithEffects(['indeterminate'])

    const error = await serviceConnection((db) =>
      db.query(`SELECT id, state FROM agent_runtime.effects WHERE task_id = $1`, [taskId])
        .then(() => null)
        .catch((caught: unknown) => caught),
    )
    expect(pgErrorCode(error)).toBe('42501')

    await asAdmin(async (db) => {
      const { rows } = await db.query<{ usage: boolean }>(
        `SELECT has_schema_privilege('service_role', 'agent_runtime', 'USAGE') AS usage`,
      )
      expect(rows[0].usage).toBe(false)
    })
  })

  it('returns the task\'s submitted and indeterminate effects to service_role, and nothing else', async () => {
    const mine = await seedTaskWithEffects(['submitted', 'succeeded', 'indeterminate', 'claimed', 'failed'])
    const other = await seedTaskWithEffects(['submitted', 'indeterminate'])

    const rows = await serviceConnection(async (db) => {
      const result = await db.query<{ id: string; state: string }>(
        `SELECT id, state FROM public.${FN}($1)`,
        [mine.taskId],
      )
      return result.rows
    })

    expect(rows).toEqual([
      { id: mine.effectIds[0], state: 'submitted' },
      { id: mine.effectIds[2], state: 'indeterminate' },
    ])
    expect(rows.map((row) => row.id)).not.toContain(other.effectIds[0])

    const none = await serviceConnection((db) =>
      db.query(`SELECT * FROM public.${FN}($1)`, [crypto.randomUUID()]),
    )
    expect(none.rows).toEqual([])
  })

  it('is SECURITY DEFINER with a pinned search_path, owned by postgres, and executable by service_role only', async () => {
    await asAdmin(async (db) => {
      const { rows } = await db.query<{
        secdef: boolean
        config: string[] | null
        owner: string
        anon: boolean
        authenticated: boolean
        service_role: boolean
      }>(
        `SELECT p.prosecdef AS secdef,
                p.proconfig AS config,
                pg_get_userbyid(p.proowner) AS owner,
                has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
                has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated,
                has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role
           FROM pg_proc p
           JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public' AND p.proname = $1`,
        [FN],
      )
      expect(rows).toEqual([{
        secdef: true,
        config: ['search_path=""'],
        owner: 'postgres',
        anon: false,
        authenticated: false,
        service_role: true,
      }])
    })
  })

  it('refuses anon and authenticated callers', async () => {
    const { taskId } = await seedTaskWithEffects(['indeterminate'])
    const owner = await asAdmin((db) => seedUser(db, { isStaff: true }))

    for (const [role, userId] of [['anon', null], ['authenticated', owner]] as const) {
      const error = await asRole(role, userId, (db) =>
        db.query(`SELECT * FROM public.${FN}($1)`, [taskId])
          .then(() => null)
          .catch((caught: unknown) => caught),
      )
      expect(pgErrorCode(error), role).toBe('42501')
    }
  })
})
