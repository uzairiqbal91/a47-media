import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'
import {
  asAdmin,
  asRole,
  closePool,
  getPool,
  pgErrorCode,
  seedUser,
  seedWorkspace,
} from './db'

const PUBLIC_AGENT_TABLES = [
  'agent_tasks',
  'agent_messages',
  'agent_task_events',
  'agent_approval_requests',
  'agent_task_inputs',
] as const

const CLIENT_READABLE_TABLES = [...PUBLIC_AGENT_TABLES, 'credit_transactions'] as const

const SERVICE_ONLY_RPCS = [
  'create_agent_turn',
  'bind_agent_workflow_run',
  'acquire_agent_compute_slot',
  'release_agent_compute_slot',
  'begin_agent_wait',
  'mark_agent_task_terminal',
  'request_agent_cancellation',
  'decide_agent_approval',
  'record_agent_task_input',
  'record_agent_approval_resume_attempt',
  'record_agent_input_resume_attempt',
  'claim_agent_effect',
  'begin_agent_effect_submission',
  'claim_agent_effect_operation',
  'begin_agent_effect_operation_submission',
  'transition_agent_effect',
  'transition_agent_effect_operation',
] as const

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

async function seedClaimedEffect(toolCallId: string): Promise<{ id: string; claimToken: string }> {
  const fixture = await asAdmin(async (db) => {
    const actor = await seedUser(db, { isStaff: true })
    const workspace = await seedWorkspace(db, actor)
    const { rows: conversation } = await db.query<{ id: string }>(
      `INSERT INTO agent_conversations (workspace_id, started_by) VALUES ($1, $2) RETURNING id`,
      [workspace, actor],
    )
    const { rows: task } = await db.query<{ id: string }>(
      `INSERT INTO agent_tasks
        (workspace_id, triggered_by, trigger_type, conversation_id, status, task_type,
         runtime, runtime_version)
       VALUES ($1, $2, 'chat', $3, 'running', 'agent_turn', 'workflow-agent-v1', 1)
       RETURNING id`,
      [workspace, actor, conversation[0].id],
    )
    return { taskId: task[0].id }
  })

  return serviceConnection(async (db) => {
    const { rows } = await db.query<{
      claim_agent_effect: { id: string; claim_token: string }
    }>(
      `SELECT public.claim_agent_effect(
         $1, $2, 'research_topic', 1, 'sha256:args', $3, 'worker-1'
       )`,
      [fixture.taskId, toolCallId, `provider-${crypto.randomUUID()}`],
    )
    return {
      id: rows[0].claim_agent_effect.id,
      claimToken: rows[0].claim_agent_effect.claim_token,
    }
  })
}

afterAll(closePool)

describe('agent runtime grants and RLS', () => {
  it('gives authenticated users SELECT-only table privileges and no credit-transaction writes', async () => {
    await asAdmin(async (db) => {
      for (const table of CLIENT_READABLE_TABLES) {
        const { rows } = await db.query<{
          select: boolean
          insert: boolean
          update: boolean
          delete: boolean
          truncate: boolean
        }>(
          `SELECT
             has_table_privilege('authenticated', $1, 'SELECT') AS select,
             has_table_privilege('authenticated', $1, 'INSERT') AS insert,
             has_table_privilege('authenticated', $1, 'UPDATE') AS update,
             has_table_privilege('authenticated', $1, 'DELETE') AS delete,
             has_table_privilege('authenticated', $1, 'TRUNCATE') AS truncate`,
          [`public.${table}`],
        )
        expect(rows[0], table).toEqual({
          select: true,
          insert: false,
          update: false,
          delete: false,
          truncate: false,
        })
      }
    })
  })

  it('does not expose the private effect ledger to anon or authenticated', async () => {
    await asAdmin(async (db) => {
      for (const role of ['anon', 'authenticated']) {
        const { rows } = await db.query<{
          schema_usage: boolean
          select: boolean
          insert: boolean
          update: boolean
          delete: boolean
        }>(
          `SELECT
             has_schema_privilege($1, 'agent_runtime', 'USAGE') AS schema_usage,
             has_table_privilege($1, 'agent_runtime.effects', 'SELECT') AS select,
             has_table_privilege($1, 'agent_runtime.effects', 'INSERT') AS insert,
             has_table_privilege($1, 'agent_runtime.effects', 'UPDATE') AS update,
             has_table_privilege($1, 'agent_runtime.effects', 'DELETE') AS delete`,
          [role],
        )
        expect(rows[0], role).toEqual({
          schema_usage: false,
          select: false,
          insert: false,
          update: false,
          delete: false,
        })
      }

      const { rows } = await db.query<{ can_create: boolean; has_default_table_grant: boolean }>(
        `SELECT
           has_schema_privilege('agent_runtime_role', 'agent_runtime', 'CREATE') AS can_create,
           EXISTS (
             SELECT 1
               FROM pg_default_acl d
               CROSS JOIN LATERAL aclexplode(d.defaclacl) acl
               JOIN pg_roles r ON r.oid = acl.grantee
               JOIN pg_namespace n ON n.oid = d.defaclnamespace
              WHERE n.nspname = 'agent_runtime'
                AND d.defaclobjtype = 'r'
                AND r.rolname = 'agent_runtime_role'
           ) AS has_default_table_grant`,
      )
      expect(rows[0]).toEqual({ can_create: false, has_default_table_grant: false })

      for (const table of ['effects', 'effect_operations']) {
        const { rows: privileges } = await db.query<{
          select: boolean
          insert: boolean
          update: boolean
          delete: boolean
        }>(
          `SELECT
             has_table_privilege('agent_runtime_role', $1, 'SELECT') AS select,
             has_table_privilege('agent_runtime_role', $1, 'INSERT') AS insert,
             has_table_privilege('agent_runtime_role', $1, 'UPDATE') AS update,
             has_table_privilege('agent_runtime_role', $1, 'DELETE') AS delete`,
          [`agent_runtime.${table}`],
        )
        expect(privileges[0], table).toEqual({
          select: true,
          insert: false,
          update: false,
          delete: false,
        })
      }
    })
  })

  it('makes every production mutation RPC executable only by service_role', async () => {
    // create_agent_turn has three legitimate overloads (5-/6-/8-arg) so deployed callers
    // stay valid. Privilege is the property under test — assert it on every overload, and
    // pin the expected count so a fourth overload still has to be acknowledged here.
    const EXPECTED_OVERLOADS: Partial<Record<(typeof SERVICE_ONLY_RPCS)[number], number>> = {
      create_agent_turn: 3,
    }

    await asAdmin(async (db) => {
      for (const rpc of SERVICE_ONLY_RPCS) {
        const { rows } = await db.query<{
          anon: boolean
          authenticated: boolean
          service_role: boolean
          owner: string
        }>(
          `SELECT
             has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
             has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated,
             has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role,
             pg_get_userbyid(p.proowner) AS owner
           FROM pg_proc p
           JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public' AND p.proname = $1
          ORDER BY p.oid`,
          [rpc],
        )
        expect(rows, `${rpc} overload count`).toHaveLength(EXPECTED_OVERLOADS[rpc] ?? 1)
        for (const [index, row] of rows.entries()) {
          expect(row, `${rpc} overload ${index}`).toEqual({
            anon: false,
            authenticated: false,
            service_role: true,
            owner: 'postgres',
          })
        }
      }
    })
  })

  it('authorized clients can select runtime rows but cannot mutate them', async () => {
    const fixture = await asAdmin(async (db) => {
      const owner = await seedUser(db, { isStaff: true })
      const workspace = await seedWorkspace(db, owner)
      const { rows: conversation } = await db.query<{ id: string }>(
        `INSERT INTO agent_conversations (workspace_id, started_by) VALUES ($1, $2) RETURNING id`,
        [workspace, owner],
      )
      const { rows: task } = await db.query<{ id: string }>(
        `INSERT INTO agent_tasks
          (workspace_id, triggered_by, trigger_type, conversation_id, status, task_type, runtime, runtime_version)
         VALUES ($1, $2, 'chat', $3, 'queued', 'agent_turn', 'workflow-agent-v1', 1) RETURNING id`,
        [workspace, owner, conversation[0].id],
      )
      await db.query(
        `INSERT INTO agent_messages
          (conversation_id, workspace_id, role, content, sender_id, task_id, event_key)
         VALUES ($1, $2, 'user', 'hello', $3, $4, 'user:initial')`,
        [conversation[0].id, workspace, owner, task[0].id],
      )
      await db.query(
        `INSERT INTO agent_task_events (workspace_id, task_id, event_key, event_type)
         VALUES ($1, $2, 'task:created', 'task_created')`,
        [workspace, task[0].id],
      )
      const { rows: approval } = await db.query<{ id: string }>(
        `INSERT INTO agent_approval_requests
          (workspace_id, task_id, tool_call_id, action_type, safe_summary, action_hash,
           requested_by, expires_at)
         VALUES ($1, $2, 'publish-1', 'publish_content', 'Publish draft', 'sha256:draft',
                 $3, now() + interval '1 hour') RETURNING id`,
        [workspace, task[0].id, owner],
      )
      const { rows: input } = await db.query<{ id: string }>(
        `INSERT INTO agent_task_inputs
          (workspace_id, task_id, wait_sequence, client_request_id, actor_user_id, content)
         VALUES ($1, $2, 1, $3, $4, '{"text":"continue"}'::jsonb) RETURNING id`,
        [workspace, task[0].id, crypto.randomUUID(), owner],
      )
      await db.query(`INSERT INTO credits (publisher_id, balance) VALUES ($1, 20)`, [owner])
      const { rows: credit } = await db.query<{ id: string }>(
        `INSERT INTO credit_transactions
          (publisher_id, type, amount, description, balance_after)
         VALUES ($1, 'deduction', -1, 'test', 19) RETURNING id`,
        [owner],
      )
      const ids = await db.query<{ table_name: string; id: string }>(
        `SELECT 'agent_tasks' AS table_name, $1::uuid AS id
         UNION ALL SELECT 'agent_messages', id FROM agent_messages WHERE task_id = $1
         UNION ALL SELECT 'agent_task_events', id FROM agent_task_events WHERE task_id = $1`,
        [task[0].id],
      )
      return {
        owner,
        rows: Object.fromEntries([
          ...ids.rows.map((row) => [row.table_name, row.id]),
          ['agent_approval_requests', approval[0].id],
          ['agent_task_inputs', input[0].id],
          ['credit_transactions', credit[0].id],
        ]) as Record<(typeof CLIENT_READABLE_TABLES)[number], string>,
      }
    })

    for (const table of CLIENT_READABLE_TABLES) {
      const selected = await asRole('authenticated', fixture.owner, (db) =>
        db.query(`SELECT id FROM ${table} WHERE id = $1`, [fixture.rows[table]]),
      )
      expect(selected.rows, table).toHaveLength(1)

      for (const statement of [
        `INSERT INTO ${table} DEFAULT VALUES`,
        `UPDATE ${table} SET id = id WHERE id = $1`,
        `DELETE FROM ${table} WHERE id = $1`,
      ]) {
        const error = await asRole('authenticated', fixture.owner, (db) =>
          db.query(statement, statement.includes('$1') ? [fixture.rows[table]] : [])
            .then(() => null)
            .catch((caught: unknown) => caught),
        )
        expect(pgErrorCode(error), `${table}: ${statement}`).toBe('42501')
      }
    }
  })

  it('rejects an effect operation that skips directly from absence to a terminal state', async () => {
    const fixture = await asAdmin(async (db) => {
      const actor = await seedUser(db, { isStaff: true })
      const workspace = await seedWorkspace(db, actor)
      const { rows: conversation } = await db.query<{ id: string }>(
        `INSERT INTO agent_conversations (workspace_id, started_by) VALUES ($1, $2) RETURNING id`,
        [workspace, actor],
      )
      const { rows: task } = await db.query<{ id: string }>(
        `INSERT INTO agent_tasks
          (workspace_id, triggered_by, trigger_type, conversation_id, status, task_type,
           runtime, runtime_version)
         VALUES ($1, $2, 'chat', $3, 'running', 'agent_turn', 'workflow-agent-v1', 1)
         RETURNING id`,
        [workspace, actor, conversation[0].id],
      )
      return { taskId: task[0].id }
    })

    const error = await serviceConnection(async (db) => {
      const { rows } = await db.query<{
        claim_agent_effect: { id: string; claim_token: string }
      }>(
        `SELECT public.claim_agent_effect(
           $1, 'tool-1', 'research_topic', 1, 'sha256:args', 'provider-key-1', 'worker-1'
         )`,
        [fixture.taskId],
      )
      return db.query(
        `SELECT public.transition_agent_effect_operation(
           $1, 'submit', NULL, 'succeeded', 'external-1', NULL, NULL, NULL, $2, NULL
         )`,
        [rows[0].claim_agent_effect.id, rows[0].claim_agent_effect.claim_token],
      ).then(() => null).catch((caught: unknown) => caught)
    })
    expect(pgErrorCode(error)).toBe('P0002')
  })

  it('rejects resubmitting a parent effect after an indeterminate external outcome', async () => {
    const effect = await seedClaimedEffect('parent-indeterminate')

    await serviceConnection(async (db) => {
      await db.query(
        `SELECT public.begin_agent_effect_submission($1, 'worker-1', $2)`,
        [effect.id, effect.claimToken],
      )
      await db.query(
        `SELECT public.transition_agent_effect(
           $1, 'claimed', 'submitted', 'worker-1', 'external-1', NULL, NULL, NULL,
           NULL, NULL, NULL, $2
         )`,
        [effect.id, effect.claimToken],
      )
      await db.query(
        `SELECT public.transition_agent_effect($1, 'submitted', 'indeterminate')`,
        [effect.id],
      )
      const error = await db.query(
        `SELECT public.transition_agent_effect($1, 'indeterminate', 'submitted')`,
        [effect.id],
      ).then(() => null).catch((caught: unknown) => caught)

      expect(pgErrorCode(error)).toBe('23514')
    })

    await asAdmin(async (db) => {
      const { rows } = await db.query<{ state: string }>(
        `SELECT state FROM agent_runtime.effects WHERE id = $1`,
        [effect.id],
      )
      expect(rows[0].state).toBe('indeterminate')
    })
  })

  it('rejects resubmitting a child operation after an indeterminate external outcome', async () => {
    const effect = await seedClaimedEffect('child-indeterminate')

    await serviceConnection(async (db) => {
      const { rows } = await db.query<{
        claim_agent_effect_operation: { claim_token: string }
      }>(
        `SELECT public.claim_agent_effect_operation($1, 'submit', $2, 120)`,
        [effect.id, effect.claimToken],
      )
      const claimToken = rows[0].claim_agent_effect_operation.claim_token
      await db.query(
        `SELECT public.begin_agent_effect_operation_submission($1, 'submit', $2, $3)`,
        [effect.id, effect.claimToken, claimToken],
      )
      await db.query(
        `SELECT public.transition_agent_effect_operation(
           $1, 'submit', 'claimed', 'submitted', 'external-1', NULL, NULL, NULL, $2, $3
         )`,
        [effect.id, effect.claimToken, claimToken],
      )
      await db.query(
        `SELECT public.transition_agent_effect_operation(
           $1, 'submit', 'submitted', 'indeterminate', NULL, NULL, NULL, NULL, $2, NULL
         )`,
        [effect.id, effect.claimToken],
      )
      const error = await db.query(
        `SELECT public.transition_agent_effect_operation(
           $1, 'submit', 'indeterminate', 'submitted', NULL, NULL, NULL, NULL, $2, NULL
         )`,
        [effect.id, effect.claimToken],
      ).then(() => null).catch((caught: unknown) => caught)

      expect(pgErrorCode(error)).toBe('23514')
    })

    await asAdmin(async (db) => {
      const { rows } = await db.query<{ state: string }>(
        `SELECT state FROM agent_runtime.effect_operations
          WHERE effect_id = $1 AND operation_key = 'submit'`,
        [effect.id],
      )
      expect(rows[0].state).toBe('indeterminate')
    })
  })
})

describe('atomic credit effect identity', () => {
  it('charges once when two deductions race with the same dedupe id', async () => {
    const fixture = await asAdmin(async (db) => {
      const publisher = await seedUser(db)
      await db.query(`INSERT INTO credits (publisher_id, balance) VALUES ($1, 20)`, [publisher])
      return { publisher, dedupeId: crypto.randomUUID() }
    })

    const results = await Promise.all(
      Array.from({ length: 2 }, () =>
        serviceConnection(async (db) => {
          const { rows } = await db.query<{ balance: number }>(
            `SELECT public.deduct_credits($1, 7, 'effect charge', NULL, $2) AS balance`,
            [fixture.publisher, fixture.dedupeId],
          )
          return rows[0].balance
        }),
      ),
    )

    expect(results.sort((a, b) => a - b)).toEqual([-1, 13])
    await asAdmin(async (db) => {
      const { rows } = await db.query<{ balance: number; charges: string }>(
        `SELECT c.balance,
                count(t.id) FILTER (WHERE t.type = 'deduction' AND t.dedupe_id = $2)::text AS charges
           FROM credits c
           LEFT JOIN credit_transactions t ON t.publisher_id = c.publisher_id
          WHERE c.publisher_id = $1
          GROUP BY c.balance`,
        [fixture.publisher, fixture.dedupeId],
      )
      expect(rows[0]).toEqual({ balance: 13, charges: '1' })
    })
  })

  it('returns the duplicate sentinel even when the remaining balance is below the original charge', async () => {
    const fixture = await asAdmin(async (db) => {
      const publisher = await seedUser(db)
      await db.query(`INSERT INTO credits (publisher_id, balance) VALUES ($1, 10)`, [publisher])
      return { publisher, dedupeId: crypto.randomUUID() }
    })

    await serviceConnection(async (db) => {
      const first = await db.query<{ balance: number }>(
        `SELECT public.deduct_credits($1, 7, 'effect charge', NULL, $2) AS balance`,
        [fixture.publisher, fixture.dedupeId],
      )
      const replay = await db.query<{ balance: number }>(
        `SELECT public.deduct_credits($1, 7, 'effect charge', NULL, $2) AS balance`,
        [fixture.publisher, fixture.dedupeId],
      )
      expect(first.rows[0].balance).toBe(3)
      expect(replay.rows[0].balance).toBe(-1)
    })
  })
})
