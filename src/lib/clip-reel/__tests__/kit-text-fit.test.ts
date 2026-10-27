// @vitest-environment node
/** ENG-1664 — a styled page's words fitted to its style before it is drawn (production, 25 Oct: every headline ran over the video). */
import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'

import { fitPageWords, styleTextSpace } from '../kit-text-fit'
import { fitSlot, measuredFaceRatio, pixelBox, slotWords } from '../render-kit-page'
import { withDrawnWords } from '../styled-video-maker'
import { kitPageFor, type KitPage } from '../video-kit'
import { kitFontFace } from '../video-kit-fonts'
import { videoPreset } from '../video-kit-presets'
import type { StyledPage } from '../styled-request'

const kit = videoPreset('evolving_carousel')
const inside = kitPageFor(kit, 'inside')
// A headline space of a few short lines, and a body space of two (as the 25 Oct production style had).
const headlineSlot = { ...inside.texts.find((t) => t.content === 'headline')!, prefix: 'none' as const, sizePx: 72, lineHeight: 1.1, box: { x: 0.05, y: 0.05, width: 0.5, height: 0.09 }, maxLines: 2 }
const bodySlot = { ...headlineSlot, content: 'body' as const, prefix: 'none' as const, sizePx: 30, weight: 400, box: { x: 0.6, y: 0.05, width: 0.35, height: 0.06 }, maxLines: 2 }
const page: KitPage = { ...inside, texts: [headlineSlot, bodySlot] }

const LONG = 'Asking for the exit at Dubai Mall gets a five-step route past the aquarium and a waterfall and two escalators'
const service = { from: () => ({ insert: async () => ({ error: null }) }) } as unknown as SupabaseClient

async function fits(content: 'headline' | 'body', words: string): Promise<boolean> {
  const slot = content === 'headline' ? headlineSlot : bodySlot
  const ratio = await measuredFaceRatio(kitFontFace(slot), slot.weight >= 600 ? 700 : 400)
  return fitSlot(slotWords(slot, { [content]: words, page: { index: 2, total: 8 } }), slot, pixelBox(slot.box, 1080, 1350), ratio).fitted
}

function params(call: ReturnType<typeof vi.fn>, text: Record<string, unknown>) {
  return { service, workspaceId: 'ws', actorUserId: 'u', page, format: kit.format, text: { page: { index: 2, total: 8 }, ...text }, costRefs: [], timeLeft: () => 300_000, call: call as never }
}

const reply = (text: string) => ({ content: JSON.stringify({ text }), finishReason: 'stop', requestId: 'gen-1', costUsd: 0.0001 })

describe('fitPageWords', () => {
  it('words that fit are left alone and cost nothing', async () => {
    const call = vi.fn()
    const out = await fitPageWords(params(call, { headline: 'Lost in Dubai Mall' }))
    expect(out.text.headline).toBe('Lost in Dubai Mall')
    expect(out.changed).toEqual({})
    expect(call).not.toHaveBeenCalled()
  }, 30_000)

  it('an overflowing headline takes one remove-words-only rewrite that fits', async () => {
    expect(await fits('headline', LONG)).toBe(false)
    const call = vi.fn().mockResolvedValue(reply('Asking for the exit gets a five-step route'))
    const out = await fitPageWords(params(call, { headline: LONG }))
    expect(call).toHaveBeenCalledTimes(1)
    expect(String(call.mock.calls[0][0])).toMatch(/at most \d+ characters/)
    expect(out.changed.headline).toBe('Asking for the exit gets a five-step route')
    expect(await fits('headline', out.text.headline!)).toBe(true)
    // The reviewer is told (review): the piece's headline changed.
    expect(out.notes).toEqual(['The headline was shortened to fit its space: "Asking for the exit gets a five-step route".'])
  }, 30_000)

  it('review: a rewrite that drops the attribution is refused', async () => {
    const hedged = 'Ronaldo will join Al Nassr from Real Madrid next season for a record fee, reports say'
    const call = vi.fn().mockResolvedValue(reply('Ronaldo will join Al Nassr'))
    const out = await fitPageWords(params(call, { headline: hedged }))
    expect(call).toHaveBeenCalledTimes(1)
    expect(out.text.headline).toBe(hedged)
  }, 30_000)

  it('review: when no clean cut keeps its claim, the words stay as written (never an empty headline saved)', async () => {
    const hedged = 'Ronaldo will join Al Nassr from Real Madrid next season for a record fee, reports say'
    const out = await fitPageWords(params(vi.fn().mockRejectedValue(new Error('down')), { headline: hedged }))
    expect(out.text.headline).toBe(hedged)
    expect(out.changed).toEqual({})
    expect(out.notes).toEqual([])
  }, 30_000)

  it('a rewrite that adds a word is refused: the headline is cut cleanly between words instead', async () => {
    const call = vi.fn().mockResolvedValue(reply('Mall shoppers get lost on the way out'))
    const out = await fitPageWords(params(call, { headline: LONG }))
    const cut = out.changed.headline!
    expect(LONG.startsWith(cut)).toBe(true)
    expect([' ', undefined]).toContain(LONG[cut.length])
    expect(await fits('headline', cut)).toBe(true)
  }, 30_000)

  it('a model that fails still leaves a clean cut; with no time left no rewrite is tried', async () => {
    const failing = vi.fn().mockRejectedValue(new Error('down'))
    const out = await fitPageWords(params(failing, { headline: LONG }))
    expect(await fits('headline', out.text.headline!)).toBe(true)
    const idle = vi.fn()
    await fitPageWords({ ...params(idle, { headline: LONG }), timeLeft: () => 10_000 })
    expect(idle).not.toHaveBeenCalled()
  }, 30_000)

  it('a body keeps its first whole sentences that fit, free, never one cut inside', async () => {
    const call = vi.fn()
    const body = 'She is lost. She has walked past the same shop three times and every sign points to another exit she cannot find.'
    expect(await fits('body', body)).toBe(false)
    const out = await fitPageWords(params(call, { body }))
    expect(out.changed.body).toBe('She is lost.')
    expect(call).not.toHaveBeenCalled()
  }, 30_000)

  it('measures each kind of page\'s space for the writers', async () => {
    const space = await styleTextSpace(kit, kit.format)
    expect(space.cover?.headline).toBeGreaterThan(10)
    expect(space.inside?.headline).toBeGreaterThan(10)
    expect(space.reel).toBeUndefined()
  }, 30_000)

  it('ENG-1548: a reel style with a wide page tells the writer the smaller headline space', async () => {
    const reel = videoPreset('a47_reel')
    const tall = await styleTextSpace(reel, 'reel')
    const narrow = { ...reel.pages.reel!, texts: reel.pages.reel!.texts.map((t) => (t.content === 'headline' ? { ...t, box: { ...t.box, width: t.box.width / 3 } } : t)) }
    const both = await styleTextSpace({ ...reel, pages: { ...reel.pages, reel_wide: narrow } }, 'reel')
    expect(tall.reel?.headline).toBeGreaterThan(both.reel?.headline ?? Infinity)
  }, 30_000)
})

describe('withDrawnWords', () => {
  it('the piece shows a page\'s headline as drawn; its body stays whole for the caption', () => {
    const pages = [{ headline: 'A long headline that did not fit', body: 'Full body. Second sentence.' }, { headline: 'Kept', body: 'b' }] as StyledPage[]
    const out = withDrawnWords(pages, [{ index: 0, words: { headline: 'A long headline', body: 'Full body.' } }, { index: 1 }])
    expect(out[0].headline).toBe('A long headline')
    expect(out[0].body).toBe('Full body. Second sentence.')
    expect(out[1]).toBe(pages[1])
  })
})
