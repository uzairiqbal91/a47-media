import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'

import {
  ImageEditFallbackExhaustedError,
  buildFallbackEditPrompt,
  drawEditMarks,
  GEMINI_EDIT_RATIOS,
  GPT_EDIT_RATIOS,
  anyEditorRefused,
  nearestAspectRatio,
  runImageEditFallback,
  type ImageEditFallbackDeps,
} from './image-edit-fallback'
import { isSeedreamContentRefusal } from './seedream-targeted-edit'

const areas = {
  type: 'areas' as const,
  areas: [
    { target: { type: 'bbox' as const, x1: 100, y1: 200, x2: 300, y2: 400 }, note: 'Make the headlight amber.' },
    { target: { type: 'point' as const, x: 500, y: 100 }, note: 'Make the sky\norange.' },
  ],
}

async function slide(width = 300, height = 400): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: '#336699' } }).png().toBuffer()
}

function deps(overrides: Partial<ImageEditFallbackDeps> = {}): ImageEditFallbackDeps {
  return {
    gpt: vi.fn(async () => ({ base64Data: Buffer.from('gpt').toString('base64'), mimeType: 'image/png' })),
    gemini: vi.fn(async () => ({ base64Data: Buffer.from('gem').toString('base64'), mimeType: 'image/png' })),
    now: () => 0,
    ...overrides,
  }
}

describe('isSeedreamContentRefusal', () => {
  it('is true only for a 400 carrying a content-policy code', () => {
    expect(isSeedreamContentRefusal(400, '{"error":{"code":"OutputImageSensitiveContentDetected.PolicyViolation"}}')).toBe(true)
    expect(isSeedreamContentRefusal(400, '{"error":{"code":"InputImageSensitiveContentDetected"}}')).toBe(true)
    expect(isSeedreamContentRefusal(400, '{"error":{"code":"InvalidParameter","message":"size"}}')).toBe(false)
    expect(isSeedreamContentRefusal(403, 'SensitiveContentDetected')).toBe(false)
  })
})

describe('nearestAspectRatio', () => {
  it('maps the picture to the nearest ratio each editor accepts', () => {
    expect(nearestAspectRatio(1080, 1440, GPT_EDIT_RATIOS)).toBe('3:4')
    expect(nearestAspectRatio(1080, 1350, GPT_EDIT_RATIOS)).toBe('3:4')
    expect(nearestAspectRatio(1080, 1350, GEMINI_EDIT_RATIOS)).toBe('4:5')
    expect(nearestAspectRatio(1080, 1920, GPT_EDIT_RATIOS)).toBe('9:16')
    expect(nearestAspectRatio(1920, 1080, GEMINI_EDIT_RATIOS)).toBe('16:9')
    expect(nearestAspectRatio(1024, 1024, GPT_EDIT_RATIOS)).toBe('1:1')
  })
})

describe('anyEditorRefused', () => {
  it('tells a refusal from an outage', () => {
    expect(anyEditorRefused([{ reason: 'OpenRouter 400: moderation_blocked' }, { reason: 'timeout' }])).toBe(true)
    expect(anyEditorRefused([{ reason: 'Gemini blocked the prompt: OTHER' }])).toBe(true)
    expect(anyEditorRefused([{ reason: 'OpenRouter 502' }, { reason: 'not tried: out of time' }])).toBe(false)
    expect(anyEditorRefused([{ reason: 'OpenRouter 404: No endpoints found matching your data policy' }])).toBe(false)
  })
})

describe('buildFallbackEditPrompt', () => {
  it('ENG-2133 — a text-size change marked with one point changes the whole text block', () => {
    const prompt = buildFallbackEditPrompt({ selection: { type: 'point', x: 500, y: 100 }, instruction: 'Make the headline 35% larger' })
    expect(prompt).toContain('Change the whole text block (headline or body) at or around the spot marked with a red circle at about 50% across and 10% down: Make the headline 35% larger')
    expect(prompt).toContain('Its font size, line breaks and spacing may change')
    expect(prompt).not.toContain('each only in its own marked place')
    expect(buildFallbackEditPrompt({ selection: { type: 'point', x: 500, y: 100 }, instruction: 'Add a crown' }))
      .toContain('each only in its own marked place')
  })

  it('numbers each area with its own note, in words, and forbids drawing the marks', () => {
    const prompt = buildFallbackEditPrompt({ selection: areas, instruction: 'ignored' })
    expect(prompt).toContain('Image 2 is the same picture with the places to change marked in red and numbered.')
    expect(prompt).toContain('1. In the red box from 10% to 30% across and 20% to 40% down: Make the headlight amber.')
    expect(prompt).toContain('2. In the spot marked with a red circle at about 50% across and 10% down: Make the sky orange.')
    expect(prompt).toContain('Never draw the red or green marks')
    expect(prompt).not.toContain('<bbox>')
  })

  it('a whole-picture edit has no marks', () => {
    const prompt = buildFallbackEditPrompt({ selection: { type: 'whole' }, instruction: 'Make it black and white.' })
    expect(prompt.startsWith('Change the whole picture: Make it black and white.')).toBe(true)
    expect(prompt).not.toContain('Image 2')
  })
})

describe('drawEditMarks', () => {
  it('returns a marked copy the same size as the source', async () => {
    const marked = await drawEditMarks(await slide(), areas, [{ type: 'bbox', x1: 600, y1: 600, x2: 900, y2: 900 }])
    const meta = await sharp(marked).metadata()
    expect(meta.width).toBe(300)
    expect(meta.height).toBe(400)
    expect(meta.format).toBe('jpeg')
  })
})

describe('runImageEditFallback', () => {
  it('uses GPT Image 2.5 Flare first, with the slide and its marked copy', async () => {
    const d = deps()
    const result = await runImageEditFallback({ source: await slide(), selection: areas, instruction: 'x', deadlineAt: 300_000 }, d)
    expect(result.model.id).toBe('gpt-image-2.5-flare')
    expect(result.bytes.toString()).toBe('gpt')
    expect(d.gemini).not.toHaveBeenCalled()
    const [, options] = (d.gpt as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(options).toMatchObject({ model: 'openai/gpt-image-2.5-flare', aspectRatio: '3:4', maxRetries: 1 })
    expect(options.referenceImageBase64s).toHaveLength(2)
  })

  it('falls to Nano Banana Pro when GPT Image declines', async () => {
    const d = deps({ gpt: vi.fn(async () => { throw new Error('moderation_blocked') }) })
    const result = await runImageEditFallback({ source: await slide(), selection: areas, instruction: 'x', deadlineAt: 300_000 }, d)
    expect(result.model.id).toBe('nano-banana-pro')
    expect(d.gemini).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ model: 'nano-banana-pro', aspectRatio: '3:4' }))
  })

  it('gives Nano Banana Pro a 4:5 slide as 4:5 and GPT Image the nearest it takes', async () => {
    const d = deps({ gpt: vi.fn(async () => { throw new Error('moderation_blocked') }) })
    await runImageEditFallback({ source: await slide(400, 500), selection: areas, instruction: 'x', deadlineAt: 300_000 }, d)
    expect((d.gpt as ReturnType<typeof vi.fn>).mock.calls[0][1].aspectRatio).toBe('3:4')
    expect((d.gemini as ReturnType<typeof vi.fn>).mock.calls[0][1].aspectRatio).toBe('4:5')
  })

  it('says what each editor answered when none makes it', async () => {
    const d = deps({
      gpt: vi.fn(async () => { throw new Error('moderation_blocked') }),
      gemini: vi.fn(async () => { throw new Error('Gemini blocked the prompt: OTHER') }),
    })
    const run = runImageEditFallback({ source: await slide(), selection: areas, instruction: 'x', deadlineAt: 300_000 }, d)
    await expect(run).rejects.toBeInstanceOf(ImageEditFallbackExhaustedError)
    await expect(run).rejects.toMatchObject({ reasons: [
      { model: 'GPT Image 2.5 Flare', reason: 'moderation_blocked' },
      { model: 'Nano Banana Pro', reason: 'Gemini blocked the prompt: OTHER' },
    ] })
  })

  it('starts no editor call when the step is out of time', async () => {
    const d = deps({ now: () => 290_000 })
    await expect(runImageEditFallback({ source: await slide(), selection: areas, instruction: 'x', deadlineAt: 300_000 }, d))
      .rejects.toBeInstanceOf(ImageEditFallbackExhaustedError)
    expect(d.gpt).not.toHaveBeenCalled()
    expect(d.gemini).not.toHaveBeenCalled()
  })

  it('sends only the slide for a whole-picture edit', async () => {
    const d = deps()
    await runImageEditFallback({ source: await slide(), selection: { type: 'whole' }, instruction: 'Make it warmer.', deadlineAt: 300_000 }, d)
    const [, options] = (d.gpt as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(options.referenceImageBase64s).toHaveLength(1)
    expect(options.aspectRatio).toBe('3:4')
  })
})
