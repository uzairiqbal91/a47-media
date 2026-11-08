import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const submitLumaReframe = vi.fn()
vi.mock('@/lib/ai/luma-reframe', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/luma-reframe')>()
  return { ...actual, submitLumaReframe: (...a: unknown[]) => submitLumaReframe(...a) }
})
const probeMedia = vi.fn()
vi.mock('@/lib/clip-reel/compose-seventy-thirty', () => ({
  ffmpegBinaryPath: () => null,
  probeMedia: (...a: unknown[]) => probeMedia(...a),
}))
vi.mock('@/lib/storage/studio-signed-playback', () => ({
  AI_VIDEO_BUCKET: 'ai_videos',
  VIDEO_SIGNED_TTL_SECONDS: 3600,
  studioSignedResponseUrl: vi.fn(async () => 'https://s.test/sign/ai_videos/user-1/uploads/a.mp4?token=t'),
  videoObjectPathForSign: vi.fn(),
}))
vi.mock('@/lib/ops/report-refund-failure', () => ({ reportRefundFailure: vi.fn() }))
const reportOpsAlert = vi.fn()
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: (...a: unknown[]) => reportOpsAlert(...a) }))

import { FalKlingApiError } from '@/lib/ai/luma-reframe'
import { ReframeError, startReframe, type ReframeChoice } from '@/lib/video-reframe/reframe-service'
import { fallbackFillPrompt } from '@/lib/video-reframe/reframe-look'

type Row = Record<string, unknown>

function fakeDb(
  deduct: { error: { message: string } | null; data?: number },
  charges: Row[] = [],
  options: { failProcessingWrite?: boolean; refundError?: string } = {},
) {
  const rows: Row[] = []
  const rpc = vi.fn(async (name: string) => {
    if (name === 'deduct_credits') return { data: deduct.data ?? 100, error: deduct.error }
    if (name === 'refund_video_reframe_credits' && options.refundError) return { data: null, error: { message: options.refundError } }
    return { data: 1, error: null }
  })
  const builder = (table?: string) => {
    const store = table === 'credit_transactions' ? charges : rows
    let patch: Row | null = null
    let del = false
    const filters: ((r: Row) => boolean)[] = []
    const run = () => {
      const hits = store.filter((r) => filters.every((f) => f(r)))
      if (patch) for (const r of hits) Object.assign(r, patch)
      if (del) for (const r of hits) store.splice(store.indexOf(r), 1)
      return hits
    }
    const b = {
      insert: async (r: Row) => { store.push({ ...r }); return { error: null } },
      update(p: Row) { patch = p; return b },
      delete() { del = true; return b },
      select() { return b },
      eq(c: string, v: unknown) { filters.push((r) => r[c] === v); return b },
      in(c: string, v: unknown[]) { filters.push((r) => v.includes(r[c])); return b },
      async maybeSingle() {
        if (options.failProcessingWrite && patch?.status === 'processing') {
          return { data: null, error: { message: 'write failed' } }
        }
        return { data: run()[0] ?? null, error: null }
      },
      async limit(n: number) { return { data: run().slice(0, n), error: null } },
      then(resolve: (v: unknown) => void) { run(); resolve({ data: null, error: null }) },
    }
    return b
  }
  const remove = vi.fn(async (_paths: string[]) => ({ data: [], error: null }))
  const storage = { from: () => ({ remove }) }
  return { client: { from: builder, rpc, storage } as unknown as SupabaseClient, rpc, rows, remove }
}

const ref = { storagePath: 'user-1/uploads/a.mp4', generationId: null }
const choice: ReframeChoice = { mode: 'ai_fill', aspectRatio: '16:9', resolution: '720p', prompt: 'Extend the studio left and right.', position: null }

beforeEach(() => {
  vi.clearAllMocks()
  submitLumaReframe.mockReset()
  probeMedia.mockResolvedValue({ durationSeconds: 8, width: 608, height: 1080, frameRate: 24, hasAudio: true })
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([0, 0, 0, 1]), { status: 200 })))
})

describe('startReframe (AI fill)', () => {
  it('charges the server price, then sends the job to fal', async () => {
    const db = fakeDb({ error: null })
    submitLumaReframe.mockResolvedValue('req-9')
    const result = await startReframe(db.client, 'user-1', ref, choice, 216)
    expect(result).toMatchObject({ kind: 'started', status: 'processing', cents: 216 })
    expect(db.rpc).toHaveBeenCalledWith('deduct_credits', expect.objectContaining({ p_amount: 216 }))
    expect(db.rows[0]).toMatchObject({ status: 'processing', fal_request_id: 'req-9', provider_aspect_ratio: '16:9', output_width: 1280, output_height: 720 })
  })

  it('uses the job id the browser picked, for the row and the charge', async () => {
    const id = '22222222-2222-4222-8222-222222222222'
    const db = fakeDb({ error: null })
    submitLumaReframe.mockResolvedValue('req-9')
    const result = await startReframe(db.client, 'user-1', ref, choice, 216, id)
    expect(result).toMatchObject({ kind: 'started', id })
    expect(db.rows[0]).toMatchObject({ id })
    expect(db.rpc).toHaveBeenCalledWith('deduct_credits', expect.objectContaining({ p_dedupe_id: id }))
  })

  it('refuses a browser id that already names one of the person\'s charges, before any work', async () => {
    const id = '22222222-2222-4222-8222-222222222222'
    const db = fakeDb({ error: null }, [{ id: 'tx-1', publisher_id: 'user-1', dedupe_id: id }])
    await expect(startReframe(db.client, 'user-1', ref, choice, 216, id)).rejects.toMatchObject({ code: 'id_taken' })
    expect(db.rpc).not.toHaveBeenCalled()
    expect(db.rows).toHaveLength(0)
    expect(submitLumaReframe).not.toHaveBeenCalled()
  })

  it('never runs for free when deduct_credits says the id was already charged', async () => {
    const id = '22222222-2222-4222-8222-222222222222'
    const db = fakeDb({ error: null, data: -1 })
    await expect(startReframe(db.client, 'user-1', ref, choice, 216, id)).rejects.toMatchObject({ code: 'id_taken' })
    expect(db.rows).toHaveLength(0)
    expect(submitLumaReframe).not.toHaveBeenCalled()
    expect(db.rpc).not.toHaveBeenCalledWith('refund_video_reframe_credits', expect.anything())
  })

  it('sends a 24 fps source to fal as it is', async () => {
    const db = fakeDb({ error: null })
    submitLumaReframe.mockResolvedValue('req-9')
    await startReframe(db.client, 'user-1', ref, choice, 216)
    expect(submitLumaReframe).toHaveBeenCalledWith(expect.objectContaining({ videoUrl: 'https://s.test/sign/ai_videos/user-1/uploads/a.mp4?token=t' }))
  })

  it('sends an 8 s 30 fps source (240 frames) to fal as it is', async () => {
    probeMedia.mockResolvedValue({ durationSeconds: 8, width: 608, height: 1080, frameRate: 30, hasAudio: true })
    const db = fakeDb({ error: null })
    submitLumaReframe.mockResolvedValue('req-9')
    await startReframe(db.client, 'user-1', ref, choice, 216)
    expect(submitLumaReframe).toHaveBeenCalledWith(expect.objectContaining({ videoUrl: 'https://s.test/sign/ai_videos/user-1/uploads/a.mp4?token=t' }))
  })

  it('never charges when a 10 s 30 fps source cannot be re-timed to 24', async () => {
    probeMedia.mockResolvedValue({ durationSeconds: 10, width: 608, height: 1080, frameRate: 30, hasAudio: true })
    const db = fakeDb({ error: null })
    await expect(startReframe(db.client, 'user-1', ref, choice, 270)).rejects.toMatchObject({ code: 'prepare_failed' })
    expect(db.rpc).not.toHaveBeenCalled()
    expect(db.rows).toHaveLength(0)
    expect(submitLumaReframe).not.toHaveBeenCalled()
  })

  it('refuses a source heavier than 4K60 before any charge', async () => {
    probeMedia.mockResolvedValue({ durationSeconds: 8, width: 3840, height: 2160, frameRate: 120, hasAudio: true })
    const db = fakeDb({ error: null })
    await expect(startReframe(db.client, 'user-1', ref, choice, 216)).rejects.toMatchObject({
      code: 'too_heavy',
      status: 422,
      message: 'This clip is 3840×2160 at 120 fps. Reframe takes up to 4K at 60 fps. Use a smaller clip.',
    })
    expect(db.rpc).not.toHaveBeenCalled()
    expect(db.rows).toHaveLength(0)
  })

  it('refuses a clip over 10 s with the block wording, before any charge', async () => {
    probeMedia.mockResolvedValue({ durationSeconds: 12.34, width: 608, height: 1080, frameRate: 24, hasAudio: true })
    const db = fakeDb({ error: null })
    await expect(startReframe(db.client, 'user-1', ref, choice, 999)).rejects.toMatchObject({
      code: 'too_long',
      message: 'This clip is 12.3 seconds. Reframe takes up to 10. Use a shorter clip.',
    })
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('asks again, without charging, when the price is above what was shown', async () => {
    const db = fakeDb({ error: null })
    const result = await startReframe(db.client, 'user-1', ref, choice, 100)
    expect(result.kind).toBe('price_changed')
    expect(db.rpc).not.toHaveBeenCalled()
    expect(submitLumaReframe).not.toHaveBeenCalled()
  })

  it('never sends a job it could not charge for', async () => {
    const db = fakeDb({ error: { message: 'Insufficient credits' } })
    const result = await startReframe(db.client, 'user-1', ref, choice, 216)
    expect(result).toEqual({ kind: 'insufficient', required: 216 })
    expect(db.rows).toHaveLength(0)
    expect(submitLumaReframe).not.toHaveBeenCalled()
  })

  it('refunds when fal turns the job down', async () => {
    const db = fakeDb({ error: null })
    submitLumaReframe.mockRejectedValue(new FalKlingApiError('HTTP 422', 'config', 422))
    await expect(startReframe(db.client, 'user-1', ref, choice, 216)).rejects.toBeInstanceOf(ReframeError)
    expect(db.rows[0].status).toBe('failed')
    expect(db.rpc).toHaveBeenCalledWith('refund_video_reframe_credits', expect.anything())
  })

  it('tells the truth when the refund does not land', async () => {
    const db = fakeDb({ error: null }, [], { refundError: 'rpc down' })
    submitLumaReframe.mockRejectedValue(new FalKlingApiError('HTTP 422', 'config', 422))
    await expect(startReframe(db.client, 'user-1', ref, choice, 216)).rejects.toMatchObject({
      code: 'refund_failed',
      message: expect.stringContaining('refund did not go through'),
    })
    expect(db.rows[0].status).toBe('failed')
    expect(db.rows[0].status).not.toBe('quoted')
  })

  it('does not say started when the request id write does not stick', async () => {
    const db = fakeDb({ error: null }, [], { failProcessingWrite: true })
    submitLumaReframe.mockResolvedValue('req-kept')
    const result = await startReframe(db.client, 'user-1', ref, choice, 216)
    expect(result).toMatchObject({ kind: 'pending', status: 'checking' })
    expect(result).not.toMatchObject({ kind: 'started' })
    expect(db.rows[0].status).toBe('checking')
    expect(db.rows[0].fal_request_id).toBe('req-kept')
  })

  it('refuses a .. path before any storage call', async () => {
    const { inspectReframeSource } = await import('@/lib/video-reframe/reframe-service')
    const { studioSignedResponseUrl } = await import('@/lib/storage/studio-signed-playback')
    const db = fakeDb({ error: null })
    await expect(inspectReframeSource(db.client, 'user-1/../other.mp4')).rejects.toMatchObject({ code: 'foreign_path' })
    await expect(inspectReframeSource(db.client, 'user-1/%2e%2e/other.mp4')).rejects.toMatchObject({ code: 'foreign_path' })
    await expect(inspectReframeSource(db.client, 'user-1\\clip.mp4')).rejects.toMatchObject({ code: 'foreign_path' })
    expect(studioSignedResponseUrl).not.toHaveBeenCalled()
  })

  it('holds the charge (checking, alert) when the send outcome is unknown', async () => {
    const db = fakeDb({ error: null })
    submitLumaReframe.mockRejectedValue(new FalKlingApiError('timeout', 'indeterminate'))
    const result = await startReframe(db.client, 'user-1', ref, choice, 216)
    expect(result).toMatchObject({ kind: 'pending', status: 'checking' })
    expect(db.rows[0].status).toBe('checking')
    expect(reportOpsAlert).toHaveBeenCalledTimes(1)
    expect(db.rpc).not.toHaveBeenCalledWith('refund_video_reframe_credits', expect.anything())
  })

  it('blocks 1080p for tall shapes before any charge', async () => {
    const db = fakeDb({ error: null })
    await expect(startReframe(db.client, 'user-1', ref, { ...choice, aspectRatio: '3:4', resolution: '1080p' }, 999)).rejects.toMatchObject({ code: 'vertical_720p_only' })
    expect(db.rpc).not.toHaveBeenCalled()
  })
})

describe('startReframe (AI fill) when fal refuses the prompt', () => {
  const refused = () => new FalKlingApiError(
    'FAL submit failed: HTTP 422 [{"loc":["body","prompt"],"msg":"flagged by a content checker.","type":"content_policy_violation"}]',
    'moderation',
    422,
  )
  // 608×1080 to 16:9: the new picture goes left and right.
  const template = fallbackFillPrompt('left and right')

  it('sends the template prompt once, on the same charge, and records it', async () => {
    const db = fakeDb({ error: null })
    submitLumaReframe.mockRejectedValueOnce(refused()).mockResolvedValueOnce('req-2')
    const result = await startReframe(db.client, 'user-1', ref, choice, 216)
    expect(result).toMatchObject({ kind: 'started', status: 'processing', cents: 216 })
    expect(submitLumaReframe).toHaveBeenCalledTimes(2)
    expect(submitLumaReframe.mock.calls[0][0]).toMatchObject({ prompt: choice.prompt })
    expect(submitLumaReframe.mock.calls[1][0]).toMatchObject({ prompt: template })
    expect(db.rpc.mock.calls.filter(([name]) => name === 'deduct_credits')).toHaveLength(1)
    expect(db.rpc).not.toHaveBeenCalledWith('refund_video_reframe_credits', expect.anything())
    expect(db.rows[0]).toMatchObject({ status: 'processing', fal_request_id: 'req-2', prompt: template, provider_status: 'prompt_retry' })
  })

  it('fails and refunds once when the template is refused too (no third send)', async () => {
    const db = fakeDb({ error: null })
    submitLumaReframe.mockRejectedValue(refused())
    await expect(startReframe(db.client, 'user-1', ref, choice, 216)).rejects.toMatchObject({ code: 'vendor_rejected' })
    expect(submitLumaReframe).toHaveBeenCalledTimes(2)
    expect(db.rows[0].status).toBe('failed')
    expect(db.rpc.mock.calls.filter(([name]) => name === 'refund_video_reframe_credits')).toHaveLength(1)
  })

  it('does not resend a refused prompt that already is the template', async () => {
    const db = fakeDb({ error: null })
    submitLumaReframe.mockRejectedValue(refused())
    await expect(startReframe(db.client, 'user-1', ref, { ...choice, prompt: template }, 216)).rejects.toMatchObject({ code: 'vendor_rejected' })
    expect(submitLumaReframe).toHaveBeenCalledTimes(1)
  })

  it('holds the charge when the template send outcome is unknown', async () => {
    const db = fakeDb({ error: null })
    submitLumaReframe.mockRejectedValueOnce(refused()).mockRejectedValueOnce(new FalKlingApiError('timeout', 'indeterminate'))
    const result = await startReframe(db.client, 'user-1', ref, choice, 216)
    expect(result).toMatchObject({ kind: 'pending', status: 'checking' })
    expect(db.rows[0]).toMatchObject({ status: 'checking', fal_request_id: null, provider_status: 'prompt_retry' })
    expect(reportOpsAlert).toHaveBeenCalledTimes(1)
    expect(db.rpc).not.toHaveBeenCalledWith('refund_video_reframe_credits', expect.anything())
  })
})

describe('startReframe (AI fill) source copy clean-up', () => {
  const copyPath = (id: string) => [`user-1/reframe-sources/${id}.mp4`]

  it('deletes the copy when fal turns the job down', async () => {
    const db = fakeDb({ error: null })
    submitLumaReframe.mockRejectedValue(new FalKlingApiError('HTTP 422', 'config', 422))
    await expect(startReframe(db.client, 'user-1', ref, choice, 216)).rejects.toBeInstanceOf(ReframeError)
    expect(db.remove).toHaveBeenCalledWith(copyPath(db.rows[0].id as string))
  })

  it('deletes the copy when the person cannot pay', async () => {
    const id = '22222222-2222-4222-8222-222222222222'
    const db = fakeDb({ error: { message: 'Insufficient credits' } })
    await startReframe(db.client, 'user-1', ref, choice, 216, id)
    expect(db.remove).toHaveBeenCalledWith(copyPath(id))
  })

  it('keeps the copy while the job is running or its outcome is unknown', async () => {
    const db = fakeDb({ error: null })
    submitLumaReframe.mockRejectedValueOnce(new FalKlingApiError('timeout', 'indeterminate'))
    await startReframe(db.client, 'user-1', ref, choice, 216)
    submitLumaReframe.mockResolvedValueOnce('req-9')
    await startReframe(db.client, 'user-1', ref, choice, 216)
    expect(db.remove).not.toHaveBeenCalled()
  })

  it('still fails and refunds when the delete itself fails', async () => {
    const db = fakeDb({ error: null })
    db.remove.mockRejectedValue(new Error('storage down'))
    submitLumaReframe.mockRejectedValue(new FalKlingApiError('HTTP 422', 'config', 422))
    await expect(startReframe(db.client, 'user-1', ref, choice, 216)).rejects.toMatchObject({ code: 'vendor_rejected' })
    expect(db.rows[0].status).toBe('failed')
    expect(db.rpc).toHaveBeenCalledWith('refund_video_reframe_credits', expect.anything())
  })
})

describe('smartCropEnabled', () => {
  it('is off unless its own switch is on, even with Reframe on', async () => {
    const { smartCropEnabled } = await import('@/lib/video-reframe/reframe-service')
    expect(smartCropEnabled({ VIDEO_REFRAME_ENABLED: 'true' })).toBe(false)
    expect(smartCropEnabled({ VIDEO_REFRAME_ENABLED: 'true', VIDEO_SMART_CROP_ENABLED: 'true' })).toBe(true)
  })
})
