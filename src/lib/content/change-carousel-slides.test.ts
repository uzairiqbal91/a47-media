import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'

const mocks = vi.hoisted(() => ({
  render: vi.fn(),
  select: vi.fn(),
  enforceLessons: vi.fn(),
  persistLesson: vi.fn(),
  refreshLessons: vi.fn(),
  edited: vi.fn(),
  /** The fake's tables, for the render-metadata compare-and-set below. */
  variants: [] as Array<Record<string, unknown>>,
  /** ENG-1598 — how many render-metadata loads fail next, the way production's did (an error with no message). */
  metadataFailures: 0,
}))

vi.mock('@/lib/content/render-ai-reference-carousel', () => ({ renderAiReferenceCarouselForRun: mocks.render }))
vi.mock('@/lib/compliance/gate', () => ({ onContentEdited: mocks.edited }))
vi.mock('@/lib/content/carousel-render-variants', () => ({
  updateCarouselRenderVariantMetadataIf: async (params: { variantId: string; buildPatch: (current: { renderMetadata: Record<string, unknown> }) => Record<string, unknown> | null }) => {
    if (mocks.metadataFailures > 0) {
      mocks.metadataFailures -= 1
      throw new Error('render variant metadata load failed: undefined')
    }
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

import { TOOL_OUTPUT_SCHEMAS, TOOL_SAFE_OUTPUT_CONTRACTS } from '@/lib/agent/tool-output-contracts'
import { carouselCopyFingerprint } from '@/lib/content/carousel-no-photo-slides'
import { NO_REAL_PHOTO_TEXT_ONLY_CODE } from '@/lib/content/carousel-qa-snapshot'
import { buildNumberPool } from '@/lib/content/source-numbers'
import {
  realPhotoPositions,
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
function fakeClient(tables: { content_outputs: Row[]; content_render_variants: Row[]; runs?: Row[] }, files: Record<string, Buffer> = {}) {
  const updates: Array<{ table: string; patch: Row; filters: Array<[string, unknown]> }> = []
  /** ENG-1598 — how many single-row reads of a table fail next, with an error that carries no message. */
  const failReads: Partial<Record<string, number>> = {}
  /** ENG-1598 review — how many updates of a table fail next, the same way. */
  const failUpdates: Partial<Record<string, number>> = {}
  const readHooks: { onRead?: (table: string) => void } = {}
  const from = (table: keyof typeof tables) => {
    const filters: Array<[string, unknown]> = []
    let patch: Row | null = null
    const rows = () => (tables[table] ?? []).filter((row) => filters.every(([column, value]) => row[column] === value))
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => { filters.push([column, value]); return query },
      update: (next: Row) => { patch = next; return query },
      maybeSingle: async () => {
        readHooks.onRead?.(table)
        if ((failReads[table] ?? 0) > 0) {
          failReads[table]! -= 1
          return { data: null, error: {} }
        }
        return { data: rows()[0] ?? null, error: null }
      },
      then: (resolve: (value: { error: Row | null }) => void) => {
        if (patch && (failUpdates[table] ?? 0) > 0) {
          failUpdates[table]! -= 1
          resolve({ error: {} })
          return
        }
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
    // ENG-2325 — as the database does it: the writer's copy, with the caption saved at that moment.
    if (name === 'write_carousel_copy') {
      const row = tables.content_outputs.find((candidate) => candidate.id === args.p_output_id && (!args.p_workspace_id || candidate.client_workspace_id === args.p_workspace_id))
      if (!row) return { data: false, error: null }
      const saved = row.carousel_copy as Row
      const copy = { ...(args.p_copy as Row), ...(saved && 'caption' in saved ? { caption: saved.caption } : {}) }
      updates.push({ table: 'content_outputs', patch: { carousel_copy: copy }, filters: [['id', args.p_output_id]] })
      row.carousel_copy = copy
      return { data: true, error: null }
    }
    const error = await mocks.select(name, args)
    if (!error) {
      for (const row of tables.content_render_variants) row.is_selected = row.id === args.p_variant_id
    }
    return { error: error ?? null }
  }
  // ENG-921 — the operator's uploads, by `bucket/path`.
  const storage = {
    from: (bucket: string) => ({
      download: async (path: string) => (files[`${bucket}/${path}`]
        ? { data: new Blob([new Uint8Array(files[`${bucket}/${path}`])]), error: null }
        : { data: null, error: { message: 'Object not found' } }),
    }),
  }
  return { client: { from, rpc, storage } as unknown as SupabaseClient, updates, tables, failReads, failUpdates, readHooks }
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

function world(options: { copy?: Row; variant?: Row; piece?: Row; runMetadata?: Row; files?: Record<string, Buffer> } = {}) {
  const copy = options.copy ?? storedCopy()
  return fakeClient({
    runs: [{ id: 'run-1', metadata: options.runMetadata ?? {} }],
    content_outputs: [{ id: PIECE, run_id: 'run-1', is_current: true, client_workspace_id: WORKSPACE, carousel_copy: copy, review_status: 'pending_review', lesson_check: null, ...options.piece }],
    content_render_variants: [{
      id: SOURCE, run_id: 'run-1', content_output_id: PIECE, client_workspace_id: WORKSPACE, method: 'ai_reference', status: 'needs_review', is_selected: true,
      image_urls: ['https://img/1.png', 'https://img/2.png', 'https://img/3.png'],
      render_metadata: { copy_fingerprint: carouselCopyFingerprint(copy) },
      ...options.variant,
    }],
  }, options.files)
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
  mocks.metadataFailures = 0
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

describe('ENG-1256 — a new generation appends a version and keeps the reject', () => {
  it('leaves the client’s feedback on v1 and records v2 as its own version', async () => {
    const { client, tables } = world({
      piece: {
        review_status: 'rejected',
        rejection_reason: 'This is too long: cut the last line',
        version_number: 1,
        created_at: '2026-10-13T09:00:00.000Z',
      },
    })
    const outcome = await applyCarouselSlideChange(client, await prepareCarouselSlideChange(client, add()), { actorUserId: 'user-1' })
    expect(outcome.status).toBe('rendered')
    const row = tables.content_outputs[0]
    expect(row.rejection_reason).toBeNull()
    expect(row.version_number).toBe(2)
    expect(row.content_log).toMatchObject([
      { version: 1, rejection: { issue: 'Too long', feedback: 'cut the last line' } },
      { version: 2, rejection: null, changed: 'Added slide 4.', key: `variant:${NEW_VARIANT}` },
    ])
  })
})

describe('ENG-2325 — a caption edit and a slide change never undo each other', () => {
  it('a caption saved while the slides were painted and applied survives the change', async () => {
    const { client, tables } = world()
    const target = await prepareCarouselSlideChange(client, add())
    // The edit lands after the change read the piece, right before its write.
    const rpc = client.rpc.bind(client) as unknown as (name: string, args: Row) => Promise<unknown>
    ;(client as unknown as { rpc: unknown }).rpc = async (name: string, args: Row) => {
      if (name === 'write_carousel_copy') tables.content_outputs[0].carousel_copy = { ...(tables.content_outputs[0].carousel_copy as Row), caption: 'Edited by staff.' }
      return rpc(name, args)
    }
    expect((await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })).status).toBe('rendered')
    const saved = tables.content_outputs[0].carousel_copy as { caption: string; slides: unknown[] }
    expect(saved.caption).toBe('Edited by staff.')
    expect(saved.slides).toHaveLength(4)
  })

  it('a caption edit does not refuse the slide change: the fingerprint is the slides only', async () => {
    const { client, tables } = world()
    const target = await prepareCarouselSlideChange(client, add())
    tables.content_outputs[0].carousel_copy = { ...(tables.content_outputs[0].carousel_copy as Row), caption: 'Edited during the paint.' }
    expect((await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })).status).toBe('rendered')
    expect(tables.content_outputs[0].carousel_copy).toMatchObject({ caption: 'Edited during the paint.' })
  })

  it('putting the words back after a failed selection keeps the edited caption too', async () => {
    const { client, tables } = world()
    const target = await prepareCarouselSlideChange(client, add())
    mocks.select.mockImplementation(async () => {
      tables.content_outputs[0].carousel_copy = { ...(tables.content_outputs[0].carousel_copy as Row), caption: 'Edited by staff.' }
      return { message: 'nope' }
    })
    expect((await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })).status).toBe('failed')
    const saved = tables.content_outputs[0].carousel_copy as { caption: string; slides: unknown[] }
    expect(saved.caption).toBe('Edited by staff.')
    expect(saved.slides).toHaveLength(3)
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

describe('ENG-921 — a photo for one slide of a carousel already made: the operator\'s own, or a search again', () => {
  const PHOTO = `agent-chat-attachments/${WORKSPACE}/photo.jpg`
  const image = (width: number, height: number, format: 'jpeg' | 'png' = 'jpeg') => sharp({ create: { width, height, channels: 3, background: '#808080' } })[format]().toBuffer()
  const redo = (args: Record<string, unknown>) => carouselSlideChangeRequest({ content_output_id: PIECE, action: 'redo', ...args }, WORKSPACE, OWNER)
  /** The new render's record: what the desk did on each slide. */
  const rendered = (slides: Row[]) => ({ ok: true, rendered: 1, total: 1, imageUrls: [], variant: { id: NEW_VARIANT, qaSnapshot: null, renderMetadata: { slides } } })

  it('"use this photo on slide 2": the photo rides on the render copy for slide 2 only; once it is on the slide, the new version is selected', async () => {
    const { client, tables } = world({ files: { [PHOTO]: await image(1200, 900) } })
    const target = await prepareCarouselSlideChange(client, redo({ slides: [2], own_photo_path: PHOTO }))
    expect(target.photo).toMatchObject({ kind: 'operator_photo', requests: [{ position: 2, request: { kind: 'operator_photo', ref: PHOTO } }] })
    mocks.render.mockResolvedValue(rendered([{ position: 2, photo_desk: { outcome: 'placed', operator_supplied: true, candidate_id: 'operator-photo-1', source_url: PHOTO } }]))
    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    const repaint = mocks.render.mock.calls[0][0].repaint
    expect(repaint).toMatchObject({ sourceVariantId: SOURCE, positions: [2], artwork: false, added: { keptFrom: [1, null, 3] } })
    // Review round 1 — their photo goes on even when it is the one the slide showed before.
    expect(repaint).not.toHaveProperty('avoidRedonePhotos')
    const slides = repaint.added.carouselCopy.slides as Row[]
    expect(slides[1].photo_request).toEqual({ kind: 'operator_photo', ref: PHOTO })
    expect(slides[0]).not.toHaveProperty('photo_request')
    // The copy itself is not saved by a redo, and carries no request.
    expect(tables.content_outputs[0].carousel_copy).toEqual(storedCopy())
    expect(mocks.select).toHaveBeenCalledWith('select_content_render_variant', { p_variant_id: NEW_VARIANT })
    expect(outcome).toMatchObject({ status: 'rendered', variantId: NEW_VARIANT })
    expect(outcome.note).toContain("Slide 2 now shows the operator's own photo, placed as they gave it (never redrawn).")
  })

  it('the photo did not land on its slide (or another of the operator\'s photos did): nothing is applied, and the note says so', async () => {
    const { client, tables } = world({ files: { [PHOTO]: await image(1200, 900) } })
    const target = await prepareCarouselSlideChange(client, redo({ slides: [2], own_photo_path: PHOTO }))
    mocks.render.mockResolvedValue(rendered([{ position: 2, photo_desk: { outcome: 'placed', operator_supplied: true, candidate_id: 'operator-photo-1', source_url: `agent-chat-attachments/${WORKSPACE}/older.jpg` } }]))
    expect((await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })).status).toBe('failed')
    const again = await prepareCarouselSlideChange(client, redo({ slides: [2], own_photo_path: PHOTO }))
    mocks.render.mockResolvedValue(rendered([{ position: 2, photo_desk: { outcome: 'no_photo_passed', considered: 0, rejected: [] } }]))
    const outcome = await applyCarouselSlideChange(client, again, { actorUserId: 'user-1' })
    expect(outcome.status).toBe('failed')
    expect(outcome.note).toContain("The operator's photo could not be placed on slide 2")
    expect(mocks.select).not.toHaveBeenCalled()
    expect(tables.content_render_variants[0].is_selected).toBe(true)
  })

  it('ENG-979 follow-up — the piece\'s own attached logo named as the photo: the redo goes ahead with no photo (the logo is stamped)', async () => {
    const logo = `agent-chat-attachments/${WORKSPACE}/small.png`
    const files = { [logo]: await image(500, 400, 'png') }
    const { client } = world({ files, runMetadata: { format_intent: { modality: 'carousel', description: 'x', operatorLogo: logo } } })
    const target = await prepareCarouselSlideChange(client, redo({ slides: [1], own_photo_path: logo }))
    expect(target.photo).toBeUndefined()
    // Any other small upload is still refused.
    const other = world({ files, runMetadata: { format_intent: { modality: 'carousel', description: 'x', operatorLogo: `agent-chat-attachments/${WORKSPACE}/other.png` } } })
    expect(await refusal(prepareCarouselSlideChange(other.client, redo({ slides: [1], own_photo_path: logo })))).toContain('too small for a slide')
  })

  it('checks the photo before anything is painted: not ours, missing, not an image, too small, two slides, with a search, illustrations only, the end card', async () => {
    const files = { [PHOTO]: await image(1200, 900), [`agent-chat-attachments/${WORKSPACE}/small.png`]: await image(500, 400, 'png'), [`agent-chat-attachments/${WORKSPACE}/note.txt`]: Buffer.from('not an image') }
    const { client } = world({ files })
    expect(await refusal(prepareCarouselSlideChange(client, redo({ slides: [2], own_photo_path: 'agent-chat-attachments/another-workspace/photo.jpg' })))).toContain("is not one of this workspace's own uploads")
    expect(await refusal(prepareCarouselSlideChange(client, redo({ slides: [2], own_photo_path: `agent-chat-attachments/${WORKSPACE}/gone.jpg` })))).toContain('could not be read')
    expect(await refusal(prepareCarouselSlideChange(client, redo({ slides: [2], own_photo_path: `agent-chat-attachments/${WORKSPACE}/note.txt` })))).toContain('is not a photo the slide can show')
    expect(await refusal(prepareCarouselSlideChange(client, redo({ slides: [2], own_photo_path: `agent-chat-attachments/${WORKSPACE}/small.png` })))).toContain('too small for a slide (500×400 pixels')
    expect(await refusal(prepareCarouselSlideChange(client, redo({ slides: [2, 3], own_photo_path: PHOTO })))).toContain('goes on ONE slide')
    // Staging 2 Oct — their attached photo's path beside a search or a subject: their photo wins, nothing is searched.
    expect(carouselSlideChangeRequest({ content_output_id: PIECE, action: 'redo', slides: [2], own_photo_path: PHOTO, search_again: true, photo_subject: 'Huawei phone' }, WORKSPACE, OWNER))
      .toMatchObject({ operatorPhoto: PHOTO })
    expect(carouselSlideChangeRequest({ content_output_id: PIECE, action: 'redo', slides: [2], own_photo_path: PHOTO, search_again: true, photo_subject: 'Huawei phone' }, WORKSPACE, OWNER))
      .not.toHaveProperty('searchAgain')
    expect(carouselSlideChangeRequest({ content_output_id: PIECE, action: 'redo', slides: [2], own_photo_path: PHOTO, photo_subject: 'Huawei phone' }, WORKSPACE, OWNER))
      .not.toHaveProperty('photoSubject')
    // A request built some other way that carries both is still refused before anything is painted.
    expect(await refusal(prepareCarouselSlideChange(client, { ...redo({ slides: [2], own_photo_path: PHOTO }), searchAgain: true }))).toContain('not both')
    // Staging 2 Oct — what the photo should show, sent where the path goes beside a search: read as the subject.
    expect(carouselSlideChangeRequest({ content_output_id: PIECE, action: 'redo', slides: [1], search_again: true, own_photo_path: 'Huawei Mate phone' }, WORKSPACE, OWNER))
      .toMatchObject({ searchAgain: true, photoSubject: 'Huawei Mate phone' })
    expect(carouselSlideChangeRequest({ content_output_id: PIECE, action: 'redo', slides: [1], search_again: true, own_photo_path: 'Huawei Mate phone' }, WORKSPACE, OWNER)).not.toHaveProperty('operatorPhoto')
    expect(await refusal(prepareCarouselSlideChange(client, add({ own_photo_path: PHOTO })))).toContain('goes with action "redo"')
    const illustrated = world({ files, runMetadata: { format_intent: { modality: 'carousel', description: 'x', photoPolicy: 'illustrations_only' } } })
    await expect(prepareCarouselSlideChange(illustrated.client, redo({ slides: [2], search_again: true })))
      .resolves.toMatchObject({ photo: { kind: 'search_again' } })
    const endCard = storedCopy()
    ;(endCard.slides[2] as Row).copy_policy = { archetype_role: 'close_cta' }
    const closing = world({ copy: endCard, files })
    expect(await refusal(prepareCarouselSlideChange(closing.client, redo({ slides: [3], search_again: true })))).toContain('closing call-to-action card')
    // Review round 1 — a text card whose design has no picture area (the desk never looked at it).
    const textCard = world({ files, variant: { render_metadata: {
      copy_fingerprint: carouselCopyFingerprint(storedCopy()),
      photo_desk: { scope: 'photo_ask' },
      slides: [{ position: 2, reason_codes: [] }, { position: 3, reason_codes: [], kept_from_variant: 'older' }],
      semantic_image_assignments: { assignments: [{ position: 2, reasonCode: 'layout_has_no_picture' }, { position: 3, reasonCode: 'layout_has_no_picture' }] },
    } } })
    expect(await refusal(prepareCarouselSlideChange(textCard.client, redo({ slides: [2], search_again: true })))).toContain('Slide 2 is a text card whose design has no picture area')
    // A slide kept from an earlier render is not judged by this render's record.
    mocks.render.mockClear()
    await expect(prepareCarouselSlideChange(textCard.client, redo({ slides: [3], search_again: true }))).resolves.toMatchObject({ positions: [3] })
    // Review round 2 — a render that was no photo ask: the chat's ask gives the set a picture box, so the redo decides.
    const noAsk = world({ files, variant: { render_metadata: {
      copy_fingerprint: carouselCopyFingerprint(storedCopy()),
      slides: [{ position: 2, reason_codes: [] }],
      semantic_image_assignments: { assignments: [{ position: 2, reasonCode: 'layout_has_no_picture' }] },
    } } })
    await expect(prepareCarouselSlideChange(noAsk.client, redo({ slides: [2], search_again: true }))).resolves.toMatchObject({ positions: [2] })
    // Nothing was held or painted.
    expect(mocks.render).not.toHaveBeenCalled()
  })

  it('"search again for slide 2" (Asad, 1 Oct: "add mr beast portrait"): leaves out what the last search turned down, leads with their subject, never re-places the old photo', async () => {
    const { client } = world({ variant: { render_metadata: {
      copy_fingerprint: carouselCopyFingerprint(storedCopy()),
      photo_desk: { commons: { queries: ['YouTube creator'] }, openverse: { queries: ['video studio'] } },
      slides: [{ position: 2, reason_codes: ['no_real_photo_artwork_chosen'], photo_desk: { outcome: 'no_photo_passed', considered: 2, rejected: [{ candidate_id: 'w1', source_url: 'https://a.example/page', failed: ['size'] }, { candidate_id: 'w2', source_url: 'https://b.example/page', failed: ['relevance'] }] } }],
    } } })
    const target = await prepareCarouselSlideChange(client, redo({ slides: [2], search_again: true, photo_subject: 'MrBeast portrait' }))
    expect(target.photo?.requests).toEqual([{ position: 2, request: {
      kind: 'search_again', subject: 'MrBeast portrait', excludePages: ['https://a.example/page', 'https://b.example/page'], triedQueries: ['YouTube creator', 'video studio'],
    } }])
    // A slide that was artwork is searched for now, not painted as artwork again; its old photo is not reused.
    expect(target.artworkPositions).toBeUndefined()
    expect(target.differentPicture).toBe(true)
    mocks.render.mockResolvedValue(rendered([{ position: 2, photo_desk: { outcome: 'placed', candidate_id: 'web-commons-1', outlet: 'commons.wikimedia.org' } }]))
    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(mocks.render.mock.calls[0][0].repaint).toMatchObject({ avoidRedonePhotos: true, added: { keptFrom: [1, null, 3] } })
    expect(outcome).toMatchObject({ status: 'rendered', variantId: NEW_VARIANT })
    expect(outcome.note).toContain('A new search found a real photo that passed the checks for slide 2 (from commons.wikimedia.org).')
  })

  it('a search again that still finds nothing on a REAL-PHOTOS deck changes nothing, says why, and asks before artwork', async () => {
    const { client, tables } = world()
    const target = await prepareCarouselSlideChange(client, redo({ slides: [2], search_again: true }))
    // The slide came out text-only: this deck asks for no illustrations (ENG-1237: ask before painting).
    mocks.render.mockResolvedValue(rendered([{ position: 2, reason_codes: ['no_real_photo_text_only'], photo_desk: { outcome: 'no_photo_passed', considered: 5, rejected: [
      { candidate_id: 'a', failed: ['size'] }, { candidate_id: 'b', failed: ['size', 'sharpness'] }, { candidate_id: 'c', failed: ['relevance'] },
    ] } }]))
    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(outcome.status).toBe('no_photo_found')
    expect(outcome.note).toBe('Slide 2: still no real photo passed the checks (of the 5 photos checked, 2 were too small for the slide; 1 was too blurry at slide size; 1 did not match what the slide says). Nothing was changed: the carousel the operator had is still selected. This deck uses real photos only, so ask the operator whether to paint slide 2 as artwork in the deck\'s own style instead. Only if they agree, call change_carousel_slides again (action "redo", the same slides) with paint_artwork true.')
    expect(mocks.select).not.toHaveBeenCalled()
    expect(tables.content_render_variants[0].is_selected).toBe(true)
    // Both output-contract layers carry the new status (and the note) to the model.
    const payload = { success: true, data: carouselSlideChangeResultData(target, outcome) }
    expect((TOOL_OUTPUT_SCHEMAS.change_carousel_slides.parse(payload) as { data: Record<string, unknown> }).data).toMatchObject({ status: 'no_photo_found', note: outcome.note })
    const contract = TOOL_SAFE_OUTPUT_CONTRACTS.change_carousel_slides
    expect((contract.projectionSchema.parse(payload) as { data: Record<string, unknown> }).data).toMatchObject({ status: 'no_photo_found', note: outcome.note })
    expect(contract.safeOutputSchema.safeParse(contract.projectionSchema.parse(payload)).success).toBe(true)
  })

  it('ENG-1237 (production, 11 Oct) — on a deck that allows pictures, a search that finds nothing still offers the repainted slide', async () => {
    const { client, tables } = world()
    const target = await prepareCarouselSlideChange(client, redo({ slides: [2], search_again: true }))
    mocks.render.mockResolvedValue(rendered([{ position: 2, status: 'needs_review', photo_desk: { outcome: 'no_photo_passed', considered: 0, rejected: [] } }]))
    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(outcome.status).toBe('rendered')
    expect(outcome.variantId).toBe(NEW_VARIANT)
    expect(mocks.select).toHaveBeenCalled()
    expect(outcome.note).toContain('Slide 2: still no real photo passed the checks (the search found no new photo to check).')
    expect(outcome.note).toContain('So slide 2 was repainted in the deck\'s own style instead, with no real photo.')
    expect(outcome.note).toContain('selected and waiting for review')
    void tables
  })

  it('ENG-2447 — a search asked for a REAL photo that finds none is never painted in its place, even on a deck that allows pictures', async () => {
    const { client, tables } = world()
    const target = await prepareCarouselSlideChange(client, redo({ slides: [2], search_again: true, photo_subject: 'Sharjah Social Services HQ', operator_words: 'use a real photo of the Sharjah Social Services HQ on slide 2' }))
    expect(target.photo?.realOnly).toEqual([2])
    mocks.render.mockResolvedValue(rendered([{ position: 2, status: 'needs_review', photo_desk: { outcome: 'no_photo_passed', considered: 0, rejected: [] } }]))
    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(outcome.status).toBe('no_photo_found')
    expect(outcome.note).toContain('No real photo was found for slide 2, so nothing was painted in its place and this render was not applied.')
    expect(outcome.note).toContain('do not paint or edit a picture instead')
    expect(mocks.select).not.toHaveBeenCalled()
    expect(tables.content_render_variants[0].is_selected).toBe(true)
    // A real photo found: applied as any search again.
    mocks.select.mockClear()
    const again = await prepareCarouselSlideChange(client, redo({ slides: [2], search_again: true, operator_words: 'find an authentic photo for slide 2' }))
    expect(again.photo?.realOnly).toEqual([2])
    mocks.render.mockResolvedValue(rendered([{ position: 2, photo_desk: { outcome: 'placed', candidate_id: 'web-1', outlet: 'gulfnews.com' } }]))
    expect(await applyCarouselSlideChange(client, again, { actorUserId: 'user-1' })).toMatchObject({ status: 'rendered' })
    // A plain search again (no "real photo" ask) keeps ENG-1237's repaint.
    expect((await prepareCarouselSlideChange(world().client, redo({ slides: [2], search_again: true }))).photo?.realOnly).toBeUndefined()
  })

  it('review of #2888 — the agent\'s real_photo_only flag makes a reworded search real-only (the Dhoni redirect)', async () => {
    expect(carouselSlideChangeRequest({ content_output_id: PIECE, action: 'redo', slides: [2], real_photo_only: true, photo_subject: 'MS Dhoni lifting the trophy' }, WORKSPACE, OWNER))
      .toMatchObject({ realPhotoOnly: true, searchAgain: true, photoSubject: 'MS Dhoni lifting the trophy' })
    const target = await prepareCarouselSlideChange(world().client, redo({ slides: [2], real_photo_only: true, photo_subject: 'MS Dhoni lifting the trophy' }))
    expect(target.photo?.realOnly).toEqual([2])
  })

  it('review of #2888 — the operator\'s words make only the slides their real-photo sentence names real-only', () => {
    expect(realPhotoPositions([2, 4], { operatorWords: 'find a real photo of the HQ for slide 2, and slide 4 can be anything new' })).toEqual([2])
    expect(realPhotoPositions([2, 3], { operatorWords: 'find real photos for slides 2 and 3' })).toEqual([2, 3])
    expect(realPhotoPositions([2, 3], { operatorWords: 'use real photos please' })).toEqual([2, 3])
    expect(realPhotoPositions([2, 3], { operatorWords: 'search again for slide 2' })).toEqual([])
    expect(realPhotoPositions([2, 3], { flag: true })).toEqual([2, 3])
  })

  it('review of #2888 — a missed real-only slide says how to keep the photo found for another', async () => {
    const { client } = world()
    const target = await prepareCarouselSlideChange(client, redo({ slides: [2, 3], search_again: true, real_photo_only: true }))
    mocks.render.mockResolvedValue(rendered([
      { position: 2, photo_desk: { outcome: 'placed', candidate_id: 'web-1', outlet: 'gulfnews.com' } },
      { position: 3, status: 'needs_review', photo_desk: { outcome: 'no_photo_passed', considered: 0, rejected: [] } },
    ]))
    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(outcome.status).toBe('no_photo_found')
    expect(outcome.note).toContain('A real photo was found for slide 2: ask for that slide alone to keep it.')
  })

  it('ENG-1237 — paint_artwork (after the operator agreed) repaints those slides as artwork on a real-photos deck, with no photo search', async () => {
    const { client, tables } = world()
    expect(carouselSlideChangeRequest({ content_output_id: PIECE, action: 'redo', slides: [2], paint_artwork: true }, WORKSPACE, OWNER)).toMatchObject({ paintArtwork: true })
    // Review of #1594 — a deck that allows pictures: refused (a plain redo already paints one there).
    await expect(prepareCarouselSlideChange(client, redo({ slides: [2], paint_artwork: true }))).rejects.toThrow(/only for a deck of real photos only/)
    const variant = tables.content_render_variants[0] as { render_metadata: Record<string, unknown> }
    variant.render_metadata = { ...variant.render_metadata, no_illustrations: true }
    await expect(prepareCarouselSlideChange(client, redo({ slides: [2], paint_artwork: true, search_again: true }))).rejects.toThrow(/without own_photo_path, search_again or photo_subject/)
    // A slide that already shows a real photo is not turned into artwork.
    variant.render_metadata = { ...variant.render_metadata, slides: [{ position: 3, photo_desk: { outcome: 'placed' } }] }
    await expect(prepareCarouselSlideChange(client, redo({ slides: [3], paint_artwork: true }))).rejects.toThrow(/shows a real photo or has no picture area/)
    const target = await prepareCarouselSlideChange(client, redo({ slides: [2], paint_artwork: true }))
    expect(target.artworkPositions).toEqual([2])
    expect(target.photo).toBeUndefined()
  })
})

// ENG-1500 — Amna (20 Oct): "a minor slide change isn't adhered to". A redo only ever painted the slide
// again with the SAME words, so "change slide 3's headline" came back with the old one.
describe('ENG-1500 — new words for one slide: only that slide changes', () => {
  const rewrite = (overrides: Record<string, unknown> = {}) => carouselSlideChangeRequest({
    content_output_id: PIECE,
    action: 'redo',
    slides: [3],
    new_copy: { headline: 'Costs jumped 6%' },
    operator_words: 'change only slide 3: make its headline say "Costs jumped 6%". Keep everything else.',
    ...overrides,
  }, WORKSPACE, OWNER)

  it('paints slide 3 with its new headline, keeps its body and every other slide, then saves the words', async () => {
    const { client, tables } = world({ copy: storedCopy({ number_check: undefined }) })
    const target = await prepareCarouselSlideChange(client, rewrite())
    expect(target).toMatchObject({ action: 'redo', positions: [3], differentPicture: false })

    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(mocks.render).toHaveBeenCalledWith(expect.objectContaining({
      repaint: expect.objectContaining({ positions: [3], added: expect.objectContaining({ keptFrom: [1, 2, null] }) }),
    }))
    const repaint = (mocks.render.mock.calls[0][0] as { repaint: { added: { carouselCopy: { slides: Array<{ content: Row }> } }; avoidRedonePhotos?: boolean } }).repaint
    expect(repaint.added.carouselCopy.slides[2].content).toMatchObject({ headline: 'Costs jumped 6%', body: 'Body 3.' })
    // "Keep everything else": the slide's photo is not thrown away.
    expect(repaint.avoidRedonePhotos).toBeUndefined()
    const saved = tables.content_outputs[0].carousel_copy as { slides: Array<{ content: Row }> }
    expect(saved.slides[2].content).toMatchObject({ headline: 'Costs jumped 6%', body: 'Body 3.' })
    expect(saved.slides.slice(0, 2)).toEqual(storedCopy().slides.slice(0, 2))
    expect(outcome).toMatchObject({ status: 'rendered', variantId: NEW_VARIANT })
    expect(outcome.note).toContain('Changed the words on slide 3')
    // ENG-1635 (production, 24 Oct) — no real photo to place again: its AI picture is painted again, and the chat is told so.
    expect(outcome.note).toContain('its picture was painted again with the new words and looks different')
  })

  it('staging 21 Oct — a photo argument sent beside the new words does not refuse the change; it is set aside and named', async () => {
    const { client } = world({ copy: storedCopy({ number_check: undefined }) })
    const target = await prepareCarouselSlideChange(client, rewrite({ own_photo_path: 'https://img/3.png', photo_subject: 'the same photo' }))
    expect(target).toMatchObject({ action: 'redo', positions: [3], differentPicture: false, rewritten: { photoSetAside: true } })
    expect(target.photo).toBeUndefined()
    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(outcome.status).toBe('rendered')
    expect(outcome.note).toMatch(/photo arguments sent with the new words were not used/)
  })

  it('staging 21 Oct — an empty body sent beside the new headline keeps the body', async () => {
    const { client } = world({ copy: storedCopy({ number_check: undefined }) })
    const target = await prepareCarouselSlideChange(client, rewrite({ new_copy: { headline: 'Costs jumped 6%', body: '' } }))
    const slide = (target.rewritten!.carouselCopy.slides as Array<{ content: Row }>)[2]
    expect(slide.content).toMatchObject({ headline: 'Costs jumped 6%', body: 'Body 3.' })
  })

  it('staging 21 Oct — the old headline\'s highlighted phrase follows the new headline', async () => {
    const copy = storedCopy({ number_check: undefined })
    ;(copy.slides as Array<{ content: Row }>)[2].content.highlight_phrase = 'Headline 3'
    const { client } = world({ copy })
    const target = await prepareCarouselSlideChange(client, rewrite({ new_copy: { headline: 'Spurs took control' } }))
    const slide = (target.rewritten!.carouselCopy.slides as Array<{ content: Row }>)[2]
    expect(slide.content).toMatchObject({ headline: 'Spurs took control', highlight_phrase: 'took control' })
  })

  it.each([
    ['its own code', { reason_codes: ['named_person_portrait'] }, {}],
    ['its picture\'s code', {}, { reason_codes: ['named_person_portrait'] }],
  ])('ENG-2385 — a kept portrait on an event slide stays a portrait: %s', async (_, slide, asset) => {
    const { client, tables } = world({
      copy: storedCopy({ number_check: undefined }),
      variant: {
        render_metadata: {
          copy_fingerprint: carouselCopyFingerprint(storedCopy({ number_check: undefined })),
          slides: [{
            position: 3,
            ...slide,
            photo_desk: { outcome: 'placed', image_url: 'https://upload.example/halzen.jpg', source_url: 'https://commons.example/File:Halzen.jpg' },
            content_asset: { asset_type: 'real_photo', source_url: 'https://commons.example/File:Halzen.jpg', ...asset },
          }],
        },
      },
    })
    const target = await prepareCarouselSlideChange(client, rewrite())
    await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    const painted = (mocks.render.mock.calls[0][0] as { repaint: { added: { carouselCopy: { slides: Array<Row> } } } }).repaint.added.carouselCopy.slides[2]
    expect(painted.photo_request).toMatchObject({ kind: 'keep_photo', portrait: true })
    expect((tables.content_outputs[0].carousel_copy as { slides: Array<Row> }).slides[2].photo_request).toBeUndefined()
  })

  it('ENG-2444 — a kept portrait its page named stays one, never an event portrait', async () => {
    const { client } = world({
      copy: storedCopy({ number_check: undefined }),
      variant: {
        render_metadata: {
          copy_fingerprint: carouselCopyFingerprint(storedCopy({ number_check: undefined })),
          slides: [{
            position: 3,
            reason_codes: ['named_person_page_portrait'],
            photo_desk: { outcome: 'placed', image_url: 'https://tbywordpress.example/mattar.jpg', source_url: 'https://thebusinessyear.example/interview/mattar-al-tayer/' },
            content_asset: { asset_type: 'real_photo', source_url: 'https://thebusinessyear.example/interview/mattar-al-tayer/' },
          }],
        },
      },
    })
    const target = await prepareCarouselSlideChange(client, rewrite())
    await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    const painted = (mocks.render.mock.calls[0][0] as { repaint: { added: { carouselCopy: { slides: Array<Row> } } } }).repaint.added.carouselCopy.slides[2]
    expect(painted.photo_request).toMatchObject({ kind: 'keep_photo', pagePortrait: true })
    expect(painted.photo_request).not.toHaveProperty('portrait')
  })

  it.each([
    ['its own code', { reason_codes: ['person_named_by_short_name'] }, {}],
    ['its picture\'s code', {}, { reason_codes: ['person_named_by_short_name'] }],
  ])('ENG-2402 — a kept photo found under a short name keeps its hold: %s', async (_, slide, asset) => {
    const { client, tables } = world({
      copy: storedCopy({ number_check: undefined }),
      variant: {
        render_metadata: {
          copy_fingerprint: carouselCopyFingerprint(storedCopy({ number_check: undefined })),
          slides: [{
            position: 3,
            ...slide,
            photo_desk: { outcome: 'placed', image_url: 'https://upload.example/halzen.jpg', source_url: 'https://commons.example/File:Halzen.jpg' },
            content_asset: { asset_type: 'real_photo', source_url: 'https://commons.example/File:Halzen.jpg', ...asset },
          }],
        },
      },
    })
    const target = await prepareCarouselSlideChange(client, rewrite())
    await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    const painted = (mocks.render.mock.calls[0][0] as { repaint: { added: { carouselCopy: { slides: Array<Row> } } } }).repaint.added.carouselCopy.slides[2]
    expect(painted.photo_request).toMatchObject({ kind: 'keep_photo', shortName: true })
    expect((tables.content_outputs[0].carousel_copy as { slides: Array<Row> }).slides[2].photo_request).toBeUndefined()
  })

  it('staging 21 Oct — the slide\'s own real photo is placed again for its new words, and never saved with them', async () => {
    const { client, tables } = world({
      copy: storedCopy({ number_check: undefined }),
      variant: {
        render_metadata: {
          copy_fingerprint: carouselCopyFingerprint(storedCopy({ number_check: undefined })),
          slides: [{
            position: 3,
            photo_desk: { outcome: 'placed', image_url: 'https://upload.example/maddison.jpg', source_url: 'https://commons.example/File:Maddison.jpg' },
            content_asset: { asset_type: 'real_photo', source_url: 'https://commons.example/File:Maddison.jpg', credit: 'Photo: Wikimedia Commons' },
          }],
        },
      },
    })
    const target = await prepareCarouselSlideChange(client, rewrite())
    expect(target.rewritten?.renderCopy).toBeDefined()
    await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    const painted = (mocks.render.mock.calls[0][0] as { repaint: { added: { carouselCopy: { slides: Array<Row> } } } }).repaint.added.carouselCopy.slides[2]
    expect(painted.photo_request).toEqual({ kind: 'keep_photo', imageUrl: 'https://upload.example/maddison.jpg', sourceUrl: 'https://commons.example/File:Maddison.jpg', credit: 'Photo: Wikimedia Commons' })
    const saved = (tables.content_outputs[0].carousel_copy as { slides: Array<Row> }).slides[2]
    expect(saved.photo_request).toBeUndefined()
    expect((saved.content as Row).headline).toBe('Costs jumped 6%')
  })

  describe('ENG-1635 (production, 24 Oct) — the note says what slide 3\'s picture became, never "unchanged" over a new one', () => {
    const NEW_RENDER = (slide: Row) => ({ ok: true, rendered: 1, total: 1, imageUrls: [], variant: { id: NEW_VARIANT, qaSnapshot: null, renderMetadata: { slides: [{ position: 3, ...slide }] } } })
    const PAINTED = 'its picture was painted again with the new words'

    it('a real photo the matcher placed off the desk (no desk record) is named as a real photo, not as a painted picture', async () => {
      const { client } = world({ copy: storedCopy({ number_check: undefined }) })
      const target = await prepareCarouselSlideChange(client, rewrite())
      mocks.render.mockResolvedValue(NEW_RENDER({ content_asset: { asset_type: 'real_photo' } }))
      const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
      expect(outcome.note).toContain('with a real photo matched to its new words')
      expect(outcome.note).not.toContain(PAINTED)
    })

    it('a kept real photo keeps its own sentence; a different picture and a text-only slide add none', async () => {
      const kept = world({
        copy: storedCopy({ number_check: undefined }),
        variant: { render_metadata: { copy_fingerprint: carouselCopyFingerprint(storedCopy({ number_check: undefined })), slides: [{ position: 3, photo_desk: { outcome: 'placed', image_url: 'https://upload.example/a.jpg' }, content_asset: { asset_type: 'real_photo' } }] } },
      })
      const keptTarget = await prepareCarouselSlideChange(kept.client, rewrite())
      mocks.render.mockResolvedValue(NEW_RENDER({ photo_desk: { outcome: 'placed' }, content_asset: { asset_type: 'real_photo' } }))
      const keptNote = (await applyCarouselSlideChange(kept.client, keptTarget, { actorUserId: 'user-1' })).note
      expect(keptNote).toContain('with the same real photo placed again')
      expect(keptNote).not.toContain(PAINTED)

      const different = world({ copy: storedCopy({ number_check: undefined }) })
      const differentTarget = await prepareCarouselSlideChange(different.client, rewrite({ different_picture: true }))
      mocks.render.mockResolvedValue(NEW_RENDER({}))
      const differentNote = (await applyCarouselSlideChange(different.client, differentTarget, { actorUserId: 'user-1' })).note
      expect(differentNote).toContain('with a different picture')
      expect(differentNote).not.toContain(PAINTED)

      const textOnly = world({ copy: storedCopy({ number_check: undefined }) })
      const textOnlyTarget = await prepareCarouselSlideChange(textOnly.client, rewrite())
      mocks.render.mockResolvedValue(NEW_RENDER({ reason_codes: [NO_REAL_PHOTO_TEXT_ONLY_CODE] }))
      const textOnlyNote = (await applyCarouselSlideChange(textOnly.client, textOnlyTarget, { actorUserId: 'user-1' })).note
      expect(textOnlyNote).toContain('came out text-only')
      expect(textOnlyNote).not.toContain(PAINTED)
    })
  })

  it('no photo is pinned when they asked for a different picture', async () => {
    const { client } = world({
      copy: storedCopy({ number_check: undefined }),
      variant: { render_metadata: { copy_fingerprint: carouselCopyFingerprint(storedCopy({ number_check: undefined })), slides: [{ position: 3, photo_desk: { outcome: 'placed', image_url: 'https://upload.example/a.jpg' }, content_asset: { asset_type: 'real_photo' } }] } },
    })
    const target = await prepareCarouselSlideChange(client, rewrite({ different_picture: true }))
    expect(target.rewritten?.renderCopy).toBeUndefined()
  })

  it('a different picture too, only when they asked for one', async () => {
    const { client } = world({ copy: storedCopy({ number_check: undefined }) })
    const target = await prepareCarouselSlideChange(client, rewrite({ different_picture: true }))
    expect(target.differentPicture).toBe(true)
  })

  it('refuses new words for two slides in one call, and words longer than the slide holds', async () => {
    const { client } = world()
    expect(await refusal(prepareCarouselSlideChange(client, rewrite({ slides: [2, 3] })))).toMatch(/one slide per call/)
    expect(await refusal(prepareCarouselSlideChange(client, rewrite({ new_copy: { headline: 'one two three four five six seven eight' } })))).toMatch(/holds at most 6/)
  })

  it('refuses a figure that is in neither the sources nor the operator\'s words, before anything is painted', async () => {
    const { client } = world()
    const message = await refusal(prepareCarouselSlideChange(client, rewrite({ new_copy: { headline: 'Costs jumped 9%' } })))
    expect(message).toMatch(/figure/)
    expect(mocks.render).not.toHaveBeenCalled()
  })
})

// ENG-1598 (production, 22 Oct, carousel 3e2e6e17) — at apply time a Supabase read came back with an
// error and no message. The failed read was taken for "the carousel changed", the render was retired,
// and the release of the hold failed the same way, so a retry was refused for 12 minutes.
describe('ENG-1598 — a failed read before applying is not "the carousel changed", and the hold is always let go', () => {
  const claimOf = (tables: { content_render_variants: Row[] }) => (tables.content_render_variants[0].render_metadata as Row).slide_change_claim

  it('the piece and selection reads fail once, then succeed: the change is applied', async () => {
    const { client, tables, failReads } = world()
    const target = await prepareCarouselSlideChange(client, add())
    failReads.content_outputs = 1
    failReads.content_render_variants = 1
    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(outcome).toMatchObject({ status: 'rendered', variantId: NEW_VARIANT })
    expect(mocks.select).toHaveBeenCalledWith('select_content_render_variant', { p_variant_id: NEW_VARIANT })
    expect((tables.content_outputs[0].carousel_copy as { slides: unknown[] }).slides).toHaveLength(4)
    expect(claimOf(tables)).toBeNull()
  })

  it('the reads keep failing: an honest "couldn\'t check" note, the render retired, nothing changed, the hold let go', async () => {
    const { client, tables, updates, failReads } = world()
    const target = await prepareCarouselSlideChange(client, add())
    failReads.content_render_variants = 99
    // Production: the release's own read failed in the same second.
    mocks.metadataFailures = 1
    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(outcome.status).toBe('failed')
    expect(outcome.note).toContain("Couldn't check the carousel before applying the change, so nothing was changed")
    expect(outcome.note).not.toContain('was changed while this was being painted')
    expect(mocks.select).not.toHaveBeenCalled()
    expect(tables.content_outputs[0].carousel_copy).toEqual(storedCopy())
    const retired = updates.find((update) => update.table === 'content_render_variants' && update.filters.some(([column, value]) => column === 'id' && value === NEW_VARIANT))
    expect(retired?.patch).toMatchObject({ status: 'failed', qa_snapshot: { reasonCodes: expect.arrayContaining(['slide_change_not_applied']) } })
    expect(claimOf(tables)).toBeNull()
    // The next change is not refused as "still being painted".
    failReads.content_render_variants = 0
    const next = carouselSlideChangeRequest({ content_output_id: PIECE, action: 'redo', slides: [2] }, WORKSPACE, 'effect-2')
    await expect(prepareCarouselSlideChange(client, next)).resolves.toMatchObject({ action: 'redo' })
  })

  it('the retire is tried again when its own write fails in the same outage', async () => {
    const { client, updates, failReads, failUpdates } = world()
    const target = await prepareCarouselSlideChange(client, add())
    failReads.content_render_variants = 99
    failUpdates.content_render_variants = 1
    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(outcome.note).toContain("Couldn't check the carousel")
    const retired = updates.filter((update) => update.table === 'content_render_variants' && update.filters.some(([column, value]) => column === 'id' && value === NEW_VARIANT))
    expect(retired).toHaveLength(1)
    expect(retired[0].patch).toMatchObject({ status: 'failed' })
  })

  it('no retry pauses into the apply reserve: a failed read with no time left is "couldn\'t check"', async () => {
    const { client, tables, failReads } = world()
    const target = await prepareCarouselSlideChange(client, add())
    failReads.content_outputs = 1
    // Enough time for the first read, not for the pause before the retry.
    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1', deadlineAt: Date.now() + 10_100 })
    expect(outcome.note).toContain("Couldn't check the carousel")
    expect(mocks.select).not.toHaveBeenCalled()
    expect(tables.content_outputs[0].carousel_copy).toEqual(storedCopy())
  })

  it('a read that answers only once the apply reserve is reached does not start the writes', async () => {
    const { client, tables, readHooks } = world()
    const target = await prepareCarouselSlideChange(client, add())
    const start = Date.now()
    let shift = 0
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => start + shift)
    try {
      // The read takes five seconds.
      readHooks.onRead = () => { shift = 5_000 }
      const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1', deadlineAt: start + 12_000 })
      expect(outcome.note).toContain('too close to its time limit')
      expect(mocks.select).not.toHaveBeenCalled()
      expect(tables.content_outputs[0].carousel_copy).toEqual(storedCopy())
    } finally {
      clock.mockRestore()
    }
  })

  it('a real edit to the words still refuses the change with the existing message, even after a failed read', async () => {
    const { client, tables, failReads } = world()
    const target = await prepareCarouselSlideChange(client, add())
    tables.content_outputs[0].carousel_copy = storedCopy({ slides: storedCopy().slides.map((slide) => ({ ...slide, content: { ...slide.content, body: 'Edited.' } })) })
    failReads.content_outputs = 1
    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(outcome.status).toBe('failed')
    expect(outcome.note).toContain('The carousel was changed while this was being painted')
    expect(mocks.select).not.toHaveBeenCalled()
    expect(claimOf(tables)).toBeNull()
  })

  it('another render selected meanwhile still refuses the change with the existing message', async () => {
    const { client, tables } = world()
    const target = await prepareCarouselSlideChange(client, add())
    tables.content_render_variants[0].is_selected = false
    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(outcome.note).toContain('The carousel was changed while this was being painted')
    expect(mocks.select).not.toHaveBeenCalled()
  })

  it('the release tries again after a failed metadata load, so the hold does not linger', async () => {
    const { client, tables } = world()
    const target = await prepareCarouselSlideChange(client, add())
    mocks.metadataFailures = 2
    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(outcome.status).toBe('rendered')
    expect(claimOf(tables)).toBeNull()
  })

  it('the release never lets go of a hold another change owns', async () => {
    const { client, tables } = world()
    const target = await prepareCarouselSlideChange(client, add())
    const theirs = { owner: 'effect-2', expires_at: new Date(Date.now() + 60_000).toISOString() }
    ;(tables.content_render_variants[0].render_metadata as Row).slide_change_claim = theirs
    await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(claimOf(tables)).toEqual(theirs)
  })
})

describe('ENG-1849 — "Fix slides": several slides in ONE repaint, words and pictures', () => {
  const fixes = (slideFixes: Array<{ position: number; words?: { headline?: string; body?: string }; newPicture?: boolean; photo?: { kind: 'keep_photo'; imageUrl: string; sourceUrl: string; credit?: string } }>, operatorWords?: string) => ({
    workspaceId: WORKSPACE,
    owner: OWNER,
    contentOutputId: PIECE,
    action: 'redo' as const,
    slideFixes,
    ...(operatorWords ? { operatorWords } : {}),
  })
  const photoMetadata = (copy: Row) => ({
    copy_fingerprint: carouselCopyFingerprint(copy),
    slides: [2, 3].map((position) => ({
      position,
      photo_desk: { outcome: 'placed', image_url: `https://upload.example/${position}.jpg`, source_url: `https://commons.example/${position}.jpg` },
      content_asset: { asset_type: 'real_photo', source_url: `https://commons.example/${position}.jpg` },
    })),
  })

  it('new words on slide 2 and a new picture on slide 3 go in one paint; slide 2 keeps its photo, slide 3 never gets its own back', async () => {
    const copy = storedCopy({ number_check: undefined })
    const { client, tables } = world({ copy, variant: { render_metadata: photoMetadata(copy) } })
    const target = await prepareCarouselSlideChange(client, fixes([{ position: 2, words: { headline: 'Prices rose again' } }, { position: 3, newPicture: true }], 'Prices rose again'))
    expect(target).toMatchObject({ action: 'redo', positions: [2, 3], differentPicture: true, fixes: { newPicture: [3], newWords: [2] } })

    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(mocks.render).toHaveBeenCalledTimes(1)
    const repaint = (mocks.render.mock.calls[0][0] as { repaint: { positions: number[]; avoidRedonePhotos?: unknown; added: { keptFrom: unknown[]; carouselCopy: { slides: Array<Row> } } } }).repaint
    expect(repaint.positions).toEqual([2, 3])
    expect(repaint.added.keptFrom).toEqual([1, null, null])
    // Only slide 3's old photo is avoided; slide 2's is placed again under its new words.
    expect(repaint.avoidRedonePhotos).toEqual([3])
    expect(repaint.added.carouselCopy.slides[1].photo_request).toMatchObject({ kind: 'keep_photo', imageUrl: 'https://upload.example/2.jpg' })
    expect(repaint.added.carouselCopy.slides[2].photo_request).toBeUndefined()
    // The words are saved; slide 1 and slide 3's words are untouched.
    const saved = tables.content_outputs[0].carousel_copy as { slides: Array<{ content: Row }> }
    expect(saved.slides[1].content).toMatchObject({ headline: 'Prices rose again', body: 'Body 2.' })
    expect(saved.slides[0]).toEqual(storedCopy().slides[0])
    expect(saved.slides[2].content).toMatchObject({ headline: 'Headline 3', body: 'Body 3.' })
    expect(outcome).toMatchObject({ status: 'rendered', variantId: NEW_VARIANT })
    expect(outcome.note).toMatch(/^Fixed slides 2 and 3: only those slides were repainted, in the deck's own style, with new words on slide 2 and a new picture on slide 3; every other slide is exactly as it was\./)
  })

  it('ENG-1936 step 6 — a still the reviewer chose for slide 3 is placed as it is; the words stay, no photo is avoided', async () => {
    const copy = storedCopy({ number_check: undefined })
    const { client, tables } = world({ copy, variant: { render_metadata: photoMetadata(copy) } })
    const still = { kind: 'keep_photo' as const, imageUrl: 'https://signed.example/still-725.jpg', sourceUrl: 'https://youtu.be/D76BdIPTfGw?t=725', credit: 'Still from X (YouTube)' }
    const target = await prepareCarouselSlideChange(client, fixes([{ position: 3, photo: still }]))
    expect(target).toMatchObject({ action: 'redo', positions: [3], differentPicture: false, fixes: { newPicture: [], newWords: [], chosenPhoto: [3] } })
    // The paint placed it (the check after the render reads this).
    mocks.render.mockResolvedValueOnce({ ok: true, rendered: 3, total: 3, imageUrls: [], variant: { id: NEW_VARIANT, qaSnapshot: null, renderMetadata: { slides: [{ position: 3, content_asset: { asset_type: 'real_photo', source_url: still.sourceUrl } }] } } })
    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    const repaint = (mocks.render.mock.calls[0][0] as { repaint: { positions: number[]; avoidRedonePhotos?: unknown; added: { carouselCopy: { slides: Array<Row> } } } }).repaint
    expect(repaint.positions).toEqual([3])
    expect(repaint.avoidRedonePhotos).toBeUndefined()
    expect(repaint.added.carouselCopy.slides[2].photo_request).toEqual(still)
    expect((tables.content_outputs[0].carousel_copy as { slides: Array<{ content: Row }> }).slides[2].content).toMatchObject({ headline: 'Headline 3', body: 'Body 3.' })
    expect(outcome.note).toMatch(/and the chosen still on slide 3/)
  })

  it('ENG-1936 step 6 — a chosen still the paint did not place: nothing is applied, and the note says so', async () => {
    const copy = storedCopy({ number_check: undefined })
    const { client } = world({ copy, variant: { render_metadata: photoMetadata(copy) } })
    const still = { kind: 'keep_photo' as const, imageUrl: 'https://signed.example/still-725.jpg', sourceUrl: 'https://youtu.be/D76BdIPTfGw?t=725' }
    const target = await prepareCarouselSlideChange(client, fixes([{ position: 3, photo: still }]))
    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(outcome.status).toBe('failed')
    expect(outcome.note).toMatch(/^The chosen still could not be placed on slide 3, so this render was not applied\. Nothing was changed/)
  })

  it('ENG-1936 step 6 — a chosen still on a slide whose design holds no picture: not applied, and it says why', async () => {
    const copy = storedCopy({ number_check: undefined })
    const { client } = world({ copy, variant: { render_metadata: photoMetadata(copy) } })
    const still = { kind: 'keep_photo' as const, imageUrl: 'https://signed.example/still-10.jpg', sourceUrl: 'https://youtu.be/D76BdIPTfGw?t=10' }
    const target = await prepareCarouselSlideChange(client, fixes([{ position: 3, photo: still }]))
    mocks.render.mockResolvedValueOnce({ ok: true, rendered: 3, total: 3, imageUrls: [], variant: { id: NEW_VARIANT, qaSnapshot: null, renderMetadata: { slides: [{ position: 3, content_asset: { asset_type: 'typographic_fallback', reason_code: 'layout_has_no_picture' } }] } } })
    const outcome = await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(outcome.status).toBe('failed')
    expect(outcome.note).toMatch(/^The design of slide 3 has no place for a photo/)
  })

  it('new words on three slides at once: one paint, every one saved', async () => {
    const { client, tables } = world({ copy: storedCopy({ number_check: undefined }) })
    const target = await prepareCarouselSlideChange(client, fixes([1, 2, 3].map((position) => ({ position, words: { headline: `New headline ${position}` } }))))
    expect(target.fixes).toEqual({ newPicture: [], newWords: [1, 2, 3] })
    await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect(mocks.render).toHaveBeenCalledTimes(1)
    expect((mocks.render.mock.calls[0][0] as { repaint: { avoidRedonePhotos?: unknown } }).repaint.avoidRedonePhotos).toBeUndefined()
    const saved = tables.content_outputs[0].carousel_copy as { slides: Array<{ content: Row }> }
    expect(saved.slides.map((slide) => slide.content.headline)).toEqual(['New headline 1', 'New headline 2', 'New headline 3'])
  })

  it('the client\'s lessons are checked on the rewritten slides together, and their rewrite is what is painted', async () => {
    mocks.enforceLessons.mockImplementationOnce(async ({ carouselCopy }: { carouselCopy: { slides: Array<{ content: Row }> } }) => ({
      record: { checked: true },
      carouselCopy: { ...carouselCopy, slides: carouselCopy.slides.map((slide) => ({ ...slide, content: { ...slide.content, headline: `${slide.content.headline} (fixed)` } })) },
    }))
    const { client } = world({ copy: storedCopy({ number_check: undefined }) })
    const target = await prepareCarouselSlideChange(client, fixes([{ position: 1, words: { headline: 'One' } }, { position: 3, words: { headline: 'Three' } }]))
    expect(mocks.enforceLessons).toHaveBeenCalledTimes(1)
    const checked = (mocks.enforceLessons.mock.calls[0][0] as { carouselCopy: { slides: Array<{ content: Row }> } }).carouselCopy.slides
    expect(checked.map((slide) => slide.content.headline)).toEqual(['One', 'Three'])
    const slides = target.rewritten!.carouselCopy.slides as Array<{ content: Row }>
    expect([slides[0].content.headline, slides[2].content.headline]).toEqual(['One (fixed)', 'Three (fixed)'])
  })

  it('refuses before anything is painted: a slide with nothing asked, too many slides, a slide twice, words too long (named by slide)', async () => {
    const { client } = world()
    expect(await refusal(prepareCarouselSlideChange(client, fixes([{ position: 2 }])))).toMatch(/say what changes on slide 2/)
    expect(await refusal(prepareCarouselSlideChange(client, fixes([1, 2, 3, 3].map((position) => ({ position, newPicture: true })))))).toMatch(/fixed once per round/)
    expect(await refusal(prepareCarouselSlideChange(client, fixes([{ position: 2, words: { headline: 'one two three four five six seven eight' } }, { position: 3, newPicture: true }])))).toMatch(/^Nothing was painted\. Slide 2: The slide's new headline is 8 words; this slide holds at most 6/)
    expect(mocks.render).not.toHaveBeenCalled()
    expect(mocks.enforceLessons).not.toHaveBeenCalled()
  })

  it('a new picture only, on two slides: a plain repaint that avoids just those slides\' photos, no words saved', async () => {
    const copy = storedCopy({ number_check: undefined })
    const { client, tables } = world({ copy, variant: { render_metadata: photoMetadata(copy) } })
    const before = JSON.stringify(tables.content_outputs[0].carousel_copy)
    const target = await prepareCarouselSlideChange(client, fixes([{ position: 2, newPicture: true }, { position: 3, newPicture: true }]))
    expect(target.rewritten).toBeUndefined()
    await applyCarouselSlideChange(client, target, { actorUserId: 'user-1' })
    expect((mocks.render.mock.calls[0][0] as { repaint: { avoidRedonePhotos?: unknown } }).repaint.avoidRedonePhotos).toEqual([2, 3])
    expect(JSON.stringify(tables.content_outputs[0].carousel_copy)).toBe(before)
  })
})
