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

type Turn = { task_id: string; message_id: string; created: boolean }

async function seedConversation(db: PoolClient, workspaceId: string, startedBy: string) {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO agent_conversations (workspace_id, started_by)
       VALUES ($1, $2) RETURNING id`,
    [workspaceId, startedBy],
  )
  return rows[0].id
}

async function createTurn(
  db: PoolClient,
  input: {
    workspaceId: string
    conversationId: string
    actorUserId: string
    clientRequestId: string
    instruction?: string
  },
): Promise<Turn> {
  const { rows } = await db.query<Turn>(
    `SELECT * FROM public.create_agent_turn($1, $2, $3, $4, $5)`,
    [
      input.workspaceId,
      input.conversationId,
      input.actorUserId,
      input.clientRequestId,
      input.instruction ?? 'Build the morning brief',
    ],
  )
  return rows[0]
}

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

async function waitForBackendLock(pid: number, timeoutMs = 1_500): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const { rows } = await getPool().query<{ wait_event_type: string | null }>(
      `SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1`,
      [pid],
    )
    if (rows[0]?.wait_event_type === 'Lock') return true
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  return false
}

async function seedRunningTaskWithSlot() {
  const fixture = await asAdmin(async (db) => {
    const actor = await seedUser(db, { isStaff: true })
    const workspace = await seedWorkspace(db, actor)
    const conversation = await seedConversation(db, workspace, actor)
    return { actor, workspace, conversation }
  })
  const task = await serviceConnection((db) =>
    createTurn(db, {
      workspaceId: fixture.workspace,
      conversationId: fixture.conversation,
      actorUserId: fixture.actor,
      clientRequestId: crypto.randomUUID(),
    }),
  )
  const claimOwner = `worker-${task.task_id}`
  const acquired = await serviceConnection(async (db) => {
    const { rows } = await db.query<{ acquire_agent_compute_slot: boolean }>(
      `SELECT public.acquire_agent_compute_slot($1, $2, 120)`,
      [task.task_id, claimOwner],
    )
    return rows[0].acquire_agent_compute_slot
  })
  if (!acquired) throw new Error('failed to arrange active compute slot')
  return { ...fixture, taskId: task.task_id, claimOwner }
}

afterAll(closePool)

describe('production WorkflowAgent task foundation', () => {
  it('atomically terminalizes a running task and releases its compute slot', async () => {
    const fixture = await seedRunningTaskWithSlot()

    await serviceConnection(async (db) => {
      const first = await db.query<{ mark_agent_task_terminal: boolean }>(
        `SELECT public.mark_agent_task_terminal($1, 'completed', $2::jsonb, NULL, NULL)`,
        [fixture.taskId, JSON.stringify({ summary: 'done' })],
      )
      const replay = await db.query<{ mark_agent_task_terminal: boolean }>(
        `SELECT public.mark_agent_task_terminal($1, 'completed', $2::jsonb, NULL, NULL)`,
        [fixture.taskId, JSON.stringify({ summary: 'done' })],
      )

      expect(first.rows[0].mark_agent_task_terminal).toBe(true)
      expect(replay.rows[0].mark_agent_task_terminal).toBe(false)
    })

    await asAdmin(async (db) => {
      const { rows } = await db.query<{
        status: string
        status_reason: string | null
        finished_at: string | null
        output: { summary: string } | null
        slots: string
      }>(
        `SELECT t.status, t.status_reason, t.finished_at, t.output,
                count(s.task_id)::text AS slots
           FROM agent_tasks t
           LEFT JOIN agent_workspace_compute_slots s ON s.task_id = t.id
          WHERE t.id = $1
          GROUP BY t.id`,
        [fixture.taskId],
      )
      expect(rows[0]).toMatchObject({
        status: 'completed',
        status_reason: null,
        output: { summary: 'done' },
        slots: '0',
      })
      expect(rows[0].finished_at).not.toBeNull()
    })
  })

  it('rejects nonterminal task statuses at the terminal transition boundary', async () => {
    const fixture = await seedRunningTaskWithSlot()

    await expect(serviceConnection((db) => db.query(
      `SELECT public.mark_agent_task_terminal($1, 'running', NULL, NULL, NULL)`,
      [fixture.taskId],
    ))).rejects.toMatchObject({ code: '22023' })
  })

  it('returns one task and one user message for a replayed client request id', async () => {
    const fixture = await asAdmin(async (db) => {
      const actor = await seedUser(db, { isStaff: true })
      const workspace = await seedWorkspace(db, actor)
      const conversation = await seedConversation(db, workspace, actor)
      return { actor, workspace, conversation, requestId: crypto.randomUUID() }
    })

    await serviceConnection(async (db) => {
      const first = await createTurn(db, {
        workspaceId: fixture.workspace,
        conversationId: fixture.conversation,
        actorUserId: fixture.actor,
        clientRequestId: fixture.requestId,
      })
      const replay = await createTurn(db, {
        workspaceId: fixture.workspace,
        conversationId: fixture.conversation,
        actorUserId: fixture.actor,
        clientRequestId: fixture.requestId,
      })

      expect(replay.task_id).toBe(first.task_id)
      expect(replay.message_id).toBe(first.message_id)
      expect(first.created).toBe(true)
      expect(replay.created).toBe(false)

      const counts = await db.query<{ tasks: string; messages: string }>(
        `SELECT
           (SELECT count(*) FROM agent_tasks WHERE id = $1)::text AS tasks,
           (SELECT count(*) FROM agent_messages WHERE task_id = $1 AND role = 'user')::text AS messages`,
        [first.task_id],
      )
      expect(counts.rows[0]).toEqual({ tasks: '1', messages: '1' })
    })
  })

  it('allows only one parallel nonterminal task per conversation', async () => {
    const fixture = await asAdmin(async (db) => {
      const actor = await seedUser(db, { isStaff: true })
      const workspace = await seedWorkspace(db, actor)
      const conversation = await seedConversation(db, workspace, actor)
      return { actor, workspace, conversation }
    })

    const attempts = await Promise.allSettled(
      [crypto.randomUUID(), crypto.randomUUID()].map((clientRequestId) =>
        serviceConnection((db) =>
          createTurn(db, {
            workspaceId: fixture.workspace,
            conversationId: fixture.conversation,
            actorUserId: fixture.actor,
            clientRequestId,
          }),
        ),
      ),
    )

    expect(attempts.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(attempts.filter((result) => result.status === 'rejected')).toHaveLength(1)
  })

  it('caps parallel active-compute leases at three per workspace', async () => {
    const fixture = await asAdmin(async (db) => {
      const actor = await seedUser(db, { isStaff: true })
      const workspace = await seedWorkspace(db, actor)
      const conversations: string[] = []
      for (let index = 0; index < 4; index += 1) {
        conversations.push(await seedConversation(db, workspace, actor))
      }
      return { actor, workspace, conversations }
    })

    const tasks = await Promise.all(
      fixture.conversations.map((conversationId) =>
        serviceConnection((db) =>
          createTurn(db, {
            workspaceId: fixture.workspace,
            conversationId,
            actorUserId: fixture.actor,
            clientRequestId: crypto.randomUUID(),
          }),
        ),
      ),
    )
    const claims = await Promise.all(
      tasks.map((task) =>
        serviceConnection(async (db) => {
          const { rows } = await db.query<{ acquire_agent_compute_slot: boolean }>(
            `SELECT public.acquire_agent_compute_slot($1, $2, 120)`,
            [task.task_id, `worker-${task.task_id}`],
          )
          return rows[0].acquire_agent_compute_slot
        }),
      ),
    )

    expect(claims.filter(Boolean)).toHaveLength(3)
    await asAdmin(async (db) => {
      const { rows } = await db.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM agent_workspace_compute_slots
          WHERE workspace_id = $1 AND lease_expires_at > now()`,
        [fixture.workspace],
      )
      expect(rows[0].count).toBe('3')
    })
  })

  it('serializes release behind the workspace lock before taking the task lock', async () => {
    const fixture = await seedRunningTaskWithSlot()
    const workspaceLocker = await getPool().connect()
    const releaser = await getPool().connect()
    let releasePromise: Promise<unknown> | undefined

    try {
      await workspaceLocker.query('SET ROLE service_role')
      await releaser.query('SET ROLE service_role')
      await workspaceLocker.query('BEGIN')
      await workspaceLocker.query(
        `SELECT 1 FROM client_workspaces WHERE id = $1 FOR UPDATE`,
        [fixture.workspace],
      )

      releasePromise = releaser.query(
        `SELECT public.release_agent_compute_slot($1, $2)`,
        [fixture.taskId, fixture.claimOwner],
      )
      expect(await waitForBackendLock(releaser.processID)).toBe(true)

      const acquireError = await workspaceLocker.query(
        `SELECT public.acquire_agent_compute_slot($1, $2, 120)`,
        [fixture.taskId, fixture.claimOwner],
      ).then(() => null).catch((caught: unknown) => caught)
      await workspaceLocker.query('COMMIT')
      const releaseError = await releasePromise.then(() => null).catch((caught: unknown) => caught)

      expect(acquireError).toBeNull()
      expect(releaseError).toBeNull()
    } finally {
      await workspaceLocker.query('ROLLBACK').catch(() => {})
      await releasePromise?.catch(() => {})
      await workspaceLocker.query('RESET ROLE').catch(() => {})
      await releaser.query('RESET ROLE').catch(() => {})
      workspaceLocker.release()
      releaser.release()
    }

    await asAdmin(async (db) => {
      const { rows } = await db.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM agent_workspace_compute_slots WHERE task_id = $1`,
        [fixture.taskId],
      )
      expect(rows[0].count).toBe('0')
    })
  })

  it('serializes begin-wait capacity deletion behind the workspace lock', async () => {
    const fixture = await seedRunningTaskWithSlot()
    const workspaceLocker = await getPool().connect()
    const waiter = await getPool().connect()
    let waitPromise: Promise<{ rows: Array<{ begin_agent_wait: number }> }> | undefined

    try {
      await workspaceLocker.query('SET ROLE service_role')
      await waiter.query('SET ROLE service_role')
      await workspaceLocker.query('BEGIN')
      await workspaceLocker.query(
        `SELECT 1 FROM client_workspaces WHERE id = $1 FOR UPDATE`,
        [fixture.workspace],
      )

      waitPromise = waiter.query<{ begin_agent_wait: number }>(
        `SELECT public.begin_agent_wait($1, 'running', 'external_job', 'provider_wait')`,
        [fixture.taskId],
      )
      const blockedOnWorkspace = await waitForBackendLock(waiter.processID)
      await workspaceLocker.query('COMMIT')
      const { rows } = await waitPromise

      expect(blockedOnWorkspace).toBe(true)
      expect(rows[0].begin_agent_wait).toBe(1)
    } finally {
      await workspaceLocker.query('ROLLBACK').catch(() => {})
      await waitPromise?.catch(() => {})
      await workspaceLocker.query('RESET ROLE').catch(() => {})
      await waiter.query('RESET ROLE').catch(() => {})
      workspaceLocker.release()
      waiter.release()
    }

    await asAdmin(async (db) => {
      const { rows } = await db.query<{ status: string; slots: string }>(
        `SELECT t.status,
                count(s.task_id)::text AS slots
           FROM agent_tasks t
           LEFT JOIN agent_workspace_compute_slots s ON s.task_id = t.id
          WHERE t.id = $1
          GROUP BY t.status`,
        [fixture.taskId],
      )
      expect(rows[0]).toEqual({ status: 'waiting', slots: '0' })
    })
  })

  it('serializes cancellation behind the workspace lock before taking the task lock', async () => {
    const fixture = await seedRunningTaskWithSlot()
    const workspaceLocker = await getPool().connect()
    const canceller = await getPool().connect()
    let cancellationPromise: Promise<unknown> | undefined

    try {
      await workspaceLocker.query('SET ROLE service_role')
      await canceller.query('SET ROLE service_role')
      await workspaceLocker.query('BEGIN')
      await workspaceLocker.query(
        `SELECT 1 FROM client_workspaces WHERE id = $1 FOR UPDATE`,
        [fixture.workspace],
      )

      cancellationPromise = canceller.query(
        `SELECT public.request_agent_cancellation($1, $2, 'test cancellation')`,
        [fixture.taskId, fixture.actor],
      )
      expect(await waitForBackendLock(canceller.processID)).toBe(true)

      const acquireError = await workspaceLocker.query(
        `SELECT public.acquire_agent_compute_slot($1, $2, 120)`,
        [fixture.taskId, fixture.claimOwner],
      ).then(() => null).catch((caught: unknown) => caught)
      await workspaceLocker.query('COMMIT')
      const cancellationError = await cancellationPromise
        .then(() => null)
        .catch((caught: unknown) => caught)

      expect(acquireError).toBeNull()
      expect(cancellationError).toBeNull()
    } finally {
      await workspaceLocker.query('ROLLBACK').catch(() => {})
      await cancellationPromise?.catch(() => {})
      await workspaceLocker.query('RESET ROLE').catch(() => {})
      await canceller.query('RESET ROLE').catch(() => {})
      workspaceLocker.release()
      canceller.release()
    }

    await asAdmin(async (db) => {
      const { rows } = await db.query<{ status: string; slots: string }>(
        `SELECT t.status,
                count(s.task_id)::text AS slots
           FROM agent_tasks t
           LEFT JOIN agent_workspace_compute_slots s ON s.task_id = t.id
          WHERE t.id = $1
          GROUP BY t.status`,
        [fixture.taskId],
      )
      expect(rows[0]).toEqual({ status: 'cancelling', slots: '0' })
    })
  })

  it('lets staff read colleague work, denies unrelated users, and hides archived conversations', async () => {
    const fixture = await asAdmin(async (db) => {
      const owner = await seedUser(db, { isStaff: true })
      const colleague = await seedUser(db, { isStaff: true })
      const unrelated = await seedUser(db)
      const workspace = await seedWorkspace(db, owner)
      const live = await seedConversation(db, workspace, owner)
      const archived = await seedConversation(db, workspace, owner)
      const { rows: task } = await db.query<{ id: string }>(
        `INSERT INTO agent_tasks
          (workspace_id, triggered_by, trigger_type, conversation_id, status, task_type,
           runtime, runtime_version)
         VALUES ($1, $2, 'chat', $3, 'queued', 'agent_turn', 'workflow-agent-v1', 1)
         RETURNING id`,
        [workspace, owner, archived],
      )
      const taskId = task[0].id
      await db.query(
        `INSERT INTO agent_messages
          (conversation_id, workspace_id, role, content, sender_id, task_id, event_key)
         VALUES ($1, $2, 'user', 'archived', $3, $4, 'user:initial')`,
        [archived, workspace, owner, taskId],
      )
      await db.query(
        `INSERT INTO agent_task_events (workspace_id, task_id, event_key, event_type)
         VALUES ($1, $2, 'task:created', 'task_created')`,
        [workspace, taskId],
      )
      await db.query(
        `INSERT INTO agent_approval_requests
          (workspace_id, task_id, tool_call_id, action_type, safe_summary, action_hash,
           requested_by, expires_at)
         VALUES ($1, $2, 'publish-1', 'publish_content', 'Publish archived task',
                 'sha256:archived', $3, now() + interval '1 hour')`,
        [workspace, taskId, owner],
      )
      await db.query(
        `INSERT INTO agent_task_inputs
          (workspace_id, task_id, wait_sequence, client_request_id, actor_user_id, content)
         VALUES ($1, $2, 1, $3, $4, '{"text":"archived"}'::jsonb)`,
        [workspace, taskId, crypto.randomUUID(), owner],
      )
      await db.query(`UPDATE agent_conversations SET archived_at = now() WHERE id = $1`, [archived])
      return { colleague, unrelated, live, taskId }
    })

    const staffRows = await asRole('authenticated', fixture.colleague, (db) =>
      db.query<{ id: string }>(`SELECT id FROM agent_conversations WHERE id = $1`, [fixture.live]),
    )
    const unrelatedRows = await asRole('authenticated', fixture.unrelated, (db) =>
      db.query<{ id: string }>(`SELECT id FROM agent_conversations WHERE id = $1`, [fixture.live]),
    )
    expect(staffRows.rows).toHaveLength(1)
    expect(unrelatedRows.rows).toHaveLength(0)

    const archived = await asRole('authenticated', fixture.colleague, (db) =>
      db.query(`SELECT id FROM agent_conversations WHERE archived_at IS NOT NULL`),
    )
    expect(archived.rows).toHaveLength(0)

    for (const table of [
      'agent_tasks',
      'agent_messages',
      'agent_task_events',
      'agent_approval_requests',
      'agent_task_inputs',
    ] as const) {
      const hidden = await asRole('authenticated', fixture.colleague, (db) =>
        db.query(
          table === 'agent_tasks'
            ? `SELECT id FROM agent_tasks WHERE id = $1`
            : `SELECT id FROM ${table} WHERE task_id = $1`,
          [fixture.taskId],
        ),
      )
      expect(hidden.rows, table).toHaveLength(0)
    }
  })

  it('requires a wait reason exactly while a workflow task is waiting', async () => {
    const fixture = await asAdmin(async (db) => {
      const actor = await seedUser(db, { isStaff: true })
      const workspace = await seedWorkspace(db, actor)
      const conversation = await seedConversation(db, workspace, actor)
      return { actor, workspace, conversation }
    })

    await asAdmin(async (db) => {
      const missingReason = await db.query(
        `INSERT INTO agent_tasks
          (workspace_id, triggered_by, trigger_type, conversation_id, status, task_type,
           runtime, runtime_version)
         VALUES ($1, $2, 'chat', $3, 'waiting', 'agent_turn', 'workflow-agent-v1', 1)`,
        [fixture.workspace, fixture.actor, fixture.conversation],
      ).then(() => null).catch((caught: unknown) => caught)
      expect(pgErrorCode(missingReason)).toBe('23514')
    })
  })

  it('lets staff read a colleague conversation but rejects appending a turn as another human', async () => {
    const fixture = await asAdmin(async (db) => {
      const owner = await seedUser(db, { isStaff: true })
      const colleague = await seedUser(db, { isStaff: true })
      const workspace = await seedWorkspace(db, owner)
      const conversation = await seedConversation(db, workspace, owner)
      return { owner, colleague, workspace, conversation }
    })

    const read = await asRole('authenticated', fixture.colleague, (db) =>
      db.query(`SELECT id FROM agent_conversations WHERE id = $1`, [fixture.conversation]),
    )
    expect(read.rows).toHaveLength(1)

    const error = await serviceConnection((db) =>
      createTurn(db, {
        workspaceId: fixture.workspace,
        conversationId: fixture.conversation,
        actorUserId: fixture.colleague,
        clientRequestId: crypto.randomUUID(),
      }).then(() => null).catch((caught: unknown) => caught),
    )
    expect(error).not.toBeNull()
    expect(pgErrorCode(error)).toBe('42501')
  })
})
