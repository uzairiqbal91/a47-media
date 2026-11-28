/**
 * ENG-1000 — the piece screen's Sources list and its per-slide "why this photo" lines.
 *
 * The painted fixtures are trimmed from staging piece f3adcd00 (Ronaldo, ENG-986's proof deck): its
 * `carousel_copy.render_metadata.qa_snapshot` slides and the selected variant's
 * `semantic_image_assignments`, spelled exactly as the renderer wrote them.
 */
import { describe, expect, it } from 'vitest'
import { AI_PHOTO_STYLE_PICTURE_NOTE, reviewSources, slidePhotoReasons } from '@/lib/content/piece-review-sources'
import { pieceCaptionSourcesFields } from '@/lib/agent/piece-caption-sources'

const STORED_SOURCES = [
  { url: 'https://www.aljazeera.com/sports/2026/10/1/why-did-ronaldo-leave', title: 'Why did Ronaldo leave Portugal’s training camp?', excerpt: 'long text', excerpt_v: 2 },
  { url: 'https://www.goal.com/en/lists/ronaldo-leaves', title: 'Ronaldo leaves Portugal training camp', source_name: 'GOAL' },
  { url: 'https://www.goal.com/en/lists/ronaldo-leaves' }, // duplicate — the gate's normaliser drops it
  { url: 'not a url', title: 'dropped' },
  { url: 'https://www.espn.com/soccer/story/_/id/1' },
]

const PAINTED_SLIDES = [
  {
    position: 1,
    photo_desk: { outcome: 'no_photo_passed', rejected: [], considered: 0 },
    reason_codes: ['ai_generated_whole_slide', 'no_real_photo_text_only'],
    content_asset: {
      rationale: 'The operator asked for no illustrations and no real photo passed the checks for this slide, so it is text-only; no picture was generated.',
      asset_type: 'typographic_fallback',
      figure_ban: 'slide',
      reason_code: 'exact_event_photo_unavailable',
      reason_codes: ['no_real_photo_text_only'],
    },
  },
  {
    position: 2,
    photo_desk: {
      outcome: 'placed',
      outlet: 'heavy.com',
      scores: { total: 0.672, entity: 1, semantic: 0.7, same_event: false },
      image_url: 'https://heavy.com/wp-content/uploads/2026/09/portugal.jpg',
      source_url: 'https://heavy.com/sports/soccer/ronaldo-exit/',
      candidate_id: 'visual-search-image-6',
      checks: { relevance: { pass: true, score: 0.672, threshold: 0.5 } },
      checks_passed: ['measured', 'size', 'sharpness', 'editorial_photo', 'watermark', 'unsafe', 'paid_stock', 'relevance', 'right_person'],
    },
    reason_codes: ['html_fallback', 'photo_placed_in_template'],
    content_asset: {
      credit: 'Photo: heavy.com',
      rationale: 'Shows Ronaldo in national team gear.',
      asset_type: 'real_photo',
      source_url: 'https://heavy.com/sports/soccer/ronaldo-exit/',
      reason_code: 'web_search_relevant_image',
      reason_codes: ['web_photo_placed', 'exact_named_entity_match', 'general_topic_match'],
    },
  },
  {
    position: 3,
    photo_desk: {
      outcome: 'placed',
      scores: { total: 0.802, entity: 1, semantic: 0.95, same_event: false },
      source_url: 'https://www.goal.com/en/lists/ronaldo-leaves',
      candidate_id: 'verified-source-image-2',
      checks: {},
      checks_passed: ['measured', 'size', 'sharpness', 'editorial_photo', 'watermark', 'unsafe', 'paid_stock', 'relevance', 'right_person'],
    },
    content_asset: {
      credit: 'goal.com',
      asset_type: 'real_photo',
      source_url: 'https://www.goal.com/en/lists/ronaldo-leaves',
      reason_code: 'verified_source_relevant_image',
      reason_codes: ['exact_named_entity_match', 'strong_semantic_match'],
    },
  },
]

const SELECTED_RENDER_METADATA = {
  semantic_image_assignments: {
    version: 1,
    assignments: [
      {
        position: 1,
        assetType: 'typographic_fallback',
        reasonCode: 'exact_event_photo_unavailable',
        gate: { passed: false, reasonCodes: ['exact_event_not_confirmed', 'photo_shows_wrong_place', 'source_photo_watermarked'] },
        requirement: { kind: 'named_person', protectedEntities: ['Cristiano Ronaldo'], requiresExactEvent: true },
      },
      {
        position: 2,
        assetType: 'real_photo',
        gate: { passed: true, reasonCodes: ['depicts_story_participant'] },
        requirement: { kind: 'generic', protectedEntities: [], requiresExactEvent: false },
      },
      {
        position: 3,
        assetType: 'real_photo',
        gate: { passed: true, reasonCodes: ['named_entity_confirmed'] },
        requirement: { kind: 'named_person', protectedEntities: ['Jorge Jesus'], requiresExactEvent: false },
      },
    ],
  },
}

const painted = (slides: unknown[]) => ({ render_metadata: { qa_snapshot: { status: 'needs_review', slides } } })

describe('the Sources list', () => {
  it('is the same list the chat and the claim check read — ENG-1003’s normaliser, in stored order', () => {
    const listed = reviewSources(STORED_SOURCES)
    expect(listed.map(({ name, url }) => ({ name, url }))).toEqual(pieceCaptionSourcesFields({ sources: STORED_SOURCES }).sources)
    expect(listed.map((source) => source.url)).toEqual([
      'https://www.aljazeera.com/sports/2026/10/1/why-did-ronaldo-leave',
      'https://www.goal.com/en/lists/ronaldo-leaves',
      'https://www.espn.com/soccer/story/_/id/1',
    ])
  })

  it('carries the headline the research stored, and only that', () => {
    const [aljazeera, goal, espn] = reviewSources(STORED_SOURCES)
    expect(aljazeera).toEqual({
      name: 'aljazeera.com',
      url: 'https://www.aljazeera.com/sports/2026/10/1/why-did-ronaldo-leave',
      title: 'Why did Ronaldo leave Portugal’s training camp?',
    })
    expect(goal.name).toBe('GOAL')
    expect(espn).toEqual({ name: 'espn.com', url: 'https://www.espn.com/soccer/story/_/id/1' })
    // The excerpt is evidence for the claim check, not something to show.
    expect(JSON.stringify(reviewSources(STORED_SOURCES))).not.toContain('long text')
  })

  it('is empty, not absent, for a piece that cites nothing', () => {
    expect(reviewSources(null)).toEqual([])
    expect(reviewSources([])).toEqual([])
  })
})

/** The selected variant whose snapshot IS the one on `carousel_copy` — the render that ships. */
const shipping = (copy: ReturnType<typeof painted>, renderMetadata: unknown = SELECTED_RENDER_METADATA) => ({
  qaSnapshot: structuredClone(copy.render_metadata.qa_snapshot),
  renderMetadata,
})

describe('why each photo — a painted deck (staging f3adcd00)', () => {
  const copy = painted(PAINTED_SLIDES)
  const reasons = slidePhotoReasons(copy, shipping(copy))

  it('names why the slide has no photo, from the gate’s stored refusals — the wrong place included', () => {
    expect(reasons[0]).toEqual({
      position: 1,
      outcome: 'no_photo',
      why: 'No photo passed: the photos found could not be confirmed to show this event, showed a different place, or carried a watermark or logo. '
        + 'The request asked for no illustrations, so the slide is text only.',
    })
  })

  it('says where a web-found photo came from, links its page, and why it was picked', () => {
    expect(reasons[1]).toEqual({
      position: 2,
      outcome: 'photo',
      tag: 'real',
      from: { outlet: 'heavy.com', url: 'https://heavy.com/sports/soccer/ronaldo-exit/' },
      why: 'Found by the web photo search, not in a cited article. The caption credits the site. '
        + 'Picked because it shows who or what the slide names and fits the story’s topic. '
        + 'It passed the photo checks: big and sharp enough, no watermark, and it matched the slide.',
    })
  })

  it('a cited article’s photo — and no name the gate did not record as confirmed', () => {
    expect(reasons[2].from).toEqual({ outlet: 'goal.com', url: 'https://www.goal.com/en/lists/ronaldo-leaves' })
    expect(reasons[2].why).toBe(
      'From one of the articles this piece cites. Picked because it shows who or what the slide names and closely matches what the slide says. '
      + 'It passed the photo checks: big and sharp enough, no watermark, and it matched the slide.',
    )
  })

  it('leaks no scores, thresholds, candidate ids, names or the matcher’s own notes (external reviewers read this)', () => {
    const json = JSON.stringify(reasons)
    for (const internal of ['0.672', '0.802', '0.5', 'visual-search-image', 'verified-source-image', 'national team gear', 'Cristiano Ronaldo', 'Jorge Jesus']) {
      expect(json).not.toContain(internal)
    }
  })

  it('without the variant’s gate record, falls back to the slide’s own reason — never an invented one', () => {
    expect(slidePhotoReasons(copy)[0].why).toBe(
      'No photo passed: none could be confirmed to show the event this slide describes. '
      + 'The request asked for no illustrations, so the slide is text only.',
    )
  })

  it('ignores the gate record of a render that no longer ships (a one-slide redo rewrote the snapshot)', () => {
    const stale = shipping(painted(PAINTED_SLIDES.slice(0, 2)))
    expect(slidePhotoReasons(copy, stale)[0].why).not.toContain('different place')
    expect(slidePhotoReasons(copy, { qaSnapshot: null, renderMetadata: SELECTED_RENDER_METADATA })[0].why).not.toContain('different place')
  })

  it('a placed photo whose gate verdict is a refusal (a photo policy let it through) tells the reviewer to look', () => {
    const metadata = structuredClone(SELECTED_RENDER_METADATA)
    metadata.semantic_image_assignments.assignments[1].gate = { passed: false, reasonCodes: ['exact_event_not_confirmed'] }
    const why = slidePhotoReasons(copy, shipping(copy, metadata))[1].why
    expect(why).not.toContain('could not be confirmed to show this event,')
    expect(why).toMatch(/Placed although the checks could not confirm it shows this exact event or person\. Check it\.$/)
  })

  it('a supplied photo on a slide whose OTHER candidates were refused is not told to be checked', () => {
    const supplied = {
      position: 2,
      photo_desk: { outcome: 'placed', operator_supplied: true, checks_passed: [] },
      content_asset: { asset_type: 'real_photo', reason_code: 'operator_upload_selected', credit: 'Operator-supplied photo' },
    }
    const one = painted([supplied])
    const metadata = { semantic_image_assignments: { assignments: [{ position: 2, gate: { passed: false, reasonCodes: ['source_photo_watermarked'] }, requirement: {} }] } }
    expect(slidePhotoReasons(one, shipping(one, metadata))[0].why).not.toContain('Check it')
  })

  it('ENG-985: a painting that looked like a real photo is set text only in the template', () => {
    const slide = {
      position: 3,
      reason_codes: ['html_fallback', 'painted_photoreal_text_only'],
      content_asset: { asset_type: 'ai_fallback', reason_code: 'no_semantic_image_match' },
    }
    expect(slidePhotoReasons(painted([slide]))[0]).toEqual({
      position: 3,
      outcome: 'no_photo',
      why: 'No photo passed: none of the photos found matched what this slide says. '
        + 'Its painted picture looked like a real photo of people, signs or buildings, so the slide was set text only in the brand template.',
    })
  })

  it('lists photo-desk refusals too, each phrase once, at most three', () => {
    const slide = {
      position: 4,
      photo_desk: {
        outcome: 'no_photo_passed',
        considered: 3,
        rejected: [
          { candidate_id: 'a', failed: ['size', 'sharpness'] },
          { candidate_id: 'b', failed: ['watermark', 'size'] },
          { candidate_id: 'c', failed: ['right_person'] },
        ],
      },
      content_asset: { asset_type: 'ai_fallback', reason_code: 'no_semantic_image_match', reason_codes: ['photo_desk_no_photo_artwork'] },
    }
    expect(slidePhotoReasons(painted([slide]))).toEqual([{
      position: 4,
      outcome: 'no_photo',
      tag: 'ai',
      why: 'No photo passed: the photos found were too small for the slide, were too blurry at slide size, or carried a watermark or logo. '
        + 'The style set’s kind of artwork was drawn instead.',
    }])
  })

  it('ENG-2456 — says why the person photos were refused, where the desk recorded it', () => {
    const slide = {
      position: 1,
      photo_desk: {
        outcome: 'no_photo_passed',
        considered: 3,
        rejected: [
          { candidate_id: 'vogue', failed: ['right_person'], person_check: 'page_text_does_not_name_person' },
          { candidate_id: 'old', failed: ['right_person'] },
          { candidate_id: 'blur', failed: ['sharpness', 'right_person'], person_check: 'matcher_does_not_confirm_person' },
        ],
      },
      content_asset: { asset_type: 'ai_fallback', reason_code: 'no_semantic_image_match', reason_codes: ['photo_desk_no_photo_artwork'] },
    }
    expect(slidePhotoReasons(painted([slide]))[0].why).toContain(
      'the photos found were on pages that do not name the person, did not show the right person, or were too blurry at slide size.',
    )
  })

  it('every ENG-986 refusal reads as its own sentence, and a stranger in frame is not "unidentified"', () => {
    const lines = ['photo_shows_wrong_place', 'photo_contradicts_slide', 'unnamed_person_in_frame', 'depicts_unverified_person'].map((code) => {
      const one = painted([PAINTED_SLIDES[0]])
      const metadata = { semantic_image_assignments: { assignments: [{ position: 1, gate: { passed: false, reasonCodes: [code] }, requirement: {} }] } }
      return slidePhotoReasons(one, shipping(one, metadata))[0].why
    })
    expect(lines[0]).toContain('showed a different place')
    expect(lines[1]).toContain('showed something the slide says is not so')
    expect(lines[2]).toContain('showed people the slide does not name')
    expect(lines[3]).toContain('showed someone the story does not mention')
  })

  it('a painted slide with no photo is not called text only: the painter keeps the style set’s picture as artwork', () => {
    const slide = { position: 2, content_asset: { asset_type: 'typographic_fallback', reason_code: 'no_semantic_image_match' } }
    expect(slidePhotoReasons(painted([slide]))[0]).toEqual({
      position: 2,
      outcome: 'no_photo',
      tag: 'ai',
      why: 'No photo passed: none of the photos found matched what this slide says. It was painted from the style set without a real photo.',
    })
    const refused = { position: 3, content_asset: { asset_type: 'typographic_fallback', reason_code: 'no_semantic_image_match', reason_codes: ['generated_figure_refused'] } }
    expect(slidePhotoReasons(painted([refused]))[0].why).toMatch(/A drawn picture showed a person, so it was dropped\.$/)
  })
})

describe('why each photo — the other slide kinds', () => {
  it('a slide whose design has no picture says so, and nothing about refusals', () => {
    const slide = { position: 2, content_asset: { asset_type: 'typographic_fallback', reason_code: 'layout_has_no_picture' } }
    expect(slidePhotoReasons(painted([slide]))).toEqual([
      { position: 2, outcome: 'no_picture_by_design', why: 'No photo needed: this slide’s design has no picture.' },
    ])
  })

  it('illustrations by request: no photo was looked for', () => {
    const slide = { position: 1, content_asset: { asset_type: 'ai_fallback', reason_code: 'no_eligible_real_image', reason_codes: ['illustrations_by_request'] } }
    expect(slidePhotoReasons(painted([slide]))[0]).toEqual({
      position: 1,
      outcome: 'no_photo',
      tag: 'ai',
      why: 'No photo looked for: the request asked for illustrations only, so a picture was drawn.',
    })
  })

  it('a failed drawing does not claim a photo search happened', () => {
    const slide = { position: 1, content_asset: { asset_type: 'typographic_fallback', reason_code: 'ai_generation_failed', reason_codes: ['illustrations_by_request'] } }
    expect(slidePhotoReasons(painted([slide]))[0].why).toBe(
      'No photo, and the picture drawn for this slide failed. It was painted from the style set without a real photo.',
    )
  })

  it('an older slide redrawn from a photo credits that photo', () => {
    const slide = {
      position: 2,
      content_asset: {
        asset_type: 'ai_fallback',
        reason_code: 'photo_redrawn_in_style',
        redraw_source: { web_photo: true, credit: 'Photo: reuters.com', source_url: 'https://www.reuters.com/world/x' },
      },
    }
    expect(slidePhotoReasons(painted([slide]))[0]).toEqual({
      position: 2,
      outcome: 'photo_redrawn',
      tag: 'painted_from_photo',
      from: { outlet: 'reuters.com', url: 'https://www.reuters.com/world/x' },
      why: 'Drawn in the brand’s style from a real photo. The caption credits the photo.',
    })
  })

  it('ENG-2401 — an older record that credited a cited photo with its article\'s headline names the site instead', () => {
    const slide = {
      position: 1,
      content_asset: {
        asset_type: 'ai_fallback',
        reason_code: 'photo_redrawn_in_style',
        redraw_source: { credit: 'Rory McIlroy dedicates eighth Race to Dubai title to his father', source_url: 'https://www.skysports.com/golf/news/1' },
      },
    }
    expect(slidePhotoReasons(painted([slide]))[0].from).toEqual({ outlet: 'skysports.com', url: 'https://www.skysports.com/golf/news/1' })
  })

  it('a photo the checks admitted unconfirmed tells the reviewer to look', () => {
    const slide = {
      position: 1,
      content_asset: {
        asset_type: 'real_photo',
        reason_code: 'web_search_relevant_image',
        credit: 'Photo: example.com',
        source_url: 'https://example.com/a',
        reason_codes: ['web_photo_placed', 'unverified_web_photo_admitted'],
      },
    }
    expect(slidePhotoReasons(painted([slide]))[0].why).toMatch(/Check it: the exact event, or who is in it, could not be confirmed\.$/)
  })

  it('ENG-1893: a still from the piece\'s own video on an unconfirmed face says where it is from and that it needs a check', () => {
    const slide = {
      position: 1,
      content_asset: {
        asset_type: 'real_photo',
        reason_code: 'verified_source_relevant_image',
        credit: 'Still from Aurum Story (YouTube)',
        source_url: 'https://youtu.be/pod?t=12',
        reason_codes: ['source_video_frame_unconfirmed'],
      },
    }
    const why = slidePhotoReasons(painted([slide]))[0].why
    expect(why).toContain('a still from the video this piece was made from')
    expect(why).toMatch(/waits for a person to check it before it posts\.$/)
  })

  it('ENG-982: a free-library photo picked as representative says it is not of this exact event, and credits its licence', () => {
    const slide = {
      position: 1,
      content_asset: {
        asset_type: 'real_photo',
        reason_code: 'web_search_relevant_image',
        credit: 'Jason Mrachina / Flickr via Openverse, CC BY 2.0',
        source_url: 'https://www.flickr.com/photos/ex/8973069052',
        reason_codes: ['web_photo_placed', 'representative_photo', 'exact_named_entity_match'],
      },
    }
    const [reason] = slidePhotoReasons(painted([slide]))
    expect(reason.from).toEqual({ outlet: 'Jason Mrachina / Flickr via Openverse, CC BY 2.0', url: 'https://www.flickr.com/photos/ex/8973069052' })
    expect(reason.why).toContain('Picked because it shows the kind of thing the slide is about (not this exact event) and shows who or what the slide names.')
  })

  it('ENG-2385: a portrait on a slide that mentions an event says it is a portrait, never the event', () => {
    const slide = {
      position: 1,
      content_asset: {
        asset_type: 'real_photo',
        reason_code: 'web_search_relevant_image',
        credit: 'Photo: example.com',
        source_url: 'https://example.com/halzen',
        reason_codes: ['web_photo_placed', 'exact_named_entity_match', 'strong_semantic_match', 'named_person_portrait'],
      },
    }
    const [reason] = slidePhotoReasons(painted([slide]))
    expect(reason.why).toContain('is a portrait of the person the slide names (not a photo of the event it mentions)')
    expect(reason.why).not.toContain('from the same event')
    expect(reason.why).toContain('it is a portrait, not a photo of the event this slide mentions, so it waits for a person before it posts. Check it really is them, and that it suits the slide.')
  })

  it('ENG-2444: a page portrait says a second site confirmed it only when its slide records that', () => {
    const slide = (codes: string[]) => ({
      position: 1,
      content_asset: { asset_type: 'real_photo', reason_code: 'web_search_relevant_image', credit: 'Photo: The Business Year', source_url: 'https://thebusinessyear.com/interview/mattar-al-tayer/', reason_codes: ['web_photo_placed', ...codes] },
    })
    const confirmed = slidePhotoReasons(painted([slide(['named_person_page_portrait', 'page_portrait_second_site'])]))[0].why
    expect(confirmed).toContain('was confirmed by a second site\'s photo of the same face')
    expect(confirmed).toContain('found by its page\'s caption, not confirmed from the photo itself')
    // Held earlier, or kept through new words: the plain wording only.
    const plain = slidePhotoReasons(painted([slide(['named_person_page_portrait'])]))[0].why
    expect(plain).not.toContain('second site')
    expect(plain).toContain('found by its page\'s caption, not confirmed from the photo itself')
  })

  it('a photo supplied for the piece names no outlet and no checks it was never held to', () => {
    const slide = {
      position: 1,
      photo_desk: { outcome: 'placed', operator_supplied: true, failed_checks: ['size'], checks_passed: [] },
      content_asset: { asset_type: 'real_photo', reason_code: 'operator_upload_selected', credit: 'Operator-supplied photo' },
    }
    expect(slidePhotoReasons(painted([slide]))[0]).toEqual({
      position: 1,
      outcome: 'photo',
      tag: 'real',
      why: 'A photo supplied for this piece. Supplied for this piece, so the photo checks did not rule on it.',
    })
  })

  it('reads the layered snapshot too, and a photo the layout never drew is not called a photo', () => {
    const layered = {
      render_metadata: {
        qa_snapshot: {
          slides: [
            { position: 1, reasonCodes: ['web_photo_placed'], asset: { type: 'real_photo', reasonCode: 'web_search_relevant_image', sourceUrl: 'https://www.bbc.com/news/1', credit: 'Photo: bbc.com', assigned: true, rendered: true } },
            { position: 2, reasonCodes: [], asset: { type: 'real_photo', reasonCode: 'verified_source_relevant_image', sourceUrl: 'https://cnn.com/2', assigned: true, rendered: false } },
            { position: 3, reasonCodes: ['typographic_fallback_used'], asset: { type: 'typographic_fallback', reasonCode: 'vision_matcher_unavailable', assigned: false, rendered: false } },
            { position: 4, reasonCodes: ['generated_figure_refused'], asset: { type: 'typographic_fallback', reasonCode: 'no_semantic_image_match', assigned: false, rendered: false } },
          ],
        },
      },
    }
    const reasons = slidePhotoReasons(layered)
    expect(reasons.map((reason) => reason.outcome)).toEqual(['photo', 'no_picture_by_design', 'no_photo', 'no_photo'])
    expect(reasons[0].from).toEqual({ outlet: 'bbc.com', url: 'https://www.bbc.com/news/1' })
    expect(reasons[2].why).toBe('No photo: the photo check could not run for this render. The slide is text only.')
    expect(reasons[3].why).toMatch(/so it was dropped and the slide is text only\.$/)
  })

  it('an unknown reason code gets a plain fallback, not a guess', () => {
    const slide = { reasonCodes: [], position: 1, asset: { type: 'typographic_fallback', reasonCode: 'some_future_code' } }
    expect(slidePhotoReasons({ render_metadata: { qa_snapshot: { slides: [slide] } } })[0].why).toBe(
      'No photo passed the checks for this slide. The slide is text only.',
    )
  })

  it('is empty for a piece with no render record', () => {
    expect(slidePhotoReasons(null)).toEqual([])
    expect(slidePhotoReasons({ caption: 'x' })).toEqual([])
  })

  it('a javascript: link is never handed to the screen', () => {
    const slide = { position: 1, content_asset: { asset_type: 'real_photo', reason_code: 'web_search_relevant_image', credit: 'Photo: x.com', source_url: 'javascript:alert(1)' } }
    expect(slidePhotoReasons(painted([slide]))[0].from).toEqual({ outlet: 'x.com' })
  })
})

describe('ENG-1358 — a slide whose picture is a photo-style AI picture is labelled so', () => {
  it('a painted desk slide: "AI-generated picture (photo style)", in place of the artwork note', () => {
    const slide = {
      position: 4,
      photo_desk: { outcome: 'no_photo_passed', considered: 1, rejected: [{ candidate_id: 'a', failed: ['size'] }] },
      picture_register: 'photographic',
      content_asset: { asset_type: 'typographic_fallback', reason_code: 'no_semantic_image_match', reason_codes: ['photo_desk_no_photo_artwork'] },
    }
    expect(AI_PHOTO_STYLE_PICTURE_NOTE).toBe('AI-generated picture (photo style)')
    expect(slidePhotoReasons(painted([slide]))).toEqual([{
      position: 4,
      outcome: 'ai_photo_style',
      tag: 'ai',
      why: 'No photo passed: the photos found were too small for the slide. '
        + 'AI-generated picture (photo style): made by AI with no people, writing or real places, and the caption says some images are AI-generated.',
    }])
  })

  it('ENG-2231 — an AI image of a named real person never says "no people"', () => {
    const slide = {
      position: 2,
      photo_desk: { outcome: 'no_photo_passed', considered: 0, rejected: [] },
      picture_register: 'photographic',
      reason_codes: ['photo_desk_no_photo_artwork', 'ai_person_likeness'],
      content_asset: { asset_type: 'typographic_fallback', reason_code: 'no_semantic_image_match', reason_codes: ['photo_desk_no_photo_artwork'] },
    }
    const [reason] = slidePhotoReasons(painted([slide]))
    expect(reason.outcome).toBe('ai_photo_style')
    expect(reason.why).toContain('AI made an image of the real person it names')
    expect(reason.why).not.toContain('no people')
  })

  it('a layered slide with a photo-style story picture too; an illustration or a text-only slide is not', () => {
    const layered = {
      render_metadata: {
        qa_snapshot: {
          slides: [
            { position: 1, reasonCodes: ['ai_fallback_used'], asset: { type: 'ai_fallback', reasonCode: 'no_semantic_image_match', imageRegister: 'photographic', assigned: false, rendered: true } },
            { position: 2, reasonCodes: ['ai_fallback_used'], asset: { type: 'ai_fallback', reasonCode: 'no_semantic_image_match', imageRegister: 'illustration', assigned: false, rendered: true } },
          ],
        },
      },
    }
    const reasons = slidePhotoReasons(layered)
    expect(reasons.map((reason) => reason.outcome)).toEqual(['ai_photo_style', 'no_photo'])
    expect(reasons[0].why).toContain(AI_PHOTO_STYLE_PICTURE_NOTE)
    expect(reasons[1].why).not.toContain(AI_PHOTO_STYLE_PICTURE_NOTE)
    // A text-only template slide (ENG-985) never carries the register, so never the label.
    const textOnly = { position: 3, reason_codes: ['html_fallback', 'painted_photoreal_text_only'], content_asset: { asset_type: 'ai_fallback', reason_code: 'no_semantic_image_match' } }
    expect(slidePhotoReasons(painted([textOnly]))[0].outcome).toBe('no_photo')
  })
})

describe('ENG-1893 — "Why each photo" names every photo a several-panel slide shows', () => {
  it('the main photo, then each further panel\'s source', () => {
    const copy = { render_metadata: { qa_snapshot: { slides: [{
      position: 1,
      photo_desk: { outcome: 'placed', candidate_id: 'video-still-1', source_url: 'https://youtu.be/v?t=1', checks_passed: [] },
      content_asset: {
        asset_type: 'real_photo', reason_code: 'verified_source_relevant_image', credit: 'Still from Aurum Story (YouTube)', source_url: 'https://youtu.be/v?t=1',
        extra_photos: [
          { candidate_id: 'video-still-2', source_url: 'https://youtu.be/v?t=2', credit: 'Still from Aurum Story (YouTube)' },
          { candidate_id: 'web-photo-1', source_url: 'https://www.thestar.com.my/news/1', credit: 'Photo: thestar.com.my', web_photo: true },
        ],
      },
    }] } } }
    const [slide] = slidePhotoReasons(copy)
    expect(slide.outcome).toBe('photo')
    expect(slide.alsoFrom).toEqual([
      { outlet: 'Still from Aurum Story (YouTube)', url: 'https://youtu.be/v?t=2' },
      { outlet: 'thestar.com.my', url: 'https://www.thestar.com.my/news/1' },
    ])
    expect(slide.why).toContain('Its other 2 panels show further photos that passed the same checks for this slide.')
  })
})

describe('slidePhotoReasons — a picture note that could not be followed (ENG-2061)', () => {
  it('says so on that slide only', () => {
    const slides = structuredClone(PAINTED_SLIDES)
    slides[0].reason_codes = [...(slides[0].reason_codes ?? []), 'photo_note_not_followed']
    const reasons = slidePhotoReasons(painted(slides))
    expect(reasons.find((reason) => reason.position === 1)!.why).toContain('Your picture note for this slide could not be followed')
    expect(reasons.filter((reason) => reason.position !== 1).every((reason) => !reason.why.includes('picture note'))).toBe(true)
  })
  it('on a slide whose design has no picture, says the note cannot be used there (no "try a different note")', () => {
    const slide = { position: 2, reason_codes: ['photo_note_not_followed'], content_asset: { asset_type: 'typographic_fallback', reason_code: 'layout_has_no_picture' } }
    const [reason] = slidePhotoReasons(painted([slide]))
    expect(reason.why).toContain('can\'t be used on this slide')
    expect(reason.why).not.toContain('Try a different note')
  })
})

describe('ENG-2447 — each slide\'s picture tag, and the photos offered as swaps', () => {
  const webPhoto = (extra: Record<string, unknown> = {}, desk: Record<string, unknown> = {}) => ({
    position: 2,
    reason_codes: [],
    content_asset: { asset_type: 'real_photo', reason_code: 'web_search_relevant_image', source_url: 'https://gulfnews.com/a', credit: 'Photo: gulfnews.com', reason_codes: ['web_photo_placed'] },
    photo_desk: { outcome: 'placed', candidate_id: 'visual-search-image-1', source_url: 'https://gulfnews.com/a', ...desk },
    ...extra,
  })

  it('a real photo as found, one cleaned or enlarged, one edited on request', () => {
    expect(slidePhotoReasons(painted([webPhoto()]))[0].tag).toBe('real')
    expect(slidePhotoReasons(painted([webPhoto({ reason_codes: ['photo_cleaned_by_ai'] })]))[0].tag).toBe('cleaned')
    expect(slidePhotoReasons(painted([webPhoto({ reason_codes: ['photo_upscaled_by_ai'] })]))[0].tag).toBe('cleaned')
    expect(slidePhotoReasons(painted([webPhoto({ edit_people_check: { status: 'checked' } })]))[0].tag).toBe('edited')
  })

  it('a likeness drawn from a real photo is "painted from photo", never "AI picture (photo style)" though its caption says AI', () => {
    const drawn = {
      position: 3,
      reason_codes: ['ai_generated_whole_slide', 'person_drawn_from_photo'],
      content_asset: { asset_type: 'typographic_fallback', reason_code: 'photo_redrawn_in_style', redraw_source: { web_photo: true, credit: 'Photo: gulfnews.com', source_url: 'https://gulfnews.com/m' } },
    }
    expect(slidePhotoReasons(painted([drawn]))[0]).toMatchObject({ outcome: 'photo_redrawn', tag: 'painted_from_photo', from: { outlet: 'gulfnews.com', url: 'https://gulfnews.com/m' } })
  })

  it('an AI picture is "AI"; a text-only slide has no tag', () => {
    const artwork = { position: 4, reason_codes: ['photo_desk_no_photo_artwork'], content_asset: { asset_type: 'typographic_fallback', reason_code: 'no_semantic_image_match' } }
    expect(slidePhotoReasons(painted([artwork]))[0].tag).toBe('ai')
    const textOnly = { ...artwork, reason_codes: ['no_real_photo_text_only'] }
    expect(slidePhotoReasons(painted([textOnly]))[0].tag).toBeUndefined()
  })

  it('the runner-ups the desk kept, at most three, each with its site', () => {
    const runnerUps = [1, 2, 3, 4].map((n) => ({ candidate_id: `visual-search-image-${n + 1}`, image_url: `https://img.example/${n}.jpg`, source_url: `https://news${n}.example/p`, credit: `Photo: news${n}.example`, score: 0.8 }))
    const reason = slidePhotoReasons(painted([webPhoto({}, { runner_ups: [...runnerUps, { candidate_id: 'bad', image_url: 'not a url', source_url: 'x' }] })]))[0]
    expect(reason.runnerUps).toEqual(runnerUps.slice(0, 3).map((entry, index) => ({ candidateId: entry.candidate_id, imageUrl: entry.image_url, outlet: `news${index + 1}.example`, url: entry.source_url })))
    expect(slidePhotoReasons(painted([webPhoto()]))[0].runnerUps).toBeUndefined()
  })
})
