/**
 * ENG-567 — `callOpenRouterVision` can name each image before the model sees it. The label is a
 * text part placed immediately BEFORE its image; images without a label are unchanged, so every
 * existing caller's payload is byte-identical.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { callOpenRouterVision } from '@/lib/ai/openrouter'

const okResponse = () =>
  new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })

describe('callOpenRouterVision labels', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => okResponse()))
    process.env.OPENROUTER_API_KEY = 'test-key'
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.OPENROUTER_API_KEY
  })

  it('emits "label, image, label, image, …, text" in order', async () => {
    await callOpenRouterVision(
      'sys',
      [
        { url: 'https://example.test/cover.jpg', label: 'Slide 1 of 3:' },
        { base64: 'AAAA', mimeType: 'image/png', label: 'Slide 2 of 3:' },
        { base64: 'BBBB' }, // unlabelled, mid-list
      ],
      'read them',
    )
    const body = JSON.parse((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].body as string)
    const content = body.messages[1].content as Array<Record<string, unknown>>
    expect(content.map((p) => p.type)).toEqual(['text', 'image_url', 'text', 'image_url', 'image_url', 'text'])
    expect(content[0]).toEqual({ type: 'text', text: 'Slide 1 of 3:' })
    expect(content[1]).toEqual({ type: 'image_url', image_url: { url: 'https://example.test/cover.jpg' } })
    expect(content[2]).toEqual({ type: 'text', text: 'Slide 2 of 3:' })
    expect(content[3]).toEqual({ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } })
    expect(content[4]).toEqual({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,BBBB' } })
    expect(content[5]).toEqual({ type: 'text', text: 'read them' })
  })

  it('without labels the payload is what it always was: images then the text', async () => {
    await callOpenRouterVision('sys', [{ url: 'https://example.test/a.jpg' }], 'describe')
    const body = JSON.parse((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].body as string)
    const content = body.messages[1].content as Array<Record<string, unknown>>
    expect(content.map((p) => p.type)).toEqual(['image_url', 'text'])
  })
})
