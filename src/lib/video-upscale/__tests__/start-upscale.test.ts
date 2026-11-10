import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const createTopazQuote = vi.fn()
const acceptTopazRequest = vi.fn()
vi.mock('@/lib/ai/topaz-video-upscale', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/topaz-video-upscale')>()
  return {
    ...actual,
    createTopazQuote: (...a: unknown[]) => createTopazQuote(...a),
    acceptTopazRequest: (...a: unknown[]) => acceptTopazRequest(...a),
  }
})
vi.mock('@/lib/clip-reel/compose-seventy-thirty', () => ({
  probeMedia: vi.fn(async () => ({ durationSeconds: 10, width: 1280, height: 720, frameRate: 30, hasAudio: true })),
}))
vi.mock('@/lib/storage/studio-signed-playback', () => ({
  AI_VIDEO_BUCKET: 'ai_videos',
  VIDEO_SIGNED_TTL_SECONDS: 3600,
  studioSignedResponseUrl: vi.fn(async () => 'https://s.test/sign/ai_videos/user-1/uploads/a.mp4?token=t'),
  videoObjectPathForSign: vi.fn(),
}))
vi.mock('@/lib/ops/report-refund-failure', () => ({ reportRefundFailure: vi.fn() }))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: vi.fn() }))

import { TopazApiError } from '@/lib/ai/topaz-video-upscale'
import { startUpscale, UpscaleError } from '@/lib/video-upscale/upscale-service'

type Row = Record<string, unknown>

function fakeDb(deduct: { error: { message: string } | null }) {
  const rows: Row[] = []
  const rpc = vi.fn(async (name: string) => (name === 'deduct_credits' ? { data: 100, error: deduct.error } : { data: 1, error: null }))
  const builder = () => {
    let patch: Row | null = null
    let del = false
    const filters: ((r: Row) => boolean)[] = []
    const run = () => {
      const hits = rows.filter((r) => filters.every((f) => f(r)))
      if (patch) for (const r of hits) Object.assign(r, patch)
      if (del) for (const r of hits) rows.splice(rows.indexOf(r), 1)
      return hits
    }
    const b = {
      insert: async (r: Row) => { rows.push({ ...r }); return { error: null } },
      update(p: Row) { patch = p; return b },
      delete() { del = true; return b },
      select() { return b },
      eq(c: string, v: unknown) { filters.push((r) => r[c] === v); return b },
      in(c: string, v: unknown[]) { filters.push((r) => v.includes(r[c])); return b },
      async maybeSingle() { return { data: run()[0] ?? null, error: null } },
      then(resolve: (v: unknown) => void) { run(); resolve({ data: null, error: null }) },
    }
    return b
  }
  return { client: { from: builder, rpc } as unknown as SupabaseClient, rpc, rows }
}

const ref = { storagePath: 'user-1/uploads/a.mp4', generationId: null }

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array(1000), { status: 200 })))
  createTopazQuote.mockResolvedValue({ requestId: 'req-1', credits: 9, creditRange: [9, 10], timeRange: [300, 320] })
})
afterEach(() => vi.unstubAllGlobals())

describe('startUpscale', () => {
  it('charges the server quote, then accepts', async () => {
    const db = fakeDb({ error: null })
    acceptTopazRequest.mockResolvedValue(undefined)
    const result = await startUpscale(db.client, 'user-1', ref, '4k', 219)
    expect(result).toMatchObject({ kind: 'started', status: 'processing', cents: 219 })
    const deduct = db.rpc.mock.calls.find((c) => c[0] === 'deduct_credits')
    expect(deduct?.[1]).toMatchObject({ p_publisher_id: 'user-1', p_amount: 219 })
    expect((deduct?.[1] as Row).p_dedupe_id).toBe(db.rows[0].id)
    expect(db.rows[0]).toMatchObject({ status: 'processing', credit_cost: 219, topaz_credits: 9 })
  })

  it('asks again, charging nothing, when the price went up', async () => {
    const db = fakeDb({ error: null })
    const result = await startUpscale(db.client, 'user-1', ref, '4k', 200)
    expect(result).toMatchObject({ kind: 'price_changed', quote: { cents: 219 } })
    expect(db.rpc).not.toHaveBeenCalled()
    expect(acceptTopazRequest).not.toHaveBeenCalled()
    expect(db.rows).toHaveLength(0)
  })

  it('never reaches Topaz when there is not enough usage', async () => {
    const db = fakeDb({ error: { message: 'Insufficient credits' } })
    const result = await startUpscale(db.client, 'user-1', ref, '4k', 219)
    expect(result).toEqual({ kind: 'insufficient', required: 219 })
    expect(acceptTopazRequest).not.toHaveBeenCalled()
    expect(db.rows).toHaveLength(0)
  })

  it('refunds when Topaz clearly refuses the job', async () => {
    const db = fakeDb({ error: null })
    acceptTopazRequest.mockRejectedValue(new TopazApiError('no', 'rejected', 402))
    await expect(startUpscale(db.client, 'user-1', ref, '4k', 219)).rejects.toBeInstanceOf(UpscaleError)
    expect(db.rows[0].status).toBe('failed')
    expect(db.rpc).toHaveBeenCalledWith('refund_video_upscale_credits', expect.objectContaining({ p_upscale_id: db.rows[0].id }))
  })

  it('does not say the person was not charged when the refund fails', async () => {
    const db = fakeDb({ error: null })
    db.rpc.mockImplementation(async (name: string): Promise<{ data: number; error: { message: string } | null }> => {
      if (name === 'refund_video_upscale_credits') return { data: 0, error: { message: 'rpc down' } }
      if (name === 'deduct_credits') return { data: 100, error: null }
      return { data: 1, error: null }
    })
    acceptTopazRequest.mockRejectedValue(new TopazApiError('no', 'rejected', 402))
    await expect(startUpscale(db.client, 'user-1', ref, '4k', 219)).rejects.toMatchObject({
      code: 'refund_failed',
      message: expect.stringContaining('refund did not go through'),
    })
    expect(db.rows[0].status).toBe('failed')
  })

  it('holds the charge as checking when Topaz’s answer is lost', async () => {
    const db = fakeDb({ error: null })
    acceptTopazRequest.mockRejectedValue(new TopazApiError('socket hang up', 'indeterminate'))
    const result = await startUpscale(db.client, 'user-1', ref, '4k', 219)
    expect(result).toMatchObject({ kind: 'pending', status: 'checking' })
    expect(db.rows[0].status).toBe('checking')
    expect(db.rpc.mock.calls.map((c) => c[0])).toEqual(['deduct_credits'])
  })

  // ENG-1984: the browser picks the id, so a start resent after a lost reply is the same run.
  const clientId = '33333333-3333-4333-8333-333333333333'

  it('replays a resent start with the same client id: one quote, one charge, one accept', async () => {
    const db = fakeDb({ error: null })
    acceptTopazRequest.mockResolvedValue(undefined)
    const first = await startUpscale(db.client, 'user-1', ref, '4k', 219, undefined, clientId)
    const again = await startUpscale(db.client, 'user-1', ref, '4k', 219, undefined, clientId)
    expect(first).toEqual({ kind: 'started', id: clientId, status: 'processing', cents: 219 })
    expect(again).toEqual({ kind: 'started', id: clientId, status: 'processing', cents: 219 })
    expect(db.rpc.mock.calls.filter((c) => c[0] === 'deduct_credits')).toHaveLength(1)
    expect(db.rpc).toHaveBeenCalledWith('deduct_credits', expect.objectContaining({ p_dedupe_id: clientId }))
    expect(createTopazQuote).toHaveBeenCalledTimes(1)
    expect(acceptTopazRequest).toHaveBeenCalledTimes(1)
    expect(db.rows).toHaveLength(1)
  })

  it('replays a run whose accept answer was lost as pending, never charging again', async () => {
    const db = fakeDb({ error: null })
    acceptTopazRequest.mockRejectedValue(new TopazApiError('socket hang up', 'indeterminate'))
    await startUpscale(db.client, 'user-1', ref, '4k', 219, undefined, clientId)
    const again = await startUpscale(db.client, 'user-1', ref, '4k', 219, undefined, clientId)
    expect(again).toEqual({ kind: 'pending', id: clientId, status: 'checking', cents: 219 })
    expect(db.rpc.mock.calls.filter((c) => c[0] === 'deduct_credits')).toHaveLength(1)
  })

  it("refuses an id that names someone else's upscale", async () => {
    const db = fakeDb({ error: null })
    db.rows.push({ id: clientId, publisher_id: 'user-2', status: 'processing', credit_cost: 50 })
    await expect(startUpscale(db.client, 'user-1', ref, '4k', 219, undefined, clientId)).rejects.toMatchObject({ code: 'id_taken', status: 409 })
    expect(db.rpc).not.toHaveBeenCalled()
    expect(createTopazQuote).not.toHaveBeenCalled()
  })

  it('never runs free on an id that already names another charge, and never refunds it', async () => {
    const db = fakeDb({ error: null })
    db.rpc.mockImplementation(async (name: string) => (name === 'deduct_credits' ? { data: -1, error: null } : { data: 1, error: null }))
    await expect(startUpscale(db.client, 'user-1', ref, '4k', 219, undefined, clientId)).rejects.toMatchObject({ code: 'id_taken' })
    expect(acceptTopazRequest).not.toHaveBeenCalled()
    expect(db.rpc).not.toHaveBeenCalledWith('refund_video_upscale_credits', expect.anything())
    expect(db.rows).toHaveLength(0)
  })

  it('still makes its own id when the caller sends none (MCP resize_ad), so the same clip can be upscaled twice', async () => {
    const db = fakeDb({ error: null })
    acceptTopazRequest.mockResolvedValue(undefined)
    const a = await startUpscale(db.client, 'user-1', ref, '4k', 219)
    const b = await startUpscale(db.client, 'user-1', ref, '4k', 219)
    expect(a.kind === 'started' && b.kind === 'started' && a.id !== b.id).toBe(true)
    expect(db.rpc.mock.calls.filter((c) => c[0] === 'deduct_credits')).toHaveLength(2)
  })

  it('refuses a clip over 60 seconds before any quote', async () => {
    const { probeMedia } = await import('@/lib/clip-reel/compose-seventy-thirty')
    vi.mocked(probeMedia).mockResolvedValueOnce({ durationSeconds: 61, width: 1280, height: 720, frameRate: 30, hasAudio: true } as never)
    const db = fakeDb({ error: null })
    await expect(startUpscale(db.client, 'user-1', ref, '4k', 219)).rejects.toMatchObject({ code: 'too_long' })
    expect(createTopazQuote).not.toHaveBeenCalled()
    expect(db.rpc).not.toHaveBeenCalled()
  })
})
