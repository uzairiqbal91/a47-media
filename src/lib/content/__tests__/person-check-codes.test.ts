import { describe, expect, it } from 'vitest'
import { readCarouselQaFromCarouselCopy } from '@/lib/content/carousel-qa-snapshot'
import { NAMED_PERSON_PAGE_PORTRAIT, NAMED_PERSON_PORTRAIT, PERSON_NAMED_BY_SHORT_NAME } from '@/lib/content/carousel-subject-requirement'
import { EDIT_KEEPS_SLIDE_CODES } from '@/lib/content/edited-slide-people'
import { AI_PERSON_LIKENESS_CODE, PERSON_CHECK_CODES } from '@/lib/content/no-photo-picture-subject'
import { carouselApprovedWithVideo } from '@/lib/clip-reel/video-carousel-approval'
import { postItPersonChecks } from '@/lib/mcp/post-it-db'

/**
 * ENG-2385 — a portrait on an event slide is handled wherever an AI likeness is: one list, so the two never drift. The
 * publishing holds (the routine's and an API key's) are in `publish-headless.test.ts`.
 */
const copyWith = (code: string) => ({
  slides: [{ headline: 'a' }, { headline: 'b' }],
  render_metadata: { renderer: 'ai_reference', qa_snapshot: { status: 'needs_review', renderedCount: 2, expectedCount: 2, reasonCodes: [code], safeSummary: 'check the person' } },
})

it('the list is the AI likeness, the portrait, (ENG-2402) the photo found under a short name and (ENG-2444) the page portrait', () => {
  expect(PERSON_CHECK_CODES).toEqual([AI_PERSON_LIKENESS_CODE, NAMED_PERSON_PORTRAIT, PERSON_NAMED_BY_SHORT_NAME, NAMED_PERSON_PAGE_PORTRAIT])
})

describe.each(PERSON_CHECK_CODES)('%s', (code) => {
  it('stays on its slide through an edit', () => {
    expect(EDIT_KEEPS_SLIDE_CODES).toContain(code)
  })

  it('asks for a review', () => {
    expect(readCarouselQaFromCarouselCopy(copyWith(code))?.status).toBe('needs_review')
  })

  it('is named on post_it\'s preview', () => {
    expect(Object.values(postItPersonChecks([code]))).toEqual([true])
    expect(postItPersonChecks(['web_photo_placed'])).toEqual({})
    expect(postItPersonChecks(undefined)).toEqual({})
  })

  it('is never approved in passing with a video carousel', async () => {
    const carousel = { id: 'carousel-1', client_workspace_id: 'workspace-1', review_status: 'pending_review', content_class: null, hero_image: null, carousel_copy: copyWith(code) }
    const chain = { select: () => chain, eq: () => chain, order: () => chain, limit: () => chain, in: () => chain, maybeSingle: async () => ({ data: carousel, error: null }) }
    const outcome = await carouselApprovedWithVideo({ from: () => chain } as never, {
      client_workspace_id: 'workspace-1', content: { kind: 'video_carousel', video_carousel_of: 'carousel-1' }, carousel_copy: copyWith(code),
    })
    expect(outcome).toMatchObject({ kind: 'refused' })
    expect(JSON.stringify(outcome)).toMatch(/AI-made image of a real person|a portrait of a person, not a photo of the event|a photo found under a shorter form of the person|a portrait found by its page's caption, not confirmed from the photo itself/)
  })
})

it('ENG-2509 — words measured hard to read, on the cover or a slide, are named on post_it\'s preview too', () => {
  expect(postItPersonChecks(['cover_words_hard_to_read'])).toEqual({ wordsHardToRead: true })
  expect(postItPersonChecks(['slide_words_hard_to_read', 'html_fallback'])).toEqual({ wordsHardToRead: true })
  expect(postItPersonChecks(['html_fallback'])).toEqual({})
})
