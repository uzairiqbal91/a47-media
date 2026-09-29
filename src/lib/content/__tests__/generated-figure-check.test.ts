/**
 * ENG-720 — the figure check never throws and never mistakes "could not check" for "clear".
 */
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'

import {
  FIGURE_CHECK_MAX_RETRIES,
  FIGURE_CHECK_MAX_TOKENS,
  FIGURE_CHECK_TIMEOUT_MS,
  checkGeneratedFigure,
} from '../generated-figure-check'

/** A 1080×1350 slide PNG, as the caller hands it over. */
const image = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#e88220' } }).png().toBuffer()

/** What the vision client returns: the reply and how it stopped. */
const reply = (content: string, finishReason = 'stop') => ({ content, finishReason, model: 'google/gemini-3.6-flash', usage: {} })

describe('checkGeneratedFigure', () => {
  it('reports a figure with what was drawn', async () => {
    const vision = vi.fn().mockResolvedValue(reply('{"figure_present": true, "what": "silhouette of a man at a podium", "confidence": 0.9}'))
    await expect(checkGeneratedFigure(image, { vision })).resolves.toEqual({
      status: 'figure', what: 'silhouette of a man at a podium', confidence: 0.9,
    })
    // One image, labelled, JSON mode, zero temperature — and the two options that decide whether
    // the check works on the real model: a token ceiling above Gemini's reasoning spend, and ONE
    // attempt so a slow answer is not 3 × 30 s inside the slide's budget.
    const [, images, , options] = vision.mock.calls[0] as [string, Array<{ base64: string; mimeType: string; label?: string }>, string, Record<string, unknown>]
    expect(images).toHaveLength(1)
    expect(images[0].label).toBe('Illustration')
    expect(options).toMatchObject({
      temperature: 0, responseFormat: { type: 'json_object' }, maxRetries: FIGURE_CHECK_MAX_RETRIES,
      maxTokens: FIGURE_CHECK_MAX_TOKENS, timeout: FIGURE_CHECK_TIMEOUT_MS,
    })
    // ONE attempt: the client never retries a 429, so a second attempt could only double a timeout.
    expect(FIGURE_CHECK_MAX_RETRIES).toBe(1)
    // Sized for the TAIL of Gemini's reasoning spend (900–2,300 tokens measured on this family).
    expect(FIGURE_CHECK_MAX_TOKENS).toBeGreaterThanOrEqual(2_400)
    // The model reads a bounded JPEG, not the multi-megabyte slide PNG.
    expect(images[0].mimeType).toBe('image/jpeg')
    const meta = await sharp(Buffer.from(images[0].base64, 'base64')).metadata()
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBeLessThanOrEqual(1024)
  })

  it('reads a stringified boolean as the answer it is — "true" is a figure, not "unavailable"', async () => {
    const vision = vi.fn().mockResolvedValue(reply('{"figure_present": "true", "what": "man at podium", "confidence": "0.9"}'))
    await expect(checkGeneratedFigure(image, { vision })).resolves.toEqual({ status: 'figure', what: 'man at podium', confidence: 0.9 })
  })

  it('a yes with null for the optional fields is still a yes', async () => {
    const vision = vi.fn().mockResolvedValue(reply('{"figure_present": true, "what": null, "confidence": null}'))
    await expect(checkGeneratedFigure(image, { vision })).resolves.toEqual({ status: 'figure', what: 'a human figure', confidence: 0 })
  })

  it('a yes survives unreadable secondary fields — they are best-effort, the verdict is not', async () => {
    const vision = vi.fn().mockResolvedValue(reply('{"figure_present": true, "what": ["man"], "confidence": "high"}'))
    await expect(checkGeneratedFigure(image, { vision })).resolves.toEqual({ status: 'figure', what: 'a human figure', confidence: 0 })
  })

  it('a "no figure" that says so in words is clear, not a contradiction', async () => {
    for (const what of ['No human figure', 'none visible', 'nothing', 'no figure present', 'Not applicable']) {
      const vision = vi.fn().mockResolvedValue(reply(`{"figure_present": false, "what": "${what}", "confidence": 0.95}`))
      await expect(checkGeneratedFigure(image, { vision })).resolves.toEqual({ status: 'clear', confidence: 0.95 })
    }
  })

  it('reports clear', async () => {
    const vision = vi.fn().mockResolvedValue(reply('{"figure_present": false, "what": "none", "confidence": 0.8}'))
    await expect(checkGeneratedFigure(image, { vision })).resolves.toEqual({ status: 'clear', confidence: 0.8 })
  })

  it('a "no figure" that names a figure is a contradiction — "unavailable", not "clear"', async () => {
    const vision = vi.fn().mockResolvedValue(reply('{"figure_present": false, "what": "silhouette of a man at a podium", "confidence": 0.4}'))
    const result = await checkGeneratedFigure(image, { vision })
    expect(result.status).toBe('unavailable')
    expect(result).toMatchObject({ reason: expect.stringContaining('contradicted') })
  })

  it('a reply cut at the token cap is "unavailable" and says so — never parsed as an answer', async () => {
    const vision = vi.fn().mockResolvedValue(reply('{"figure_present": false', 'length'))
    await expect(checkGeneratedFigure(image, { vision })).resolves.toMatchObject({ status: 'unavailable', reason: expect.stringContaining('token cap') })
  })

  it('a reply it cannot read is "unavailable", never "clear"', async () => {
    const vision = vi.fn().mockResolvedValue(reply('I see a picture of a courtroom.'))
    await expect(checkGeneratedFigure(image, { vision })).resolves.toMatchObject({ status: 'unavailable' })
  })

  it('caps its timeout to what the caller has left, and does not start with too little', async () => {
    const vision = vi.fn().mockResolvedValue(reply('{"figure_present": false, "what": "none", "confidence": 0.8}'))
    await checkGeneratedFigure(image, { vision, timeoutMs: 12_000 })
    expect((vision.mock.calls[0][3] as { timeout: number }).timeout).toBe(12_000)

    // Under ten seconds Gemini cannot finish its reasoning before the JSON; nothing is spent.
    vision.mockClear()
    const result = await checkGeneratedFigure(image, { vision, timeoutMs: 8_000 })
    expect(vision).not.toHaveBeenCalled()
    expect(result).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('no time left') })
  })

  describe('ENG-889 — only a figure that could be read as ONE specific person is refused', () => {
    it('keeps an icon, a crowd or a distant worker, naming it on the record', async () => {
      // Prod refusals that could never pass for a named person (n=5, n=29).
      for (const what of ['user profile icon silhouette', 'stylized user avatar icons', 'crowd of commuters on a platform']) {
        const vision = vi.fn().mockResolvedValue(reply(`{"figure_present": true, "reads_as_individual": false, "what": "${what}", "confidence": 0.85}`))
        await expect(checkGeneratedFigure(image, { vision })).resolves.toEqual({ status: 'clear', confidence: 0.85, incidentalFigure: what })
      }
    })

    it('still refuses a single foregrounded figure — faceless or not — as the ENG-720 podium silhouette was', async () => {
      const vision = vi.fn().mockResolvedValue(reply('{"figure_present": true, "reads_as_individual": true, "what": "faceless man in a suit at a podium", "confidence": 0.9}'))
      await expect(checkGeneratedFigure(image, { vision })).resolves.toEqual({ status: 'figure', what: 'faceless man in a suit at a podium', confidence: 0.9 })
    })

    it('a figure with no readable individual answer is refused — only an explicit "no" lets it through', async () => {
      for (const answer of ['', ', "reads_as_individual": null', ', "reads_as_individual": "maybe"']) {
        const vision = vi.fn().mockResolvedValue(reply(`{"figure_present": true${answer}, "what": "man at desk", "confidence": 0.7}`))
        await expect(checkGeneratedFigure(image, { vision })).resolves.toMatchObject({ status: 'figure', what: 'man at desk' })
      }
      const stringNo = vi.fn().mockResolvedValue(reply('{"figure_present": true, "reads_as_individual": "false", "what": "people icons", "confidence": 0.7}'))
      await expect(checkGeneratedFigure(image, { vision: stringNo })).resolves.toMatchObject({ status: 'clear', incidentalFigure: 'people icons' })
    })

    it('asks the model the individual question in its reply shape', async () => {
      const vision = vi.fn().mockResolvedValue(reply('{"figure_present": false, "reads_as_individual": false, "what": "none", "confidence": 0.9}'))
      await checkGeneratedFigure(image, { vision })
      const [system] = vision.mock.calls[0] as [string]
      expect(system).toContain('"reads_as_individual"')
      expect(system).toContain('ONE SPECIFIC individual')
    })
  })

  it('a provider that throws is "unavailable", never a throw', async () => {
    const vision = vi.fn().mockRejectedValue(new Error('timeout'))
    await expect(checkGeneratedFigure(image, { vision })).resolves.toEqual({ status: 'unavailable', reason: 'timeout' })
  })
})
