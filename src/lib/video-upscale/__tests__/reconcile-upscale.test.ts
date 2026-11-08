import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const readTopazStatus = vi.fn()
vi.mock('@/lib/ai/topaz-video-upscale', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/topaz-video-upscale')>()
  return { ...actual, readTopazStatus: (...args: unknown[]) => readTopazStatus(...args) }
})
const reportOpsAlert = vi.fn().mockResolvedValue({ outcome: 'created' })
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: (...a: unknown[]) => reportOpsAlert(...a) }))
const reportRefundFailure = vi.fn()
vi.mock('@/lib/ops/report-refund-failure', () => ({ reportRefundFailure: (...a: unknown[]) => reportRefundFailure(...a) }))
vi.mock('@/lib/costs/record-vendor-cost', () => ({ recordVendorCost: vi.fn() }))
const uploadVideoToStorage = vi.fn()
vi.mock('@/lib/storage/upload-video', () => ({ uploadVideoToStorage: (...a: unknown[]) => uploadVideoToStorage(...a) }))

import { TopazApiError } from '@/lib/ai/topaz-video-upscale'
import { ABSENT_JOB_GRACE_MS } from '@/lib/video/absent-job-grace'
import { isRefundError } from '@/lib/video/refund-error'
import { reconcileUpscale, type UpscaleRow } from '@/lib/video-upscale/upscale-service'

type Row = Record<string, unknown>

/** Just enough of supabase-js for the upscale service: filtered update / select / insert, and rpc. */
function fakeDb(initial: UpscaleRow) {
  const tables: Record<string, Row[]> = { video_upscales: [{ ...initial } as Row], ai_video_generations: [] }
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
  return { client, rpc, row: () => tables.video_upscales[0], generations: () => tables.ai_video_generations }
}

function aged(row: UpscaleRow, ageMs: number): UpscaleRow {
  const created = new Date(Date.now() - ageMs).toISOString()
  return { ...row, created_at: created, updated_at: created }
}

const base: UpscaleRow = {
  id: '11111111-1111-4111-8111-111111111111',
  publisher_id: 'user-1',
  source_generation_id: null,
  target: '4k',
  topaz_model: 'slp-2.6',
  topaz_request_id: 'req-1',
  topaz_credits: 9,
  credit_cost: 219,
  status: 'processing',
  output_width: 3840,
  output_height: 2160,
  source_duration_sec: 10,
  processing_started_at: '2026-10-13T10:00:00Z',
  finishing_started_at: null,
  updated_at: '2026-10-13T10:00:00Z',
  created_at: '2026-10-13T10:00:00Z',
}

const status = (s: string, extra: Record<string, unknown> = {}) => ({
  status: s, progress: null, errorCode: null, message: null, downloadUrl: null, downloadExpiresAt: null, ...extra,
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe('reconcileUpscale', () => {
  it('refunds once when Topaz says the job failed', async () => {
    const db = fakeDb(base)
    readTopazStatus.mockResolvedValue(status('failed', { errorCode: 'PROCESSING_FAILURE' }))
    await expect(reconcileUpscale(db.client, base)).resolves.toBe('failed')
    expect(db.row().status).toBe('failed')
    expect(db.rpc).toHaveBeenCalledTimes(1)
    expect(db.rpc).toHaveBeenCalledWith('refund_video_upscale_credits', expect.objectContaining({ p_upscale_id: base.id }))

    // A second caller (webhook after cron) finds the row already failed and refunds nothing.
    await reconcileUpscale(db.client, { ...base, status: 'failed' })
    expect(db.rpc).toHaveBeenCalledTimes(1)
  })

  it('holds a Topaz 404 inside the grace window, and refunds it once after that', async () => {
    const missing = new TopazApiError('not found', 'rejected', 404)
    const fresh = aged(base, ABSENT_JOB_GRACE_MS - 60_000)
    const held = fakeDb(fresh)
    readTopazStatus.mockRejectedValue(missing)
    await expect(reconcileUpscale(held.client, fresh)).resolves.toBe('checking')
    expect(held.row().status).toBe('checking')
    expect(reportOpsAlert).toHaveBeenCalledTimes(1)
    expect(held.rpc).not.toHaveBeenCalled()

    const stale = aged(base, ABSENT_JOB_GRACE_MS)
    const due = fakeDb(stale)
    await expect(reconcileUpscale(due.client, stale)).resolves.toBe('failed')
    expect(due.row().status).toBe('failed')
    expect(due.rpc).toHaveBeenCalledTimes(1)
    expect(due.rpc).toHaveBeenCalledWith('refund_video_upscale_credits', expect.objectContaining({ p_upscale_id: base.id }))
    await reconcileUpscale(due.client, stale)
    await reconcileUpscale(due.client, { ...stale, status: 'failed' })
    expect(due.rpc).toHaveBeenCalledTimes(1)
    expect(isRefundError(due.row().error_message)).toBe(false)
  })

  it('marks a refund error only when the refund call fails', async () => {
    const stale = aged(base, ABSENT_JOB_GRACE_MS)
    const db = fakeDb(stale)
    db.rpc.mockRejectedValueOnce(new Error('rpc down'))
    readTopazStatus.mockRejectedValue(new TopazApiError('not found', 'rejected', 404))
    await expect(reconcileUpscale(db.client, stale)).resolves.toBe('failed')
    expect(db.row().status).toBe('failed')
    expect(isRefundError(db.row().error_message)).toBe(true)
    expect(db.rpc).toHaveBeenCalledTimes(1)
  })

  it('leaves a checking job alone when Topaz cannot be reached', async () => {
    const checking = { ...base, status: 'checking' }
    const db = fakeDb(checking)
    readTopazStatus.mockRejectedValue(new TopazApiError('timeout', 'retryable'))
    await expect(reconcileUpscale(db.client, checking)).resolves.toBe('checking')
    expect(db.row().status).toBe('checking')
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('refunds a job Topaz never accepted', async () => {
    const checking = { ...base, status: 'checking' }
    const db = fakeDb(checking)
    readTopazStatus.mockResolvedValue(status('requested'))
    await expect(reconcileUpscale(db.client, checking)).resolves.toBe('failed')
    expect(db.rpc).toHaveBeenCalledTimes(1)
  })

  it('moves a checking job that turns out to be running back to processing', async () => {
    const checking = { ...base, status: 'checking' }
    const db = fakeDb(checking)
    readTopazStatus.mockResolvedValue(status('processing', { progress: 40 }))
    await expect(reconcileUpscale(db.client, checking)).resolves.toBe('in_flight')
    expect(db.row()).toMatchObject({ status: 'processing', topaz_progress: 40 })
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('copies a finished file into storage and the library, then completes', async () => {
    const db = fakeDb(base)
    readTopazStatus.mockResolvedValue(status('complete', { downloadUrl: 'https://dl.test/out.mp4' }))
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { status: 200 })))
    uploadVideoToStorage.mockResolvedValue({ storagePath: 'user-1/g.mp4', videoUrl: 'https://s.test/g.mp4', storageProvider: 'supabase' })
    await expect(reconcileUpscale(db.client, base)).resolves.toBe('completed')
    expect(db.row().status).toBe('completed')
    expect(db.generations()[0]).toMatchObject({ provider: 'topaz', model: 'topaz-proteus', status: 'completed', credit_cost: 0 })
    expect(db.row().result_generation_id).toBe(db.generations()[0].id)
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('keeps the job (no refund) when the copy fails, so a later run retries', async () => {
    const db = fakeDb(base)
    readTopazStatus.mockResolvedValue(status('complete', { downloadUrl: 'https://dl.test/out.mp4' }))
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('nope', { status: 500 })))
    await expect(reconcileUpscale(db.client, base)).resolves.toBe('retry')
    expect(db.row().status).toBe('finishing')
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('skips a row still inside its charge-to-accept window', async () => {
    const db = fakeDb({ ...base, status: 'submitting', updated_at: new Date().toISOString() })
    await expect(reconcileUpscale(db.client, { ...base, status: 'submitting', updated_at: new Date().toISOString() })).resolves.toBe('skipped')
    expect(readTopazStatus).not.toHaveBeenCalled()
  })
})
