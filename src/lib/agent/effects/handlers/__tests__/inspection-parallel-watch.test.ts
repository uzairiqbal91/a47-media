/**
 * ENG-1928 — the 3-watches-per-message ceiling must hold when the model starts several watches at once.
 *
 * `@ai-sdk/workflow` runs every tool call of one model step through `Promise.all`, and each call is
 * its own durable step that loads the turn state, watches (minutes), then saves. The ceiling used to
 * be read from that per-step copy, so four parallel watches all read 0 and all four were charged.
 *
 * Runs the REAL inspection handler, the REAL turn-state store and the REAL `executeWatchVideo`
 * against an in-memory `agent_tasks` row that applies PostgREST's update filters, so the
 * compare-and-swap is exercised, not assumed. Only acquisition, the model call and the payer lookup
 * are mocked.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { AgentEffectHandlerContext, AgentEffectHandlerEffects } from '../../executor'

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
})
vi.mock('@/lib/usage/workspace-payer', async (importOriginal) =>
  (await import('@/lib/usage/__tests__/payer-test-double')).clientPaysDouble(await importOriginal()))

const acquireMock = vi.fn()
vi.mock('@/lib/ingest/social-post-media', async (orig) => ({
  ...await orig<typeof import('@/lib/ingest/social-post-media')>(),
  acquireSocialVideo: (...a: unknown[]) => acquireMock(...a),
}))
vi.mock('@/lib/agent/watch-video', async (orig) => ({
  ...await orig<typeof import('@/lib/agent/watch-video')>(),
  analyzeVideoBytes: async () => {
    await pause()
    return { transcript: 'words', breakdown: '## BREAKDOWN', raw: 'x', model: 'google/gemini-3.8-flash' }
  },
}))
vi.mock('@/lib/agent/prepare-video', async (orig) => ({
  ...await orig<typeof import('@/lib/agent/prepare-video')>(),
  prepareVideoForAnalysis: vi.fn(),
  isHdrVideo: async () => false,
}))
vi.mock('@/lib/agent/effects/executor', () => ({
  clientForAgentEffectHandler: (context: { client: unknown }) => context.client,
}))

const { INSPECTION_EFFECT_HANDLERS } = await import('../inspection')
const { claimTurnWatchVideoSlot, loadAgentTurnState, saveAgentTurnState } = await import('@/lib/agent/durable/turn-state-store')
const { MAX_WATCH_VIDEO_PER_TURN } = await import('@/lib/agent/watch-video')

const WS = '11111111-1111-1111-1111-111111111111'
const TIKTOK = 'https://www.tiktok.com/@tiktok/video/7680721699171601694'

/** A real vendor round trip takes minutes; a few milliseconds is enough to let every call start first. */
function pause(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5))
}

type Row = { id: string; workspace_id: string; input: Record<string, unknown> }
type Filter = { column: string; op: 'eq' | 'is'; value: unknown }

/** PostgREST's `a->b->>c` column: `->` keeps JSON, the final `->>` yields text (null when absent). */
function readColumn(row: Row, column: string): unknown {
  const parts = column.split(/->>?/)
  let value: unknown = row[parts[0] as keyof Row]
  for (const key of parts.slice(1)) {
    value = value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined
  }
  if (!column.includes('->>')) return value
  if (value === undefined || value === null) return null
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

function fakeDatabase(taskIds: string[]) {
  const rows = new Map<string, Row>(taskIds.map((id) => [id, { id, workspace_id: WS, input: { message: 'watch these four videos' } }]))
  const charges: { dedupeId: string; description: string }[] = []

  function agentTasks() {
    const filters: Filter[] = []
    let patch: Record<string, unknown> | null = null
    const matching = () => [...rows.values()].filter((row) => filters.every((f) => {
      const actual = readColumn(row, f.column)
      return f.op === 'is' ? actual === f.value : actual === f.value
    }))
    const run = async () => {
      await pause()
      if (!patch) return { data: matching().map((row) => ({ input: structuredClone(row.input) })), error: null }
      const hit = matching()
      for (const row of hit) Object.assign(row, structuredClone(patch))
      return { data: hit.map((row) => ({ id: row.id })), error: null }
    }
    const builder = {
      select: () => builder,
      update: (next: Record<string, unknown>) => { patch = next; return builder },
      eq: (column: string, value: unknown) => { filters.push({ column, op: 'eq', value: String(value) }); return builder },
      is: (column: string, value: unknown) => { filters.push({ column, op: 'is', value }); return builder },
      single: async () => {
        const { data } = await run()
        return data.length === 1 ? { data: data[0], error: null } : { data: null, error: { message: 'not one row' } }
      },
      then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => run().then(resolve, reject),
    }
    return builder
  }

  const client = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      await pause()
      if (fn === 'deduct_credits') {
        const dedupeId = String(args.p_dedupe_id ?? '')
        // Same guard as deduct_credits: a repeated id is the first charge, returned as -1.
        if (charges.some((charge) => charge.dedupeId === dedupeId)) return { data: -1, error: null }
        charges.push({ dedupeId, description: String(args.p_description ?? fn) })
        return { data: 100, error: null }
      }
      return { data: null, error: null }
    },
    from: (table: string) => table === 'agent_tasks'
      ? agentTasks()
      : { insert: async () => ({ error: null }), upsert: async () => ({ error: null }) },
  }
  return { client, rows, charges }
}

function effects(): AgentEffectHandlerEffects {
  return {
    beginSubmission: vi.fn(async () => undefined),
    markSubmitted: vi.fn(async () => undefined),
    markSucceeded: vi.fn(async () => undefined),
    markFailed: vi.fn(async () => undefined),
    markCancelled: vi.fn(async () => undefined),
    finalize: vi.fn(async () => undefined),
    getPriorCheckpoint: vi.fn(async () => ({})),
  }
}

function watchContext(client: unknown, taskId: string, call: number): AgentEffectHandlerContext {
  return {
    client,
    command: {
      version: 1,
      taskId,
      toolCallId: `call-${call}`,
      toolName: 'watch_video',
      toolVersion: 4,
      operationKey: 'analyze_video',
      args: { url: TIKTOK },
    },
    task: { id: taskId, workspaceId: WS, actorUserId: 'user-1', conversationId: 'conv-1', runtime: 'workflow-agent-v1', status: 'running', cancelRequestedAt: null },
    workspaceId: WS,
    actorUserId: 'user-1',
    operationKey: 'analyze_video',
    canonicalArgsHash: `hash-${call}`,
    maxCredits: 10,
    privateArgAllowedFields: [],
    effect: { id: `effect-${taskId}-${call}`, providerIdempotencyKey: `provider-key-${taskId}-${call}` },
    operation: { id: `op-${call}`, operationKey: 'analyze_video', state: 'claimed', externalId: null },
    effects: effects(),
  } as unknown as AgentEffectHandlerContext
}

let scratch: string

beforeEach(async () => {
  vi.clearAllMocks()
  scratch = await mkdtemp(join(tmpdir(), 'a47-eng-1928-'))
  acquireMock.mockImplementation(async () => {
    await pause()
    const path = join(scratch, `clip-${Math.random().toString(36).slice(2)}.mp4`)
    await writeFile(path, Buffer.alloc(1024, 1))
    return { ok: true, platform: 'tiktok', path, bytes: 1024, sourceUrl: TIKTOK, durationSeconds: 30 }
  })
})

function watchedCount(rows: Map<string, Row>, taskId: string): unknown {
  return readColumn(rows.get(taskId)!, 'input->turnState->urls->>watchVideoCalls')
}

describe('ENG-1928 — four parallel watches in one message', () => {
  it('charges exactly three and refuses the fourth with the existing message', async () => {
    const db = fakeDatabase(['task-1'])
    const outcomes = await Promise.all([1, 2, 3, 4].map((call) =>
      INSPECTION_EFFECT_HANDLERS.watch_video(watchContext(db.client, 'task-1', call))))

    const results = outcomes.map((outcome) => (outcome as { result: { success: boolean; error?: string } }).result)
    expect(results.filter((r) => r.success)).toHaveLength(MAX_WATCH_VIDEO_PER_TURN)
    const refused = results.filter((r) => !r.success)
    expect(refused).toHaveLength(1)
    expect(refused[0].error).toMatch(/already watched 3 videos/)
    expect(db.charges).toHaveLength(MAX_WATCH_VIDEO_PER_TURN)
    expect(new Set(db.charges.map((charge) => charge.dedupeId)).size).toBe(MAX_WATCH_VIDEO_PER_TURN)
    expect(acquireMock).toHaveBeenCalledTimes(MAX_WATCH_VIDEO_PER_TURN)
    // Every per-step save at the end left the count where the claims put it.
    expect(watchedCount(db.rows, 'task-1')).toBe('3')
  })

  it('watches in a different message are unaffected', async () => {
    const db = fakeDatabase(['task-1', 'task-2'])
    const outcomes = await Promise.all([1, 2, 3].flatMap((call) => [
      INSPECTION_EFFECT_HANDLERS.watch_video(watchContext(db.client, 'task-1', call)),
      INSPECTION_EFFECT_HANDLERS.watch_video(watchContext(db.client, 'task-2', call)),
    ]))
    expect(outcomes.every((o) => (o as { result: { success: boolean } }).result.success)).toBe(true)
    expect(db.charges).toHaveLength(6)
    expect(watchedCount(db.rows, 'task-1')).toBe('3')
    expect(watchedCount(db.rows, 'task-2')).toBe('3')
  })

  it('a slower step saving an older copy of the turn state never lowers the count', async () => {
    const db = fakeDatabase(['task-1'])
    const client = db.client as never
    // A parallel read_image_url (or any other step) loaded the state before any watch was claimed…
    const stale = await loadAgentTurnState(client, 'task-1', WS)
    for (const key of ['slot-a', 'slot-b', 'slot-c']) {
      expect((await claimTurnWatchVideoSlot(client, 'task-1', WS, MAX_WATCH_VIDEO_PER_TURN, key)).claimed).toBe(true)
    }
    // …and saves it after all three were.
    await saveAgentTurnState(client, 'task-1', WS, stale)
    expect(watchedCount(db.rows, 'task-1')).toBe('3')
    // The late save must keep the keys, or a retry of slot-c is refused and its charge is stranded.
    expect(await claimTurnWatchVideoSlot(client, 'task-1', WS, MAX_WATCH_VIDEO_PER_TURN, 'slot-c'))
      .toEqual({ claimed: true, count: MAX_WATCH_VIDEO_PER_TURN })
    expect(await claimTurnWatchVideoSlot(client, 'task-1', WS, MAX_WATCH_VIDEO_PER_TURN, 'slot-d'))
      .toEqual({ claimed: false, count: MAX_WATCH_VIDEO_PER_TURN })
  })

  it('a retry of a watch that already claimed the last slot is not refused', async () => {
    const db = fakeDatabase(['task-1'])
    const first = await Promise.all([1, 2, 3].map((call) =>
      INSPECTION_EFFECT_HANDLERS.watch_video(watchContext(db.client, 'task-1', call))))
    expect(first.every((outcome) => (outcome as { result: { success: boolean } }).result.success)).toBe(true)
    expect(db.charges).toHaveLength(MAX_WATCH_VIDEO_PER_TURN)

    const again = await INSPECTION_EFFECT_HANDLERS.watch_video(watchContext(db.client, 'task-1', 3))
    expect((again as { result: { success: boolean; error?: string } }).result.success).toBe(true)
    expect(db.charges).toHaveLength(MAX_WATCH_VIDEO_PER_TURN)
    expect(watchedCount(db.rows, 'task-1')).toBe('3')
  })
})
