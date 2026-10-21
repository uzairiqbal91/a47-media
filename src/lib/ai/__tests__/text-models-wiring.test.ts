import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { callOpenRouter, DEFAULT_TEXT_MODEL, HAIKU_MODEL } from '../openrouter'
import { onAiUsage } from '../usage-meter'
import { CAPTION_FIT_MODEL, NO_REASONING, PREFERENCE_DISTILL_MAX_TOKENS, PREFERENCE_DISTILL_MODEL, SMALL_JOB_MODEL } from '../text-models'

/**
 * ENG-571 — the swap has to be WIRED, not merely declared.
 *
 * Five of the six jobs moved here got Sonnet 4.5 by omission: no `model` key at the call site, and
 * `callOpenRouter` filling in its default. That is exactly the shape that reverts silently. Delete
 * one line and the job goes back to Sonnet with every other test still green, because nothing else
 * in the suite looks at which model a job asks for.
 *
 * So each assertion below reads the REQUEST BODY that would go over the wire, not the constant. A
 * test that compared `CAPTION_FIT_MODEL` to a string would pass just as happily with the caption
 * call ignoring it.
 *
 * `reasoning` gets the same treatment for a sharper reason: it did not exist as an option until
 * this ticket, `callOpenRouter` destructures its options and drops unknown keys in silence, and the
 * bake-off already lost 240 records to a `--reasoning=none` arm that was labelled as though the flag
 * had been sent when it never reached the provider. An option that is dropped quietly needs a test
 * that watches the payload.
 */

function okResponse(content: string, finishReason = 'stop') {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      id: 'gen-1',
      model: 'test-model',
      choices: [{ message: { content }, finish_reason: finishReason }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    }),
  }
}

let fetchMock: ReturnType<typeof vi.fn>

/** The JSON body of the nth request, as the gateway would receive it. */
function sentBody(call = 0): Record<string, unknown> {
  const init = fetchMock.mock.calls[call]?.[1] as { body?: string } | undefined
  return JSON.parse(init?.body ?? '{}') as Record<string, unknown>
}

beforeEach(() => {
  process.env.OPENROUTER_API_KEY = 'test-key'
  fetchMock = vi.fn().mockResolvedValue(okResponse('ok'))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the reasoning option reaches the gateway', () => {
  it('sends `reasoning` in the request body when a caller asks for it', async () => {
    await callOpenRouter('sys', 'user', { reasoning: NO_REASONING, tag: 'test' })
    expect(sentBody().reasoning).toEqual({ effort: 'none' })
  })

  it('omits the key entirely when no caller asks, so untouched jobs bill as before', async () => {
    await callOpenRouter('sys', 'user', { tag: 'test' })
    expect(sentBody()).not.toHaveProperty('reasoning')
  })

  it('still defaults to Sonnet 4.5 for the ~20 jobs that were never measured', async () => {
    await callOpenRouter('sys', 'user', { tag: 'test' })
    expect(sentBody().model).toBe(DEFAULT_TEXT_MODEL)
    expect(DEFAULT_TEXT_MODEL).toBe('anthropic/claude-sonnet-4.5')
  })
})

describe('the caption shortener asks for its own model, thinking off', () => {
  it('sends the measured model and effort:none, not the shared default', async () => {
    const { rewriteCaptionToFit } = await import('@/lib/social/rewrite-caption')
    fetchMock.mockResolvedValue(okResponse('A short caption that fits.'))

    await rewriteCaptionToFit({
      input: 'A long caption about the oil market. '.repeat(200),
      platform: 'linkedin',
    })

    const body = sentBody()
    expect(body.model).toBe(CAPTION_FIT_MODEL)
    expect(body.model).not.toBe(DEFAULT_TEXT_MODEL)
    // The budget here is 600 tokens. A reasoning model spends it thinking and returns a caption cut
    // off mid-word, which is how `gemini-3.8-flash` scored 100% on "fits the limit" with 0% usable.
    expect(body.reasoning).toEqual({ effort: 'none' })
    expect(body.max_tokens).toBe(600)
  })
})

describe('the two Haiku classifiers ask for the small-job model', () => {
  it('needs-search sends it, and does not reach for HAIKU_MODEL any more', async () => {
    const { needsWebSearch } = await import('../topic-classifier')
    fetchMock.mockResolvedValue(okResponse('NO'))

    await needsWebSearch('a video about a cat')

    const body = sentBody()
    expect(body.model).toBe(SMALL_JOB_MODEL)
    expect(body.model).not.toBe('anthropic/claude-haiku-4.5')
  })

  it('article tagging sends it too', async () => {
    const { classifyArticleTopics } = await import('../article-classifier')
    fetchMock.mockResolvedValue(okResponse(JSON.stringify(['energy', 'opec'])))

    await classifyArticleTopics({ title: 'OPEC cuts output', summary: 'A summary.' })

    expect(sentBody().model).toBe(SMALL_JOB_MODEL)
  })
})

describe('desk habit distillation asks for its own model, thinking off', () => {
  it('sends Haiku 5.5, a 384 token cap, strict JSON, and the desk id', async () => {
    const { distillExplicitPreference } = await import('@/lib/chat-preferences/distill')
    const seen: Array<{ tag?: string | null; workspaceId?: string | null }> = []
    const stop = onAiUsage((event) => {
      seen.push({ tag: event.tag, workspaceId: event.workspaceId })
    })
    fetchMock.mockResolvedValue(okResponse('{"keep":false,"rule_text":"","signature":"","drop_reason":"one-off"}'))

    await distillExplicitPreference(
      'Remember to default to a LinkedIn carousel.',
      '11111111-1111-4111-8111-111111111111',
    )
    stop()

    const body = sentBody()
    expect(body.model).toBe(PREFERENCE_DISTILL_MODEL)
    expect(body.model).toBe('anthropic/claude-haiku-5.5')
    expect(body.model).not.toBe(HAIKU_MODEL)
    expect(HAIKU_MODEL).toBe('anthropic/claude-haiku-4.5')
    expect(body.reasoning).toEqual(NO_REASONING)
    expect(body.max_tokens).toBe(PREFERENCE_DISTILL_MAX_TOKENS)
    expect(body.response_format).toMatchObject({
      type: 'json_schema',
      json_schema: { name: 'preference_distill', strict: true },
    })
    expect(seen[0]).toEqual({
      tag: 'chat.preference-distill',
      workspaceId: '11111111-1111-4111-8111-111111111111',
    })
  })

  it('does not call the model when the desk id is missing', async () => {
    const { distillExplicitPreference } = await import('@/lib/chat-preferences/distill')
    await distillExplicitPreference('Remember to default to a LinkedIn carousel.', '  ')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends every existing signature, not the first 16', async () => {
    const { distillPassivePreference } = await import('@/lib/chat-preferences/distill')
    const signatures = Array.from({ length: 20 }, (_, index) => `sig_${index}`)
    fetchMock.mockResolvedValue(okResponse('{"keep":false,"rule_text":"","signature":"","drop_reason":"novel"}'))

    await distillPassivePreference(
      ['Default to a LinkedIn carousel again.'],
      signatures,
      '11111111-1111-4111-8111-111111111111',
    )

    const messages = sentBody().messages as Array<{ content: string }>
    expect(messages[1].content).toContain('sig_0')
    expect(messages[1].content).toContain('sig_16')
    expect(messages[1].content).toContain('sig_19')
  })

  it('retries once when the reply is cut off, and stops after the second cut', async () => {
    const { distillExplicitPreference } = await import('@/lib/chat-preferences/distill')
    fetchMock
      .mockResolvedValueOnce(okResponse('{"keep":true', 'length'))
      .mockResolvedValueOnce(okResponse('{"keep":false,"rule_text":"","signature":"","drop_reason":"one-off"}', 'stop'))

    await distillExplicitPreference(
      'Remember to default to a LinkedIn carousel.',
      '11111111-1111-4111-8111-111111111111',
    )
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(sentBody(1).model).toBe(PREFERENCE_DISTILL_MODEL)

    fetchMock.mockClear()
    fetchMock.mockResolvedValue(okResponse('{"keep":true', 'length'))
    await distillExplicitPreference(
      'Remember to default to a LinkedIn carousel.',
      '11111111-1111-4111-8111-111111111111',
    )
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
