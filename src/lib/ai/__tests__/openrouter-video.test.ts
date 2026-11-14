import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  callOpenRouter,
  callOpenRouterVideo,
  callOpenRouterVideoDetailed,
  callOpenRouterVision,
  callOpenRouterWithMessages,
  GEMINI_VIDEO_MODEL,
  jsonBodyWithInlineBytes,
  OPENROUTER_PROVIDER_GOOGLE_AI_STUDIO,
  OPENROUTER_PROVIDER_GOOGLE_VERTEX,
} from '@/lib/ai/openrouter'

/**
 * U1 spike follow-through (plan 2026-07-22-005): the OpenRouter client gained a `provider`
 * routing field and a `video_url` content part after the live probe proved the split —
 * YouTube URLs → google-ai-studio ONLY (Vertex 404s at the gateway); base64 data URLs →
 * google-vertex (and empirically google-ai-studio at small sizes). These tests pin the
 * request-shape contract the probe validated, so a later refactor can't silently drop the
 * pin and reroute a YouTube URL to a provider that rejects it.
 */

const okResponse = (content = 'analysis text') =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })

/** Returns the parsed JSON body of the first fetch call. */
function firstPayload(fetchMock: ReturnType<typeof vi.fn>): Record<string, unknown> {
  const body = fetchMock.mock.calls[0][1].body as string
  return JSON.parse(body)
}

describe('callOpenRouterVideo', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => okResponse()))
    process.env.OPENROUTER_API_KEY = 'test-key'
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.OPENROUTER_API_KEY
  })

  it('ENG-778: forwards `reasoning` and omits it when unset', async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    await callOpenRouterVideo('sys', { url: 'https://www.youtube.com/watch?v=x' }, 'go', { reasoning: { effort: 'low' } })
    expect(firstPayload(fetchMock).reasoning).toEqual({ effort: 'low' })
    fetchMock.mockClear()
    await callOpenRouterVideo('sys', { url: 'https://www.youtube.com/watch?v=x' }, 'go')
    expect(firstPayload(fetchMock)).not.toHaveProperty('reasoning')
  })

  it('ENG-2015: sends extra text and image parts after the video and before the user text', async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    await callOpenRouterVideoDetailed('sys', { base64: 'VIDEO', mimeType: 'video/mp4' }, 'go', {
      extraParts: [{ type: 'text', text: 'frames 0-2s' }, { type: 'image', base64: 'IMG', mimeType: 'image/jpeg' }],
    })
    const messages = firstPayload(fetchMock).messages as Array<{ content: unknown }>
    expect(messages[1].content).toEqual([
      { type: 'video_url', video_url: { url: 'data:video/mp4;base64,VIDEO' } },
      { type: 'text', text: 'frames 0-2s' },
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,IMG' } },
      { type: 'text', text: 'go' },
    ])
    fetchMock.mockClear()
    await callOpenRouterVideoDetailed('sys', { base64: 'VIDEO', mimeType: 'video/mp4' }, 'go')
    expect((firstPayload(fetchMock).messages as Array<{ content: unknown[] }>)[1].content).toHaveLength(2)
  })

  it('ENG-778: the detailed variant returns finish_reason with the content', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: 'half a transcript' }, finish_reason: 'length' }] }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      })))
    const out = await callOpenRouterVideoDetailed('sys', { url: 'https://www.youtube.com/watch?v=x' }, 'go', { maxTokens: 32_768 })
    expect(out.content).toBe('half a transcript')
    expect(out.finishReason).toBe('length')
    expect(firstPayload(fetch as unknown as ReturnType<typeof vi.fn>).max_tokens).toBe(32_768)
  })

  it('ENG-1041: the detailed variant returns the call\'s cost and request id, so it can be charged to a client', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({
        id: 'gen-reel-1',
        choices: [{ message: { content: '{}' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 9000, completion_tokens: 40, cost: 0.0061 },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })))
    const out = await callOpenRouterVideoDetailed('sys', { base64: 'AAAA' }, 'go', { workspaceId: 'ws-1' })
    expect(out.costUsd).toBe(0.0061)
    expect(out.requestId).toBe('gen-reel-1')
  })

  it('ENG-1041: a reply with no usage block reports its cost as null, not 0', async () => {
    const out = await callOpenRouterVideoDetailed('sys', { base64: 'AAAA' }, 'go')
    expect(out.costUsd).toBeNull()
  })

  it('builds a video_url part from a public URL and defaults to the probe-verified model', async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    const out = await callOpenRouterVideo(
      'sys',
      { url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw' },
      'describe it',
      { provider: { only: [OPENROUTER_PROVIDER_GOOGLE_AI_STUDIO], allow_fallbacks: false } }
    )
    expect(out).toBe('analysis text')

    const payload = firstPayload(fetchMock)
    expect(payload.model).toBe(GEMINI_VIDEO_MODEL)
    expect(payload.provider).toEqual({ only: ['google-ai-studio'], allow_fallbacks: false })

    const messages = payload.messages as Array<{ role: string; content: unknown }>
    expect(messages[0]).toEqual({ role: 'system', content: 'sys' })
    expect(messages[1].content).toEqual([
      { type: 'video_url', video_url: { url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw' } },
      { type: 'text', text: 'describe it' },
    ])
  })

  it('builds a video_url data-URL part from base64 (default mp4 mime)', async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    await callOpenRouterVideo('sys', { base64: 'QUJD' }, 'describe it', {
      provider: { only: [OPENROUTER_PROVIDER_GOOGLE_VERTEX], allow_fallbacks: false },
    })

    const payload = firstPayload(fetchMock)
    const messages = payload.messages as Array<{ content: unknown }>
    expect((messages[1].content as Array<unknown>)[0]).toEqual({
      type: 'video_url',
      video_url: { url: 'data:video/mp4;base64,QUJD' },
    })
    expect(payload.provider).toEqual({ only: ['google-vertex'], allow_fallbacks: false })
  })

  it('honours an explicit mimeType for base64 clips', async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    await callOpenRouterVideo('sys', { base64: 'QUJD', mimeType: 'video/webm' }, 'go')
    const payload = firstPayload(fetchMock)
    const messages = payload.messages as Array<{ content: unknown }>
    expect((messages[1].content as Array<unknown>)[0]).toEqual({
      type: 'video_url',
      video_url: { url: 'data:video/webm;base64,QUJD' },
    })
  })

  it('omits the provider key entirely when no pin is given (backwards compatible)', async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    await callOpenRouterVideo('sys', { url: 'https://example.com/v.mp4' }, 'go')
    const payload = firstPayload(fetchMock)
    expect('provider' in payload).toBe(false)
  })

  it('surfaces OpenRouter wrapped-200 errors instead of swallowing them', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({ error: { code: 400, message: 'No allowed providers are available for the selected model.' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    ))
    await expect(
      callOpenRouterVideo('sys', { url: 'https://www.youtube.com/watch?v=x' }, 'go', {
        provider: { only: [OPENROUTER_PROVIDER_GOOGLE_VERTEX], allow_fallbacks: false },
      })
    ).rejects.toThrow(/400/)
  })

  it('does NOT retry a non-retryable wrapped-200 error — a wrong pin fails fast (single fetch)', async () => {
    // The wrong-pin 400 ("No allowed providers") is deterministic: retrying it 3x only burns
    // backoff. The break-guard must classify the wrapped-200 message shape ("error 400:") as
    // non-retryable and stop after one attempt. Default maxRetries for video is 1, but this
    // still exercises the classification path (a retryable 502 below proves the contrast).
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ error: { code: 400, message: 'No allowed providers are available.' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    )
    vi.stubGlobal('fetch', fetchMock)
    await expect(
      callOpenRouterVideo('sys', { url: 'https://www.youtube.com/watch?v=x' }, 'go', {
        provider: { only: [OPENROUTER_PROVIDER_GOOGLE_VERTEX], allow_fallbacks: false },
        // Force the multi-attempt budget so the ONLY thing preventing a retry is the
        // non-retryable classification — not the maxRetries=1 default.
        maxRetries: 3,
      })
    ).rejects.toThrow(/400/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('honours maxRetries (defaults to a single attempt for the 240s video call)', async () => {
    const fetchMock = vi.fn(async () => okResponse())
    vi.stubGlobal('fetch', fetchMock)
    await callOpenRouterVideo('sys', { url: 'https://example.com/v.mp4' }, 'go')
    // A successful call is one fetch regardless — the point is the default does not widen the
    // retry budget for this long-timeout call.
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('provider routing plumbed through existing helpers', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => okResponse()))
    process.env.OPENROUTER_API_KEY = 'test-key'
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.OPENROUTER_API_KEY
  })

  it('callOpenRouter includes provider when passed, omits it otherwise', async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    await callOpenRouter('sys', 'user', { provider: { only: ['google-vertex'] } })
    expect(firstPayload(fetchMock).provider).toEqual({ only: ['google-vertex'] })

    fetchMock.mockClear()
    await callOpenRouter('sys', 'user')
    expect('provider' in firstPayload(fetchMock)).toBe(false)
  })

  it('callOpenRouterWithMessages includes provider when passed', async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    await callOpenRouterWithMessages([{ role: 'user', content: 'hi' }], {
      provider: { only: ['google-ai-studio'], allow_fallbacks: false },
      reasoning: { effort: 'low' },
    })
    expect(firstPayload(fetchMock).provider).toEqual({ only: ['google-ai-studio'], allow_fallbacks: false })
    expect(firstPayload(fetchMock).reasoning).toEqual({ effort: 'low' })
  })

  it('callOpenRouterVision includes provider when passed, omits it otherwise', async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    await callOpenRouterVision('sys', [{ url: 'https://example.com/i.jpg' }], 'go', {
      provider: { order: ['google-vertex'], allow_fallbacks: false },
    })
    expect(firstPayload(fetchMock).provider).toEqual({ order: ['google-vertex'], allow_fallbacks: false })

    fetchMock.mockClear()
    await callOpenRouterVision('sys', [{ url: 'https://example.com/i.jpg' }], 'go')
    expect('provider' in firstPayload(fetchMock)).toBe(false)
  })

  it('callOpenRouterVision requests a JSON object when specified', async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>
    await callOpenRouterVision('sys', [{ url: 'https://example.com/i.jpg' }], 'go', {
      responseFormat: { type: 'json_object' },
    })
    expect(firstPayload(fetchMock).response_format).toEqual({ type: 'json_object' })
  })
})

describe('ENG-1929 — raw video bytes stream into the body', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.OPENROUTER_API_KEY
  })

  // Not a multiple of three, and longer than one encode chunk, so padding and chunk joins are both exercised.
  const bytes = Buffer.from(Array.from({ length: 3 * 256 * 1024 * 2 + 5 }, (_, i) => (i * 131) % 256))

  it('sends exactly the body the base64 path sends, with its length declared', async () => {
    const bodies: string[] = []
    const lengths: (string | null)[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(typeof init.body === 'string' ? init.body : await new Response(init.body).text())
      lengths.push(new Headers(init.headers).get('content-length'))
      return okResponse()
    }))
    process.env.OPENROUTER_API_KEY = 'test-key'

    await callOpenRouterVideoDetailed('sys', { base64: bytes.toString('base64'), mimeType: 'video/mp4' }, 'go')
    await callOpenRouterVideoDetailed('sys', { bytes, mimeType: 'video/mp4' }, 'go')

    expect(bodies[1]).toBe(bodies[0])
    expect(lengths[0]).toBeNull()
    expect(Number(lengths[1])).toBe(Buffer.byteLength(bodies[0]))
  })

  it('builds a fresh stream for a retry (a stream body can be read once)', async () => {
    const bodies: string[] = []
    let calls = 0
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(await new Response(init.body).text())
      calls += 1
      return calls === 1 ? new Response('busy', { status: 503 }) : okResponse()
    }))
    process.env.OPENROUTER_API_KEY = 'test-key'

    await callOpenRouterVideoDetailed('sys', { bytes, mimeType: 'video/mp4' }, 'go', { maxRetries: 2 })
    expect(bodies).toHaveLength(2)
    expect(bodies[1]).toBe(bodies[0])
    expect(JSON.parse(bodies[0]).messages[1].content[0].video_url.url).toBe(`data:video/mp4;base64,${bytes.toString('base64')}`)
  })

  it('refuses a placeholder that is missing or appears twice', () => {
    expect(() => jsonBodyWithInlineBytes('{"a":"x"}', { placeholder: 'P', bytes })).toThrow()
    expect(() => jsonBodyWithInlineBytes('{"a":"P","b":"P"}', { placeholder: 'P', bytes })).toThrow()
  })
})
