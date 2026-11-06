import { describe, expect, it } from 'vitest'
import { videoCutAskRefusal } from '@/lib/agent/url-drafting-gate'
import type { TurnUrlState } from '@/lib/agent/agent-tools'

const youtube: TurnUrlState = { urls: [{ url: 'https://www.youtube.com/watch?v=D76BdIPTfGw', state: 'read' }] }
const article: TurnUrlState = { urls: [{ url: 'https://www.khaleejtimes.com/business/some-story', state: 'read' }] }

describe('ENG-1958 videoCutAskRefusal', () => {
  it('refuses the production shape: an audio "podcast trailer" of a pasted YouTube link', () => {
    // andre-trungphan prod, 6 Nov 07:56 UTC, run 17dec714 (format_intent as recorded).
    const refusal = videoCutAskRefusal({
      modality: 'audio',
      format_description: 'A 30-second podcast trailer drawn from the supplied Kenn Ricci interview',
      instructions: 'Fast-cut trailer with quick cuts and music. Use punchy moments from the sourced interview.',
    }, youtube)
    expect(refusal).toMatch(/make_reel/)
    expect(refusal).toMatch(/Nothing was made/)
  })

  it('refuses a text "highlight reel" of a pasted TikTok link', () => {
    const state: TurnUrlState = { urls: [{ url: 'https://www.tiktok.com/@a/video/1', state: 'unresolved' }] }
    expect(videoCutAskRefusal({ modality: 'text', format_description: 'a highlight reel of this clip' }, state)).toMatch(/make_reel/)
  })

  it('allows a video SCRIPT for a trailer (text), and audio about a video that is not a cut', () => {
    expect(videoCutAskRefusal({ modality: 'text', text_kind: 'non_article', format_description: 'a script for a 30-second trailer of this interview' }, youtube)).toBeNull()
    expect(videoCutAskRefusal({ modality: 'audio', format_description: 'a 60-second voice summary of this talk' }, youtube)).toBeNull()
  })

  it('allows a trailer-worded audio piece when no video link was pasted this turn', () => {
    expect(videoCutAskRefusal({ modality: 'audio', format_description: 'a podcast trailer for our show' }, article)).toBeNull()
    expect(videoCutAskRefusal({ modality: 'audio', format_description: 'a podcast trailer for our show' }, undefined)).toBeNull()
  })

  it('never touches carousels or images', () => {
    expect(videoCutAskRefusal({ modality: 'carousel', format_description: 'a carousel of highlights from this video' }, youtube)).toBeNull()
    expect(videoCutAskRefusal({ modality: 'image', format_description: 'a trailer poster' }, youtube)).toBeNull()
  })
})
