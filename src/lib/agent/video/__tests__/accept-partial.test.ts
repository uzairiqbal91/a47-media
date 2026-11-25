/**
 * U9 — the accept-partial chokepoint: in-lock re-verification, provenance stamp, CAS
 * `rendered → stitching`, dispatch, and every 409 in the matrix.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

let lockAcquired = true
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
  withAdvisoryLock: async (_c: unknown, _k: unknown, work: () => Promise<unknown>) =>
    lockAcquired ? { acquired: true, result: await work() } : { acquired: false },
}))

import { unusableScenes } from '@/lib/agent/video/scene-ownership'
import { acceptPartialAndStitch } from '@/lib/agent/video/accept-partial'
import { STITCH_FAILED_RETRYABLE_STAGE } from '@/lib/agent/video/stitch'
import { AGENT_VIDEO_STORYBOARD_KIND } from '@/lib/agent/media-bridge'
import type { StoryboardSection } from '@/lib/agent/video/build-storyboard'

function sections(): StoryboardSection[] {
  return [
    { title: 'S1', duration: 6, narration: 'one', image_prompt: 'p1', render_status: 'completed', clip_url: 'https://perm/1.mp4', narration_url: 'https://perm/1.wav' },
    { title: 'S2', duration: 6, narration: '', image_prompt: 'p2', render_status: 'failed', clip_url: null, error: 'provider moderation' },
    { title: 'S3', duration: 6, narration: 'three', image_prompt: 'p3', render_status: 'completed', clip_url: 'https://perm/3.mp4', narration_url: null },
  ]
}

interface CoSeed {
  review_status?: string | null
  video_status?: string | null
  video_stage?: string | null
  kind?: string
  sections?: StoryboardSection[]
  agentVideo?: Record<string, unknown>
}

/**
 * Table-aware stub for the chokepoint's exact call shapes: the in-lock co re-read
 * (select→eq×3→maybeSingle), runs meta read/write (patchAgentVideoMeta), the CAS
 * (update→eq×3→select→maybeSingle), the heartbeat clear (update→eq, awaited bare), and the
 * dispatch-failure revert.
 */
function fakeClient(seed: CoSeed, opts: { casMiss?: boolean } = {}) {
  const coUpdates: Array<{ vals: Record<string, unknown>; filters: Record<string, unknown> }> = []
  const metaWrites: Array<Record<string, unknown>> = []
  let meta: Record<string, unknown> = { agent_video: { aspectRatio: '9:16', ...(seed.agentVideo ?? {}) } }

  const co = {
    id: 'co-1',
    run_id: 'run-1',
    content: { kind: seed.kind ?? AGENT_VIDEO_STORYBOARD_KIND },
    review_status: seed.review_status ?? 'approved',
    video_status: seed.video_status ?? 'rendered',
    video_stage: seed.video_stage ?? null,
    runs: { id: 'run-1', metadata: meta, storyboard: { sections: seed.sections ?? sections() } },
  }

  function builder(table: string) {
    const state = { op: 'select', filters: {} as Record<string, unknown>, vals: null as Record<string, unknown> | null }
    const b: Record<string, unknown> = {}
    b.select = () => b
    b.update = (vals: Record<string, unknown>) => { state.op = 'update'; state.vals = vals; return b }
    b.eq = (col: string, val: unknown) => { state.filters[col] = val; return b }
    b.maybeSingle = async () => {
      if (table === 'content_outputs' && state.op === 'select') return { data: co, error: null }
      if (table === 'content_outputs' && state.op === 'update') {
        coUpdates.push({ vals: state.vals!, filters: state.filters })
        return { data: opts.casMiss ? null : { id: 'co-1' }, error: null }
      }
      if (table === 'runs') return { data: { metadata: meta }, error: null }
      return { data: null, error: null }
    }
    b.then = (res: (v: unknown) => unknown) => {
      if (table === 'runs' && state.op === 'update') {
        metaWrites.push(state.vals!)
        meta = state.vals!.metadata as Record<string, unknown>
      }
      if (table === 'content_outputs' && state.op === 'update') coUpdates.push({ vals: state.vals!, filters: state.filters })
      return Promise.resolve({ error: null }).then(res)
    }
    return b
  }
  return { client: { from: (t: string) => builder(t) } as never, coUpdates, metaWrites }
}

const BASE = {
  workspaceId: 'ws-1',
  contentOutputId: 'co-1',
  actor: { userId: 'human-1', via: 'route' as const },
  mode: 'accept_partial' as const,
}

beforeEach(() => {
  lockAcquired = true
  process.env.VIDEO_STITCH_WORKER_URL = 'https://worker.example'
  process.env.VIDEO_STITCH_WORKER_SECRET = 'sekret'
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 202 })))
})
afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.VIDEO_STITCH_WORKER_URL
  delete process.env.VIDEO_STITCH_WORKER_SECRET
})

describe('acceptPartialAndStitch — accept_partial', () => {
  it('happy path: stamps provenance BEFORE the CAS, CASes rendered→stitching, POSTs completed scenes only', async () => {
    const { client, coUpdates, metaWrites } = fakeClient({})
    const res = await acceptPartialAndStitch({ serviceClient: client, ...BASE })
    expect(res).toMatchObject({ ok: true, droppedIndexes: [1], completedCount: 2 })
    // provenance stamped into runs.metadata.agent_video (merged, not clobbered)
    const stamped = (metaWrites[0].metadata as { agent_video: Record<string, unknown> }).agent_video
    expect(stamped.partialAccept).toMatchObject({ droppedIndexes: [1], acceptedBy: 'human-1', via: 'route' })
    expect((stamped.partialAccept as { acceptedAt: string }).acceptedAt).toBeTruthy()
    expect(stamped.stitchStartedAt).toBeTruthy()
    expect(stamped.aspectRatio).toBe('9:16') // sibling keys preserved
    // CAS filtered on the current state
    const cas = coUpdates.find((u) => u.vals.video_status === 'stitching')!
    expect(cas.filters.video_status).toBe('rendered')
    // dispatch carries only the completed clips
    const fetchMock = vi.mocked(fetch)
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string)
    expect(body.scenes).toHaveLength(2)
  })

  it('agent actor: the stamp carries via=agent and the agent task id (auditable human instruction)', async () => {
    const { client, metaWrites } = fakeClient({})
    const res = await acceptPartialAndStitch({
      serviceClient: client,
      ...BASE,
      actor: { userId: 'triggering-human', via: 'agent', agentTaskId: 'task-42' },
    })
    expect(res.ok).toBe(true)
    const stamped = (metaWrites[0].metadata as { agent_video: Record<string, unknown> }).agent_video
    expect(stamped.partialAccept).toMatchObject({ acceptedBy: 'triggering-human', via: 'agent', agentTaskId: 'task-42' })
  })

  it('409 on a clean rendered item (no failed scenes — nothing to accept)', async () => {
    const clean = sections().map((s) => ({ ...s, render_status: 'completed' as const, clip_url: 'https://perm/x.mp4' }))
    const { client, coUpdates } = fakeClient({ sections: clean })
    const res = await acceptPartialAndStitch({ serviceClient: client, ...BASE })
    expect(res).toMatchObject({ ok: false, status: 409 })
    expect(coUpdates).toHaveLength(0)
  })

  it.each(['rendering', 'completed', 'published-ish failed'])('409 when the item is not rendered (%s)', async (label) => {
    const status = label === 'published-ish failed' ? 'failed' : label
    const { client } = fakeClient({ video_status: status })
    const res = await acceptPartialAndStitch({ serviceClient: client, ...BASE })
    expect(res).toMatchObject({ ok: false, status: 409 })
  })

  it('idempotent no-op when already stitching (concurrent accept won)', async () => {
    const { client } = fakeClient({ video_status: 'stitching' })
    const res = await acceptPartialAndStitch({ serviceClient: client, ...BASE })
    expect(res).toMatchObject({ ok: true, alreadyStitching: true })
  })

  it('409 when not approved (server-side approval re-check)', async () => {
    const { client } = fakeClient({ review_status: 'pending_review' })
    const res = await acceptPartialAndStitch({ serviceClient: client, ...BASE })
    expect(res).toMatchObject({ ok: false, status: 409 })
    expect((res as { reason: string }).reason).toMatch(/not approved/)
  })

  it('409 while scenes are still unsettled (never accept mid-render)', async () => {
    const mixed = sections()
    mixed[2] = { ...mixed[2], render_status: 'submitted' }
    const { client } = fakeClient({ sections: mixed })
    const res = await acceptPartialAndStitch({ serviceClient: client, ...BASE })
    expect(res).toMatchObject({ ok: false, status: 409 })
    expect((res as { reason: string }).reason).toMatch(/still rendering/)
  })

  it('409 "render in progress" when the advisory lock is held (accept-during-retry)', async () => {
    lockAcquired = false
    const { client } = fakeClient({})
    const res = await acceptPartialAndStitch({ serviceClient: client, ...BASE })
    expect(res).toMatchObject({ ok: false, status: 409 })
    expect((res as { reason: string }).reason).toMatch(/render is in progress/)
  })

  it('double-click: the CAS loser is an idempotent no-op, not an error', async () => {
    const { client } = fakeClient({}, { casMiss: true })
    const res = await acceptPartialAndStitch({ serviceClient: client, ...BASE })
    expect(res).toMatchObject({ ok: true, alreadyStitching: true })
  })

  it('dispatch failure: reverts to rendered with the retryable stage + prior progress; the consent stamp SURVIVES', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 503 })))
    const { client, coUpdates, metaWrites } = fakeClient({})
    const res = await acceptPartialAndStitch({ serviceClient: client, ...BASE })
    expect(res).toMatchObject({ ok: false, status: 502 })
    const revert = coUpdates[coUpdates.length - 1]
    expect(revert.vals).toMatchObject({ video_status: 'rendered', video_stage: STITCH_FAILED_RETRYABLE_STAGE })
    // the pre-claim progress is restored — never leave a near-done 90 on a non-stitching item
    expect(revert.vals.video_progress).not.toBe(90)
    expect(revert.filters.video_status).toBe('stitching') // CAS'd revert
    // provenance still stamped — a later retry_stitch redispatches without re-asking
    const stamped = (metaWrites[0].metadata as { agent_video: Record<string, unknown> }).agent_video
    expect(stamped.partialAccept).toBeTruthy()
  })

  it('review F10: a completed-but-CLIPLESS scene is counted as DROPPED, never silently vanished', async () => {
    const secs = sections()
    secs[2] = { ...secs[2], clip_url: null } // completed, no clip — will not be in the stitched video
    const { client, metaWrites } = fakeClient({ sections: secs })
    const res = await acceptPartialAndStitch({ serviceClient: client, ...BASE })
    expect(res).toMatchObject({ ok: true, droppedIndexes: [1, 2], completedCount: 1 })
    const stamped = (metaWrites[0].metadata as { agent_video: Record<string, unknown> }).agent_video
    expect((stamped.partialAccept as { droppedIndexes: number[] }).droppedIndexes).toEqual([1, 2])
  })

  it('404 when the item is not in this workspace', async () => {
    const { client } = fakeClient({})
    ;(client as { from: unknown }).from = () => ({
      select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }),
    })
    const res = await acceptPartialAndStitch({ serviceClient: client, ...BASE })
    expect(res).toMatchObject({ ok: false, status: 404 })
  })
})

describe('acceptPartialAndStitch — retry_stitch', () => {
  it('re-dispatches a recovered CLEAN stitch failure (no failed scenes) without a provenance stamp', async () => {
    const clean = sections().map((s) => ({ ...s, render_status: 'completed' as const, clip_url: 'https://perm/x.mp4' }))
    const { client, metaWrites } = fakeClient({ sections: clean, video_stage: STITCH_FAILED_RETRYABLE_STAGE })
    const res = await acceptPartialAndStitch({ serviceClient: client, ...BASE, mode: 'retry_stitch' })
    expect(res.ok).toBe(true)
    const stamped = (metaWrites[0].metadata as { agent_video: Record<string, unknown> }).agent_video
    expect(stamped.partialAccept).toBeUndefined()
    expect(stamped.stitchStartedAt).toBeTruthy()
  })

  it('R2-F8: retry_stitch re-dispatches with failed scenes present + NO prior stamp, when ≥1 clip-ready', async () => {
    // Round 2 removed the "accept the partial first" 409 — a retry_stitch is a re-dispatch, not a
    // new drop decision. It stitches only the clip-ready scenes (postStitchJob filters); the
    // response's droppedIndexes tells the caller what will not be in the video. The zero-stitchable
    // case is still guarded by the "no completed scenes to stitch" 409 above.
    const { client } = fakeClient({ video_stage: STITCH_FAILED_RETRYABLE_STAGE })
    const res = await acceptPartialAndStitch({ serviceClient: client, ...BASE, mode: 'retry_stitch' })
    expect(res.ok).toBe(true)
    expect((res as { droppedIndexes: number[] }).droppedIndexes).toEqual([1]) // the failed scene
  })

  it('R2-F8: retry_stitch 409s ONLY when there is nothing clip-ready to stitch', async () => {
    const noClips = sections().map((s) => ({ ...s, render_status: 'failed' as const, clip_url: null }))
    const { client } = fakeClient({ sections: noClips, video_stage: STITCH_FAILED_RETRYABLE_STAGE })
    const res = await acceptPartialAndStitch({ serviceClient: client, ...BASE, mode: 'retry_stitch' })
    expect(res).toMatchObject({ ok: false, status: 409 })
    expect((res as { reason: string }).reason).toMatch(/no completed scenes/)
  })

  it('proceeds when failed scenes exist AND a prior accept stamp is present (no re-consent)', async () => {
    const { client } = fakeClient({
      video_stage: STITCH_FAILED_RETRYABLE_STAGE,
      agentVideo: { partialAccept: { droppedIndexes: [1], acceptedBy: 'human-1', acceptedAt: 'x', via: 'route' } },
    })
    const res = await acceptPartialAndStitch({ serviceClient: client, ...BASE, mode: 'retry_stitch' })
    expect(res.ok).toBe(true)
  })

  it.each([
    ['a scene may never be used', { unusable: [{ index: 0, reason: 'foreign' as const }] }, 422],
    ['that could not be checked', { unusable: null }, 502],
  ])('ENG-2375: answers the right status when %s', async (_name, { unusable }, status) => {
    vi.mocked(unusableScenes).mockResolvedValueOnce(unusable)
    const { client } = fakeClient({ video_stage: STITCH_FAILED_RETRYABLE_STAGE })
    const res = await acceptPartialAndStitch({ serviceClient: client, workspaceId: 'ws-1', contentOutputId: 'co-1', actor: { userId: 'u', via: 'route' }, mode: 'retry_stitch' })
    expect(res).toMatchObject({ ok: false, status })
  })
})
