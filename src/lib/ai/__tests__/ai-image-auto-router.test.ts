import { afterEach, describe, expect, it, vi } from 'vitest'

const visionDetailedMock = vi.fn()

vi.mock('@/lib/ai/openrouter', () => ({
  IMAGE_AUTO_ROUTER_MODEL: 'google/gemini-3.1-flash-lite',
  callOpenRouterVisionDetailed: (...args: unknown[]) => visionDetailedMock(...args),
}))

import { routeAutoImagePlan } from '@/lib/ai/ai-image-auto-router'

const availability = {
  seedream: true,
  'seedream-pro': true,
  'gpt-image-2': true,
  'gpt-image-2.5-flare': true,
  'gpt-image-2.5-sunburst': true,
  'nano-banana-flash': true,
  'nano-banana-pro': true,
}

const inputs = {
  prompt: 'A detailed square product poster',
  referenceImages: ['owned-reference-1'],
  imageCount: 1,
}

const thumbnails = ['data:image/webp;base64,dGh1bWJuYWls']

const completion = (content: string, model = 'google/gemini-3.1-flash-lite') => ({
  content,
  finishReason: 'stop',
  model,
  usage: { promptTokens: 20, completionTokens: 15, totalTokens: 35 },
})

afterEach(() => {
  visionDetailedMock.mockReset()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('routeAutoImagePlan', () => {
  it('uses the deterministic plan without calling OpenRouter when vendors are mocked (ENG-725)', async () => {
    vi.stubEnv('PREVIEW_FORCE_VENDOR_MOCK', 'true')

    const plan = await routeAutoImagePlan(inputs, availability, thumbnails)

    expect(visionDetailedMock).not.toHaveBeenCalled()
    expect(plan.source).not.toBe('ai')
  })

  it('sends only eligible candidates and returns a normalized AI plan', async () => {
    visionDetailedMock.mockResolvedValue(completion(JSON.stringify({
      intent: 'text_layout',
      aspectRatio: '9:16',
    })))

    const plan = await routeAutoImagePlan(inputs, {
      ...availability,
    }, thumbnails)

    expect(plan).toMatchObject({
      model: 'nano-banana-pro',
      aspectRatio: '9:16',
      quality: '',
      size: '9:16',
      reasonCode: 'text_rendering',
      source: 'ai',
    })
    expect(visionDetailedMock).toHaveBeenCalledTimes(1)
    const [systemPrompt, sentThumbnails, userText, options] = visionDetailedMock.mock.calls[0]
    expect(systemPrompt).not.toContain(inputs.prompt)
    expect(sentThumbnails).toEqual(thumbnails.map(url => ({ url })))
    expect(userText).toContain('text_layout')
    expect(userText).not.toContain('owned-reference-1')
    const routerContract = JSON.parse(userText)
    expect(routerContract.outputContract).toEqual({
      required: ['intent'],
      optional: ['aspectRatio', 'quality', 'size'],
      rule: 'Return one allowed intent and optional output preferences only. Do not return a model, rationale, instruction, or markdown.',
    })
    expect(routerContract.allowedIntents).toContain('text_layout')
    expect(options).toEqual({
      model: 'google/gemini-3.1-flash-lite',
      temperature: 0,
      maxTokens: 256,
      timeout: 8_000,
      maxRetries: 1,
      reasoning: { effort: 'low', exclude: true },
      responseFormat: { type: 'json_object' },
      tag: 'dashboard.image-auto-router',
    })
  })

  it('does not log the provider-controlled response model for an accepted plan', async () => {
    const logSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    visionDetailedMock.mockResolvedValue(completion(JSON.stringify({
      intent: 'new_image',
      aspectRatio: '1:1',
      quality: 'medium',
      size: '1:1',
      reasonCode: 'prompt_fidelity',
    }), 'PRIVATE_RESPONSE_MODEL_CANARY'))

    const plan = await routeAutoImagePlan(inputs, availability, thumbnails)

    expect(plan.source).toBe('ai')
    expect(logSpy).toHaveBeenCalledWith('[ai-image-auto-router]', {
      durationMs: expect.any(Number),
      outcome: 'accepted',
      source: 'ai',
      selectedModel: 'gpt-image-2.5-sunburst',
      promptTokens: 20,
      completionTokens: 15,
      totalTokens: 35,
    })
    const logged = logSpy.mock.calls.flat().map(value => JSON.stringify(value)).join(' ')
    expect(logged).not.toContain('PRIVATE_RESPONSE_MODEL_CANARY')
  })

  it.each([
    ['timeout', () => visionDetailedMock.mockRejectedValue(new Error('timeout'))],
    ['transport failure', () => visionDetailedMock.mockRejectedValue(new Error('network unavailable'))],
    ['malformed JSON', () => visionDetailedMock.mockResolvedValue(completion('{nope'))],
    ['ineligible model', () => visionDetailedMock.mockResolvedValue(completion(JSON.stringify({
      model: 'not-a-model', reasonCode: 'general_quality', size: '2K',
    })))],
    ['empty response', () => visionDetailedMock.mockResolvedValue(completion(''))],
  ])('falls back immediately after %s without another AI attempt', async (_caseName, arrange) => {
    arrange()

    const plan = await routeAutoImagePlan(inputs, availability, thumbnails)

    expect(plan).toMatchObject({
      model: 'gpt-image-2.5-sunburst',
      reasonCode: 'automatic_fallback',
      source: 'deterministic',
    })
    expect(plan.warnings).toContain('Automatic recommendation fallback was used.')
    expect(visionDetailedMock).toHaveBeenCalledTimes(1)
  })

  it('records available token usage when an invalid response falls back', async () => {
    const logSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    visionDetailedMock.mockResolvedValue(completion('{nope'))

    await routeAutoImagePlan(inputs, availability, thumbnails)

    expect(logSpy).toHaveBeenCalledWith('[ai-image-auto-router]', expect.objectContaining({
      outcome: 'invalid_json',
      promptTokens: 20,
      completionTokens: 15,
      totalTokens: 35,
    }))
  })

  it('records a redacted contract-failure category for an invalid candidate', async () => {
    const logSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    visionDetailedMock.mockResolvedValue(completion(JSON.stringify({
      model: 'not-a-model',
      reasonCode: 'general_quality',
    })))

    await routeAutoImagePlan(inputs, availability, thumbnails)

    expect(logSpy).toHaveBeenCalledWith('[ai-image-auto-router]', expect.objectContaining({
      outcome: 'invalid_candidate',
      invalidCandidateReason: 'ineligible_model',
    }))
    const logged = logSpy.mock.calls.flat().map(value => JSON.stringify(value)).join(' ')
    expect(logged).not.toContain('not-a-model')
  })

  it('ignores an invented model reason and uses the server-owned reason code', async () => {
    const logSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    visionDetailedMock.mockResolvedValue(completion(JSON.stringify({
      intent: 'new_image',
      aspectRatio: '1:1',
      quality: 'medium',
      size: '1:1',
      reasonCode: 'MODEL_ECHOED_USER_CONTENT_CANARY',
    })))

    const plan = await routeAutoImagePlan(inputs, availability, thumbnails)

    expect(plan).toMatchObject({ source: 'ai', model: 'gpt-image-2.5-sunburst', reasonCode: 'prompt_fidelity' })
    const logged = logSpy.mock.calls.flat().map(value => JSON.stringify(value)).join(' ')
    expect(logged).not.toContain('MODEL_ECHOED_USER_CONTENT_CANARY')
  })

  it.each([
    ['Nano Banana Pro', {
      intent: 'text_layout', aspectRatio: '9:16', quality: 'high', size: '2K',
    }, { aspectRatio: '9:16', quality: '', size: '9:16' }],
    ['GPT Image 2.5 Sunburst', {
      intent: 'new_image', aspectRatio: '9:16', quality: 'high', size: '2K',
    }, { model: 'gpt-image-2.5-sunburst', aspectRatio: '9:16', quality: 'high', size: '9:16' }],
  ])('normalizes unsupported %s settings instead of falling back', async (_modelFamily, candidate, expected) => {
    visionDetailedMock.mockResolvedValue(completion(JSON.stringify(candidate)))

    const plan = await routeAutoImagePlan(inputs, availability, thumbnails)

    expect(plan).toMatchObject({ source: 'ai', ...expected })
  })

  it.each([
    ['non-string content', null],
    ['JSON null', 'null'],
  ])('records available token usage when %s falls back', async (_caseName, content) => {
    const logSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    visionDetailedMock.mockResolvedValue({ ...completion('ignored'), content })

    const plan = await routeAutoImagePlan(inputs, availability, thumbnails)

    expect(plan.source).toBe('deterministic')
    expect(logSpy).toHaveBeenCalledWith('[ai-image-auto-router]', expect.objectContaining({
      outcome: 'invalid_response',
      promptTokens: 20,
      completionTokens: 15,
      totalTokens: 35,
    }))
  })
})
