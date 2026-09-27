/**
 * ENG-825 — a failed picture's error class. Each representative error below is the exact sentence
 * (or object) the client in question throws today; a client that changes its wording moves a class
 * to `unknown`, and this is where that shows.
 */
import { describe, expect, it } from 'vitest'
import {
  classifyImageError,
  classifyImageErrorMessage,
  describeGraphicFailure,
  imageProviderFor,
  isModerationRefusal,
  pictureFailureReasonCode,
  pictureFailureRecord,
  sanitizeErrorDetail,
} from '../image-failure-class'

/** What the ladder throws, reproduced by name — the renderer reads them by name, never by class. */
function moderationError(model: string, message: string) {
  return Object.assign(new Error(message), { name: 'GraphicModerationError', model, fellBackFrom: [] })
}
function exhaustedError(fellBackFrom: Array<{ model: string; error: string }>, cause?: unknown) {
  return Object.assign(
    new Error(`Image generation failed on every configured provider: ${fellBackFrom.map((f) => `${f.model} (${f.error})`).join('; ')}`, cause === undefined ? undefined : { cause }),
    { name: 'GraphicLadderExhaustedError', fellBackFrom },
  )
}
function selectedError(model: string, rungMessage: string, cause?: unknown) {
  return new Error(`Selected image model ${model} failed: ${rungMessage}`, cause === undefined ? undefined : { cause })
}

describe('classifyImageError — one class per failure the clients actually throw', () => {
  it.each([
    // seedream.ts — BytePlus refuses a sensitive prompt/output with a 400 whose body names it.
    ['moderation', new Error('Seedream API error 400: {"error":{"code":"OutputImageSensitiveContentDetected","message":"The request failed because the output image may contain sensitive information."}}'), 400],
    ['moderation', moderationError('seedream', 'Image generation refused: unsafe'), null],
    // with-deadline.ts — the ladder's own clock.
    ['timeout', new Error('seedream exceeded the image budget'), null],
    ['timeout', new Error('seedream references exceeded the image budget'), null],
    // AbortSignal.timeout inside the client.
    ['timeout', Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }), null],
    ['http_5xx', new Error('Seedream API error 503: {"error":{"code":"ServiceUnavailable"}}'), 503],
    ['http_5xx', new Error('Failed to generate image after 1 attempts. OpenRouter Image API error: 502 - {"error":"bad gateway"}'), 502],
    ['http_5xx', new Error('Gemini image generation failed (HTTP 500): internal'), 500],
    // A 504 that SAYS timeout is still the provider's 5xx, not our deadline.
    ['http_5xx', new Error('Seedream API error 504: gateway timeout'), 504],
    ['http_4xx', new Error('Seedream API error 429: {"error":{"code":"RateLimitExceeded"}}'), 429],
    ['http_4xx', new Error('Seedream API error 401: {"error":{"code":"AuthenticationError"}}'), 401],
    ['fetch_failed', new TypeError('fetch failed'), null],
    ['fetch_failed', new Error('seedream image download failed: 403'), 403],
    ['fetch_failed', new Error('read ECONNRESET'), null],
    ['invalid_response', new Error('No URL in Seedream response'), null],
    ['invalid_response', new Error('SSRF blocked: unexpected host in response URL'), null],
    ['invalid_response', Object.assign(new Error('Unexpected token < in JSON at position 0'), { name: 'SyntaxError' }), null],
    ['out_of_budget', new Error('Selected image model seedream failed: skipped: out of time budget'), null],
    ['unknown', new Error('something nobody has seen before'), null],
  ] as const)('%s ← %s', (errorClass, error, httpStatus) => {
    expect(classifyImageError(error)).toEqual({ errorClass, httpStatus })
  })

  it('reads the raw `cause` first, so a wrapped TimeoutError is a timeout whatever the wrapper says', () => {
    const raw = Object.assign(new Error('This operation was aborted'), { name: 'TimeoutError' })
    expect(classifyImageError(selectedError('seedream', raw.message, raw)).errorClass).toBe('timeout')
  })

  it('falls back to the wrapper when the cause says nothing', () => {
    expect(classifyImageError(new Error('Seedream API error 502: x', { cause: { weird: true } })).errorClass).toBe('http_5xx')
  })

  it('a bare three-digit number is not a status', () => {
    expect(classifyImageErrorMessage('generation error: 512 px is not a supported size').httpStatus).toBeNull()
  })

  it('keeps the loose refusal matcher the ladder stops on (moved, not changed)', () => {
    expect(isModerationRefusal('Request blocked by content policy')).toBe(true)
    expect(isModerationRefusal('fetch failed: ECONNRESET')).toBe(false)
  })
})

describe('describeGraphicFailure — what a failed content picture records', () => {
  it('a Seedream moderation refusal: class, refusing model, BytePlus', () => {
    const failure = describeGraphicFailure(moderationError('seedream', 'Seedream API error 400: OutputImageSensitiveContentDetected'), { requestedModel: 'seedream' })
    expect(failure).toEqual({
      errorClass: 'moderation',
      errorDetail: 'Seedream API error 400: OutputImageSensitiveContentDetected',
      provider: 'byteplus',
      model: 'seedream',
      httpStatus: 400,
    })
  })

  it('the painted path\'s single Seedream call timing out on the ladder\'s clock', () => {
    const failure = describeGraphicFailure(selectedError('seedream', 'seedream exceeded the image budget'), { requestedModel: 'seedream' })
    expect(failure).toMatchObject({ errorClass: 'timeout', provider: 'byteplus', model: 'seedream' })
  })

  it('an exhausted ladder is decided by its LAST rung — GPT down, then Seedream 503', () => {
    const failure = describeGraphicFailure(exhaustedError([
      { model: 'gpt-image-2', error: 'Failed to generate image after 1 attempts. OpenRouter Image API error: 500 - x' },
      { model: 'seedream', error: 'Seedream API error 503: busy' },
    ]), { requestedModel: 'gpt-image-2' })
    expect(failure).toMatchObject({ errorClass: 'http_5xx', model: 'seedream', provider: 'byteplus', httpStatus: 503 })
    // The detail keeps both rungs so the record says why Seedream was asked at all.
    expect(failure.errorDetail).toContain('gpt-image-2')
  })

  it('an exhausted ladder whose last rung never started is out of budget', () => {
    const failure = describeGraphicFailure(exhaustedError([
      { model: 'gpt-image-2', error: 'gpt-image-2 exceeded the image budget' },
      { model: 'seedream', error: 'skipped: out of time budget' },
    ], new Error('gpt-image-2 exceeded the image budget')), { requestedModel: 'gpt-image-2' })
    expect(failure).toMatchObject({ errorClass: 'out_of_budget', model: 'seedream' })
  })

  it('an exhausted ladder prefers the last rung\'s raw cause', () => {
    const failure = describeGraphicFailure(exhaustedError(
      [{ model: 'seedream', error: 'fetch failed' }],
      new TypeError('fetch failed'),
    ))
    expect(failure).toMatchObject({ errorClass: 'fetch_failed', model: 'seedream' })
  })

  it('a failure AFTER the provider answered (the resize) is an invalid response from the model that answered', () => {
    const failure = describeGraphicFailure(new Error('Input buffer contains unsupported image format'), { requestedModel: 'seedream', producedBy: 'seedream' })
    expect(failure).toMatchObject({ errorClass: 'invalid_response', model: 'seedream', provider: 'byteplus' })
    expect(describeGraphicFailure(new Error('??'), { producedBy: 'gpt-image-2' }).errorClass).toBe('invalid_response')
  })

  it('an error nobody recognises is `unknown`, never guessed', () => {
    expect(describeGraphicFailure(new Error('boom'), { requestedModel: 'seedream' })).toMatchObject({ errorClass: 'unknown', model: 'seedream' })
  })

  it('reason code and record casing', () => {
    expect(pictureFailureReasonCode('moderation')).toBe('picture_failed_moderation')
    expect(pictureFailureRecord({ errorClass: 'http_5xx', errorDetail: 'x', provider: 'byteplus', model: 'seedream', httpStatus: 503 }))
      .toEqual({ error_class: 'http_5xx', error_detail: 'x', provider: 'byteplus', model: 'seedream', http_status: 503 })
  })
})

describe('sanitizeErrorDetail — nothing secret reaches the record', () => {
  it('keeps a URL\'s host and drops its path and query (a signed URL\'s query is a credential)', () => {
    const out = sanitizeErrorDetail('seedream image download failed: 403 https://ark-cdn.bytepluses.com/out.png?X-Tos-Signature=abc123&X-Tos-Credential=AKLT')
    expect(out).toBe('seedream image download failed: 403 <ark-cdn.bytepluses.com>')
  })

  it('removes bearer tokens, key=value secrets, sk- keys, data URIs and long opaque runs', () => {
    const out = sanitizeErrorDetail([
      'Authorization: Bearer abc.def.ghi',
      'api_key=supersecret',
      '"token": "t0k3n"',
      'sk-or-v1-0123456789abcdef',
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
      'A'.repeat(64),
    ].join(' '))
    expect(out).not.toMatch(/abc\.def|supersecret|t0k3n|0123456789abcdef|iVBOR|AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/)
  })

  it('collapses whitespace and caps at 200 characters', () => {
    const out = sanitizeErrorDetail(`line one\n\n   line two ${'word '.repeat(100)}`)
    expect(out.startsWith('line one line two')).toBe(true)
    expect(out.length).toBeLessThanOrEqual(200)
  })
})

describe('imageProviderFor', () => {
  it.each([
    ['seedream', 'byteplus'],
    ['seedream-pro', 'byteplus'],
    ['dola-seedream-5-0-pro-260628', 'byteplus'],
    ['gpt-image-2', 'openrouter'],
    ['nano-banana-pro', 'google'],
    ['auto', 'unknown'],
  ])('%s → %s', (model, provider) => {
    expect(imageProviderFor(model)).toBe(provider)
  })
})
