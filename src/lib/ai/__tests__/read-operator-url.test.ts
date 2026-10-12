/**
 * ENG-176 U1 (+ U3 / U9) — the operator-trust source reader.
 *
 * Every guard the search verifier applies must still apply here (R20), the relevance judge must NOT
 * run (KTD26/AE15), and the excerpt must be chosen against the PAGE's subject rather than the
 * operator's instruction. `safeFetch`, `judgeGrounded` and the X adapter's network call are mocked;
 * responses are real streamable `Response` objects, and the extraction/excerpt/hash arithmetic runs
 * for real.
 *
 * The social-host rejection is split by TRUST CLASS here, not by host (U9/KTD9): an operator-pasted
 * URL is exempt, a searched candidate is not, and a destination reached by FOLLOWING a link inside a
 * post is not either (KTD27).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const safeFetchMock = vi.fn()
vi.mock('@/lib/net/safe-fetch', async (orig) => {
  const actual = await orig<typeof import('@/lib/net/safe-fetch')>()
  return { ...actual, safeFetch: (...a: unknown[]) => safeFetchMock(...a) }
})

const xPostMock = vi.fn()
/** ENG-843 — the options each thread lookup was given, so the ledger sink can be asserted. */
const threadCalls = vi.hoisted(() => [] as Array<Record<string, unknown> | undefined>)
vi.mock('@/lib/ai/x-post', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/x-post')>()
  // `isXHost` / `xStatusId` stay REAL — recognition is part of what these tests exercise. Only the
  // network call is doubled.
  return {
    ...actual,
    fetchXPost: (...a: unknown[]) => xPostMock(...a),
    // ENG-776 — the thread lookup is a second network call; this suite pins the single-post read.
    fetchXThread: async (post: { text: string; createdAt: string | null; outboundLinks: string[]; statusUrl: string }, opts?: Record<string, unknown>) => {
      threadCalls.push(opts)
      return {
        tweets: [{ id: actual.xStatusId(post.statusUrl) ?? '', text: post.text, createdAt: post.createdAt, outboundLinks: post.outboundLinks }],
        truncated: false,
        dropped: 0,
        lookup: 'ok' as const,
      }
    },
  }
})

const judgeMock = vi.fn()
vi.mock('@/lib/ai/grounded-judge', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/grounded-judge')>()
  return { ...actual, judgeGrounded: (...a: unknown[]) => judgeMock(...a) }
})

const threadsMock = vi.fn()
vi.mock('@/lib/ai/threads-post', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/threads-post')>()
  return { ...actual, fetchThreadsPost: (...a: unknown[]) => threadsMock(...a) }
})

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import {
  readOperatorUrl,
  readOperatorUrls,
  MAX_OPERATOR_FETCHES,
  OPERATOR_SOURCE_SCORE,
} from '@/lib/ai/read-operator-url'
import {
  EXCERPT_VERSION,
  MAX_SOURCE_BYTES,
  VERIFY_CONCURRENCY,
  selectRelevantExcerpt,
} from '@/lib/ai/verify-sources'
import { EXCERPT_MAX_CHARS, MAX_PINNED_SOURCES } from '@/lib/content/source-budget'

// ── Test doubles ─────────────────────────────────────────────────────────────────────────────────

interface Route {
  finalUrl?: string
  /**
   * The response body. A `Response` object's body is a ONE-SHOT stream, so a route that may be hit
   * more than once (a test that calls the same URL twice) must supply a FACTORY — reusing one object
   * locks the stream on the second read, which is an artifact of the double, not of the reader.
   */
  response?: Response | (() => Response)
  throwErr?: Error
  /** Resolve only after `holdMs`, so overlapping fetches are observable. */
  holdMs?: number
}

function makeResponse(
  body: string | Uint8Array,
  opts: { contentType?: string; status?: number } = {},
): Response {
  const bytes = typeof body === 'string' ? new Uint8Array(Buffer.from(body)) : body
  return new Response(bytes as unknown as BodyInit, {
    status: opts.status ?? 200,
    headers: { 'content-type': opts.contentType ?? 'text/html' },
  })
}

/** In-flight accounting, so "bounded pool" is asserted rather than assumed. */
let inFlight = 0
let maxInFlight = 0

function route(routes: Record<string, Route>) {
  safeFetchMock.mockImplementation(
    async (url: string, _init: unknown, options?: { onFinalUrl?: (u: string) => void }) => {
      const r = routes[url]
      if (!r) throw new Error('unrouted url in test: ' + url)
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      try {
        if (r.holdMs) await new Promise((res) => setTimeout(res, r.holdMs))
        if (r.throwErr) throw r.throwErr
        options?.onFinalUrl?.(r.finalUrl ?? url)
        if (typeof r.response === 'function') return r.response()
        return r.response ?? makeResponse('<html><body><p>x</p></body></html>')
      } finally {
        inFlight--
      }
    },
  )
}

/** Filler words that share no ≥4-char term with any headline used below. */
function filler(chars: number): string {
  let out = ''
  let i = 0
  while (out.length < chars) out += `blurb${i++} chatter grumble widget parsnip `
  return out.slice(0, chars)
}

/**
 * A long article whose HEADLINE terms appear ONLY well past the first window, and whose `<h1>` lives
 * in a stripped `<header>` while the body restates it verbatim (so the extractor's headline
 * carry-back is a no-op and the terms genuinely are not at the head). This is the discriminating
 * fixture for KTD26: score by the page's headline and the mid-body window wins; score by the
 * operator's format instruction and every window ties at zero, so the head slice wins.
 */
const HEADLINE = 'Ministry confirms ringgit intervention'
const LONG_ARTICLE_HTML = `<html><head><title>Business desk</title></head><body>
<header><h1>${HEADLINE}</h1></header>
<article>HEAD_MARKER ${filler(6_000)} ${HEADLINE} was necessary, officials said. MIDBODY_MARKER ${filler(3_000)}</article>
</body></html>`

beforeEach(() => {
  vi.clearAllMocks()
  threadCalls.length = 0
  inFlight = 0
  maxInFlight = 0
})

// ── Every search-path guard still applies (R20) ──────────────────────────────────────────────────

describe('U1 — the guards are not relaxed for an operator URL', () => {
  it('an operator-supplied social host with NO adapter is refused, not fetched as HTML', async () => {
    // The trust exemption is ADAPTER-GATED. Only X has a reader (U2); every other platform's public
    // endpoint is a login wall or a JavaScript shell, and this module's own U2 comment says reading
    // one "succeeds with chrome, which is worse than refusing".
    //
    // Relying on `empty_body` to catch it is not enough, and that is the whole point: `empty_body`
    // only fires for a body with NO text at all. A login wall carries nav, prompts and meta copy, and
    // `extractHtmlText` falls back to whole-body text — so anything non-empty becomes a survivor and
    // is cited as the operator's source. Refusing here keeps the honest `social_host` answer these
    // hosts gave before ENG-176, with the operator offered text or a screenshot.
    route({
      'https://www.instagram.com/p/ABC123/': {
        response: makeResponse('<html><body><nav>Log in</nav><p>See this post on Instagram</p></body></html>'),
      },
    })
    const read = await readOperatorUrl('https://www.instagram.com/p/ABC123/')
    expect(read.ok).toBe(false)
    if (read.ok) return
    expect(read.reason).toBe('social_host')
    // The narrowing must not take U2 with it — an X status is still read; see the U9 suite's
    // 'an operator-supplied x.com URL is no longer rejected on host grounds'.
  })

  it('a SEARCH-class read that REDIRECTS onto a social host is rejected on the FINAL host', async () => {
    // The pre-check only sees the URL we were handed; this is the verifier's post-fetch check on
    // where we actually landed, and it is why both exist.
    route({
      'https://short.example/a': {
        finalUrl: 'https://mobile.x.com/someone/status/1',
        response: makeResponse('<html><body><p>hi</p></body></html>'),
      },
    })
    const read = await readOperatorUrl('https://short.example/a', { trust: 'search' })
    expect(read.ok).toBe(false)
    if (read.ok) return
    expect(read.reason).toBe('social_host')
  })

  it('an operator URL resolving to a private address is rejected blocked', async () => {
    route({
      'https://internal.example/a': { throwErr: new Error('Blocked: resolves to a private address') },
    })
    const read = await readOperatorUrl('https://internal.example/a')
    expect(read.ok).toBe(false)
    if (read.ok) return
    expect(read.reason).toBe('blocked')
  })

  it('an operator URL on a non-80/443 port is rejected invalid_url before any fetch', async () => {
    route({})
    const read = await readOperatorUrl('https://news.example:6379/a')
    expect(read.ok).toBe(false)
    if (read.ok) return
    expect(read.reason).toBe('invalid_url')
    expect(safeFetchMock).not.toHaveBeenCalled()
  })

  it('a non-http(s) scheme is rejected invalid_url', async () => {
    route({})
    const read = await readOperatorUrl('file:///etc/passwd')
    expect(read.ok).toBe(false)
    if (read.ok) return
    expect(read.reason).toBe('invalid_url')
    expect(safeFetchMock).not.toHaveBeenCalled()
  })

  it('a body over the per-source cap is REJECTED, never truncated into an excerpt', async () => {
    const huge = new Uint8Array(MAX_SOURCE_BYTES + 1_024)
    huge.fill(65)
    route({ 'https://news.example/big': { response: makeResponse(huge) } })
    const read = await readOperatorUrl('https://news.example/big')
    expect(read.ok).toBe(false)
    if (read.ok) return
    expect(read.reason).toBe('too_large')
  })

  it('a non-HTML content type is rejected not_html', async () => {
    route({
      'https://news.example/a.pdf': {
        response: makeResponse('%PDF-1.7 binary', { contentType: 'application/pdf' }),
      },
    })
    const read = await readOperatorUrl('https://news.example/a.pdf')
    expect(read.ok).toBe(false)
    if (read.ok) return
    expect(read.reason).toBe('not_html')
    expect(judgeMock).not.toHaveBeenCalled()
  })

  it('a non-2xx status is rejected fetch_failed and carries the status', async () => {
    route({
      'https://news.example/gone': { response: makeResponse('nope', { status: 404 }) },
    })
    const read = await readOperatorUrl('https://news.example/gone')
    expect(read.ok).toBe(false)
    if (read.ok) return
    expect(read.reason).toBe('fetch_failed')
    expect(read.httpStatus).toBe(404)
  })

  it('a page with no extractable text is rejected empty_body', async () => {
    route({ 'https://news.example/blank': { response: makeResponse('<html><body></body></html>') } })
    const read = await readOperatorUrl('https://news.example/blank')
    expect(read.ok).toBe(false)
    if (read.ok) return
    expect(read.reason).toBe('empty_body')
  })

  it('a hung fetch is bounded by the per-item deadline and rejected timeout', async () => {
    route({ 'https://news.example/slow': { holdMs: 200 } })
    const read = await readOperatorUrl('https://news.example/slow', { timeoutMs: 20 })
    expect(read.ok).toBe(false)
    if (read.ok) return
    expect(read.reason).toBe('timeout')
  })
})

// ── The evidence contract is the verifier's, byte-for-byte ───────────────────────────────────────

describe('U1 — the survivor is shaped exactly like a search-path survivor', () => {
  it('carries the current EXCERPT_VERSION and a hash of its OWN excerpt text', async () => {
    route({ 'https://news.example/a': { response: LONG_ARTICLE_HTML_RESPONSE() } })
    const read = await readOperatorUrl('https://news.example/a')
    expect(read.ok).toBe(true)
    if (!read.ok) return

    expect(read.source.excerptVersion).toBe(EXCERPT_VERSION)
    expect(read.source.excerptHash).toBe(
      createHash('sha256').update(read.source.excerpt).digest('hex'),
    )
    expect(read.source.excerpt.length).toBeLessThanOrEqual(EXCERPT_MAX_CHARS)
    expect(read.source.score).toBe(OPERATOR_SOURCE_SCORE)
    // The citation identity a piece will be attributed to.
    expect(read.source.candidate.url).toBe('https://news.example/a')
    expect(read.source.candidate.source_name).toBe('news.example')
    expect(read.source.candidate.title).toBe(HEADLINE)
  })

  it('the final (post-redirect) URL is carried, so citations name where we actually landed', async () => {
    route({
      'https://short.example/x': {
        finalUrl: 'https://news.example/real-story',
        response: LONG_ARTICLE_HTML_RESPONSE(),
      },
    })
    const read = await readOperatorUrl('https://short.example/x')
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.source.finalUrl).toBe('https://news.example/real-story')
    // The operator's own URL stays the identity we report back to them.
    expect(read.url).toBe('https://short.example/x')
  })
})

// ── KTD26: the page's subject drives the excerpt; no judge runs (AE15) ───────────────────────────

function LONG_ARTICLE_HTML_RESPONSE(): Response {
  return makeResponse(LONG_ARTICLE_HTML)
}

describe('U1 / KTD26 — the excerpt is selected against the page, not the operator instruction', () => {
  it('Covers AE15. a long article yields a MID-BODY excerpt — the headline drives selection', async () => {
    route({ 'https://news.example/a': { response: LONG_ARTICLE_HTML_RESPONSE() } })
    const read = await readOperatorUrl('https://news.example/a')
    expect(read.ok).toBe(true)
    if (!read.ok) return

    expect(read.source.excerpt).toContain('MIDBODY_MARKER')
    expect(read.source.excerpt).not.toContain('HEAD_MARKER')
    expect(read.thin).toBe(false)
  })

  it('the same body scored against the OPERATOR\'S request collapses to the head slice — which is the bug', () => {
    // The control that makes the assertion above non-vacuous: identical text, a format instruction
    // instead of the headline, and the window scan has nothing to match on.
    const text = `HEAD_MARKER ${filler(6_000)} ${HEADLINE} was necessary, officials said. MIDBODY_MARKER ${filler(3_000)}`
    const byRequest = selectRelevantExcerpt(text, 'write a how-to at a grade 10 reading level', EXCERPT_MAX_CHARS)
    expect(byRequest).toContain('HEAD_MARKER')
    expect(byRequest).not.toContain('MIDBODY_MARKER')

    const byHeadline = selectRelevantExcerpt(text, HEADLINE, EXCERPT_MAX_CHARS)
    expect(byHeadline).toContain('MIDBODY_MARKER')
  })

  it('a page with no <h1> falls back to the document <title>', async () => {
    const html = `<html><head><title>${HEADLINE}</title></head><body>
<article>HEAD_MARKER ${filler(6_000)} ${HEADLINE} was necessary, officials said. MIDBODY_MARKER ${filler(3_000)}</article>
</body></html>`
    route({ 'https://news.example/no-h1': { response: makeResponse(html) } })
    const read = await readOperatorUrl('https://news.example/no-h1')
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.source.excerpt).toContain('MIDBODY_MARKER')
    expect(read.source.candidate.title).toBe(HEADLINE)
    expect(read.thin).toBe(false)
  })

  it('a page with NEITHER accepts the head slice and reports the source thin — metadata only', async () => {
    const html = `<html><head></head><body>
<article>HEAD_MARKER ${filler(6_000)} MIDBODY_MARKER ${filler(3_000)}</article>
</body></html>`
    route({ 'https://news.example/bare': { response: makeResponse(html) } })
    const read = await readOperatorUrl('https://news.example/bare')
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.thin).toBe(true)
    expect(read.source.excerpt).toContain('HEAD_MARKER')
    // KTD21: thinness is REPORTED, never acted on — the read still succeeds and carries full evidence.
    expect(read.excerptChars).toBe(read.source.excerpt.length)
    expect(read.source.excerptVersion).toBe(EXCERPT_VERSION)
  })

  it('Covers AE15. NO relevance-judge call is made — an LLM outage cannot become a read refusal', async () => {
    // The judge fails CLOSED on the search path, so if this reader called it a provider outage would
    // refuse the operator's own URL and, under KTD3, produce no content at all.
    judgeMock.mockRejectedValue(new Error('provider down'))
    route({ 'https://news.example/a': { response: LONG_ARTICLE_HTML_RESPONSE() } })
    const read = await readOperatorUrl('https://news.example/a')
    expect(read.ok).toBe(true)
    expect(judgeMock).not.toHaveBeenCalled()
  })
})

// ── KTD25: the per-call fan-out is bounded independently of the call-count rate limit ────────────

describe('U1 / KTD25 — fan-out bounds', () => {
  it('runs a batch through a bounded pool rather than all at once', async () => {
    const urls = Array.from({ length: 8 }, (_, i) => `https://news.example/${i}`)
    route(
      Object.fromEntries(
        urls.map((u) => [u, { response: makeResponse(`<html><body><article>${filler(800)}</article></body></html>`), holdMs: 15 }]),
      ),
    )
    const reads = await readOperatorUrls(urls)
    expect(reads).toHaveLength(8)
    expect(reads.every((r) => r.ok)).toBe(true)
    expect(maxInFlight).toBeGreaterThan(1) // it IS a pool, not a serial loop
    expect(maxInFlight).toBeLessThanOrEqual(VERIFY_CONCURRENCY)
  })

  it('preserves paste order, so "pinned in paste order" is a property of the data', async () => {
    const urls = ['https://a.example/1', 'https://b.example/2', 'https://c.example/3']
    route(
      Object.fromEntries(
        urls.map((u, i) => [
          u,
          { response: makeResponse(`<html><body><article>${filler(800)} slot${i}</article></body></html>`), holdMs: (3 - i) * 10 },
        ]),
      ),
    )
    const reads = await readOperatorUrls(urls)
    expect(reads.map((r) => r.url)).toEqual(urls)
  })

  it('refuses AND NAMES anything past the fan-out bound rather than dropping it (R17)', async () => {
    // Half the budget is reserved for followed destinations (one per pinned URL, KTD6), so a batch
    // admits MAX_OPERATOR_FETCHES / 2 URLs and every fetch still fits under the counter.
    const admitted = Math.floor(MAX_OPERATOR_FETCHES / 2)
    const urls = Array.from({ length: admitted + 2 }, (_, i) => `https://news.example/${i}`)
    route(
      Object.fromEntries(
        urls.map((u) => [u, { response: makeResponse(`<html><body><article>${filler(800)}</article></body></html>`) }]),
      ),
    )
    const reads = await readOperatorUrls(urls)
    expect(reads).toHaveLength(urls.length)
    const refused = reads.filter((r) => !r.ok && r.reason === 'fan_out_exceeded')
    expect(refused).toHaveLength(2)
    expect(refused.map((r) => r.url)).toEqual(urls.slice(admitted))
    // Only the admitted prefix was fetched at all.
    expect(safeFetchMock).toHaveBeenCalledTimes(admitted)
  })

  it('the fan-out bound is DERIVED from the pinned ceiling, not a typed number', () => {
    expect(MAX_OPERATOR_FETCHES).toBe(MAX_PINNED_SOURCES * 2)
  })
})

// ── R19 / KTD23: no model-memory fallback is reachable from this reader ──────────────────────────

/**
 * `extractSocialViaGemini` in `src/lib/net/extract-text.ts` answers from Gemini's own knowledge of a
 * brand's social presence. For a profile that is brand research; for a POST it is fabrication, and a
 * source path that reached it would "read" the operator's link out of model memory. `extract-text.ts`
 * is deliberately left alone (the reels path keeps its current behaviour) — what this guards is that
 * nothing in THIS module's import graph can reach it.
 *
 * The walk resolves the real graph rather than grepping one file, because the danger is a helper
 * three imports down quietly pulling it in.
 */
describe('U1 / R19 — the reader\'s module graph cannot reach a model-memory fallback', () => {
  const FORBIDDEN_SYMBOL = 'extractSocialViaGemini'

  function resolveSpecifier(spec: string, fromFile: string): string | null {
    let base: string
    if (spec.startsWith('@/')) base = join(process.cwd(), 'src', spec.slice(2))
    else if (spec.startsWith('.')) base = resolve(dirname(fromFile), spec)
    else return null // a node_modules package — out of scope, and none of them import our modules
    for (const cand of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
      if (existsSync(cand) && statSync(cand).isFile()) return cand
    }
    return null
  }

  function moduleGraph(entry: string): string[] {
    const seen = new Set<string>()
    const queue = [entry]
    while (queue.length) {
      const file = queue.pop() as string
      if (seen.has(file)) continue
      seen.add(file)
      const src = readFileSync(file, 'utf8')
      for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)[\s\S]*?from\s*['"]([^'"]+)['"]/g)) {
        const resolved = resolveSpecifier(m[1], file)
        if (resolved) queue.push(resolved)
      }
      // Dynamic `await import('…')` — the extractor loads cheerio this way, and a future change could
      // load anything else the same way.
      for (const m of src.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
        const resolved = resolveSpecifier(m[1], file)
        if (resolved) queue.push(resolved)
      }
    }
    return Array.from(seen)
  }

  const ENTRY = join(process.cwd(), 'src/lib/ai/read-operator-url.ts')

  it('the walk is real — it reaches the verifier the reader is built on', () => {
    const graph = moduleGraph(ENTRY)
    expect(graph).toContain(join(process.cwd(), 'src/lib/ai/verify-sources.ts'))
    expect(graph).toContain(join(process.cwd(), 'src/lib/net/safe-fetch.ts'))
    expect(graph.length).toBeGreaterThan(3)
  })

  it('the walk WOULD catch the forbidden symbol — proven against extract-text.ts itself', () => {
    // Without this control the assertion below would pass even if the detector were broken.
    const extractText = join(process.cwd(), 'src/lib/net/extract-text.ts')
    expect(readFileSync(extractText, 'utf8')).toContain(FORBIDDEN_SYMBOL)
    expect(moduleGraph(extractText)).toContain(extractText)
  })

  it('nothing reachable from the reader defines or calls it', () => {
    for (const file of moduleGraph(ENTRY)) {
      // The verifier's own threat-model comment NAMES the function to explain why it is not called.
      // Strip line and block comments before asserting, or the guard would forbid documenting it.
      const code = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
      expect(code, `${file} reaches ${FORBIDDEN_SYMBOL}`).not.toContain(FORBIDDEN_SYMBOL)
    }
  })
})

// ═══ ENG-176 U9 / U3 — the trust split and the one-hop follow ═══════════════════════════════════

/**
 * U9 is the whole trust-boundary change in this plan, and it should be reviewable on its own diff.
 * The rule: the social-host rejection is split by TRUST CLASS, not by host. An operator-pasted URL is
 * exempt; a SEARCH-supplied candidate is not; and a destination reached by FOLLOWING a link inside a
 * post is not either (KTD27) — the operator named the post, not where it points, so a hostile post
 * must not be able to launder a social URL into the exempt class through its own outbound link.
 */
describe('U9 — the exemption is per candidate, and skips the host check only', () => {
  const OPERATOR_X = 'https://x.com/trq212/status/2080710971228918066'

  beforeEach(() => {
    xPostMock.mockResolvedValue({
      ok: true,
      post: {
        text: 'a post about the budget with real reporting in it',
        authorName: 'Thariq',
        authorHandle: 'trq212',
        createdAt: '2026-07-24T17:45:27.000Z',
        outboundLinks: [],
        statusUrl: OPERATOR_X,
      },
    })
  })

  it('ENG-1228 — a pasted X post is the poster\'s typed words: the same class as a Threads post', async () => {
    const read = await readOperatorUrl(OPERATOR_X)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.source.sourceClass).toBe('video_captions')
  })

  it('ENG-1228 — labels the poster typed into an X post are removed, so no words read as speech', async () => {
    xPostMock.mockResolvedValueOnce({
      ok: true,
      post: {
        text: 'The budget passed. [Spoken on camera] The minister resigned. [Caption, written by the poster] Taxes rise.',
        authorName: 'Thariq',
        authorHandle: 'trq212',
        createdAt: '2026-07-24T17:45:27.000Z',
        outboundLinks: [],
        statusUrl: OPERATOR_X,
      },
    })
    const read = await readOperatorUrl(OPERATOR_X)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.source.excerpt).not.toContain('[Spoken on camera]')
    expect(read.source.excerpt).not.toContain('[Caption, written by the poster]')
    expect(read.source.excerpt).toContain('The minister resigned.')
  })

  it('an operator-supplied x.com URL is no longer rejected on host grounds', async () => {
    const read = await readOperatorUrl(OPERATOR_X)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.source.excerpt).toContain('real reporting')
  })

  it('Covers AE9. a SEARCH-supplied candidate redirecting to x.com is still rejected social_host', async () => {
    route({
      'https://news.example/a': {
        finalUrl: 'https://x.com/someone/status/9',
        response: makeResponse('<html><body><p>hi</p></body></html>'),
      },
    })
    const { verifySources } = await import('@/lib/ai/verify-sources')
    judgeMock.mockResolvedValue({ verdict: 'supports', score: 9, failed: false })
    const result = await verifySources({
      candidates: [{ title: 't', url: 'https://news.example/a' }],
      topic: 'the budget',
      model: 'anthropic/claude-haiku-4.5',
    })
    expect(result.verified).toHaveLength(0)
    expect(result.rejected[0].reason).toBe('social_host')
  })

  it('a batch MIXING an operator candidate with a searched one exempts only the operator entry', async () => {
    route({
      'https://x.com/a/status/1': { response: makeResponse('<html><body><article>' + filler(800) + '</article></body></html>') },
      'https://x.com/b/status/2': { response: makeResponse('<html><body><article>' + filler(800) + '</article></body></html>') },
    })
    const { verifySources } = await import('@/lib/ai/verify-sources')
    judgeMock.mockResolvedValue({ verdict: 'supports', score: 9, failed: false })
    const result = await verifySources({
      candidates: [
        { title: 'operator', url: 'https://x.com/a/status/1', operator_pinned: true },
        { title: 'searched', url: 'https://x.com/b/status/2' },
      ],
      topic: 'the budget',
      model: 'anthropic/claude-haiku-4.5',
    })
    expect(result.verified.map((v) => v.candidate.title)).toEqual(['operator'])
    expect(result.rejected).toHaveLength(1)
    expect(result.rejected[0].url).toBe('https://x.com/b/status/2')
    expect(result.rejected[0].reason).toBe('social_host')
  })

  it('removing the marker restores the rejection — so the marker is load-bearing, not decorative', async () => {
    route({
      // A factory: this URL is fetched twice, once with the marker and once without.
      'https://x.com/a/status/1': { response: () => makeResponse('<html><body><article>' + filler(800) + '</article></body></html>') },
    })
    const { verifySources } = await import('@/lib/ai/verify-sources')
    judgeMock.mockResolvedValue({ verdict: 'supports', score: 9, failed: false })

    const withMarker = await verifySources({
      candidates: [{ title: 't', url: 'https://x.com/a/status/1', operator_pinned: true }],
      topic: 'the budget',
      model: 'anthropic/claude-haiku-4.5',
    })
    expect(withMarker.verified).toHaveLength(1)

    const withoutMarker = await verifySources({
      candidates: [{ title: 't', url: 'https://x.com/a/status/1' }],
      topic: 'the budget',
      model: 'anthropic/claude-haiku-4.5',
    })
    expect(withoutMarker.verified).toHaveLength(0)
    expect(withoutMarker.rejected[0].reason).toBe('social_host')
  })

  it('the exemption skips the HOST check and nothing else', async () => {
    // Each of these is a non-host guard, and each must still reject an exempt candidate.
    const cases: Array<[string, Route, string]> = [
      ['https://exempt.example:6379/a', {}, 'invalid_url'],
      ['https://exempt.example/private', { throwErr: new Error('Blocked: private address') }, 'blocked'],
      ['https://exempt.example/doc.pdf', { response: makeResponse('%PDF', { contentType: 'application/pdf' }) }, 'not_html'],
    ]
    for (const [url, r, expected] of cases) {
      route({ [url]: r })
      const read = await readOperatorUrl(url)
      expect(read.ok, url).toBe(false)
      if (read.ok) return
      expect(read.reason, url).toBe(expected)
    }
  })

  it('a pinned survivor carries the trust marker on its own candidate', async () => {
    const read = await readOperatorUrl(OPERATOR_X)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    // The marker travels WITH the source, so anything that later re-verifies it reads its trust class
    // off the source rather than off a call argument.
    expect(read.source.candidate.operator_pinned).toBe(true)
  })
})

describe('U3 — one hop from the post, and only one', () => {
  const POST = 'https://x.com/trq212/status/2080710971228918066'

  function post(outboundLinks: string[]) {
    return {
      ok: true as const,
      post: {
        text: 'ministry confirms the intervention, full story here',
        authorName: 'Thariq',
        authorHandle: 'trq212',
        createdAt: '2026-07-24T17:45:27.000Z',
        outboundLinks,
        statusUrl: POST,
      },
    }
  }

  const ARTICLE_HTML = `<html><head><title>Reuters</title></head><body><article>${filler(900)} the ministry confirmed it</article></body></html>`

  it('Covers AE3. a post linking a news article yields TWO survivors, post and destination', async () => {
    xPostMock.mockResolvedValue(post(['https://www.reuters.com/world/story']))
    route({ 'https://www.reuters.com/world/story': { response: makeResponse(ARTICLE_HTML) } })

    const read = await readOperatorUrl(POST)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.followed).toHaveLength(1)
    expect(read.followed?.[0].ok).toBe(true)
    const dest = read.followed?.[0]
    if (!dest?.ok) return
    expect(dest.source.candidate.source_name).toBe('reuters.com')
  })

  it('ENG-843 — the pinned X thread lookup gets the workspace cost sink, through the batch reader too', async () => {
    xPostMock.mockResolvedValue(post([]))
    const sink = { service: {} as never, workspaceId: 'ws-1', actorUserId: 'user-1' }
    const [read] = await readOperatorUrls([POST], { costSink: sink })
    expect(read.ok).toBe(true)
    expect(threadCalls).toHaveLength(1)
    expect(threadCalls[0]?.sink).toBe(sink)
  })

  it('ENG-843 — with no sink the thread lookup records nothing (unchanged for non-chat callers)', async () => {
    xPostMock.mockResolvedValue(post([]))
    await readOperatorUrl(POST)
    expect(threadCalls).toHaveLength(1)
    expect(threadCalls[0]?.sink).toBeUndefined()
  })

  it('a post with NO outbound link yields one survivor and no error', async () => {
    xPostMock.mockResolvedValue(post([]))
    const read = await readOperatorUrl(POST)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.followed).toEqual([])
  })

  it('a t.co shortener resolves to its destination before reading', async () => {
    xPostMock.mockResolvedValue(post(['https://t.co/abc123']))
    route({
      'https://t.co/abc123': { finalUrl: 'https://www.reuters.com/world/story', response: makeResponse(ARTICLE_HTML) },
    })
    const read = await readOperatorUrl(POST)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    const dest = read.followed?.[0]
    expect(dest?.ok).toBe(true)
    if (!dest?.ok) return
    // The FINAL url is what gets cited — the shortener is not a source.
    expect(dest.source.finalUrl).toBe('https://www.reuters.com/world/story')
  })

  it('Covers AE4. a post whose only link is an unreachable X Article yields the post plus a NAMED failure', async () => {
    xPostMock.mockResolvedValue(post(['http://x.com/i/article/2080703729385512960']))
    const read = await readOperatorUrl(POST)

    // The post itself still read — which is what lets the operator be told exactly what WAS reachable.
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.source.excerpt).toContain('ministry confirms')
    // …and the destination is named, not silently absent.
    const dest = read.followed?.[0]
    expect(dest?.ok).toBe(false)
    if (dest?.ok !== false) return
    expect(dest.url).toBe('http://x.com/i/article/2080703729385512960')
    // A4: its OWN reason, not the generic host rule — an X Article is the same author's long-form
    // body, and "that social platform does not let us read posts" tells the operator nothing useful
    // about a post we DID read.
    expect(dest.reason).toBe('unsupported_target')
  })

  it('a destination that fails to read does NOT fail the post that pointed at it', async () => {
    xPostMock.mockResolvedValue(post(['https://dead.example/story']))
    route({ 'https://dead.example/story': { response: makeResponse('nope', { status: 500 }) } })
    const read = await readOperatorUrl(POST)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.followed?.[0].ok).toBe(false)
  })

  it('KTD27. a destination on a social host is rejected despite the POST being exempt', async () => {
    xPostMock.mockResolvedValue(post(['https://www.instagram.com/p/ABC123/']))
    const read = await readOperatorUrl(POST)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    const dest = read.followed?.[0]
    expect(dest?.ok).toBe(false)
    if (dest?.ok !== false) return
    // A hostile post must not be able to launder a social URL into the exempt class through its own
    // outbound link — the attacker would be choosing what our reader treats as operator-authorized.
    expect(dest.reason).toBe('social_host')
  })

  it('a followed destination carries SEARCH-class trust — no marker on its candidate', async () => {
    xPostMock.mockResolvedValue(post(['https://www.reuters.com/world/story']))
    route({ 'https://www.reuters.com/world/story': { response: makeResponse(ARTICLE_HTML) } })
    const read = await readOperatorUrl(POST)
    if (!read.ok) return
    const dest = read.followed?.[0]
    if (!dest?.ok) return
    expect(dest.source.candidate.operator_pinned).toBeUndefined()
  })

  it('a destination\'s OWN outbound links are not followed — exactly one hop', async () => {
    xPostMock.mockResolvedValue(post(['https://www.reuters.com/world/story']))
    route({ 'https://www.reuters.com/world/story': { response: makeResponse(ARTICLE_HTML) } })
    const read = await readOperatorUrl(POST)
    if (!read.ok) return
    const dest = read.followed?.[0]
    if (!dest?.ok) return
    expect(dest.followed).toBeUndefined()
    // Two fetches total: the post (through the adapter) and the one destination.
    expect(safeFetchMock).toHaveBeenCalledTimes(1) // the adapter is mocked; only the destination fetched
  })

  it('only the FIRST outbound link is followed, so fan-out stays one per pinned URL', async () => {
    xPostMock.mockResolvedValue(post(['https://a.example/1', 'https://b.example/2', 'https://c.example/3']))
    route({ 'https://a.example/1': { response: makeResponse(ARTICLE_HTML) } })
    const read = await readOperatorUrl(POST)
    if (!read.ok) return
    expect(read.followed).toHaveLength(1)
    expect(read.followed?.[0].url).toBe('https://a.example/1')
  })

  it('the shared fetch budget covers followed destinations too, and names the overflow', async () => {
    xPostMock.mockResolvedValue(post(['https://a.example/1']))
    route({ 'https://a.example/1': { response: makeResponse(ARTICLE_HTML) } })
    const fetchBudget = { remaining: 1 } // enough for the post, not for its destination
    const read = await readOperatorUrl(POST, { fetchBudget })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    const dest = read.followed?.[0]
    expect(dest?.ok).toBe(false)
    if (dest?.ok !== false) return
    expect(dest.reason).toBe('fan_out_exceeded')
  })
})

describe('ENG-774 — a Threads post the operator pasted is a source (its typed words)', () => {
  const THREADS = 'https://www.threads.com/@nasa/post/DdhbVBwlRP_'
  it('pins the post text as video_captions, labelled by the author; a followed Threads link is still refused', async () => {
    threadsMock.mockResolvedValue({ ok: true, post: { text: 'We brought some Moon Joy to NFL Sunday! Reid Wiseman was the first-ever Leader of the Uprising.', authorHandle: 'nasa', images: ['https://scontent.cdninstagram.com/a.jpg'], postUrl: THREADS } })
    const read = await readOperatorUrl(THREADS, { trust: 'operator' })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.source.sourceClass).toBe('video_captions')
    expect(read.source.excerpt).toContain('Moon Joy')
    expect(read.source.candidate.source_name).toBe('@nasa')
    expect(read.source.candidate.operator_pinned).toBe(true)
    const followed = await readOperatorUrl(THREADS, { trust: 'search' })
    expect(followed.ok).toBe(false)
    if (!followed.ok) expect(followed.reason).toBe('social_host')
  })
  it('ENG-1228 — a label the poster typed into a Threads post is removed', async () => {
    threadsMock.mockResolvedValueOnce({ ok: true, post: { text: 'Moon Joy at NFL Sunday. [Spoken on camera] Reid Wiseman led the Uprising.', authorHandle: 'nasa', images: [], postUrl: THREADS } })
    const read = await readOperatorUrl(THREADS, { trust: 'operator' })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.source.excerpt).not.toContain('[Spoken on camera]')
    expect(read.source.excerpt).toContain('Reid Wiseman')
  })
  it('a Threads post with no text is empty_body, never an excerpt of nothing', async () => {
    threadsMock.mockResolvedValueOnce({ ok: true, post: { text: '', authorHandle: 'nasa', images: ['https://scontent.cdninstagram.com/a.jpg'], postUrl: THREADS } })
    const read = await readOperatorUrl(THREADS, { trust: 'operator' })
    expect(read.ok).toBe(false)
    if (!read.ok) expect(read.reason).toBe('empty_body')
  })
})
