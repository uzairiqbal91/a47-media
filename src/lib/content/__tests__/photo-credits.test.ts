import { describe, expect, it } from 'vitest'
import { applyCaptionSources, type SourcedOutput } from '../publish-sources'
import { AI_PICTURE_CAPTION_LINE, aiPictureCaptionLines, webPhotoCreditLines } from '../photo-credits'
import { buildCarouselQaSnapshot } from '../carousel-qa-snapshot'

/** A layered (`html_css`) QA snapshot slide, as `buildCarouselQaSnapshot` writes it. */
function layeredSlide(position: number, asset: Record<string, unknown>, reasonCodes: string[] = []) {
  return {
    position,
    status: reasonCodes.length ? 'needs_review' : 'pass',
    reasonCodes,
    rendered: true,
    asset: { assigned: true, rendered: true, ...asset },
  }
}

/** A painted (`ai_reference`) slide record, as `render-ai-reference-carousel` writes it. */
function paintedSlide(position: number, contentAsset: Record<string, unknown>) {
  return { position, status: 'needs_review', reason_codes: ['ai_generated_whole_slide'], content_asset: contentAsset }
}

function carousel(slides: unknown[], caption = 'Gold is up.'): Record<string, unknown> {
  return {
    caption,
    slides: slides.map(() => ({ content: {} })),
    render_metadata: { renderer: 'html_css', qa_snapshot: { version: 1, status: 'needs_review', slides } },
  }
}

const webLayered = (position: number, credit: string | undefined, sourceUrl = 'https://www.hapakenya.com/story') =>
  layeredSlide(position, {
    type: 'real_photo',
    reasonCode: 'web_search_relevant_image',
    sourceUrl,
    ...(credit ? { credit } : {}),
  }, ['web_photo_placed'])

describe('ENG-845 — webPhotoCreditLines reads the server-owned render record', () => {
  it('one line per distinct outlet, in slide order', () => {
    const copy = carousel([
      webLayered(3, 'Photo: pulse.ug', 'https://pulse.ug/a'),
      webLayered(1, 'Photo: hapakenya.com'),
      webLayered(5, 'Photo: HapaKenya.com'),
      layeredSlide(2, { type: 'real_photo', reasonCode: 'verified_source_relevant_image', credit: 'CNA', sourceUrl: 'https://cna.asia/x' }),
    ])
    expect(webPhotoCreditLines(copy)).toEqual(['Photo: hapakenya.com', 'Photo: CNA', 'Photo: pulse.ug'])
  })

  it('an operator photo or an illustration is never credited in the caption', () => {
    const copy = carousel([
      layeredSlide(2, { type: 'real_photo', reasonCode: 'operator_upload_selected', credit: 'Operator' }, ['operator_supplied_photo']),
      layeredSlide(3, { type: 'ai_fallback', reasonCode: 'no_semantic_image_match' }, ['ai_fallback_used']),
    ])
    expect(webPhotoCreditLines(copy)).toEqual([])
  })

  it('reads the painted (ai_reference) slide record too', () => {
    const copy = carousel([
      paintedSlide(1, { asset_type: 'real_photo', reason_code: 'web_search_relevant_image', source_url: 'https://www.petronas.com/x', credit: 'Photo: petronas.com', reason_codes: ['web_photo_placed'] }),
      paintedSlide(2, { asset_type: 'ai_fallback', reason_code: 'no_semantic_image_match' }),
    ])
    expect(webPhotoCreditLines(copy)).toEqual(['Photo: petronas.com'])
  })

  it('ENG-891 — a slide redrawn from a web-found photo is credited as an illustration based on it', () => {
    const redrawn = (position: number, credit: string, sourceUrl: string, web = true) => paintedSlide(position, {
      asset_type: 'ai_fallback',
      image_register: 'illustration',
      reason_code: 'photo_redrawn_in_style',
      reason_codes: ['photo_redrawn_in_style'],
      redraw_source: { source_url: sourceUrl, credit, ...(web ? { web_photo: true } : {}) },
    })
    const copy = carousel([
      redrawn(2, 'Photo: Rob Dammers / Wikimedia Commons, CC BY 2.0', 'https://commons.wikimedia.org/wiki/File:X.jpg'),
      paintedSlide(1, { asset_type: 'real_photo', reason_code: 'web_search_relevant_image', source_url: 'https://gulfnews.com/a', credit: 'Photo: gulfnews.com', reason_codes: ['web_photo_placed'] }),
      redrawn(3, 'Photo: gulfnews.com', 'https://gulfnews.com/b'),
      // A cited source's photo, redrawn, is credited too (review, 1 Oct): any redrawing names its source.
      redrawn(4, 'Gulf News', 'https://gulfnews.com/c', false),
    ])
    expect(webPhotoCreditLines(copy)).toEqual([
      'Photo: gulfnews.com',
      'Illustration based on a photo by Rob Dammers / Wikimedia Commons, CC BY 2.0',
      'Illustration based on a photo from gulfnews.com',
      'Illustration based on a photo from Gulf News',
    ])
    const r = applyCaptionSources({ content_class: 'creative', carousel_copy: copy }, 'Caption.', 'instagram')
    expect(r.caption).toBe('Caption.\n\nPhoto: gulfnews.com\nIllustration based on a photo by Rob Dammers / Wikimedia Commons, CC BY 2.0\nIllustration based on a photo from gulfnews.com\nIllustration based on a photo from Gulf News')
  })

  it('a record written before the credit was stored falls back to the photo page host', () => {
    expect(webPhotoCreditLines(carousel([webLayered(1, undefined, 'https://www.pulse.co.ke/p/1')]))).toEqual(['Photo: pulse.co.ke'])
    expect(webPhotoCreditLines(carousel([
      paintedSlide(1, { asset_type: 'real_photo', reason_code: 'web_search_relevant_image', source_url: 'https://en.wikipedia.org/wiki/X' }),
    ]))).toEqual(['Photo: en.wikipedia.org'])
  })

  it('a photo that never reached the slide (no picture box, or a failed slide) is not credited', () => {
    const noBox = webLayered(1, 'Photo: a.com')
    noBox.asset = { ...noBox.asset, rendered: false }
    const failed = { ...webLayered(2, 'Photo: b.com'), rendered: false, status: 'failed' }
    expect(webPhotoCreditLines(carousel([noBox, failed]))).toEqual([])
  })

  it('no carousel, no snapshot or a garbage record → no credits', () => {
    expect(webPhotoCreditLines(null)).toEqual([])
    expect(webPhotoCreditLines({ caption: 'x' })).toEqual([])
    expect(webPhotoCreditLines({ render_metadata: { qa_snapshot: { slides: 'nope' } } })).toEqual([])
  })

  it('the layered snapshot the renderer builds carries the credit through its schema', () => {
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-1',
      contentOutputId: 'out-1',
      phase: 'complete',
      expectedSlideCount: 1,
      imageUrls: ['https://x/1.png'],
      renderMetadata: {
        layout_metrics: [],
        asset_decisions: [{
          position: 1,
          asset_type: 'real_photo',
          reason_code: 'web_search_relevant_image',
          source_url: 'https://www.hapakenya.com/story',
          credit: 'Photo: hapakenya.com',
          reason_codes: ['web_photo_placed'],
          image_assigned: true,
          image_rendered: true,
        }],
      },
    } as never)
    expect(snapshot.slides[0].asset.credit).toBe('Photo: hapakenya.com')
    expect(webPhotoCreditLines({ render_metadata: { qa_snapshot: snapshot } })).toEqual(['Photo: hapakenya.com'])
  })
})

describe('ENG-845 — applyCaptionSources prints the photo credit in the caption', () => {
  const SOURCES = [{ url: 'https://reuters.com/a', source_name: 'Reuters' }]

  it('a factual carousel: the photo line goes under the Sources line, in the same paragraph', () => {
    const out: SourcedOutput = { content_class: 'factual', sources: SOURCES, carousel_copy: carousel([webLayered(1, 'Photo: hapakenya.com')]) }
    const r = applyCaptionSources(out, 'Gold is up.', 'instagram')
    expect(r.blocked).toBe(false)
    expect(r.caption).toBe('Gold is up.\n\nSources: reuters.com\nPhoto: hapakenya.com')
    expect(r.sourceBlock).toBe('\n\nSources: reuters.com')
    expect(r.photoCreditBlock).toBe('Photo: hapakenya.com')
  })

  it('once per distinct outlet, however many slides used it', () => {
    const out: SourcedOutput = {
      content_class: 'creative',
      carousel_copy: carousel([webLayered(1, 'Photo: a.com'), webLayered(2, 'Photo: a.com'), webLayered(3, 'Photo: b.com')]),
    }
    const r = applyCaptionSources(out, 'Caption.', 'instagram')
    expect(r.caption).toBe('Caption.\n\nPhoto: a.com\nPhoto: b.com')
    expect(r.caption.match(/Photo: a\.com/g)).toHaveLength(1)
  })

  it('still credits the photo when the operator leaves the source list off', () => {
    const out: SourcedOutput = { content_class: 'factual', sources: SOURCES, carousel_copy: carousel([webLayered(1, 'Photo: a.com')]) }
    const r = applyCaptionSources(out, 'Caption.', 'instagram', { includeSources: false })
    expect(r).toMatchObject({ caption: 'Caption.\n\nPhoto: a.com', blocked: false, omittedSources: true })
  })

  it('no outside photo → the caption is exactly what it was, and no credit field', () => {
    const copy = carousel([layeredSlide(1, { type: 'real_photo', reasonCode: 'operator_upload_selected', credit: 'Operator' }, ['operator_supplied_photo'])])
    const creative: SourcedOutput = { content_class: 'creative', carousel_copy: copy }
    expect(applyCaptionSources(creative, 'Caption.', 'instagram')).toEqual({ caption: 'Caption.', blocked: false })
    const factual: SourcedOutput = { content_class: 'factual', sources: SOURCES, carousel_copy: copy }
    const withSources = applyCaptionSources(factual, 'Caption.', 'instagram')
    expect(withSources.caption).toBe('Caption.\n\nSources: reuters.com')
    expect(withSources.photoCreditBlock).toBeUndefined()
  })

  it('refuses when the credit is what pushes the caption over the platform limit (X, 280)', () => {
    const out: SourcedOutput = { content_class: 'creative', carousel_copy: carousel([webLayered(1, 'Photo: hapakenya.com')]) }
    const r = applyCaptionSources(out, 'a'.repeat(270), 'x')
    expect(r.blocked).toBe(true)
    expect(r.reason).toMatch(/photo credit/)
    // Room for it → it ships.
    expect(applyCaptionSources(out, 'a'.repeat(200), 'x')).toMatchObject({ blocked: false })
  })

  it('a blocked piece stays blocked on its own reason; the credit does not change it', () => {
    const out: SourcedOutput = { content_class: 'factual_unverified', carousel_copy: carousel([webLayered(1, 'Photo: a.com')]) }
    const r = applyCaptionSources(out, 'Caption.', 'instagram')
    expect(r.blocked).toBe(true)
    expect(r.reason).not.toMatch(/photo credit/)
  })

  it('is idempotent: a caption that already carries the lines is not given them twice', () => {
    const out: SourcedOutput = { content_class: 'creative', carousel_copy: carousel([webLayered(1, 'Photo: a.com')]) }
    const once = applyCaptionSources(out, 'Caption.', 'instagram').caption
    expect(applyCaptionSources(out, once, 'instagram').caption).toBe(once)
  })
})

describe('ENG-1358 — "Some images are AI-generated." once, when a shipped slide is a photo-style AI picture', () => {
  const SOURCES = [{ url: 'https://reuters.com/a', source_name: 'Reuters' }]
  const photoStyleLayered = (position: number) => layeredSlide(position, { type: 'ai_fallback', reasonCode: 'no_semantic_image_match', imageRegister: 'photographic' }, ['ai_fallback_used'])
  const photoStylePainted = (position: number) => ({ ...paintedSlide(position, { asset_type: 'typographic_fallback', reason_code: 'no_semantic_image_match', reason_codes: ['photo_desk_no_photo_artwork'] }), picture_register: 'photographic' })

  it('reads both snapshot shapes, and only a shipped photo-style picture', () => {
    expect(aiPictureCaptionLines(carousel([photoStyleLayered(2)]))).toEqual([AI_PICTURE_CAPTION_LINE])
    expect(aiPictureCaptionLines(carousel([photoStylePainted(2)]))).toEqual([AI_PICTURE_CAPTION_LINE])
    // An illustration, a real photo, a photo-style picture that never reached the slide, a failed slide: none.
    expect(aiPictureCaptionLines(carousel([
      layeredSlide(1, { type: 'ai_fallback', reasonCode: 'no_semantic_image_match', imageRegister: 'illustration' }),
      layeredSlide(2, { type: 'real_photo', reasonCode: 'verified_source_relevant_image' }),
      layeredSlide(3, { type: 'ai_fallback', reasonCode: 'no_semantic_image_match', imageRegister: 'photographic', rendered: false }),
      { ...photoStylePainted(4), status: 'failed' },
      paintedSlide(5, { asset_type: 'typographic_fallback', reason_code: 'no_semantic_image_match' }),
    ]))).toEqual([])
    expect(aiPictureCaptionLines(null)).toEqual([])
  })

  it('added once, however many slides carry one, under every class, after the Sources line', () => {
    const creative: SourcedOutput = { content_class: 'creative', carousel_copy: carousel([photoStylePainted(1), photoStylePainted(2)]) }
    const r = applyCaptionSources(creative, 'Caption.', 'instagram')
    expect(r.caption).toBe('Caption.\n\nSome images are AI-generated.')
    expect(r.aiPictureLine).toBe(AI_PICTURE_CAPTION_LINE)
    const factual: SourcedOutput = { content_class: 'factual', sources: SOURCES, carousel_copy: carousel([photoStyleLayered(2)]) }
    expect(applyCaptionSources(factual, 'Gold is up.', 'instagram').caption).toBe('Gold is up.\n\nSources: reuters.com\nSome images are AI-generated.')
    expect(applyCaptionSources(factual, 'Gold is up.', 'instagram', { includeSources: false }).caption).toBe('Gold is up.\n\nSome images are AI-generated.')
  })

  it('beside a photo credit, the line follows it in the same paragraph', () => {
    const out: SourcedOutput = { content_class: 'creative', carousel_copy: carousel([webLayered(1, 'Photo: a.com'), photoStylePainted(2)]) }
    const r = applyCaptionSources(out, 'Caption.', 'instagram')
    expect(r.caption).toBe('Caption.\n\nPhoto: a.com\nSome images are AI-generated.')
    expect(r).toMatchObject({ photoCreditBlock: 'Photo: a.com', aiPictureLine: AI_PICTURE_CAPTION_LINE })
  })

  it('never twice: a caption that already carries it (a re-publish, a re-render of the same deck) gets no second line', () => {
    const out: SourcedOutput = { content_class: 'creative', carousel_copy: carousel([webLayered(1, 'Photo: a.com'), photoStyleLayered(2)]) }
    const once = applyCaptionSources(out, 'Caption.', 'instagram').caption
    const again = applyCaptionSources(out, once, 'instagram').caption
    expect(again).toBe(once)
    expect(again.match(/Some images are AI-generated\./g)).toHaveLength(1)
    // The credit already there, the line not yet: only the line is added.
    const creditOnly = applyCaptionSources(out, 'Caption.\n\nPhoto: a.com', 'instagram').caption
    expect(creditOnly).toBe('Caption.\n\nPhoto: a.com\nSome images are AI-generated.')
    // A re-render with no photo-style slide adds nothing.
    const plain: SourcedOutput = { content_class: 'creative', carousel_copy: carousel([layeredSlide(1, { type: 'real_photo', reasonCode: 'operator_upload_selected' }, ['operator_supplied_photo'])]) }
    expect(applyCaptionSources(plain, 'Caption.', 'instagram')).toEqual({ caption: 'Caption.', blocked: false })
  })

  it('refuses when the line is what pushes the caption over the platform limit', () => {
    const out: SourcedOutput = { content_class: 'creative', carousel_copy: carousel([photoStyleLayered(1)]) }
    const r = applyCaptionSources(out, 'a'.repeat(270), 'x')
    expect(r.blocked).toBe(true)
    expect(r.reason).toMatch(/AI-generated/)
  })
})

describe('ENG-1819 — a photo the template left off is not credited', () => {
  it('credits the photo only on the slide that shows it', () => {
    const photo = { asset_type: 'real_photo', reason_code: 'web_search_relevant_image', reason_codes: ['web_photo_placed'] }
    expect(webPhotoCreditLines(carousel([
      paintedSlide(1, { ...photo, source_url: 'https://www.thestar.com.my/a', credit: 'Photo: thestar.com.my' }),
      paintedSlide(3, { ...photo, source_url: 'https://commons.wikimedia.org/b', credit: 'Photo: Adoscam / Wikimedia Commons, CC BY-SA 4.0', rendered: false }),
    ]))).toEqual(['Photo: thestar.com.my'])
  })
})

describe('ENG-1893 — every web photo a several-panel slide shows is credited', () => {
  it('a web photo in a further panel gets its caption line; a video still in one gets none', () => {
    const copy = { render_metadata: { qa_snapshot: { slides: [{
      position: 1,
      content_asset: {
        asset_type: 'real_photo', reason_code: 'verified_source_relevant_image', credit: 'Still from Aurum Story (YouTube)', source_url: 'https://youtu.be/v?t=1',
        extra_photos: [
          { candidate_id: 'web-photo-2', source_url: 'https://www.thestar.com.my/news/1', credit: 'Photo: thestar.com.my', web_photo: true },
          { candidate_id: 'video-still-2', source_url: 'https://youtu.be/v?t=2', credit: 'Still from Aurum Story (YouTube)' },
        ],
      },
    }] } } }
    expect(webPhotoCreditLines(copy)).toEqual(['Photo: thestar.com.my'])
  })
})

describe('ENG-2401 — a photo from a cited article is credited to its site, never the article\'s headline', () => {
  /** Staging render 99fc9c93 slide 1 (piece 5dd61d9c), as saved: a studio portrait from a cited article whose source had no publisher name. */
  const kanye = layeredSlide(1, {
    type: 'real_photo',
    credit: 'Kanye West’s January 2 Abu Dhabi Concert: Plans for a 360-Degree Stadium Show',
    sourceUrl: 'https://www.thenationalnews.com/arts-culture/music-stage/2026/11/23/exclusive-kanye-west-to-perform-in-abu-dhabi-on-january-2-with-spectacular-360-degree-show/',
    matchScore: 0.884,
    reasonCode: 'verified_source_relevant_image',
    candidateId: 'verified-source-image-1',
  })

  it('the staging record: the site, not the headline', () => {
    const copy = carousel([kanye, webLayered(2, 'Photo: kazimagazine.com', 'https://kazimagazine.com/news/ye-abu-dhabi')])
    expect(webPhotoCreditLines(copy)).toEqual(['Photo: thenationalnews.com', 'Photo: kazimagazine.com'])
  })

  it('the same on a painted record, a further panel and a kept photo', () => {
    const headline = 'Rory McIlroy dedicates eighth Race to Dubai title to his father'
    const url = 'https://www.skysports.com/golf/news/13612465/rory-mcilroy'
    const copy = { render_metadata: { qa_snapshot: { slides: [
      paintedSlide(1, { asset_type: 'real_photo', reason_code: 'verified_source_relevant_image', credit: headline, source_url: url }),
      paintedSlide(2, {
        asset_type: 'real_photo', reason_code: 'web_search_relevant_image', credit: 'Photo: gulfnews.com', source_url: 'https://gulfnews.com/a', reason_codes: ['web_photo_placed'],
        extra_photos: [{ candidate_id: 'verified-source-image-2', source_url: 'https://www.cnbc.com/b', credit: 'Sachin Tendulkar’s Tribute to MS Dhoni After IPL Retirement' }],
      }),
      // ENG-1500 — a cited photo kept for new words comes back as a web photo with the credit it had.
      layeredSlide(3, { type: 'real_photo', reasonCode: 'web_search_relevant_image', credit: 'How Rupa Biswas Sen’s “Aaj Shanibar” Reached GTA 6', sourceUrl: 'https://www.curlytales.com/c' }, ['web_photo_placed', 'kept_for_new_words']),
    ] } } }
    expect(webPhotoCreditLines(copy)).toEqual(['Photo: skysports.com', 'Photo: gulfnews.com', 'Photo: cnbc.com', 'Photo: curlytales.com'])
  })

  it('a still the reviewer kept keeps its line, however long its channel\'s name (as before ENG-2401)', () => {
    // fix-slides: a chosen still is kept with its own credit and comes back as a kept web photo.
    const kept = layeredSlide(1, { type: 'real_photo', reasonCode: 'web_search_relevant_image', credit: 'Still from The Late Show with Stephen Colbert (YouTube)', sourceUrl: 'https://youtu.be/abc?t=12' }, ['web_photo_placed', 'kept_for_new_words'])
    expect(webPhotoCreditLines(carousel([kept]))).toEqual(['Photo: Still from The Late Show with Stephen Colbert (YouTube)'])
  })

  it('a publisher name, and a labelled credit however long (a licence\'s author and terms), are printed as recorded', () => {
    expect(webPhotoCreditLines(carousel([
      layeredSlide(1, { type: 'real_photo', reasonCode: 'verified_source_relevant_image', credit: 'The New Straits Times', sourceUrl: 'https://www.nst.com.my/a' }),
      layeredSlide(2, { type: 'real_photo', reasonCode: 'verified_source_relevant_image', credit: 'Photo: The National News Abu Dhabi Arts And Culture Desk', sourceUrl: 'https://www.thenationalnews.com/a' }),
      webLayered(3, 'Photo: Amir Shtanger (אמיר שטנגר) / Wikimedia Commons, CC BY-SA 4.0', 'https://commons.wikimedia.org/wiki/File:X.jpg'),
      // An unlabelled licence attribution is never read as a headline either.
      webLayered(4, 'Jason Mrachina / Flickr via Openverse, CC BY 2.0', 'https://www.flickr.com/photos/ex/1'),
    ]))).toEqual([
      'Photo: The New Straits Times',
      'Photo: The National News Abu Dhabi Arts And Culture Desk',
      'Photo: Amir Shtanger (אמיר שטנגר) / Wikimedia Commons, CC BY-SA 4.0',
      'Photo: Jason Mrachina / Flickr via Openverse, CC BY 2.0',
    ])
  })
})

describe('ENG-1978 — a news photo from a cited article is never silently uncredited', () => {
  /** Prod variant 22c79ae2 slide 3, as saved: a Reuters photo from a cited cyprus-mail.com article, full-bleed. */
  const cyprusMailSlide = {
    position: 3,
    status: 'needs_review',
    reason_codes: ['ai_generated_whole_slide', 'photo_window', 'photo_full_bleed_composite', 'photo_window_gate_failed'],
    photo_window: { mode: 'window', outcome: 'full_bleed_composite', reason: 'reference_has_photo_spot' },
    photo_desk: { outcome: 'placed', candidate_id: 'verified-source-image-2', source_url: 'https://cyprus-mail.com/2026/11/05/portugals-ronaldo-announces-international-retirement' },
    content_asset: {
      credit: 'cyprus-mail.com',
      asset_type: 'real_photo',
      source_url: 'https://cyprus-mail.com/2026/11/05/portugals-ronaldo-announces-international-retirement',
      reason_code: 'verified_source_relevant_image',
      reason_codes: ['exact_named_entity_match', 'strong_semantic_match'],
    },
  }
  const commons = (position: number, credit: string) => paintedSlide(position, {
    asset_type: 'real_photo', reason_code: 'web_search_relevant_image', credit, source_url: 'https://commons.wikimedia.org/wiki/File:X.jpg', reason_codes: ['web_photo_placed'],
  })

  it('the prod deck: the full-bleed cited photo gets its line beside the Wikimedia credits', () => {
    const copy = carousel([
      commons(4, 'Photo: Liondartois / Wikimedia Commons, CC BY-SA 4.0'),
      cyprusMailSlide,
      paintedSlide(1, { asset_type: 'real_photo', reason_code: 'web_search_relevant_image', credit: 'Photo: A / Wikimedia Commons, CC BY-SA 3.0', rendered: false, reason_codes: ['web_photo_placed'] }),
    ])
    expect(webPhotoCreditLines(copy)).toEqual(['Photo: cyprus-mail.com', 'Photo: Liondartois / Wikimedia Commons, CC BY-SA 4.0'])
  })

  it('with no recorded credit, the article\'s site is named', () => {
    const { credit: _credit, ...noCredit } = cyprusMailSlide.content_asset
    expect(webPhotoCreditLines(carousel([{ ...cyprusMailSlide, content_asset: noCredit }]))).toEqual(['Photo: cyprus-mail.com'])
    expect(webPhotoCreditLines(carousel([layeredSlide(2, { type: 'real_photo', reasonCode: 'verified_source_relevant_image', sourceUrl: 'https://www.reuters.com/a' })])))
      .toEqual(['Photo: reuters.com'])
  })

  it('a pasted link\'s main photo, an unscored cited photo and a rights-check photo are credited too', () => {
    const photo = (position: number, reasonCode: string, credit: string) => layeredSlide(position, { type: 'real_photo', reasonCode, credit, sourceUrl: 'https://x.example/a' })
    expect(webPhotoCreditLines(carousel([
      photo(1, 'operator_source_primary_image', 'The Star'),
      photo(2, 'vision_matcher_unavailable', 'CNA'),
      photo(3, 'rights_review_required', 'AP'),
    ]))).toEqual(['Photo: The Star', 'Photo: CNA', 'Photo: AP'])
  })

  it('a further panel\'s cited photo is credited; the operator\'s own and a video still are not', () => {
    const copy = { render_metadata: { qa_snapshot: { slides: [{
      position: 1,
      content_asset: {
        asset_type: 'real_photo', reason_code: 'operator_upload_selected', credit: 'Operator-supplied photo',
        extra_photos: [
          { candidate_id: 'verified-source-image-1', source_url: 'https://www.cyprus-mail.com/a', credit: 'Cyprus Mail' },
          { candidate_id: 'verified-source-image-2', source_url: 'https://www.cyprus-mail.com/b' },
          { candidate_id: 'operator-photo-2', source_url: 'https://storage.example/p.jpg', credit: 'Operator-supplied photo' },
          { candidate_id: 'video-still-1', source_url: 'https://youtu.be/v?t=2', credit: 'Still from Aurum Story (YouTube)' },
        ],
      },
    }] } } }
    expect(webPhotoCreditLines(copy)).toEqual(['Photo: Cyprus Mail', 'Photo: cyprus-mail.com'])
  })

  it('the caption that ships carries the line, even when the operator leaves the source list off', () => {
    const out: SourcedOutput = {
      content_class: 'factual',
      sources: [{ url: 'https://cyprus-mail.com/2026/11/05/portugals-ronaldo-announces-international-retirement', source_name: 'cyprus-mail.com' }],
      carousel_copy: carousel([cyprusMailSlide]),
    }
    expect(applyCaptionSources(out, 'Ronaldo retires.', 'instagram').caption)
      .toBe('Ronaldo retires.\n\nSources: cyprus-mail.com\nPhoto: cyprus-mail.com')
    expect(applyCaptionSources(out, 'Ronaldo retires.', 'instagram', { includeSources: false }).caption)
      .toBe('Ronaldo retires.\n\nPhoto: cyprus-mail.com')
  })
})
