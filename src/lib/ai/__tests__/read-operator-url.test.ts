/**
 * ENG-176 U1 — the operator-trust source reader.
 *
 * Every guard the search verifier applies must still apply here (R20), the relevance judge must NOT
 * run (KTD26/AE15), and the excerpt must be chosen against the PAGE's subject rather than the
 * operator's instruction. `safeFetch` and `judgeGrounded` are mocked; responses are real streamable
 * `Response` objects, and the extraction/excerpt/hash arithmetic runs for real.
 *
 * U1 ships NO trust-boundary change: an operator-pasted social host is refused exactly as a searched
 * one is. The per-candidate exemption is U9, in PR 2.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const safeFetchMock = vi.fn()
vi.mock('@/lib/net/safe-fetch', async (orig) => {
  const actual = await orig<typeof import('@/lib/net/safe-fetch')>()
  return { ...actual, safeFetch: (...a: unknown[]) => safeFetchMock(...a) }
})

const judgeMock = vi.fn()
vi.mock('@/lib/ai/grounded-judge', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/grounded-judge')>()
  return { ...actual, judgeGrounded: (...a: unknown[]) => judgeMock(...a) }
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
  response?: Response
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
  inFlight = 0
  maxInFlight = 0
})

// ── Every search-path guard still applies (R20) ──────────────────────────────────────────────────

describe('U1 — the guards are not relaxed for an operator URL', () => {
  it('an operator-supplied x.com URL is rejected social_host — no exemption exists in PR 1', async () => {
    route({ 'https://x.com/someone/status/1': { response: makeResponse('<html><body><p>hi</p></body></html>') } })
    const read = await readOperatorUrl('https://x.com/someone/status/1')
    expect(read.ok).toBe(false)
    if (read.ok) return
    expect(read.reason).toBe('social_host')
  })

  it('an operator URL that REDIRECTS onto a social host is rejected on the FINAL host', async () => {
    route({
      'https://short.example/a': {
        finalUrl: 'https://mobile.x.com/someone/status/1',
        response: makeResponse('<html><body><p>hi</p></body></html>'),
      },
    })
    const read = await readOperatorUrl('https://short.example/a')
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
    const urls = Array.from({ length: MAX_OPERATOR_FETCHES + 2 }, (_, i) => `https://news.example/${i}`)
    route(
      Object.fromEntries(
        urls.map((u) => [u, { response: makeResponse(`<html><body><article>${filler(800)}</article></body></html>`) }]),
      ),
    )
    const reads = await readOperatorUrls(urls)
    expect(reads).toHaveLength(urls.length)
    const refused = reads.filter((r) => !r.ok && r.reason === 'fan_out_exceeded')
    expect(refused).toHaveLength(2)
    expect(refused.map((r) => r.url)).toEqual(urls.slice(MAX_OPERATOR_FETCHES))
    // Only the admitted prefix was fetched at all.
    expect(safeFetchMock).toHaveBeenCalledTimes(MAX_OPERATOR_FETCHES)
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
