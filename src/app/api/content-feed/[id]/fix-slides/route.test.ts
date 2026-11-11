/**
 * ENG-1849 — POST /api/content-feed/[id]/fix-slides: the "Fix slides" panel's one press. Every check
 * runs before the response (a refusal is definite, nothing painted); the paint runs after it, and its
 * outcome is written on the render it started from, in words for a person.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  user: { id: 'user-1' } as { id: string } | null,
  piece: { id: 'piece-1', client_workspace_id: 'ws-1' } as Record<string, unknown> | null,
  actorOk: true,
  canGenerate: true,
  afterTasks: [] as Array<() => Promise<void>>,
  prepare: vi.fn(),
  apply: vi.fn(),
  recorded: [] as Array<{ variantId: string; patch: Record<string, unknown> | null }>,
  stills: vi.fn(),
  selected: null as Record<string, unknown> | null,
}))
vi.mock('@/lib/content/source-video-stills', async (original) => ({ ...(await original<object>()), deckStillChoices: state.stills }))

vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (task: () => Promise<void>) => { state.afterTasks.push(task) },
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user } }) } }),
  createServiceClient: async () => ({
    from: (table: string) => {
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = () => b
      b.maybeSingle = async () => ({ data: table === 'content_render_variants' ? state.selected : state.piece, error: null })
      return b
    },
  }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: async () => (state.actorOk ? { ok: true } : { ok: false, status: 403 }),
  workspaceActorErrorResponse: () => new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }),
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({
  assertCanGenerate: async () => (state.canGenerate ? null : new Response(JSON.stringify({ error: 'Review only' }), { status: 403 })),
}))
vi.mock('@/lib/content/change-carousel-slides', async () => {
  class CarouselSlideChangeRefusal extends Error {}
  return { CarouselSlideChangeRefusal, prepareCarouselSlideChange: state.prepare, applyCarouselSlideChange: state.apply }
})
vi.mock('@/lib/content/carousel-render-variants', () => ({
  updateCarouselRenderVariantMetadataIf: async (params: { variantId: string; buildPatch: (current: unknown) => Record<string, unknown> | null }) => {
    state.recorded.push({ variantId: params.variantId, patch: params.buildPatch({}) })
    return { applied: true }
  },
}))

import { CarouselSlideChangeRefusal } from '@/lib/content/change-carousel-slides'
import { POST } from './route'

const call = (body: unknown) => POST(
  new Request('http://x/api/content-feed/piece-1/fix-slides', { method: 'POST', body: JSON.stringify(body) }) as never,
  { params: Promise.resolve({ id: 'piece-1' }) },
)
const TARGET = { sourceVariantId: 'v1', positions: [2, 3] }

beforeEach(() => {
  state.user = { id: 'user-1' }
  state.piece = { id: 'piece-1', client_workspace_id: 'ws-1' }
  state.selected = null
  state.actorOk = true
  state.canGenerate = true
  state.afterTasks = []
  state.recorded = []
  state.prepare.mockReset().mockResolvedValue(TARGET)
  state.apply.mockReset().mockResolvedValue({ status: 'rendered', variantId: 'v2', note: 'Fixed slides 2 and 3.' })
})

describe('ENG-1849 — fix-slides', () => {
  it('checks the round, answers 202 at once, then paints and records the new render', async () => {
    const res = await call({ fixes: [{ slide: 2, headline: ' Prices rose again ' }, { slide: 3, newPicture: true }] })
    expect(res.status).toBe(202)
    const answer = await res.json()
    expect(answer).toEqual({ painting: true, round: expect.stringMatching(/^fix-slides:/), slides: [2, 3], fromVariant: expect.any(String) })
    expect(state.prepare).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      workspaceId: 'ws-1',
      contentOutputId: 'piece-1',
      action: 'redo',
      slideFixes: [{ position: 2, words: { headline: 'Prices rose again' } }, { position: 3, newPicture: true }],
      // The reviewer's own words: an exact-copy deck takes them, and their figures pass.
      operatorWords: ' Prices rose again ',
      owner: expect.stringMatching(/^fix-slides:/),
    }))
    expect(state.apply).not.toHaveBeenCalled()
    await state.afterTasks[0]()
    expect(state.apply).toHaveBeenCalledWith(expect.anything(), TARGET, expect.objectContaining({ actorUserId: 'user-1' }))
    expect(state.recorded).toEqual([{ variantId: 'v1', patch: { slide_fix_result: expect.objectContaining({ status: 'made', round: answer.round, slides: [2, 3], variantId: 'v2' }) } }])
  })

  it('an emptied field is not sent (a slide\'s words are changed, never removed)', async () => {
    await call({ fixes: [{ slide: 2, headline: '  ', body: 'New body' }, { slide: 3, headline: '', newPicture: true }] })
    expect(state.prepare.mock.calls[0][1].slideFixes).toEqual([{ position: 2, words: { body: 'New body' } }, { position: 3, newPicture: true }])
  })

  it('a refusal is 422 with its reason in words for a person, and nothing is painted', async () => {
    state.prepare.mockRejectedValueOnce(new CarouselSlideChangeRefusal('Nothing was painted. Slide 2: The slide\'s new headline is 9 words; this slide holds at most 6. Shorten it and call again.'))
    const res = await call({ fixes: [{ slide: 2, headline: 'one two three four five six seven eight nine' }] })
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('Nothing was painted. Slide 2: The slide\'s new headline is 9 words; this slide holds at most 6. Shorten it and try again.')
    expect(state.afterTasks).toHaveLength(0)
  })

  it('a paint that fails is recorded on the render it started from, said to a person', async () => {
    state.apply.mockResolvedValueOnce({ status: 'failed', note: 'Slides 2 and 3 could not be painted (painter timed out). Nothing was changed: the carousel the operator had is still selected.' })
    await call({ fixes: [{ slide: 2, headline: 'A' }, { slide: 3, newPicture: true }] })
    await state.afterTasks[0]()
    expect(state.recorded[0].patch).toEqual({ slide_fix_result: expect.objectContaining({ status: 'failed', message: 'Slides 2 and 3 could not be painted. Nothing was changed: the carousel you had is still selected.' }) })
  })

  it('a paint that throws is recorded as failed, never left "painting"', async () => {
    state.apply.mockRejectedValueOnce(new Error('boom'))
    await call({ fixes: [{ slide: 2, newPicture: true }] })
    await state.afterTasks[0]()
    expect(state.recorded[0].patch).toEqual({ slide_fix_result: expect.objectContaining({ status: 'failed', message: expect.stringMatching(/could not be painted again/) }) })
  })

  it('refuses no slides or more than three, a signed-out caller, someone else\'s carousel, and a review-only person', async () => {
    expect((await call({ fixes: [] })).status).toBe(400)
    expect((await call({ fixes: [1, 2, 3, 4].map((slide) => ({ slide, newPicture: true })) })).status).toBe(400)
    state.user = null
    expect((await call({ fixes: [{ slide: 1, newPicture: true }] })).status).toBe(401)
    state.user = { id: 'user-1' }
    state.actorOk = false
    expect((await call({ fixes: [{ slide: 1, newPicture: true }] })).status).toBe(403)
    state.actorOk = true
    state.canGenerate = false
    expect((await call({ fixes: [{ slide: 1, newPicture: true }] })).status).toBe(403)
    state.piece = null
    expect((await call({ fixes: [{ slide: 1, newPicture: true }] })).status).toBe(404)
    expect(state.prepare).not.toHaveBeenCalled()
  })
})

describe('ENG-1936 step 6 — a still chosen for a slide', () => {
  it('is read from the piece\'s own stored stills and placed as that slide\'s photo', async () => {
    state.piece = { id: 'piece-1', client_workspace_id: 'ws-1', run_id: 'run-1', sources: [{ url: 'https://www.youtube.com/watch?v=D76BdIPTfGw' }] }
    state.stills.mockResolvedValue([{ name: 'still-725.jpg', at: 725, imageUrl: 'https://signed/725.jpg', sourceUrl: 'https://youtu.be/D76BdIPTfGw?t=725', credit: 'Still from X (YouTube)' }])
    const res = await call({ fixes: [{ slide: 2, still: 'still-725.jpg', newPicture: true }] })
    expect(res.status).toBe(202)
    expect(state.stills).toHaveBeenCalledWith(expect.objectContaining({ runId: 'run-1', only: 'still-725.jpg' }))
    expect(state.prepare).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      slideFixes: [{ position: 2, photo: { kind: 'keep_photo', imageUrl: 'https://signed/725.jpg', sourceUrl: 'https://youtu.be/D76BdIPTfGw?t=725', credit: 'Still from X (YouTube)' } }],
    }))
  })

  it('a still that is not stored for the piece, or not a still name at all, paints nothing', async () => {
    state.piece = { id: 'piece-1', client_workspace_id: 'ws-1', run_id: 'run-1', sources: [] }
    state.stills.mockResolvedValue([])
    expect((await call({ fixes: [{ slide: 2, still: 'still-9.jpg' }] })).status).toBe(422)
    expect((await call({ fixes: [{ slide: 2, still: '../other/still-9.jpg' }] })).status).toBe(400)
    expect(state.prepare).not.toHaveBeenCalled()
  })
})

describe('ENG-1936 step 6 — one still, one slide (staging, 5 Nov: slide 4\'s still chosen for slide 2 came back as artwork)', () => {
  const STILL = { name: 'still-2440.jpg', at: 2440, imageUrl: 'https://signed/2440.jpg', sourceUrl: 'https://youtu.be/D76BdIPTfGw?t=2440', credit: 'Still from X (YouTube)' }
  beforeEach(() => {
    state.piece = { id: 'piece-1', client_workspace_id: 'ws-1', run_id: 'run-1', sources: [] }
    state.stills.mockResolvedValue([STILL])
    state.selected = { render_metadata: { slides: [{ position: 4, content_asset: { asset_type: 'real_photo', source_url: STILL.sourceUrl } }] } }
  })

  it('a still another slide shows is refused before anything is painted, naming the slide', async () => {
    const res = await call({ fixes: [{ slide: 2, still: 'still-2440.jpg' }] })
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('That still is already on slide 4. A still goes on one slide only: choose a different one.')
    expect(state.prepare).not.toHaveBeenCalled()
  })

  it('moving it off a slide being fixed in the same round is allowed; the same still on two slides is not', async () => {
    expect((await call({ fixes: [{ slide: 2, still: 'still-2440.jpg' }, { slide: 4, newPicture: true }] })).status).toBe(202)
    state.selected = null
    expect((await call({ fixes: [{ slide: 2, still: 'still-2440.jpg' }, { slide: 3, still: 'still-2440.jpg' }] })).status).toBe(422)
  })
})
