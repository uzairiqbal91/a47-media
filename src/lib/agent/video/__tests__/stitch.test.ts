/**
 * U7 — the stitch trigger: gated on config, sends only completed scenes, marks `stitching`, and falls
 * back to `rendered` (never throws) when unconfigured or the worker rejects.
 * U5 (#380) — the stitch-start timestamp stamp + the staleness watchdog (`reclaimStalledStitches`).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// The watchdog takes the per-content-output advisory lock around each revert; run the work inline.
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
  withAdvisoryLock: async (_c: unknown, _k: unknown, work: () => Promise<unknown>) => ({ acquired: true, result: await work() }),
}))

import { scenesAreOwn } from '@/lib/storage/piece-file-owner'
import { unusableScenes } from '@/lib/agent/video/scene-ownership'
import {
  triggerStitch,
  stampStitchJob,
  reclaimStalledStitches,
  recoverStitchFailures,
  STITCH_STALE_MS,
  STITCH_HEARTBEAT_STALE_MS,
  STITCH_FAILED_RETRYABLE_STAGE,
} from '@/lib/agent/video/stitch'
import { AGENT_VIDEO_STORYBOARD_KIND } from '@/lib/agent/media-bridge'
import type { StoryboardSection } from '@/lib/agent/video/build-storyboard'

/**
 * Table-aware chainable stub. content_outputs updates land in `updates`; runs updates (metadata) land in
 * `metaWrites`. `runs.select('metadata').maybeSingle()` returns the seeded agent_video metadata so
 * patchAgentVideoMeta can read-modify-write.
 */
function fakeClient(agentVideoMeta: Record<string, unknown> = {}) {
  const updates: Array<Record<string, unknown>> = []
  const metaWrites: Array<Record<string, unknown>> = []
  let table = ''
  const obj: Record<string, unknown> = {}
  obj.from = (t: string) => { table = t; return obj }
  obj.select = () => obj
  obj.update = (vals: Record<string, unknown>) => {
    if (table === 'content_outputs') updates.push(vals)
    else if (table === 'runs') metaWrites.push(vals)
    return obj
  }
  obj.eq = () => obj
  obj.maybeSingle = async () => ({ data: table === 'runs' ? { metadata: { agent_video: agentVideoMeta } } : null, error: null })
  obj.then = (res: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(res)
  return { client: obj as never, updates, metaWrites }
}

function sections(): StoryboardSection[] {
  return [
    { title: 'S1', duration: 6, narration: 'one', image_prompt: 'p1', render_status: 'completed', clip_url: 'https://perm/1.mp4', narration_url: 'https://perm/1.wav' },
    { title: 'S2', duration: 6, narration: '', image_prompt: 'p2', render_status: 'failed', clip_url: null }, // moderation-failed → excluded
    { title: 'S3', duration: 6, narration: 'three', image_prompt: 'p3', render_status: 'completed', clip_url: 'https://perm/3.mp4', narration_url: null },
  ]
}

const BASE = { workspaceId: 'ws-1', contentOutputId: 'co-1', runId: 'run-1', aspectRatio: '9:16' }

beforeEach(() => {
  process.env.VIDEO_STITCH_WORKER_URL = 'https://worker.example'
  process.env.VIDEO_STITCH_WORKER_SECRET = 'sekret'
})
afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.VIDEO_STITCH_WORKER_URL
  delete process.env.VIDEO_STITCH_WORKER_SECRET
})

describe('triggerStitch', () => {
  it('does nothing (no DB write) when the worker is unconfigured', async () => {
    delete process.env.VIDEO_STITCH_WORKER_URL
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const { client, updates, metaWrites } = fakeClient()
    const res = await triggerStitch({ serviceClient: client, ...BASE, sections: sections() })
    expect(res.triggered).toBe(false)
    expect(res.reason).toMatch(/not configured/)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(updates).toHaveLength(0)
    expect(metaWrites).toHaveLength(0) // no stamp when we don't even attempt
  })

  it.each([
    ['names a file that is not this video\'s', 'foreign' as const, /not this video's own/, true],
    ['could not be checked', 'unknown' as const, /could not be checked/, undefined],
  ])('ENG-2375: a scene whose file %s sends nothing, and the item waits as rendered', async (_name, answer, reason, permanent) => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    vi.mocked(scenesAreOwn).mockResolvedValueOnce(answer)
    const { client, updates } = fakeClient()
    const res = await triggerStitch({ serviceClient: client, ...BASE, sections: sections() })
    expect(res).toMatchObject({ triggered: false, reason: expect.stringMatching(reason) })
    expect(res.permanent).toBe(permanent)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(updates.at(-1)).toMatchObject({ video_status: 'rendered' })
  })

  it('POSTs only the COMPLETED scenes, stamps stitchStartedAt + a job id, and marks the item stitching', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 202 }))
    vi.stubGlobal('fetch', fetchMock)
    const { client, updates, metaWrites } = fakeClient({ aspectRatio: '9:16', visualStyle: 'cinematic' })
    const res = await triggerStitch({ serviceClient: client, ...BASE, sections: sections() })
    expect(res.triggered).toBe(true)
    expect((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].redirect).toBe('error')
    // marked stitching before the POST
    expect(updates[0]).toMatchObject({ video_status: 'stitching' })
    // F4: the dispatch mints a job identity in the same reset that clears any stale heartbeat
    const stamp = updates.find((u) => 'stitch_job_id' in u)!
    expect(stamp.stitch_heartbeat_at).toBeNull()
    expect(stamp.stitch_job_id).toMatch(/^[0-9a-f-]{36}$/)
    // stitch-start stamped WITHOUT clobbering sibling agent_video metadata (#380 / KTD4)
    const stamped = (metaWrites[0].metadata as { agent_video: Record<string, unknown> }).agent_video
    expect(stamped.stitchStartedAt).toBeTruthy()
    expect(stamped.aspectRatio).toBe('9:16')
    expect(stamped.visualStyle).toBe('cinematic')
    // body carries the two completed scenes (the failed one is dropped), in order — and the job id
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://worker.example/stitch')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sekret')
    const body = JSON.parse(init.body as string)
    expect(body.contentOutputId).toBe('co-1')
    expect(body.stitchJobId).toBe(stamp.stitch_job_id)
    expect(body.scenes).toEqual([
      { clipUrl: 'https://perm/1.mp4', narrationUrl: 'https://perm/1.wav' },
      { clipUrl: 'https://perm/3.mp4', narrationUrl: null },
    ])
  })

  it('does not trigger (and does not stamp) when there are no completed scenes', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const { client, updates, metaWrites } = fakeClient()
    const allFailed = sections().map((s) => ({ ...s, render_status: 'failed' as const, clip_url: null }))
    const res = await triggerStitch({ serviceClient: client, ...BASE, sections: allFailed })
    expect(res.triggered).toBe(false)
    expect(res.reason).toMatch(/no completed scenes/)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(updates).toHaveLength(0)
    expect(metaWrites).toHaveLength(0)
  })

  it.each([
    ['a scene is somebody else\'s', [{ index: 2, reason: 'foreign' as const }], /scene 3 uses a video from outside this workspace/],
    ['a scene\'s library video was deleted', [{ index: 0, reason: 'missing' as const }], /scene 1 uses a video that no longer exists/],
    ['that could not be read', null, /could not check/],
  ])('ENG-2383: sends nothing and goes back to rendered when %s', async (_name, foreign, reason) => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 202 }))
    vi.stubGlobal('fetch', fetchMock)
    vi.mocked(unusableScenes).mockResolvedValueOnce(foreign)
    const { client, updates } = fakeClient()
    const res = await triggerStitch({ serviceClient: client, ...BASE, sections: sections() })
    expect(res).toMatchObject({ triggered: false, reason: expect.stringMatching(reason) })
    expect(unusableScenes).toHaveBeenCalledWith(client, { runId: BASE.runId, workspaceId: BASE.workspaceId, sections: sections() })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(updates[updates.length - 1]).toMatchObject({ video_status: 'rendered' })
  })

  it('reverts the item to rendered (never throws) when the worker rejects', async () => {
    const fetchMock = vi.fn(async () => new Response('nope', { status: 500 }))
    vi.stubGlobal('fetch', fetchMock)
    const { client, updates } = fakeClient()
    const res = await triggerStitch({ serviceClient: client, ...BASE, sections: sections() })
    expect(res.triggered).toBe(false)
    expect(res.reason).toMatch(/500/)
    // stitching (attempt) then rolled back to rendered
    expect(updates[0]).toMatchObject({ video_status: 'stitching' })
    expect(updates[updates.length - 1]).toMatchObject({ video_status: 'rendered' })
  })

  it('reverts to rendered when the fetch itself throws (network error)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ECONNREFUSED') }))
    const { client, updates } = fakeClient()
    const res = await triggerStitch({ serviceClient: client, ...BASE, sections: sections() })
    expect(res.triggered).toBe(false)
    expect(res.reason).toMatch(/ECONNREFUSED/)
    expect(updates[updates.length - 1]).toMatchObject({ video_status: 'rendered' })
  })
})

describe('stampStitchJob (F4/F5 identity + R2-F4 mixed-DDL)', () => {
  /** A client whose content_outputs update returns a scripted sequence of {error} results. */
  function stampClient(results: Array<{ error: { code?: string; message: string } | null }>) {
    let call = 0
    const attempted: Array<Record<string, unknown>> = []
    const obj: Record<string, unknown> = {}
    obj.from = () => obj
    obj.update = (vals: Record<string, unknown>) => { attempted.push(vals); return obj }
    obj.eq = () => obj
    obj.then = (res: (v: unknown) => unknown) => Promise.resolve(results[call++] ?? { error: null }).then(res)
    return { client: obj as never, attempted }
  }

  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}))

  it('both columns present → stamped (heartbeat cleared + job id set in ONE write)', async () => {
    const { client, attempted } = stampClient([{ error: null }])
    expect(await stampStitchJob(client, 'co-1', 'job-1')).toBe('stamped')
    expect(attempted[0]).toEqual({ stitch_heartbeat_at: null, stitch_job_id: 'job-1' })
  })

  it('R2-F4 mixed-DDL: only stitch_job_id missing → falls back to heartbeat-only, returns unsupported', async () => {
    const { client, attempted } = stampClient([
      { error: { code: 'PGRST204', message: "column content_outputs.stitch_job_id does not exist" } },
      { error: null }, // heartbeat-only retry succeeds
    ])
    expect(await stampStitchJob(client, 'co-1', 'job-1')).toBe('unsupported')
    expect(attempted[1]).toEqual({ stitch_heartbeat_at: null }) // the heartbeat reset NEVER regresses
  })

  it('fully pre-DDL: both columns missing → unsupported no-op (heartbeat retry also missing-column)', async () => {
    const { client } = stampClient([
      { error: { code: 'PGRST204', message: 'stitch_job_id does not exist' } },
      { error: { code: 'PGRST204', message: 'stitch_heartbeat_at does not exist' } },
    ])
    expect(await stampStitchJob(client, 'co-1', 'job-1')).toBe('unsupported')
  })

  it('R2-F5: a REAL (non-column) error → failed, so the dispatcher will not run unfenced', async () => {
    const { client } = stampClient([{ error: { code: '500', message: 'deadlock detected' } }])
    expect(await stampStitchJob(client, 'co-1', 'job-1')).toBe('failed')
  })
})

describe('triggerStitch — R2-F5 stamp failure is a dispatch failure', () => {
  it('a real stamp error reverts to rendered and never POSTs (no unfenced dispatch)', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 202 }))
    vi.stubGlobal('fetch', fetchMock)
    // content_outputs: 1st update = "mark stitching" (ok), 2nd = stampStitchJob (real error),
    // 3rd = markAwaitingStitch revert (ok). runs updates always ok.
    let coCall = 0
    const updates: Array<Record<string, unknown>> = []
    const obj: Record<string, unknown> = {}
    let table = ''
    obj.from = (t: string) => { table = t; return obj }
    obj.select = () => obj
    obj.update = (vals: Record<string, unknown>) => {
      if (table === 'content_outputs') updates.push(vals)
      obj._isStamp = table === 'content_outputs' && 'stitch_job_id' in vals
      return obj
    }
    obj.eq = () => obj
    obj.maybeSingle = async () => ({ data: table === 'runs' ? { metadata: { agent_video: {} } } : null, error: null })
    obj.then = (res: (v: unknown) => unknown) => {
      const isStamp = obj._isStamp
      obj._isStamp = false
      coCall++
      return Promise.resolve({ error: isStamp ? { code: '500', message: 'deadlock' } : null }).then(res)
    }
    const res = await triggerStitch({ serviceClient: obj as never, ...BASE, sections: sections() })
    expect(res.triggered).toBe(false)
    expect(res.reason).toMatch(/stamp failed/)
    expect(fetchMock).not.toHaveBeenCalled() // never dispatched unfenced
    expect(updates[updates.length - 1]).toMatchObject({ video_status: 'rendered' })
  })
})

// ─── U5 (#380) — staleness watchdog ───

interface StitchRow {
  id: string
  run_id: string
  client_workspace_id: string | null
  stitch_heartbeat_at?: string | null
  runs: { id: string; metadata: { agent_video?: Record<string, unknown> } | null }
}

/** Builder mock for reclaimStalledStitches: the scoped SELECT resolves to `rows`, and content_outputs /
 *  runs updates are recorded with the filters they were called under. */
function watchdogClient(
  rows: StitchRow[],
  opts: {
    /** The initial scoped SELECT resolves an error (db down). */
    queryError?: boolean
    /** The CAS revert matches zero rows for this content-output id (worker completed just now). */
    casMiss?: (id: unknown) => boolean
    /** The CAS revert THROWS for this content-output id (per-row isolation test). */
    revertThrows?: (id: unknown) => boolean
    /** Pre-DDL: the heartbeat-including SELECT fails; the legacy-column retry succeeds. */
    missingHeartbeatColumn?: boolean
  } = {},
) {
  const coUpdates: Array<{ vals: Record<string, unknown>; filters: Record<string, unknown> }> = []
  const runUpdates: Array<{ vals: Record<string, unknown>; filters: Record<string, unknown> }> = []
  /** clearStitchHeartbeat's bare `update().eq()` awaits (no .select().maybeSingle()) land here. */
  const hbClears: Array<{ vals: Record<string, unknown>; filters: Record<string, unknown> }> = []
  const selectFilters: Record<string, unknown> = {}

  function builder(table: string) {
    const state = { table, op: 'select', cols: '', vals: null as Record<string, unknown> | null, filters: {} as Record<string, unknown> }
    const b: Record<string, unknown> = {}
    // NOTE: select() must not reset op — the CAS revert chain is .update().eq().eq().select('id').maybeSingle()
    b.select = (cols?: string) => { if (state.op === 'select') state.cols = cols ?? ''; return b }
    b.update = (vals: Record<string, unknown>) => { state.op = 'update'; state.vals = vals; return b }
    b.eq = (col: string, val: unknown) => { state.filters[col] = val; if (state.op === 'select' && table === 'content_outputs') selectFilters[col] = val; return b }
    b.maybeSingle = async () => {
      if (state.op === 'update' && table === 'content_outputs') {
        if (opts.revertThrows?.(state.filters.id)) throw new Error('revert boom')
        coUpdates.push({ vals: state.vals!, filters: state.filters })
        return { data: opts.casMiss?.(state.filters.id) ? null : { id: state.filters.id }, error: null }
      }
      if (table === 'runs') {
        const r = rows.find((x) => x.run_id === state.filters.id || x.runs.id === state.filters.id)
        return { data: { metadata: r?.runs.metadata ?? {} }, error: null }
      }
      return { data: null, error: null }
    }
    b.limit = async () => {
      if (table !== 'content_outputs') return { data: null, error: null }
      if (opts.queryError) return { data: null, error: { message: 'db down' } }
      // Pre-DDL simulation: the heartbeat-including SELECT fails PGRST204-style; the legacy one works.
      if (opts.missingHeartbeatColumn && state.cols.includes('stitch_heartbeat_at')) {
        return { data: null, error: { code: 'PGRST204', message: "Could not find the 'stitch_heartbeat_at' column" } }
      }
      return { data: rows, error: null }
    }
    b.then = (res: (v: unknown) => unknown) => {
      if (state.op === 'update' && table === 'runs') runUpdates.push({ vals: state.vals!, filters: state.filters })
      if (state.op === 'update' && table === 'content_outputs') hbClears.push({ vals: state.vals!, filters: state.filters })
      return Promise.resolve({ error: null }).then(res)
    }
    return b
  }
  return { client: { from: (t: string) => builder(t) } as never, coUpdates, runUpdates, hbClears, selectFilters }
}

function stitchRow(id: string, stitchStartedAt: string | null | undefined): StitchRow {
  return {
    id,
    run_id: `run-${id}`,
    client_workspace_id: 'ws-1',
    runs: { id: `run-${id}`, metadata: { agent_video: { aspectRatio: '9:16', ...(stitchStartedAt !== undefined ? { stitchStartedAt } : {}) } } },
  }
}

const staleTs = () => new Date(Date.now() - STITCH_STALE_MS - 60_000).toISOString()
const freshTs = () => new Date(Date.now() - 30_000).toISOString()

describe('reclaimStalledStitches (#380 watchdog)', () => {
  it('reverts a STALE stitching item to rendering and clears its stitchStartedAt', async () => {
    const { client, coUpdates, runUpdates } = watchdogClient([stitchRow('co-stale', staleTs())])
    const res = await reclaimStalledStitches(client)
    expect(res.reverted).toBe(1)
    expect(coUpdates[0].vals).toMatchObject({ video_status: 'rendering' })
    // CAS guard: only revert a row still `stitching`
    expect(coUpdates[0].filters.video_status).toBe('stitching')
    // stitchStartedAt cleared so a re-stitch stamps a fresh one (no re-flap)
    expect((runUpdates[0].vals.metadata as { agent_video: Record<string, unknown> }).agent_video.stitchStartedAt).toBeNull()
  })

  it('leaves a FRESH stitching item alone (worker still running)', async () => {
    const { client, coUpdates } = watchdogClient([stitchRow('co-fresh', freshTs())])
    const res = await reclaimStalledStitches(client)
    expect(res.reverted).toBe(0)
    expect(coUpdates).toHaveLength(0)
  })

  it('ignores an item with a missing/unstamped stitchStartedAt (cannot bound its age)', async () => {
    const { client, coUpdates } = watchdogClient([stitchRow('co-nots', undefined)])
    const res = await reclaimStalledStitches(client)
    expect(res.reverted).toBe(0)
    expect(coUpdates).toHaveLength(0)
  })

  it('scopes the query to agent-video storyboards only (non-agent stitching rows untouched)', async () => {
    const { client, selectFilters } = watchdogClient([])
    await reclaimStalledStitches(client)
    expect(selectFilters.video_status).toBe('stitching')
    expect(selectFilters['content->>kind']).toBe(AGENT_VIDEO_STORYBOARD_KIND)
  })

  it('reverts only the stale rows in a mixed batch', async () => {
    const { client, coUpdates } = watchdogClient([stitchRow('a', staleTs()), stitchRow('b', freshTs()), stitchRow('c', staleTs())])
    const res = await reclaimStalledStitches(client)
    expect(res.reverted).toBe(2)
    expect(coUpdates.map((u) => u.filters.id).sort()).toEqual(['a', 'c'])
  })

  it('a failed scoped SELECT → reverted 0, no throw, nothing touched', async () => {
    const { client, coUpdates, runUpdates } = watchdogClient([stitchRow('co-stale', staleTs())], { queryError: true })
    const res = await reclaimStalledStitches(client)
    expect(res.reverted).toBe(0)
    expect(coUpdates).toHaveLength(0)
    expect(runUpdates).toHaveLength(0)
  })

  it('CAS zero-match (worker completed between SELECT and revert) → not counted, stamp NOT cleared', async () => {
    const { client, runUpdates } = watchdogClient([stitchRow('co-done', staleTs())], { casMiss: () => true })
    const res = await reclaimStalledStitches(client)
    expect(res.reverted).toBe(0)
    expect(runUpdates).toHaveLength(0) // the fresh completion's state is left alone
  })

  it('a per-row revert throw is isolated — the other stale row still reverts', async () => {
    const { client, coUpdates } = watchdogClient(
      [stitchRow('a', staleTs()), stitchRow('c', staleTs())],
      { revertThrows: (id) => id === 'a' },
    )
    const res = await reclaimStalledStitches(client)
    expect(res.reverted).toBe(1)
    expect(coUpdates.map((u) => u.filters.id)).toEqual(['c'])
  })
})

// ─── U12 — TWO-MODE watchdog (heartbeat-aware) ───

function heartbeatRow(id: string, heartbeatAt: string | null, stitchStartedAt: string | null): StitchRow {
  return { ...stitchRow(id, stitchStartedAt), stitch_heartbeat_at: heartbeatAt }
}

const staleHb = () => new Date(Date.now() - STITCH_HEARTBEAT_STALE_MS - 30_000).toISOString()
const freshHb = () => new Date(Date.now() - 45_000).toISOString()

describe('reclaimStalledStitches (U12 two-mode)', () => {
  it('a FRESH heartbeat protects a job whose stitchStartedAt is 15 min old (slow but alive)', async () => {
    const fifteenMinAgo = new Date(Date.now() - 15 * 60_000).toISOString()
    const { client, coUpdates } = watchdogClient([heartbeatRow('co-slow', freshHb(), fifteenMinAgo)])
    const res = await reclaimStalledStitches(client)
    expect(res.reverted).toBe(0)
    expect(coUpdates).toHaveLength(0)
  })

  it('a STALE heartbeat reclaims the job AND clears the heartbeat + job identity', async () => {
    const { client, coUpdates, hbClears } = watchdogClient([heartbeatRow('co-dead', staleHb(), freshTs())])
    const res = await reclaimStalledStitches(client)
    expect(res.reverted).toBe(1)
    expect(coUpdates[0].vals).toMatchObject({ video_status: 'rendering' })
    // the stale beat AND the dispatch identity are cleared so the NEXT job is never judged/claimed by them
    const clear = hbClears.find((u) => u.filters.id === 'co-dead')!
    expect(clear.vals).toMatchObject({ stitch_heartbeat_at: null, stitch_job_id: null })
  })

  it('column null (no beat ever seen) → the legacy 10-minute stitchStartedAt rule applies', async () => {
    const { client, coUpdates } = watchdogClient([
      heartbeatRow('co-legacy-stale', null, staleTs()),
      heartbeatRow('co-legacy-fresh', null, freshTs()),
    ])
    const res = await reclaimStalledStitches(client)
    expect(res.reverted).toBe(1)
    expect(coUpdates.map((u) => u.filters.id)).toEqual(['co-legacy-stale'])
  })

  it('pre-DDL (column missing): the SELECT falls back to legacy mode and the watchdog still works', async () => {
    const { client, coUpdates, hbClears } = watchdogClient(
      [stitchRow('co-stale', staleTs())],
      { missingHeartbeatColumn: true },
    )
    const res = await reclaimStalledStitches(client)
    expect(res.reverted).toBe(1)
    expect(coUpdates[0].vals).toMatchObject({ video_status: 'rendering' })
    // no heartbeat clear attempted against a column that does not exist
    expect(hbClears).toHaveLength(0)
  })
})

// ─── U8 — stitch-failure recovery ───

interface FailedRow {
  id: string
  run_id: string
  client_workspace_id: string | null
  video_stage: string | null
  runs: { id: string; storyboard: { sections?: StoryboardSection[] } | null }
}

function recoveryClient(rows: FailedRow[], opts: { casMiss?: boolean } = {}) {
  const coUpdates: Array<{ vals: Record<string, unknown>; filters: Record<string, unknown> }> = []
  const selectFilters: Record<string, unknown> = {}

  function builder(table: string) {
    const state = { op: 'select', filters: {} as Record<string, unknown>, vals: null as Record<string, unknown> | null }
    const b: Record<string, unknown> = {}
    b.select = () => b
    b.update = (vals: Record<string, unknown>) => { state.op = 'update'; state.vals = vals; return b }
    b.eq = (col: string, val: unknown) => { state.filters[col] = val; if (state.op === 'select' && table === 'content_outputs') selectFilters[col] = val; return b }
    b.like = (col: string, val: unknown) => { state.filters[`like:${col}`] = val; if (state.op === 'select' && table === 'content_outputs') selectFilters[`like:${col}`] = val; return b }
    b.maybeSingle = async () => {
      if (state.op === 'update' && table === 'content_outputs') {
        coUpdates.push({ vals: state.vals!, filters: state.filters })
        return { data: opts.casMiss ? null : { id: state.filters.id }, error: null }
      }
      return { data: null, error: null }
    }
    b.limit = async () => (table === 'content_outputs' ? { data: rows, error: null } : { data: null, error: null })
    b.then = (res: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(res)
    return b
  }
  return { client: { from: (t: string) => builder(t) } as never, coUpdates, selectFilters }
}

function failedRow(id: string, sections: StoryboardSection[]): FailedRow {
  return {
    id,
    run_id: `run-${id}`,
    client_workspace_id: 'ws-1',
    video_stage: 'stitch failed: ffmpeg exited 1',
    runs: { id: `run-${id}`, storyboard: { sections } },
  }
}

describe('recoverStitchFailures (U8)', () => {
  it('flips a stitch-failed item WITH completed clips back to rendered with the retryable stage, CAS-guarded', async () => {
    const { client, coUpdates, selectFilters } = recoveryClient([failedRow('co-1', sections())])
    const res = await recoverStitchFailures(client)
    expect(res.recovered).toBe(1)
    expect(coUpdates[0].vals).toEqual({ video_status: 'rendered', video_stage: STITCH_FAILED_RETRYABLE_STAGE })
    // CAS: only a row still `failed` with the worker's stage prefix is recovered
    expect(coUpdates[0].filters.video_status).toBe('failed')
    expect(coUpdates[0].filters['like:video_stage']).toBe('stitch failed:%')
    // the sweep itself is scoped to worker-failed agent storyboards
    expect(selectFilters.video_status).toBe('failed')
    expect(selectFilters['like:video_stage']).toBe('stitch failed:%')
    expect(selectFilters['content->>kind']).toBe(AGENT_VIDEO_STORYBOARD_KIND)
  })

  it('leaves an item with NO completed clips failed (true render failure — recovery would be a lie)', async () => {
    const allFailed = sections().map((s) => ({ ...s, render_status: 'failed' as const, clip_url: null }))
    const { client, coUpdates } = recoveryClient([failedRow('co-none', allFailed)])
    const res = await recoverStitchFailures(client)
    expect(res.recovered).toBe(0)
    expect(coUpdates).toHaveLength(0)
  })

  it('is idempotent across ticks: the CAS zero-match (already recovered) is not counted', async () => {
    const { client } = recoveryClient([failedRow('co-again', sections())], { casMiss: true })
    const res = await recoverStitchFailures(client)
    expect(res.recovered).toBe(0)
  })
})
