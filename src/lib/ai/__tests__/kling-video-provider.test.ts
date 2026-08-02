/**
 * Kling provider client tests (ENG-205 U4).
 *
 * Pins the three endpoint shapes (text-to-video takes a top-level prompt, the others take
 * contents[]), the multi_shot:false invariant, the audio enum, inline negatives, the
 * 200-with-nonzero-code failure mode, and the async over-limit classification.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  buildKlingRequest,
  classifyKlingFailure,
  computeKlingReconcileRefund,
  klingSubmitOptionsFromStored,
  parseKlingTask,
  submitKlingJob,
  pollKlingJob,
  pollKlingJobs,
  KlingApiError,
  KLING_OVER_LIMIT_MESSAGE,
  type KlingSubmitOptions,
} from '@/lib/ai/kling-video-provider'

const baseOptions: KlingSubmitOptions = {
  duration: 5,
  resolution: '720p',
  aspectRatio: '16:9',
  generateAudio: false,
}

describe('buildKlingRequest — endpoint shapes (KTD6)', () => {
  it('routes text-to-video to a top-level prompt with NO contents key', () => {
    const { path, body } = buildKlingRequest('kling-3.0', 'a quiet street', baseOptions)
    expect(path).toBe('/text-to-video/kling-3.0')
    expect(body.prompt).toBe('a quiet street')
    expect(body).not.toHaveProperty('contents')
  })

  it('routes a first-frame submission to image-to-video with contents[] and no top-level prompt', () => {
    const { path, body } = buildKlingRequest('kling-3.0', 'a quiet street', {
      ...baseOptions,
      firstFrameUrl: 'https://example.test/frame.png',
    })
    expect(path).toBe('/image-to-video/kling-3.0')
    expect(body).not.toHaveProperty('prompt')
    expect(body.contents).toEqual([
      { type: 'prompt', text: 'a quiet street' },
      { type: 'first_frame', url: 'https://example.test/frame.png' },
    ])
  })

  it('routes omni to /omni-video/kling-3.0-omni with contents[] even for a bare prompt', () => {
    const { path, body } = buildKlingRequest('kling-3.0-omni', 'a quiet street', baseOptions)
    expect(path).toBe('/omni-video/kling-3.0-omni')
    expect(body).not.toHaveProperty('prompt')
    expect(body.contents).toEqual([{ type: 'prompt', text: 'a quiet street' }])
  })

  it('carries omni refer_image entries after the prompt, capped at 7', () => {
    const urls = Array.from({ length: 7 }, (_, i) => `https://example.test/ref${i}.png`)
    const { body } = buildKlingRequest('kling-3.0-omni', 'styled scene', {
      ...baseOptions,
      referenceImageUrls: urls,
    })
    const contents = body.contents as Array<{ type: string; url?: string }>
    expect(contents[0]).toEqual({ type: 'prompt', text: 'styled scene' })
    expect(contents.filter(c => c.type === 'refer_image')).toHaveLength(7)

    expect(() =>
      buildKlingRequest('kling-3.0-omni', 'styled scene', {
        ...baseOptions,
        referenceImageUrls: [...urls, 'https://example.test/ref8.png'],
      })
    ).toThrow(/at most 7/)
  })

  it('rejects reference images on non-omni models', () => {
    expect(() =>
      buildKlingRequest('kling-3.0', 'x', { ...baseOptions, referenceImageUrls: ['https://example.test/r.png'] })
    ).toThrow(/only supported on Kling 3.0 Omni/)
  })

  it('rejects last-frame-only and turbo first+last', () => {
    expect(() =>
      buildKlingRequest('kling-3.0', 'x', { ...baseOptions, lastFrameUrl: 'https://example.test/l.png' })
    ).toThrow(/last frame requires a first frame/)
    expect(() =>
      buildKlingRequest('kling-3.0-turbo', 'x', {
        ...baseOptions,
        firstFrameUrl: 'https://example.test/f.png',
        lastFrameUrl: 'https://example.test/l.png',
      })
    ).toThrow(/Turbo does not support/)
  })
})

describe('buildKlingRequest — settings invariants', () => {
  it('sends settings.multi_shot:false on every 3.0/Omni shape, even with no caller settings (R17)', () => {
    const t2v = buildKlingRequest('kling-3.0', 'x', baseOptions)
    const i2v = buildKlingRequest('kling-3.0', 'x', { ...baseOptions, firstFrameUrl: 'https://e.test/f.png' })
    const omni = buildKlingRequest('kling-3.0-omni', 'x', baseOptions)
    for (const { body } of [t2v, i2v, omni]) {
      expect((body.settings as Record<string, unknown>).multi_shot).toBe(false)
    }
  })

  it('omits settings.audio AND settings.multi_shot for Turbo — its schema has neither field', () => {
    // Turbo's rate card has one row ("With Native Audio") and its request schema carries no
    // audio or multi_shot keys; sending unknown keys risks a 1201 invalid-parameters.
    const turbo = buildKlingRequest('kling-3.0-turbo', 'x', { ...baseOptions, generateAudio: true })
    const settings = turbo.body.settings as Record<string, unknown>
    expect(settings).not.toHaveProperty('audio')
    expect(settings).not.toHaveProperty('multi_shot')
    expect(settings).toMatchObject({ resolution: '720p', duration: 5 })
  })

  it("maps audio off → 'off' and on → 'native' (R3/R18)", () => {
    const off = buildKlingRequest('kling-3.0', 'x', baseOptions)
    const on = buildKlingRequest('kling-3.0', 'x', { ...baseOptions, generateAudio: true })
    expect((off.body.settings as Record<string, unknown>).audio).toBe('off')
    expect((on.body.settings as Record<string, unknown>).audio).toBe('native')
  })

  it('sends aspect_ratio only when there is no first frame (i2v derives it from the frame)', () => {
    const t2v = buildKlingRequest('kling-3.0', 'x', baseOptions)
    expect((t2v.body.settings as Record<string, unknown>).aspect_ratio).toBe('16:9')
    const i2v = buildKlingRequest('kling-3.0', 'x', { ...baseOptions, firstFrameUrl: 'https://e.test/f.png' })
    expect(i2v.body.settings as Record<string, unknown>).not.toHaveProperty('aspect_ratio')
  })

  it('folds negatives inline and emits no negative_prompt key anywhere (R15)', () => {
    const { body } = buildKlingRequest('kling-3.0', 'a market scene', baseOptions, 'no text, no logos')
    const prompt = body.prompt as string
    expect(prompt).toContain('a market scene')
    expect(prompt.toLowerCase()).toContain('avoid')
    expect(prompt).toContain('no text, no logos')
    expect(JSON.stringify(body)).not.toContain('negative_prompt')
  })

  it('throws rather than submit a prompt past the 3072 hard cap', () => {
    expect(() => buildKlingRequest('kling-3.0', 'x'.repeat(3100), baseOptions)).toThrow(/hard cap/)
  })

  it('carries callback_url and external_task_id when provided (R19)', () => {
    const { body } = buildKlingRequest('kling-3.0', 'x', {
      ...baseOptions,
      callbackUrl: 'https://ours.test/api/webhook/kling-video?token=t',
      externalTaskId: 'row-123',
    })
    expect(body.options).toEqual({
      callback_url: 'https://ours.test/api/webhook/kling-video?token=t',
      external_task_id: 'row-123',
    })
  })
})

describe('buildKlingRequest — Motion Control', () => {
  const mcOptions: KlingSubmitOptions = {
    ...baseOptions,
    motionControl: true,
    motionVideoUrl: 'https://ours.test/uploads/motion.mp4',
    motionImageUrl: 'https://ours.test/uploads/character.png',
    characterOrientation: 'video',
    generateAudio: true,
  }

  it('routes to /motion-control with [prompt, image, video] contents', () => {
    const { path, body } = buildKlingRequest('kling-3.0', 'wearing a gray shirt', mcOptions)
    expect(path).toBe('/motion-control/kling-3.0')
    expect(body.contents).toEqual([
      { type: 'prompt', text: 'wearing a gray shirt' },
      { type: 'image', url: 'https://ours.test/uploads/character.png' },
      { type: 'video', url: 'https://ours.test/uploads/motion.mp4' },
    ])
  })

  it("uses the 'original'/'off' audio enum — never 'native' (R18) — and required character_orientation", () => {
    const on = buildKlingRequest('kling-3.0', 'x', mcOptions)
    const off = buildKlingRequest('kling-3.0', 'x', { ...mcOptions, generateAudio: false })
    expect((on.body.settings as Record<string, unknown>).audio).toBe('original')
    expect((off.body.settings as Record<string, unknown>).audio).toBe('off')
    expect((on.body.settings as Record<string, unknown>).character_orientation).toBe('video')
  })

  it('sends NO multi_shot, NO duration, NO aspect_ratio — the endpoint has none of them', () => {
    const { body } = buildKlingRequest('kling-3.0', 'x', mcOptions)
    const settings = body.settings as Record<string, unknown>
    expect(settings).not.toHaveProperty('multi_shot')
    expect(settings).not.toHaveProperty('duration')
    expect(settings).not.toHaveProperty('aspect_ratio')
    expect(settings).toMatchObject({ resolution: '720p' })
  })

  it('requires both inputs and the orientation, and rejects frames/refs', () => {
    expect(() => buildKlingRequest('kling-3.0', 'x', { ...mcOptions, motionVideoUrl: undefined })).toThrow(/requires a motion reference video/)
    expect(() => buildKlingRequest('kling-3.0', 'x', { ...mcOptions, motionImageUrl: undefined })).toThrow(/requires a motion reference video/)
    expect(() => buildKlingRequest('kling-3.0', 'x', { ...mcOptions, characterOrientation: undefined })).toThrow(/character_orientation/)
    expect(() => buildKlingRequest('kling-3.0', 'x', { ...mcOptions, firstFrameUrl: 'https://e.test/f.png' })).toThrow(/does not accept frames/)
  })
})

describe('computeKlingReconcileRefund — cap-then-refund (Motion Control billing)', () => {
  const at720p = (sec: number) => sec * 1
  const at1080p = (sec: number) => sec * 2

  it('refunds down to the observed output, rounding to the nearest whole second like Kling', () => {
    // 30s cap held at 720p; model extracted 8.4s of usable motion → billed 8
    expect(computeKlingReconcileRefund(30, 8.4, at720p)).toEqual({ refund: 22, reconciledCost: 8 })
    // 1080p: 30s cap = 60 credits held, 10s output → 20 kept, 40 back
    expect(computeKlingReconcileRefund(60, 10, at1080p)).toEqual({ refund: 40, reconciledCost: 20 })
  })

  it('is a no-op for ordinary Kling outputs where request ≈ output', () => {
    expect(computeKlingReconcileRefund(5, 5.041, at720p)).toEqual({ refund: 0, reconciledCost: 5 })
  })

  it('never refunds on unknown, zero, or over-length outputs', () => {
    expect(computeKlingReconcileRefund(30, undefined, at720p).refund).toBe(0)
    expect(computeKlingReconcileRefund(30, 0, at720p).refund).toBe(0)
    expect(computeKlingReconcileRefund(30, 31.2, at720p).refund).toBe(0) // clamped to billed
  })

  it('floors sub-second outputs at 1 billed second', () => {
    expect(computeKlingReconcileRefund(30, 0.4, at720p)).toEqual({ refund: 29, reconciledCost: 1 })
  })
})

describe('klingSubmitOptionsFromStored — the DB→client shape mapper', () => {
  it("maps stored `ratio` to `aspectRatio` — the live 1201 regression", () => {
    // The POST dispatch used to spread stored options raw, so aspectRatio arrived
    // undefined: silently rendered 16:9 on a 9:16 t2v request, and 1201-failed Omni
    // ("Aspect ratio must be specified") when only reference images were attached.
    const opts = klingSubmitOptionsFromStored({ ratio: '9:16', duration: 8, resolution: '720p', generateAudio: false })
    expect(opts.aspectRatio).toBe('9:16')

    const { body } = buildKlingRequest('kling-3.0', 'a street', opts)
    expect((body.settings as Record<string, unknown>).aspect_ratio).toBe('9:16')
  })

  it('produces an Omni refs-only submission that carries aspect_ratio (the failed case)', () => {
    const opts = klingSubmitOptionsFromStored({
      ratio: '16:9', duration: 8, resolution: '720p', generateAudio: true,
      referenceImageUrls: ['https://ours.test/uploads/ref.jpg'],
    })
    const { path, body } = buildKlingRequest('kling-3.0-omni', 'three young men', opts)
    expect(path).toBe('/omni-video/kling-3.0-omni')
    expect((body.settings as Record<string, unknown>).aspect_ratio).toBe('16:9')
    expect((body.contents as Array<{ type: string }>).some(c => c.type === 'refer_image')).toBe(true)
  })

  it('carries Motion Control fields and extras through', () => {
    const opts = klingSubmitOptionsFromStored(
      { ratio: '16:9', duration: 30, resolution: '720p', generateAudio: true, motionControl: true, motionVideoUrl: 'https://o.test/v.mp4', motionImageUrl: 'https://o.test/i.png', characterOrientation: 'video' },
      { externalTaskId: 'row-9', callbackUrl: 'https://ours.test/cb?token=t' }
    )
    expect(opts).toMatchObject({ motionControl: true, characterOrientation: 'video', externalTaskId: 'row-9', callbackUrl: 'https://ours.test/cb?token=t' })
  })

  it('defaults sanely on empty stored options', () => {
    expect(klingSubmitOptionsFromStored({})).toMatchObject({ duration: 5, resolution: '720p', aspectRatio: '16:9', generateAudio: false })
  })
})

describe('classifyKlingFailure', () => {
  it('classifies the async over-limit message as retryable, never a generation failure (R9/KTD2)', () => {
    expect(classifyKlingFailure({ message: KLING_OVER_LIMIT_MESSAGE })).toBe('retryable')
    expect(classifyKlingFailure({ message: `task failed: ${KLING_OVER_LIMIT_MESSAGE}` })).toBe('retryable')
  })

  it('classifies rate/concurrency codes and 5xxx as retryable', () => {
    for (const serviceCode of [1302, 1303, 5000, 5001, 5002]) {
      expect(classifyKlingFailure({ serviceCode })).toBe('retryable')
    }
    expect(classifyKlingFailure({ httpStatus: 429 })).toBe('retryable')
    expect(classifyKlingFailure({ httpStatus: 503 })).toBe('retryable')
  })

  it('classifies content-policy codes as moderation', () => {
    expect(classifyKlingFailure({ serviceCode: 1300 })).toBe('moderation')
    expect(classifyKlingFailure({ serviceCode: 1301 })).toBe('moderation')
  })

  it('classifies code-less policy messages as moderation — the async moderation path', () => {
    expect(classifyKlingFailure({ message: 'triggering the content risk control of the platform' })).toBe('moderation')
    expect(classifyKlingFailure({ message: 'Triggered the content security policy' })).toBe('moderation')
    // ...without over-matching ordinary failures
    expect(classifyKlingFailure({ message: 'internal rendering error' })).toBe('config')
  })

  it('classifies auth, account, and parameter codes as config', () => {
    for (const serviceCode of [1000, 1002, 1004, 1100, 1102, 1103, 1200, 1201, 1203]) {
      expect(classifyKlingFailure({ serviceCode })).toBe('config')
    }
  })
})

describe('parseKlingTask', () => {
  it('maps submitted → pending and extracts the video output on success', () => {
    expect(parseKlingTask({ id: 't1', status: 'submitted' }).status).toBe('pending')
    const done = parseKlingTask({
      id: 't1',
      status: 'succeeded',
      outputs: [
        { type: 'image', url: 'https://cdn.test/thumb.png' },
        { type: 'video', url: 'https://v15-kling-fdl.klingai.com/out.mp4', duration: '5.041' },
      ],
      billing: [{ charge_type: 'unit', amount: '3', package_type: 'video' }],
    })
    expect(done.status).toBe('succeeded')
    expect(done.videoUrl).toBe('https://v15-kling-fdl.klingai.com/out.mp4')
    expect(done.durationSec).toBeCloseTo(5.041)
    expect(done.billing?.[0]?.amount).toBe('3')
  })

  it('classifies a failed task and tolerates absent billing (KTD8)', () => {
    const failed = parseKlingTask({ id: 't1', status: 'failed', message: KLING_OVER_LIMIT_MESSAGE })
    expect(failed.status).toBe('failed')
    expect(failed.failureClass).toBe('retryable')
    expect(failed.billing).toBeUndefined()

    // Async moderation is message-only — no service code arrives after submit, so the
    // classifier must recognise the policy phrasing or the COMMON moderation path (generated
    // content tripping policy) would show users a generic failure.
    const moderated = parseKlingTask({ id: 't2', status: 'failed', message: 'triggered the content security policy' })
    expect(moderated.failureClass).toBe('moderation')
    const riskControl = parseKlingTask({ id: 't3', status: 'failed', message: 'triggering the content risk control of the platform' })
    expect(riskControl.failureClass).toBe('moderation')
  })

  it('never surfaces a videoUrl for a non-succeeded task', () => {
    const s = parseKlingTask({ id: 't1', status: 'processing', outputs: [{ type: 'video', url: 'https://x.test/v.mp4' }] })
    expect(s.videoUrl).toBeUndefined()
  })
})

describe('submitKlingJob / pollKlingJob (fetch-mocked)', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('KLING_API_KEY', 'test-key-1234')
    fetchMock.mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  const jsonResponse = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

  it('returns the task id on HTTP 200 + code 0', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { code: 0, message: 'ok', data: { id: 'task-abc', status: 'submitted' } }))
    const id = await submitKlingJob('kling-3.0', 'a street', baseOptions)
    expect(id).toBe('task-abc')
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe('https://api-singapore.klingai.com/text-to-video/kling-3.0')
    expect((init as RequestInit).headers).toMatchObject({ Authorization: 'Bearer test-key-1234' })
  })

  it('treats HTTP 200 with a non-zero code as a failure, not a success', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { code: 1201, message: 'prompt cannot be empty' }))
    await expect(submitKlingJob('kling-3.0', 'a street', baseOptions)).rejects.toMatchObject({
      name: 'KlingApiError',
      serviceCode: 1201,
    })
    expect(fetchMock).toHaveBeenCalledTimes(1) // 1201 is config — no retry
  })

  it('retries 429/5xx and eventually surfaces the last error', async () => {
    fetchMock.mockResolvedValue(jsonResponse(429, { code: 1303, message: 'concurrency exceeds limit' }))
    await expect(submitKlingJob('kling-3.0', 'a street', baseOptions)).rejects.toBeInstanceOf(KlingApiError)
    expect(fetchMock.mock.calls.length).toBeGreaterThan(1) // retried
  }, 30_000)

  it('polls a batch in one request and keys results by task id', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, {
      code: 0,
      data: [
        { id: 'a', status: 'processing' },
        { id: 'b', status: 'succeeded', outputs: [{ type: 'video', url: 'https://v15-kling-fdl.klingai.com/b.mp4', duration: '5' }] },
      ],
    }))
    const states = await pollKlingJobs(['a', 'b'])
    expect(String(fetchMock.mock.calls[0][0])).toContain('/tasks?task_ids=a%2Cb')
    expect(states.get('a')?.status).toBe('processing')
    expect(states.get('b')?.videoUrl).toBe('https://v15-kling-fdl.klingai.com/b.mp4')
  })

  it('treats an id missing from a code-0 poll as still-processing, not failed', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { code: 0, data: [] }))
    const state = await pollKlingJob('ghost')
    expect(state.status).toBe('processing')
  })

  it('throws on a poll whose body code is non-zero', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { code: 1002, message: 'Authorization is invalid' }))
    await expect(pollKlingJob('a')).rejects.toMatchObject({ serviceCode: 1002 })
  })
})
