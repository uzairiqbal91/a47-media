/**
 * ENG-2435 (production, 27 Nov, "ENG2096 Prod Check"): shot 6 got no still because its prompt was over the image route's
 * 1,000-character limit, and review_stills show kept every still at "processing" after the images were ready.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { MAX_PROMPT_LENGTH } from '@/lib/ai/ai-image-models'
import { shortenPrompt } from '@/lib/ai/condense-prompt'
import type { PlanStills, SavedAdPlan } from '@/lib/ads/saved-ad-plan'
import type { MediaLinkResult } from '@/lib/mcp/b2c-media-links'
import { fitStillPrompt, makeStills, reviewStills, STILL_PROMPT_TOO_LONG, withLiveStatus } from '@/lib/mcp/plan-stills'

vi.mock('@/lib/mcp/start-media', () => ({ startImage: vi.fn(), startVideo: vi.fn() }))

const USER = '11111111-1111-4111-8111-111111111111'
const PLAN = '22222222-2222-4222-8222-222222222222'
const PHOTO = '33333333-3333-4333-8333-333333333333'
const RULES = 'The product is exactly the one in the reference photo: the same shape and colours, and any label or logo the right way round, never mirrored. No captions, subtitles or added text in the picture.'
const LONG = `One photographic still, vertical 9:16: the frame of shot 6 of 6 of a short video. ${'A slow push-in over a sunlit kitchen counter, steam rising from the cup, warm morning light. '.repeat(14)}${RULES}`
const imageId = (shot: number) => `0000000${shot}-0000-4000-8000-00000000000${shot}`
const made = (id: string): MediaLinkResult => ({ text: 'ok', item: { id, status: 'completed' } } as never)

describe('a still prompt over the limit is rewritten shorter, never cut (ENG-2435)', () => {
  it('fits a long prompt under the limit and keeps the product and no-text rules whole', async () => {
    expect(LONG.length).toBeGreaterThan(MAX_PROMPT_LENGTH)
    const shorten = vi.fn(async (_text: string, max: number) => 'A slow push-in over a sunlit kitchen counter, steam rising from the cup.'.slice(0, max))
    const fitted = await fitStillPrompt(LONG, shorten)
    expect(fitted!.length).toBeLessThanOrEqual(MAX_PROMPT_LENGTH)
    expect(fitted).toContain(RULES)
    expect(fitted!.startsWith('One photographic still, vertical 9:16: the frame of shot 6 of 6 of a short video.')).toBe(true)
    expect(shorten.mock.calls[0][0]).not.toContain('never mirrored')
    expect(shorten.mock.calls[0][0]).not.toContain('vertical 9:16')
    expect(await fitStillPrompt('short prompt', shorten)).toBe('short prompt')
  })

  it('makes every shot\'s still: the long one with its shortened prompt', async () => {
    const start = vi.fn(async (_publisher: string, input: { idempotencyKey?: string }) => made(imageId(Number(String(input.idempotencyKey).slice(-1)))))
    const fit = vi.fn(async (prompt: string) => (prompt.length > MAX_PROMPT_LENGTH ? `short ${RULES}` : prompt))
    const result = await makeStills(USER, PHOTO, [
      { shot: 1, startSec: 0, endSec: 2, prompt: 'still 1' },
      { shot: 2, startSec: 2, endSec: 4, prompt: LONG },
    ], (shot) => `key-${shot}`, { start: start as never, fit, keyUsed: async () => false })
    expect(start).toHaveBeenCalledTimes(2)
    expect((start.mock.calls[1][1] as unknown as { prompt: string }).prompt).toBe(`short ${RULES}`)
    expect(result.stills.map((still) => still.status)).toEqual(['made', 'made'])
    // The plan keeps the prompt as written: a redo's note is added to the whole one.
    expect(result.stills[1].prompt).toBe(LONG)
  })

  it('a prompt that could not be shortened starts nothing, is not charged, and says why', async () => {
    const start = vi.fn()
    const result = await makeStills(USER, PHOTO, [{ shot: 6, startSec: 10, endSec: 12, prompt: LONG }], (shot) => `key-${shot}`, { start: start as never, fit: async () => null, keyUsed: async () => false })
    expect(start).not.toHaveBeenCalled()
    expect(result.stills[0].status).toBe('not_made')
    expect(result.problems).toEqual([`Shot 6: ${STILL_PROMPT_TOO_LONG}`])
  })

  it('review — a repeated yes replays its key without a rewrite: a failed rewrite never hides a still already made', async () => {
    const start = vi.fn(async () => made(imageId(6)))
    const fit = vi.fn(async () => null)
    const result = await makeStills(USER, PHOTO, [{ shot: 6, startSec: 10, endSec: 12, prompt: LONG }], (shot) => `key-${shot}`, { start: start as never, fit, keyUsed: async (key) => key === 'key-6' })
    expect(fit).not.toHaveBeenCalled()
    expect(start).toHaveBeenCalledWith(USER, expect.objectContaining({ idempotencyKey: 'key-6', prompt: LONG.slice(0, MAX_PROMPT_LENGTH) }))
    expect(result.stills[0]).toMatchObject({ imageId: imageId(6), status: 'made' })
  })

  it('shortenPrompt: a second, tighter try when the first is still too long; null when neither fits', async () => {
    const call = vi.fn().mockResolvedValueOnce('x'.repeat(1200)).mockResolvedValueOnce('fits now')
    expect(await shortenPrompt('y'.repeat(1500), 1000, { call: call as never })).toBe('fits now')
    const failing = vi.fn().mockRejectedValue(new Error('down'))
    expect(await shortenPrompt('y'.repeat(1500), 1000, { call: failing as never })).toBeNull()
    expect(failing).toHaveBeenCalledTimes(2)
  })
})

describe('review_stills show reports each still as it is now (ENG-2435)', () => {
  const started: PlanStills = {
    status: 'waiting', round: 1, photoId: PHOTO,
    items: [1, 2, 3, 4, 5].map((shot) => ({ shot, startSec: shot, endSec: shot + 1, prompt: `still ${shot}`, imageId: shot === 5 ? null : imageId(shot), status: shot === 5 ? 'not_made' as const : 'processing' as const })),
  }
  const rows = [
    { id: imageId(1), status: 'completed', deleted_at: null, storage_path: 'p' },
    { id: imageId(2), status: 'processing', deleted_at: null, storage_path: 'p' },
    { id: imageId(3), status: 'failed', deleted_at: null, storage_path: 'p' },
  ]

  it('made, still being made, failed (or gone), and a still never started as it was', () => {
    expect(withLiveStatus(started, rows).items.map((still) => still.status)).toEqual(['made', 'processing', 'failed', 'failed', 'not_made'])
  })

  it('show lists the live statuses, and the stored plan is not changed', async () => {
    const update = vi.fn()
    const saved: SavedAdPlan = { id: PLAN, workspaceId: null, brief: { product: 'x' }, plan: {} as never, prompts: { plan: 'p', enhanced: null }, stills: started }
    const result = await reviewStills({} as SupabaseClient, USER, { planId: PLAN, action: 'show' }, {
      load: vi.fn(async () => saved), update, readImages: vi.fn(async () => rows),
    } as never)
    const listed = JSON.parse(result.text.slice(result.text.indexOf('{'))) as { items: Array<{ shot: number; status: string }> }
    expect(listed.items.map((item) => item.status)).toEqual(['made', 'processing', 'failed', 'failed', 'not_made'])
    expect(update).not.toHaveBeenCalled()
  })

  it('rows that cannot be read: the stored statuses, as before', async () => {
    const saved: SavedAdPlan = { id: PLAN, workspaceId: null, brief: { product: 'x' }, plan: {} as never, prompts: { plan: 'p', enhanced: null }, stills: started }
    const result = await reviewStills({} as SupabaseClient, USER, { planId: PLAN, action: 'show' }, {
      load: vi.fn(async () => saved), readImages: vi.fn(async () => null),
    } as never)
    expect(result.text).toContain('"status":"processing"')
  })
})
