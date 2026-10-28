/**
 * SSRF allowlist tests — added with the Kling entries (ENG-205 U5).
 *
 * Kling's entries are suffixes, not pinned hostnames: live completions serve from a numbered
 * pool (v15-kling-fdl.klingai.com observed) that appears in none of Kling's doc examples, so a
 * literal entry would have shipped a silent failure. These tests pin the pool coverage AND the
 * boundary — suffix matching must not decay into substring matching.
 */
import { afterEach, describe, it, expect, vi } from 'vitest'
import {
  byteplusFailureMessage,
  classifySeedance25InputTier,
  isAllowedVideoUrl,
  listSeedanceTasks,
  seedance2OptionsFromStored,
  seedance25DraftFinalRequest,
  cancelQueuedSeedanceJob,
  parseSeedanceDurationSec,
  pollSeedanceJob,
  submitSeedance2Job,
  submitSeedance25DraftFinal,
  withSeedanceRuntimeOptions,
  type Seedance2Options,
  type Seedance2Reference,
} from '@/lib/ai/ai-video-providers'
import { AI_VIDEO_MODELS, resolveStrictFrameRatio } from '@/lib/ai/ai-video-models'
import { SEEDANCE_EDIT_REFUSAL_MESSAGE } from '@/lib/power-studio/video-extend'
import { SubmitOutcomeUnknownError } from '@/lib/ai/submit-indeterminate'

const seedanceReference = (role: Seedance2Reference['role']): Seedance2Reference => ({
  type: role === 'reference_video' ? 'video' : role === 'reference_audio' ? 'audio' : 'image',
  url: `https://example.test/${role}`,
  role,
})

const seedanceOptions = (
  references: Seedance2Reference[],
  ratio: string
): Seedance2Options => ({
  ratio,
  duration: 5,
  resolution: '720p',
  generate_audio: true,
  watermark: false,
  references,
})

// mockImplementation, NOT mockResolvedValue: submitSeedance2Job retries on 429/5xx, and a single
// shared Response instance has a body that can only be read once — the second call would fail
// with "Body is unusable" and read as a provider bug rather than a mock defect.
function mockSuccessfulSeedanceSubmission() {
  const fetchMock = vi.fn().mockImplementation(() => new Response(
    JSON.stringify({ id: 'task-123' }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  ))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function submittedRatio(fetchMock: ReturnType<typeof vi.fn>): string {
  const init = fetchMock.mock.calls[0]?.[1] as RequestInit
  return JSON.parse(String(init.body)).ratio
}

// The provider model ids are read from the registry, never retyped. A hardcoded
// 'dreamina-seedance-2-5-<date>' here would keep passing after BytePlus reissues the model and
// the registry is updated — exactly the drift that would silently un-fix ENG-356.
const SEEDANCE_2_5_MODEL_ID = AI_VIDEO_MODELS['seedance-2-5'].modelId
const SEEDANCE_2_0_MODEL_ID = AI_VIDEO_MODELS['seedance-2-0'].modelId

async function submitAndGetRatio(
  references: Seedance2Reference[],
  requestedRatio: string,
  modelId: string = SEEDANCE_2_5_MODEL_ID
): Promise<string> {
  const fetchMock = mockSuccessfulSeedanceSubmission()

  await submitSeedance2Job(
    modelId,
    'Animate these references',
    seedanceOptions(references, requestedRatio),
    'test-api-key'
  )

  return submittedRatio(fetchMock)
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Seedance strict-frame aspect ratio', () => {
  it.each(['first_frame', 'last_frame'] as const)(
    'submits adaptive ratio when a strict %s constraint is present',
    async role => {
      expect(await submitAndGetRatio([seedanceReference(role)], '9:16')).toBe('adaptive')
    }
  )

  it('submits adaptive ratio for first-and-last-frame generation', async () => {
    expect(await submitAndGetRatio([
      seedanceReference('first_frame'),
      seedanceReference('last_frame'),
    ], '9:16')).toBe('adaptive')
  })

  it('is idempotent — an already-adaptive request is unchanged', async () => {
    // The API route applies the same resolver before persisting, so the provider client sees a
    // pre-normalized value on every UI submit. Applying it twice must be a no-op.
    expect(await submitAndGetRatio([seedanceReference('first_frame')], 'adaptive')).toBe('adaptive')
  })

  it('preserves an explicit ratio for multimodal reference generation', async () => {
    expect(await submitAndGetRatio([
      seedanceReference('reference_image'),
      seedanceReference('reference_video'),
    ], '9:16')).toBe('9:16')
  })

  it('preserves an explicit ratio for text-to-video with no references', async () => {
    expect(await submitAndGetRatio([], '16:9')).toBe('16:9')
  })

  it('does not apply the Seedance 2.5 constraint to Seedance 2.0', async () => {
    expect(await submitAndGetRatio(
      [seedanceReference('first_frame')],
      '9:16',
      SEEDANCE_2_0_MODEL_ID
    )).toBe('9:16')
  })

  it('reads the constrained model id from the registry, not a literal', () => {
    // Guards the drift this indirection exists to prevent: if the registry entry is reissued
    // and the resolver stops recognising it, this fails instead of silently passing.
    expect(resolveStrictFrameRatio(SEEDANCE_2_5_MODEL_ID, '9:16', [seedanceReference('first_frame')])).toBe('adaptive')
    expect(resolveStrictFrameRatio('seedance-2-5', '9:16', [seedanceReference('first_frame')])).toBe('adaptive')
    expect(resolveStrictFrameRatio('dreamina-seedance-2-5-000000', '9:16', [seedanceReference('first_frame')])).toBe('9:16')
  })
})

describe('Seedance 2.5 input tier classification', () => {
  it('uses the with-video tier only for an accepted reference video', () => {
    expect(classifySeedance25InputTier([])).toBe('without-reference-video')
    expect(classifySeedance25InputTier([
      { type: 'image', role: 'reference_image', url: 'https://example.test/image.png' },
    ])).toBe('without-reference-video')
    expect(classifySeedance25InputTier([
      { type: 'video', role: 'reference_video', url: 'https://example.test/video.mp4' },
    ])).toBe('with-reference-video')
  })

  it('ignores client duration metadata when choosing the tier', () => {
    expect(classifySeedance25InputTier([
      {
        type: 'video',
        role: 'reference_video',
        url: 'https://example.test/video.mp4',
        durationSec: 2,
      },
    ])).toBe('with-reference-video')
  })
})

describe('seedance2OptionsFromStored', () => {
  it('rebuilds Seedance2Options from persisted JSON without asserting Record overlap', () => {
    expect(seedance2OptionsFromStored({
      ratio: '9:16',
      duration: -1,
      resolution: '1080p',
      generate_audio: false,
      watermark: false,
      references: [
        { type: 'image', role: 'reference_image', url: 'https://example.test/ref.png' },
        { url: 'https://example.test/dropped.png', role: 'first_frame' },
      ],
      safetyIdentifier: 'must-not-copy',
    })).toEqual({
      ratio: '9:16',
      duration: -1,
      resolution: '1080p',
      generate_audio: false,
      watermark: false,
      references: [{ type: 'image', role: 'reference_image', url: 'https://example.test/ref.png' }],
    })
  })

  it('builds required fields from incomplete stored options instead of casting', () => {
    expect(seedance2OptionsFromStored({ duration: 8 })).toEqual({
      ratio: 'adaptive',
      duration: 8,
      resolution: '720p',
      generate_audio: true,
      watermark: false,
    })
  })

  it('keeps a stored extend task so a replay still tells BytePlus to extend', () => {
    expect(seedance2OptionsFromStored({ omni_reference_task_type: 'extend', ratio: 'adaptive' })).toMatchObject({
      omniReferenceTaskType: 'extend',
      ratio: 'adaptive',
    })
  })
})

describe('Seedance edit (ENG-1155)', () => {
  it('keeps a stored edit, opens the prompt with it, and flags it for BytePlus', async () => {
    const stored = seedance2OptionsFromStored({ omni_reference_task_type: 'edit', ratio: 'adaptive', duration: -1 })
    expect(stored).toMatchObject({ omniReferenceTaskType: 'edit', duration: -1, ratio: 'adaptive' })
    const fetchMock = mockSuccessfulSeedanceSubmission()
    await submitSeedance2Job(
      SEEDANCE_2_5_MODEL_ID,
      'swap the background',
      { ...stored, ratio: '9:16', references: [seedanceReference('reference_video')] },
      'test-api-key',
    )
    const body = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body))
    expect(body.content.at(-1)).toEqual({ type: 'text', text: 'Edit @Video 1: swap the background' })
    expect(body).toMatchObject({ duration: -1, ratio: 'adaptive', omni_reference_task_type: 'edit' })
  })

  it('stores BytePlus\'s long edit refusal as one sentence under 200 characters', () => {
    const raw = 'The parameter `duration` specified in the request is not valid. Seedance identified your task as video editing based on your prompt. For this task type, the output ratio and duration follow the input video.'
    const stored = byteplusFailureMessage(raw)
    expect(stored).toBe(SEEDANCE_EDIT_REFUSAL_MESSAGE)
    expect(stored.length).toBeLessThanOrEqual(200)
    expect(byteplusFailureMessage('x'.repeat(300))).toHaveLength(200)
    expect(byteplusFailureMessage('Content blocked')).toBe('Content blocked')
  })
})

describe('Seedance submit with no answer (ENG-1335)', () => {
  const submit = () => submitSeedance2Job(
    SEEDANCE_2_5_MODEL_ID,
    'A street at night',
    seedanceOptions([], '16:9'),
    'test-api-key',
  )

  it('reports a timeout as an unknown outcome, waiting 60 s before giving up', async () => {
    const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })
    const fetchMock = vi.fn().mockRejectedValue(timeout)
    vi.stubGlobal('fetch', fetchMock)
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout')
    await expect(submit()).rejects.toBeInstanceOf(SubmitOutcomeUnknownError)
    expect(timeoutSpy).toHaveBeenCalledWith(60_000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    timeoutSpy.mockRestore()
  })

  it('reports a dropped connection as an unknown outcome', async () => {
    const reset = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('reset'), { code: 'ECONNRESET' }) })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(reset))
    await expect(submit()).rejects.toBeInstanceOf(SubmitOutcomeUnknownError)
  })

  it('reports a success with no task id as an unknown outcome', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Response('{}', { status: 200 })))
    await expect(submit()).rejects.toBeInstanceOf(SubmitOutcomeUnknownError)
  })

  it('keeps a refusal BytePlus returned as a definite failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Response('InvalidParameter', { status: 400 })))
    const err = await submit().catch(e => e)
    expect(err).not.toBeInstanceOf(SubmitOutcomeUnknownError)
    expect(String(err.message)).toContain('400')
  })

  it('keeps a connection that was never made as a definite failure', async () => {
    const refused = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }) })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(refused))
    await expect(submit()).rejects.not.toBeInstanceOf(SubmitOutcomeUnknownError)
  })
})

describe('listSeedanceTasks (ENG-1335)', () => {
  const page = (ids: Array<[string, number]>) => new Response(JSON.stringify({
    total: 999,
    items: ids.map(([id, createdAt]) => ({ id, model: 'm', status: 'running', created_at: createdAt, safety_identifier: 'abc' })),
  }), { status: 200 })

  it('reads newest first back to the window start and filters by model', async () => {
    const fetchMock = vi.fn().mockImplementation(() => page([['cgt-new', 2000], ['cgt-old', 900]]))
    vi.stubGlobal('fetch', fetchMock)
    const result = await listSeedanceTasks('key', 'dreamina-seedance-2-5-260628', 1_000_000)
    expect(result).toEqual({ complete: true, tasks: [{ id: 'cgt-new', model: 'm', status: 'running', createdAtMs: 2_000_000, safetyIdentifier: 'abc' }] })
    const url = new URL(String(fetchMock.mock.calls[0][0]))
    expect(url.searchParams.get('filter.model')).toBe('dreamina-seedance-2-5-260628')
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ headers: { Authorization: 'Bearer key' } })
    expect(fetchMock.mock.calls[0][1].method).toBeUndefined()
  })

  it('never reports a list it had to cut short as complete', async () => {
    const full = Array.from({ length: 100 }, (_, i) => [`cgt-${i}`, 5000] as [string, number])
    const fetchMock = vi.fn().mockImplementation(() => page(full))
    vi.stubGlobal('fetch', fetchMock)
    const result = await listSeedanceTasks('key', 'm', 1_000)
    expect(result.complete).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(5)
  })

  it('throws when BytePlus refuses the read', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Response('', { status: 503 })))
    await expect(listSeedanceTasks('key', 'm', 0)).rejects.toThrow('503')
  })
})

describe('withSeedanceRuntimeOptions', () => {
  it('adds callback and safety metadata only to the submit-time copy', () => {
    const stored: Seedance2Options = {
      ratio: '16:9', duration: 5, resolution: '720p', generate_audio: true, watermark: false,
    }

    expect(withSeedanceRuntimeOptions(stored, '123e4567-e89b-12d3-a456-426614174000', 'https://app.test/callback'))
      .toEqual({
        ...stored,
        safetyIdentifier: '123e4567e89b12d3a456426614174000',
        callbackUrl: 'https://app.test/callback',
      })
    expect(stored).not.toHaveProperty('safetyIdentifier')
    expect(stored).not.toHaveProperty('callbackUrl')
  })
})

describe('Seedance 2.5 draft final', () => {
  it('sends the preview task id and 1080p, and leaves the take locked', async () => {
    const fetchMock = mockSuccessfulSeedanceSubmission()
    await submitSeedance25DraftFinal(
      SEEDANCE_2_5_MODEL_ID,
      'cgt-preview-1',
      { callbackUrl: 'https://app.test/hook', safetyIdentifier: 'user-1' },
      'test-api-key',
    )
    const body = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body))
    expect(body).toEqual(seedance25DraftFinalRequest({
      modelId: SEEDANCE_2_5_MODEL_ID,
      draftTaskId: 'cgt-preview-1',
      callbackUrl: 'https://app.test/hook',
      safetyIdentifier: 'user-1',
    }))
    expect(body).toMatchObject({
      resolution: '1080p',
      watermark: false,
      output_format: 'mp4',
      content: [{ type: 'draft_task', draft_task: { id: 'cgt-preview-1' } }],
    })
    for (const forbidden of ['draft', 'duration', 'ratio', 'generate_audio', 'seed', 'text']) {
      expect(JSON.stringify(body)).not.toContain(`"${forbidden}"`)
    }
  })

  it('does not treat an owner-written draft flag as a preview', () => {
    expect(seedance2OptionsFromStored({ draft: true, resolution: '720p' })).not.toHaveProperty('draft')
  })
})

describe('isAllowedVideoUrl — Kling (ENG-205 U5)', () => {
  it('accepts the observed numbered-pool host and plausible siblings', () => {
    expect(isAllowedVideoUrl('https://v15-kling-fdl.klingai.com/bs2/upload/out.mp4')).toBe(true)
    expect(isAllowedVideoUrl('https://v16-kling-fdl.klingai.com/bs2/upload/out.mp4')).toBe(true)
    expect(isAllowedVideoUrl('https://p2-kling.klingai.com/sample.mp4')).toBe(true)
    expect(isAllowedVideoUrl('https://s15-kling.klingai.com/sample.mp4')).toBe(true)
  })

  it('accepts the second Kling-operated domain seen on input assets', () => {
    expect(isAllowedVideoUrl('https://v4-kling.kechuangai.com/sample.mp4')).toBe(true)
  })

  it('accepts FAL media pools used by migrated Kling results', () => {
    expect(isAllowedVideoUrl('https://v3b.fal.media/files/video.mp4')).toBe(true)
  })

  it('rejects lookalike hosts — suffix matching must not become substring matching', () => {
    expect(isAllowedVideoUrl('https://klingai.com.evil.test/out.mp4')).toBe(false)
    expect(isAllowedVideoUrl('https://notklingai.com/out.mp4')).toBe(false)
    expect(isAllowedVideoUrl('https://evil-klingai.com/out.mp4')).toBe(false)
    expect(isAllowedVideoUrl('https://kechuangai.com.evil.test/out.mp4')).toBe(false)
    expect(isAllowedVideoUrl('https://fal.media.evil.test/out.mp4')).toBe(false)
    expect(isAllowedVideoUrl('https://notfal.media.example/out.mp4')).toBe(false)
  })

  it('rejects garbage and non-URLs', () => {
    expect(isAllowedVideoUrl('not a url')).toBe(false)
    expect(isAllowedVideoUrl('')).toBe(false)
  })

  it('still accepts every pre-Kling provider host', () => {
    expect(isAllowedVideoUrl('https://sample.tos-ap-southeast-1.volces.com/video.mp4')).toBe(true)
    expect(isAllowedVideoUrl('https://ark-content-generation-ap-southeast-1.bytepluses.com/v.mp4')).toBe(true)
    expect(isAllowedVideoUrl('https://dashscope-463f.oss-accelerate.aliyuncs.com/v.mp4')).toBe(true)
    expect(isAllowedVideoUrl('https://files2.heygen.ai/v.mp4')).toBe(true)
    expect(isAllowedVideoUrl('https://generativelanguage.googleapis.com/v1beta/files/x:download')).toBe(true)
  })
})

describe('cancelQueuedSeedanceJob', () => {
  afterEach(() => {
    delete process.env.BYTEPLUS_API_KEY
  })

  it('deletes a queued task and leaves a running task alone', async () => {
    process.env.BYTEPLUS_API_KEY = 'test-key'
    const queued = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'submitted' }), { status: 200 }))
      .mockResolvedValueOnce(new Response('', { status: 200 }))
    vi.stubGlobal('fetch', queued)
    await expect(cancelQueuedSeedanceJob('task-1')).resolves.toBe('not_started')
    expect(queued.mock.calls[1][1]).toMatchObject({ method: 'DELETE' })

    const running = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ status: 'running' }),
      { status: 200 },
    ))
    vi.stubGlobal('fetch', running)
    await expect(cancelQueuedSeedanceJob('task-1')).resolves.toBe('running')
    expect(running).toHaveBeenCalledTimes(1)
    expect(running.mock.calls[0][1]?.method).toBeUndefined()
  })

  it('does not delete a finished task', async () => {
    process.env.BYTEPLUS_API_KEY = 'test-key'
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ status: 'succeeded', content: { video_url: 'https://example.com/v.mp4' } }),
      { status: 200 },
    ))
    vi.stubGlobal('fetch', fetchMock)
    await expect(cancelQueuedSeedanceJob('task-1')).resolves.toBe('finished')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('Seedance finished length (ENG-1730)', () => {
  afterEach(() => {
    delete process.env.BYTEPLUS_API_KEY
  })

  it('reads the top-level duration a finished task or callback reports', () => {
    expect(parseSeedanceDurationSec({ status: 'succeeded', duration: 9 })).toBe(9)
    expect(parseSeedanceDurationSec({ duration: 9.6 })).toBe(10)
    expect(parseSeedanceDurationSec({ duration: -1 })).toBeUndefined()
    expect(parseSeedanceDurationSec({ duration: '9' })).toBeUndefined()
    expect(parseSeedanceDurationSec(null)).toBeUndefined()
  })

  it('returns the length from the poll only once the task succeeded (production task cgt-20261027151214-4t2hn)', async () => {
    process.env.BYTEPLUS_API_KEY = 'test-key'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      status: 'succeeded', content: { video_url: 'https://example.com/v.mp4' }, duration: 9, usage: { total_tokens: 179740 },
    }), { status: 200 })))
    await expect(pollSeedanceJob('task-1')).resolves.toMatchObject({ status: 'succeeded', durationSec: 9 })

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: 'running', duration: -1 }), { status: 200 })))
    await expect(pollSeedanceJob('task-1')).resolves.toMatchObject({ status: 'running', durationSec: undefined })
  })
})
