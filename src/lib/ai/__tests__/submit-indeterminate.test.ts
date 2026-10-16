import { describe, expect, it } from 'vitest'
import {
  SUBMIT_INDETERMINATE_KEY,
  SubmitOutcomeUnknownError,
  isIndeterminateSubmitError,
  isOutcomeUnknownFetchError,
  isSubmitIndeterminate,
  markSubmitIndeterminate,
  submitIndeterminateMarker,
  withoutSubmitIndeterminate,
} from '@/lib/ai/submit-indeterminate'

function timeoutError() {
  const err = new Error('The operation was aborted due to timeout')
  err.name = 'TimeoutError'
  return err
}

function fetchFailed(code: string) {
  return Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(code), { code }) })
}

describe('isOutcomeUnknownFetchError', () => {
  it('treats our own timeout as unknown', () => {
    expect(isOutcomeUnknownFetchError(timeoutError())).toBe(true)
    expect(isOutcomeUnknownFetchError(new Error('Queue submission failed: The operation was aborted due to timeout'))).toBe(true)
  })

  it('treats a socket that died mid-request as unknown', () => {
    expect(isOutcomeUnknownFetchError(fetchFailed('ECONNRESET'))).toBe(true)
    expect(isOutcomeUnknownFetchError(fetchFailed('UND_ERR_SOCKET'))).toBe(true)
    expect(isOutcomeUnknownFetchError(fetchFailed('UND_ERR_HEADERS_TIMEOUT'))).toBe(true)
  })

  it('treats a connection that was never made as definite', () => {
    expect(isOutcomeUnknownFetchError(fetchFailed('ECONNREFUSED'))).toBe(false)
    expect(isOutcomeUnknownFetchError(fetchFailed('ENOTFOUND'))).toBe(false)
    expect(isOutcomeUnknownFetchError(fetchFailed('UND_ERR_CONNECT_TIMEOUT'))).toBe(false)
  })

  it('treats a refusal the provider returned as definite', () => {
    expect(isOutcomeUnknownFetchError(new Error('Seedance 2.0 submit failed: 400 InvalidParameter'))).toBe(false)
    expect(isOutcomeUnknownFetchError('timeout')).toBe(false)
  })
})

describe('isIndeterminateSubmitError', () => {
  it('only accepts the typed unknown-outcome error', () => {
    expect(isIndeterminateSubmitError(new SubmitOutcomeUnknownError('byteplus', timeoutError()))).toBe(true)
    expect(isIndeterminateSubmitError(timeoutError())).toBe(false)
  })

  it('keeps the original wording so failure labels still match', () => {
    expect(new SubmitOutcomeUnknownError('byteplus', timeoutError()).message).toContain('aborted due to timeout')
  })
})

describe('submit indeterminate marker', () => {
  const marker = { provider: 'byteplus', at: '2026-10-16T08:00:00.000Z', accountIndex: 2, reason: 'timeout' }

  it('reads the marker and the legacy FAL / Higgsfield flags', () => {
    expect(submitIndeterminateMarker({ [SUBMIT_INDETERMINATE_KEY]: marker })).toEqual(marker)
    expect(submitIndeterminateMarker({ falSubmissionIndeterminate: true })?.provider).toBe('fal')
    expect(submitIndeterminateMarker({ higgsfieldSubmissionIndeterminate: true })?.provider).toBe('higgsfield')
    expect(isSubmitIndeterminate({ ratio: '16:9' })).toBe(false)
    expect(isSubmitIndeterminate(null)).toBe(false)
    expect(isSubmitIndeterminate({ [SUBMIT_INDETERMINATE_KEY]: { provider: 'byteplus' } })).toBe(false)
  })

  it('clears the marker and legacy flags and keeps everything else', () => {
    expect(withoutSubmitIndeterminate({
      ratio: '16:9',
      [SUBMIT_INDETERMINATE_KEY]: marker,
      falSubmissionIndeterminate: true,
      higgsfieldSubmissionIndeterminate: true,
      seedanceEditRetry: true,
    })).toEqual({ ratio: '16:9', seedanceEditRetry: true })
  })
})

describe('markSubmitIndeterminate', () => {
  function client(stored: unknown, result: { data: unknown; error: { message: string } | null }) {
    const calls: { update?: Record<string, unknown>; statuses?: string[]; id?: string } = {}
    const builder: Record<string, unknown> = {}
    let updating = false
    builder.from = () => builder
    builder.select = () => builder
    builder.update = (patch: Record<string, unknown>) => { updating = true; calls.update = patch; return builder }
    builder.eq = (_col: string, id: string) => { calls.id = id; return builder }
    builder.in = (_col: string, statuses: string[]) => { calls.statuses = statuses; return builder }
    builder.maybeSingle = () => Promise.resolve(updating ? result : { data: stored === undefined ? null : { options: stored }, error: null })
    return { client: builder as never, calls }
  }

  it('keeps the row processing, keeps the charge and stamps the marker over the stored options', async () => {
    const { client: c, calls } = client({ ratio: '16:9', falSubmissionIndeterminate: true }, { data: { id: 'row-1' }, error: null })
    const marked = await markSubmitIndeterminate(c, 'row-1', {
      provider: 'byteplus',
      accountIndex: 3,
      reason: 'The operation was aborted due to timeout',
      at: '2026-10-16T08:00:00.000Z',
    })
    expect(marked).toBe(true)
    expect(calls.id).toBe('row-1')
    expect(calls.statuses).toEqual(['pending', 'processing'])
    expect(calls.update).toMatchObject({
      status: 'processing',
      processing_started_at: '2026-10-16T08:00:00.000Z',
      error_message: null,
      account_index: 3,
      options: {
        ratio: '16:9',
        [SUBMIT_INDETERMINATE_KEY]: { provider: 'byteplus', at: '2026-10-16T08:00:00.000Z', accountIndex: 3 },
      },
    })
    expect(calls.update).not.toHaveProperty('credits_refunded')
    expect((calls.update?.options as Record<string, unknown>).falSubmissionIndeterminate).toBeUndefined()
  })

  it('reports a row a cancel or completion already moved on', async () => {
    const { client: c } = client({}, { data: null, error: null })
    expect(await markSubmitIndeterminate(c, 'row-1', { provider: 'google', accountIndex: null, reason: 'x' })).toBe(false)
  })

  it('does not write when the row cannot be read', async () => {
    const { client: c, calls } = client(undefined, { data: { id: 'row-1' }, error: null })
    expect(await markSubmitIndeterminate(c, 'row-1', { provider: 'google', accountIndex: null, reason: 'x' })).toBe(false)
    expect(calls.update).toBeUndefined()
  })
})
