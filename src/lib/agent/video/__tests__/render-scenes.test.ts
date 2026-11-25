/**
 * U6 — multi-scene render orchestration: server-side approval re-check (R4), charge-once per scene,
 * failure isolation, and reconcile→rendered with CDN-expiry re-sync.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// ─── mock the paid generation + narration substrate ───
// ENG-2383: whose videos these are has its own tests; here they are this workspace's unless a test says so.
vi.mock('@/lib/storage/piece-file-owner', async (io) => ({
  ...(await io<typeof import('@/lib/storage/piece-file-owner')>()),
  scenesAreOwn: vi.fn(async () => 'own'),
}))
vi.mock('@/lib/agent/video/scene-ownership', async (io) => ({
  ...(await io<typeof import('@/lib/agent/video/scene-ownership')>()),
  unusableScenes: vi.fn(async () => []),
}))
vi.mock('@/lib/api/advisory-lock', () => ({
  hashLockKey: (k: string) => k,
  // Run the work immediately; report acquired so we exercise the body.
  withAdvisoryLock: async (_c: unknown, _k: unknown, work: () => Promise<unknown>) => ({ acquired: true, result: await work() }),
}))
const drainMock = vi.fn((..._a: unknown[]) => Promise.resolve({}))
vi.mock('@/lib/ai/drain-pending-jobs', () => ({ drainPendingJobs: (...a: unknown[]) => drainMock(...a) }))
const generateStoryImageMock = vi.fn()
vi.mock('@/lib/story-studio/generate-image', async () => {
  const actual = await vi.importActual<typeof import('@/lib/story-studio/generate-image')>('@/lib/story-studio/generate-image')
  return { ...actual, generateStoryImage: (...a: unknown[]) => generateStoryImageMock(...a) }
})
vi.mock('@/lib/story-studio/bucket-bridge', () => ({
  BridgeError: class extends Error {},
  bridgeImage: vi.fn(async () => 'https://bridged/keyframe.png'),
}))
vi.mock('@/lib/story-studio/model-routing', () => ({
  autoModel: () => 'seedance-2-0',
  routeShot: () => ({ model: 'seedance-2-0', provider: 'byteplus', creditCost: 6, options: { ratio: '9:16', duration: 6, references: [] } }),
}))
vi.mock('@/lib/ai/ai-video-models', async (orig) => ({ ...(await orig<typeof import('@/lib/ai/ai-video-models')>()), calculateVideoCreditCost: (_m: string, d: number) => d }))
vi.mock('@/lib/ai/story-studio/prompts', () => ({ buildKeyframePrompt: (p: string) => p }))
vi.mock('@/lib/ai/audio-utils', () => ({ chunkTextForTTS: (t: string) => [t], concatenateWavBuffers: (b: ArrayBuffer[]) => b[0] }))
vi.mock('@/lib/ai/dashscope-tts', () => ({
  DashScopeProvider: class {
    defaultChunkSize = 500
    prepareText = (t: string) => t
    synthesize = async () => new ArrayBuffer(44)
  },
  getDashScopeVoiceCloneAdapter: () => ({ synthesize: async () => ({ audioBuffer: new ArrayBuffer(44) }) }),
}))
vi.mock('@/lib/credits/refund-video-credits', () => ({ refundVideoCredits: vi.fn(async () => true) }))

import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { renderApprovedScenes, reconcileAgentVideoScenes } from '@/lib/agent/video/render-scenes'
import { MAX_STITCH_REDISPATCHES, STITCH_FAILED_RETRYABLE_STAGE } from '@/lib/agent/video/stitch'
import type { StoryboardSection } from '@/lib/agent/video/build-storyboard'
import { createChargeOrderLog, type ChargeOrderLog } from '@/lib/ai/__tests__/_charge-order'

const WS = 'ws-1'
const ACTOR = 'user-1'
const CO = 'co-1'
const RUN = 'run-1'

function sections(): StoryboardSection[] {
  return [
    { title: 'S1', duration: 6, narration: 'One.', image_prompt: 'A skyline.' },
    { title: 'S2', duration: 6, narration: 'Two.', image_prompt: 'A cup.' },
    { title: 'S3', duration: 6, narration: 'Three.', image_prompt: 'A road.' },
  ]
}

/** Stateful fake Supabase client covering exactly the calls render-scenes makes. */
function makeClient(db: {
  co: Record<string, unknown>
  run: { id: string; publisher_id: string; storyboard: { sections: StoryboardSection[] }; metadata?: Record<string, unknown> | null }
  gens: Record<string, Record<string, unknown>>
  genSeq: number
  deduct: (args: Record<string, unknown>) => { data?: unknown; error: { message: string } | null }
  deductCalls: number
  order: ChargeOrderLog
  insertError?: string
  /** ai_video_generations SELECTs resolve { data: null, error } — the read-error (not missing-row) case. */
  genReadError?: boolean
  /** runs UPDATEs fail once more than this many have succeeded (0-based count of successful writes). */
  runsUpdateFailAfter?: number
  runsUpdates?: number
}) {
  function resolve(state: { table: string; op: string; cols: string; vals: Record<string, unknown> | null; filters: Record<string, unknown> }, mode: 'single' | 'maybe' | 'await') {
    const { table, op, cols, vals, filters } = state
    if (table === 'content_outputs') {
      if (op === 'select') {
        const match = (!filters.id || filters.id === db.co.id) && (!filters.client_workspace_id || filters.client_workspace_id === db.co.client_workspace_id)
        return { data: match ? { ...db.co, runs: { id: db.run.id, publisher_id: db.run.publisher_id, storyboard: db.run.storyboard } } : null, error: null }
      }
      if (op === 'update') { Object.assign(db.co, vals) ; return { data: null, error: null } }
    }
    if (table === 'runs') {
      if (op === 'select') return { data: { storyboard: db.run.storyboard, publisher_id: db.run.publisher_id, metadata: db.run.metadata ?? null }, error: null }
      if (op === 'update') {
        db.runsUpdates = (db.runsUpdates ?? 0) + 1
        if (db.runsUpdateFailAfter !== undefined && db.runsUpdates > db.runsUpdateFailAfter) {
          return { data: null, error: { message: 'storyboard write failed' } }
        }
        if (vals?.storyboard) db.run.storyboard = vals.storyboard as { sections: StoryboardSection[] }
        if (vals?.metadata) db.run.metadata = vals.metadata as Record<string, unknown>
        return { data: null, error: null }
      }
    }
    if (table === 'ai_video_generations') {
      if (op === 'insert') {
        if (vals?.status === 'pending') db.order.recordPendingInsert(vals?.id as string | undefined)
        if (db.insertError) return { data: null, error: { message: db.insertError } }
        // Deduct-first uses a pre-generated id — honour it so the section link matches the row.
        const id = (vals?.id as string) ?? `gen-${++db.genSeq}`
        db.gens[id] = { id, status: 'pending', video_url: null, storage_path: null, ...vals }
        return { data: { id }, error: null }
      }
      if (op === 'update') { const g = db.gens[filters.id as string]; if (g) Object.assign(g, vals); return { data: null, error: null } }
      if (op === 'select') {
        void cols; void mode
        if (db.genReadError) return { data: null, error: { message: 'gen read failed' } }
        const gen = db.gens[filters.id as string]
        return { data: gen ? { publisher_id: db.run.publisher_id, client_workspace_id: null, ...gen } : null, error: null }
      }
    }
    // Narration voice resolution: no brand kit → falls back to DashScope house voice.
    if (table === 'client_workspaces') return { data: { brand_kit_id: null }, error: null }
    return { data: null, error: null }
  }
  function builder(table: string) {
    const state = { table, op: 'select', cols: '', vals: null as Record<string, unknown> | null, filters: {} as Record<string, unknown> }
    const b: Record<string, unknown> = {}
    b.select = (cols?: string) => { if (state.op !== 'insert' && state.op !== 'update') state.op = 'select'; state.cols = cols ?? ''; return b }
    b.insert = (vals: Record<string, unknown>) => { state.op = 'insert'; state.vals = vals; return b }
    b.update = (vals: Record<string, unknown>) => { state.op = 'update'; state.vals = vals; return b }
    b.eq = (col: string, val: unknown) => { state.filters[col] = val; return b }
    b.not = () => b
    b.or = () => b
    b.order = () => b
    b.limit = () => b
    b.single = async () => resolve(state, 'single')
    b.maybeSingle = async () => resolve(state, 'maybe')
    b.then = (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) => Promise.resolve(resolve(state, 'await')).then(onF, onR)
    return b
  }
  return {
    from: (t: string) => builder(t),
    rpc: async (fn: string, args: Record<string, unknown>) => { if (fn === 'deduct_credits') { db.deductCalls++; db.order.recordDeduct(args?.p_dedupe_id as string | undefined); return db.deduct(args) } return { data: null, error: null } },
    storage: { from: () => ({ upload: async () => ({ error: null }), getPublicUrl: (p: string) => ({ data: { publicUrl: `https://pub/${p}` } }) }) },
  } as never
}

function freshDb(overrides: Partial<{ review_status: string; video_status: string }> = {}) {
  return {
    co: { id: CO, run_id: RUN, client_workspace_id: WS, review_status: overrides.review_status ?? 'approved', video_status: overrides.video_status ?? 'storyboarding', is_current: true, content: { kind: 'agent_video_storyboard' } },
    run: { id: RUN, publisher_id: ACTOR, storyboard: { sections: sections() }, metadata: undefined as Record<string, unknown> | null | undefined },
    gens: {} as Record<string, Record<string, unknown>>,
    genSeq: 0,
    deductCalls: 0,
    order: createChargeOrderLog(),
    insertError: undefined as string | undefined,
    genReadError: false,
    runsUpdateFailAfter: undefined as number | undefined,
    runsUpdates: 0,
    deduct: (() => ({ error: null })) as (args?: Record<string, unknown>) => { data?: unknown; error: { message: string } | null },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  generateStoryImageMock.mockResolvedValue({ rowId: 'img-1', imageUrl: 'https://pub/img.png', storagePath: 'user-1/img-1.png' })
})

describe('renderApprovedScenes — approval gate (R4)', () => {
  it('REFUSES an un-approved (pending_review) item and deducts nothing', async () => {
    const db = freshDb({ review_status: 'pending_review' })
    const res = await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO })
    expect(res.ok).toBe(false)
    expect(res.refused).toBe(true)
    expect(db.deductCalls).toBe(0)
    expect(Object.keys(db.gens)).toHaveLength(0)
  })

  it('refuses a draft item too (only "approved" renders)', async () => {
    const db = freshDb({ review_status: 'draft' })
    const res = await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO })
    expect(res.refused).toBe(true)
    expect(db.deductCalls).toBe(0)
  })
})

describe('renderApprovedScenes — approved render', () => {
  it('submits a bounded batch, charges once per scene, marks sections submitted', async () => {
    const db = freshDb()
    const res = await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO, maxScenes: 2 })
    expect(res.ok).toBe(true)
    expect(res.submitted).toBe(2) // bounded by maxScenes
    expect(db.deductCalls).toBe(2) // once per submitted scene
    expect(Object.keys(db.gens)).toHaveLength(2)
    const secs = db.run.storyboard.sections
    expect(secs[0].render_status).toBe('submitted')
    expect(secs[0].generation_id).toBeTruthy()
    expect(secs[0].narration_url).toContain('agent-scene-narration')
    expect(secs[2].render_status).toBeUndefined() // third scene not touched (bounded)
    expect(drainMock).toHaveBeenCalledTimes(1)
  })

  it('does not re-submit an already-linked scene (crash-resume safety, no double-charge)', async () => {
    const db = freshDb()
    db.run.storyboard.sections[0] = { ...db.run.storyboard.sections[0], render_status: 'submitted', generation_id: 'gen-existing' }
    const res = await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO, maxScenes: 5 })
    // scenes 2 & 3 submit; scene 1 (already linked) is skipped → no re-charge for it.
    expect(res.submitted).toBe(2)
    expect(db.deductCalls).toBe(2)
    expect(db.run.storyboard.sections[0].generation_id).toBe('gen-existing')
  })

  it('re-submits a crashed pre-claim (render_status=submitted but NO generation_id)', async () => {
    // The process died between the pre-claim write and the gen-row insert — no charge happened, so the
    // scene MUST be reclaimed (needsSubmit true) or it strands forever.
    const db = freshDb()
    db.run.storyboard.sections[0] = { ...db.run.storyboard.sections[0], render_status: 'submitted' } // no generation_id
    const res = await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO, maxScenes: 1 })
    expect(res.submitted).toBe(1) // scene 0 reclaimed + submitted
    expect(db.deductCalls).toBe(1)
    expect(db.run.storyboard.sections[0].generation_id).toBeTruthy()
  })

  it('keyframe failure falls back to text→video (scene still submits)', async () => {
    const db = freshDb()
    generateStoryImageMock.mockRejectedValue(new Error('image gen down'))
    const res = await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO, maxScenes: 1 })
    expect(res.submitted).toBe(1)
    expect(db.deductCalls).toBe(1)
  })

  it('insufficient credits stops the batch and marks the scene failed (deduct-first: no gen row)', async () => {
    const db = freshDb()
    db.deduct = () => ({ error: { message: 'Insufficient credits' } })
    const res = await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO, maxScenes: 3 })
    expect(res.submitted).toBe(0)
    expect(res.failed).toBe(1) // stopped after the first failed charge
    expect(db.deductCalls).toBe(1)
    const sec0 = db.run.storyboard.sections[0]
    expect(sec0.render_status).toBe('failed')
    // Deduct-first: the charge failed before any pending row was inserted → nothing to drain or charge.
    expect(Object.keys(db.gens)).toHaveLength(0)
    expect(sec0.generation_id).toBeNull()
    expect(sec0.linked_at).toBeNull()
  })

  it('charges BEFORE inserting any pending row, dedupes on the pre-generated id (#383 ordering invariant)', async () => {
    const db = freshDb()
    await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO, maxScenes: 1 })
    db.order.assertChargeFirst()
    expect(db.order.events[0]).toBe('deduct')
    // The scene's gen row carries the same id used as the section link + dedupe key.
    const sec0 = db.run.storyboard.sections[0]
    expect(sec0.generation_id).toBeTruthy()
    expect(db.gens[sec0.generation_id as string]).toBeTruthy()
  })

  it('insert fails after a successful charge → refund(genId), scene failed + unlinked, no free render', async () => {
    // insertError applies to every insert, so all eligible scenes fail (submitted never reaches the cap).
    const db = freshDb()
    db.insertError = 'duplicate key'
    const res = await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO, maxScenes: 3 })
    expect(res.submitted).toBe(0)
    expect(res.failed).toBe(3)
    expect(db.deductCalls).toBe(3) // each scene charged once...
    expect(refundVideoCredits).toHaveBeenCalledTimes(3) // ...then refunded best-effort per scene
    for (const sec of db.run.storyboard.sections) {
      expect(sec.render_status).toBe('failed')
      expect(sec.generation_id).toBeNull() // unlinked → terminal, never re-charged
    }
    expect(Object.keys(db.gens)).toHaveLength(0) // no pending row exists to drain
    expect(drainMock).not.toHaveBeenCalled()
  })

  it('multi-scene batch: every scene\'s deduct precedes ITS OWN pending insert (per-id pairing)', async () => {
    const db = freshDb()
    const res = await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO, maxScenes: 3 })
    expect(res.submitted).toBe(3)
    expect(db.deductCalls).toBe(3)
    db.order.assertChargeFirst()
    // Every insert carries an id and pairs with its own earlier deduct (not just the global first).
    const inserts = db.order.entries.filter((e) => e.type === 'pending-insert')
    expect(inserts).toHaveLength(3)
    for (const ins of inserts) expect(ins.id).toBeTruthy()
  })

  it('pre-link persist failure → scene NOT charged, left reclaimable (KTD2 durability)', async () => {
    const db = freshDb()
    db.runsUpdateFailAfter = 1 // the pre-claim write succeeds; the pre-link write (and later ones) fail
    const res = await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO, maxScenes: 1 })
    // The KTD2 claim never became durable, so NO money moved and NO drain-visible row exists.
    expect(db.deductCalls).toBe(0)
    expect(Object.keys(db.gens)).toHaveLength(0)
    expect(res.submitted).toBe(0)
  })

  it('KTD2 reclaim safety: a scene pre-linked with genId is never re-submitted → exactly one charge', async () => {
    // First pass submits scene 0 (pre-links generation_id BEFORE charging). A second pass must skip it.
    const db = freshDb()
    await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO, maxScenes: 1 })
    expect(db.deductCalls).toBe(1)
    const linkedId = db.run.storyboard.sections[0].generation_id
    expect(linkedId).toBeTruthy()
    // Second pass over the SAME storyboard state — scene 0 is linked, so only scenes 1..N are eligible.
    await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO, maxScenes: 1 })
    // scene 0 was not re-charged; its link is unchanged.
    expect(db.run.storyboard.sections[0].generation_id).toBe(linkedId)
    expect(db.gens[linkedId as string]).toBeTruthy()
  })
})

describe('renderApprovedScenes — failed-scene retry (#381)', () => {
  it('retryFailed requeues ONLY failed scenes and re-renders them; completed scenes untouched (no re-charge)', async () => {
    const db = freshDb({ video_status: 'rendered' })
    db.run.storyboard.sections = [
      { ...db.run.storyboard.sections[0], render_status: 'completed', generation_id: 'gen-done', clip_url: 'https://perm/0.mp4' },
      { ...db.run.storyboard.sections[1], render_status: 'failed', generation_id: null, error: 'insufficient credits' },
      { ...db.run.storyboard.sections[2], render_status: 'completed', generation_id: 'gen-done-2', clip_url: 'https://perm/2.mp4' },
    ]
    db.gens = { 'gen-done': { status: 'completed' }, 'gen-done-2': { status: 'completed' } }
    const res = await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO, maxScenes: 5, retryFailed: true })
    expect(res.ok).toBe(true)
    expect(res.submitted).toBe(1) // only the failed scene re-submits
    expect(db.deductCalls).toBe(1) // charged once, for the retried scene only
    const secs = db.run.storyboard.sections
    expect(secs[1].render_status).toBe('submitted') // failed → re-rendered
    expect(secs[1].generation_id).toBeTruthy()
    expect(secs[0].generation_id).toBe('gen-done') // completed scenes keep their gen row (no re-charge)
    expect(secs[2].generation_id).toBe('gen-done-2')
    expect(db.co.video_status).toBe('rendering')
  })

  it('review F2: a retry SUPERSEDES a prior accept — the partialAccept stamp is cleared under the lock', async () => {
    const db = freshDb({ video_status: 'rendered' })
    db.run.metadata = {
      agent_video: {
        aspectRatio: '9:16',
        partialAccept: { droppedIndexes: [1], acceptedBy: 'human-1', acceptedAt: 'x', via: 'route' },
      },
    }
    db.run.storyboard.sections = [
      { ...db.run.storyboard.sections[0], render_status: 'completed', generation_id: 'gen-done', clip_url: 'https://perm/0.mp4' },
      { ...db.run.storyboard.sections[1], render_status: 'failed', generation_id: null },
    ]
    db.gens = { 'gen-done': { status: 'completed' } }
    const res = await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO, maxScenes: 5, retryFailed: true })
    expect(res.ok).toBe(true)
    const agentVideo = (db.run.metadata as { agent_video: Record<string, unknown> }).agent_video
    expect(agentVideo.partialAccept).toBeNull() // the operator chose to render the dropped scenes after all
    expect(agentVideo.aspectRatio).toBe('9:16') // sibling keys survive the merge
  })

  it('without retryFailed, a rendered item is terminal (no requeue, no charge)', async () => {
    const db = freshDb({ video_status: 'rendered' })
    db.run.storyboard.sections = db.run.storyboard.sections.map((s) => ({ ...s, render_status: 'failed' as const, generation_id: null }))
    const res = await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO, maxScenes: 5 })
    expect(res.rendered).toBe(true)
    expect(res.submitted).toBe(0)
    expect(db.deductCalls).toBe(0)
  })

  it('a completed (stitched) item never retries even with retryFailed', async () => {
    const db = freshDb({ video_status: 'completed' })
    db.run.storyboard.sections = db.run.storyboard.sections.map((s) => ({ ...s, render_status: 'failed' as const, generation_id: null }))
    const res = await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO, retryFailed: true })
    expect(res.rendered).toBe(true)
    expect(db.deductCalls).toBe(0)
  })

  it('a STITCHING item never retries (in-lock guard, not just the route pre-check)', async () => {
    const db = freshDb({ video_status: 'stitching' })
    db.run.storyboard.sections = db.run.storyboard.sections.map((s, i) => ({ ...s, render_status: i === 0 ? ('failed' as const) : ('completed' as const), generation_id: i === 0 ? null : `gen-${i}` }))
    const res = await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO, retryFailed: true })
    expect(res.rendered).toBe(true)
    expect(db.deductCalls).toBe(0)
    expect(db.run.storyboard.sections[0].render_status).toBe('failed') // no requeue on a mid-stitch item
  })

  it('a failed requeue persist aborts the retry loudly — no in-memory-only retry', async () => {
    const db = freshDb({ video_status: 'rendered' })
    db.run.storyboard.sections = db.run.storyboard.sections.map((s) => ({ ...s, render_status: 'failed' as const, generation_id: null }))
    // R2-F7: the consent-clear (runs update #1) succeeds; the requeue write (#2) fails.
    db.runsUpdateFailAfter = 1
    const res = await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO, retryFailed: true })
    expect(res.ok).toBe(false)
    expect(res.reason).toMatch(/requeue/)
    expect(db.deductCalls).toBe(0)
    expect(db.co.video_status).toBe('rendered') // untouched — still retryable
  })

  it('R2-F7: a failed consent-clear aborts BEFORE any scene is requeued (no consent bypass)', async () => {
    const db = freshDb({ video_status: 'rendered' })
    db.run.storyboard.sections = db.run.storyboard.sections.map((s) => ({ ...s, render_status: 'failed' as const, generation_id: null }))
    db.run.metadata = { agent_video: { partialAccept: { droppedIndexes: [0, 1], acceptedBy: 'h', acceptedAt: 'x', via: 'route' } } }
    db.runsUpdateFailAfter = 0 // the clear (runs update #1) fails
    const res = await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO, retryFailed: true })
    expect(res.ok).toBe(false)
    expect(res.reason).toMatch(/clear the prior accept/)
    expect(db.deductCalls).toBe(0)
    // the failed scenes were NOT requeued — a surviving stamp must not race an auto-redispatch
    expect(db.run.storyboard.sections.every((s) => s.render_status === 'failed')).toBe(true)
  })
})

describe('reconcileAgentVideoScenes — completion + CDN re-sync', () => {
  it('is idempotent past rendering: a stitching item is left alone (no re-trigger flap)', async () => {
    const db = freshDb({ video_status: 'stitching' })
    db.run.storyboard.sections = db.run.storyboard.sections.map((s, i) => ({ ...s, render_status: 'completed', generation_id: `gen-${i}` }))
    db.gens = { 'gen-0': { status: 'completed', video_url: 'https://perm/0.mp4', storage_path: 'p0' }, 'gen-1': { status: 'completed', video_url: 'https://perm/1.mp4', storage_path: 'p1' }, 'gen-2': { status: 'completed', video_url: 'https://perm/2.mp4', storage_path: 'p2' } }
    const res = await reconcileAgentVideoScenes({ serviceClient: makeClient(db), workspaceId: WS, contentOutputId: CO, runId: RUN })
    expect(res.reconciled).toBe(0) // returned early
    expect(db.co.video_status).toBe('stitching') // NOT re-set / re-triggered
  })


  it('syncs clip URLs, maps completed gens, and flips the item to rendered when all done', async () => {
    const db = freshDb({ video_status: 'rendering' })
    // All three scenes submitted with completed gens carrying permanent URLs.
    db.run.storyboard.sections = db.run.storyboard.sections.map((s, i) => ({ ...s, render_status: 'submitted', generation_id: `gen-${i}` }))
    db.gens = { 'gen-0': { status: 'completed', video_url: 'https://perm/0.mp4', storage_path: 'p0' }, 'gen-1': { status: 'completed', video_url: 'https://perm/1.mp4', storage_path: 'p1' }, 'gen-2': { status: 'completed', video_url: 'https://perm/2.mp4', storage_path: 'p2' } }
    const res = await reconcileAgentVideoScenes({ serviceClient: makeClient(db), workspaceId: WS, contentOutputId: CO, runId: RUN })
    expect(res.rendered).toBe(true)
    expect(db.co.video_status).toBe('rendered')
    expect(db.run.storyboard.sections[0].clip_url).toBe('https://perm/0.mp4')
    expect(db.run.storyboard.sections[0].render_status).toBe('completed')
  })

  it('reaches a terminal state (rendered) when scenes are settled with a failure — no stranding', async () => {
    // scene 1 hit provider moderation (failed + refunded); scenes 0 & 2 completed + permanent.
    const db = freshDb({ video_status: 'rendering' })
    db.run.storyboard.sections = db.run.storyboard.sections.map((s, i) => ({ ...s, render_status: 'submitted', generation_id: `gen-${i}` }))
    db.gens = {
      'gen-0': { status: 'completed', video_url: 'https://perm/0.mp4', storage_path: 'p0' },
      'gen-1': { status: 'failed', video_url: null, storage_path: null },
      'gen-2': { status: 'completed', video_url: 'https://perm/2.mp4', storage_path: 'p2' },
    }
    const res = await reconcileAgentVideoScenes({ serviceClient: makeClient(db), workspaceId: WS, contentOutputId: CO, runId: RUN })
    expect(res.rendered).toBe(true) // ≥1 completed + all completed permanent → rendered (partial)
    expect(db.co.video_status).toBe('rendered')
    expect(db.run.storyboard.sections[1].render_status).toBe('failed')
  })

  it('terminalizes a CHARGE-failed scene (render_status=failed, NO generation_id) — never wedges rendering', async () => {
    // A deduct/insert failure patches { render_status: 'failed', generation_id: null }. needsSubmit()
    // never re-submits it, so it is terminal — reconcile must treat it as settled or the item wedges in
    // 'rendering' forever and the oldest-first cron re-selects it every tick.
    const db = freshDb({ video_status: 'rendering' })
    db.run.storyboard.sections = [
      { ...db.run.storyboard.sections[0], render_status: 'failed' }, // charge-failed → no generation_id
      { ...db.run.storyboard.sections[1], render_status: 'submitted', generation_id: 'gen-1' },
      { ...db.run.storyboard.sections[2], render_status: 'submitted', generation_id: 'gen-2' },
    ]
    db.gens = {
      'gen-1': { status: 'completed', video_url: 'https://perm/1.mp4', storage_path: 'p1' },
      'gen-2': { status: 'completed', video_url: 'https://perm/2.mp4', storage_path: 'p2' },
    }
    const res = await reconcileAgentVideoScenes({ serviceClient: makeClient(db), workspaceId: WS, contentOutputId: CO, runId: RUN })
    expect(res.rendered).toBe(true)
    expect(db.co.video_status).toBe('rendered') // NOT stuck at 'rendering'
  })

  it('flips to failed (not stuck) when EVERY scene failed at charge time (no generation_ids)', async () => {
    const db = freshDb({ video_status: 'rendering' })
    db.run.storyboard.sections = db.run.storyboard.sections.map((s) => ({ ...s, render_status: 'failed' as const }))
    db.gens = {}
    const res = await reconcileAgentVideoScenes({ serviceClient: makeClient(db), workspaceId: WS, contentOutputId: CO, runId: RUN })
    expect(res.rendered).toBe(false)
    expect(db.co.video_status).toBe('failed')
  })

  it('does not flip to terminal while a completed clip is still on the CDN (not permanent) even with a failure settled', async () => {
    const db = freshDb({ video_status: 'rendering' })
    db.run.storyboard.sections = db.run.storyboard.sections.map((s, i) => ({ ...s, render_status: 'submitted', generation_id: `gen-${i}` }))
    db.gens = {
      'gen-0': { status: 'completed', video_url: 'https://cdn/0.mp4', storage_path: null }, // not permanent yet
      'gen-1': { status: 'failed', video_url: null, storage_path: null },
      'gen-2': { status: 'completed', video_url: 'https://perm/2.mp4', storage_path: 'p2' },
    }
    const res = await reconcileAgentVideoScenes({ serviceClient: makeClient(db), workspaceId: WS, contentOutputId: CO, runId: RUN })
    expect(res.rendered).toBe(false)
    expect(db.co.video_status).toBe('rendering')
  })

  it('HEALS a linked-but-rowless scene past the grace window → refund + reset to queued (U3)', async () => {
    const db = freshDb({ video_status: 'rendering' })
    const stale = new Date(Date.now() - 10 * 60 * 1000).toISOString() // older than HEAL_GRACE_MS (5 min)
    db.run.storyboard.sections = [
      { ...db.run.storyboard.sections[0], render_status: 'submitted', generation_id: 'gen-missing', linked_at: stale },
      { ...db.run.storyboard.sections[1], render_status: 'submitted', generation_id: 'gen-1', linked_at: stale },
      { ...db.run.storyboard.sections[2], render_status: 'submitted', generation_id: 'gen-2', linked_at: stale },
    ]
    db.gens = {
      // gen-missing intentionally absent (crash between pre-link and insert)
      'gen-1': { status: 'completed', video_url: 'https://perm/1.mp4', storage_path: 'p1' },
      'gen-2': { status: 'completed', video_url: 'https://perm/2.mp4', storage_path: 'p2' },
    }
    const res = await reconcileAgentVideoScenes({ serviceClient: makeClient(db), workspaceId: WS, contentOutputId: CO, runId: RUN })
    expect(refundVideoCredits).toHaveBeenCalledTimes(1) // best-effort (no-ops without a row)
    const sec0 = db.run.storyboard.sections[0]
    expect(sec0.render_status).toBe('queued') // reset to re-render
    expect(sec0.generation_id).toBeNull()
    expect(sec0.linked_at).toBeNull()
    expect(res.rendered).toBe(false) // a re-queued scene is not terminal
    expect(db.co.video_status).toBe('rendering') // item stays rendering; next tick re-submits
  })

  it('a FAILED gen-row read is NOT a missing row — no heal, no refund, scene untouched', async () => {
    const db = freshDb({ video_status: 'rendering' })
    const stale = new Date(Date.now() - 10 * 60 * 1000).toISOString() // past HEAL_GRACE_MS
    db.run.storyboard.sections = db.run.storyboard.sections.map((s, i) => ({ ...s, render_status: 'submitted', generation_id: `gen-${i}`, linked_at: stale }))
    db.gens = {
      'gen-0': { status: 'processing', video_url: null, storage_path: null }, // rows EXIST…
      'gen-1': { status: 'processing', video_url: null, storage_path: null },
      'gen-2': { status: 'processing', video_url: null, storage_path: null },
    }
    db.genReadError = true // …but every read resolves { data: null, error } (transient blip)
    const res = await reconcileAgentVideoScenes({ serviceClient: makeClient(db), workspaceId: WS, contentOutputId: CO, runId: RUN })
    expect(refundVideoCredits).not.toHaveBeenCalled()
    const sec0 = db.run.storyboard.sections[0]
    expect(sec0.render_status).toBe('submitted') // untouched — next pass re-reads
    expect(sec0.generation_id).toBe('gen-0')
    expect(res.rendered).toBe(false)
  })

  it('does NOT heal a linked-but-rowless scene inside the grace window (transient read blip)', async () => {
    const db = freshDb({ video_status: 'rendering' })
    const recent = new Date(Date.now() - 30 * 1000).toISOString() // well inside HEAL_GRACE_MS
    db.run.storyboard.sections = [
      { ...db.run.storyboard.sections[0], render_status: 'submitted', generation_id: 'gen-missing', linked_at: recent },
      { ...db.run.storyboard.sections[1], render_status: 'submitted', generation_id: 'gen-1', linked_at: recent },
      { ...db.run.storyboard.sections[2], render_status: 'submitted', generation_id: 'gen-2', linked_at: recent },
    ]
    db.gens = {
      'gen-1': { status: 'completed', video_url: 'https://perm/1.mp4', storage_path: 'p1' },
      'gen-2': { status: 'completed', video_url: 'https://perm/2.mp4', storage_path: 'p2' },
    }
    await reconcileAgentVideoScenes({ serviceClient: makeClient(db), workspaceId: WS, contentOutputId: CO, runId: RUN })
    expect(refundVideoCredits).not.toHaveBeenCalled()
    const sec0 = db.run.storyboard.sections[0]
    expect(sec0.render_status).toBe('submitted') // untouched — waits for the grace to elapse
    expect(sec0.generation_id).toBe('gen-missing')
    expect(db.co.video_status).toBe('rendering')
  })

  it('holds a PARTIAL terminal item at rendered (no auto-stitch) so the failed-scene retry stays reachable', async () => {
    process.env.VIDEO_STITCH_WORKER_URL = 'https://worker.example'
    process.env.VIDEO_STITCH_WORKER_SECRET = 'sekret'
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    try {
      const db = freshDb({ video_status: 'rendering' })
      db.run.storyboard.sections = [
        { ...db.run.storyboard.sections[0], render_status: 'completed', generation_id: 'gen-0', clip_url: 'https://perm/0.mp4' },
        { ...db.run.storyboard.sections[1], render_status: 'failed', generation_id: null },
        { ...db.run.storyboard.sections[2], render_status: 'completed', generation_id: 'gen-2', clip_url: 'https://perm/2.mp4' },
      ]
      db.gens = {
        'gen-0': { status: 'completed', video_url: 'https://perm/0.mp4', storage_path: 'p0' },
        'gen-2': { status: 'completed', video_url: 'https://perm/2.mp4', storage_path: 'p2' },
      }
      const res = await reconcileAgentVideoScenes({ serviceClient: makeClient(db), workspaceId: WS, contentOutputId: CO, runId: RUN })
      expect(res.rendered).toBe(true)
      expect(fetchMock).not.toHaveBeenCalled() // a partial item is NEVER auto-stitched (retry stays reachable)
      expect(db.co.video_status).toBe('rendered')
      expect((db.co as Record<string, unknown>).video_stage).toBe('awaiting retry or stitch')
    } finally {
      vi.unstubAllGlobals()
      delete process.env.VIDEO_STITCH_WORKER_URL
      delete process.env.VIDEO_STITCH_WORKER_SECRET
    }
  })

  it('review F3: a settled partial WITH a durable accept stamp RE-DISPATCHES the stitch instead of parking', async () => {
    process.env.VIDEO_STITCH_WORKER_URL = 'https://worker.example'
    process.env.VIDEO_STITCH_WORKER_SECRET = 'sekret'
    const fetchMock = vi.fn(async () => new Response(null, { status: 202 }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      // The watchdog-reclaim shape: item back at `rendering`, scenes settle again, consent already given.
      const db = freshDb({ video_status: 'rendering' })
      ;(db.co as Record<string, unknown>).video_stage = 'stitch stalled — retrying'
      db.run.metadata = {
        agent_video: { partialAccept: { droppedIndexes: [1], acceptedBy: 'human-1', acceptedAt: 'x', via: 'route' } },
      }
      db.run.storyboard.sections = [
        { ...db.run.storyboard.sections[0], render_status: 'completed', generation_id: 'gen-0', clip_url: 'https://perm/0.mp4' },
        { ...db.run.storyboard.sections[1], render_status: 'failed', generation_id: null },
      ]
      db.gens = { 'gen-0': { status: 'completed', video_url: 'https://perm/0.mp4', storage_path: 'p0' } }
      const res = await reconcileAgentVideoScenes({ serviceClient: makeClient(db), workspaceId: WS, contentOutputId: CO, runId: RUN })
      expect(res.rendered).toBe(true)
      expect(fetchMock).toHaveBeenCalledTimes(1) // consent is durable — the stitch re-enters
      expect(db.co.video_status).toBe('stitching')
    } finally {
      vi.unstubAllGlobals()
      delete process.env.VIDEO_STITCH_WORKER_URL
      delete process.env.VIDEO_STITCH_WORKER_SECRET
    }
  })

  it('R2-F6: an accepted partial that has hit the auto-redispatch cap PARKS for a manual retry (no dispatch)', async () => {
    process.env.VIDEO_STITCH_WORKER_URL = 'https://worker.example'
    process.env.VIDEO_STITCH_WORKER_SECRET = 'sekret'
    const fetchMock = vi.fn(async () => new Response(null, { status: 202 }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const db = freshDb({ video_status: 'rendering' })
      ;(db.co as Record<string, unknown>).video_stage = 'stitch stalled — retrying'
      db.run.metadata = {
        agent_video: {
          partialAccept: { droppedIndexes: [1], acceptedBy: 'human-1', acceptedAt: 'x', via: 'route' },
          stitchRedispatchCount: MAX_STITCH_REDISPATCHES, // budget already spent
        },
      }
      db.run.storyboard.sections = [
        { ...db.run.storyboard.sections[0], render_status: 'completed', generation_id: 'gen-0', clip_url: 'https://perm/0.mp4' },
        { ...db.run.storyboard.sections[1], render_status: 'failed', generation_id: null },
      ]
      db.gens = { 'gen-0': { status: 'completed', video_url: 'https://perm/0.mp4', storage_path: 'p0' } }
      const res = await reconcileAgentVideoScenes({ serviceClient: makeClient(db), workspaceId: WS, contentOutputId: CO, runId: RUN })
      expect(res.rendered).toBe(true)
      expect(fetchMock).not.toHaveBeenCalled() // budget exhausted — no more auto-redispatch loop
      expect(db.co.video_status).toBe('rendered')
      expect((db.co as Record<string, unknown>).video_stage).toBe(STITCH_FAILED_RETRYABLE_STAGE) // manual affordance
    } finally {
      vi.unstubAllGlobals()
      delete process.env.VIDEO_STITCH_WORKER_URL
      delete process.env.VIDEO_STITCH_WORKER_SECRET
    }
  })

  it('review F3: after a REAL stitch failure the accepted partial does NOT auto-redispatch (manual retry only)', async () => {
    process.env.VIDEO_STITCH_WORKER_URL = 'https://worker.example'
    process.env.VIDEO_STITCH_WORKER_SECRET = 'sekret'
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    try {
      const db = freshDb({ video_status: 'rendering' })
      ;(db.co as Record<string, unknown>).video_stage = 'stitch failed: ffmpeg exited 1'
      db.run.metadata = {
        agent_video: { partialAccept: { droppedIndexes: [1], acceptedBy: 'human-1', acceptedAt: 'x', via: 'route' } },
      }
      db.run.storyboard.sections = [
        { ...db.run.storyboard.sections[0], render_status: 'completed', generation_id: 'gen-0', clip_url: 'https://perm/0.mp4' },
        { ...db.run.storyboard.sections[1], render_status: 'failed', generation_id: null },
      ]
      db.gens = { 'gen-0': { status: 'completed', video_url: 'https://perm/0.mp4', storage_path: 'p0' } }
      const res = await reconcileAgentVideoScenes({ serviceClient: makeClient(db), workspaceId: WS, contentOutputId: CO, runId: RUN })
      expect(res.rendered).toBe(true)
      expect(fetchMock).not.toHaveBeenCalled() // no dispatch→fail→recover→dispatch loop
      expect(db.co.video_status).toBe('rendered')
    } finally {
      vi.unstubAllGlobals()
      delete process.env.VIDEO_STITCH_WORKER_URL
      delete process.env.VIDEO_STITCH_WORKER_SECRET
    }
  })

  it('ENG-2383: never copies or keeps a video from outside the run and its workspace', async () => {
    const db = freshDb({ video_status: 'rendering' })
    db.run.storyboard.sections = db.run.storyboard.sections.map((s, i) => ({ ...s, render_status: 'submitted' as const, generation_id: `gen-${i}`, clip_url: i === 0 ? 'https://theirs/already.mp4' : null }))
    const done = (n: number) => ({ status: 'completed', video_url: `https://perm/${n}.mp4`, storage_path: `p${n}` })
    db.gens = {
      'gen-0': { ...done(0), publisher_id: 'somebody-else', client_workspace_id: 'other-ws' },
      'gen-1': { ...done(1) },
      // A colleague's retry in the same workspace.
      'gen-2': { ...done(2), publisher_id: 'colleague', client_workspace_id: WS },
    }
    const res = await reconcileAgentVideoScenes({ serviceClient: makeClient(db), workspaceId: WS, contentOutputId: CO, runId: RUN })
    expect(db.run.storyboard.sections.map((s) => [s.render_status, s.clip_url])).toEqual([
      ['failed', null], ['completed', 'https://perm/1.mp4'], ['completed', 'https://perm/2.mp4'],
    ])
    expect(db.run.storyboard.sections[0].error).toContain('outside this workspace')
    expect(res.rendered).toBe(true)
  })

  it('re-syncs the denorm clip URL when the gen row swaps CDN → permanent (does not flip early)', async () => {
    const db = freshDb({ video_status: 'rendering' })
    db.run.storyboard.sections = db.run.storyboard.sections.map((s, i) => ({ ...s, render_status: i === 0 ? 'completed' : 'submitted', generation_id: `gen-${i}`, clip_url: i === 0 ? 'https://cdn/old-0.mp4' : null }))
    db.gens = { 'gen-0': { status: 'completed', video_url: 'https://perm/new-0.mp4', storage_path: 'p0' }, 'gen-1': { status: 'processing', video_url: null, storage_path: null }, 'gen-2': { status: 'processing', video_url: null, storage_path: null } }
    const res = await reconcileAgentVideoScenes({ serviceClient: makeClient(db), workspaceId: WS, contentOutputId: CO, runId: RUN })
    expect(res.rendered).toBe(false) // not all completed
    expect(db.co.video_status).toBe('rendering') // unchanged
    expect(db.run.storyboard.sections[0].clip_url).toBe('https://perm/new-0.mp4') // re-synced to permanent
  })
})

/**
 * Regression: `runs.storyboard` is one jsonb column, so every write from this module MUST merge onto
 * the object it read — a bare `{ sections }` silently drops `assembly_version`, and the review page
 * (`/w/[workspaceId]/video/[id]`) hard-404s a storyboard without it. That 404 is invisible to the
 * pipeline (rendering completes fine) and only surfaces when a human opens the link, which is how
 * four production videos across three workspaces lost their review surface between Jul 23 and Aug 31.
 * These assert the SIBLING KEY survives, which no scene/status assertion can see.
 */
describe('writeSections — storyboard sibling keys survive (assembly_version)', () => {
  it('keeps assembly_version through a full approved render', async () => {
    const db = freshDb()
    db.run.storyboard = { assembly_version: 1, sections: sections() } as typeof db.run.storyboard
    const res = await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO })
    expect(res.ok).toBe(true)
    expect(db.runsUpdates).toBeGreaterThan(0) // the storyboard really was rewritten
    expect((db.run.storyboard as Record<string, unknown>).assembly_version).toBe(1)
  })

  it('keeps assembly_version through a failed-scene requeue', async () => {
    const db = freshDb({ video_status: 'rendered' })
    db.run.storyboard = {
      assembly_version: 3,
      sections: sections().map((s, i) => ({ ...s, render_status: i === 0 ? 'failed' : 'completed', generation_id: i === 0 ? null : `gen-${i}` })),
    } as typeof db.run.storyboard
    await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO, retryFailed: true })
    expect((db.run.storyboard as Record<string, unknown>).assembly_version).toBe(3)
  })

  it('keeps assembly_version through a reconcile that rewrites sections', async () => {
    const db = freshDb({ video_status: 'rendering' })
    db.run.storyboard = {
      assembly_version: 2,
      sections: sections().map((s, i) => ({ ...s, render_status: 'submitted' as const, generation_id: `gen-${i}`, clip_url: null })),
    } as typeof db.run.storyboard
    db.gens = {
      'gen-0': { status: 'completed', video_url: 'https://perm/0.mp4', storage_path: 'p0' },
      'gen-1': { status: 'processing', video_url: null, storage_path: null },
      'gen-2': { status: 'processing', video_url: null, storage_path: null },
    }
    await reconcileAgentVideoScenes({ serviceClient: makeClient(db), workspaceId: WS, contentOutputId: CO, runId: RUN })
    expect(db.run.storyboard.sections[0].clip_url).toBe('https://perm/0.mp4') // it DID rewrite
    expect((db.run.storyboard as Record<string, unknown>).assembly_version).toBe(2)
  })
})
