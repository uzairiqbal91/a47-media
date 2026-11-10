import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const readBirefnetStatus = vi.fn()
const submitBirefnet = vi.fn()
vi.mock('@/lib/ai/fal-birefnet', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/fal-birefnet')>()
  return {
    ...actual,
    readBirefnetStatus: (...args: unknown[]) => readBirefnetStatus(...args),
    submitBirefnet: (...args: unknown[]) => submitBirefnet(...args),
  }
})
const reportOpsAlert = vi.fn().mockResolvedValue({ outcome: 'created' })
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: (...a: unknown[]) => reportOpsAlert(...a) }))
const reportRefundFailure = vi.fn()
vi.mock('@/lib/ops/report-refund-failure', () => ({ reportRefundFailure: (...a: unknown[]) => reportRefundFailure(...a) }))
vi.mock('@/lib/costs/record-vendor-cost', () => ({ recordVendorCost: vi.fn() }))
const uploadVideoToStorage = vi.fn()
vi.mock('@/lib/storage/upload-video', () => ({ uploadVideoToStorage: (...a: unknown[]) => uploadVideoToStorage(...a) }))
const uploadImageToStorage = vi.fn()
vi.mock('@/lib/ai/image-storage', () => ({ uploadImageToStorage: (...a: unknown[]) => uploadImageToStorage(...a) }))
vi.mock('@/lib/storage/studio-signed-playback', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/storage/studio-signed-playback')>()
  return { ...actual, studioSignedResponseUrl: vi.fn(async () => 'https://supabase.test/signed/photo.png') }
})
const sharpMetadata = vi.fn()
vi.mock('sharp', () => ({ default: () => ({ metadata: sharpMetadata }) }))

import { FalKlingApiError } from '@/lib/ai/fal-kling-video-provider'
import {
  reconcileRemoval,
  startRemoval,
  videoLimitProblem,
  type RemovalRow,
} from '@/lib/background-removal/removal-service'

type Row = Record<string, unknown>

/** Just enough of supabase-js for the service: filtered update / select / insert / delete, and rpc. */
function fakeDb(
  initial: RemovalRow | null,
  rpcImpl?: (name: string) => { data: unknown; error: { message: string } | null },
  beforeInsert?: (rows: Row[]) => void,
) {
  const tables: Record<string, Row[]> = {
    background_removals: initial ? [{ ...initial } as Row] : [],
    ai_image_generations: [],
    ai_video_generations: [],
  }
  const rpc = vi.fn(async (name: string) => rpcImpl?.(name) ?? { data: 1, error: null })

  function builder(table: string) {
    let patch: Row | null = null
    let inserted: Row | null = null
    let removing = false
    const filters: ((r: Row) => boolean)[] = []
    let conflict = false
    const run = () => {
      if (inserted) {
        beforeInsert?.(tables[table])
        const row = inserted
        if (tables[table].some((r) => r.id === row.id)) conflict = true
        else tables[table].push(row)
        return []
      }
      const hits = tables[table].filter((r) => filters.every((f) => f(r)))
      if (patch) for (const r of hits) Object.assign(r, patch)
      if (removing) tables[table] = tables[table].filter((r) => !hits.includes(r))
      return hits
    }
    const b = {
      update(p: Row) { patch = p; return b },
      insert(r: Row) { inserted = r; return b },
      delete() { removing = true; return b },
      select() { return b },
      eq(col: string, val: unknown) { filters.push((r) => r[col] === val); return b },
      in(col: string, vals: unknown[]) { filters.push((r) => vals.includes(r[col])); return b },
      or(expr: string) {
        const open = /status\.in\.\(([^)]*)\)/.exec(expr)?.[1].split(',') ?? []
        filters.push((r) => open.includes(r.status as string) || r.status === 'finishing')
        return b
      },
      async maybeSingle() { return { data: run()[0] ?? null, error: null } },
      then(resolve: (v: unknown) => void) {
        run()
        resolve({ data: null, error: conflict ? { code: '23505', message: 'duplicate key value violates unique constraint' } : null })
      },
    }
    return b
  }

  const client = { from: (t: string) => builder(t), rpc } as unknown as SupabaseClient
  return {
    client,
    rpc,
    row: () => tables.background_removals[0],
    images: () => tables.ai_image_generations,
    videos: () => tables.ai_video_generations,
  }
}

const base: RemovalRow = {
  id: '11111111-1111-4111-8111-111111111111',
  publisher_id: 'user-1',
  media_kind: 'image',
  source_image_generation_id: null,
  source_video_generation_id: null,
  subject: 'product',
  quality: 'standard',
  source_width: 1024,
  source_height: 1024,
  source_frame_rate: null,
  source_duration_sec: null,
  fal_request_id: 'req-1',
  credit_cost: 1,
  status: 'processing',
  finishing_started_at: null,
  processing_started_at: '2026-10-21T10:00:00Z',
  updated_at: '2026-10-21T10:00:00Z',
  created_at: '2026-10-21T10:00:00Z',
}

const photoRef = { kind: 'image' as const, bucket: 'ai-generated-images' as const, storagePath: 'user-1/ref_1.png', generationId: null }

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  sharpMetadata.mockResolvedValue({ format: 'png', width: 1200, height: 800 })
  vi.stubGlobal('fetch', vi.fn(async () => new Response(Buffer.from('png-bytes'), { status: 200 })))
})

describe('startRemoval', () => {
  it('charges the server price with the row id as dedupe, then submits to fal', async () => {
    const db = fakeDb(null)
    submitBirefnet.mockResolvedValue('req-9')
    const result = await startRemoval(db.client, 'user-1', photoRef, { subject: 'product', quality: 'standard' }, 1)
    expect(result).toMatchObject({ kind: 'started', status: 'processing', cents: 1 })
    expect(db.rpc).toHaveBeenCalledWith('deduct_credits', expect.objectContaining({ p_publisher_id: 'user-1', p_amount: 1, p_dedupe_id: db.row().id }))
    expect(submitBirefnet).toHaveBeenCalledWith(expect.objectContaining({ kind: 'image', sourceUrl: 'https://supabase.test/signed/photo.png' }))
    expect(db.row()).toMatchObject({ status: 'processing', fal_request_id: 'req-9' })
  })

  it('charges nothing when the server price is above what the person saw', async () => {
    const db = fakeDb(null)
    // The browser showed less than the server's 1-cent price.
    const result = await startRemoval(db.client, 'user-1', photoRef, { subject: 'product', quality: 'standard' }, 0)
    expect(result).toEqual({ kind: 'price_changed', cents: 1 })
    expect(db.rpc).not.toHaveBeenCalled()
    expect(submitBirefnet).not.toHaveBeenCalled()
  })

  it('never calls fal when the person is out of usage', async () => {
    const db = fakeDb(null, () => ({ data: null, error: { message: 'Insufficient credits' } }))
    const result = await startRemoval(db.client, 'user-1', photoRef, { subject: 'product', quality: 'standard' }, 1)
    expect(result).toEqual({ kind: 'insufficient', required: 1 })
    expect(submitBirefnet).not.toHaveBeenCalled()
    expect(db.row()).toBeUndefined()
  })

  it('refunds when fal refuses the job', async () => {
    const db = fakeDb(null)
    submitBirefnet.mockRejectedValue(new FalKlingApiError('FAL submit failed: HTTP 422', 'config', 422))
    await expect(startRemoval(db.client, 'user-1', photoRef, { subject: 'product', quality: 'standard' }, 1)).rejects.toMatchObject({ code: 'vendor_rejected' })
    expect(db.row().status).toBe('failed')
    expect(db.rpc).toHaveBeenCalledWith('refund_background_removal_credits', expect.objectContaining({ p_removal_id: db.row().id }))
  })

  it('holds the charge as checking when the submit answer is lost', async () => {
    const db = fakeDb(null)
    submitBirefnet.mockRejectedValue(new FalKlingApiError('FAL submit outcome indeterminate: timeout', 'indeterminate'))
    const result = await startRemoval(db.client, 'user-1', photoRef, { subject: 'product', quality: 'standard' }, 1)
    expect(result).toMatchObject({ kind: 'started', status: 'checking' })
    expect(db.row().status).toBe('checking')
    expect(reportOpsAlert).toHaveBeenCalledTimes(1)
    expect(db.rpc).not.toHaveBeenCalledWith('refund_background_removal_credits', expect.anything())
  })

  it('refuses a GIF before any charge', async () => {
    const db = fakeDb(null)
    sharpMetadata.mockResolvedValue({ format: 'gif', width: 100, height: 100 })
    await expect(startRemoval(db.client, 'user-1', photoRef, { subject: 'product', quality: 'standard' }, 1)).rejects.toMatchObject({ code: 'unsupported_format' })
    expect(db.rpc).not.toHaveBeenCalled()
  })

  // ENG-1984: the browser picks the id, so a start resent after a lost reply is the same run.
  const clientId = '22222222-2222-4222-8222-222222222222'

  it('replays a resent start with the same client id: one charge, one fal submit', async () => {
    const db = fakeDb(null)
    submitBirefnet.mockResolvedValue('req-9')
    const choice = { subject: 'product' as const, quality: 'standard' as const }
    const first = await startRemoval(db.client, 'user-1', photoRef, choice, 1, clientId)
    const again = await startRemoval(db.client, 'user-1', photoRef, choice, 1, clientId)
    expect(first).toEqual({ kind: 'started', id: clientId, status: 'processing', cents: 1 })
    expect(again).toEqual({ kind: 'started', id: clientId, status: 'processing', cents: 1 })
    expect(db.rpc.mock.calls.filter(([name]) => name === 'deduct_credits')).toHaveLength(1)
    expect(db.rpc).toHaveBeenCalledWith('deduct_credits', expect.objectContaining({ p_dedupe_id: clientId }))
    expect(submitBirefnet).toHaveBeenCalledTimes(1)
    expect(db.row()).toMatchObject({ id: clientId, status: 'processing' })
  })

  it('answers a start that lost the race for the same id with the first run, uncharged', async () => {
    const racer = { ...base, id: clientId, status: 'charging' }
    const db = fakeDb(null, undefined, (rows) => {
      if (!rows.some((r) => r.id === clientId)) rows.push({ ...racer })
    })
    const result = await startRemoval(db.client, 'user-1', photoRef, { subject: 'product', quality: 'standard' }, 1, clientId)
    expect(result).toEqual({ kind: 'started', id: clientId, status: 'charging', cents: 1 })
    expect(db.rpc).not.toHaveBeenCalled()
    expect(submitBirefnet).not.toHaveBeenCalled()
  })

  it("refuses an id that names someone else's run", async () => {
    const db = fakeDb({ ...base, id: clientId, publisher_id: 'user-2' })
    await expect(startRemoval(db.client, 'user-1', photoRef, { subject: 'product', quality: 'standard' }, 1, clientId)).rejects.toMatchObject({ code: 'id_taken', status: 409 })
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('never runs free on an id that already names another charge, and never refunds it', async () => {
    const db = fakeDb(null, (name) => (name === 'deduct_credits' ? { data: -1, error: null } : { data: 1, error: null }))
    await expect(startRemoval(db.client, 'user-1', photoRef, { subject: 'product', quality: 'standard' }, 1, clientId)).rejects.toMatchObject({ code: 'id_taken' })
    expect(submitBirefnet).not.toHaveBeenCalled()
    expect(db.rpc).not.toHaveBeenCalledWith('refund_background_removal_credits', expect.anything())
    expect(db.row()).toBeUndefined()
  })

  it('refuses on a branch preview before any charge', async () => {
    vi.stubEnv('PREVIEW_FORCE_VENDOR_MOCK', 'true')
    const db = fakeDb(null)
    await expect(startRemoval(db.client, 'user-1', photoRef, { subject: 'product', quality: 'standard' }, 1)).rejects.toMatchObject({ code: 'preview_build' })
    expect(db.rpc).not.toHaveBeenCalled()
  })
})

describe('reconcileRemoval', () => {
  it('refunds once when fal says the run failed', async () => {
    const db = fakeDb(base)
    readBirefnetStatus.mockResolvedValue({ status: 'failed', errorMessage: 'bad input', failureClass: 'config' })
    await expect(reconcileRemoval(db.client, base)).resolves.toBe('failed')
    expect(db.rpc).toHaveBeenCalledTimes(1)
    await reconcileRemoval(db.client, { ...base, status: 'failed' })
    expect(db.rpc).toHaveBeenCalledTimes(1)
  })

  it('holds a run fal cannot find as checking with an alert, and never refunds it', async () => {
    const db = fakeDb(base)
    readBirefnetStatus.mockResolvedValue({ status: 'not_found' })
    await expect(reconcileRemoval(db.client, base)).resolves.toBe('checking')
    expect(db.row().status).toBe('checking')
    expect(reportOpsAlert).toHaveBeenCalledTimes(1)
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('leaves a run alone when fal cannot be reached', async () => {
    const db = fakeDb(base)
    readBirefnetStatus.mockRejectedValue(new FalKlingApiError('timeout', 'retryable'))
    await expect(reconcileRemoval(db.client, base)).resolves.toBe('in_flight')
    expect(db.row().status).toBe('processing')
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('copies a finished photo into storage and the Library as a transparent PNG', async () => {
    const db = fakeDb(base)
    uploadImageToStorage.mockResolvedValue('https://supabase.test/public/cut.png')
    readBirefnetStatus.mockResolvedValue({ status: 'succeeded', file: { url: 'https://v3.fal.media/files/cut.png', contentType: 'image/png', width: 1200, height: 800, durationSec: null } })
    await expect(reconcileRemoval(db.client, base)).resolves.toBe('completed')
    expect(uploadImageToStorage).toHaveBeenCalledWith(expect.any(Buffer), 'image/png', expect.stringMatching(/^user-1\/.+\.png$/), db.client, 'ai-generated-images')
    expect(db.images()[0]).toMatchObject({ model: 'birefnet-v2', size: 'original', status: 'completed', source: 'power-studio' })
    expect(db.row()).toMatchObject({ status: 'completed', result_image_generation_id: db.images()[0]?.id })
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('copies a finished video as WebM, paid for on its own row', async () => {
    const video = { ...base, media_kind: 'video' as const, source_duration_sec: 12, source_frame_rate: 24, credit_cost: 7 }
    const db = fakeDb(video)
    uploadVideoToStorage.mockResolvedValue({ storagePath: 'user-1/x.webm', videoUrl: 'https://supabase.test/x.webm', storageProvider: 'supabase' })
    readBirefnetStatus.mockResolvedValue({ status: 'succeeded', file: { url: 'https://fal.media/files/cut.webm', contentType: 'video/webm', width: 1920, height: 1080, durationSec: 12 } })
    await expect(reconcileRemoval(db.client, video)).resolves.toBe('completed')
    expect(uploadVideoToStorage).toHaveBeenCalledWith(expect.any(Buffer), 'user-1', expect.any(String), db.client, true, 'webm')
    expect(db.videos()[0]).toMatchObject({ model: 'birefnet-v2-video', provider: 'fal', credit_cost: 0, duration_sec: 12, reupload_status: 'completed' })
  })

  it('refunds a result that is not on fal.media, since it can never be stored', async () => {
    const db = fakeDb(base)
    readBirefnetStatus.mockResolvedValue({ status: 'succeeded', file: { url: 'https://evil.example/cut.png', contentType: 'image/png', width: 1, height: 1, durationSec: null } })
    await expect(reconcileRemoval(db.client, base)).resolves.toBe('failed')
    expect(db.rpc).toHaveBeenCalledWith('refund_background_removal_credits', expect.anything())
  })

  it('keeps the run with no refund when the copy fails, so a later run retries', async () => {
    const db = fakeDb(base)
    uploadImageToStorage.mockRejectedValue(new Error('storage down'))
    readBirefnetStatus.mockResolvedValue({ status: 'succeeded', file: { url: 'https://fal.media/files/cut.png', contentType: 'image/png', width: 1, height: 1, durationSec: null } })
    await expect(reconcileRemoval(db.client, base)).resolves.toBe('retry')
    expect(db.row().status).toBe('finishing')
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('skips the charge-to-submit window', async () => {
    const submitting = { ...base, status: 'submitting', fal_request_id: null, updated_at: new Date().toISOString() }
    const db = fakeDb(submitting)
    await expect(reconcileRemoval(db.client, submitting)).resolves.toBe('skipped')
    expect(readBirefnetStatus).not.toHaveBeenCalled()
  })
})

describe('videoLimitProblem', () => {
  it('accepts 30 s, 30 fps, 1080p in either orientation', () => {
    expect(videoLimitProblem({ durationSec: 30, frameRate: 30, width: 1920, height: 1080 })).toBeNull()
    expect(videoLimitProblem({ durationSec: 30.2, frameRate: 29.97, width: 1080, height: 1920 })).toBeNull()
  })

  it('refuses longer, faster or bigger videos', () => {
    expect(videoLimitProblem({ durationSec: 31, frameRate: 30, width: 1920, height: 1080 })).toMatch(/30 seconds/)
    expect(videoLimitProblem({ durationSec: 10, frameRate: 60, width: 1920, height: 1080 })).toMatch(/frames per second/)
    expect(videoLimitProblem({ durationSec: 10, frameRate: 30, width: 3840, height: 2160 })).toMatch(/1080p/)
  })
})
