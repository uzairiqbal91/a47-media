import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LyriaError } from '../lyria-provider'
import { markMusicIndeterminate, processMusicGeneration, settleFailedMusicGeneration } from '../process-music'

const mocks = vi.hoisted(() => ({ service: vi.fn(), provider: vi.fn(), inspect: vi.fn(), alert: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.service }))
vi.mock('../lyria-provider', async original => ({ ...await original<typeof import('../lyria-provider')>(), createLyriaMusic: mocks.provider }))
vi.mock('../music-media', () => ({ inspectMusicMp3: mocks.inspect }))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: mocks.alert }))

const id = '11111111-1111-4111-8111-111111111111'
const owner = '22222222-2222-4222-8222-222222222222'
const outputPath = `${owner}/music/${id}/output.mp3`
let row: Record<string, unknown>
let calls: string[]
let rpc: ReturnType<typeof vi.fn>
let upload: ReturnType<typeof vi.fn>
let authorize: ReturnType<typeof vi.fn>
let refunds: number
const run = (workflowRunId = 'run-1') => processMusicGeneration({ generationId: id, workflowRunId })

beforeEach(() => {
  calls = []
  refunds = 0
  row = { id, publisher_id: owner, status: 'queued', workflow_run_id: 'run-1', track_type: 'song',
    length: 'clip', brief: 'Gentle indie song', lyric_mode: 'generated', provided_lyrics: null,
    model: 'lyria-3-clip-preview', credits_refunded: false, interaction_id: null }
  rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    calls.push(name)
    if (name === 'claim_music_generation') {
      if (row.status !== 'queued') return { data: false, error: null }
      row.status = 'generating'
      row.workflow_run_id = args.p_workflow_run_id
    } else if (name === 'refund_music_credits') {
      if (row.status !== 'failed' || row.credits_refunded) return { data: false, error: null }
      row.credits_refunded = true
      refunds++
    } else if (name === 'record_music_interaction') {
      row.interaction_id = args.p_interaction_id
    } else {
      if (row.status !== 'generating' || row.workflow_run_id !== args.p_workflow_run_id) return { data: false, error: null }
      row.status = name === 'complete_music_generation' ? 'completed'
        : name === 'fail_music_generation' ? 'failed' : 'indeterminate'
      if (name === 'mark_music_indeterminate') row.interaction_id = args.p_interaction_id ?? row.interaction_id
    }
    return { data: true, error: null }
  })
  upload = vi.fn(async () => { calls.push('upload'); return { error: null } })
  authorize = vi.fn(async () => ({ data: { user: { id: owner } }, error: null }))
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: async () => ({ data: { ...row }, error: null }) }
  mocks.service.mockResolvedValue({ rpc, from: () => query,
    auth: { admin: { getUserById: authorize } }, storage: { from: () => ({ upload }) } })
  mocks.provider.mockReset().mockImplementation(async () => {
    calls.push('provider')
    return { audio: Buffer.from('ID3audio'), generatedLyrics: '[Verse]\nA new morning', interactionId: 'google-123' }
  })
  mocks.inspect.mockReset().mockResolvedValue(30)
  mocks.alert.mockReset().mockResolvedValue({ outcome: 'inserted', alertId: 'alert-1', context: {} })
})

describe('Music generation work', () => {
  it('claims once and uploads the original MP3 before completion', async () => {
    expect(await run()).toEqual({ status: 'completed', generationId: id })
    expect(calls.indexOf('claim_music_generation')).toBeLessThan(calls.indexOf('provider'))
    expect(calls.indexOf('upload')).toBeLessThan(calls.indexOf('complete_music_generation'))
    expect(rpc).toHaveBeenCalledWith('complete_music_generation', expect.objectContaining({
      p_output_path: outputPath, p_output_byte_size: 8, p_output_duration_sec: 30,
      p_generated_lyrics: '[Verse]\nA new morning',
    }))
    expect(upload).toHaveBeenCalledWith(outputPath, Buffer.from('ID3audio'),
      expect.objectContaining({ contentType: 'audio/mpeg', upsert: false }))
  })

  it('allows one provider call across racing workflow deliveries', async () => {
    await Promise.all([run(), run('other-run'), run()])
    expect(mocks.provider).toHaveBeenCalledTimes(1)
  })

  it('blocks a removed or banned owner before paid provider work', async () => {
    authorize.mockResolvedValue({ data: { user: null }, error: null })
    expect(await run()).toEqual({ status: 'failed', generationId: id, refunded: true })
    expect(mocks.provider).not.toHaveBeenCalled()
    expect(refunds).toBe(1)
  })

  it('stores the MP3 when the second auth lookup fails after Lyria returns audio', async () => {
    authorize
      .mockResolvedValueOnce({ data: { user: { id: owner } }, error: null })
      .mockResolvedValueOnce({ data: { user: null }, error: { status: 500, message: 'auth unavailable' } })
    expect(await run()).toEqual({ status: 'completed', generationId: id })
    expect(upload).toHaveBeenCalledTimes(1)
    expect(refunds).toBe(0)
  })

  it('refunds and does not upload when the owner is gone after Lyria returns audio', async () => {
    authorize
      .mockResolvedValueOnce({ data: { user: { id: owner } }, error: null })
      .mockResolvedValueOnce({ data: { user: null }, error: null })
    expect(await run()).toEqual({ status: 'failed', generationId: id, refunded: true })
    expect(upload).not.toHaveBeenCalled()
    expect(refunds).toBe(1)
  })

  it('refunds once after a definite provider rejection', async () => {
    mocks.provider.mockRejectedValue(new LyriaError('content_policy', 'definite'))
    expect(await run()).toEqual({ status: 'failed', generationId: id, refunded: true })
    expect(await run('recovery')).toEqual({ status: 'failed', generationId: id, refunded: true })
    expect(refunds).toBe(1)
    expect(mocks.provider).toHaveBeenCalledTimes(1)
  })

  it('holds the charge and never calls Google again after a timeout', async () => {
    mocks.provider.mockRejectedValue(new LyriaError('provider_timeout', 'indeterminate'))
    expect(await run()).toEqual({ status: 'indeterminate', generationId: id })
    expect(await run('recovery')).toEqual({ status: 'duplicate', generationId: id })
    expect(mocks.provider).toHaveBeenCalledTimes(1)
    expect(refunds).toBe(0)
  })

  it('records a provider ID and safe diagnostics for an uncertain response', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.provider.mockRejectedValue(new LyriaError('invalid_audio', 'indeterminate', {
      interactionId: 'google-recoverable', httpStatus: 200,
    }))
    expect(await run()).toEqual({ status: 'indeterminate', generationId: id })
    expect(row.interaction_id).toBe('google-recoverable')
    expect(log).toHaveBeenCalledWith('[music] provider result', expect.objectContaining({
      generationId: id, code: 'invalid_audio', outcome: 'indeterminate', httpStatus: 200,
      interactionId: 'google-recoverable',
      elapsedMs: expect.any(Number),
    }))
    expect(refunds).toBe(0)
  })

  it('alerts operators as soon as the provider outcome becomes uncertain', async () => {
    mocks.provider.mockRejectedValue(new LyriaError('provider_unavailable', 'indeterminate', { httpStatus: 503 }))
    expect(await run()).toEqual({ status: 'indeterminate', generationId: id })
    expect(mocks.alert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      kind: 'music_indeterminate', dedupeKey: id,
    }))
  })

  it('keeps a content-free parse diagnostic in the operator alert', async () => {
    mocks.provider.mockRejectedValue(new LyriaError('invalid_response', 'indeterminate', {
      httpStatus: 200, reason: 'invalid_json', responseBytes: 15,
    }))
    expect(await run()).toEqual({ status: 'indeterminate', generationId: id })
    const context = mocks.alert.mock.calls[0][1].context
    expect(context).toMatchObject({ generationId: id, diagnostic: {
      code: 'invalid_response', reason: 'invalid_json', httpStatus: 200, responseBytes: 15,
    } })
    expect(JSON.stringify(context)).not.toContain('Gentle indie song')
  })

  it('keeps an uploaded object and charge when completion acknowledgement is lost', async () => {
    const original = rpc.getMockImplementation() as (name: string, args: Record<string, unknown>) => Promise<unknown>
    rpc.mockImplementation(async (name: string, args: Record<string, unknown>) =>
      name === 'complete_music_generation'
        ? { data: null, error: { message: 'lost acknowledgement' } }
        : original(name, args))
    expect(await run()).toEqual({ status: 'indeterminate', generationId: id })
    expect(upload).toHaveBeenCalledTimes(1)
    expect(refunds).toBe(0)
  })

  it('keeps a storage conflict for reconciliation because the MP3 may already exist', async () => {
    upload.mockResolvedValue({ error: { statusCode: '409', message: 'Already exists' } })
    expect(await run()).toEqual({ status: 'indeterminate', generationId: id })
    expect(refunds).toBe(0)
  })

  it('refunds after a definite storage rejection with no delivered MP3', async () => {
    upload.mockResolvedValue({ error: { statusCode: '403', message: 'Forbidden' } })
    expect(await run()).toEqual({ status: 'failed', generationId: id, refunded: true })
    expect(refunds).toBe(1)
  })

  it('settles a failed unrefunded row without provider retry', async () => {
    row.status = 'failed'
    expect(await settleFailedMusicGeneration(id)).toEqual({ status: 'failed', generationId: id, refunded: true })
    expect(mocks.provider).not.toHaveBeenCalled()
  })

  it('does not relabel a completed row when marking an uncertain outcome', async () => {
    row.status = 'completed'
    expect(await markMusicIndeterminate({ generationId: id, workflowRunId: 'run-1' })).toEqual({ status: 'completed', generationId: id })
    expect(refunds).toBe(0)
  })
})
