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
 *   - a video with no speech is a refusal, not an empty source.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const fetchXPostMock = vi.fn()
vi.mock('@/lib/ai/x-post', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/x-post')>()
  return { ...actual, fetchXPost: (...a: unknown[]) => fetchXPostMock(...a) }
})
const fetchSourcePageMock = vi.fn()
vi.mock('@/lib/ai/verify-sources', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/verify-sources')>()
  return { ...actual, fetchSourcePage: (...a: unknown[]) => fetchSourcePageMock(...a) }
})

import { readOperatorUrl, type OperatorVideoReader } from '@/lib/ai/read-operator-url'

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

describe('a video with nothing said in it is a refusal, not an empty source', () => {
  // The prompt tells the model to write "(no spoken words)" for a silent clip, and the repo's own
  // recorded probe fixture proves it complies. A falsy check alone therefore never fires: the
  // sentinel is a non-empty string, so the clip would clear the survivor shape and be CITED, with
  // the model's report of an absence as the entire evidence. Three credits, one bogus citation.
  it.each([
    '(no spoken words)',
    'No spoken words.',
    '(No speech)',
    'There is no audible speech in this video',
  ])('refuses %j as empty_body rather than citing it', async (spelling) => {
    const read = await readOperatorUrl(TIKTOK, {
      videoReader: reader({ read: vi.fn(async () => ({ ok: true as const, video: { ...VIDEO, transcript: spelling } })) }),
    })
    expect(read.ok).toBe(false)
    if (read.ok) return
    expect(read.reason).toBe('empty_body')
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

  it('a video with NO speech is refused, never cited as an empty source', async () => {
    const r = reader({ read: vi.fn(async () => ({ ok: true as const, video: { ...VIDEO, transcript: '   ' } })) })
    const read = await readOperatorUrl(TIKTOK, { videoReader: r })
    expect(read.ok).toBe(false)
    if (!read.ok) expect(read.reason).toBe('empty_body')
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
