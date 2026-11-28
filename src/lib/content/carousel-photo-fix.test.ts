import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import {
  editCheckPasses,
  fixPhoto,
  pickFixablePhotos,
  UPSCALE_PROMPT,
  cleanPrompt,
  watermarkCleanable,
  withPhotosCleaned,
  type EditCheck,
} from '@/lib/content/carousel-photo-fix'
import type { CarouselImageMatchResult } from '@/lib/content/carousel-image-matcher'

const ok: EditCheck = { same_photo: true, faces: 'unchanged', scene_changed: false }

describe('ENG-2445 — which photos the fix round mends', () => {
  const verdict = (slidePosition: number, candidateId: string, failed: string[]) => ({ slidePosition, candidateId, pass: failed.length === 0, failed: failed as never[] })
  const base = {
    cleanable: new Set<string>(),
    scoreOf: (_slide: number, id: string) => ({ a: 0.6, b: 0.9, c: 0.8, d: 0.7 } as Record<string, number>)[id] ?? 0,
    mendable: () => true,
    max: 3,
  }

  it('per bare slide, the best photo failing only on size or softness (enlarged), one photo a slide, never one twice', () => {
    const picks = pickFixablePhotos({
      ...base,
      verdicts: [
        verdict(2, 'a', ['size']),
        verdict(2, 'b', ['size', 'sharpness']),
        verdict(2, 'c', ['size', 'right_person']),
        verdict(3, 'b', ['size']),
        verdict(3, 'd', ['sharpness']),
        verdict(4, 'a', ['watermark']),
        verdict(5, 'a', ['size']),
      ],
      bare: [2, 3, 4],
    })
    expect(picks).toEqual([
      { slide: 2, candidateId: 'b', recipe: 'upscale', score: 0.9, soft: true },
      { slide: 3, candidateId: 'd', recipe: 'upscale', score: 0.7, soft: true },
    ])
  })

  it('a photo passing outright once its outlet mark is gone is cleaned; one passing already, or not mendable, is not touched; at most `max`', () => {
    const verdicts = [verdict(1, 'a', []), verdict(2, 'b', []), verdict(3, 'c', ['size']), verdict(4, 'd', ['size'])]
    expect(pickFixablePhotos({ ...base, verdicts, bare: [1, 2, 3, 4], cleanable: new Set(['b', 'c']), mendable: (id) => id !== 'd' })).toEqual([
      { slide: 2, candidateId: 'b', recipe: 'clean', score: 0.9 },
      { slide: 3, candidateId: 'c', recipe: 'clean', score: 0.8 },
    ])
    expect(pickFixablePhotos({ ...base, verdicts, bare: [1, 2, 3, 4], cleanable: new Set(['b', 'c']), max: 1 })).toHaveLength(1)
  })

  it('a stock agency\'s or wire service\'s mark is never cleaned; an outlet\'s may be', () => {
    for (const mark of ['Getty Images', 'REUTERS/John Doe', 'AP Photo', 'shutterstock', 'Alamy Stock Photo', 'iStock', 'XINHUA', 'PTI Photo', 'WAM', 'Photo: ANI', 'Anadolu Agency', 'Bloomberg']) {
      expect(watermarkCleanable(mark)).toBe(false)
    }
    // Review — a mark flagged but not read could be any agency's.
    for (const mark of ['', '  ', undefined]) expect(watermarkCleanable(mark)).toBe(false)
    for (const mark of ['Gulf News', 'NDTV', 'thebusinessyear.com', 'South China Morning Post', 'Khaleej Times']) expect(watermarkCleanable(mark)).toBe(true)
  })

  it('the match as if cleaned: only the pairs with an `ifCleaned` verdict change; the original match is untouched', () => {
    const match = {
      model: 'm', status: 'matched', assignments: [],
      analyses: [{ candidateId: 'x', watermarked: true }, { candidateId: 'y', watermarked: true }],
      scores: [{ slidePosition: 1, candidateId: 'x', totalScore: 0.8, reasonCodes: ['source_photo_watermarked'] }, { slidePosition: 1, candidateId: 'y', totalScore: 0.7, reasonCodes: ['source_photo_watermarked'] }],
      gateResults: [
        { slidePosition: 1, candidateId: 'x', kind: 'generic', passed: false, reasonCodes: ['source_photo_watermarked'], ifCleaned: { passed: true, reasonCodes: [] } },
        { slidePosition: 1, candidateId: 'y', kind: 'generic', passed: false, reasonCodes: ['source_photo_watermarked'] },
      ],
    } as unknown as CarouselImageMatchResult
    const { match: cleaned, cleanable } = withPhotosCleaned(match)
    expect([...cleanable]).toEqual(['x'])
    expect(cleaned.gateResults.map((gate) => [gate.candidateId, gate.passed])).toEqual([['x', true], ['y', false]])
    expect(cleaned.analyses.map((analysis) => analysis.watermarked)).toEqual([false, true])
    expect(cleaned.scores.map((score) => score.reasonCodes)).toEqual([[], ['source_photo_watermarked']])
    expect(match.gateResults[0].passed).toBe(false)
    expect(match.scores[0].reasonCodes).toEqual(['source_photo_watermarked'])
  })

  it('review — a cleaned portrait keeps the codes its passed gate gives (the desk\'s right-person check reads them)', () => {
    const match = {
      model: 'm', status: 'matched', assignments: [], analyses: [{ candidateId: 'p', watermarked: true }],
      scores: [{ slidePosition: 2, candidateId: 'p', totalScore: 0.7, reasonCodes: ['source_photo_watermarked'] }],
      gateResults: [{ slidePosition: 2, candidateId: 'p', kind: 'named_person', passed: false, reasonCodes: ['source_photo_watermarked'], ifCleaned: { passed: true, reasonCodes: ['named_person_page_portrait'] } }],
    } as unknown as CarouselImageMatchResult
    expect(withPhotosCleaned(match).match.scores[0].reasonCodes).toEqual(['named_person_page_portrait'])
  })
})

describe('ENG-2445 — mending one photo', () => {
  const photo = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#a05030' } }).jpeg().toBuffer()
  const geminiAnswer = async (width: number, height: number) => ({ base64Data: (await photo(width, height)).toString('base64'), mimeType: 'image/jpeg' })

  it('asks Gemini Flash for 2K in the nearest ratio with the recipe\'s prompt, cuts the answer back to the photo\'s shape, and keeps a checked edit', async () => {
    const edit = vi.fn(async () => geminiAnswer(2048, 2560))
    const check = vi.fn(async () => ok)
    const original = await photo(500, 600)
    const got = await fixPhoto({ bytes: original, recipe: 'upscale', deadlineAt: Date.now() + 120_000, deps: { edit, check } })
    expect(got).toMatchObject({ status: 'fixed', width: 2048, height: 2458 })
    expect(edit).toHaveBeenCalledWith(UPSCALE_PROMPT, expect.objectContaining({ model: 'nano-banana-flash', aspectRatio: '4:5', imageSize: '2K' }))
    const meta = await sharp((got as { bytes: Buffer }).bytes).metadata()
    expect([meta.width, meta.height, meta.format]).toEqual([2048, 2458, 'jpeg'])
    expect(check).toHaveBeenCalledWith(expect.objectContaining({ original: expect.any(Buffer), edited: (got as { bytes: Buffer }).bytes }))
  })

  it('a changed face, a changed scene or another photograph is refused; an unreadable check, a Gemini failure or too little time fails', async () => {
    const edit = vi.fn(async () => geminiAnswer(2048, 2048))
    const original = await photo(800, 800)
    const run = (check: EditCheck | null) => fixPhoto({ bytes: original, recipe: 'clean', deadlineAt: Date.now() + 120_000, deps: { edit, check: async () => check } })
    expect(await run({ ...ok, faces: 'changed' })).toMatchObject({ status: 'refused', reason: 'edit_changed_photo' })
    expect(await run({ ...ok, scene_changed: true })).toMatchObject({ status: 'refused' })
    expect(await run({ ...ok, same_photo: false })).toMatchObject({ status: 'refused' })
    expect(await run({ ...ok, faces: 'none' })).toMatchObject({ status: 'fixed' })
    expect(await run(null)).toMatchObject({ status: 'failed', reason: 'check_unreadable' })
    const refusedByGemini = await fixPhoto({ bytes: original, recipe: 'clean', deadlineAt: Date.now() + 120_000, deps: { edit: async () => { throw new Error('Gemini refused: SAFETY') }, check: async () => ok } })
    expect(refusedByGemini).toMatchObject({ status: 'failed', reason: 'Gemini refused: SAFETY' })
    const late = vi.fn(async () => geminiAnswer(2048, 2048))
    expect(await fixPhoto({ bytes: original, recipe: 'clean', deadlineAt: Date.now() + 30_000, deps: { edit: late, check: async () => ok } })).toMatchObject({ status: 'failed', reason: 'no_time_left' })
    expect(late).not.toHaveBeenCalled()
  })

  it('a clean names the printed text the matcher read, and keeps the scene\'s own text', () => {
    expect(cleanPrompt('NDTV | GTA 6 puts "Bengali" disco on the map')).toContain(": \"NDTV | GTA 6 puts 'Bengali' disco on the map\", with any banner")
    expect(cleanPrompt(undefined)).toContain('(a headline, caption bar, logo, web address or watermark)')
    expect(cleanPrompt('x')).toContain('album and cassette covers')
  })

  it('plain bars on two opposite sides are cut before the edit; a plain wall on one side is not', async () => {
    const inner = await sharp({ create: { width: 400, height: 500, channels: 3, background: '#33aa55' } }).png().toBuffer()
    const noise = await sharp(Buffer.from(Array.from({ length: 400 * 500 * 3 }, (_, i) => (i * 37) % 251)), { raw: { width: 400, height: 500, channels: 3 } }).png().toBuffer()
    // Off-centre on its bars, with a page number printed on the right one (Sen's photo).
    const mark = await sharp({ create: { width: 8, height: 12, channels: 3, background: '#ffffff' } }).png().toBuffer()
    const boxed = await sharp({ create: { width: 900, height: 500, channels: 3, background: '#b00000' } })
      .composite([{ input: noise, left: 220, top: 0 }, { input: mark, left: 800, top: 460 }]).jpeg({ quality: 95 }).toBuffer()
    const edit = vi.fn(async (_prompt: string, _options?: { aspectRatio?: string }) => geminiAnswer(1600, 2000))
    const got = await fixPhoto({ bytes: boxed, recipe: 'clean', overlayText: 'Daily News', deadlineAt: Date.now() + 120_000, deps: { edit, check: async () => ok } })
    expect(edit.mock.calls[0][1]).toMatchObject({ aspectRatio: '4:5' })
    expect(got).toMatchObject({ status: 'fixed' })
    // Review — an enlargement keeps the photo's framing whole, bars and all.
    const flat = vi.fn(async (_prompt: string, _options?: { aspectRatio?: string }) => geminiAnswer(2400, 1344))
    await fixPhoto({ bytes: boxed, recipe: 'upscale', deadlineAt: Date.now() + 120_000, deps: { edit: flat, check: async () => ok } })
    expect(flat.mock.calls[0][1]).toMatchObject({ aspectRatio: '16:9' })
    // A plain wall fading into the sitter has no sharp edge: never cut, even for a clean.
    const fade = await sharp(Buffer.from(Array.from({ length: 900 * 500 * 3 }, (_, i) => { const x = Math.floor(i / 3) % 900; return Math.max(0, 238 - Math.max(0, x - 200)) })), { raw: { width: 900, height: 500, channels: 3 } }).jpeg({ quality: 95 }).toBuffer()
    const wall = vi.fn(async (_prompt: string, _options?: { aspectRatio?: string }) => geminiAnswer(2400, 1344))
    await fixPhoto({ bytes: fade, recipe: 'clean', overlayText: 'Daily News', deadlineAt: Date.now() + 120_000, deps: { edit: wall, check: async () => ok } })
    expect(wall.mock.calls[0][1]).toMatchObject({ aspectRatio: '16:9' })
  })

  it('the check passes only the same photograph with no face changed and nothing real added or removed', () => {
    expect(editCheckPasses(ok)).toBe(true)
    expect(editCheckPasses({ ...ok, faces: 'none' })).toBe(true)
    expect(editCheckPasses({ ...ok, faces: 'changed' })).toBe(false)
    expect(editCheckPasses({ ...ok, scene_changed: true })).toBe(false)
    expect(editCheckPasses({ ...ok, same_photo: false })).toBe(false)
  })
})
