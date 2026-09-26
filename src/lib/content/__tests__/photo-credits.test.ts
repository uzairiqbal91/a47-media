import { describe, expect, it } from 'vitest'
import { applyCaptionSources, type SourcedOutput } from '../publish-sources'
import { webPhotoCreditLines } from '../photo-credits'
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
    expect(webPhotoCreditLines(copy)).toEqual(['Photo: hapakenya.com', 'Photo: pulse.ug'])
  })

  it('a cited source photo, an operator photo or an illustration is never credited in the caption', () => {
    const copy = carousel([
      layeredSlide(1, { type: 'real_photo', reasonCode: 'verified_source_relevant_image', credit: 'Reuters', sourceUrl: 'https://reuters.com/a' }),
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

  it('no web photo → the caption is exactly what it was, and no credit field', () => {
    const copy = carousel([layeredSlide(1, { type: 'real_photo', reasonCode: 'verified_source_relevant_image', credit: 'Reuters' })])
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
