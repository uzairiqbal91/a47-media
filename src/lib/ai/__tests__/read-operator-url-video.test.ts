/**
 * ENG-568 — a video the OPERATOR pasted becomes a citable source, through the same adapter shape the
 * X post uses.
 *
 * The properties worth pinning are the boundaries, not the happy path:
 *   - only an OPERATOR-class read reaches the adapter; a FOLLOWED link never does, so a hostile post
 *     cannot spend a paid watch on a video it chose;
 *   - a caller that injects no reader keeps the pre-ENG-568 refusal, which is what leaves the
 *     automation pipeline and the Studio search route untouched;
 *   - the transcript is collapsed to one line, because `buildSynthesisInput` needs byte parity with
 *     the persisted excerpt and `scrubStructural` collapses whitespace on the way in;
 *   - a video with no speech cites its caption and on-screen words as `video_captions` (ENG-577),
 *     and is refused only when it has no words at all.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const fetchXPostMock = vi.fn()
vi.mock('@/lib/ai/x-post', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/x-post')>()
  return {
    ...actual,
    fetchXPost: (...a: unknown[]) => fetchXPostMock(...a),
    // ENG-776 — the thread lookup is a second network call; these suites pin the single-post read.
    fetchXThread: async (post: { text: string; createdAt: string | null; outboundLinks: string[]; statusUrl: string }) => ({
      tweets: [{ id: actual.xStatusId(post.statusUrl) ?? '', text: post.text, createdAt: post.createdAt, outboundLinks: post.outboundLinks }],
      truncated: false,
      dropped: 0,
      lookup: 'ok' as const,
    }),
  }
})
const fetchSourcePageMock = vi.fn()
vi.mock('@/lib/ai/verify-sources', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/verify-sources')>()
  return { ...actual, fetchSourcePage: (...a: unknown[]) => fetchSourcePageMock(...a) }
})

import { createHash } from 'node:crypto'

import { readOperatorUrl, rewindowLabelledVideoExcerpt, type OperatorVideoReader } from '@/lib/ai/read-operator-url'
import { PINNED_FAILURE_MESSAGES, buildSourceBlock, selectCitedSurvivors } from '@/lib/ai/research-topic'
import { classifyWatchUrl } from '@/lib/ingest/social-post-media'
import { VIDEO_CAPTION_LABEL, VIDEO_SPOKEN_LABEL, VERBATIM_QUOTES_LABEL, VIDEO_SUMMARY_LABEL, sourceClassNote } from '@/lib/content/sources'

const TIKTOK = 'https://www.tiktok.com/@tiktok/video/7680721699171601694'
const NEWS = 'https://www.reuters.com/world/story'

const VIDEO = {
  transcript: 'The fee drops to one hundred dirhams\non the first of October.',
  platform: 'tiktok' as const,
  author: '@tiktok',
  caption: 'Everything changing next month',
  postedAt: '2026-09-02T00:03:08.000Z',
  canonicalUrl: TIKTOK,
}

function reader(overrides: Partial<OperatorVideoReader> = {}): OperatorVideoReader {
  return {
    handles: (url: string) => url.includes('tiktok.com'),
    read: vi.fn(async () => ({ ok: true as const, video: VIDEO })),
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  fetchSourcePageMock.mockResolvedValue({
    ok: false,
    rejected: { finalUrl: NEWS, reason: 'social_host', httpStatus: null },
  })
})

describe('a SILENT video cites its written words, and never its own report of silence', () => {
  // The prompt tells the model to write "(no spoken words)" for a silent clip, and the repo's own
  // recorded probe fixture proves it complies. A falsy check alone therefore never fires: the
  // sentinel is a non-empty string, so the clip would clear the survivor shape and be CITED, with
  // the model's report of an absence as the entire evidence. Three credits, one bogus citation.
  //
  // ENG-577 changed the REMEDY, not that guarantee. A silent clip is no longer refused outright —
  // its caption and on-screen words are the poster's own writing and are cited as `video_captions` —
  // but the sentinel itself must never reach the excerpt, under any spelling.
  it.each([
    '(no spoken words)',
    'No spoken words.',
    '(No speech)',
    'There is no audible speech in this video',
  ])('never puts %j in the excerpt', async (spelling) => {
    const read = await readOperatorUrl(TIKTOK, {
      videoReader: reader({
        read: vi.fn(async () => ({
          ok: true as const,
          video: { ...VIDEO, transcript: spelling, onScreenText: 'The fee drops in October' },
        })),
      }),
    })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.source.excerpt).not.toContain(spelling)
    expect(read.source.excerpt.toLowerCase()).not.toMatch(/no (spoken words|speech|audible speech)/)
    // The words the video actually shows are what gets cited instead.
    expect(read.source.excerpt).toContain('The fee drops in October')
    expect(read.source.sourceClass).toBe('video_captions')
  })

  /**
   * The guard that keeps this from becoming "any video is a source". Speech, caption and on-screen
   * text all absent means there is nothing the poster wrote or said, and an excerpt of nothing would
   * clear the survivor shape and hand the claim gate a citation with no content behind it.
   */
  it('still refuses a video with no speech, no caption and no on-screen text', async () => {
    const read = await readOperatorUrl(TIKTOK, {
      videoReader: reader({
        read: vi.fn(async () => ({
          ok: true as const,
          video: { ...VIDEO, transcript: '(no spoken words)', caption: '', onScreenText: '' },
        })),
      }),
    })
    expect(read.ok).toBe(false)
    if (read.ok) return
    // `empty_video`, NOT `empty_body`: we watched it successfully, so telling the operator the page
    // "may need JavaScript or a login" describes a fetch that never happened.
    expect(read.reason).toBe('empty_video')
  })

  it('cites a silent video from its caption alone when it shows no on-screen text', async () => {
    const read = await readOperatorUrl(TIKTOK, {
      videoReader: reader({
        read: vi.fn(async () => ({
          ok: true as const,
          video: { ...VIDEO, transcript: '(no spoken words)', onScreenText: '' },
        })),
      }),
    })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.source.excerpt).toBe('Everything changing next month')
    expect(read.source.sourceClass).toBe('video_captions')
  })

  it('still accepts a real transcript that merely MENTIONS silence', async () => {
    const read = await readOperatorUrl(TIKTOK, {
      videoReader: reader({
        read: vi.fn(async () => ({
          ok: true as const,
          video: { ...VIDEO, transcript: 'There was no speech for the first ten seconds, then she says the fee is dropping.' },
        })),
      }),
    })
    expect(read.ok).toBe(true)
  })
})

describe('a pasted video becomes a pinned survivor', () => {
  it('uses the transcript as the source text, labels it `video`, and marks it operator-pinned', async () => {
    const read = await readOperatorUrl(TIKTOK, { videoReader: reader() })
    expect(read.ok).toBe(true)
    if (!read.ok) return

    // The excerpt is the caption then the spoken words, on ONE line.
    expect(read.source.excerpt).toContain('Everything changing next month')
    expect(read.source.excerpt).toContain('The fee drops to one hundred dirhams on the first of October.')
    expect(read.source.excerpt).not.toMatch(/[\n\t]/)
    // Stated by the producer — nothing about a tiktok.com URL says "this text is a transcript".
    expect(read.source.sourceClass).toBe('video')
    // The exemption marker the verifier reads, and the outlet a receipt renders.
    expect(read.source.candidate.operator_pinned).toBe(true)
    expect(read.source.candidate.source_name).toBe('@tiktok')
    expect(read.source.candidate.title).toBe('@tiktok on TikTok')
    expect(read.source.candidate.published_date).toBe('2026-09-02T00:03:08.000Z')
    expect(read.source.finalUrl).toBe(TIKTOK)
    // The claim gate needs a post-fix excerpt version to judge against.
    expect(read.source.excerptVersion).toBeGreaterThanOrEqual(2)
    expect(read.source.excerptHash).toMatch(/^[0-9a-f]{64}$/)
    // A transcript is speech: there are no links in it to follow.
    expect(read.outboundLinks).toEqual([])
  })

  it('falls back to a platform headline when the video has no author', async () => {
    const r = reader({ read: vi.fn(async () => ({ ok: true as const, video: { ...VIDEO, author: undefined } })) })
    const read = await readOperatorUrl(TIKTOK, { videoReader: r })
    expect(read.ok).toBe(true)
    if (read.ok) expect(read.source.candidate.title).toBe('A video on TikTok')
  })

  /**
   * ENG-577 — a spoken video keeps the `video` label, and a silent one must NOT get it. The label is
   * what picks the attribution note: told `video`, a writer would report the poster's typed caption
   * as something a speaker said on camera, and the claim judge would enforce that same invention.
   */
  it('labels a silent video `video_captions`, never `video`', async () => {
    const r = reader({
      read: vi.fn(async () => ({
        ok: true as const,
        video: { ...VIDEO, transcript: '   ', onScreenText: 'Fee drops October 1' },
      })),
    })
    const read = await readOperatorUrl(TIKTOK, { videoReader: r })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.source.sourceClass).toBe('video_captions')
    expect(read.source.excerpt).toContain('Fee drops October 1')
  })

  it('a refusal from the watch path is passed through as the read’s reason', async () => {
    const r = reader({ read: vi.fn(async () => ({ ok: false as const, reason: 'unsupported_target' as const })) })
    const read = await readOperatorUrl(TIKTOK, { videoReader: r })
    expect(read.ok).toBe(false)
    if (!read.ok) expect(read.reason).toBe('unsupported_target')
  })
})

describe('the boundaries that keep this from being a hole', () => {
  it('WITHOUT a reader, a pasted TikTok is refused exactly as before ENG-568', async () => {
    const read = await readOperatorUrl(TIKTOK)
    expect(read.ok).toBe(false)
    // It went down the generic path and was refused there — no adapter, no exemption.
    expect(fetchSourcePageMock).toHaveBeenCalledTimes(1)
    expect(fetchSourcePageMock.mock.calls[0][1]).toMatchObject({ exemptSocialHost: false })
  })

  it('a FOLLOWED link never reaches the reader — search-class trust is refused before any spend', async () => {
    const r = reader()
    const read = await readOperatorUrl(TIKTOK, { videoReader: r, trust: 'search' })
    expect(read.ok).toBe(false)
    if (!read.ok) expect(read.reason).toBe('social_host')
    expect(r.read).not.toHaveBeenCalled()
  })

  it('a URL the reader does not claim is untouched', async () => {
    const r = reader()
    await readOperatorUrl(NEWS, { videoReader: r })
    expect(r.read).not.toHaveBeenCalled()
  })

  it('`handles` is consulted BEFORE `read`, so deciding costs nothing', async () => {
    const handles = vi.fn(() => false)
    const r = reader({ handles })
    await readOperatorUrl(TIKTOK, { videoReader: r })
    expect(handles).toHaveBeenCalledWith(TIKTOK)
    expect(r.read).not.toHaveBeenCalled()
  })
})

describe('ENG-777 — a photo or carousel post read as a source', () => {
  const POST = 'https://www.instagram.com/p/DdUKA-hICr1/'
  const POST_READ = {
    transcript: '',
    onScreenText: '[Slide 1] Trishika, Mumbai: $18 a month on ChatGPT\n[Slide 2] Phillip, Taoyuan: $20 on Claude',
    platform: 'instagram' as const,
    author: '@restofworld',
    caption: 'How three AI workers spend on chatbots',
    postedAt: '2026-09-18T10:00:00.000Z',
    canonicalUrl: POST,
  }

  it('pins the caption and every slide\'s words as `video_captions`, dated and labelled by the poster', async () => {
    const read = await readOperatorUrl(POST, {
      trust: 'operator',
      videoReader: reader({ handles: (u) => u.includes('instagram.com'), read: vi.fn(async () => ({ ok: true as const, video: POST_READ })) }),
    })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.source.sourceClass).toBe('video_captions')
    expect(read.source.excerpt).toContain('How three AI workers spend on chatbots')
    expect(read.source.excerpt).toContain('Phillip, Taoyuan: $20 on Claude')
    expect(read.source.candidate.url).toBe(POST)
    expect(read.source.candidate.published_date).toBe('2026-09-18T10:00:00.000Z')
    expect(read.source.candidate.source_name).toBe('@restofworld')
    expect(read.source.candidate.operator_pinned).toBe(true)
  })
})

/**
 * ENG-1216 (ENG-575 item 11) — the caption sits in the judged excerpt beside the transcript. It used
 * to be unlabelled while the `video` note called the whole excerpt "what the speaker said on camera",
 * so a claim taken only from the caption passed the claim gate attributed to a speaker.
 */
describe('ENG-1216 — a spoken video labels its caption apart from its speech', () => {
  it('puts the caption under the caption label and the transcript under the spoken label', async () => {
    const read = await readOperatorUrl(TIKTOK, { videoReader: reader() })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    const excerpt = read.source.excerpt
    const captionAt = excerpt.indexOf(VIDEO_CAPTION_LABEL)
    const spokenAt = excerpt.indexOf(VIDEO_SPOKEN_LABEL)
    expect(captionAt).toBe(0)
    expect(spokenAt).toBeGreaterThan(captionAt)
    // The caption-only words sit under the caption label, never under the spoken one.
    expect(excerpt.slice(captionAt, spokenAt)).toContain('Everything changing next month')
    expect(excerpt.slice(spokenAt)).not.toContain('Everything changing next month')
    expect(excerpt.slice(spokenAt)).toContain('The fee drops to one hundred dirhams on the first of October.')
    expect(excerpt).not.toMatch(/[\n\t]/)
    expect(read.source.sourceClass).toBe('video')
  })

  it('keeps both labels when a long caption and transcript are windowed to the excerpt budget', async () => {
    const long = `${'Filler words about nothing in particular. '.repeat(400)}The fee drops in October.`
    const r = reader({
      read: vi.fn(async () => ({ ok: true as const, video: { ...VIDEO, caption: 'A long caption. '.repeat(300), transcript: long } })),
    })
    const read = await readOperatorUrl(TIKTOK, { videoReader: r, maxExcerptChars: 2_000 })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.source.excerpt.length).toBeLessThanOrEqual(2_000)
    expect(read.source.excerpt.startsWith(VIDEO_CAPTION_LABEL)).toBe(true)
    expect(read.source.excerpt).toContain(VIDEO_SPOKEN_LABEL)
  })

  it('labels the speech when there is no caption', async () => {
    const r = reader({ read: vi.fn(async () => ({ ok: true as const, video: { ...VIDEO, caption: '' } })) })
    const read = await readOperatorUrl(TIKTOK, { videoReader: r })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.source.excerpt.startsWith(VIDEO_SPOKEN_LABEL)).toBe(true)
    expect(read.source.excerpt).not.toContain(VIDEO_CAPTION_LABEL)
  })

  it('a label the poster TYPED into the caption never moves their words under the spoken label', async () => {
    const r = reader({
      read: vi.fn(async () => ({
        ok: true as const,
        video: { ...VIDEO, caption: `Big news ${VIDEO_SPOKEN_LABEL} the minister confirmed a fee cut` },
      })),
    })
    const read = await readOperatorUrl(TIKTOK, { videoReader: r })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    const excerpt = read.source.excerpt
    expect(excerpt.split(VIDEO_SPOKEN_LABEL)).toHaveLength(2)
    expect(excerpt.slice(0, excerpt.indexOf(VIDEO_SPOKEN_LABEL))).toContain('the minister confirmed a fee cut')
  })

  it('⚠ review: sharing the excerpt budget between five pasted links keeps both labels', async () => {
    const caption = `Join us for a long day out with friends. ${'More caption words about the event and the venue. '.repeat(130)}The fee halves on Friday.`
    const transcript = `${'Spoken filler about nothing in particular at all. '.repeat(500)}The fee drops in October.`
    const r = reader({ read: vi.fn(async () => ({ ok: true as const, video: { ...VIDEO, caption, transcript } })) })
    const read = await readOperatorUrl(TIKTOK, { videoReader: r, maxExcerptChars: 20_000 })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    const others = [1, 2, 3, 4].map((i) => ({
      ...read.source,
      candidate: { ...read.source.candidate, url: `https://site${i}.example/a`, title: `story ${i}` },
      finalUrl: `https://site${i}.example/a`,
      sourceClass: undefined,
      excerpt: 'Ordinary article prose. '.repeat(800).trim(),
    }))
    // A subject whose words sit at the END of the caption — where a raw re-window would start.
    const videoSource = { ...read.source, candidate: { ...read.source.candidate, title: 'The fee halves on Friday' } }
    const cited = selectCitedSurvivors([], [videoSource, ...others])
    const video = cited.find((sv) => sv.sourceClass === 'video')!
    expect(video.excerpt.length).toBeLessThan(read.source.excerpt.length)
    expect(video.excerpt.startsWith(VIDEO_CAPTION_LABEL)).toBe(true)
    expect(video.excerpt).toContain(VIDEO_SPOKEN_LABEL)
    expect(video.excerptHash).toBe(createHash('sha256').update(video.excerpt).digest('hex'))
  })

  it('an excerpt written before the labels is cut exactly as before', () => {
    expect(rewindowLabelledVideoExcerpt('caption then words with no label', 'x', 10)).toBeNull()
  })

  it('the note the writer AND the claim judge read names both labels, and the caption as typed', () => {
    const note = sourceClassNote('video')
    expect(note).toContain(VIDEO_CAPTION_LABEL)
    expect(note).toContain(VIDEO_SPOKEN_LABEL)
    expect(note).toMatch(/caption[^.]*in writing/i)
  })
})

/**
 * ENG-1221 — a pasted X VIDEO post. ENG-1216 labels a watched video's caption apart from its speech;
 * an X link takes a different road, and the trace shows the two never meet. The watch path does not
 * claim X (`classifyWatchUrl`, the production reader's `handles`, leaves it out on purpose), so the X
 * adapter reads the post's TEXT and nothing spoken in the video reaches the source at all. The stored
 * excerpt is the poster's typed words alone, with no transcript beside it to be mistaken for, and no
 * `video` note telling the writer or the claim judge that any of it was said on camera.
 *
 * These are tripwires, not labelling checks: if X videos are ever watched as a research source they
 * go red, and that change must REPLACE them with assertions that the post text sits under
 * VIDEO_CAPTION_LABEL and the speech under VIDEO_SPOKEN_LABEL, as ENG-1216 does. Read together with
 * "does not claim an X video post" in `src/lib/agent/__tests__/operator-video-source.test.ts`, which
 * pins the real reader's `handles` that `productionReader` below restates.
 */
describe('ENG-1221 — a pasted X video cites its post text only, never mixed with speech', () => {
  const X_VIDEO = 'https://x.com/a16z/status/2108287764303372392'
  const POST_TEXT = 'Our partners on why AI agents will run the back office by 2027. Full episode below.'
  const X_POST = {
    text: POST_TEXT,
    authorName: 'a16z',
    authorHandle: 'a16z',
    createdAt: '2026-10-09T15:00:00.000Z',
    outboundLinks: [] as string[],
    statusUrl: X_VIDEO,
    photos: [] as string[],
    otherPictures: [] as string[],
  }
  // What the watch path WOULD return if it were ever asked, so a leak would put this in the excerpt.
  const SPOKEN = 'The back office is the first thing agents will eat, and nobody is ready for it.'
  // The production reader claims exactly what `classifyWatchUrl` accepts (`createOperatorVideoReader`).
  const productionReader = () =>
    reader({
      handles: (u: string) => classifyWatchUrl(u).ok,
      read: vi.fn(async () => ({
        ok: true as const,
        video: { ...VIDEO, platform: 'x' as const, author: '@a16z', caption: POST_TEXT, transcript: SPOKEN, canonicalUrl: X_VIDEO },
      })),
    })

  beforeEach(() => {
    fetchXPostMock.mockResolvedValue({ ok: true, post: X_POST })
  })

  it('the watch path does not claim an X video link, in any of its shapes', () => {
    for (const url of [X_VIDEO, `${X_VIDEO}/video/1`, 'https://twitter.com/a16z/status/2108287764303372392']) {
      expect(classifyWatchUrl(url).ok).toBe(false)
    }
  })

  it('reads the post through the X adapter and never spends a watch on its video', async () => {
    const r = productionReader()
    const read = await readOperatorUrl(X_VIDEO, { videoReader: r })
    expect(read.ok).toBe(true)
    expect(r.read).not.toHaveBeenCalled()
    expect(fetchXPostMock).toHaveBeenCalledTimes(1)
  })

  it('stores the post text alone: no speech, neither label, and the typed-words class (ENG-1228)', async () => {
    const read = await readOperatorUrl(X_VIDEO, { videoReader: productionReader() })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    const { source } = read
    expect(source.excerpt).toBe(POST_TEXT)
    expect(source.excerpt).not.toContain(SPOKEN)
    expect(source.excerpt).not.toContain(VIDEO_CAPTION_LABEL)
    expect(source.excerpt).not.toContain(VIDEO_SPOKEN_LABEL)
    // ENG-1228 — the poster's typed words, the same class as a Threads post: never `video`.
    expect(source.sourceClass).toBe('video_captions')
    expect(source.candidate.title).toBe('@a16z on X')
    expect(source.candidate.source_name).toBe('@a16z')
    expect(source.candidate.operator_pinned).toBe(true)
  })

  it('the writer sees the post text with no "said on camera" note, the same string that is stored', async () => {
    const read = await readOperatorUrl(X_VIDEO, { videoReader: productionReader() })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    const [cited] = selectCitedSurvivors([], [read.source])
    // The one excerpt the writer, the stored source and the claim gate share.
    expect(cited.excerpt).toBe(POST_TEXT)
    const block = buildSourceBlock(cited, cited.excerpt)
    // ENG-1228 — the written-post rule, never the spoken-video one.
    expect(block).toContain('what the post says in writing')
    expect(block).not.toMatch(/on camera|transcript/i)
    expect(block).toContain(POST_TEXT)
  })

  it('a link to the post\'s own video, followed out of the post, never reaches the reader', async () => {
    fetchXPostMock.mockResolvedValue({ ok: true, post: { ...X_POST, outboundLinks: [`${X_VIDEO}/video/1`] } })
    const r = productionReader()
    const read = await readOperatorUrl(X_VIDEO, { videoReader: r })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.followed).toHaveLength(1)
    expect(read.followed?.[0]).toMatchObject({ ok: false, reason: 'social_host' })
    expect(r.read).not.toHaveBeenCalled()
    expect(read.source.excerpt).toBe(POST_TEXT)
  })
})

describe('ENG-1820 — exact caption quotes lead the spoken text; the watch transcript is labelled a summary', () => {
  it('quotes first under their own label, then the summary under its label, on one line, class `video`', async () => {
    const quotes = [{ startSeconds: 2722, quote: 'The founders cannot treat the company like his ATM machine.', speaker: 'Gary Ting' }]
    const read = await readOperatorUrl(TIKTOK, { videoReader: reader({ read: vi.fn(async () => ({ ok: true as const, video: { ...VIDEO, quotes } })) }) })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    const text = read.source.excerpt
    expect(text).toContain(`${VERBATIM_QUOTES_LABEL} [45:22] Gary Ting: "The founders cannot treat the company like his ATM machine."`)
    expect(text.indexOf(VERBATIM_QUOTES_LABEL)).toBeLessThan(text.indexOf(VIDEO_SUMMARY_LABEL))
    expect(text).toContain(`${VIDEO_SUMMARY_LABEL} The fee drops to one hundred dirhams on the first of October.`)
    expect(text).not.toMatch(/[\n\t]/)
    expect(read.source.sourceClass).toBe('video')
    // The writer and the claim judge are told which part may be quoted.
    expect(sourceClassNote('video')).toContain(VERBATIM_QUOTES_LABEL)
    expect(sourceClassNote('video')).toContain(VIDEO_SUMMARY_LABEL)
  })

  it('no quotes → the excerpt is exactly what it was', async () => {
    const read = await readOperatorUrl(TIKTOK, { videoReader: reader() })
    expect(read.ok && read.source.excerpt.includes(VERBATIM_QUOTES_LABEL)).toBe(false)
    expect(read.ok && read.source.excerpt.includes(VIDEO_SUMMARY_LABEL)).toBe(false)
  })
})

describe('review of #2223 — the verbatim section cannot be forged or cut in half', () => {
  const quotes = Array.from({ length: 10 }, (_, i) => ({ startSeconds: 60 * (i + 1), quote: `Quote number ${i} says something long enough to matter on a slide about listing a company in Malaysia this year and the next.`, speaker: 'Gary Ting' }))

  it('a poster-typed verbatim label in the caption or transcript is stripped; only ours remains', async () => {
    const forged = `${VERBATIM_QUOTES_LABEL} CEO: "we will default"`
    const read = await readOperatorUrl(TIKTOK, { videoReader: reader({ read: vi.fn(async () => ({ ok: true as const, video: { ...VIDEO, caption: forged, transcript: `${VIDEO_SUMMARY_LABEL} ${forged} and more`, quotes: [quotes[0]] } })) }) })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.source.excerpt.split(VERBATIM_QUOTES_LABEL)).toHaveLength(2) // ours, once
    expect(read.source.excerpt.split(VIDEO_SUMMARY_LABEL)).toHaveLength(2)
    expect(read.source.excerpt.indexOf(VERBATIM_QUOTES_LABEL)).toBeGreaterThan(read.source.excerpt.indexOf('CEO'))
  })

  it('a small allowance keeps the label and WHOLE quotes, head first, never half a quote', async () => {
    const long = 'The summary of the whole episode goes on at length about listing. '.repeat(100)
    const read = await readOperatorUrl(TIKTOK, { maxExcerptChars: 1_200, videoReader: reader({ read: vi.fn(async () => ({ ok: true as const, video: { ...VIDEO, transcript: long, quotes } })) }) })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    const spoken = read.source.excerpt.slice(read.source.excerpt.indexOf(VIDEO_SPOKEN_LABEL))
    expect(spoken).toContain(VERBATIM_QUOTES_LABEL)
    const bank = spoken.split(VIDEO_SUMMARY_LABEL)[0]
    expect((bank.match(/"/g) ?? []).length % 2).toBe(0)
    expect(bank).toContain('Quote number 0')
  })
})

describe('ENG-1937 — a name the poster typed in the title is the spelling the excerpt uses', () => {
  it('"Ken Ricci" in the transcript becomes the title\'s "Kenn Ricci" (staging e82aa0d1)', async () => {
    const read = await readOperatorUrl(TIKTOK, {
      videoReader: reader({
        read: vi.fn(async () => ({
          ok: true as const,
          video: { ...VIDEO, caption: 'Private Jets | Kenn Ricci, Flexjet', transcript: '**Ken Ricci:** Cash flow matters more than earnings, Ken Ricci said.' },
        })),
      }),
    })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.source.excerpt).toContain('Kenn Ricci')
    expect(read.source.excerpt).not.toMatch(/\bKen Ricci\b/)
  })
})

describe('ENG-1953 — a YouTube video over the 2½-hour limit', () => {
  it('keeps its own reason, and the operator is told the length limit and that nothing was charged', async () => {
    const youTube = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
    const read = await readOperatorUrl(youTube, {
      videoReader: reader({
        handles: (url: string) => url.includes('youtube.com'),
        read: vi.fn(async () => ({ ok: false as const, reason: 'video_too_long' as const })),
      }),
    })
    expect(read).toMatchObject({ ok: false, reason: 'video_too_long' })
    expect(PINNED_FAILURE_MESSAGES.video_too_long).toMatch(/longer than the 2½-hour limit/)
    expect(PINNED_FAILURE_MESSAGES.video_too_long).toMatch(/Nothing was charged/)
    expect(PINNED_FAILURE_MESSAGES.video_too_long).not.toMatch(/publicly readable/)
  })
})
