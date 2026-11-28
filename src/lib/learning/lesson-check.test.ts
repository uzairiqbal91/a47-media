import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  callOpenRouter: vi.fn(),
  /** finish_reason for the next calls, in order; 'stop' when empty. */
  finishes: [] as string[],
  loadWorkspaceLessons: vi.fn(),
}))

vi.mock('@/lib/ai/openrouter', () => ({
  callOpenRouter: mocks.callOpenRouter,
  // Every learning call reads its finish_reason; the reply text comes from the same mock.
  callOpenRouterWithFinishReason: async (...args: unknown[]) => ({
    content: await mocks.callOpenRouter(...args),
    finishReason: mocks.finishes.shift() ?? 'stop',
    model: null,
    usage: null,
  }),
  HAIKU_MODEL: 'anthropic/claude-haiku-4.5',
  parseAIResponse: (raw: string) => JSON.parse(raw),
}))

vi.mock('./lessons', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lessons')>()),
  loadWorkspaceLessons: mocks.loadWorkspaceLessons,
}))

import {
  applyLessonBans,
  applyLessonRewrite,
  brokenLessonsForCard,
  describeLessonCheck,
  enforceLessonsOnCarouselCopy,
  judgeableLessons,
  lessonCheckBlocksAutoApproval,
  lessonCheckHold,
  lessonCopyFingerprint,
  refreshedLessonCheck,
  refreshLessonCheckAfterRender,
  rewriteInventions,
  stripEmoji,
  stripHashtags,
  mergedAddedSlidesLessonCheck,
  type LessonCheckRecord,
} from './lesson-check'
import { carouselCoverHeadline } from '@/lib/content/article-title'
import { duplicatesAnEarlierHeadline } from '@/lib/content/carousel-copy-fit'
import type { WorkspaceLesson } from './types'

// Production d7f22888 (22 Sep): instructions ended "No hashtags." and the caption still ended so.
const SAQIB_CAPTION = [
  'Gemini is rate-limiting production traffic, and teams are finding out the hard way.',
  '',
  '#AI #Gemini #ProductionAI #AITools #EnterpriseAI #RateLimits',
].join('\n')

function lesson(over: Partial<WorkspaceLesson> & Pick<WorkspaceLesson, 'id' | 'text'>): WorkspaceLesson {
  return { targets: ['caption'], bans: [], realPhotosOnly: false, failureSignature: 'x', hitCount: 1, ...over }
}

const HASHTAG_BAN = lesson({ id: 'l-hashtags', text: 'Never use hashtags', bans: [{ field: 'all', pattern: 'hashtags' }] })
const NO_HASHTAGS_OR_EMOJI = lesson({
  id: 'l-both', text: 'No hashtags or emojis.',
  bans: [{ field: 'all', pattern: 'hashtags' }, { field: 'all', pattern: 'emoji' }],
})
const NO_EXCLAMATIONS = lesson({ id: 'l-bang', text: 'No exclamation marks.', targets: ['copy'], bans: [{ field: 'all', pattern: 'exclamation_marks' }] })
const HASHTAGS_AND_LENGTH = lesson({
  id: 'l-mixed', text: 'Never use hashtags and keep captions under three sentences', bans: [{ field: 'all', pattern: 'hashtags' }],
})
const NAME_THE_VENDOR = lesson({ id: 'l-vendor', text: 'Name the vendor in the caption’s first line.' })

function carousel(caption = SAQIB_CAPTION) {
  return {
    caption,
    slides: [
      {
        position: 1,
        content: { headline: 'Rate limits bite #AI', highlight_phrase: 'bite #AI', body: 'Teams hit the ceiling within a week.' },
        copy_policy: { headline: { max_words: 6 }, body: { max_words: 12 } },
      },
      // Names the vendor, so a rewrite that brings "Google" into the caption moves a name the copy
      // already had — it invents none (`rewriteInventions`).
      { position: 2, content: { headline: 'What changed', body: 'Google cut quotas for the free tier.' } },
    ],
  }
}

function withLessons(lessons: WorkspaceLesson[]) {
  mocks.loadWorkspaceLessons.mockResolvedValue({ ok: true, lessons })
}

beforeEach(() => {
  mocks.callOpenRouter.mockReset()
  mocks.finishes.length = 0
  mocks.loadWorkspaceLessons.mockReset()
})

describe('deterministic bans', () => {
  it("strips Saqib's trailing hashtag block and keeps the caption's words", () => {
    const result = stripHashtags(SAQIB_CAPTION, 'caption')
    expect(result.removed).toBe(6)
    expect(result.text).toBe('Gemini is rate-limiting production traffic, and teams are finding out the hard way.')
  })

  it('keeps the word of a tag inside a sentence; deletes only the block after the sentence (finding 9)', () => {
    expect(stripHashtags('Join us in #Dubai', 'caption').text).toBe('Join us in Dubai')
    expect(stripHashtags('Join us in #Dubai. #Travel #UAE', 'caption').text).toBe('Join us in Dubai.')
    expect(stripHashtags('Big day. #AI #News', 'caption').text).toBe('Big day.')
    expect(stripHashtags('The #MeToo movement is #1 in https://x.com/page#section today', 'caption').text)
      .toBe('The MeToo movement is #1 in https://x.com/page#section today')
  })

  it('reads a tag in any script, and an emoji flag, keycap or joined family (finding 6)', () => {
    expect(stripHashtags('زوروا دبي. #دبي #الإمارات', 'caption').text).toBe('زوروا دبي.')
    expect(stripHashtags('Launch in #Dubai2026 now', 'slide').text).toBe('Launch in Dubai2026 now')
    expect(stripEmoji('Proud to be here 🇦🇪 — step 1️⃣ done 👨‍👩‍👧 ✅').text).toBe('Proud to be here — step done')
    expect(stripEmoji('Acme® Cloud™ © 2026, 1 of 3').text).toBe('Acme® Cloud™ © 2026, 1 of 3')
  })

  it('a trailing run of two or more tags goes whole whatever precedes it; one inline tag keeps its word (round 3, #10)', () => {
    expect(stripHashtags('Big day for the region today #Dubai #Business #News', 'caption').text).toBe('Big day for the region today')
    expect(stripHashtags('Launch recap\nWe shipped it #Launch #Product\nMore soon', 'caption').text).toBe('Launch recap\nWe shipped it\nMore soon')
    expect(stripHashtags('Join us in #Dubai', 'caption').text).toBe('Join us in Dubai')
    expect(stripHashtags('Join us in #Dubai for the launch', 'caption').text).toBe('Join us in Dubai for the launch')
  })

  it('an emoji touching one word leaves one space between words, and none at an edge (round 3, #2)', () => {
    expect(stripEmoji('Big news🎉 today').text).toBe('Big news today')
    expect(stripEmoji('Exciting update🚀 Check it out').text).toBe('Exciting update Check it out')
    expect(stripEmoji('🎉 Big news').text).toBe('Big news')
    expect(stripEmoji('news 🎉').text).toBe('news')
    expect(stripEmoji('Big news 🎉, today').text).toBe('Big news, today')
    expect(stripEmoji('Hello🎉world').text).toBe('Hello world')
  })

  it('removes only the emoji and the space it leaves: indentation, line breaks and joiners in words stay (round 2, #15)', () => {
    expect(stripEmoji('  - 🚀 Launch\n    - ✅ Done\n\tTabbed 🎉').text).toBe('  - Launch\n    - Done\n\tTabbed')
    // A zero-width joiner inside Devanagari, and a zero-width non-joiner in Persian, are not emoji.
    const devanagari = 'क्\u200Dष परीक्षा'
    const persian = 'می\u200Cخواهم'
    expect(stripEmoji(devanagari)).toEqual({ text: devanagari, removed: 0 })
    expect(stripEmoji(`${persian} 🚀`).text).toBe(persian)
    expect(stripEmoji('Line one\n\nLine two 👍').text).toBe('Line one\n\nLine two')
  })

  it('keeps the Sources tail whole', () => {
    const copy = { caption: `${SAQIB_CAPTION}\n\nSources: Reuters #1 ranking https://reuters.com/a#b`, slides: [] }
    const { copy: out } = applyLessonBans(copy, [HASHTAG_BAN])
    expect(out.caption).toBe(
      'Gemini is rate-limiting production traffic, and teams are finding out the hard way.\n\nSources: Reuters #1 ranking https://reuters.com/a#b',
    )
  })

  it('applies every ban a lesson carries — "No hashtags or emojis" strips both (finding 4)', () => {
    const { copy } = applyLessonBans({ caption: 'Big news today 🚀 #AI', slides: [] }, [NO_HASHTAGS_OR_EMOJI])
    expect(copy.caption).toBe('Big news today')
  })

  it('cleans slides too, and keeps the highlight a substring of its headline', () => {
    const { copy, bans } = applyLessonBans(carousel(), [HASHTAG_BAN])
    const slide = (copy.slides as Array<{ content: Record<string, string> }>)[0].content
    expect(slide.headline).toBe('Rate limits bite AI')
    expect(slide.headline).toContain(slide.highlight_phrase)
    expect(bans).toEqual([{ lessonId: 'l-hashtags', pattern: 'hashtags', field: 'all', removed: 7 }])
  })

  it("never edits the operator's own words or a flagged own-copy slide, and flags the ban there (finding 12)", () => {
    const copy = carousel('A calm caption.')
    const slides = copy.slides as Array<Record<string, unknown>>
    slides[0].content = { headline: 'We did it!', body: 'Our own story, told our way!' }
    slides[0].copy_policy = { operator_fields: ['body'] }
    slides[1].content = { headline: 'Hundreds hired!', body: 'We employ hundreds of people.' }
    slides[1].copy_policy = { operator_claim_unsupported: ['employs hundreds of people'] }

    const { copy: out, unapplied } = applyLessonBans(copy, [NO_EXCLAMATIONS])
    const outSlides = out.slides as Array<{ content: Record<string, string> }>
    expect(outSlides[0].content.headline).toBe('We did it.')
    expect(outSlides[0].content.body).toBe('Our own story, told our way!')
    expect(outSlides[1].content.headline).toBe('Hundreds hired!')
    expect(unapplied).toEqual([{ lessonId: 'l-bang', lesson: 'No exclamation marks.', quote: '!', kind: 'ban' }])
  })

  it("strips the writer's copy too, so the copy-fit fallback and the piece's title never bring a ban back (round 2, #5)", () => {
    const NO_EMOJI = lesson({ id: 'l-emoji', text: 'No emoji.', targets: ['copy'], bans: [{ field: 'all', pattern: 'emoji' }] })
    const copy = {
      caption: 'Calm caption.',
      slides: [
        {
          position: 1,
          content: { headline: 'Gold at a record', body: 'Prices rose.' },
          // What the writer wrote before fitting: the ENG-866 fallback paints it, the Library titles by it.
          source_content: { headline: 'Gold hits a record! 🚀', body: 'Prices rose fast!', highlight_phrase: 'record! 🚀' },
        },
        {
          position: 2,
          content: { headline: 'In our words', body: 'Our own line!' },
          source_content: { headline: 'In our words', body: 'Our own line!' },
          copy_policy: { operator_fields: ['body'] },
        },
      ],
    }
    const { copy: out } = applyLessonBans(copy, [NO_EXCLAMATIONS, NO_EMOJI])
    const slides = out.slides as Array<{ content: Record<string, string>; source_content: Record<string, string> }>
    expect(slides[0].source_content).toEqual({ headline: 'Gold hits a record.', body: 'Prices rose fast.', highlight_phrase: 'record.' })
    expect(carouselCoverHeadline(out)).toBe('Gold hits a record.')
    // The operator's own words stay as written, in both places.
    expect(slides[1].source_content.body).toBe('Our own line!')
    expect(slides[1].content.body).toBe('Our own line!')
  })

  it("strips a Graphic's PAINTED words and keeps its brief, word list and slide mirror as one text (finding 5)", () => {
    const graphic = {
      caption: 'Our week in one picture #growth',
      picture_brief: { headline: 'Record week! #growth', elements: [{ text: '3 launches 🚀', anchor: 'a' }], visual_direction: 'poster', wordless: false },
      painted_words: ['Record week! #growth', '3 launches 🚀'],
      slides: [{ position: 1, content: { headline: 'Record week! #growth', body: '3 launches 🚀' }, source_content: { headline: 'Record week! #growth', body: '3 launches 🚀' } }],
    }
    const { copy, bans } = applyLessonBans(graphic, [NO_HASHTAGS_OR_EMOJI])
    const brief = copy.picture_brief as { headline: string; elements: Array<{ text: string }> }
    expect(brief.headline).toBe('Record week! growth')
    expect(brief.elements[0].text).toBe('3 launches')
    expect(copy.painted_words).toEqual(['Record week! growth', '3 launches'])
    expect((copy.slides as Array<{ content: Record<string, string> }>)[0].content).toEqual({ headline: 'Record week! growth', body: '3 launches' })
    expect(copy.caption).toBe('Our week in one picture growth')
    expect(bans.every((ban) => ban.removed > 0)).toBe(true)
    // The original is untouched.
    expect(graphic.picture_brief.headline).toBe('Record week! #growth')
  })
})

describe('the one rewrite is held to what already fitted', () => {
  it('refuses a longer slide field or one over its word cap; keeps a shorter one', () => {
    const out = applyLessonRewrite(carousel(), {
      slides: [
        { n: 1, headline: 'Rate limits bite hard now, very hard indeed', body: 'Teams hit it fast.' },
        { n: 2, headline: 'What changed for teams this week' },
      ],
    }, { allowSlides: true })
    const slides = out.copy.slides as Array<{ content: Record<string, string> }>
    expect(slides[0].content.headline).toBe('Rate limits bite #AI')
    expect(slides[0].content.body).toBe('Teams hit it fast.')
    expect(slides[1].content.headline).toBe('What changed')
    expect(out.slides).toEqual([1])
  })

  it("refuses a rewrite under the slot's minimum words, or one that breaks its text mode (round 2, #9)", () => {
    const copy = carousel()
    const slides = copy.slides as Array<Record<string, unknown>>
    slides[0].copy_policy = {
      headline: { min_words: 3, max_words: 6 },
      body: { text_mode: 'complete_prose', max_words: 12 },
    }
    slides[1].copy_policy = { headline: { text_mode: 'exact' } }
    const out = applyLessonRewrite(copy, {
      slides: [
        { n: 1, headline: 'Limits', body: 'Teams hit the' },
        { n: 2, headline: 'Changed' },
      ],
    }, { allowSlides: true })
    const outSlides = out.copy.slides as Array<{ content: Record<string, string> }>
    expect(outSlides[0].content.headline).toBe('Rate limits bite #AI')
    expect(outSlides[0].content.body).toBe('Teams hit the ceiling within a week.')
    expect(outSlides[1].content.headline).toBe('What changed')
    expect(out.slides).toEqual([])

    // Within the minimum and complete: kept.
    const kept = applyLessonRewrite(copy, { slides: [{ n: 1, headline: 'Rate limits bite', body: 'Teams hit it fast.' }] }, { allowSlides: true })
    expect((kept.copy.slides as Array<{ content: Record<string, string> }>)[0].content).toMatchObject({ headline: 'Rate limits bite', body: 'Teams hit it fast.' })
  })

  it("leaves the operator's own words and a slide with a flagged own-copy claim alone", () => {
    const copy = carousel()
    const slides = copy.slides as Array<Record<string, unknown>>
    slides[0].copy_policy = { ...(slides[0].copy_policy as object), operator_fields: ['body'] }
    slides[1].copy_policy = { operator_claim_unsupported: ['employs hundreds of people'] }
    const out = applyLessonRewrite(copy, {
      slides: [{ n: 1, body: 'Teams hit it fast.' }, { n: 2, headline: 'Changed' }],
    }, { allowSlides: true })
    expect(out.slides).toEqual([])
  })

  it('never rewrites the slides of a single-picture graphic', () => {
    const out = applyLessonRewrite(carousel(), { slides: [{ n: 2, headline: 'Changed' }] }, { allowSlides: false })
    expect(out.slides).toEqual([])
  })

  it('a caption handed back unchanged is no rewrite, even without its Sources tail', () => {
    const copy = carousel('Gemini is rate-limiting traffic.\n\nSources: Reuters https://reuters.com/a')
    const out = applyLessonRewrite(copy, { caption: 'Gemini is rate-limiting traffic.' }, { allowSlides: true })
    expect(out.caption).toBe(false)
  })
})

// Staging, 29 Sep: Torchlight 10 (Malaysian AND UAE news) rejected a Bursa IPO caption, the lesson
// said "…why this IPO activity matters to Malaysian business owners…", and the next piece — a UAE rail
// story (content_outputs 1654a648) — was judged to break it and rewritten into this caption, which
// invented an audience, freight, shipments and a general rule about ticketing. The slides are the
// piece's stored slides; the caption is the writer's sentence the judge quoted (the full pre-rewrite
// caption was not stored).
const B52_LESSON = lesson({
  id: 'b52d8d33-5c87-4436-a42b-ffbb2a6fcd14',
  text: 'Open the caption by explaining why this IPO activity matters to Malaysian business owners, then close with one plain line on what it means for them. Replace flat listing with business relevance.',
})
const ETIHAD_QUOTE = 'Dubai and Al Dhaid have the same scheduled station-opening date, but they did not have the same booking status on September 28.'
const ETIHAD_REWRITE = "Etihad Rail's September 30 station openings in Dubai and Al Dhaid matter to Malaysian business owners because they signal how the UAE is expanding regional connectivity in stages. For you, this means planning freight and passenger logistics around phased service rollouts rather than simultaneous network launches. Ticket availability lags behind station openings, so confirm booking windows before scheduling shipments or travel."
function etihadCarousel(caption = ETIHAD_QUOTE) {
  return {
    caption,
    slides: [
      { position: 1, content: { headline: 'Etihad Rail schedules Dubai and Al Dhaid stations for September 30, with different booking status', body: '' } },
      { position: 2, content: { headline: 'Staged expansion', body: 'Etihad Rail began Abu Dhabi–Fujairah passenger operations in June. Dubai and Al Dhaid are scheduled to join the network on September 30, extending service in stages rather than opening every station at once.' } },
      { position: 3, content: { headline: 'Booking snapshot', body: 'When Dubai ticket sales resumed on September 28, Dubai–Abu Dhabi and Dubai–Fujairah journeys were bookable. Bookings from Al Dhaid were not yet available, despite its scheduled September 30 station opening.' } },
      { position: 4, content: { headline: 'Separate dates', body: 'Al Dhaid’s station opening is scheduled for September 30. Its departures were not bookable on September 28. For passengers, the scheduled station opening and the availability of tickets are separate facts.' } },
    ],
  }
}

describe('the rewrite never invents: it may only cut, reorder or rephrase (staging 29 Sep)', () => {
  it('refuses the shipped Etihad rewrite: "Malaysian" and "UAE" appear nowhere in the copy', () => {
    const invented = rewriteInventions(etihadCarousel(), etihadCarousel(ETIHAD_REWRITE))
    expect(invented).toEqual(expect.arrayContaining(['Malaysian', 'UAE']))
    // Names the copy already had, a date it already had, and words that start a sentence are not new.
    for (const known of ['Etihad', 'Rail', 'Dubai', 'Al', 'Dhaid', 'September', '30', 'For', 'Ticket']) {
      expect(invented).not.toContain(known)
    }
  })

  it('passes an honest rewrite: hashtags dropped, sentences reordered, apostrophes and hyphens respelled', () => {
    const before = etihadCarousel(`${ETIHAD_QUOTE} Etihad Rail began Abu Dhabi–Fujairah passenger operations in June. #EtihadRail #UAE`)
    const reordered = 'Etihad Rail began Abu Dhabi-Fujairah passenger operations in June. Dubai and Al Dhaid have the same scheduled station-opening date, but they did not have the same booking status on September 28, the UAE rail network’s latest step.'
    expect(rewriteInventions(before, etihadCarousel(reordered))).toEqual([])
    // A word already there in another case, or a proper noun split by a curly apostrophe, is not new.
    expect(rewriteInventions(before, etihadCarousel("Al Dhaid's station opens on September 30. Separate dates matter."))).toEqual([])
  })

  it('refuses a new number, a new mid-sentence name, and an acronym even at a sentence start', () => {
    const before = etihadCarousel()
    expect(rewriteInventions(before, etihadCarousel(`${ETIHAD_QUOTE} It opens at 25 stations.`))).toEqual(['25'])
    expect(rewriteInventions(before, etihadCarousel(`${ETIHAD_QUOTE} It matters to business owners in Sharjah.`))).toEqual(['Sharjah'])
    expect(rewriteInventions(before, etihadCarousel(`GCC travellers should note it. ${ETIHAD_QUOTE}`))).toEqual(['GCC'])
    // Told not to invent, Haiku still opened a sentence with the lesson's audience (probe, 29 Sep, on
    // the Bursa piece): a NEW word that starts a sentence counts unless it is a plain opener.
    const bursa = { caption: 'September’s Bursa Malaysia IPO activity reached different stages. Evocom began ACE Market trading on September 28.', slides: [] }
    expect(rewriteInventions(bursa, {
      ...bursa, caption: 'September’s Bursa Malaysia IPO activity reached different stages. Malaysian business owners should monitor these market movements. Evocom began ACE Market trading on September 28.',
    })).toEqual(['Malaysian'])
    expect(rewriteInventions(bursa, {
      ...bursa, caption: 'However, Evocom began ACE Market trading on September 28. This came as September’s Bursa Malaysia IPO activity reached different stages.',
    })).toEqual([])
    // A thousands separator is the same number.
    const withCount = etihadCarousel('About 2,200 seats were bookable.')
    expect(rewriteInventions(withCount, etihadCarousel('About 2200 seats were bookable.'))).toEqual([])
  })

  it('knows a word the copy had in the singular or plural; never a demonym or other derivation (PR #1261 r1, 1a)', () => {
    const copy = (caption: string) => ({ caption, slides: [] })
    const before = copy('Rates rose at banks this week. Investors watched the bookings, and small business owners waited.')
    expect(rewriteInventions(before, copy('Bank rates rose this week. Booking numbers moved. Investor interest held. Businesses waited.'))).toEqual([])
    // "Malaysia" never licenses "Malaysian", nor "UAE" "Emirati".
    expect(rewriteInventions(copy('Bursa Malaysia saw two listings.'), copy('Bursa Malaysia saw two listings for Malaysian owners.'))).toEqual(['Malaysian'])
    expect(rewriteInventions(copy('The UAE opened two stations.'), copy('The UAE opened two stations for Emirati riders.'))).toEqual(['Emirati'])
  })

  it('knows an acronym only as written or with its plural "s" (PR #1261 r2, 2)', () => {
    const copy = (caption: string) => ({ caption, slides: [] })
    expect(rewriteInventions(copy('The bank uses its own rates.'), copy('US savers and IT shares moved.'))).toEqual(['US', 'IT'])
    expect(rewriteInventions(copy('Join us, and it will be clear.'), copy('US and IT teams joined.'))).toEqual(['US', 'IT'])
    expect(rewriteInventions(copy('Two IPOs listed.'), copy('The IPO listed.'))).toEqual([])
    expect(rewriteInventions(copy('The IPO listed.'), copy('The IPOs listed.'))).toEqual([])
  })

  it("the lesson's own words are no allowance: the shipped rewrite ends flagged, rewrite_refused, and holds the piece", async () => {
    withLessons([B52_LESSON])
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    mocks.callOpenRouter
      .mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: true, quote: ETIHAD_QUOTE }] }))
      .mockResolvedValueOnce(JSON.stringify({ caption: ETIHAD_REWRITE }))
      // ENG-989 — the targeted rewrite invents the same audience: refused by the same guard.
      .mockResolvedValueOnce(JSON.stringify({ caption: ETIHAD_REWRITE }))

    const result = await enforceLessonsOnCarouselCopy({ client: {} as never, workspaceId: 'ws-1', metadata: {}, carouselCopy: etihadCarousel() })

    // No recheck: nothing was applied, by either rewrite.
    expect(mocks.callOpenRouter).toHaveBeenCalledTimes(3)
    expect(result?.carouselCopy.caption).toBe(ETIHAD_QUOTE)
    expect(result?.record).toMatchObject({
      status: 'flagged',
      failureReason: 'rewrite_refused',
      rewritten: null,
      violations: [{ lessonId: B52_LESSON.id, quote: ETIHAD_QUOTE, kind: 'judged' }],
      targetedRewrite: { lessonIds: [B52_LESSON.id], outcome: 'rewrite_refused' },
    })
    expect(lessonCheckHold(result?.record, new Set([B52_LESSON.id]))).toEqual({ broken: true, unchecked: null })
    expect(lessonCheckBlocksAutoApproval(result?.record, new Set([B52_LESSON.id]))).toBe(true)

    const rewriteSystem = String(mocks.callOpenRouter.mock.calls[1][0])
    expect(rewriteSystem).toContain('Use ONLY what the text already says: you may cut it, reorder it or rephrase it.')
    expect(rewriteSystem).toContain('Never add a fact, number, date, name, place, audience, implication or piece of advice the text does not already contain — not even one the lesson mentions.')
    expect(rewriteSystem).toContain('If a lesson cannot be followed with the text\'s own content, leave that text unchanged')
    const targetedSystem = String(mocks.callOpenRouter.mock.calls[2][0])
    expect(targetedSystem).toContain('Never add a fact, number, date, name, place, audience, implication or piece of advice the post does not already contain — not even one the lesson mentions.')
    expect(String(mocks.callOpenRouter.mock.calls[2][1])).toContain('STILL BROKEN LESSONS:')
  })

  it('a rewrite that returns the text unchanged, or {}, is refused the same way', async () => {
    withLessons([B52_LESSON])
    for (const reply of [{}, { caption: ETIHAD_QUOTE }]) {
      mocks.callOpenRouter.mockReset()
      mocks.callOpenRouter
        .mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: true, quote: ETIHAD_QUOTE }] }))
        .mockResolvedValueOnce(JSON.stringify(reply))
      const result = await enforceLessonsOnCarouselCopy({ client: {} as never, workspaceId: 'ws-1', metadata: {}, carouselCopy: etihadCarousel() })
      expect(result?.record).toMatchObject({ status: 'flagged', failureReason: 'rewrite_refused', rewritten: null })
      expect(result?.carouselCopy.caption).toBe(ETIHAD_QUOTE)
    }
  })
})

describe('the judge applies a lesson only where it fits (staging 29 Sep)', () => {
  it('tells the judge a lesson naming a story, market or audience binds only text about it, and still asks for every lesson', async () => {
    withLessons([B52_LESSON, NAME_THE_VENDOR])
    mocks.callOpenRouter.mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: false, quote: '' }, { n: 2, broken: false, quote: '' }] }))

    const result = await enforceLessonsOnCarouselCopy({ client: {} as never, workspaceId: 'ws-1', metadata: {}, carouselCopy: etihadCarousel() })

    const [system, user] = mocks.callOpenRouter.mock.calls[0] as [string, string]
    expect(system).toContain('A lesson that names a particular story, company, market, country, place or audience')
    expect(system).toContain('applies only to text about that subject or market. Text about something else does not break it: "broken": false.')
    // House style and conventions that name a place still bind every piece (PR #1261 r1, 3).
    expect(system).toContain('Two kinds of lesson still apply to every piece: one about the client\'s own name or house style, and one that names a place only to set a convention ("British spelling", "RM, not MYR").')
    // A ban limited to some stories is a text rule, so the judge reads it (the ban step never does).
    expect(system).toContain('a ban limited to some stories ("For Saudi stories: no emoji") is not, so judge it on text about those stories.')
    expect(system).toContain('exactly ONE result for EACH lesson')
    expect(user).toContain(B52_LESSON.text)
    expect(result?.record).toMatchObject({ status: 'passed', violations: [] })
  })
})

describe('enforceLessonsOnCarouselCopy', () => {
  const params = (copy: Record<string, unknown> = carousel(), metadata: unknown = {}) =>
    ({ client: {} as never, workspaceId: 'ws-1', metadata, carouselCopy: copy })

  it('records nothing for a workspace with no lesson', async () => {
    withLessons([])
    await expect(enforceLessonsOnCarouselCopy(params())).resolves.toBeNull()
    expect(mocks.callOpenRouter).not.toHaveBeenCalled()
  })

  it('a ban alone needs no model: stripped, recorded as repaired', async () => {
    withLessons([HASHTAG_BAN])
    const result = await enforceLessonsOnCarouselCopy(params())
    expect(result?.record.status).toBe('repaired')
    expect(String(result?.carouselCopy.caption)).not.toContain('#')
    expect(mocks.callOpenRouter).not.toHaveBeenCalled()
  })

  it('still sends what a lesson asks besides its ban to the judge (finding 4)', async () => {
    withLessons([HASHTAG_BAN, HASHTAGS_AND_LENGTH])
    expect(judgeableLessons([HASHTAG_BAN, HASHTAGS_AND_LENGTH]).map((l) => l.id)).toEqual(['l-mixed'])
    mocks.callOpenRouter.mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: false, quote: '' }] }))
    const result = await enforceLessonsOnCarouselCopy(params())
    expect(mocks.callOpenRouter).toHaveBeenCalledOnce()
    expect(String(mocks.callOpenRouter.mock.calls[0][1])).toContain('keep captions under three sentences')
    expect(result?.record.status).toBe('repaired')
  })

  it('a broken lesson gets one rewrite and a recheck', async () => {
    withLessons([HASHTAG_BAN, NAME_THE_VENDOR])
    mocks.callOpenRouter
      .mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: true, quote: 'Gemini is rate-limiting production traffic' }] }))
      .mockResolvedValueOnce(JSON.stringify({ caption: 'Google’s Gemini is rate-limiting production traffic.' }))
      .mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: false, quote: '' }] }))

    const result = await enforceLessonsOnCarouselCopy(params())

    expect(result?.record).toMatchObject({
      status: 'repaired',
      rewritten: { caption: true, slides: [] },
      violations: [],
      initialViolations: [{ lessonId: 'l-vendor', quote: 'Gemini is rate-limiting production traffic' }],
    })
    expect(result?.carouselCopy.caption).toBe('Google’s Gemini is rate-limiting production traffic.')
    expect(String(mocks.callOpenRouter.mock.calls[0][1])).not.toContain('Never use hashtags')
  })

  it('a lesson the judge gave no answer for is unchecked, never an implicit pass (PR #1257, #5)', async () => {
    const FREE_TIER = lesson({ id: 'l-free', text: 'Mention that the free tier is affected.' })
    withLessons([NAME_THE_VENDOR, FREE_TIER])
    // A reply cut off by the token cap: what it answered stands, the rest is unanswered (no re-ask).
    mocks.callOpenRouter.mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: false, quote: '' }, { n: 2 }] }))
    mocks.finishes.push('length')

    const result = await enforceLessonsOnCarouselCopy(params(carousel('Gemini is rate-limiting production traffic.')))

    expect(result?.record).toMatchObject({ status: 'unchecked', failureReason: 'lesson_check_incomplete', uncheckedLessonIds: ['l-free'] })
    expect(lessonCheckBlocksAutoApproval(result?.record, new Set(['l-vendor', 'l-free']))).toBe(true)
    // Undoing the unanswered lesson lifts the hold.
    expect(lessonCheckBlocksAutoApproval(result?.record, new Set(['l-vendor']))).toBe(false)
  })

  it('A broken + B unanswered + the recheck out of time: B is carried and still holds (PR #1257 r2, #3)', async () => {
    const FREE_TIER = lesson({ id: 'l-free', text: 'Mention that the free tier is affected.' })
    withLessons([NAME_THE_VENDOR, FREE_TIER])
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mocks.callOpenRouter
      .mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: true, quote: '' }] }))
      // Asked once more for B, it still gives no answer.
      .mockResolvedValueOnce(JSON.stringify({ results: [] }))
      .mockResolvedValueOnce(JSON.stringify({ caption: 'Google’s Gemini is rate-limiting production traffic.' }))
      // The recheck times out.
      .mockRejectedValueOnce(new Error('OpenRouter API timed out'))

    const result = await enforceLessonsOnCarouselCopy(params(carousel('Gemini is rate-limiting production traffic.')))

    expect(mocks.callOpenRouter).toHaveBeenCalledTimes(4)
    // The rewritten copy was never judged: every judged lesson is unchecked on it (PR #1257 r3, #6).
    expect(result?.record).toMatchObject({ status: 'flagged', failureReason: 'recheck_failed', uncheckedLessonIds: ['l-vendor', 'l-free'] })
    // A undone: B, never answered, still holds.
    expect(lessonCheckBlocksAutoApproval(result?.record, new Set(['l-free']))).toBe(true)
  })

  it('a writer that never saw the lessons AND an unanswered lesson: both facts kept, each holds on its own (PR #1257 r2, #5)', async () => {
    const FREE_TIER = lesson({ id: 'l-free', text: 'Mention that the free tier is affected.' })
    withLessons([NAME_THE_VENDOR, FREE_TIER])
    mocks.callOpenRouter.mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: false, quote: '' }] }))
    mocks.finishes.push('length')

    const result = await enforceLessonsOnCarouselCopy(params(carousel('Gemini is rate-limiting production traffic.'), { lessons_unavailable: true }))

    expect(result?.record).toMatchObject({
      status: 'unchecked', failureReason: 'lesson_check_incomplete', uncheckedLessonIds: ['l-free'], writerMissedLessons: true,
    })
    // B undone: the writer still never saw the lessons that remain — it holds while any is active.
    expect(lessonCheckBlocksAutoApproval(result?.record, new Set(['l-vendor']))).toBe(true)
    expect(lessonCheckBlocksAutoApproval(result?.record, new Set())).toBe(false)
  })

  it('a broken lesson and an unanswered one: flagged, and the unanswered one still holds after the broken one is undone', async () => {
    const FREE_TIER = lesson({ id: 'l-free', text: 'Mention that the free tier is affected.' })
    withLessons([NAME_THE_VENDOR, FREE_TIER])
    mocks.callOpenRouter
      .mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: true, quote: '' }] }))
      .mockResolvedValueOnce(JSON.stringify({ results: [] }))
      .mockResolvedValueOnce(JSON.stringify({ caption: 'Google’s Gemini is rate-limiting production traffic.' }))
      .mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: true, quote: '' }] }))
      .mockResolvedValueOnce(JSON.stringify({ results: [] }))

    const result = await enforceLessonsOnCarouselCopy(params(carousel('Gemini is rate-limiting production traffic.')))

    expect(result?.record).toMatchObject({ status: 'flagged', uncheckedLessonIds: ['l-free'] })
    expect(lessonCheckBlocksAutoApproval(result?.record, new Set(['l-free']))).toBe(true)
    expect(lessonCheckBlocksAutoApproval(result?.record, new Set())).toBe(false)
  })

  it('a model that follows the format answers every lesson: nothing broken is not held (PR #1257 r3, #2)', async () => {
    const FREE_TIER = lesson({ id: 'l-free', text: 'Mention that the free tier is affected.' })
    withLessons([NAME_THE_VENDOR, FREE_TIER])
    mocks.callOpenRouter.mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: false, quote: '' }, { n: 2, broken: false, quote: '' }] }))

    const result = await enforceLessonsOnCarouselCopy(params(carousel('Google’s Gemini is rate-limiting traffic; the free tier is hit.')))

    const system = String(mocks.callOpenRouter.mock.calls[0][0])
    expect(system).toContain('exactly ONE result for EACH lesson')
    expect(system).toMatch(/"n": 1[\s\S]*"n": 2[\s\S]*"n": 3/)
    expect(result?.record).toMatchObject({ status: 'passed' })
    expect(result?.record).not.toHaveProperty('uncheckedLessonIds')
    expect(lessonCheckBlocksAutoApproval(result?.record, new Set(['l-vendor', 'l-free']))).toBe(false)
  })

  it('a finished reply that leaves lessons out is asked ONCE more for those only; still missing is unanswered (PR #1257 r3, #2)', async () => {
    const FREE_TIER = lesson({ id: 'l-free', text: 'Mention that the free tier is affected.' })
    withLessons([NAME_THE_VENDOR, FREE_TIER])
    mocks.callOpenRouter
      .mockResolvedValueOnce(JSON.stringify({ results: [] }))
      .mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: false, quote: '' }, { n: 2, broken: false, quote: '' }] }))
    const answered = await enforceLessonsOnCarouselCopy(params(carousel('Google’s Gemini; the free tier is hit.')))
    expect(mocks.callOpenRouter).toHaveBeenCalledTimes(2)
    expect(answered?.record).toMatchObject({ status: 'passed' })

    // Only the missing lessons are asked the second time.
    mocks.callOpenRouter.mockReset()
    mocks.callOpenRouter
      .mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: false, quote: '' }] }))
      .mockResolvedValueOnce(JSON.stringify({ results: [] }))
    const omitted = await enforceLessonsOnCarouselCopy(params(carousel('Google’s Gemini; the free tier is hit.')))
    const second = String(mocks.callOpenRouter.mock.calls[1][1])
    expect(second).toContain(FREE_TIER.text)
    expect(second).not.toContain(NAME_THE_VENDOR.text)
    expect(mocks.callOpenRouter).toHaveBeenCalledTimes(2)
    expect(omitted?.record).toMatchObject({ status: 'unchecked', failureReason: 'lesson_check_incomplete', uncheckedLessonIds: ['l-free'] })
  })

  it('a rewrite cut off by the token cap is never applied: the piece keeps its copy, flagged (PR #1257 r3, #1)', async () => {
    withLessons([NAME_THE_VENDOR])
    mocks.callOpenRouter
      .mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: true, quote: '' }] }))
      .mockResolvedValueOnce('{"caption": "Google’s Gemini is rate-lim')
    mocks.finishes.push('stop', 'length')

    const result = await enforceLessonsOnCarouselCopy(params(carousel('Gemini is rate-limiting production traffic.')))

    expect(result?.carouselCopy.caption).toBe('Gemini is rate-limiting production traffic.')
    expect(result?.record).toMatchObject({ status: 'flagged', failureReason: 'rewrite_truncated', rewritten: null })
    expect((mocks.callOpenRouter.mock.calls[1][2] as { maxTokens: number }).maxTokens).toBeGreaterThanOrEqual(4000)
  })

  it('a judge failure is its own fact: undoing an unapplied ban never lifts it while a judged lesson is active (PR #1257 r3, #5)', async () => {
    withLessons([NO_EXCLAMATIONS, NAME_THE_VENDOR])
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mocks.callOpenRouter.mockRejectedValue(new Error('down'))
    const copy = carousel('Calm caption.')
    const slides = copy.slides as Array<Record<string, unknown>>
    slides[0].content = { headline: 'We did it', body: 'Our own story!' }
    slides[0].copy_policy = { operator_fields: ['body'] }

    const result = await enforceLessonsOnCarouselCopy(params(copy))

    expect(result?.record).toMatchObject({ status: 'flagged', failureReason: 'lesson_check_failed', uncheckedLessonIds: ['l-vendor'] })
    // The ban's lesson undone: the vendor lesson was never checked — still held.
    expect(lessonCheckBlocksAutoApproval(result?.record, new Set(['l-vendor']))).toBe(true)
    expect(lessonCheckBlocksAutoApproval(result?.record, new Set())).toBe(false)
  })

  it('re-judges EVERY lesson after the rewrite: one the rewrite broke is flagged (round 2, #10)', async () => {
    const FREE_TIER = lesson({ id: 'l-free', text: 'Mention that the free tier is affected.' })
    withLessons([NAME_THE_VENDOR, FREE_TIER])
    mocks.callOpenRouter
      .mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: true, quote: '' }, { n: 2, broken: false, quote: '' }] }))
      .mockResolvedValueOnce(JSON.stringify({ caption: 'Google’s Gemini is rate-limiting production traffic.' }))
      .mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: false, quote: '' }, { n: 2, broken: true, quote: 'Google’s Gemini is rate-limiting production traffic.' }] }))

    const result = await enforceLessonsOnCarouselCopy(params(carousel('Gemini is rate-limiting production traffic; the free tier is hit.')))

    const recheck = String(mocks.callOpenRouter.mock.calls[2][1])
    expect(recheck).toContain(NAME_THE_VENDOR.text)
    expect(recheck).toContain(FREE_TIER.text)
    expect(result?.record).toMatchObject({
      status: 'flagged',
      judgedLessonIds: ['l-vendor', 'l-free'],
      violations: [{ lessonId: 'l-free', quote: 'Google’s Gemini is rate-limiting production traffic.' }],
    })
  })

  it("a verbatim ban-only lesson needs no model, so a judge that is down never holds the piece (round 2, #3)", async () => {
    const verbatim = lesson({
      id: 'l-verbatim', text: 'Reviewer\'s correction, in their words: "No hashtags"', bans: [{ field: 'all', pattern: 'hashtags' }],
    })
    withLessons([verbatim])
    mocks.callOpenRouter.mockRejectedValue(new Error('timeout'))
    expect(judgeableLessons([verbatim])).toEqual([])

    const result = await enforceLessonsOnCarouselCopy(params())

    expect(mocks.callOpenRouter).not.toHaveBeenCalled()
    expect(result?.record.status).toBe('repaired')
    expect(lessonCheckBlocksAutoApproval(result?.record, new Set(['l-verbatim']))).toBe(false)
  })

  it('drops a rewrite that brings in a Sources block, and keeps the piece (finding 3)', async () => {
    withLessons([NAME_THE_VENDOR])
    mocks.callOpenRouter
      .mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: true, quote: '' }] }))
      .mockResolvedValueOnce(JSON.stringify({ caption: 'Google’s Gemini is rate-limiting traffic.\n\nSources: Google blog, The Verge' }))
      .mockResolvedValueOnce(JSON.stringify({ caption: 'Google’s Gemini is rate-limiting traffic.\n\nSources: Google blog' }))

    const result = await enforceLessonsOnCarouselCopy(params(carousel('Gemini is rate-limiting traffic.')))

    expect(result?.record).toMatchObject({ status: 'flagged', failureReason: 'rewrite_carried_sources_block', rewritten: null })
    expect(result?.carouselCopy.caption).toBe('Gemini is rate-limiting traffic.')
    // The first rewrite and the targeted one (ENG-989); neither is applied, so no recheck.
    expect(mocks.callOpenRouter).toHaveBeenCalledTimes(3)
  })

  it('still broken after the rewrite: flagged for the reviewer', async () => {
    withLessons([NAME_THE_VENDOR])
    mocks.callOpenRouter
      .mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: true, quote: 'not in the text' }] }))
      .mockResolvedValueOnce(JSON.stringify({ caption: 'Still no vendor here.' }))
      .mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: true, quote: 'Still no vendor here.' }] }))

    const result = await enforceLessonsOnCarouselCopy(params())

    expect(result?.record.status).toBe('flagged')
    expect(result?.record.initialViolations[0].quote).toBeNull()
    expect(result?.record.violations[0]).toMatchObject({ lesson: NAME_THE_VENDOR.text, quote: 'Still no vendor here.' })
    expect(lessonCheckBlocksAutoApproval(result?.record)).toBe(true)
  })

  it('a ban it may not apply is flagged, never reported as repaired (finding 12)', async () => {
    withLessons([NO_EXCLAMATIONS])
    const copy = carousel('Calm caption.')
    const slides = copy.slides as Array<Record<string, unknown>>
    slides[0].content = { headline: 'We did it', body: 'Our own story!' }
    slides[0].copy_policy = { operator_fields: ['body'] }
    const result = await enforceLessonsOnCarouselCopy(params(copy))
    expect(result?.record).toMatchObject({ status: 'flagged', violations: [{ lessonId: 'l-bang', quote: '!', kind: 'ban' }] })
  })

  it('with the seam nearly spent, no model call is made: the bans still run and the record is unchecked (round 3, #6)', async () => {
    withLessons([HASHTAG_BAN, NAME_THE_VENDOR])
    let clock = 1_000_000
    const result = await enforceLessonsOnCarouselCopy({
      ...params(),
      deadlineAt: clock + 3_000,
      now: () => clock,
    })
    expect(mocks.callOpenRouter).not.toHaveBeenCalled()
    expect(result?.record).toMatchObject({ status: 'unchecked', failureReason: 'lesson_check_no_time', judgedLessonIds: ['l-vendor'] })
    expect(String(result?.carouselCopy.caption)).not.toContain('#')
    expect(lessonCheckBlocksAutoApproval(result?.record, new Set(['l-vendor']))).toBe(true)

    // Time for the judge but not for a rewrite and its recheck: flagged, never rewritten blind.
    mocks.callOpenRouter.mockImplementationOnce(async () => {
      clock += 9_000
      return JSON.stringify({ results: [{ n: 1, broken: true, quote: '' }] })
    })
    const late = await enforceLessonsOnCarouselCopy({ ...params(), deadlineAt: clock + 16_000, now: () => clock })
    expect(mocks.callOpenRouter).toHaveBeenCalledOnce()
    expect(late?.record).toMatchObject({ status: 'flagged', failureReason: 'rewrite_no_time' })
  })

  it('gives each model call a timeout within what is left of the budget (round 3, #6)', async () => {
    withLessons([NAME_THE_VENDOR])
    const clock = 5_000_000
    mocks.callOpenRouter.mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: false, quote: '' }] }))
    await enforceLessonsOnCarouselCopy({ ...params(), deadlineAt: clock + 9_000, now: () => clock })
    const options = mocks.callOpenRouter.mock.calls[0][2] as { timeout: number }
    expect(options.timeout).toBeLessThanOrEqual(8_000)
    expect(options.timeout).toBeGreaterThanOrEqual(5_000)
  })

  it('lessons that could not be read, or a check that could not run, are "unchecked" and hold the plan (finding 7)', async () => {
    mocks.loadWorkspaceLessons.mockResolvedValue({ ok: false, error: 'down' })
    const unavailable = await enforceLessonsOnCarouselCopy(params())
    expect(unavailable?.record).toMatchObject({ status: 'unchecked', failureReason: 'lessons_unavailable' })
    expect(lessonCheckBlocksAutoApproval(unavailable?.record)).toBe(true)

    withLessons([NAME_THE_VENDOR])
    mocks.callOpenRouter.mockRejectedValue(new Error('timeout'))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const judgeDown = await enforceLessonsOnCarouselCopy(params())
    expect(judgeDown?.record).toMatchObject({ status: 'unchecked', failureReason: 'lesson_check_failed', judgedLessonIds: ['l-vendor'] })
    expect(lessonCheckBlocksAutoApproval(judgeDown?.record)).toBe(true)
  })

  it('an undo lifts the hold it caused: flagged by an undone lesson, or unchecked on undone lessons (round 2, #4)', () => {
    const flagged = { status: 'flagged', violations: [{ lessonId: 'l-vendor', lesson: 'Name the vendor.', quote: null }] }
    expect(lessonCheckBlocksAutoApproval(flagged, new Set(['l-vendor']))).toBe(true)
    expect(lessonCheckBlocksAutoApproval(flagged, new Set(['l-other']))).toBe(false)
    expect(lessonCheckBlocksAutoApproval(flagged, null)).toBe(true)

    const judgeDown = { status: 'unchecked', failureReason: 'lesson_check_failed', judgedLessonIds: ['l-vendor'], violations: [] }
    expect(lessonCheckBlocksAutoApproval(judgeDown, new Set(['l-vendor', 'l-hashtags']))).toBe(true)
    // Only a ban-only lesson is left: the bans need no model, so nothing is unchecked any more.
    expect(lessonCheckBlocksAutoApproval(judgeDown, new Set(['l-hashtags']))).toBe(false)

    const unreadable = { status: 'unchecked', failureReason: 'lessons_unavailable', violations: [] }
    expect(lessonCheckBlocksAutoApproval(unreadable, new Set(['l-any']))).toBe(true)
    expect(lessonCheckBlocksAutoApproval(unreadable, new Set())).toBe(false)

    const view = describeLessonCheck({ ...flagged, copyFingerprint: 'x' }, carousel(), new Set(['l-other']))
    expect(view).toMatchObject({ status: 'passed', violations: [] })
  })

  it('a writer that never saw the lessons is not a pass, even when the output checks clean (finding 7)', async () => {
    withLessons([HASHTAG_BAN])
    const result = await enforceLessonsOnCarouselCopy(params(carousel('Clean caption.'), { lessons_unavailable: true }))
    expect(result?.record).toMatchObject({ status: 'unchecked', failureReason: 'lessons_unavailable_when_written' })
    expect(lessonCheckBlocksAutoApproval(result?.record)).toBe(true)
  })
})

// ENG-989 — Aurum, 1 Oct: "Provide sufficient context on every slide … name the company and its
// business" was flagged on decks 2d98b5a4 and 62a18961 and they shipped to the reviewer unchanged —
// the one rewrite may only shorten a slide, and naming the company makes the cover longer.
const CONTEXT_LESSON = lesson({
  id: 'l-context',
  targets: ['copy'],
  text: 'Provide sufficient context on every slide: name the company and its business.',
})
function gbBondDeck() {
  return {
    caption: 'GB Bond, the Penang adhesive maker, saw its shares fall on Tuesday after its listing.',
    slides: [
      {
        position: 1,
        content: { headline: 'Shares fall again', body: 'The drop came on Tuesday.' },
        copy_policy: { headline: { max_words: 8 }, body: { max_words: 10 } },
      },
      { position: 2, content: { headline: 'What happened', body: 'The shares fell after the listing.' } },
    ],
  }
}

describe('ENG-989 — one targeted rewrite, then the piece is held', () => {
  const params = (copy: Record<string, unknown> = gbBondDeck()) =>
    ({ client: {} as never, workspaceId: 'ws-aurum', metadata: {}, carouselCopy: copy })

  it('may grow a slide field up to its slot word cap, never one without a cap, and never past the cap', () => {
    const grown = applyLessonRewrite(gbBondDeck(), {
      slides: [
        { n: 1, headline: 'GB Bond shares fall again' },
        { n: 2, headline: 'What happened to GB Bond shares' },
      ],
    }, { allowSlides: true, allowGrowth: true })
    const slides = grown.copy.slides as Array<{ content: Record<string, string> }>
    expect(slides[0].content.headline).toBe('GB Bond shares fall again')
    expect(slides[1].content.headline).toBe('What happened')
    expect(grown.slides).toEqual([1])

    const overCap = applyLessonRewrite(gbBondDeck(), {
      slides: [{ n: 1, headline: 'GB Bond, the Penang adhesive maker, sees its shares fall again' }],
    }, { allowSlides: true, allowGrowth: true })
    expect(overCap.slides).toEqual([])
    // The first rewrite never grows a field.
    expect(applyLessonRewrite(gbBondDeck(), { slides: [{ n: 1, headline: 'GB Bond shares fall again' }] }, { allowSlides: true }).slides).toEqual([])
  })

  it('a lesson the first rewrite could not fix is fixed by the targeted one: moved from the caption, within the cap, rechecked', async () => {
    withLessons([CONTEXT_LESSON])
    mocks.callOpenRouter
      .mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: true, quote: 'Shares fall again' }] }))
      // The first rewrite grows the cover — not allowed there: refused, so the targeted one runs.
      .mockResolvedValueOnce(JSON.stringify({ slides: [{ n: 1, headline: 'GB Bond shares fall again' }] }))
      .mockResolvedValueOnce(JSON.stringify({ slides: [{ n: 1, headline: 'GB Bond shares fall again', body: 'The Penang adhesive maker fell on Tuesday.' }] }))
      .mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: false, quote: '' }] }))

    const result = await enforceLessonsOnCarouselCopy(params())

    expect(mocks.callOpenRouter).toHaveBeenCalledTimes(4)
    const [targetedSystem, targetedUser] = mocks.callOpenRouter.mock.calls[2] as [string, string]
    expect(targetedSystem).toContain('You may bring a fact, name, date or explanation the post states in one place onto a slide that lacks it')
    expect(targetedSystem).toContain('Never take away what a slide already says happened, or any of its numbers or names')
    expect(targetedSystem).toContain('A slide field may grow, but never past the word limit shown beside it.')
    expect(targetedUser).toContain('Headline (at most 8 words): Shares fall again')
    expect((mocks.callOpenRouter.mock.calls[2][2] as { tag: string }).tag).toBe('learning.lesson-rewrite-targeted')
    expect(result?.record).toMatchObject({
      status: 'repaired',
      violations: [],
      rewritten: { caption: false, slides: [1] },
      targetedRewrite: { lessonIds: ['l-context'], outcome: 'applied' },
    })
    const cover = (result?.carouselCopy.slides as Array<{ content: Record<string, string> }>)[0].content
    expect(cover).toEqual({ headline: 'GB Bond shares fall again', body: 'The Penang adhesive maker fell on Tuesday.' })
    expect(lessonCheckHold(result?.record).broken).toBe(false)
  })

  it('the targeted rewrite is held to rewriteInventions against the WRITER\'s copy: a new name is refused and the piece held', async () => {
    withLessons([CONTEXT_LESSON])
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    mocks.callOpenRouter
      .mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: true, quote: 'Shares fall again' }] }))
      .mockResolvedValueOnce(JSON.stringify({ caption: 'GB Bond, the Penang adhesive maker, saw its shares fall on Tuesday.' }))
      .mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: true, quote: 'Shares fall again' }] }))
      .mockResolvedValueOnce(JSON.stringify({ slides: [{ n: 1, headline: 'Bursa Malaysia: GB Bond shares fall' }] }))

    const result = await enforceLessonsOnCarouselCopy(params())

    // No recheck after a refused rewrite.
    expect(mocks.callOpenRouter).toHaveBeenCalledTimes(4)
    expect(result?.record).toMatchObject({
      status: 'flagged',
      failureReason: 'rewrite_refused',
      rewritten: { caption: true, slides: [] },
      violations: [{ lessonId: 'l-context', quote: 'Shares fall again' }],
      targetedRewrite: { lessonIds: ['l-context'], outcome: 'rewrite_refused' },
    })
    // The first rewrite's copy stands; the invented one never ships.
    expect(result?.carouselCopy.caption).toBe('GB Bond, the Penang adhesive maker, saw its shares fall on Tuesday.')
    expect((result?.carouselCopy.slides as Array<{ content: Record<string, string> }>)[0].content.headline).toBe('Shares fall again')
    expect(lessonCheckHold(result?.record, new Set(['l-context']))).toEqual({ broken: true, unchecked: null })
  })

  it('a targeted rewrite that leaves a lesson broken, or is never rechecked, is not kept: the judged copy is held', async () => {
    withLessons([CONTEXT_LESSON])
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const SECOND = lesson({ id: 'l-second', targets: ['copy'], text: 'Explain what the company does.' })
    withLessons([CONTEXT_LESSON, SECOND])
    for (const [recheck, lastFinish] of [
      [Promise.resolve(JSON.stringify({ results: [{ n: 1, broken: true, quote: 'GB Bond shares fall again' }, { n: 2, broken: false, quote: '' }] })), 'stop'],
      [Promise.reject(new Error('judge down')), 'stop'],
      // A reply cut off by the token cap: the targeted lesson was never answered on the new copy.
      [Promise.resolve(JSON.stringify({ results: [{ n: 2, broken: false, quote: '' }] })), 'length'],
    ] as const) {
      recheck.catch(() => undefined)
      mocks.callOpenRouter.mockReset()
      mocks.callOpenRouter
        .mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: true, quote: 'Shares fall again' }, { n: 2, broken: false, quote: '' }] }))
        .mockResolvedValueOnce(JSON.stringify({}))
        .mockResolvedValueOnce(JSON.stringify({ slides: [{ n: 1, headline: 'GB Bond shares fall again' }, { n: 2, body: 'The shares fell.' }] }))
        .mockReturnValueOnce(recheck)
      mocks.finishes.length = 0
      mocks.finishes.push('stop', 'stop', 'stop', lastFinish)

      const result = await enforceLessonsOnCarouselCopy(params())

      expect(result?.carouselCopy).toEqual(gbBondDeck())
      expect(result?.record).toMatchObject({
        status: 'flagged',
        failureReason: 'rewrite_refused',
        rewritten: null,
        violations: [{ lessonId: 'l-context', quote: 'Shares fall again' }],
        targetedRewrite: { lessonIds: ['l-context'] },
      })
      expect(['not_fixed', 'not_rechecked']).toContain(result?.record.targetedRewrite?.outcome)
      expect(result?.record.uncheckedLessonIds).toBeUndefined()
      expect(lessonCheckHold(result?.record, new Set(['l-context']))).toEqual({ broken: true, unchecked: null })
    }
  })

  it('a first rewrite that failed (the model, not its answer) gets no second try', async () => {
    withLessons([CONTEXT_LESSON])
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mocks.callOpenRouter
      .mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: true, quote: 'Shares fall again' }] }))
      .mockRejectedValueOnce(new Error('provider down'))

    const result = await enforceLessonsOnCarouselCopy(params())

    expect(mocks.callOpenRouter).toHaveBeenCalledTimes(2)
    expect(result?.record).toMatchObject({ status: 'flagged', failureReason: 'rewrite_failed' })
    expect(result?.record.targetedRewrite).toBeUndefined()
  })
})

describe('after the render stores its copy (findings 8 and 15)', () => {
  function storedClient(row: Record<string, unknown>) {
    const updates: Array<Record<string, unknown>> = []
    const filters: Array<[string, unknown]> = []
    const client = {
      from: () => {
        const chain: Record<string, unknown> = {}
        chain.select = () => chain
        chain.eq = () => chain
        chain.maybeSingle = async () => ({ data: row, error: null })
        chain.update = (values: Record<string, unknown>) => {
          updates.push(values)
          const query: Record<string, unknown> = { then: (resolve: (value: unknown) => unknown) => resolve({ error: null }) }
          query.eq = (column: string, value: unknown) => {
            filters.push([column, value])
            return query
          }
          return query
        }
        return chain
      },
    }
    return { client: client as never, updates, filters }
  }

  it('re-pins the record to the stored copy, so a copy-fit shortening is not "edited after this check"', async () => {
    withLessons([HASHTAG_BAN])
    const generated = carousel('Clean caption.')
    const record = (await enforceLessonsOnCarouselCopy({ client: {} as never, workspaceId: 'ws-1', metadata: {}, carouselCopy: generated }))!.record
    const fitted = { ...generated, slides: [{ ...generated.slides[0], content: { headline: 'Limits bite', body: 'Teams hit it.' } }, generated.slides[1]] }
    expect(describeLessonCheck(record, fitted)?.describesCopy).toBe(false)

    const { client, updates } = storedClient({ carousel_copy: fitted, lesson_check: record })
    await refreshLessonCheckAfterRender(client, { contentOutputId: 'co-1', workspaceId: 'ws-1' })

    const refreshed = updates[0].lesson_check as Record<string, unknown>
    expect(describeLessonCheck(refreshed, fitted)).toMatchObject({ describesCopy: true, status: 'repaired' })
    expect(refreshed.renderLessonIds).toEqual(['l-hashtags'])
  })

  it('flags a banned "!" a render-time rewrite brought back, and a lesson learned since generation', async () => {
    withLessons([NO_EXCLAMATIONS])
    const stored = carousel('Calm caption.')
    ;(stored.slides as Array<{ content: Record<string, string> }>)[1].content.headline = 'What changed!'
    const { client, updates } = storedClient({ carousel_copy: stored, lesson_check: null })
    await refreshLessonCheckAfterRender(client, { contentOutputId: 'co-1', workspaceId: 'ws-1' })
    expect(updates[0].lesson_check).toMatchObject({ status: 'flagged', violations: [{ lessonId: 'l-bang', quote: '!', kind: 'ban' }] })
  })

  it('ENG-989 — a lesson broken on the stored copy moves a DRAFT to pending_review; a repaired record moves nothing', async () => {
    withLessons([NO_EXCLAMATIONS])
    const stored = carousel('Calm caption.')
    ;(stored.slides as Array<{ content: Record<string, string> }>)[1].content.headline = 'What changed!'
    const flagged = storedClient({ carousel_copy: stored, lesson_check: null })
    await refreshLessonCheckAfterRender(flagged.client, { contentOutputId: 'co-1', workspaceId: 'ws-1' })
    expect(flagged.updates[1]).toEqual({ review_status: 'pending_review' })
    expect(flagged.filters).toContainEqual(['review_status', 'draft'])

    const clean = storedClient({ carousel_copy: carousel('Calm caption.'), lesson_check: null })
    await refreshLessonCheckAfterRender(clean.client, { contentOutputId: 'co-1', workspaceId: 'ws-1' })
    expect(clean.updates).toEqual([])
  })
})

describe('refreshing a record: an undo, an edit, a quote the render removed (round 2, #4)', () => {
  const NOW = '2026-09-29T09:00:00.000Z'
  function flaggedRecord(copy: Record<string, unknown>, violations: LessonCheckRecord['violations']): LessonCheckRecord {
    return {
      version: 1, status: 'flagged', checkedAt: '2026-09-29T08:00:00.000Z', lessonIds: ['l-vendor', 'l-free'], judgedLessonIds: ['l-vendor', 'l-free'],
      bans: [], initialViolations: violations, violations, rewritten: null, notJudged: 0, failureReason: null,
      copyFingerprint: lessonCopyFingerprint(copy),
    }
  }
  const FREE_TIER = lesson({ id: 'l-free', text: 'Mention that the free tier is affected.' })

  it('ENG-989 — keeps what the targeted rewrite did through the post-render refresh (staging 877737c6 lost it)', () => {
    const copy = carousel('Gemini is rate-limiting traffic.')
    const previous = {
      ...flaggedRecord(copy, [{ lessonId: 'l-vendor', lesson: NAME_THE_VENDOR.text, quote: 'Gemini is', kind: 'judged' }]),
      targetedRewrite: { lessonIds: ['l-vendor'], outcome: 'not_fixed' as const },
    }
    const next = refreshedLessonCheck(previous, copy, [NAME_THE_VENDOR], NOW)
    expect(next?.targetedRewrite).toEqual({ lessonIds: ['l-vendor'], outcome: 'not_fixed' })
    expect(refreshedLessonCheck(flaggedRecord(copy, []), copy, [NAME_THE_VENDOR], NOW)).not.toHaveProperty('targetedRewrite')
  })

  it('drops the violation of an undone lesson, and the hold with it', () => {
    const copy = carousel('Gemini is rate-limiting traffic.')
    const previous = flaggedRecord(copy, [{ lessonId: 'l-vendor', lesson: NAME_THE_VENDOR.text, quote: 'Gemini is', kind: 'judged' }])
    const next = refreshedLessonCheck(previous, copy, [FREE_TIER], NOW)
    expect(next).toMatchObject({ status: 'passed', violations: [] })
    expect(lessonCheckBlocksAutoApproval(next, new Set(['l-free']))).toBe(false)
  })

  it('drops a judged violation whose quoted words were edited out, and re-pins to the new copy', () => {
    const copy = carousel('Gemini is rate-limiting traffic.')
    const previous = flaggedRecord(copy, [{ lessonId: 'l-vendor', lesson: NAME_THE_VENDOR.text, quote: 'Gemini is', kind: 'judged' }])
    const edited = carousel('Google’s model is rate-limiting traffic.')
    const next = refreshedLessonCheck(previous, edited, [NAME_THE_VENDOR, FREE_TIER], NOW)
    expect(next).toMatchObject({ status: 'passed', violations: [] })
    expect(next?.copyFingerprint).toBe(lessonCopyFingerprint(edited))
  })

  it('never re-pins over a judged violation nobody re-judged: it stays, and the panel withholds its vouching', () => {
    const copy = carousel('Gemini is rate-limiting traffic.')
    const previous = flaggedRecord(copy, [{ lessonId: 'l-free', lesson: FREE_TIER.text, quote: null, kind: 'judged' }])
    const edited = carousel('Gemini is rate-limiting some traffic.')
    const next = refreshedLessonCheck(previous, edited, [NAME_THE_VENDOR, FREE_TIER], NOW)
    expect(next).toMatchObject({ status: 'flagged', violations: [{ lessonId: 'l-free' }] })
    expect(next?.copyFingerprint).toBe(previous.copyFingerprint)
    expect(describeLessonCheck(next, edited)?.describesCopy).toBe(false)
  })

  it('a flagged record left holding only an unanswered lesson says why — never a stale reason — and B\'s undo lifts it (PR #1257 r2, #4)', () => {
    const FREE_TIER = lesson({ id: 'l-free', text: 'Mention that the free tier is affected.' })
    const copy = carousel('Gemini is rate-limiting traffic.')
    const previous: LessonCheckRecord = {
      ...flaggedRecord(copy, [{ lessonId: 'l-vendor', lesson: NAME_THE_VENDOR.text, quote: 'Gemini is', kind: 'judged' }]),
      failureReason: 'rewrite_refused',
      uncheckedLessonIds: ['l-free'],
    }
    // A (the broken lesson) undone: B was never answered — unchecked, and the reason says so.
    const afterA = refreshedLessonCheck(previous, copy, [FREE_TIER], NOW)
    expect(afterA).toMatchObject({ status: 'unchecked', failureReason: 'lesson_check_incomplete', uncheckedLessonIds: ['l-free'] })
    expect(lessonCheckBlocksAutoApproval(afterA, new Set(['l-free']))).toBe(true)
    // B undone too: nothing holds, and no stale reason is left.
    const afterB = refreshedLessonCheck(afterA, copy, [], NOW)
    expect(afterB).toMatchObject({ status: 'passed', failureReason: null })
    expect(afterB).not.toHaveProperty('uncheckedLessonIds')
    expect(lessonCheckBlocksAutoApproval(afterB, new Set())).toBe(false)
  })

  it('the panel counts the lessons that could not be checked and names only active ones (PR #1257 r2, #6)', () => {
    const copy = carousel('Calm caption.')
    const record = {
      ...flaggedRecord(copy, [
        { lessonId: 'l-undone', lesson: 'An undone lesson.', quote: null, kind: 'judged' as const },
        { lessonId: 'l-vendor', lesson: NAME_THE_VENDOR.text, quote: null, kind: 'judged' as const },
      ]),
      uncheckedLessonIds: ['l-free', 'l-gone'],
    }
    const view = describeLessonCheck(record, copy, new Set(['l-vendor', 'l-free']))
    expect(view).toMatchObject({ status: 'flagged', uncheckedCount: 1, violations: [{ lesson: NAME_THE_VENDOR.text }] })
    expect(JSON.stringify(view)).not.toContain('An undone lesson.')
  })

  it('a rewrite that was never rechecked stays unchecked through the refresh, whatever the quotes (PR #1257 r3, #6)', async () => {
    withLessons([NAME_THE_VENDOR])
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mocks.callOpenRouter
      .mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: true, quote: 'Gemini is rate-limiting traffic.' }] }))
      .mockResolvedValueOnce(JSON.stringify({ caption: 'Google’s Gemini model now limits traffic.' }))
      .mockRejectedValueOnce(new Error('recheck timed out'))
    const generated = carousel('Gemini is rate-limiting traffic.')
    const record = (await enforceLessonsOnCarouselCopy({ client: {} as never, workspaceId: 'ws-1', metadata: {}, carouselCopy: generated }))!.record
    expect(record).toMatchObject({ status: 'flagged', failureReason: 'recheck_failed' })

    // The stored copy no longer has the old quote: the violation is dropped — but the rewritten
    // copy was never judged, so the record is unchecked, never "repaired".
    const stored = carousel('Google’s Gemini model now limits traffic.')
    const refreshed = refreshedLessonCheck(record, stored, [NAME_THE_VENDOR], NOW)
    expect(refreshed).toMatchObject({ status: 'unchecked', uncheckedLessonIds: ['l-vendor'] })
    expect(lessonCheckBlocksAutoApproval(refreshed, new Set(['l-vendor']))).toBe(true)
  })

  it('ONE hold rule: the verdict is the same before and after a refresh (PR #1257 r3, #8)', () => {
    const copy = carousel('Calm caption.')
    const records: LessonCheckRecord[] = [
      // An old unchecked record, written before judgedLessonIds existed.
      { ...flaggedRecord(copy, []), status: 'unchecked', failureReason: 'lesson_check_failed', judgedLessonIds: undefined, lessonIds: ['l-vendor', 'l-free'] },
      { ...flaggedRecord(copy, []), status: 'unchecked', failureReason: 'lessons_unavailable', judgedLessonIds: undefined },
      { ...flaggedRecord(copy, []), status: 'unchecked', failureReason: 'lesson_check_incomplete', uncheckedLessonIds: ['l-free'] },
      { ...flaggedRecord(copy, []), status: 'unchecked', failureReason: 'lessons_unavailable_when_written', writerMissedLessons: true },
      { ...flaggedRecord(copy, [{ lessonId: 'l-vendor', lesson: NAME_THE_VENDOR.text, quote: null, kind: 'judged' }]), uncheckedLessonIds: ['l-free'] },
    ]
    const FREE_TIER = lesson({ id: 'l-free', text: 'Mention that the free tier is affected.' })
    const OTHER = lesson({ id: 'l-other', text: 'Something else entirely.' })
    for (const active of [[NAME_THE_VENDOR, FREE_TIER], [FREE_TIER], [OTHER], []]) {
      const ids = new Set(active.map((l) => l.id))
      for (const record of records) {
        const before = lessonCheckBlocksAutoApproval(record, ids)
        const after = lessonCheckBlocksAutoApproval(refreshedLessonCheck(record, copy, active, NOW), ids)
        expect({ record: record.failureReason, active: [...ids], after }).toEqual({ record: record.failureReason, active: [...ids], after: before })
      }
    }
  })

  it('an unchecked record whose judged lessons were all undone is no longer unchecked', () => {
    const copy = carousel('Calm caption.')
    const previous: LessonCheckRecord = {
      ...flaggedRecord(copy, []), status: 'unchecked', failureReason: 'lesson_check_failed', judgedLessonIds: ['l-vendor'],
    }
    expect(refreshedLessonCheck(previous, copy, [NO_EXCLAMATIONS], NOW)?.status).toBe('passed')
    expect(refreshedLessonCheck(previous, copy, [NAME_THE_VENDOR], NOW)?.status).toBe('unchecked')
  })
})

describe('what the reviewer sees', () => {
  it('withholds the quote once the copy was edited after the check', () => {
    const copy = carousel()
    const record = {
      status: 'flagged',
      copyFingerprint: lessonCopyFingerprint(copy),
      violations: [{ lessonId: 'l', lesson: 'Name the vendor.', quote: 'Gemini is' }],
    }
    expect(describeLessonCheck(record, copy)).toMatchObject({ describesCopy: true, violations: [{ quote: 'Gemini is' }] })
    const edited = { ...copy, caption: 'Edited caption' }
    expect(describeLessonCheck(record, edited)).toMatchObject({ describesCopy: false, violations: [{ lesson: 'Name the vendor.', quote: null }] })
    expect(describeLessonCheck(null, copy)).toBeNull()
  })
})

describe('ENG-975 — an exact-copy deck: the lessons are checked, never applied', () => {
  const exactCarousel = () => ({ ...carousel(), copy_meaning: { version: 1, totalSlides: 2, exactCopy: true } })
  const params = () => ({ client: {} as never, workspaceId: 'ws-1', metadata: {}, carouselCopy: exactCarousel() })

  it('a ban in the operator\'s own caption is flagged for the reviewer, never stripped', async () => {
    withLessons([HASHTAG_BAN])
    const result = await enforceLessonsOnCarouselCopy(params())
    expect(result?.carouselCopy.caption).toBe(SAQIB_CAPTION)
    expect(result?.record.status).toBe('flagged')
    expect(result?.record.violations).toEqual([expect.objectContaining({ lessonId: 'l-hashtags', quote: '#AI', kind: 'ban' })])
  })

  it('a broken lesson is flagged with no rewrite asked for', async () => {
    withLessons([NAME_THE_VENDOR])
    mocks.callOpenRouter.mockResolvedValueOnce(JSON.stringify({ results: [{ n: 1, broken: true, quote: 'Gemini is rate-limiting production traffic' }] }))
    const result = await enforceLessonsOnCarouselCopy(params())
    expect(mocks.callOpenRouter).toHaveBeenCalledOnce()
    expect(result?.record).toMatchObject({ status: 'flagged', failureReason: 'exact_copy', rewritten: null })
    expect(result?.carouselCopy.caption).toBe(SAQIB_CAPTION)
  })
})

describe('ENG-976 — slides added in chat: their lesson record joins the piece\'s', () => {
  const record = (overrides: Partial<LessonCheckRecord>): LessonCheckRecord => ({
    version: 1, status: 'passed', checkedAt: '2026-10-02T00:00:00.000Z', lessonIds: ['l-1'], bans: [], initialViolations: [], violations: [],
    rewritten: null, notJudged: 0, failureReason: null, copyFingerprint: 'old', judgedLessonIds: ['l-1'], ...overrides,
  })
  const copy = { slides: [{ position: 1, content: { headline: 'A', body: 'B' } }] }

  it('a lesson the added slide breaks flags the piece; the record describes the new copy', () => {
    const broken = { lessonId: 'l-2', lesson: 'Never say "game-changer"', quote: 'game-changer', kind: 'judged' as const }
    const merged = mergedAddedSlidesLessonCheck(
      record({}),
      record({ status: 'flagged', lessonIds: ['l-1', 'l-2'], violations: [broken], initialViolations: [broken], failureReason: 'rewrite_refused' }),
      { insertAfter: 3, count: 1 },
      copy,
    )
    expect(merged).toMatchObject({ status: 'flagged', violations: [broken], failureReason: 'rewrite_refused', lessonIds: ['l-1', 'l-2'] })
    expect(merged.copyFingerprint).toBe(lessonCopyFingerprint(copy))
    expect(lessonCheckHold(merged).broken).toBe(true)
  })

  it('a rewrite of the added slide is named at its place in the deck; earlier rewrites move with the slides after it', () => {
    const merged = mergedAddedSlidesLessonCheck(
      record({ status: 'repaired', rewritten: { caption: true, slides: [2, 4] } }),
      record({ status: 'repaired', rewritten: { caption: false, slides: [1] } }),
      { insertAfter: 3, count: 1 },
      copy,
    )
    expect(merged).toMatchObject({ status: 'repaired', rewritten: { caption: true, slides: [2, 4, 5] } })
  })

  it('a judge that could not answer for the added slide leaves the piece unchecked, never passed', () => {
    const merged = mergedAddedSlidesLessonCheck(
      record({}),
      record({ status: 'unchecked', failureReason: 'lesson_check_failed', uncheckedLessonIds: ['l-1'] }),
      { insertAfter: 2, count: 1 },
      copy,
    )
    expect(merged).toMatchObject({ status: 'unchecked', failureReason: 'lesson_check_failed', uncheckedLessonIds: ['l-1'] })
    expect(lessonCheckHold(merged, new Set(['l-1'])).unchecked).not.toBeNull()
  })

  it('a piece with no record yet takes the added slide\'s', () => {
    const merged = mergedAddedSlidesLessonCheck(null, record({ status: 'repaired', rewritten: { caption: false, slides: [1] } }), { insertAfter: 4, count: 1 }, copy)
    expect(merged).toMatchObject({ status: 'repaired', rewritten: { caption: false, slides: [5] }, copyFingerprint: lessonCopyFingerprint(copy) })
  })
})

describe('ENG-1821 — the lessons a feed card names', () => {
  const repeat = { lessonId: 'l-repeat', lesson: 'Do not repeat the same fact across slides.', quote: null, kind: 'judged' as const }
  const stage = { lessonId: 'l-stage', lesson: 'Say whether the IPO is done or a step.', quote: 'Gong Day', kind: 'judged' as const }
  const record = (overrides: Partial<LessonCheckRecord>): LessonCheckRecord => ({
    version: 1, status: 'flagged', checkedAt: '2026-11-02T06:22:00.000Z', lessonIds: ['l-repeat', 'l-stage'], bans: [],
    initialViolations: [repeat, stage], violations: [repeat, stage], rewritten: null, notJudged: 0, failureReason: 'rewrite_refused',
    copyFingerprint: 'x', judgedLessonIds: ['l-repeat', 'l-stage'], targetedRewrite: { lessonIds: ['l-repeat', 'l-stage'], outcome: 'not_fixed' },
    ...overrides,
  })

  it('names every lesson still broken after the automatic fix', () => {
    expect(brokenLessonsForCard(record({}), new Set(['l-repeat', 'l-stage']))).toEqual([repeat.lesson, stage.lesson])
  })

  it('drops a lesson undone since; nothing when all of them were', () => {
    expect(brokenLessonsForCard(record({}), new Set(['l-stage']))).toEqual([stage.lesson])
    expect(brokenLessonsForCard(record({}), new Set())).toEqual([])
  })

  it('names nothing for a piece that passed, was repaired, could not be checked, or was never checked', () => {
    const active = new Set(['l-repeat', 'l-stage'])
    expect(brokenLessonsForCard(record({ status: 'passed', violations: [] }), active)).toEqual([])
    expect(brokenLessonsForCard(record({ status: 'repaired', violations: [] }), active)).toEqual([])
    expect(brokenLessonsForCard(record({ status: 'unchecked', violations: [], failureReason: 'lesson_check_failed' }), active)).toEqual([])
    expect(brokenLessonsForCard(null, active)).toEqual([])
  })

  it('counts every recorded violation when the lessons could not be read', () => {
    expect(brokenLessonsForCard(record({}), null)).toEqual([repeat.lesson, stage.lesson])
  })

  it('names a lesson broken twice (copy and slides) once', () => {
    const visual = { ...repeat, quote: 'Slides 2 and 3', kind: 'visual' as const }
    expect(brokenLessonsForCard(record({ violations: [repeat, visual] }), null)).toEqual([repeat.lesson])
  })
})

// ENG-2449 (production 4a04bbfc, 25 Nov) — the lesson rewrite turned slide 2's "Who ordered it" into slide 3's
// "Who gets the payment": two slides in a row with one headline.
describe('ENG-2449 — the rewrite never gives a slide another slide\'s headline', () => {
  it('refuses a headline another slide has; keeps a different one', () => {
    const copy = {
      caption: 'Sharjah orders Dh20,000 payments.',
      slides: [
        { position: 1, content: { headline: 'Dh20,000 payment ordered for Sharjah beneficiaries', body: 'Here is who ordered it.' } },
        { position: 2, content: { headline: 'Who ordered the payment', body: 'The Ruler directed the payment.' } },
        { position: 3, content: { headline: 'Who gets the payment', body: 'Each registered beneficiary.' } },
      ],
    }
    const out = applyLessonRewrite(copy, { slides: [{ n: 2, headline: 'Who gets the payment' }] }, { allowSlides: true })
    expect((out.copy.slides as Array<{ content: Record<string, string> }>)[1].content.headline).toBe('Who ordered the payment')
    expect(out.slides).toEqual([])
    const kept = applyLessonRewrite(copy, { slides: [{ n: 2, headline: 'Ruler orders it' }] }, { allowSlides: true })
    expect((kept.copy.slides as Array<{ content: Record<string, string> }>)[1].content.headline).toBe('Ruler orders it')
  })

  it('review of #2890 — judged on the final headlines, whatever the order of the reply', () => {
    const copy = () => ({
      caption: 'x',
      slides: [
        { position: 1, content: { headline: 'Sharjah orders payments', body: 'a' } },
        { position: 2, content: { headline: 'Who ordered the payment', body: 'b' } },
        { position: 3, content: { headline: 'Who gets the payment', body: 'c' } },
      ],
    })
    for (const order of [[2, 3], [3, 2]]) {
      const proposals: Record<number, string> = { 2: 'Who gets the payment', 3: 'Each one is paid' }
      const out = applyLessonRewrite(copy(), { slides: order.map((n) => ({ n, headline: proposals[n] })) }, { allowSlides: true })
      const headlines = (out.copy.slides as Array<{ content: Record<string, string> }>).map((slide) => slide.content.headline)
      expect(headlines).toEqual(['Sharjah orders payments', 'Who gets the payment', 'Each one is paid'])
    }
  })

  it('review of #2890 — a headline already close to another may still be fixed', () => {
    const copy = {
      caption: 'x',
      slides: [
        { position: 1, content: { headline: 'Who gets the payment now', body: 'a' } },
        { position: 2, content: { headline: 'Who gets the payment', body: 'b' } },
      ],
    }
    const out = applyLessonRewrite(copy, { slides: [{ n: 1, headline: 'Who gets the payment' }] }, { allowSlides: true })
    expect((out.copy.slides as Array<{ content: Record<string, string> }>)[0].content.headline).toBe('Who gets the payment')
  })
})

describe('ENG-2457 — stripping a ban never makes two slides\' headlines a new repeat', () => {
  // The follow-up PR #2890 left open: could a strip leave two headlines the same? A slide's ban keeps every word (a
  // hashtag keeps its word; a "!" or an emoji is no word), and repeats are judged by words (`duplicatesAnEarlierHeadline`),
  // so two headlines are a repeat after the strip exactly when they were before. This pins it: a change to either breaks here.
  const NO_EMOJI = lesson({ id: 'l-emoji', text: 'No emoji.', targets: ['copy'], bans: [{ field: 'all', pattern: 'emoji' }] })
  const pairs: Array<[string, string]> = [
    ['Sharjah wins big!', 'Sharjah wins big'],
    ['Sharjah wins big 🚀', 'Sharjah wins big'],
    ['Sharjah wins the #Final', 'Sharjah wins the Final'],
    ['🚀 Big night for #Sharjah!', 'Big night for Sharjah'],
    ['Wins! 🎉', 'The crowd stayed late'],
    ['#Sharjah', 'Sharjah fans'],
  ]
  it.each(pairs)('"%s" beside "%s": a repeat after the strip only if before', (first, second) => {
    const deck = { caption: 'A calm caption.', slides: [{ position: 1, content: { headline: first, body: 'One.' } }, { position: 2, content: { headline: second, body: 'Two.' } }] }
    const { copy } = applyLessonBans(deck, [NO_EXCLAMATIONS, NO_EMOJI, HASHTAG_BAN])
    const after = (copy.slides as Array<{ content: Record<string, string> }>).map((slide) => slide.content.headline)
    expect(duplicatesAnEarlierHeadline(after[0], [after[1]])).toBe(duplicatesAnEarlierHeadline(first, [second]))
  })
})
