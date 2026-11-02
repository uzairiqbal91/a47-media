/**
 * ENG-568 — how a pasted VIDEO link is routed at turn start, and the publish rule that did NOT move.
 *
 * Andre's D9 (2026-09-07): the DEFAULT is unchanged. A bare video paste with no words around it
 * stays a reference, because flipping it would make every bare YouTube paste block drafting until a
 * 3-credit read had happened. What changed is only that a video host's cues are now READ, because
 * for the first time there is a way to read the video. Vimeo, which has no adapter, keeps the old
 * short-circuit: promising to cite a video we cannot watch is worse than declining to.
 *
 * D10: the publish gate is untouched. A video-only cited set is still `factual_unverified`.
 */
import { describe, it, expect, vi } from 'vitest'

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
})

import { classifyPastedUrl } from '@/lib/agent/agent-tools'
import { derivePipelineContentClass, hasNonSocialSource } from '@/lib/content/content-class'

const TIKTOK = 'https://www.tiktok.com/@tiktok/video/7680721699171601694'
const YT = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'
const REEL = 'https://www.instagram.com/reel/DVBOpRPgc9Q/'
const VIMEO = 'https://vimeo.com/12345'
const NEWS = 'https://www.reuters.com/world/story'

describe('a bare paste keeps today’s behaviour (D9)', () => {
  it.each([[TIKTOK], [YT]])('%s with no cue is a reference, not a blocking source', (url) => {
    expect(classifyPastedUrl(url, `look at this ${url}`)).toBe('reference_routed')
    expect(classifyPastedUrl(url, url)).toBe('reference_routed')
  })

  /**
   * Instagram is the asymmetry, and it is PRE-EXISTING rather than something ENG-568 introduced:
   * `VIDEO_HOST_SUFFIXES` has never listed instagram.com — correctly, since most Instagram URLs are
   * photos, carousels or profiles. Routing on that list alone left a bare REEL paste falling to the
   * generic tail, where no cue means `unresolved`: drafting blocked, and the model told to pass the
   * reel to research_topic, which is a 3-credit read plus an Apify run for something the operator
   * only meant as a reference. That is exactly what D9 exists to prevent, and it happened on one
   * platform only. Routing on WATCHABILITY instead makes every readable video behave the same.
   */
  it('a bare Instagram reel is a reference, exactly like a bare TikTok or YouTube paste', () => {
    expect(classifyPastedUrl(REEL, REEL)).toBe('reference_routed')
  })

  it('a bare Instagram post link is a reference too — /p/ and /reel/ agree', () => {
    // `classifyWatchUrl` accepts any single Instagram POST (/p/, /reel/, /tv/), because a /p/ link
    // can be either a video or a photo and only the fetch can tell. So both take this branch and
    // both default to a reference. That is the right default for a carousel as well: it is a
    // visual reference, and U3 reads it as one.
    expect(classifyPastedUrl('https://www.instagram.com/p/DAbc123/', 'https://www.instagram.com/p/DAbc123/'))
      .toBe('reference_routed')
  })

  it('an Instagram PROFILE is not a post and keeps the generic routing', () => {
    const profile = 'https://www.instagram.com/natgeo/'
    expect(classifyPastedUrl(profile, profile)).toBe('unresolved')
  })

  it('a bare NEWS paste is still source intent — that default is untouched', () => {
    expect(classifyPastedUrl(NEWS, `${NEWS}`)).toBe('unresolved')
  })
})

describe('a source cue now means what it says', () => {
  it.each([
    ['write about this', 'unresolved'],
    ['cover this for the morning', 'unresolved'],
    ['based on this, draft a carousel', 'unresolved'],
  ])('"%s" routes a video to %s', (prose, expected) => {
    expect(classifyPastedUrl(TIKTOK, `${prose} ${TIKTOK}`)).toBe(expected)
  })

  it('a reference cue still routes to watching only', () => {
    expect(classifyPastedUrl(TIKTOK, `make one in the same style ${TIKTOK}`)).toBe('reference_routed')
  })

  it('conflicting cues ASK, exactly as they do for a news link', () => {
    expect(classifyPastedUrl(TIKTOK, `use this as a template and cite it as a source ${TIKTOK}`)).toBe('asked')
  })
})

describe('ENG-1820 — a request to make something from what the video SAYS reads it', () => {
  it('Amna\'s prod message (2 Nov) — a podcast quote in a carousel "in the same style" — is a source now', () => {
    const msg = `${YT} \n\nWatch this podcast for me and find a moment that is noteworthy or engaging to a viewer. Use that quote in a carousel in the same style as the chosen carousel format.`
    expect(classifyPastedUrl(YT, msg)).toBe('unresolved')
  })

  it.each([
    'make me a carousel from this',
    'turn this into a post',
    'pick 5 quotes from this interview',
    'write a caption for this episode',
  ])('"%s" + a YouTube link reads the video', (prose) => {
    expect(classifyPastedUrl(YT, `${prose} ${YT}`)).toBe('unresolved')
  })

  it('a STRONG reference cue still wins: the link is a look to copy, not a source', () => {
    expect(classifyPastedUrl(YT, `recreate this carousel style ${YT}`)).toBe('reference_routed')
    expect(classifyPastedUrl(YT, `use this as a template for a carousel ${YT}`)).toBe('reference_routed')
    // Review of #2222: the forms that point at the link are strong too.
    expect(classifyPastedUrl(YT, `make a carousel like this ${YT}`)).toBe('reference_routed')
    expect(classifyPastedUrl(YT, `make an infographic in this style ${YT}`)).toBe('reference_routed')
    expect(classifyPastedUrl(YT, `make me slides in the same style as this ${YT}`)).toBe('reference_routed')
    expect(classifyPastedUrl(YT, `copy the caption style of this video ${YT}`)).toBe('reference_routed')
  })

  it('only YouTube, and only one link: reels, TikToks, Instagram posts and two-link messages keep D9', () => {
    expect(classifyPastedUrl(REEL, `make a carousel from this reel ${REEL}`)).toBe('reference_routed')
    expect(classifyPastedUrl(TIKTOK, `write a caption for this ${TIKTOK}`)).toBe('reference_routed')
    const post = 'https://www.instagram.com/p/DAbc123/'
    expect(classifyPastedUrl(post, `make a carousel about our Q3 results ${post}`)).toBe('reference_routed')
    const two = `write a carousel from ${NEWS} in the same style as ${YT}`
    expect(classifyPastedUrl(YT, two)).toBe('reference_routed')
  })

  it('no content or production words: D9 is untouched', () => {
    expect(classifyPastedUrl(TIKTOK, `make one in the same style ${TIKTOK}`)).toBe('reference_routed')
    expect(classifyPastedUrl(YT, `what do you think of this? ${YT}`)).toBe('reference_routed')
  })

  it('a reel made FROM the clip is not blocked — make_reel is not a drafting tool', async () => {
    const { DRAFTING_TOOLS } = await import('@/lib/agent/url-drafting-gate')
    expect(DRAFTING_TOOLS.has('make_reel')).toBe(false)
  })
})

describe('a video host with no reader keeps the old short-circuit', () => {
  it('Vimeo is a reference even when the operator asks to write about it', () => {
    expect(classifyPastedUrl(VIMEO, `write about this ${VIMEO}`)).toBe('reference_routed')
  })

  it('a direct .mp4 file is a reference whatever the words say — it can never be text', () => {
    const mp4 = 'https://cdn.example.com/clip.mp4'
    expect(classifyPastedUrl(mp4, `write about this ${mp4}`)).toBe('reference_routed')
  })

  it('a TikTok PROFILE is not a video and is not watchable', () => {
    const profile = 'https://www.tiktok.com/@tiktok'
    expect(classifyPastedUrl(profile, `write about this ${profile}`)).toBe('reference_routed')
  })
})

describe('the publish gate did NOT move (D10)', () => {
  it('a TikTok or Instagram source never corroborated, and still does not', () => {
    expect(hasNonSocialSource([{ url: TIKTOK }])).toBe(false)
    expect(hasNonSocialSource([{ url: REEL }])).toBe(false)
  })

  /**
   * The hole ENG-568 would have opened. `SOCIAL_HOST_SUFFIXES` does not list youtube.com — correctly,
   * because a YouTube link a search returns is an ordinary page. Until a video could BE a source that
   * cost nothing; after it, a piece sourced only to one YouTube video would have published as
   * verified while the same piece sourced to one TikTok stayed unverified. The `video` label closes
   * it, on the honest signal rather than on a hostname.
   */
  /**
   * ENG-577 — the SAME hole, one class later. A silent video now cites as `video_captions`, and the
   * gate used to test `source_class !== 'video'`: that comparison calls the new string "not a
   * video", so a piece sourced only to one silent YouTube clip would have published as corroborated.
   * `isVideoSourceClass` is what keeps D10 true for every video class rather than for one spelling.
   */
  it('a SILENT video does not corroborate either, on any host', () => {
    expect(hasNonSocialSource([{ url: YT, source_class: 'video_captions' }])).toBe(false)
    expect(hasNonSocialSource([{ url: REEL, source_class: 'video_captions' }])).toBe(false)
    expect(hasNonSocialSource([
      { url: YT, source_class: 'video_captions' },
      { url: TIKTOK, source_class: 'video' },
    ])).toBe(false)
    // ...and a real page alongside one still does, which is what makes the piece publishable.
    expect(hasNonSocialSource([
      { url: YT, source_class: 'video_captions' },
      { url: NEWS },
    ])).toBe(true)
  })

  it('a YouTube TRANSCRIPT does not corroborate, even though youtube.com is not a social host', () => {
    expect(hasNonSocialSource([{ url: YT }])).toBe(true) // the host alone still reads as ordinary
    expect(hasNonSocialSource([{ url: YT, source_class: 'video' }])).toBe(false)
    expect(hasNonSocialSource([
      { url: YT, source_class: 'video' },
      { url: TIKTOK, source_class: 'video' },
    ])).toBe(false)
  })

  it('a piece sourced only to a pasted video classifies unverified', () => {
    expect(derivePipelineContentClass('user_url', true, false)).toBe('factual_unverified')
  })

  it('one non-social source alongside the video is what clears it', () => {
    expect(hasNonSocialSource([{ url: TIKTOK, source_class: 'video' }, { url: NEWS }])).toBe(true)
    expect(derivePipelineContentClass('user_url', true, true)).not.toBe('factual_unverified')
  })
})
