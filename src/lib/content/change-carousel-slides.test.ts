import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const mocks = vi.hoisted(() => ({
  render: vi.fn(),
  select: vi.fn(),
  enforceLessons: vi.fn(),
  persistLesson: vi.fn(),
  refreshLessons: vi.fn(),
  edited: vi.fn(),
  /** The fake's tables, for the render-metadata compare-and-set below. */
  variants: [] as Array<Record<string, unknown>>,
}))

vi.mock('@/lib/content/render-ai-reference-carousel', () => ({ renderAiReferenceCarouselForRun: mocks.render }))
vi.mock('@/lib/compliance/gate', () => ({ onContentEdited: mocks.edited }))
vi.mock('@/lib/content/carousel-render-variants', () => ({
  updateCarouselRenderVariantMetadataIf: async (params: { variantId: string; buildPatch: (current: { renderMetadata: Record<string, unknown> }) => Record<string, unknown> | null }) => {
    const row = mocks.variants.find((variant) => variant.id === params.variantId)!
    const patch = params.buildPatch({ renderMetadata: row.render_metadata as Record<string, unknown> })
    if (patch) row.render_metadata = { ...(row.render_metadata as Record<string, unknown>), ...patch }
    return { variant: row, applied: Boolean(patch) }
  },
}))
vi.mock('@/lib/learning/lesson-check', async (original) => ({
  ...(await original<typeof import('@/lib/learning/lesson-check')>()),
  enforceLessonsOnCarouselCopy: mocks.enforceLessons,
  persistLessonCheck: mocks.persistLesson,
  refreshLessonCheckAfterRender: mocks.refreshLessons,
}))

import { carouselCopyFingerprint } from '@/lib/content/carousel-no-photo-slides'
import { buildNumberPool } from '@/lib/content/source-numbers'
import {
  applyCarouselSlideChange,
  carouselSlideChangeRequest,
  carouselSlideChangeResultData,
  CarouselSlideChangeRefusal,
  prepareCarouselSlideChange,
} from './change-carousel-slides'

const WORKSPACE = 'cb2926c0-0006-403f-b9ac-ff6903e46287'
const PIECE = '15ffa146-e407-44f4-96e7-55ad1039ea78'
const SOURCE = 'b5ddcd44-f0d9-431e-9621-de95b108daf8'
const NEW_VARIANT = '00000000-0000-4000-8000-0000000000aa'
const OWNER = 'effect-1'

type Row = Record<string, unknown>

/** An in-memory service client: `content_outputs` and `content_render_variants`, eq filters, updates. */
function fakeClient(tables: { content_outputs: Row[]; content_render_variants: Row[] }) {
  const updates: Array<{ table: string; patch: Row; filters: Array<[string, unknown]> }> = []
  const from = (table: keyof typeof tables) => {
    const filters: Array<[string, unknown]> = []
    let patch: Row | null = null
    const rows = () => tables[table].filter((row) => filters.every(([column, value]) => row[column] === value))
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => { filters.push([column, value]); return query },
      update: (next: Row) => { patch = next; return query },
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (resolve: (value: { error: null }) => void) => {
        if (patch) {
          updates.push({ table, patch, filters: [...filters] })
          for (const row of rows()) Object.assign(row, patch)
        }
        resolve({ error: null })
      },
    }
    return query
  }
  mocks.variants = tables.content_render_variants
  const rpc = async (name: string, args: Row) => {
    const error = await mocks.select(name, args)
    if (!error) {
      for (const row of tables.content_render_variants) row.is_selected = row.id === args.p_variant_id
    }
    return { error: error ?? null }
  }
  return { client: { from, rpc } as unknown as SupabaseClient, updates, tables }
}

const sources = [{ title: 'Report', excerpt: 'Torchlight shipped 327 pieces this quarter.' }]
function storedCopy(overrides: Row = {}) {
  const slides = [1, 2, 3].map((position) => ({
    position,
    content: { headline: `Headline ${position}`, body: `Body ${position}.`, image_url: `https://img/${position}.png` },
    copy_policy: { archetype_role: position === 1 ? 'cover' : 'photo_explainer', headline: { max_words: 6 }, body: { max_words: 30 } },
  }))
  return {
    caption: 'Caption.',
    copy_meaning: { version: 1, totalSlides: 3, painted: true },
    number_check: { version: 1, status: 'passed', pool: buildNumberPool({ sources, operatorTexts: [] }), allowedYears: [2025, 2026, 2027] },
    slides,
    ...overrides,
  }
}

function world(options: { copy?: Row; variant?: Row; piece?: Row } = {}) {
  const copy = options.copy ?? storedCopy()
  return fakeClient({
    content_outputs: [{ id: PIECE, run_id: 'run-1', is_current: true, client_workspace_id: WORKSPACE, carousel_copy: copy, review_status: 'pending_review', lesson_check: null, ...options.piece }],
    content_render_variants: [{
      id: SOURCE, run_id: 'run-1', content_output_id: PIECE, client_workspace_id: WORKSPACE, method: 'ai_reference', status: 'needs_review', is_selected: true,
      image_urls: ['https://img/1.png', 'https://img/2.png', 'https://img/3.png'],
      render_metadata: { copy_fingerprint: carouselCopyFingerprint(copy) },
      ...options.variant,
    }],
  })
}

const add = (overrides: Record<string, unknown> = {}) => carouselSlideChangeRequest({
  content_output_id: PIECE,
  action: 'add',
  new_slides: [{ headline: 'One more thing', body: 'Torchlight shipped 327 pieces, and we are just getting started.' }],
  operator_words: 'add one slide at the end saying One more thing: Torchlight shipped 327 pieces, and we are just getting started.',
  ...overrides,
}, WORKSPACE, OWNER)

beforeEach(() => {
  vi.clearAllMocks()
  mocks.enforceLessons.mockResolvedValue(null)
  mocks.select.mockResolvedValue(null)
  mocks.render.mockResolvedValue({
    ok: true, rendered: 4, total: 4, imageUrls: ['https://img/1.png', 'https://img/2.png', 'https://img/3.png', 'https://img/new-4.png'],
    variant: { id: NEW_VARIANT, qaSnapshot: { reasonCodes: ['ai_generated_whole_slide'] } },
  })
})

async function refusal(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(() => null, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(CarouselSlideChangeRefusal)
  return (error as Error).message
}

describe('ENG-976 — "add one slide at the end": the same piece, a new version, every other slide untouched', () => {
  it('paints only the new slide, then saves the deck with it and selects the new version (the terminal state is reached)', async () => {
    const { client, tables, updates } = world()
    const target = await prepareCarouselSlideChange(client, add())
    expect(target).toMatchObject({ action: 'add', positions: [4], sourceVariantId: SOURCE, added: { insertAfter: 3, keptFrom: [1, 2, 3, null] } })
    // Nothing is saved before the paint.
    expect(updates).toEqual([])

    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(mocks.render).toHaveBeenCalledWith(expect.objectContaining({
      runId: 'run-1',
      expectedWorkspaceId: WORKSPACE,
      repaint: expect.objectContaining({ sourceVariantId: SOURCE, positions: [4], artwork: false, added: expect.objectContaining({ keptFrom: [1, 2, 3, null] }) }),
    }))
    const saved = tables.content_outputs[0].carousel_copy as { slides: Array<{ position: number; content: Row }>; copy_meaning: Row; caption: string }
    expect(saved.slides.map((slide) => slide.position)).toEqual([1, 2, 3, 4])
    expect(saved.slides[3].content).toMatchObject({ headline: 'One more thing' })
    expect(saved.slides.slice(0, 3)).toEqual(storedCopy().slides)
    expect(saved.copy_meaning).toMatchObject({ totalSlides: 4 })
    expect(saved.caption).toBe('Caption.')
    expect(mocks.select).toHaveBeenCalledWith('select_content_render_variant', { p_variant_id: NEW_VARIANT })
    expect(mocks.edited).toHaveBeenCalledWith(client, PIECE, 'user-1')
    // The render is free for the next change once this one is done.
    expect((tables.content_render_variants[0].render_metadata as Row).slide_change_claim).toBeNull()
    expect(mocks.refreshLessons).toHaveBeenCalledWith(client, { contentOutputId: PIECE, workspaceId: WORKSPACE })
    expect(outcome).toMatchObject({ status: 'rendered', variantId: NEW_VARIANT, slideCount: 4 })
    expect(outcome.note).toContain('every other slide is exactly as it was')
    expect(carouselSlideChangeResultData(target, outcome)).toEqual({
      contentOutputId: PIECE, sourceVariantId: SOURCE, action: 'add', slides: [4], status: 'rendered', variantId: NEW_VARIANT,
      slideCount: 4, renderedCount: 4, expectedCount: 4, note: outcome.note,
    })
  })

  it('staging — "at the end" stays the end even when the model sends a place the operator never named', async () => {
    const { client } = world()
    const target = await prepareCarouselSlideChange(client, add({ insert_after: 1 }))
    expect(target).toMatchObject({ positions: [4], added: { insertAfter: 3, keptFrom: [1, 2, 3, null] } })
    const named = await prepareCarouselSlideChange(world().client, add({ insert_after: 1, operator_words: 'add one slide after slide 1 saying One more thing: Torchlight shipped 327 pieces, and we are just getting started.' }))
    expect(named).toMatchObject({ positions: [2], added: { insertAfter: 1 } })
  })

  it('a deck that ends on its brand end card gets the new slide before it', async () => {
    const copy = storedCopy({ copy_meaning: { version: 1, totalSlides: 3, endCard: true } })
    const { client } = world({ copy })
    const target = await prepareCarouselSlideChange(client, add())
    expect(target).toMatchObject({ positions: [3], added: { insertAfter: 2, keptFrom: [1, 2, null, 3] } })
  })

  it('a render that fails changes nothing: the old version stays selected and the words stay as they were', async () => {
    mocks.render.mockResolvedValue({ ok: false, rendered: 3, total: 4, imageUrls: [], error: 'painter timed out', variant: { id: NEW_VARIANT, qaSnapshot: null } })
    const { client, tables, updates } = world()
    const outcome = await applyCarouselSlideChange(client, await prepareCarouselSlideChange(client, add()), { actorUserId: 'user-1' })
    expect(outcome).toMatchObject({ status: 'failed' })
    expect(outcome.note).toContain('Nothing was changed')
    expect(updates).toEqual([])
    expect(tables.content_outputs[0].carousel_copy).toEqual(storedCopy())
    expect(mocks.select).not.toHaveBeenCalled()
  })

  it('words edited while it painted: the new render is retired, never applied', async () => {
    const { client, tables } = world()
    const target = await prepareCarouselSlideChange(client, add())
    tables.content_outputs[0].carousel_copy = storedCopy({ slides: storedCopy().slides.map((slide) => ({ ...slide, content: { ...slide.content, body: 'Edited.' } })) })
    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(outcome.status).toBe('failed')
    expect(mocks.select).not.toHaveBeenCalled()
    expect((tables.content_render_variants[0] as Row).is_selected).toBe(true)
  })

  it('a selection that fails puts the words back, so the version still selected matches them', async () => {
    mocks.select.mockResolvedValue({ message: 'render variant is incomplete' })
    const { client, tables } = world()
    const outcome = await applyCarouselSlideChange(client, await prepareCarouselSlideChange(client, add()), { actorUserId: 'user-1' })
    expect(outcome.status).toBe('failed')
    expect(tables.content_outputs[0].carousel_copy).toEqual(storedCopy())
  })

  it('ENG-987 — a figure in neither the sources nor the operator\'s words is refused before anything is painted', async () => {
    const { client } = world()
    const message = await refusal(prepareCarouselSlideChange(client, add({
      new_slides: [{ headline: 'One more thing', body: 'Reach grew 41% this quarter.' }],
      operator_words: 'add a slide about how reach grew',
    })))
    expect(message).toContain('"41%"')
    expect(mocks.enforceLessons).not.toHaveBeenCalled()
  })

  it('ENG-987 — the operator\'s own figure passes, and the saved number check carries it for the gates', async () => {
    const { client, tables } = world()
    const target = await prepareCarouselSlideChange(client, add({
      new_slides: [{ headline: 'One more thing', body: 'Reach grew 41% this quarter.' }],
      operator_words: 'add one slide at the end saying reach grew 41% this quarter',
    }))
    await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    const { numberCheckHold } = await import('@/lib/content/source-numbers')
    expect(numberCheckHold(tables.content_outputs[0].carousel_copy)).toEqual([])
  })

  it('ENG-975 — on an exact-copy deck, words the operator did not write are refused', async () => {
    const { client } = world({ copy: storedCopy({ copy_meaning: { version: 1, totalSlides: 3, exactCopy: true } }) })
    const message = await refusal(prepareCarouselSlideChange(client, add({
      new_slides: [{ headline: 'One more thing', body: 'We are only getting started.' }],
    })))
    expect(message).toContain('their own words')
  })

  it('ENG-989 — the client\'s lessons are checked on the new slide alone; a rewrite of it is what is painted, and its record joins the piece\'s', async () => {
    mocks.enforceLessons.mockImplementation(async ({ carouselCopy }: { carouselCopy: { slides: Array<{ content: Row }> } }) => {
      expect(carouselCopy.slides).toHaveLength(1)
      return {
        carouselCopy: { ...carouselCopy, slides: [{ ...carouselCopy.slides[0], content: { ...carouselCopy.slides[0].content, headline: 'One more' } }] },
        record: { version: 1, status: 'repaired', checkedAt: 'x', lessonIds: ['l-1'], bans: [], initialViolations: [], violations: [], rewritten: { caption: false, slides: [1] }, notJudged: 0, failureReason: null, copyFingerprint: 'x' },
      }
    })
    const { client } = world()
    const target = await prepareCarouselSlideChange(client, add())
    expect((target.added!.carouselCopy.slides as Array<{ content: Row }>)[3].content.headline).toBe('One more')
    await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(mocks.persistLesson).toHaveBeenCalledWith(client, PIECE, expect.objectContaining({ status: 'repaired', rewritten: { caption: false, slides: [4] } }))
  })
})

describe('review round 1 — applying the change', () => {
  it('a compliance hook that fails AFTER the selection never undoes it', async () => {
    mocks.edited.mockRejectedValue(new Error('version moved'))
    const { client, tables } = world()
    const outcome = await applyCarouselSlideChange(client, await prepareCarouselSlideChange(client, add()), { actorUserId: 'user-1' })
    expect(outcome.status).toBe('rendered')
    expect((tables.content_outputs[0].carousel_copy as { slides: unknown[] }).slides).toHaveLength(4)
  })

  it('a paint that ends too close to the time limit is not applied: no half-applied piece', async () => {
    const { client, tables, updates } = world()
    const target = await prepareCarouselSlideChange(client, add())
    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1', deadlineAt: Date.now() + 5_000 })
    expect(outcome.status).toBe('failed')
    expect(tables.content_outputs[0].carousel_copy).toEqual(storedCopy())
    expect(updates.filter((update) => update.table === 'content_outputs')).toEqual([])
    expect(mocks.select).not.toHaveBeenCalled()
  })

  it('a second change while one is painting is refused before anything is spent; the same effect\'s replay is not', async () => {
    const { client } = world()
    await prepareCarouselSlideChange(client, add())
    const other = carouselSlideChangeRequest({ content_output_id: PIECE, action: 'redo', slides: [2] }, WORKSPACE, 'effect-2')
    expect(await refusal(prepareCarouselSlideChange(client, other))).toContain('still being painted')
    await expect(prepareCarouselSlideChange(client, add())).resolves.toMatchObject({ action: 'add' })
  })

  it('a refusal after the hold was taken lets it go', async () => {
    mocks.enforceLessons.mockRejectedValue(new CarouselSlideChangeRefusal('lessons refused'))
    const { client, tables } = world()
    await expect(prepareCarouselSlideChange(client, add())).rejects.toThrow('lessons refused')
    expect((tables.content_render_variants[0].render_metadata as Row).slide_change_claim).toBeNull()
  })

  it('a Graphic, or an earlier version of the piece, is refused', async () => {
    expect(await refusal(prepareCarouselSlideChange(world({ copy: storedCopy({ picture_brief: { subject: 'x' } }) }).client, add()))).toContain('not a carousel')
    expect(await refusal(prepareCarouselSlideChange(world({ piece: { is_current: false } }).client, add()))).toContain('earlier version')
  })

  it('a new slide that came out text-only is named, with the way to paint artwork for it', async () => {
    mocks.render.mockResolvedValue({
      ok: true, rendered: 4, total: 4, imageUrls: [],
      variant: { id: NEW_VARIANT, qaSnapshot: null, renderMetadata: { slides: [{ position: 4, reason_codes: ['no_real_photo_text_only'] }] } },
    })
    const { client } = world()
    const outcome = await applyCarouselSlideChange(client, await prepareCarouselSlideChange(client, add()), { actorUserId: 'user-1' })
    expect(outcome.note).toContain('Slide 4 came out text-only')
    expect(outcome.note).toContain('resolve_no_photo_slides')
  })
})

describe('ENG-453 — "redo slide 2": only that slide is repainted', () => {
  it('a slide that was artwork on a "no illustrations" deck is redone as artwork', async () => {
    const { client } = world({ variant: { render_metadata: { copy_fingerprint: carouselCopyFingerprint(storedCopy()), slides: [{ position: 2, reason_codes: ['no_real_photo_artwork_chosen'] }] } } })
    mocks.render.mockResolvedValue({ ok: true, rendered: 3, total: 3, imageUrls: [], variant: { id: NEW_VARIANT, qaSnapshot: null } })
    const target = await prepareCarouselSlideChange(client, carouselSlideChangeRequest({ content_output_id: PIECE, action: 'redo', slides: [2, 3] }, WORKSPACE, OWNER))
    expect(target.artworkPositions).toEqual([2])
    await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(mocks.render.mock.calls[0][0].repaint).toMatchObject({ positions: [2, 3], artworkPositions: [2] })
  })

  it('repaints the named slide from the same words, asking for a different picture by default', async () => {
    const { client, tables } = world()
    mocks.render.mockResolvedValue({ ok: true, rendered: 3, total: 3, imageUrls: [], variant: { id: NEW_VARIANT, qaSnapshot: null } })
    const target = await prepareCarouselSlideChange(client, carouselSlideChangeRequest({ content_output_id: PIECE, action: 'redo', slides: [2] }, WORKSPACE, OWNER))
    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(mocks.render).toHaveBeenCalledWith(expect.objectContaining({
      repaint: { sourceVariantId: SOURCE, positions: [2], artwork: false, avoidRedonePhotos: true },
    }))
    // The words are not touched by a redo.
    expect(tables.content_outputs[0].carousel_copy).toEqual(storedCopy())
    expect(mocks.select).toHaveBeenCalledWith('select_content_render_variant', { p_variant_id: NEW_VARIANT })
    expect(mocks.enforceLessons).not.toHaveBeenCalled()
    // ENG-1010 — the redone slide may now carry its photo, or have lost it: the picture lessons are read again.
    expect(mocks.refreshLessons).toHaveBeenCalledWith(client, { contentOutputId: PIECE, workspaceId: WORKSPACE })
    expect(outcome).toMatchObject({ status: 'rendered', slideCount: 3 })
    expect(outcome.note).toContain('Redid slide 2')
  })

  it('keeps the picture when asked to', async () => {
    const { client } = world()
    mocks.render.mockResolvedValue({ ok: true, rendered: 3, total: 3, imageUrls: [], variant: { id: NEW_VARIANT, qaSnapshot: null } })
    const target = await prepareCarouselSlideChange(client, carouselSlideChangeRequest({ content_output_id: PIECE, action: 'redo', slides: [2], different_picture: false }, WORKSPACE, OWNER))
    await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(mocks.render.mock.calls[0][0].repaint).not.toHaveProperty('avoidRedonePhotos')
  })

  it('a slide the deck does not have is refused', async () => {
    const { client } = world()
    expect(await refusal(prepareCarouselSlideChange(client, carouselSlideChangeRequest({ content_output_id: PIECE, action: 'redo', slides: [7] }, WORKSPACE, OWNER))))
      .toContain('has 3 slides')
  })
})

describe('ENG-976 + ENG-453 — refused before anything is spent', () => {
  it.each([
    ['a real-photos (layered) render', { variant: { method: 'html_css' } }, 'painted carousel'],
    ['a render no longer selected (named by id)', { variant: { is_selected: false }, variantId: SOURCE }, 'no longer the one selected'],
    ['no selected render at all', { variant: { is_selected: false } }, 'no selected render'],
    ['words edited since the render', { variant: { render_metadata: { copy_fingerprint: 'stale' } } }, 'edited after'],
    ['a published piece', { piece: { review_status: 'published' } }, 'already published'],
    ['a render missing a slide', { variant: { image_urls: ['https://img/1.png', '', 'https://img/3.png'] } }, 'missing a slide'],
    ['an artwork change still in flight', { variant: { render_metadata: { no_photo_claim: { owner: 'e', slides: [2], state: 'submitted', claimed_by: 'u', claimed_at: new Date().toISOString(), expires_at: new Date().toISOString() } } } }, 'still being carried out'],
  ])('%s', async (_name, options, said) => {
    const { client } = world(options as Parameters<typeof world>[0])
    const variantId = (options as { variantId?: string }).variantId
    expect(await refusal(prepareCarouselSlideChange(client, add(variantId ? { variant_id: variantId } : {})))).toContain(said)
    expect(mocks.render).not.toHaveBeenCalled()
    expect(mocks.enforceLessons).not.toHaveBeenCalled()
  })
})
