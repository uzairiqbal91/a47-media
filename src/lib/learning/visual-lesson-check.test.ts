import sharp from 'sharp'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  vision: vi.fn(),
  download: vi.fn(),
  loadWorkspaceLessons: vi.fn(),
  storageDownload: vi.fn(),
  storageFrom: vi.fn(),
}))

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: async () => ({ storage: { from: mocks.storageFrom } }),
}))

vi.mock('@/lib/ai/openrouter', () => ({
  callOpenRouterVisionWithFinishReason: mocks.vision,
  callOpenRouterWithFinishReason: vi.fn(),
  GEMINI_FLASH_LATEST_MODEL: '~google/gemini-flash-latest',
  HAIKU_MODEL: 'anthropic/claude-haiku-4.5',
  parseAIResponse: (raw: string) => JSON.parse(raw),
}))

vi.mock('@/lib/net/safe-fetch', () => ({ downloadImageAsBase64: mocks.download }))

vi.mock('./lessons', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lessons')>()),
  loadWorkspaceLessons: mocks.loadWorkspaceLessons,
}))

import {
  checkVisualLessons,
  deckImagesKey,
  judgeableVisualLessons,
  photoOnlyViolations,
  readVisualVerdicts,
  slidesWithoutRealPhoto,
  type RenderedDeck,
  type VisualCheckRecord,
} from './visual-lesson-check'
import {
  describeLessonCheck,
  lessonCheckHold,
  refreshedLessonCheck,
  refreshLessonCheckAfterRender,
  type LessonCheckRecord,
} from './lesson-check'
import type { WorkspaceLesson } from './types'

function lesson(over: Partial<WorkspaceLesson> & Pick<WorkspaceLesson, 'id' | 'text'>): WorkspaceLesson {
  return { targets: ['visual'], bans: [], realPhotosOnly: false, failureSignature: 'x', hitCount: 1, ...over }
}

// The A47 social posts lessons, as staging holds them (2 Oct).
const EVERY_SLIDE_A_PHOTO = lesson({
  id: 'l-photo', realPhotosOnly: true,
  text: 'Every carousel slide must include a real photograph as the visual layer. Slides without photos fail the format.',
})
const NEWS_PHOTOS_ONLY = lesson({
  id: 'l-news', realPhotosOnly: true,
  text: 'All carousel slides must use authentic news photography only; reject any illustrated, vector, or AI-generated image treatments.',
})
const NO_CHARTS = lesson({ id: 'l-charts', text: 'Never use charts, graphs or infographic cards on a slide.' })
const MATCH_REFERENCE = lesson({ id: 'l-ref', text: 'Ensure visual composition and image treatment precisely match the reference style guide.' })
const CAPTION_RULE = lesson({ id: 'l-caption', targets: ['caption'], text: 'Keep captions under three sentences.' })

/** A painted slide record as the painted renderer stores it (staging variant 552399e8). */
function painted(position: number, assetType: string, reasonCode: string, codes: string[] = []) {
  return { position, reason_codes: ['ai_generated_whole_slide', ...codes], content_asset: { asset_type: assetType, reason_code: reasonCode, reason_codes: codes } }
}

// Staging variant 552399e8 (A47 social posts mirror, 2 Oct): the photo-only rule was on; slides 1–3
// had no passing photo and went text-only, slide 4 carried its photo, slide 5 is the end card.
const DXB_DECK: RenderedDeck = {
  id: 'variant-552399e8',
  imageUrls: ['https://img/1.png', 'https://img/2.png', 'https://img/3.png', 'https://img/4.png', 'https://img/5.png'],
  renderMetadata: { renderer: 'ai_reference', photo_policy: 'real_photos', no_illustrations_lessons: ['l-photo', 'l-news'] },
  qaSnapshot: {
    slides: [
      painted(1, 'typographic_fallback', 'no_semantic_image_match', ['no_real_photo_text_only']),
      painted(2, 'typographic_fallback', 'no_semantic_image_match', ['no_real_photo_text_only']),
      painted(3, 'typographic_fallback', 'no_semantic_image_match', ['no_real_photo_text_only']),
      painted(4, 'real_photo', 'verified_source_relevant_image'),
      painted(5, 'typographic_fallback', 'no_eligible_real_image', ['style_text_only_slide']),
    ],
  },
}

const ALL_PHOTOS_DECK: RenderedDeck = {
  ...DXB_DECK,
  id: 'variant-040485f8',
  qaSnapshot: { slides: [1, 2, 3, 4].map((position) => painted(position, 'real_photo', 'web_search_relevant_image')) },
}

let slidePng = ''
beforeAll(async () => {
  slidePng = (await sharp({ create: { width: 40, height: 50, channels: 3, background: '#336699' } }).png().toBuffer()).toString('base64')
})

beforeEach(() => {
  vi.clearAllMocks()
  process.env.OPENROUTER_API_KEY = 'test-key'
  mocks.download.mockImplementation(async () => ({ base64: slidePng, mime: 'image/png' }))
})

function judgeReplies(rules: unknown[], finishReason = 'stop') {
  mocks.vision.mockResolvedValueOnce({ content: JSON.stringify({ rules }), finishReason, model: null, usage: null })
}

describe('ENG-1010 — which slides have no real photo, read from the render\'s own records', () => {
  it('a text-only or painted story slide counts; the end card, a layout text card and an operator\'s artwork do not', () => {
    expect(slidesWithoutRealPhoto(DXB_DECK)).toEqual({ missing: [1, 2, 3], unreadable: false })
    expect(slidesWithoutRealPhoto(ALL_PHOTOS_DECK)).toEqual({ missing: [], unreadable: false })
    expect(slidesWithoutRealPhoto({
      renderMetadata: {},
      qaSnapshot: {
        slides: [
          painted(1, 'real_photo', 'verified_source_relevant_image'),
          painted(2, 'ai_fallback', 'photo_redrawn_in_style'),
          painted(3, 'typographic_fallback', 'layout_has_no_picture'),
          painted(4, 'typographic_fallback', 'no_semantic_image_match', ['no_real_photo_artwork_chosen']),
          painted(5, 'typographic_fallback', 'no_semantic_image_match', ['no_real_photo_artwork_unattended']),
          painted(6, 'typographic_fallback', 'no_semantic_image_match', ['no_illustrations_text_card']),
          painted(7, 'typographic_fallback', 'exact_event_photo_unavailable', ['no_real_photo_text_only']),
          // Review round 1 — a PAINTED picture on a slide no photo candidate existed for is no photo.
          painted(8, 'ai_fallback', 'no_eligible_real_image'),
          painted(9, 'typographic_fallback', 'no_eligible_real_image'),
        ],
      },
    })).toEqual({ missing: [2, 5, 7, 8], unreadable: false })
  })

  // Review round 1 — the layered snapshot (`carouselQaSlideSnapshotSchema`): codes at slide level as
  // `reasonCodes`, `asset` carries only `type` and `reasonCode`.
  function layered(position: number, type: string, reasonCode: string, reasonCodes: string[] = []) {
    return { position, status: 'pass', reasonCodes, rendered: true, style: {}, asset: { type, reasonCode, assigned: type === 'real_photo', rendered: true } }
  }

  it('reads the layered renderer\'s slide records too', () => {
    expect(slidesWithoutRealPhoto({
      renderMetadata: { renderer: 'html_css' },
      qaSnapshot: {
        slides: [
          layered(1, 'real_photo', 'web_search_relevant_image'),
          layered(2, 'typographic_fallback', 'no_eligible_real_image', ['no_real_photo_text_only']),
          layered(3, 'typographic_fallback', 'layout_has_no_picture'),
          layered(4, 'typographic_fallback', 'no_semantic_image_match', ['no_real_photo_artwork_chosen']),
        ],
      },
    })).toEqual({ missing: [2], unreadable: false })
    // The operator asked for illustrations: a layered render says so per slide.
    expect(slidesWithoutRealPhoto({
      renderMetadata: { renderer: 'html_css' },
      qaSnapshot: { slides: [layered(1, 'ai_fallback', 'no_semantic_image_match', ['illustrations_by_request'])] },
    })).toBeNull()
  })

  it('does not apply to a Graphic or a deck the operator asked to be illustrated; records it cannot read are unreadable, never a pass', () => {
    expect(slidesWithoutRealPhoto({ ...DXB_DECK, renderMetadata: { graphic: true } })).toBeNull()
    expect(slidesWithoutRealPhoto({ ...DXB_DECK, renderMetadata: { photo_policy: 'illustrations_only' } })).toBeNull()
    expect(slidesWithoutRealPhoto({ qaSnapshot: { reasonCodes: [] }, renderMetadata: {} })).toEqual({ missing: [], unreadable: true })
    expect(slidesWithoutRealPhoto({ qaSnapshot: { slides: [{ position: 1, status: 'needs_review', reason_codes: [] }] }, renderMetadata: {} }))
      .toEqual({ missing: [], unreadable: true })
  })

  it('breaks every active photo-only lesson, each on its own (undoing one never lifts the other\'s hold)', () => {
    const lessons = [EVERY_SLIDE_A_PHOTO, NEWS_PHOTOS_ONLY, NO_CHARTS]
    expect(photoOnlyViolations(lessons, [1, 2, 3])).toEqual([
      { lessonId: 'l-photo', lesson: EVERY_SLIDE_A_PHOTO.text, quote: 'Slides 1, 2 and 3 have no real photo', kind: 'visual' },
      { lessonId: 'l-news', lesson: NEWS_PHOTOS_ONLY.text, quote: 'Slides 1, 2 and 3 have no real photo', kind: 'visual' },
    ])
    expect(photoOnlyViolations(lessons, [4])[0].quote).toBe('Slide 4 has no real photo')
    expect(photoOnlyViolations(lessons, [])).toEqual([])
    expect(photoOnlyViolations(lessons, null)).toEqual([])
  })

  it('the vision judge reads only the visual lessons that are not photo-only', () => {
    expect(judgeableVisualLessons([EVERY_SLIDE_A_PHOTO, NO_CHARTS, CAPTION_RULE, MATCH_REFERENCE]).map((l) => l.id)).toEqual(['l-charts', 'l-ref'])
  })
})

describe('the vision judge\'s reply', () => {
  const rules = new Map(['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7'].map((key) => [key, NO_CHARTS.text]))

  it('"broken" counts only with a slide in the deck, what is seen there and the rule\'s own words; anything else is no answer', () => {
    const verdicts = readVisualVerdicts({
      rules: [
        { id: 'R1', verdict: 'broken', rule_words: 'Never use charts', slides: [2, 2, 9], seen: 'a  bar chart' },
        { id: 'R2', verdict: 'broken', rule_words: 'Never use charts', slides: [], seen: 'something' },
        { id: 'R3', verdict: 'broken', rule_words: 'Never use charts', slides: [1], seen: '' },
        { id: 'R4', verdict: 'not_visible' },
        { id: 'R5', verdict: 'holds' },
        { id: 'R6', verdict: 'maybe' },
        { id: 'R7', verdict: 'broken', rule_words: 'Do not use any graph', slides: [1], seen: 'a graph' },
        { id: 'R99', verdict: 'holds' },
      ],
    }, rules, 5)
    expect(verdicts.get('R1')).toEqual({ verdict: 'broken', slides: [2], seen: 'a bar chart' })
    expect([...verdicts.keys()]).toEqual(['R1', 'R4', 'R5'])
    expect(readVisualVerdicts('not json', rules, 5).size).toBe(0)
  })

  it('staging replay — only an ABSOLUTE part of a rule can break; a matter of degree or an unseen reference is not_visible', () => {
    const lessons = new Map([
      ['R1', 'Use full-bleed photo-first layout with minimal text overlay; rotate image assets across all outputs; never repeat the same image within a single generation.'],
      ['R2', 'Ensure every carousel slide follows the Modular List structure with alternating large real-photo treatment and consistent image/text module pairs.'],
      ['R3', 'Prioritize archival black-and-white photography as the dominant visual element; minimize text overlay and use light backgrounds to match reference layout.'],
      ['R4', 'Ensure all headings use consistent font weight, size, and spacing across every slide in the carousel.'],
    ])
    const verdicts = readVisualVerdicts({
      rules: [
        { id: 'R1', verdict: 'broken', rule_words: 'never repeat the same image within a single generation', slides: [1, 2], seen: 'the same flydubai photo' },
        { id: 'R2', verdict: 'broken', rule_words: 'every carousel slide follows the Modular List structure', slides: [1], seen: 'no module pairs' },
        { id: 'R3', verdict: 'broken', rule_words: 'Prioritize archival black-and-white photography', slides: [1], seen: 'colour photos' },
        // Aurum: a larger end-card title is the style set's design, not a broken lesson.
        { id: 'R4', verdict: 'broken', rule_words: 'Ensure all headings use consistent font weight, size, and spacing', slides: [4], seen: 'slide 4 heading is larger' },
      ],
    }, lessons, 5)
    expect(verdicts.get('R4')).toMatchObject({ verdict: 'not_visible' })
    expect(verdicts.get('R1')).toMatchObject({ verdict: 'broken', slides: [1, 2] })
    expect(verdicts.get('R2')).toMatchObject({ verdict: 'not_visible' })
    expect(verdicts.get('R3')).toMatchObject({ verdict: 'not_visible' })
  })
})

describe('checkVisualLessons', () => {
  const none = { record: null, violations: [] }
  const NOW = '2026-10-03T08:00:00.000Z'

  it('photo-only lessons need no model call', async () => {
    const found = await checkVisualLessons({ deck: DXB_DECK, lessons: [EVERY_SLIDE_A_PHOTO, CAPTION_RULE], previous: none, now: NOW })
    expect(mocks.vision).not.toHaveBeenCalled()
    expect(found?.violations.map((v) => [v.lessonId, v.quote])).toEqual([['l-photo', 'Slides 1, 2 and 3 have no real photo']])
    expect(found?.record).toMatchObject({ variantId: 'variant-552399e8', photoOnlyLessonIds: ['l-photo'], slidesWithoutRealPhoto: [1, 2, 3], judgedLessonIds: [], failureReason: null })
  })

  it('nothing to read with no visual lesson; slides with no images leave the judged lessons unchecked, the photo rule still read', async () => {
    expect(await checkVisualLessons({ deck: DXB_DECK, lessons: [CAPTION_RULE], previous: none, now: NOW })).toBeUndefined()
    const noImages = await checkVisualLessons({ deck: { ...DXB_DECK, imageUrls: ['https://img/1.png', ''] }, lessons: [EVERY_SLIDE_A_PHOTO, NO_CHARTS], previous: none, now: NOW })
    expect(mocks.vision).not.toHaveBeenCalled()
    expect(noImages?.record).toMatchObject({ uncheckedLessonIds: ['l-charts'], failureReason: 'visual_check_failed' })
    expect(noImages?.violations.map((v) => v.lessonId)).toEqual(['l-photo'])
  })

  it('a slide record it cannot read leaves the photo-only lessons unchecked, never passed', async () => {
    const found = await checkVisualLessons({ deck: { ...DXB_DECK, qaSnapshot: { reasonCodes: [] } }, lessons: [EVERY_SLIDE_A_PHOTO], previous: none, now: NOW })
    expect(found?.record).toMatchObject({ uncheckedLessonIds: ['l-photo'], failureReason: 'visual_check_failed', slidesWithoutRealPhoto: [] })
    expect(found?.violations).toEqual([])
  })

  it('review round 1 — the time left is read after the slides are downloaded', async () => {
    let now = 0
    mocks.download.mockImplementation(async () => {
      now = 20_000
      return { base64: slidePng, mime: 'image/png' }
    })
    const found = await checkVisualLessons({ deck: DXB_DECK, lessons: [NO_CHARTS], previous: none, now: NOW, deadlineAt: 30_000, clock: () => now })
    expect(mocks.vision).not.toHaveBeenCalled()
    expect(found?.record).toMatchObject({ uncheckedLessonIds: ['l-charts'], failureReason: 'visual_check_no_time' })
  })

  it('ONE call over every slide: a broken lesson names its slides; a lesson needing the reference is not_visible, never a hold', async () => {
    judgeReplies([
      { id: 'R1', verdict: 'broken', rule_words: 'Never use charts', slides: [3], seen: 'a bar chart of oil prices fills the slide' },
      { id: 'R2', verdict: 'not_visible' },
    ])
    const found = await checkVisualLessons({ deck: DXB_DECK, lessons: [NO_CHARTS, MATCH_REFERENCE], previous: none, now: NOW })
    expect(mocks.vision).toHaveBeenCalledTimes(1)
    const [system, images, user, options] = mocks.vision.mock.calls[0]
    expect(system).toContain('not_visible')
    expect(images).toHaveLength(5)
    expect(images[2]).toMatchObject({ mimeType: 'image/jpeg', label: 'Slide 3 of 5:' })
    expect(user).toContain(`R1: ${NO_CHARTS.text}`)
    expect(options).toMatchObject({ model: '~google/gemini-flash-latest', temperature: 0, tag: 'lesson-check.visual', responseFormat: { type: 'json_object' } })
    expect(found?.violations).toEqual([{ lessonId: 'l-charts', lesson: NO_CHARTS.text, quote: 'Slide 3: a bar chart of oil prices fills the slide', kind: 'visual' }])
    expect(found?.record).toMatchObject({ judgedLessonIds: ['l-charts', 'l-ref'], notVisibleLessonIds: ['l-ref'], uncheckedLessonIds: [], failureReason: null })
  })

  it('a lesson the judge gave no answer for is unchecked — and so is every lesson on a cut-off or failed reply', async () => {
    judgeReplies([{ id: 'R1', verdict: 'holds' }])
    const partial = await checkVisualLessons({ deck: DXB_DECK, lessons: [NO_CHARTS, MATCH_REFERENCE], previous: none, now: NOW })
    expect(partial?.record).toMatchObject({ uncheckedLessonIds: ['l-ref'], failureReason: 'visual_check_failed' })

    judgeReplies([{ id: 'R1', verdict: 'holds' }, { id: 'R2', verdict: 'holds' }], 'length')
    const cut = await checkVisualLessons({ deck: DXB_DECK, lessons: [NO_CHARTS, MATCH_REFERENCE], previous: none, now: NOW })
    expect(cut?.record).toMatchObject({ uncheckedLessonIds: ['l-charts', 'l-ref'], failureReason: 'visual_check_failed' })

    mocks.vision.mockRejectedValueOnce(new Error('timeout'))
    const failed = await checkVisualLessons({ deck: DXB_DECK, lessons: [EVERY_SLIDE_A_PHOTO, NO_CHARTS], previous: none, now: NOW })
    expect(failed?.record).toMatchObject({ uncheckedLessonIds: ['l-charts'], failureReason: 'visual_check_failed' })
    // The deterministic part still stands when the model part fails.
    expect(failed?.violations.map((v) => v.lessonId)).toEqual(['l-photo'])

    mocks.download.mockResolvedValueOnce(null)
    const unreadable = await checkVisualLessons({ deck: DXB_DECK, lessons: [NO_CHARTS], previous: none, now: NOW })
    expect(unreadable?.record.failureReason).toBe('visual_check_failed')
    expect(mocks.vision).toHaveBeenCalledTimes(3)
  })

  it('with too little time before the caller\'s deadline the judge is not called, and its lessons are unchecked', async () => {
    const found = await checkVisualLessons({ deck: DXB_DECK, lessons: [NO_CHARTS], previous: none, now: NOW, deadlineAt: 10_000, clock: () => 5_000 })
    expect(mocks.vision).not.toHaveBeenCalled()
    expect(found?.record).toMatchObject({ uncheckedLessonIds: ['l-charts'], failureReason: 'visual_check_no_time' })
  })

  it('the same slides with the same lessons reuse the reading: a refresh makes no new call', async () => {
    const prior: VisualCheckRecord = {
      variantId: DXB_DECK.id, imagesKey: deckImagesKey(DXB_DECK.imageUrls), checkedAt: 'earlier', photoOnlyLessonIds: [],
      slidesWithoutRealPhoto: null, judgedLessonIds: ['l-charts', 'l-ref', 'l-undone'], notVisibleLessonIds: ['l-ref'], uncheckedLessonIds: [], notJudged: 0, failureReason: null,
    }
    const violations = [
      { lessonId: 'l-charts', lesson: NO_CHARTS.text, quote: 'Slide 3: a chart', kind: 'visual' as const },
      { lessonId: 'l-undone', lesson: 'undone', quote: 'Slide 1: red', kind: 'visual' as const },
    ]
    const reused = await checkVisualLessons({ deck: DXB_DECK, lessons: [NO_CHARTS, MATCH_REFERENCE], previous: { record: prior, violations }, now: NOW })
    expect(mocks.vision).not.toHaveBeenCalled()
    expect(reused?.violations.map((v) => v.lessonId)).toEqual(['l-charts'])
    expect(reused?.record).toMatchObject({ checkedAt: 'earlier', notVisibleLessonIds: ['l-ref'] })

    // A new render, a new lesson, or a reading that failed: read again.
    judgeReplies([{ id: 'R1', verdict: 'holds' }, { id: 'R2', verdict: 'holds' }])
    await checkVisualLessons({ deck: { ...DXB_DECK, imageUrls: [...DXB_DECK.imageUrls.slice(0, 4), 'https://img/5-redo.png'] }, lessons: [NO_CHARTS, MATCH_REFERENCE], previous: { record: prior, violations }, now: NOW })
    judgeReplies([{ id: 'R1', verdict: 'holds' }, { id: 'R2', verdict: 'holds' }, { id: 'R3', verdict: 'holds' }])
    await checkVisualLessons({ deck: DXB_DECK, lessons: [NO_CHARTS, MATCH_REFERENCE, lesson({ id: 'l-new', text: 'No red.' })], previous: { record: prior, violations }, now: NOW })
    judgeReplies([{ id: 'R1', verdict: 'holds' }])
    await checkVisualLessons({ deck: DXB_DECK, lessons: [NO_CHARTS], previous: { record: { ...prior, uncheckedLessonIds: ['l-charts'], failureReason: 'visual_check_failed' }, violations: [] }, now: NOW })
    expect(mocks.vision).toHaveBeenCalledTimes(3)
  })

  it('ENG-588: slides stored in A47 are read with the service client, never by their public link', async () => {
    const supabase = 'https://proj.supabase.co'
    const prior = process.env.NEXT_PUBLIC_SUPABASE_URL
    process.env.NEXT_PUBLIC_SUPABASE_URL = supabase
    try {
      mocks.storageFrom.mockImplementation(() => ({ download: mocks.storageDownload }))
      mocks.storageDownload.mockResolvedValue({ data: new Blob([Buffer.from(slidePng, 'base64')], { type: 'image/png' }), error: null })
      judgeReplies([{ id: 'R1', verdict: 'kept' }])
      const deck = { ...DXB_DECK, imageUrls: [1, 2, 3, 4, 5].map((n) => `${supabase}/storage/v1/object/public/A47/CarouselVariants/run-1/v-1/slide-${n}.png`) }
      await checkVisualLessons({ deck, lessons: [NO_CHARTS], previous: none, now: NOW })
      expect(mocks.storageFrom).toHaveBeenCalledWith('A47')
      expect(mocks.storageDownload).toHaveBeenCalledTimes(5)
      expect(mocks.download).not.toHaveBeenCalled()
      expect(mocks.vision.mock.calls[0][1]).toHaveLength(5)
    } finally {
      if (prior === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
      else process.env.NEXT_PUBLIC_SUPABASE_URL = prior
    }
  })
})

describe('the lesson record and its hold', () => {
  const NOW = '2026-10-03T08:00:00.000Z'
  const COPY = { caption: 'Etihad Rail opens.', slides: [{ position: 1, content: { headline: 'Etihad Rail opens', body: 'Dubai to Abu Dhabi.' } }] }
  const PASSED: LessonCheckRecord = {
    version: 1, status: 'passed', checkedAt: 'gen', lessonIds: ['l-photo', 'l-charts'], bans: [], initialViolations: [], violations: [],
    rewritten: null, notJudged: 0, failureReason: null, copyFingerprint: 'x',
  }

  it('Done when — a photo-only workspace\'s deck with text-only slides is flagged, and the hold lifts when the lesson is undone', async () => {
    const lessons = [EVERY_SLIDE_A_PHOTO]
    const visual = await checkVisualLessons({ deck: DXB_DECK, lessons, previous: { record: null, violations: [] }, now: NOW })
    const record = refreshedLessonCheck(PASSED, COPY, lessons, NOW, visual)!
    expect(record).toMatchObject({ status: 'flagged', violations: [{ lessonId: 'l-photo', kind: 'visual', quote: 'Slides 1, 2 and 3 have no real photo' }] })
    expect(lessonCheckHold(record, new Set(['l-photo'])).broken).toBe(true)
    expect(lessonCheckHold(record, new Set()).broken).toBe(false)
    // An undo (no deck read) keeps the reading for lessons still active, drops it for the undone.
    expect(refreshedLessonCheck(record, COPY, lessons, NOW)).toMatchObject({ status: 'flagged', visualCheck: { variantId: 'variant-552399e8' } })
    expect(refreshedLessonCheck(record, COPY, [], NOW)).toMatchObject({ status: 'passed', violations: [] })
    // The same lessons on a deck where every slide carries its photo: passes.
    const clean = await checkVisualLessons({ deck: ALL_PHOTOS_DECK, lessons, previous: { record: null, violations: [] }, now: NOW })
    expect(refreshedLessonCheck(record, COPY, lessons, NOW, clean)).toMatchObject({ status: 'passed', violations: [] })
  })

  it('a reading made with no copy record before (no lesson when written) still records itself', async () => {
    const visual = await checkVisualLessons({ deck: ALL_PHOTOS_DECK, lessons: [EVERY_SLIDE_A_PHOTO], previous: { record: null, violations: [] }, now: NOW })
    expect(refreshedLessonCheck(null, COPY, [EVERY_SLIDE_A_PHOTO], NOW, visual)).toMatchObject({ status: 'passed', visualCheck: { slidesWithoutRealPhoto: [] } })
    expect(refreshedLessonCheck(null, COPY, [EVERY_SLIDE_A_PHOTO], NOW)).toBeNull()
  })

  it('visual lessons the judge could not answer hold the piece as unchecked, only while they are active', async () => {
    mocks.vision.mockRejectedValueOnce(new Error('upstream 502'))
    const visual = await checkVisualLessons({ deck: ALL_PHOTOS_DECK, lessons: [NO_CHARTS], previous: { record: null, violations: [] }, now: NOW })
    const record = refreshedLessonCheck(PASSED, COPY, [NO_CHARTS], NOW, visual)!
    expect(record).toMatchObject({ status: 'unchecked', failureReason: 'visual_check_failed' })
    expect(lessonCheckHold(record, new Set(['l-charts']))).toEqual({ broken: false, unchecked: 'visual_check_failed' })
    expect(lessonCheckHold(record, new Set(['l-other']))).toEqual({ broken: false, unchecked: null })
    expect(describeLessonCheck(record, COPY, new Set(['l-charts']))).toMatchObject({ status: 'unchecked', uncheckedCount: 1 })
  })

  it('the reviewer sees where a visual lesson broke even after the copy was edited (the slides did not change)', async () => {
    const visual = await checkVisualLessons({ deck: DXB_DECK, lessons: [EVERY_SLIDE_A_PHOTO], previous: { record: null, violations: [] }, now: NOW })
    const record = refreshedLessonCheck(PASSED, COPY, [EVERY_SLIDE_A_PHOTO], NOW, visual)!
    const edited = { ...COPY, caption: 'Edited after the check.' }
    expect(describeLessonCheck(record, edited)).toMatchObject({
      status: 'flagged', describesCopy: false,
      violations: [{ lesson: EVERY_SLIDE_A_PHOTO.text, quote: 'Slides 1, 2 and 3 have no real photo' }],
    })
  })
})

describe('refreshLessonCheckAfterRender reads the rendered deck', () => {
  function stagingClient(piece: Record<string, unknown>, variants: Array<Record<string, unknown>>) {
    const updates: Array<Record<string, unknown>> = []
    const tablesRead: string[] = []
    const client = {
      from: (table: string) => {
        tablesRead.push(table)
        const chain: Record<string, unknown> = {}
        for (const method of ['select', 'eq', 'in', 'order']) chain[method] = () => chain
        chain.limit = async () => ({ data: variants, error: null })
        chain.maybeSingle = async () => ({ data: piece, error: null })
        chain.update = (values: Record<string, unknown>) => {
          updates.push(values)
          const query: Record<string, unknown> = { then: (resolve: (value: unknown) => unknown) => resolve({ error: null }) }
          query.eq = () => query
          return query
        }
        return chain
      },
    }
    return { client: client as never, updates, tablesRead }
  }
  const COPY = { caption: 'Etihad Rail opens.', slides: [{ position: 1, content: { headline: 'Etihad Rail opens', body: 'Dubai to Abu Dhabi.' } }] }
  const variantRow = (deck: RenderedDeck) => ({ id: deck.id, image_urls: deck.imageUrls, qa_snapshot: deck.qaSnapshot, render_metadata: deck.renderMetadata })

  it('Done when, end to end — text-only slides under a photo-only lesson: flagged, and the draft is held for review', async () => {
    mocks.loadWorkspaceLessons.mockResolvedValue({ ok: true, lessons: [EVERY_SLIDE_A_PHOTO, CAPTION_RULE] })
    const { client, updates } = stagingClient({ carousel_copy: COPY, lesson_check: null }, [variantRow(DXB_DECK)])
    await refreshLessonCheckAfterRender(client, { contentOutputId: 'co-1', workspaceId: 'ws-1' })
    expect(updates[0].lesson_check).toMatchObject({ status: 'flagged', violations: [{ lessonId: 'l-photo', kind: 'visual' }], visualCheck: { slidesWithoutRealPhoto: [1, 2, 3] } })
    expect(updates[1]).toEqual({ review_status: 'pending_review' })
  })

  it('a clean deck passes and moves nothing; a workspace with no visual lesson never reads the deck', async () => {
    mocks.loadWorkspaceLessons.mockResolvedValue({ ok: true, lessons: [EVERY_SLIDE_A_PHOTO] })
    const clean = stagingClient({ carousel_copy: COPY, lesson_check: null }, [variantRow(ALL_PHOTOS_DECK)])
    await refreshLessonCheckAfterRender(clean.client, { contentOutputId: 'co-1', workspaceId: 'ws-1' })
    expect(clean.updates).toHaveLength(1)
    expect(clean.updates[0].lesson_check).toMatchObject({ status: 'passed' })

    mocks.loadWorkspaceLessons.mockResolvedValue({ ok: true, lessons: [CAPTION_RULE] })
    const words = stagingClient({ carousel_copy: COPY, lesson_check: null }, [variantRow(DXB_DECK)])
    await refreshLessonCheckAfterRender(words.client, { contentOutputId: 'co-1', workspaceId: 'ws-1' })
    expect(words.tablesRead).not.toContain('content_render_variants')
    expect(words.updates).toEqual([])
  })

  it('a re-render that writes no variant keeps the previous reading (the selected deck is not what it painted)', async () => {
    mocks.loadWorkspaceLessons.mockResolvedValue({ ok: true, lessons: [EVERY_SLIDE_A_PHOTO] })
    const { client, tablesRead } = stagingClient({ carousel_copy: COPY, lesson_check: null }, [variantRow(DXB_DECK)])
    await refreshLessonCheckAfterRender(client, { contentOutputId: 'co-1', workspaceId: 'ws-1', readDeck: false })
    expect(tablesRead).not.toContain('content_render_variants')
  })
})

describe('review round 1 — edge cases of the guard, the hold and the reuse', () => {
  const NOW = '2026-10-03T08:00:00.000Z'
  const COPY = { caption: 'Etihad Rail opens.', slides: [{ position: 1, content: { headline: 'Etihad Rail opens', body: 'Dubai to Abu Dhabi.' } }] }
  const base = (over: Partial<LessonCheckRecord>): LessonCheckRecord => ({
    version: 1, status: 'passed', checkedAt: 'gen', lessonIds: [], bans: [], initialViolations: [], violations: [],
    rewritten: null, notJudged: 0, failureReason: null, copyFingerprint: 'x', ...over,
  })

  it('rule words are whole words of one clause, and that whole clause is read for an unseen reference', () => {
    const rules = new Map([
      ['R1', 'Prioritise economy-class imagery that people know.'],
      ['R2', 'Every slide must match the reference template; never use red.'],
    ])
    const verdicts = readVisualVerdicts({
      rules: [
        // "no" is inside "know" and "economy", not a word of the rule: no answer.
        { id: 'R1', verdict: 'broken', rule_words: 'no', slides: [1], seen: 'x' },
        // "must" cited out of the reference clause: the clause names the template, so not_visible.
        { id: 'R2', verdict: 'broken', rule_words: 'slide must', slides: [1], seen: 'x' },
      ],
    }, rules, 3)
    expect(verdicts.has('R1')).toBe(false)
    expect(verdicts.get('R2')).toMatchObject({ verdict: 'not_visible' })
    const red = readVisualVerdicts({ rules: [{ id: 'R2', verdict: 'broken', rule_words: 'never use red', slides: [2], seen: 'a red banner' }] }, rules, 3)
    expect(red.get('R2')).toMatchObject({ verdict: 'broken', slides: [2] })
  })

  it('a record written when the lessons could not be read keeps holding after a flagged refresh and a clean one', async () => {
    const unavailable = base({ status: 'unchecked', failureReason: 'lessons_unavailable' })
    const lessons = [EVERY_SLIDE_A_PHOTO]
    const broken = await checkVisualLessons({ deck: DXB_DECK, lessons, previous: { record: null, violations: [] }, now: NOW })
    const flagged = refreshedLessonCheck(unavailable, COPY, lessons, NOW, broken)!
    expect(flagged).toMatchObject({ status: 'flagged', failureReason: 'lessons_unavailable' })
    const clean = await checkVisualLessons({ deck: ALL_PHOTOS_DECK, lessons, previous: { record: null, violations: [] }, now: NOW })
    const after = refreshedLessonCheck(flagged, COPY, lessons, NOW, clean)!
    expect(after).toMatchObject({ status: 'unchecked', failureReason: 'lessons_unavailable' })
    expect(lessonCheckHold(after, new Set(['l-photo'])).unchecked).toBe('lessons_unavailable')
  })

  it('review round 2 — the same, through a visual check that failed and then passed', async () => {
    const unavailable = base({ status: 'unchecked', failureReason: 'lessons_unavailable' })
    mocks.vision.mockRejectedValueOnce(new Error('upstream 502'))
    const failed = await checkVisualLessons({ deck: ALL_PHOTOS_DECK, lessons: [NO_CHARTS], previous: { record: null, violations: [] }, now: NOW })
    const mid = refreshedLessonCheck(unavailable, COPY, [NO_CHARTS], NOW, failed)!
    expect(mid).toMatchObject({ status: 'unchecked', failureReason: 'lessons_unavailable', visualCheck: { failureReason: 'visual_check_failed' } })
    judgeReplies([{ id: 'R1', verdict: 'holds' }])
    const passed = await checkVisualLessons({ deck: ALL_PHOTOS_DECK, lessons: [NO_CHARTS], previous: { record: null, violations: [] }, now: NOW })
    const after = refreshedLessonCheck(mid, COPY, [NO_CHARTS], NOW, passed)!
    expect(after).toMatchObject({ status: 'unchecked', failureReason: 'lessons_unavailable' })
    expect(lessonCheckHold(after, new Set(['l-charts'])).unchecked).toBe('lessons_unavailable')
  })

  it('review round 2 — a one-word citation is no answer: the lesson stays unchecked, never quietly not_visible', () => {
    const verdicts = readVisualVerdicts({ rules: [{ id: 'R1', verdict: 'broken', rule_words: 'Never', slides: [1], seen: 'a chart' }] }, new Map([['R1', NO_CHARTS.text]]), 3)
    expect(verdicts.has('R1')).toBe(false)
  })

  it('a lesson undone and restored is read again, never reused as holding', async () => {
    judgeReplies([{ id: 'R1', verdict: 'broken', rule_words: 'Never use charts', slides: [3], seen: 'a bar chart' }])
    const first = await checkVisualLessons({ deck: DXB_DECK, lessons: [NO_CHARTS], previous: { record: null, violations: [] }, now: NOW })
    const flagged = refreshedLessonCheck(base({}), COPY, [NO_CHARTS], NOW, first)!
    // Undone: a refresh with no reading drops the violation and the lesson from the reading.
    const undone = refreshedLessonCheck(flagged, COPY, [], NOW)!
    expect(undone.visualCheck?.judgedLessonIds).toEqual([])
    // Restored on the same slides: the judge is asked again.
    judgeReplies([{ id: 'R1', verdict: 'broken', rule_words: 'Never use charts', slides: [3], seen: 'a bar chart' }])
    const again = await checkVisualLessons({ deck: DXB_DECK, lessons: [NO_CHARTS], now: NOW, previous: { record: undone.visualCheck ?? null, violations: [] } })
    expect(mocks.vision).toHaveBeenCalledTimes(2)
    expect(again?.violations.map((v) => v.lessonId)).toEqual(['l-charts'])
  })
})
