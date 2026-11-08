import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const readLumaReframe = vi.fn()
const submitLumaReframe = vi.fn()
vi.mock('@/lib/ai/luma-reframe', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/luma-reframe')>()
  return {
    ...actual,
    readLumaReframe: (...args: unknown[]) => readLumaReframe(...args),
    submitLumaReframe: (...args: unknown[]) => submitLumaReframe(...args),
  }
})
vi.mock('@/lib/storage/studio-signed-playback', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/storage/studio-signed-playback')>()
  return { ...actual, studioSignedResponseUrl: vi.fn(async (_s: unknown, _b: string, path: string) => `https://s.test/sign/${path}`) }
})
const reportOpsAlert = vi.fn().mockResolvedValue({ outcome: 'created' })
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: (...a: unknown[]) => reportOpsAlert(...a) }))
vi.mock('@/lib/ops/report-refund-failure', () => ({ reportRefundFailure: vi.fn() }))
const recordVendorCost = vi.fn()
vi.mock('@/lib/costs/record-vendor-cost', () => ({ recordVendorCost: (...a: unknown[]) => recordVendorCost(...a) }))
const uploadVideoToStorage = vi.fn()
vi.mock('@/lib/storage/upload-video', () => ({ uploadVideoToStorage: (...a: unknown[]) => uploadVideoToStorage(...a) }))
// The fal clip is already the quoted size, so no ffmpeg pass is needed.
vi.mock('@/lib/clip-reel/compose-seventy-thirty', () => ({
  ffmpegBinaryPath: () => null,
  probeMedia: vi.fn(async () => ({ durationSeconds: 8, width: 720, height: 1280, frameRate: 24, hasAudio: false })),
}))

import { FalKlingApiError } from '@/lib/ai/luma-reframe'
import { ABSENT_JOB_GRACE_MS } from '@/lib/video/absent-job-grace'
import { isRefundError } from '@/lib/video/refund-error'
import { reconcileReframe, type ReframeRow } from '@/lib/video-reframe/reframe-service'
import { fallbackFillPrompt } from '@/lib/video-reframe/reframe-look'

type Row = Record<string, unknown>

function fakeDb(initial: object) {
  const tables: Record<string, Row[]> = { video_reframes: [{ ...initial } as Row], ai_video_generations: [] }
  const rpc = vi.fn(async () => ({ data: 1, error: null }))
  function builder(table: string) {
    let patch: Row | null = null
    let inserted: Row | null = null
    const filters: ((r: Row) => boolean)[] = []
    const run = () => {
      if (inserted) {
        tables[table].push(inserted)
        return []
      }
      const hits = tables[table].filter((r) => filters.every((f) => f(r)))
      if (patch) for (const r of hits) Object.assign(r, patch)
      return hits
    }
    const b = {
      update(p: Row) { patch = p; return b },
      insert(r: Row) { inserted = r; return b },
      select() { return b },
      eq(col: string, val: unknown) { filters.push((r) => r[col] === val); return b },
      in(col: string, vals: unknown[]) { filters.push((r) => vals.includes(r[col])); return b },
      or(expr: string) {
        const open = /status\.in\.\(([^)]*)\)/.exec(expr)?.[1].split(',') ?? []
        filters.push((r) => open.includes(r.status as string) || r.status === 'finishing')
        return b
      },
      async maybeSingle() { return { data: run()[0] ?? null, error: null } },
      then(resolve: (v: unknown) => void) { run(); resolve({ data: null, error: null }) },
    }
    return b
  }
  const remove = vi.fn(async (_paths: string[]) => ({ data: [], error: null }))
  const storage = { from: () => ({ remove }) }
  const client = { from: (t: string) => builder(t), rpc, storage } as unknown as SupabaseClient
  return { client, rpc, remove, row: () => tables.video_reframes[0], generations: () => tables.ai_video_generations }
}

function aged(row: ReframeRow, ageMs: number): ReframeRow {
  const created = new Date(Date.now() - ageMs).toISOString()
  return { ...row, created_at: created, updated_at: created }
}

const base: ReframeRow = {
  id: '22222222-2222-4222-8222-222222222222',
  publisher_id: 'user-1',
  source_generation_id: null,
  source_storage_path: 'user-1/uploads/a.mp4',
  source_width: 1280,
  source_height: 720,
  source_frame_rate: 24,
  mode: 'ai_fill',
  aspect_ratio: '9:16',
  provider_aspect_ratio: '9:16',
  resolution: '720p',
  prompt: 'Extend the studio above and below.',
  fal_request_id: 'req-1',
  credit_cost: 216,
  status: 'processing',
  provider_status: null,
  output_width: 720,
  output_height: 1280,
  source_duration_sec: 8,
  processing_started_at: '2026-10-18T10:00:00Z',
  finishing_started_at: null,
  updated_at: '2026-10-18T10:00:00Z',
  created_at: '2026-10-18T10:00:00Z',
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe('reconcileReframe', () => {
  it('refunds once when Luma ended in an error (fal answers COMPLETED with a 422 body)', async () => {
    const db = fakeDb(base)
    readLumaReframe.mockResolvedValue({ status: 'failed', errorMessage: '422 resolution not supported' })
    await expect(reconcileReframe(db.client, base)).resolves.toBe('failed')
    expect(db.row().status).toBe('failed')
    expect(db.rpc).toHaveBeenCalledTimes(1)
    expect(db.rpc).toHaveBeenCalledWith('refund_video_reframe_credits', expect.objectContaining({ p_reframe_id: base.id }))
    await reconcileReframe(db.client, { ...base, status: 'failed' })
    expect(db.rpc).toHaveBeenCalledTimes(1)
  })

  it('moves a checking row fal is running back to processing', async () => {
    const checking = { ...base, status: 'checking' }
    const db = fakeDb(checking)
    readLumaReframe.mockResolvedValue({ status: 'running' })
    await expect(reconcileReframe(db.client, checking)).resolves.toBe('in_flight')
    expect(db.row().status).toBe('processing')
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('refunds a checking row once fal says the job failed', async () => {
    const checking = { ...base, status: 'checking' }
    const db = fakeDb(checking)
    readLumaReframe.mockResolvedValue({ status: 'failed', errorMessage: '422 resolution not supported' })
    await expect(reconcileReframe(db.client, checking)).resolves.toBe('failed')
    expect(db.row().status).toBe('failed')
    expect(db.rpc).toHaveBeenCalledWith('refund_video_reframe_credits', expect.objectContaining({ p_reframe_id: base.id }))
  })

  it('holds a fal 404 inside the grace window, and refunds it once after that', async () => {
    const fresh = aged(base, ABSENT_JOB_GRACE_MS - 60_000)
    const held = fakeDb(fresh)
    readLumaReframe.mockRejectedValue(new FalKlingApiError('not found', 'config', 404))
    await expect(reconcileReframe(held.client, fresh)).resolves.toBe('checking')
    expect(held.row().status).toBe('checking')
    expect(reportOpsAlert).toHaveBeenCalledTimes(1)
    expect(held.rpc).not.toHaveBeenCalled()

    const stale = aged(base, ABSENT_JOB_GRACE_MS)
    const due = fakeDb(stale)
    await expect(reconcileReframe(due.client, stale)).resolves.toBe('failed')
    expect(due.row().status).toBe('failed')
    expect(due.rpc).toHaveBeenCalledTimes(1)
    expect(due.rpc).toHaveBeenCalledWith('refund_video_reframe_credits', expect.objectContaining({ p_reframe_id: base.id }))
    await reconcileReframe(due.client, stale)
    await reconcileReframe(due.client, { ...stale, status: 'failed' })
    expect(due.rpc).toHaveBeenCalledTimes(1)
  })

  it('holds a missing fal request id inside the grace window, and refunds it once after that', async () => {
    const fresh = aged({ ...base, status: 'checking', fal_request_id: null }, ABSENT_JOB_GRACE_MS - 60_000)
    const held = fakeDb(fresh)
    await expect(reconcileReframe(held.client, fresh)).resolves.toBe('checking')
    expect(readLumaReframe).not.toHaveBeenCalled()
    expect(held.rpc).not.toHaveBeenCalled()

    const stale = aged({ ...base, status: 'checking', fal_request_id: null }, ABSENT_JOB_GRACE_MS)
    const due = fakeDb(stale)
    await expect(reconcileReframe(due.client, stale)).resolves.toBe('failed')
    expect(readLumaReframe).not.toHaveBeenCalled()
    expect(due.row().status).toBe('failed')
    expect(due.rpc).toHaveBeenCalledTimes(1)
    await reconcileReframe(due.client, stale)
    expect(due.rpc).toHaveBeenCalledTimes(1)
    expect(isRefundError(due.row().error_message)).toBe(false)
  })

  it('marks a refund error only when the refund call fails', async () => {
    const stale = aged({ ...base, status: 'checking', fal_request_id: null }, ABSENT_JOB_GRACE_MS)
    const db = fakeDb(stale)
    db.rpc.mockRejectedValueOnce(new Error('rpc down'))
    await expect(reconcileReframe(db.client, stale)).resolves.toBe('failed')
    expect(db.row().status).toBe('failed')
    expect(isRefundError(db.row().error_message)).toBe(true)
    expect(db.rpc).toHaveBeenCalledTimes(1)
  })

  it('stores a finished clip in the library and records the fal cost', async () => {
    const db = fakeDb(base)
    readLumaReframe.mockResolvedValue({ status: 'succeeded', videoUrl: 'https://v3b.fal.media/out.mp4' })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { status: 200 })))
    uploadVideoToStorage.mockResolvedValue({ storagePath: 'user-1/g.mp4', videoUrl: 'https://s.test/g.mp4', storageProvider: 'supabase' })
    await expect(reconcileReframe(db.client, base)).resolves.toBe('completed')
    expect(db.row().status).toBe('completed')
    expect(db.generations()[0]).toMatchObject({ provider: 'fal', model: 'luma-ray-3-2-reframe', status: 'completed', credit_cost: 0 })
    // The clip's length rides on the Video gen key, so a chained Reframe or Video gen sees it.
    expect(db.generations()[0].options).toMatchObject({ aspectRatio: '9:16', duration: 8 })
    expect(recordVendorCost).toHaveBeenCalledWith(expect.objectContaining({ provider: 'fal', costUsd: 0.96, externalId: 'req-1' }))
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('keeps the charge when the copy fails, so a later run retries', async () => {
    const db = fakeDb(base)
    readLumaReframe.mockResolvedValue({ status: 'succeeded', videoUrl: 'https://v3b.fal.media/out.mp4' })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('nope', { status: 500 })))
    await expect(reconcileReframe(db.client, base)).resolves.toBe('retry')
    expect(db.row().status).toBe('finishing')
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('never touches a crop row', async () => {
    const crop = { ...base, mode: 'crop_follow' as const }
    const db = fakeDb(crop)
    await expect(reconcileReframe(db.client, crop)).resolves.toBe('skipped')
    expect(readLumaReframe).not.toHaveBeenCalled()
  })

  it('deletes the 24 fps copy once the job has failed', async () => {
    const db = fakeDb(base)
    readLumaReframe.mockResolvedValue({ status: 'failed', errorMessage: '422 resolution not supported' })
    await reconcileReframe(db.client, base)
    expect(db.remove).toHaveBeenCalledWith([`user-1/reframe-sources/${base.id}.mp4`])
  })

  it('deletes the 24 fps copy once the clip is stored, and a failed delete never fails the job', async () => {
    const db = fakeDb(base)
    db.remove.mockRejectedValue(new Error('storage down'))
    readLumaReframe.mockResolvedValue({ status: 'succeeded', videoUrl: 'https://v3b.fal.media/out.mp4' })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { status: 200 })))
    uploadVideoToStorage.mockResolvedValue({ storagePath: 'user-1/g.mp4', videoUrl: 'https://s.test/g.mp4', storageProvider: 'supabase' })
    await expect(reconcileReframe(db.client, base)).resolves.toBe('completed')
    expect(db.remove).toHaveBeenCalledWith([`user-1/reframe-sources/${base.id}.mp4`])
    expect(db.row().status).toBe('completed')
  })

  it('keeps the copy while the job runs or is held', async () => {
    const fresh = aged(base, 60_000)
    const db = fakeDb(fresh)
    readLumaReframe.mockResolvedValue({ status: 'running' })
    await reconcileReframe(db.client, fresh)
    readLumaReframe.mockRejectedValue(new FalKlingApiError('not found', 'config', 404))
    await reconcileReframe(db.client, fresh)
    expect(db.remove).not.toHaveBeenCalled()
  })
})

describe('reconcileReframe when fal refused the prompt', () => {
  // The result read's 422 detail, as fal sent it on 2026-10-20.
  const refusal = JSON.stringify([{ loc: ['body', 'prompt'], msg: 'flagged by a content checker.', type: 'content_policy_violation' }])
  // 1280×720 to 9:16: the new picture goes above and below.
  const template = fallbackFillPrompt('above and below')

  it('sends the template prompt once on the same charge, and records which prompt ran', async () => {
    const db = fakeDb(base)
    readLumaReframe.mockResolvedValue({ status: 'failed', errorMessage: refusal })
    submitLumaReframe.mockResolvedValue('req-2')
    await expect(reconcileReframe(db.client, base)).resolves.toBe('in_flight')
    expect(submitLumaReframe).toHaveBeenCalledTimes(1)
    expect(submitLumaReframe).toHaveBeenCalledWith(expect.objectContaining({
      prompt: template,
      aspectRatio: '9:16',
      resolution: '720p',
      videoUrl: 'https://s.test/sign/user-1/uploads/a.mp4',
    }))
    expect(db.row()).toMatchObject({ status: 'processing', fal_request_id: 'req-2', prompt: template, provider_status: 'prompt_retry' })
    expect(db.rpc).not.toHaveBeenCalled()
    expect(db.remove).not.toHaveBeenCalled()
  })

  it('sends the 24 fps copy when the source was re-timed', async () => {
    const thirty = { ...base, source_frame_rate: 30, source_duration_sec: 10 }
    const db = fakeDb(thirty)
    readLumaReframe.mockResolvedValue({ status: 'failed', errorMessage: refusal })
    submitLumaReframe.mockResolvedValue('req-2')
    await reconcileReframe(db.client, thirty)
    expect(submitLumaReframe).toHaveBeenCalledWith(expect.objectContaining({ videoUrl: `https://s.test/sign/user-1/reframe-sources/${base.id}.mp4` }))
  })

  it('fails and refunds when the template retry is refused too (never a third send)', async () => {
    const retried = { ...base, prompt: template, provider_status: 'prompt_retry' }
    const db = fakeDb(retried)
    readLumaReframe.mockResolvedValue({ status: 'failed', errorMessage: refusal })
    await expect(reconcileReframe(db.client, retried)).resolves.toBe('failed')
    expect(submitLumaReframe).not.toHaveBeenCalled()
    expect(db.row().status).toBe('failed')
    expect(db.rpc).toHaveBeenCalledTimes(1)
  })

  it('fails and refunds a content refusal that does not name the prompt', async () => {
    const db = fakeDb(base)
    readLumaReframe.mockResolvedValue({ status: 'failed', errorMessage: 'content_policy_violation' })
    await expect(reconcileReframe(db.client, base)).resolves.toBe('failed')
    expect(submitLumaReframe).not.toHaveBeenCalled()
    expect(db.rpc).toHaveBeenCalledTimes(1)
  })

  it('holds the charge, with no request id, when the template send outcome is unknown', async () => {
    const db = fakeDb(base)
    readLumaReframe.mockResolvedValue({ status: 'failed', errorMessage: refusal })
    submitLumaReframe.mockRejectedValue(new FalKlingApiError('timeout', 'indeterminate'))
    await expect(reconcileReframe(db.client, base)).resolves.toBe('checking')
    expect(db.row()).toMatchObject({ status: 'checking', fal_request_id: null, provider_status: 'prompt_retry' })
    expect(reportOpsAlert).toHaveBeenCalledTimes(1)
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('marks a finished retry in the library row', async () => {
    const retried = { ...base, prompt: template, provider_status: 'prompt_retry', fal_request_id: 'req-2' }
    const db = fakeDb(retried)
    readLumaReframe.mockResolvedValue({ status: 'succeeded', videoUrl: 'https://v3b.fal.media/out.mp4' })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { status: 200 })))
    uploadVideoToStorage.mockResolvedValue({ storagePath: 'user-1/g.mp4', videoUrl: 'https://s.test/g.mp4', storageProvider: 'supabase' })
    await expect(reconcileReframe(db.client, retried)).resolves.toBe('completed')
    expect(db.generations()[0]).toMatchObject({ options: { reframe: { prompt: template, promptRetried: true } } })
  })
})
