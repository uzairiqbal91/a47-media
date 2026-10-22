// @vitest-environment node
/**
 * ENG-1225 — a slideshow made from a carousel opens the Publish box with, and posts with, that
 * carousel's full caption (production, 10 Oct: d690ea19 offered only the headline).
 */
import { describe, expect, it, vi } from 'vitest'

import { buildReelContent } from '../create-reel-output'
import { hasHeadlineOnlySlideshowCaption, slideshowCaption, withSlideshowCarouselCaption } from '../slideshow-caption'
import { composerDefaultText } from '@/lib/social/post-capabilities'
import { extractCaption } from '@/lib/social/publish-headless'

const HEADLINE = 'UAE Central Bank launches money-tools hackathon'
const CAROUSEL_CAPTION = 'The UAE Central Bank has launched a hackathon for practical money tools.\n\nApplications close November 30, 2026. Via Gulf News'
/** A carousel as it is stored: the bare format marker as content, the caption on its copy, a web photo. */
const CAROUSEL = {
  content: 'CAROUSEL_FORMAT',
  carousel_copy: {
    caption: CAROUSEL_CAPTION,
    slides: [{ content: { headline: HEADLINE } }],
    render_metadata: { qa_snapshot: { slides: [{ position: 1, content_asset: { reason_code: 'web_search_relevant_image', credit: 'Gulf News', source_url: 'https://gulfnews.com/a' } }] } },
  },
}

function slideshowContent(caption: string) {
  return buildReelContent({
    kind: 'slideshow_reel',
    headline: HEADLINE,
    caption,
    credit: '',
    durationSeconds: 24,
    footage: { source_post_url: null, owner_handle: '', licence_note: 'Slideshow of carousel car-1' },
    slideshowOf: 'car-1',
  })
}

function details(content: unknown) {
  return { content, carousel_copy: null, video_status: 'completed' as const, video_url: 'https://cdn/s.mp4', generated_image_urls: [] }
}

describe('slideshowCaption', () => {
  it('is the carousel\'s full caption, then its web photos\' credit, never the headline', () => {
    expect(slideshowCaption(CAROUSEL, HEADLINE)).toBe(`${CAROUSEL_CAPTION}\n\nPhoto: Gulf News`)
  })

  it('the headline only when the carousel has no caption at all', () => {
    expect(slideshowCaption({ content: 'CAROUSEL_FORMAT', carousel_copy: { caption: '  ' } }, HEADLINE)).toBe(HEADLINE)
  })
})

describe('a new slideshow\'s default caption is its carousel\'s full caption', () => {
  const content = slideshowContent(slideshowCaption(CAROUSEL, HEADLINE))

  it('in the Publish box', () => {
    expect(composerDefaultText(details(content))).toBe(`${CAROUSEL_CAPTION}\n\nPhoto: Gulf News`)
  })

  it('in headless publishing', () => {
    expect(extractCaption(details(content) as never)).toBe(`${CAROUSEL_CAPTION}\n\nPhoto: Gulf News`)
  })

  it('is not read as the old headline-only caption', () => {
    expect(hasHeadlineOnlySlideshowCaption(content)).toBe(false)
  })
})

describe('a slideshow saved before the fix reads its carousel\'s caption', () => {
  function service(row: unknown, error: unknown = null) {
    const filters: Array<[string, unknown]> = []
    const chain: Record<string, unknown> = {}
    chain.select = () => chain
    chain.eq = (col: string, val: unknown) => { filters.push([col, val]); return chain }
    chain.maybeSingle = async () => ({ data: row, error })
    return { client: { from: vi.fn(() => chain) } as never, filters }
  }

  it('the headline-only caption (with or without its photo credit) is the old default', () => {
    expect(hasHeadlineOnlySlideshowCaption(slideshowContent(HEADLINE))).toBe(true)
    expect(hasHeadlineOnlySlideshowCaption(slideshowContent(`${HEADLINE}\n\nPhoto: Gulf News`))).toBe(true)
    expect(hasHeadlineOnlySlideshowCaption(slideshowContent(`${HEADLINE}\n\nA line someone wrote.`))).toBe(false)
    // Only a slideshow: a reposted clip whose caption is its headline is left alone.
    expect(hasHeadlineOnlySlideshowCaption({ ...slideshowContent(HEADLINE), kind: 'clip_reel' })).toBe(false)
  })

  it('opens the Publish box and posts with the carousel\'s caption, read from the same client', async () => {
    const { client, filters } = service(CAROUSEL)
    const output = { ...details(slideshowContent(HEADLINE)), client_workspace_id: 'ws-1' }
    const read = await withSlideshowCarouselCaption(client, output)
    expect(composerDefaultText(read)).toBe(`${CAROUSEL_CAPTION}\n\nPhoto: Gulf News`)
    expect(extractCaption(read as never)).toBe(`${CAROUSEL_CAPTION}\n\nPhoto: Gulf News`)
    expect(filters).toEqual([['id', 'car-1'], ['client_workspace_id', 'ws-1']])
    expect((client as unknown as { from: ReturnType<typeof vi.fn> }).from).toHaveBeenCalledWith('content_outputs')
  })

  it('a row with no workspace is never read across clients', async () => {
    const { client } = service(CAROUSEL)
    const orphan = { ...details(slideshowContent(HEADLINE)), client_workspace_id: null }
    expect(await withSlideshowCarouselCaption(client, orphan)).toBe(orphan)
    expect((client as unknown as { from: ReturnType<typeof vi.fn> }).from).not.toHaveBeenCalled()
  })

  it('a carousel read that throws leaves the piece as it is', async () => {
    const throwing = { from: () => { throw new Error('boom') } } as never
    const old = { ...details(slideshowContent(HEADLINE)), client_workspace_id: 'ws-1' }
    expect(await withSlideshowCarouselCaption(throwing, old)).toBe(old)
  })

  it('an edited caption, an unreadable carousel or a captionless one leaves the piece as it is', async () => {
    const edited = { ...details(slideshowContent('Our own words.')), client_workspace_id: 'ws-1' }
    expect(await withSlideshowCarouselCaption(service(CAROUSEL).client, edited)).toBe(edited)
    const old = { ...details(slideshowContent(HEADLINE)), client_workspace_id: 'ws-1' }
    expect(await withSlideshowCarouselCaption(service(null, { message: 'boom' }).client, old)).toBe(old)
    expect(await withSlideshowCarouselCaption(service({ content: 'CAROUSEL_FORMAT', carousel_copy: null }).client, old)).toBe(old)
  })
})

describe('ENG-1358 — a slideshow of a carousel with photo-style AI pictures says so, once', () => {
  const photoStyle = (slides: unknown[]) => ({
    content: 'CAROUSEL_FORMAT',
    carousel_copy: { caption: CAROUSEL_CAPTION, slides: [{ content: { headline: HEADLINE } }], render_metadata: { qa_snapshot: { slides } } },
  })
  const AI_SLIDE = { position: 2, content_asset: { asset_type: 'typographic_fallback', reason_code: 'no_semantic_image_match' }, picture_register: 'photographic' }

  it('the line follows the photo credit in its paragraph, and is never added twice', () => {
    const carousel = photoStyle([CAROUSEL.carousel_copy.render_metadata.qa_snapshot.slides[0], AI_SLIDE, { ...AI_SLIDE, position: 3 }])
    const caption = slideshowCaption(carousel, HEADLINE)
    expect(caption).toBe(`${CAROUSEL_CAPTION}\n\nPhoto: Gulf News\nSome images are AI-generated.`)
    // The carousel's caption already carrying it (a re-made slideshow): not a second one.
    const again = slideshowCaption({ ...carousel, carousel_copy: { ...carousel.carousel_copy, caption } }, HEADLINE)
    expect(again).toBe(caption)
    expect(again.match(/Some images are AI-generated\./g)).toHaveLength(1)
  })

  it('without a photo credit it is its own paragraph; a carousel with none adds nothing', () => {
    expect(slideshowCaption(photoStyle([AI_SLIDE]), HEADLINE)).toBe(`${CAROUSEL_CAPTION}\n\nSome images are AI-generated.`)
    expect(slideshowCaption(photoStyle([{ position: 1, content_asset: { asset_type: 'typographic_fallback', reason_code: 'no_semantic_image_match' } }]), HEADLINE)).toBe(CAROUSEL_CAPTION)
  })

  it('an old slideshow whose caption is its headline plus the line is still read as headline-only', () => {
    expect(hasHeadlineOnlySlideshowCaption(slideshowContent(`${HEADLINE}\n\nSome images are AI-generated.`))).toBe(true)
  })
})
