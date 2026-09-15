import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SeedAudioError } from '../seed-audio-provider'
import { markAudioSceneIndeterminate, processAudioSceneGeneration, settleFailedAudioSceneGeneration } from '../process-audio-scene'

const mocks = vi.hoisted(() => ({ service: vi.fn(), provider: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.service }))
vi.mock('../seed-audio-provider', async importOriginal => ({ ...await importOriginal<typeof import('../seed-audio-provider')>(), createSeedAudio: mocks.provider }))
const id = '11111111-1111-4111-8111-111111111111'
const owner = '22222222-2222-4222-8222-222222222222'
let row: Record<string, unknown>
let events: string[]
let refundsApplied: number
let rpc: ReturnType<typeof vi.fn<(name: string, args: Record<string, unknown>) => Promise<{ data: boolean | null; error: { message: string } | null }>>>
let upload: ReturnType<typeof vi.fn>
let remove: ReturnType<typeof vi.fn>
let sign: ReturnType<typeof vi.fn>
let authorize: ReturnType<typeof vi.fn>
const run = (workflowRunId = 'original') => processAudioSceneGeneration({ generationId: id, workflowRunId })
beforeEach(() => {
  events = []
  refundsApplied = 0
  row = { id, publisher_id: owner, provider_request_id: id, status: 'queued', workflow_run_id: 'original', credits_refunded: false,
    source_mode: 'text', prompt_parts: [{ type: 'reference', referenceKey: 'upload:source' }, { type: 'text', text: ' ocean' }],
    reference_manifest: [{ referenceKey: 'upload:source', kind: 'upload' }], requested_duration_sec: 30,
    output_config: { format: 'mp3', sampleRate: 44100, speechRate: 0, loudness: 0, pitch: 0 } }
  rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    events.push(name)
    if (name === 'claim_audio_scene_generation') {
      if (row.status !== 'queued') return { data: false, error: null }
      Object.assign(row, { status: 'generating', workflow_run_id: args.p_workflow_run_id })
    } else if (name === 'refund_audio_scene_credits') {
      if (row.status !== 'failed' || row.credits_refunded) return { data: false, error: null }
      row.credits_refunded = true
      refundsApplied += 1
    } else {
      if (row.status !== 'generating' || row.workflow_run_id !== args.p_workflow_run_id) return { data: false, error: null }
      row.status = name === 'complete_audio_scene_generation' ? 'completed' : name === 'fail_audio_scene_generation' ? 'failed' : 'indeterminate'
    }
    return { data: true, error: null }
  })
  authorize = vi.fn(async () => { events.push('authorize'); return { data: { user: { id: owner } }, error: null } })
  sign = vi.fn(async () => { events.push('sign'); return { data: { signedUrl: 'https://private.example/input' }, error: null } })
  upload = vi.fn(async () => { events.push('upload'); return { error: null } })
  remove = vi.fn(async () => { events.push('cleanup'); return { error: null } })
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: async () => ({ data: { ...row }, error: null }) }
  mocks.service.mockResolvedValue({ rpc, from: () => query, auth: { admin: { getUserById: authorize } }, storage: { from: () => ({ createSignedUrl: sign, upload, remove }) } })
  mocks.provider.mockReset().mockImplementation(async () => { events.push('provider'); return { audio: Buffer.from('ID3valid'), mimeType: 'audio/mpeg', durationSeconds: 31, originalDurationSeconds: 30 } })
})
describe('durable Sound Scene execution', () => {
  it('settles an already failed unrefunded generation without claiming or signing again', async () => {
    row.status = 'failed'
    expect(await run()).toEqual({ status: 'failed', generationId: id, refunded: true })
    expect(events).toEqual(['refund_audio_scene_credits'])
    expect(mocks.provider).not.toHaveBeenCalled()
    expect(sign).not.toHaveBeenCalled()
  })
  it('recovers a lost failure acknowledgement through the workflow catch without replaying the provider', async () => {
    mocks.provider.mockRejectedValue(new SeedAudioError('rejected', 'provider_rejected', 'definite', false))
    const original = rpc.getMockImplementation()!
    rpc.mockImplementation(async (name, args) => {
      const result = await original(name, args)
      return name === 'fail_audio_scene_generation' ? { data: null, error: { message: 'lost failure acknowledgement' } } : result
    })
    await expect(run()).rejects.toThrow('Sound Scene state could not be saved')
    expect(row.status).toBe('failed')
    expect(await markAudioSceneIndeterminate({ generationId: id, workflowRunId: 'original' })).toEqual({ status: 'failed', generationId: id, refunded: true })
    expect(mocks.provider).toHaveBeenCalledTimes(1)
    expect(sign).toHaveBeenCalledTimes(1)
  })
  it('exposes transient refund failure for retry while retaining the definitive failed state', async () => {
    mocks.provider.mockRejectedValue(new SeedAudioError('rejected', 'provider_rejected', 'definite', false))
    const original = rpc.getMockImplementation()!
    let rejectRefund = true
    rpc.mockImplementation(async (name, args) => {
      if (name === 'refund_audio_scene_credits' && rejectRefund) {
        rejectRefund = false
        return { data: null, error: { message: 'private database error' } }
      }
      return original(name, args)
    })
    await expect(run()).rejects.toThrow('Sound Scene refund settlement requires retry')
    expect(row).toMatchObject({ status: 'failed', credits_refunded: false })
    expect(await run('recovery')).toEqual({ status: 'failed', generationId: id, refunded: true })
    expect(mocks.provider).toHaveBeenCalledTimes(1)
    expect(sign).toHaveBeenCalledTimes(1)
  })
  it('settles racing terminal retries once and acknowledges an already refunded result', async () => {
    row.status = 'failed'
    const results = await Promise.all([settleFailedAudioSceneGeneration(id), settleFailedAudioSceneGeneration(id)])
    expect(results).toEqual([{ status: 'failed', generationId: id, refunded: true }, { status: 'failed', generationId: id, refunded: true }])
    expect(row.credits_refunded).toBe(true)
    expect(await settleFailedAudioSceneGeneration(id)).toEqual({ status: 'failed', generationId: id, refunded: true })
    expect(refundsApplied).toBe(1)
    expect(mocks.provider).not.toHaveBeenCalled()
    expect(sign).not.toHaveBeenCalled()
  })
  it.each(['queued', 'generating', 'indeterminate', 'completed'])('never refunds %s through terminal settlement', async status => {
    row.status = status
    await settleFailedAudioSceneGeneration(id)
    expect(rpc).not.toHaveBeenCalled()
    expect(mocks.provider).not.toHaveBeenCalled()
    expect(sign).not.toHaveBeenCalled()
  })
  it('claims before signing, uploads before completion, then cleans only inputs', async () => {
    expect(await run()).toEqual({ status: 'completed', generationId: id })
    expect(events.indexOf('claim_audio_scene_generation')).toBeLessThan(events.indexOf('sign'))
    expect(events.indexOf('sign')).toBeLessThan(events.indexOf('provider'))
    expect(events.indexOf('upload')).toBeLessThan(events.indexOf('complete_audio_scene_generation'))
    expect(events.indexOf('complete_audio_scene_generation')).toBeLessThan(events.indexOf('cleanup'))
    expect(sign).toHaveBeenCalledWith(`${owner}/generations/${id}/inputs/0.mp3`, 300)
    expect(mocks.provider).toHaveBeenCalledWith(expect.objectContaining({ requestId: id, references: [{ token: '@Audio1', kind: 'audio', signedUrl: 'https://private.example/input' }] }))
    expect(rpc).toHaveBeenCalledWith('complete_audio_scene_generation', expect.objectContaining({ p_output_path: `${owner}/generations/${id}/output.mp3`, p_output_duration_sec: 31, p_original_duration_sec: 30, p_output_byte_size: 8 }))
    expect(remove).toHaveBeenCalledWith([`${owner}/generations/${id}/inputs/0.mp3`])
  })
  it('allows only one provider call when original, recovery and same-run delivery race', async () => {
    const results = await Promise.all([run(), run('recovery'), run()])
    expect(results.map(x => x.status).sort()).toEqual(['completed', 'duplicate', 'duplicate'])
    expect(mocks.provider).toHaveBeenCalledTimes(1)
    expect(sign).toHaveBeenCalledTimes(1)
  })
  it.each(['definite', 'storage'] as const)('fails before a single refund for %s failure', async kind => {
    if (kind === 'definite') mocks.provider.mockRejectedValue(new SeedAudioError('private', 'provider_rejected', 'definite', false))
    else upload.mockResolvedValue({ error: { message: 'private path' } })
    expect(await run()).toEqual({ status: 'failed', generationId: id, refunded: true })
    expect(await run('recovery')).toEqual({ status: 'failed', generationId: id, refunded: true })
    expect(events.indexOf('fail_audio_scene_generation')).toBeLessThan(events.indexOf('refund_audio_scene_credits'))
    expect(events.filter(x => x === 'refund_audio_scene_credits')).toHaveLength(1)
    expect(remove).toHaveBeenCalledTimes(1)
  })
  it.each([new SeedAudioError('private', 'provider_timeout', 'indeterminate', false), new Error('unknown acceptance')])('holds the charge and snapshots on ambiguous provider errors', async error => {
    mocks.provider.mockRejectedValue(error)
    expect(await run()).toEqual({ status: 'indeterminate', generationId: id })
    expect(await run('recovery')).toEqual({ status: 'duplicate', generationId: id })
    expect(mocks.provider).toHaveBeenCalledTimes(1)
    expect(events).not.toContain('refund_audio_scene_credits')
    expect(remove).not.toHaveBeenCalled()
  })
  it('does not refund or delete an uploaded output if completion persistence is uncertain', async () => {
    const original = rpc.getMockImplementation()!
    rpc.mockImplementation((name, args) => name === 'complete_audio_scene_generation' ? Promise.resolve({ data: null, error: { message: 'lost commit response' } }) : original(name, args))
    expect(await run()).toEqual({ status: 'indeterminate', generationId: id })
    expect(remove).not.toHaveBeenCalled()
    expect(events).not.toContain('refund_audio_scene_credits')
  })
  it('refuses a deleted or banned human owner before claim, signing or provider calls', async () => {
    authorize.mockResolvedValue({ data: { user: null }, error: null })
    await expect(run()).rejects.toThrow('Sound Scene owner is unavailable')
    expect(rpc).not.toHaveBeenCalled()
    expect(mocks.provider).not.toHaveBeenCalled()
  })
  it('treats invalid output as uncertain and never uploads it', async () => {
    mocks.provider.mockResolvedValue({ audio: Buffer.from('not audio'), mimeType: 'audio/mpeg', durationSeconds: 30, originalDurationSeconds: 30 })
    expect(await run()).toEqual({ status: 'indeterminate', generationId: id })
    expect(upload).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
  })
  it('does not turn a cleanup error into a failed generation or refund', async () => {
    remove.mockRejectedValue(new Error('storage unavailable'))
    expect(await run()).toEqual({ status: 'completed', generationId: id })
    expect(events).not.toContain('refund_audio_scene_credits')
  })
  it('reconstructs an image snapshot from its verified extension', async () => {
    row.source_mode = 'image'
    row.prompt_parts = [{ type: 'text', text: 'ocean' }]
    row.reference_manifest = [{ kind: 'image', extension: 'webp' }]
    expect(await run()).toEqual({ status: 'completed', generationId: id })
    expect(sign).toHaveBeenCalledWith(`${owner}/generations/${id}/inputs/image.webp`, 300)
    expect(mocks.provider).toHaveBeenCalledWith(expect.objectContaining({ references: [{ token: '@Audio1', kind: 'image', signedUrl: 'https://private.example/input' }] }))
  })
  it('rejects a banned owner before any paid provider work', async () => {
    authorize.mockResolvedValue({ data: { user: { id: owner, banned_until: '2999-01-01T00:00:00Z' } }, error: null })
    await expect(run()).rejects.toThrow('Sound Scene owner is unavailable')
    expect(mocks.provider).not.toHaveBeenCalled()
    expect(sign).not.toHaveBeenCalled()
  })
  it('settles a definitively rejected input signature before any provider request', async () => {
    sign.mockResolvedValue({ data: null, error: { message: 'private snapshot' } })
    expect(await run()).toEqual({ status: 'failed', generationId: id, refunded: true })
    expect(mocks.provider).not.toHaveBeenCalled()
  })
  it('preserves a database-completed result after its acknowledgement was lost', async () => {
    const original = rpc.getMockImplementation()!
    rpc.mockImplementation(async (name, args) => {
      const result = await original(name, args)
      return name === 'complete_audio_scene_generation' ? { data: null, error: { message: 'lost acknowledgement' } } : result
    })
    expect(await run()).toEqual({ status: 'completed', generationId: id })
    expect(events).not.toContain('refund_audio_scene_credits')
    expect(mocks.provider).toHaveBeenCalledTimes(1)
  })
})
