import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { callOpenRouter, DEFAULT_TEXT_MODEL } from '../openrouter'
import { CAPTION_FIT_MODEL, NO_REASONING, SMALL_JOB_MODEL } from '../text-models'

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

function okResponse(content: string) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      id: 'gen-1',
      model: 'test-model',
      choices: [{ message: { content }, finish_reason: 'stop' }],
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
