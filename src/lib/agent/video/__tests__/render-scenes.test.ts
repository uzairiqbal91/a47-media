/**
 * U6 — multi-scene render orchestration: server-side approval re-check (R4), charge-once per scene,
 * failure isolation, and reconcile→rendered with CDN-expiry re-sync.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// ─── mock the paid generation + narration substrate ───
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
vi.mock('@/lib/ai/ai-video-models', () => ({ calculateVideoCreditCost: (_m: string, d: number) => d }))
vi.mock('@/lib/ai/story-studio/prompts', () => ({ buildKeyframePrompt: (p: string) => p }))
vi.mock('@/lib/ai/audio-utils', () => ({ chunkTextForTTS: (t: string) => [t], concatenateWavBuffers: (b: ArrayBuffer[]) => b[0] }))
vi.mock('@/lib/ai/elevenlabs-tts', () => ({
  ElevenLabsProvider: class {
    prepareText = (t: string) => t
    synthesize = async () => new ArrayBuffer(44)
  },
}))
vi.mock('@/lib/credits/refund-video-credits', () => ({ refundVideoCredits: vi.fn(async () => true) }))

import { renderApprovedScenes, reconcileAgentVideoScenes } from '@/lib/agent/video/render-scenes'
import type { StoryboardSection } from '@/lib/agent/video/build-storyboard'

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
  run: { id: string; publisher_id: string; storyboard: { sections: StoryboardSection[] } }
  gens: Record<string, Record<string, unknown>>
  genSeq: number
  deduct: (args: Record<string, unknown>) => { data?: unknown; error: { message: string } | null }
  deductCalls: number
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
      if (op === 'select') return { data: { storyboard: db.run.storyboard }, error: null }
      if (op === 'update') { if (vals?.storyboard) db.run.storyboard = vals.storyboard as { sections: StoryboardSection[] }; return { data: null, error: null } }
    }
    if (table === 'ai_video_generations') {
      if (op === 'insert') { const id = `gen-${++db.genSeq}`; db.gens[id] = { id, status: 'pending', video_url: null, storage_path: null, ...vals }; return { data: { id }, error: null } }
      if (op === 'update') { const g = db.gens[filters.id as string]; if (g) Object.assign(g, vals); return { data: null, error: null } }
      if (op === 'select') { void cols; void mode; return { data: db.gens[filters.id as string] ?? null, error: null } }
    }
    // Narration voice resolution: no brand kit → falls back to the default active video_voice.
    if (table === 'client_workspaces') return { data: { brand_kit_id: null }, error: null }
    if (table === 'video_voices') return { data: { elevenlabs_voice_id: 'el-voice-1' }, error: null }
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
    rpc: async (fn: string, args: Record<string, unknown>) => { if (fn === 'deduct_credits') { db.deductCalls++; return db.deduct(args) } return { data: null, error: null } },
    storage: { from: () => ({ upload: async () => ({ error: null }), getPublicUrl: (p: string) => ({ data: { publicUrl: `https://pub/${p}` } }) }) },
  } as never
}

function freshDb(overrides: Partial<{ review_status: string; video_status: string }> = {}) {
  return {
    co: { id: CO, run_id: RUN, client_workspace_id: WS, review_status: overrides.review_status ?? 'approved', video_status: overrides.video_status ?? 'storyboarding', is_current: true, content: { kind: 'agent_video_storyboard' } },
    run: { id: RUN, publisher_id: ACTOR, storyboard: { sections: sections() } },
    gens: {} as Record<string, Record<string, unknown>>,
    genSeq: 0,
    deductCalls: 0,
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

  it('insufficient credits stops the batch and marks the scene failed (no partial double-charge)', async () => {
    const db = freshDb()
    db.deduct = () => ({ error: { message: 'Insufficient credits' } })
    const res = await renderApprovedScenes({ serviceClient: makeClient(db), workspaceId: WS, actorUserId: ACTOR, contentOutputId: CO, maxScenes: 3 })
    expect(res.submitted).toBe(0)
    expect(res.failed).toBe(1) // stopped after the first failed charge
    expect(db.deductCalls).toBe(1)
    expect(db.run.storyboard.sections[0].render_status).toBe('failed')
    // The cancelled gen row must not remain 'pending' (would be drained + charged).
    const gen = Object.values(db.gens)[0]
    expect(gen.status).toBe('cancelled')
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
