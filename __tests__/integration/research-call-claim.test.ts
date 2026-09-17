/**
 * ENG-573 — `public.claim_research_call` against real Postgres.
 *
 * The function exists because a per-process limiter saw none of a six-call burst spread across
 * instances. Its four load-bearing behaviours cannot be shown by a JavaScript stand-in, so they
 * are shown here: the budget (five allowed, the sixth refused with a real wait), the replay
 * (same tool call twice → same decision, one row), the per-operator lock (a second connection
 * waits for the first to commit and then sees its row), and the grants (service role only).
 */
import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

import { asAdmin, closePool, getPool, seedUser, seedWorkspace } from './db'

const MAX = 5
const WINDOW = 60

type Decision = { allowed: boolean; prior_calls: number; retry_after_sec: number }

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

/** One operator, one chat task, one conversation — the shape every claim in production has. */
async function seedChatTask(options: { actor?: string } = {}): Promise<{ taskId: string; actor: string }> {
  return asAdmin(async (db) => {
    const actor = options.actor ?? await seedUser(db, { isStaff: true })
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
    return { taskId: task[0].id, actor }
  })
}

async function claim(db: PoolClient, taskId: string, toolCallId: string): Promise<Decision> {
  const { rows } = await db.query<Decision>(
    `SELECT allowed, prior_calls, retry_after_sec
       FROM public.claim_research_call($1, $2, NULL, $3, $4)`,
    [taskId, toolCallId, MAX, WINDOW],
  )
  return rows[0]
}

async function researchRows(taskId: string): Promise<Array<{ event_type: string; event_key: string }>> {
  return asAdmin(async (db) => {
    const { rows } = await db.query<{ event_type: string; event_key: string }>(
      `SELECT event_type, event_key FROM agent_task_events
        WHERE task_id = $1 AND event_type LIKE 'research_call_%' ORDER BY created_at`,
      [taskId],
    )
    return rows
  })
}

async function waitUntilBlocked(pid: number): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    const blocked = await asAdmin(async (db) => {
      const { rows } = await db.query<{ blocked: boolean }>(
        `SELECT wait_event_type = 'Lock' AS blocked FROM pg_stat_activity WHERE pid = $1`,
        [pid],
      )
      return rows[0]?.blocked === true
    })
    if (blocked) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`pid ${pid} never blocked on a lock`)
}

afterAll(closePool)

describe('claim_research_call — the budget', () => {
  it(`allows ${MAX} calls in the window and refuses the next with a wait, one row per attempt`, async () => {
    const { taskId } = await seedChatTask()
    await serviceConnection(async (db) => {
      for (let i = 0; i < MAX; i += 1) {
        expect(await claim(db, taskId, `toolu_${i}`)).toMatchObject({ allowed: true, prior_calls: i, retry_after_sec: 0 })
      }
      const sixth = await claim(db, taskId, 'toolu_sixth')
      expect(sixth.allowed).toBe(false)
      expect(sixth.prior_calls).toBe(MAX)
      expect(sixth.retry_after_sec).toBeGreaterThanOrEqual(1)
      expect(sixth.retry_after_sec).toBeLessThanOrEqual(WINDOW)
    })
    const rows = await researchRows(taskId)
    expect(rows.filter((r) => r.event_type === 'research_call_claimed')).toHaveLength(MAX)
    expect(rows.filter((r) => r.event_type === 'research_call_refused')).toHaveLength(1)
  })

  it('counts across the operator’s tasks, not per task', async () => {
    const first = await seedChatTask()
    const second = await seedChatTask({ actor: first.actor })
    await serviceConnection(async (db) => {
      for (let i = 0; i < MAX; i += 1) await claim(db, first.taskId, `toolu_a${i}`)
      expect((await claim(db, second.taskId, 'toolu_b0')).allowed).toBe(false)
    })
  })

  it('does not count another operator’s calls', async () => {
    const mine = await seedChatTask()
    const theirs = await seedChatTask()
    await serviceConnection(async (db) => {
      for (let i = 0; i < MAX; i += 1) await claim(db, theirs.taskId, `toolu_t${i}`)
      expect((await claim(db, mine.taskId, 'toolu_m0')).allowed).toBe(true)
    })
  })

  it('a refused attempt holds no slot — the operator is free again once the real calls age out', async () => {
    const { taskId } = await seedChatTask()
    await serviceConnection(async (db) => {
      for (let i = 0; i < MAX; i += 1) await claim(db, taskId, `toolu_${i}`)
      for (let i = 0; i < 3; i += 1) expect((await claim(db, taskId, `toolu_retry${i}`)).allowed).toBe(false)
    })
    // Age the five real calls out of the window; the three refused rows stay as they are.
    await asAdmin(async (db) => {
      await db.query(
        `UPDATE agent_task_events SET created_at = now() - interval '2 minutes'
          WHERE task_id = $1 AND event_type = 'research_call_claimed'`,
        [taskId],
      )
    })
    await serviceConnection(async (db) => {
      expect((await claim(db, taskId, 'toolu_fresh')).allowed).toBe(true)
    })
  })
})

describe('claim_research_call — replay', () => {
  it('the same tool call twice gets the same allowed decision and writes one row', async () => {
    const { taskId } = await seedChatTask()
    await serviceConnection(async (db) => {
      expect((await claim(db, taskId, 'toolu_same')).allowed).toBe(true)
      expect((await claim(db, taskId, 'toolu_same')).allowed).toBe(true)
    })
    expect(await researchRows(taskId)).toHaveLength(1)
  })

  it('a refused call replayed inside the window is refused again, with a current wait and no new row', async () => {
    const { taskId } = await seedChatTask()
    await serviceConnection(async (db) => {
      for (let i = 0; i < MAX; i += 1) await claim(db, taskId, `toolu_${i}`)
      expect((await claim(db, taskId, 'toolu_over')).allowed).toBe(false)
      const replay = await claim(db, taskId, 'toolu_over')
      expect(replay.allowed).toBe(false)
      expect(replay.retry_after_sec).toBeGreaterThanOrEqual(1)
    })
    expect(await researchRows(taskId)).toHaveLength(MAX + 1)
  })

  it('a refused call replayed after the window drained takes the free slot — its row flips to claimed', async () => {
    const { taskId } = await seedChatTask()
    await serviceConnection(async (db) => {
      for (let i = 0; i < MAX; i += 1) await claim(db, taskId, `toolu_${i}`)
      expect((await claim(db, taskId, 'toolu_late')).allowed).toBe(false)
    })
    await asAdmin(async (db) => {
      await db.query(
        `UPDATE agent_task_events SET created_at = now() - interval '2 minutes'
          WHERE task_id = $1 AND event_type = 'research_call_claimed'`,
        [taskId],
      )
    })
    await serviceConnection(async (db) => {
      expect(await claim(db, taskId, 'toolu_late')).toMatchObject({ allowed: true, prior_calls: 0 })
    })
    const rows = await researchRows(taskId)
    expect(rows.filter((r) => r.event_type === 'research_call_refused')).toHaveLength(0)
    expect(rows.filter((r) => r.event_type === 'research_call_claimed')).toHaveLength(MAX + 1)
  })
})

describe('claim_research_call — the wait', () => {
  it('names when a slot actually frees, even when the count sits above the cap', async () => {
    const { taskId, actor } = await seedChatTask()
    // Seven claimed rows in the window (a cap lowered after they were written): a slot frees
    // when the THIRD oldest leaves, 30 s from now — not when the oldest does, 10 s from now.
    await asAdmin(async (db) => {
      const { rows } = await db.query<{ workspace_id: string }>(`SELECT workspace_id FROM agent_tasks WHERE id = $1`, [taskId])
      for (const [i, age] of [50, 40, 30, 20, 10, 5, 1].entries()) {
        await db.query(
          `INSERT INTO agent_task_events (workspace_id, task_id, event_key, event_type, tool_call_id, created_at)
           VALUES ($1, $2, $3, 'research_call_claimed', $4, now() - make_interval(secs => $5))`,
          [rows[0].workspace_id, taskId, `research_call:seeded_${i}`, `seeded_${i}`, age],
        )
      }
      expect(actor).toBeTruthy()
    })
    await serviceConnection(async (db) => {
      const refused = await claim(db, taskId, 'toolu_eighth')
      expect(refused.allowed).toBe(false)
      expect(refused.prior_calls).toBe(7)
      expect(refused.retry_after_sec).toBeGreaterThanOrEqual(28)
      expect(refused.retry_after_sec).toBeLessThanOrEqual(31)
    })
  })
})

describe('claim_research_call — the lock', () => {
  it('a second connection waits for the first to commit, then counts its row', async () => {
    const { taskId } = await seedChatTask()
    await serviceConnection(async (db) => {
      for (let i = 0; i < MAX - 1; i += 1) await claim(db, taskId, `toolu_${i}`)
    })
    const first = await getPool().connect()
    const second = await getPool().connect()
    try {
      await first.query('BEGIN')
      await first.query('SET LOCAL ROLE service_role')
      // The fifth call: allowed, but its row is not committed yet.
      expect((await claim(first, taskId, 'toolu_fifth')).allowed).toBe(true)

      await second.query('SET ROLE service_role')
      const pending = claim(second, taskId, 'toolu_sixth')
      const secondPid = (second as PoolClient & { processID: number }).processID
      await waitUntilBlocked(secondPid)

      await first.query('COMMIT')
      // Only after the first committed does the second get its answer — and it is a refusal,
      // because the fifth row is now visible to it. Without the lock both would have been allowed.
      expect((await pending).allowed).toBe(false)
    } finally {
      await first.query('ROLLBACK').catch(() => {})
      await second.query('RESET ROLE').catch(() => {})
      first.release()
      second.release()
    }
    const rows = await researchRows(taskId)
    expect(rows.filter((r) => r.event_type === 'research_call_claimed')).toHaveLength(MAX)
    expect(rows.filter((r) => r.event_type === 'research_call_refused')).toHaveLength(1)
  })
})

describe('claim_research_call — guards and grants', () => {
  it('refuses a NULL budget instead of silently lifting the cap', async () => {
    const { taskId } = await seedChatTask()
    await serviceConnection(async (db) => {
      await expect(db.query(
        `SELECT * FROM public.claim_research_call($1, 'toolu_x', NULL, NULL, $2)`,
        [taskId, WINDOW],
      )).rejects.toMatchObject({ code: '22023' })
      await expect(db.query(
        `SELECT * FROM public.claim_research_call($1, 'toolu_x', NULL, $2, NULL)`,
        [taskId, MAX],
      )).rejects.toMatchObject({ code: '22023' })
    })
  })

  it('is callable by the service role and by nobody the browser can be', async () => {
    const privileges = await asAdmin(async (db) => {
      const { rows } = await db.query<{ service_role: boolean; authenticated: boolean; anon: boolean }>(
        `SELECT
           has_function_privilege('service_role', 'public.claim_research_call(uuid, text, uuid, integer, integer)', 'EXECUTE') AS service_role,
           has_function_privilege('authenticated', 'public.claim_research_call(uuid, text, uuid, integer, integer)', 'EXECUTE') AS authenticated,
           has_function_privilege('anon', 'public.claim_research_call(uuid, text, uuid, integer, integer)', 'EXECUTE') AS anon`,
      )
      return rows[0]
    })
    expect(privileges).toEqual({ service_role: true, authenticated: false, anon: false })
  })
})
