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

type Turn = {
  task_id: string
  conversation_id: string
  message_id: string
  created: boolean
}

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
    conversationId?: string
    actorUserId: string
    clientRequestId: string
    instruction?: string
  },
): Promise<Turn> {
  const { rows } = await db.query<Turn>(
    `SELECT * FROM public.create_agent_turn($1, $2, $3, $4, $5)`,
    [
      input.workspaceId,
      input.conversationId ?? null,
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

      const counts = await db.query<{ tasks: string; messages: string; started_by: string | null }>(
        `SELECT
           (SELECT count(*) FROM agent_tasks WHERE id = $1)::text AS tasks,
           (SELECT count(*) FROM agent_messages WHERE task_id = $1 AND role = 'user')::text AS messages,
           (SELECT started_by FROM agent_conversations WHERE id = $2) AS started_by`,
        [first.task_id, fixture.conversation],
      )
      expect(counts.rows[0]).toEqual({
        tasks: '1',
        messages: '1',
        started_by: fixture.actor,
      })
    })
  })

  it('atomically creates an actor-attributed conversation when omitted and replays by request id', async () => {
    const fixture = await asAdmin(async (db) => {
      const actor = await seedUser(db, { isStaff: true })
      const workspace = await seedWorkspace(db, actor)
      return { actor, workspace, requestId: crypto.randomUUID() }
    })

    await serviceConnection(async (db) => {
      const first = await createTurn(db, {
        workspaceId: fixture.workspace,
        actorUserId: fixture.actor,
        clientRequestId: fixture.requestId,
      })
      const replay = await createTurn(db, {
        workspaceId: fixture.workspace,
        actorUserId: fixture.actor,
        clientRequestId: fixture.requestId,
      })

      expect(first.created).toBe(true)
      expect(replay).toEqual({ ...first, created: false })

      const { rows } = await db.query<{
        started_by: string | null
        conversations: string
        tasks: string
        messages: string
        events: string
      }>(
        `SELECT c.started_by,
                (SELECT count(*) FROM agent_conversations WHERE id = c.id)::text AS conversations,
                (SELECT count(*) FROM agent_tasks WHERE conversation_id = c.id)::text AS tasks,
                (SELECT count(*) FROM agent_messages WHERE task_id = $1)::text AS messages,
                (SELECT count(*) FROM agent_task_events WHERE task_id = $1)::text AS events
           FROM agent_conversations c
          WHERE c.id = $2`,
        [first.task_id, first.conversation_id],
      )
      expect(rows[0]).toEqual({
        started_by: fixture.actor,
        conversations: '1',
        tasks: '1',
        messages: '1',
        events: '1',
      })
    })
  })

  it('does not let a replayed request id switch an existing conversation', async () => {
    const fixture = await asAdmin(async (db) => {
      const actor = await seedUser(db, { isStaff: true })
      const workspace = await seedWorkspace(db, actor)
      const firstConversation = await seedConversation(db, workspace, actor)
      const secondConversation = await seedConversation(db, workspace, actor)
      return { actor, workspace, firstConversation, secondConversation, requestId: crypto.randomUUID() }
    })

    await serviceConnection(async (db) => {
      await createTurn(db, {
        workspaceId: fixture.workspace,
        conversationId: fixture.firstConversation,
        actorUserId: fixture.actor,
        clientRequestId: fixture.requestId,
      })
      const error = await createTurn(db, {
        workspaceId: fixture.workspace,
        conversationId: fixture.secondConversation,
        actorUserId: fixture.actor,
        clientRequestId: fixture.requestId,
      }).then(() => null).catch((caught: unknown) => caught)

      expect(pgErrorCode(error)).toBe('23514')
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

  it('atomically decides an approval and permits only an identity-compatible replay', async () => {
    const fixture = await asAdmin(async (db) => {
      const actor = await seedUser(db, { isStaff: true })
      const decider = await seedUser(db, { isStaff: true })
      const otherDecider = await seedUser(db, { isStaff: true })
      const workspace = await seedWorkspace(db, actor)
      const conversation = await seedConversation(db, workspace, actor)
      return { actor, decider, otherDecider, workspace, conversation }
    })
    const turn = await serviceConnection((db) => createTurn(db, {
      workspaceId: fixture.workspace,
      conversationId: fixture.conversation,
      actorUserId: fixture.actor,
      clientRequestId: crypto.randomUUID(),
    }))
    const approvalId = await serviceConnection(async (db) => {
      await db.query(`SELECT public.acquire_agent_compute_slot($1, 'worker-approval', 120)`, [turn.task_id])
      await db.query(`SELECT public.begin_agent_wait($1, 'running', 'approval', 'approval_requested')`, [turn.task_id])
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO agent_approval_requests
          (workspace_id, task_id, tool_call_id, action_type, safe_summary, action_hash,
           requested_by, expires_at)
         VALUES ($1, $2, 'tool-call-1', 'publish_content', 'Publish approved draft',
                 'sha256:action', $3, now() + interval '1 hour')
         RETURNING id`,
        [fixture.workspace, turn.task_id, fixture.actor],
      )
      return rows[0].id
    })

    const candidates = [
      [
        approvalId,
        fixture.workspace,
        turn.task_id,
        'tool-call-1',
        fixture.decider,
        'approved',
        'sha256:action',
        'Approved for release',
      ],
      [
        approvalId,
        fixture.workspace,
        turn.task_id,
        'tool-call-1',
        fixture.otherDecider,
        'rejected',
        'sha256:action',
        'Rejected for release',
      ],
    ] as const
    const attempts = await Promise.allSettled(candidates.map((args) =>
      serviceConnection((db) => db.query<{
        decide_agent_approval: { status: string; decided_by: string }
      }>(
        `SELECT public.decide_agent_approval($1,$2,$3,$4,$5,$6,$7,$8)`,
        [...args],
      )),
    ))
    const fulfilled = attempts.find((result) => result.status === 'fulfilled')
    const rejected = attempts.find((result) => result.status === 'rejected')
    expect(attempts.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(attempts.filter((result) => result.status === 'rejected')).toHaveLength(1)
    expect(rejected?.status === 'rejected' ? pgErrorCode(rejected.reason) : null).toBe('40001')
    if (fulfilled?.status !== 'fulfilled') throw new Error('approval race had no winner')

    const committed = fulfilled.value.rows[0].decide_agent_approval
    const replayArgs = committed.status === 'approved' ? candidates[0] : candidates[1]
    const replay = await serviceConnection((db) => db.query<{
      decide_agent_approval: { status: string; decided_by: string }
    }>(
      `SELECT public.decide_agent_approval($1,$2,$3,$4,$5,$6,$7,$8)`,
      [...replayArgs],
    ))
    expect(replay.rows[0].decide_agent_approval).toEqual(committed)
  })

  it('rejects expired and hash-stale approval decisions using database state and time', async () => {
    const fixture = await asAdmin(async (db) => {
      const actor = await seedUser(db, { isStaff: true })
      const decider = await seedUser(db, { isStaff: true })
      const workspace = await seedWorkspace(db, actor)
      const conversation = await seedConversation(db, workspace, actor)
      const { rows: task } = await db.query<{ id: string }>(
        `INSERT INTO agent_tasks
          (workspace_id, triggered_by, trigger_type, conversation_id, status, status_reason,
           wait_sequence, task_type, runtime, runtime_version)
         VALUES ($1, $2, 'chat', $3, 'waiting', 'approval', 1,
                 'agent_turn', 'workflow-agent-v1', 1) RETURNING id`,
        [workspace, actor, conversation],
      )
      const { rows: approvals } = await db.query<{ id: string }>(
        `INSERT INTO agent_approval_requests
          (workspace_id, task_id, tool_call_id, action_type, safe_summary, action_hash,
           requested_by, requested_at, expires_at)
         VALUES
          ($1, $2, 'expired-call', 'publish_content', 'Expired', 'sha256:expired',
           $3, now() - interval '2 hours', now() - interval '1 hour'),
          ($1, $2, 'stale-call', 'publish_content', 'Stale', 'sha256:current',
           $3, now(), now() + interval '1 hour')
         RETURNING id`,
        [workspace, task[0].id, actor],
      )
      return { actor, decider, workspace, taskId: task[0].id, approvals }
    })

    await serviceConnection(async (db) => {
      const expired = await db.query(
        `SELECT public.decide_agent_approval($1,$2,$3,'expired-call',$4,'approved','sha256:expired',NULL)`,
        [fixture.approvals[0].id, fixture.workspace, fixture.taskId, fixture.decider],
      ).then(() => null).catch((caught: unknown) => caught)
      const stale = await db.query(
        `SELECT public.decide_agent_approval($1,$2,$3,'stale-call',$4,'approved','sha256:old',NULL)`,
        [fixture.approvals[1].id, fixture.workspace, fixture.taskId, fixture.decider],
      ).then(() => null).catch((caught: unknown) => caught)

      expect(pgErrorCode(expired)).toBe('55000')
      expect(pgErrorCode(stale)).toBe('23514')
    })
  })

  it('atomically consumes one user-input wait and rejects another request for that sequence', async () => {
    const fixture = await asAdmin(async (db) => {
      const actor = await seedUser(db, { isStaff: true })
      const workspace = await seedWorkspace(db, actor)
      const conversation = await seedConversation(db, workspace, actor)
      return { actor, workspace, conversation }
    })
    const turn = await serviceConnection((db) => createTurn(db, {
      workspaceId: fixture.workspace,
      conversationId: fixture.conversation,
      actorUserId: fixture.actor,
      clientRequestId: crypto.randomUUID(),
    }))
    const waitSequence = await serviceConnection(async (db) => {
      await db.query(`SELECT public.acquire_agent_compute_slot($1, 'worker-input', 120)`, [turn.task_id])
      const { rows } = await db.query<{ begin_agent_wait: number }>(
        `SELECT public.begin_agent_wait($1, 'running', 'user_input', 'input_requested')`,
        [turn.task_id],
      )
      return rows[0].begin_agent_wait
    })
    const firstRequestId = crypto.randomUUID()

    await serviceConnection(async (db) => {
      const args = [
        fixture.workspace,
        turn.task_id,
        fixture.actor,
        firstRequestId,
        waitSequence,
        JSON.stringify({ message: 'Use option two' }),
      ]
      const first = await db.query<{ record_agent_task_input: { id: string } }>(
        `SELECT public.record_agent_task_input($1,$2,$3,$4,$5,$6::jsonb)`,
        args,
      )
      const replay = await db.query<{ record_agent_task_input: { id: string } }>(
        `SELECT public.record_agent_task_input($1,$2,$3,$4,$5,$6::jsonb)`,
        args,
      )
      expect(replay.rows[0].record_agent_task_input.id)
        .toBe(first.rows[0].record_agent_task_input.id)

      const consumed = await db.query(
        `SELECT public.record_agent_task_input($1,$2,$3,$4,$5,$6::jsonb)`,
        [
          fixture.workspace,
          turn.task_id,
          fixture.actor,
          crypto.randomUUID(),
          waitSequence,
          JSON.stringify({ message: 'Use option one instead' }),
        ],
      ).then(() => null).catch((caught: unknown) => caught)
      expect(pgErrorCode(consumed)).toBe('40001')
    })

    await asAdmin(async (db) => {
      const { rows } = await db.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM agent_task_inputs
          WHERE task_id = $1 AND wait_sequence = $2`,
        [turn.task_id, waitSequence],
      )
      expect(rows[0].count).toBe('1')
    })
  })

  it('requires the conversation starter when recording task input', async () => {
    const fixture = await asAdmin(async (db) => {
      const starter = await seedUser(db, { isStaff: true })
      const colleague = await seedUser(db, { isStaff: true })
      const workspace = await seedWorkspace(db, starter)
      const conversation = await seedConversation(db, workspace, starter)
      const { rows: task } = await db.query<{ id: string }>(
        `INSERT INTO agent_tasks
          (workspace_id, triggered_by, trigger_type, conversation_id, status, status_reason,
           wait_sequence, task_type, runtime, runtime_version)
         VALUES ($1, $2, 'chat', $3, 'waiting', 'user_input', 1,
                 'agent_turn', 'workflow-agent-v1', 1) RETURNING id`,
        [workspace, starter, conversation],
      )
      return { starter, colleague, workspace, taskId: task[0].id }
    })

    const error = await serviceConnection((db) => db.query(
      `SELECT public.record_agent_task_input($1,$2,$3,$4,1,'{"message":"continue"}'::jsonb)`,
      [fixture.workspace, fixture.taskId, fixture.colleague, crypto.randomUUID()],
    )).then(() => null).catch((caught: unknown) => caught)
    expect(pgErrorCode(error)).toBe('42501')
  })

  it('keeps approval and input resume bookkeeping monotonic after completion', async () => {
    const fixture = await asAdmin(async (db) => {
      const actor = await seedUser(db, { isStaff: true })
      const decider = await seedUser(db, { isStaff: true })
      const workspace = await seedWorkspace(db, actor)
      const conversation = await seedConversation(db, workspace, actor)
      const { rows: task } = await db.query<{ id: string }>(
        `INSERT INTO agent_tasks
          (workspace_id, triggered_by, trigger_type, conversation_id, status, status_reason,
           wait_sequence, task_type, runtime, runtime_version)
         VALUES ($1, $2, 'chat', $3, 'waiting', 'user_input', 1,
                 'agent_turn', 'workflow-agent-v1', 1) RETURNING id`,
        [workspace, actor, conversation],
      )
      const { rows: approval } = await db.query<{ id: string }>(
        `INSERT INTO agent_approval_requests
          (workspace_id, task_id, tool_call_id, action_type, safe_summary, action_hash,
           requested_by, expires_at, status, decided_by, decided_at)
         VALUES ($1, $2, 'resume-call', 'publish_content', 'Resume approval', 'sha256:resume',
                 $3, now() + interval '1 hour', 'approved', $4, now()) RETURNING id`,
        [workspace, task[0].id, actor, decider],
      )
      const { rows: input } = await db.query<{ id: string }>(
        `INSERT INTO agent_task_inputs
          (workspace_id, task_id, wait_sequence, client_request_id, actor_user_id, content)
         VALUES ($1, $2, 1, $3, $4, '{"message":"continue"}'::jsonb) RETURNING id`,
        [workspace, task[0].id, crypto.randomUUID(), actor],
      )
      return { approvalId: approval[0].id, inputId: input[0].id }
    })

    await serviceConnection(async (db) => {
      await db.query(
        `SELECT public.record_agent_approval_resume_attempt($1, false, 'temporary failure')`,
        [fixture.approvalId],
      )
      const approvalPreserved = await db.query<{
        record_agent_approval_resume_attempt: {
          resume_attempts: number
          last_resume_error: string | null
        }
      }>(
        `SELECT public.record_agent_approval_resume_attempt($1, false, NULL)`,
        [fixture.approvalId],
      )
      const approvalDone = await db.query<{
        record_agent_approval_resume_attempt: {
          resume_attempts: number
          hook_resumed_at: string
          last_resume_error: string | null
        }
      }>(
        `SELECT public.record_agent_approval_resume_attempt($1, true, NULL)`,
        [fixture.approvalId],
      )
      const approvalReplay = await db.query<typeof approvalDone.rows[0]>(
        `SELECT public.record_agent_approval_resume_attempt($1, false, 'late failure')`,
        [fixture.approvalId],
      )

      expect(approvalPreserved.rows[0].record_agent_approval_resume_attempt).toMatchObject({
        resume_attempts: 2,
        last_resume_error: 'temporary failure',
      })
      expect(approvalDone.rows[0].record_agent_approval_resume_attempt).toMatchObject({
        resume_attempts: 3,
        last_resume_error: null,
      })
      expect(approvalReplay.rows[0].record_agent_approval_resume_attempt)
        .toEqual(approvalDone.rows[0].record_agent_approval_resume_attempt)

      await db.query(
        `SELECT public.record_agent_input_resume_attempt($1, false, 'temporary failure')`,
        [fixture.inputId],
      )
      const inputPreserved = await db.query<{
        record_agent_input_resume_attempt: {
          resume_attempts: number
          last_resume_error: string | null
        }
      }>(
        `SELECT public.record_agent_input_resume_attempt($1, false, NULL)`,
        [fixture.inputId],
      )
      const inputDone = await db.query<{
        record_agent_input_resume_attempt: {
          resume_attempts: number
          hook_resumed_at: string
          last_resume_error: string | null
        }
      }>(
        `SELECT public.record_agent_input_resume_attempt($1, true, NULL)`,
        [fixture.inputId],
      )
      const inputReplay = await db.query<typeof inputDone.rows[0]>(
        `SELECT public.record_agent_input_resume_attempt($1, false, 'late failure')`,
        [fixture.inputId],
      )

      expect(inputPreserved.rows[0].record_agent_input_resume_attempt).toMatchObject({
        resume_attempts: 2,
        last_resume_error: 'temporary failure',
      })
      expect(inputDone.rows[0].record_agent_input_resume_attempt).toMatchObject({
        resume_attempts: 3,
        last_resume_error: null,
      })
      expect(inputReplay.rows[0].record_agent_input_resume_attempt)
        .toEqual(inputDone.rows[0].record_agent_input_resume_attempt)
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
      expect(await waitForBackendLock((releaser as PoolClient & { processID: number }).processID)).toBe(true)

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
      const blockedOnWorkspace = await waitForBackendLock((waiter as PoolClient & { processID: number }).processID)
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
      expect(await waitForBackendLock((canceller as PoolClient & { processID: number }).processID)).toBe(true)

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

  // ENG-1018 — `agent_tasks_wait_reason_check` allows a reason only while `waiting`, and Stop on a
  // waiting task left the reason on a `cancelling` row, so the cancel was refused (staging and
  // production, 2 Oct). One case per reason: a question card, an approval, and the ENG-1001 slot
  // queue / a long step (`external_job`).
  it.each(['user_input', 'approval', 'external_job'] as const)(
    'stops a task waiting on %s, clearing the wait reason the check forbids outside waiting',
    async (reason) => {
      const fixture = await seedRunningTaskWithSlot()
      await serviceConnection(async (db) => {
        await db.query(
          `SELECT public.begin_agent_wait($1, 'running', $2, 'parked')`,
          [fixture.taskId, reason],
        )
        const { rows } = await db.query<{ request_agent_cancellation: boolean }>(
          `SELECT public.request_agent_cancellation($1, $2, 'operator pressed Stop')`,
          [fixture.taskId, fixture.actor],
        )
        expect(rows[0].request_agent_cancellation).toBe(true)
      })

      await asAdmin(async (db) => {
        const { rows } = await db.query<{
          status: string
          status_reason: string | null
          current_stage: string
          slots: string
        }>(
          `SELECT t.status, t.status_reason, t.current_stage,
                  (SELECT count(*) FROM agent_workspace_compute_slots s WHERE s.task_id = t.id)::text AS slots
             FROM agent_tasks t WHERE t.id = $1`,
          [fixture.taskId],
        )
        expect(rows[0]).toEqual({
          status: 'cancelling',
          status_reason: null,
          current_stage: 'cancelling',
          slots: '0',
        })
      })

      // And the stop can be settled: no effects, so it ends `cancelled`, and a second Stop is a no-op.
      await serviceConnection(async (db) => {
        const settled = await db.query<{ settle_agent_task_cancellation: { status: string } }>(
          `SELECT public.settle_agent_task_cancellation($1)`,
          [fixture.taskId],
        )
        expect(settled.rows[0].settle_agent_task_cancellation.status).toBe('cancelled')
      })
    },
  )

  it('a task being stopped can never take a compute slot again', async () => {
    const fixture = await seedRunningTaskWithSlot()
    await serviceConnection(async (db) => {
      await db.query(
        `SELECT public.begin_agent_wait($1, 'running', 'external_job', 'waiting_for_slot')`,
        [fixture.taskId],
      )
      await db.query(
        `SELECT public.request_agent_cancellation($1, $2, NULL)`,
        [fixture.taskId, fixture.actor],
      )
      const refused = await db.query(
        `SELECT public.acquire_agent_compute_slot($1, $2, 120)`,
        [fixture.taskId, fixture.claimOwner],
      ).then(() => null).catch((caught: unknown) => caught)
      expect(pgErrorCode(refused)).toBe('23514')
    })
  })

  it('lets staff read colleague work and archived history while denying unrelated users', async () => {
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
      return { colleague, unrelated, live, archived, taskId }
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
      db.query(`SELECT id FROM agent_conversations WHERE id = $1 AND archived_at IS NOT NULL`, [
        fixture.archived,
      ]),
    )
    expect(archived.rows).toHaveLength(1)

    for (const table of [
      'agent_tasks',
      'agent_messages',
      'agent_task_events',
      'agent_approval_requests',
      'agent_task_inputs',
    ] as const) {
      const readable = await asRole('authenticated', fixture.colleague, (db) =>
        db.query(
          table === 'agent_tasks'
            ? `SELECT id FROM agent_tasks WHERE id = $1`
            : `SELECT id FROM ${table} WHERE task_id = $1`,
          [fixture.taskId],
        ),
      )
      expect(readable.rows, table).toHaveLength(1)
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
