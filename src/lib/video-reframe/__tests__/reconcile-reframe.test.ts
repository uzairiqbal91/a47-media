import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const readLumaReframe = vi.fn()
vi.mock('@/lib/ai/luma-reframe', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/luma-reframe')>()
  return { ...actual, readLumaReframe: (...args: unknown[]) => readLumaReframe(...args) }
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
import { reconcileReframe, type ReframeRow } from '@/lib/video-reframe/reframe-service'

type Row = Record<string, unknown>

function fakeDb(initial: ReframeRow | Row) {
  const tables: Record<string, Row[]> = { video_reframes: [{ ...initial }], ai_video_generations: [] }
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
  const client = { from: (t: string) => builder(t), rpc } as unknown as SupabaseClient
  return { client, rpc, row: () => tables.video_reframes[0], generations: () => tables.ai_video_generations }
}

const base: ReframeRow = {
  id: '22222222-2222-4222-8222-222222222222',
  publisher_id: 'user-1',
  source_generation_id: null,
  mode: 'ai_fill',
  aspect_ratio: '9:16',
  provider_aspect_ratio: '9:16',
  resolution: '720p',
  prompt: 'Extend the studio above and below.',
  fal_request_id: 'req-1',
  credit_cost: 216,
  status: 'processing',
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

  it('holds a job fal has no record of as checking with an alert, and never refunds it', async () => {
    const db = fakeDb(base)
    readLumaReframe.mockRejectedValue(new FalKlingApiError('not found', 'config', 404))
    await expect(reconcileReframe(db.client, base)).resolves.toBe('checking')
    expect(db.row().status).toBe('checking')
    expect(reportOpsAlert).toHaveBeenCalledTimes(1)
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('holds a job whose send was interrupted (no request id) without refunding', async () => {
    const lost = { ...base, status: 'checking', fal_request_id: null }
    const db = fakeDb(lost)
    await expect(reconcileReframe(db.client, lost)).resolves.toBe('checking')
    expect(readLumaReframe).not.toHaveBeenCalled()
    expect(db.rpc).not.toHaveBeenCalled()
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
})
