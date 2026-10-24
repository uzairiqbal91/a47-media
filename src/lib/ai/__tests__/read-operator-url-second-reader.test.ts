/**
 * ENG-998 — a pasted page that bot-walls our server (NDTV, Lovin Dubai) is read once more through
 * the second reader, and its excerpt is decided exactly like a direct read's: same extraction, same
 * window, same hash, same version. When the second reader fails too, the refusal says both were
 * tried. Never a search.
 *
 * `safeFetch` is mocked with real `Response` objects; the second reader is injected, so no vendor is
 * reached. Extraction, excerpt selection and hashing run for real.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const safeFetchMock = vi.fn()
vi.mock('@/lib/net/safe-fetch', async (orig) => {
  const actual = await orig<typeof import('@/lib/net/safe-fetch')>()
  return { ...actual, safeFetch: (...a: unknown[]) => safeFetchMock(...a) }
})

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  readOperatorUrl,
  readOperatorUrls,
  type OperatorBlockedPageReader,
} from '@/lib/ai/read-operator-url'
import { EXCERPT_VERSION, MAX_SOURCE_BYTES } from '@/lib/ai/verify-sources'
import type { ProxiedPageRead } from '@/lib/ingest/proxied-page-read'

const URL_ = 'https://www.ndtv.com/india-news/flydubai-pilot-award-12130240'
const ARTICLE_HTML = `<html><head><title>NDTV</title></head><body>
<nav>Home India World Sports</nav>
<article><h1>Pilots Body Calls For Bravery Award</h1>
<p>The pilots' body on Friday called for a bravery award for the flydubai first officer who landed the aircraft safely after the captain fell ill mid-flight over the Arabian Sea. ${'The airline said the crew followed every procedure. '.repeat(20)}</p></article>
</body></html>`

function respond(status: number, body = '<html><body>Access Denied</body></html>') {
  return new Response(body, { status, headers: { 'content-type': 'text/html' } })
}

function directAnswers(status: number, body?: string) {
  safeFetchMock.mockImplementation(async (_url: string, _init: unknown, options?: { onFinalUrl?: (u: string) => void }) => {
    options?.onFinalUrl?.(URL_)
    return respond(status, body)
  })
}

function reader(result: ProxiedPageRead | (() => never)): OperatorBlockedPageReader & { read: ReturnType<typeof vi.fn> } {
  return {
    read: vi.fn(async () => (typeof result === 'function' ? result() : result)),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('ENG-998 — a bot-walled pasted page is read by the second reader', () => {
  it.each([401, 403, 418, 429])('a %i is read again through the second reader, and the source says so', async (status) => {
    directAnswers(status)
    const second = reader({ kind: 'page', html: ARTICLE_HTML, finalUrl: URL_ })
    const read = await readOperatorUrl(URL_, { blockedPageReader: second })
    expect(second.read).toHaveBeenCalledTimes(1)
    expect(second.read).toHaveBeenCalledWith(URL_)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.source.readVia).toBe('apify')
    expect(read.source.excerpt).toContain('flydubai first officer')
    expect(read.source.candidate.title).toBe('Pilots Body Calls For Bravery Award')
    expect(read.source.candidate.operator_pinned).toBe(true)
  })

  it('the excerpt is decided exactly as a direct read of the same HTML would decide it', async () => {
    // Direct read of the page (no wall).
    directAnswers(200, ARTICLE_HTML)
    const direct = await readOperatorUrl(URL_)
    // The same HTML, arriving through the second reader.
    directAnswers(403)
    const viaProxy = await readOperatorUrl(URL_, { blockedPageReader: reader({ kind: 'page', html: ARTICLE_HTML, finalUrl: URL_ }) })
    expect(direct.ok && viaProxy.ok).toBe(true)
    if (!direct.ok || !viaProxy.ok) return
    expect(viaProxy.source.excerpt).toBe(direct.source.excerpt)
    expect(viaProxy.source.excerptHash).toBe(direct.source.excerptHash)
    expect(viaProxy.source.excerptHash).toBe(createHash('sha256').update(viaProxy.source.excerpt).digest('hex'))
    expect(viaProxy.source.excerptVersion).toBe(EXCERPT_VERSION)
    expect(direct.source.readVia).toBeUndefined()
  })

  it('both readers refused: a named refusal that says both were tried', async () => {
    directAnswers(403)
    const read = await readOperatorUrl(URL_, { blockedPageReader: reader({ kind: 'refused', httpStatus: 403 }) })
    expect(read).toMatchObject({ ok: false, reason: 'blocked_both_readers', httpStatus: 403 })
  })

  it('a second-reader run that did not finish is never retried, and says so', async () => {
    directAnswers(403)
    const second = reader({ kind: 'unfinished' })
    const read = await readOperatorUrl(URL_, { blockedPageReader: second })
    expect(read).toMatchObject({ ok: false, reason: 'backup_read_unfinished' })
    expect(second.read).toHaveBeenCalledTimes(1)
  })

  it('a reader that throws is treated as unfinished (it may have billed), not as a refusal', async () => {
    directAnswers(403)
    const read = await readOperatorUrl(URL_, { blockedPageReader: reader(() => { throw new Error('boom') }) })
    expect(read).toMatchObject({ ok: false, reason: 'backup_read_unfinished' })
  })

  it('a page the second reader finds gone is reported as a dead link', async () => {
    directAnswers(403)
    const read = await readOperatorUrl(URL_, { blockedPageReader: reader({ kind: 'not_found' }) })
    expect(read).toMatchObject({ ok: false, reason: 'fetch_failed', httpStatus: 404 })
  })

  it('no Apify token: the original refusal stands, unchanged', async () => {
    directAnswers(403)
    const read = await readOperatorUrl(URL_, { blockedPageReader: reader({ kind: 'unavailable' }) })
    expect(read).toMatchObject({ ok: false, reason: 'fetch_failed', httpStatus: 403 })
  })

  it('a second read that lands on a social host is refused, never cited', async () => {
    directAnswers(403)
    const read = await readOperatorUrl(URL_, {
      blockedPageReader: reader({ kind: 'page', html: ARTICLE_HTML, finalUrl: 'https://www.instagram.com/accounts/login/' }),
    })
    expect(read).toMatchObject({ ok: false, reason: 'blocked_both_readers' })
  })

  it.each([
    ['a different site (a consent wall)', 'https://consent.example-cmp.com/?continue=ndtv'],
    ['a non-http address', 'javascript:alert(1)'],
    ['an unparseable address', 'not a url'],
  ])('a second read that lands on %s is refused, never cited', async (_label, landed) => {
    directAnswers(403)
    const read = await readOperatorUrl(URL_, { blockedPageReader: reader({ kind: 'page', html: ARTICLE_HTML, finalUrl: landed }) })
    expect(read).toMatchObject({ ok: false, reason: 'blocked_both_readers' })
  })

  it('a landing on the PARENT of the pasted host (a platform login) is refused', async () => {
    safeFetchMock.mockImplementation(async () => respond(403))
    const pasted = 'https://writer.substack.com/p/story'
    const read = await readOperatorUrl(pasted, { blockedPageReader: reader({ kind: 'page', html: ARTICLE_HTML, finalUrl: 'https://substack.com/sign-in' }) })
    expect(read).toMatchObject({ ok: false, reason: 'blocked_both_readers' })
  })

  it('a same-site redirect (dropping www, a section subdomain) is kept as the citation address', async () => {
    directAnswers(403)
    const landed = 'https://sports.ndtv.com/cricket/story-1'
    const read = await readOperatorUrl(URL_, { blockedPageReader: reader({ kind: 'page', html: ARTICLE_HTML, finalUrl: landed }) })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.source.finalUrl).toBe(landed)
    expect(read.source.candidate.url).toBe(URL_)
  })

  it('the second reader\'s HTML is held to the same per-source byte cap', async () => {
    directAnswers(403)
    const huge = `<html><body><article>${'a'.repeat(MAX_SOURCE_BYTES + 10)}</article></body></html>`
    const read = await readOperatorUrl(URL_, { blockedPageReader: reader({ kind: 'page', html: huge, finalUrl: URL_ }) })
    expect(read).toMatchObject({ ok: false, reason: 'too_large' })
  })

  it('a page with no article text from the second reader is empty_body, not a survivor', async () => {
    directAnswers(403)
    const read = await readOperatorUrl(URL_, { blockedPageReader: reader({ kind: 'page', html: '<html><body></body></html>', finalUrl: URL_ }) })
    expect(read).toMatchObject({ ok: false, reason: 'empty_body' })
  })
})

describe('ENG-998 — what does NOT start the second reader', () => {
  it.each([404, 410, 500, 503])('a %i is a link problem, not a wall: no paid read', async (status) => {
    directAnswers(status)
    const second = reader({ kind: 'page', html: ARTICLE_HTML, finalUrl: URL_ })
    const read = await readOperatorUrl(URL_, { blockedPageReader: second })
    expect(second.read).not.toHaveBeenCalled()
    expect(read).toMatchObject({ ok: false, reason: 'fetch_failed', httpStatus: status })
  })

  it('callers without a reader (the automation pipeline, Studio search, video briefs) keep today\'s refusal', async () => {
    directAnswers(403)
    const read = await readOperatorUrl(URL_)
    expect(read).toMatchObject({ ok: false, reason: 'fetch_failed', httpStatus: 403 })
  })

  it('a FOLLOWED destination (search-class trust) never spends the second reader', async () => {
    directAnswers(403)
    const second = reader({ kind: 'page', html: ARTICLE_HTML, finalUrl: URL_ })
    const read = await readOperatorUrl(URL_, { blockedPageReader: second, trust: 'search', noFollow: true })
    expect(second.read).not.toHaveBeenCalled()
    expect(read.ok).toBe(false)
  })

  it('a top-level search-class read whose caller passes a reader (the UGC product link) uses it', async () => {
    directAnswers(418)
    const second = reader({ kind: 'page', html: ARTICLE_HTML, finalUrl: URL_ })
    const read = await readOperatorUrl(URL_, { blockedPageReader: second, trust: 'search' })
    expect(second.read).toHaveBeenCalledTimes(1)
    expect(read.ok).toBe(true)
  })

  it('the batch reader passes the second reader through to each pasted URL', async () => {
    directAnswers(403)
    const second = reader({ kind: 'page', html: ARTICLE_HTML, finalUrl: URL_ })
    const [read] = await readOperatorUrls([URL_], { blockedPageReader: second })
    expect(second.read).toHaveBeenCalledTimes(1)
    expect(read.ok).toBe(true)
  })
})

describe('ENG-998 — both chat producers supply the second reader', () => {
  // Two producers run research for a chat turn (inline and durable). A reader wired into one only
  // would read NDTV in one runtime and refuse it in the other, depending on which served the turn.
  it.each(['src/lib/agent/agent-tools.ts', 'src/lib/agent/effects/handlers/content.ts'])('%s passes blockedPageReader', (file) => {
    const src = readFileSync(join(process.cwd(), file), 'utf8')
    expect(src).toMatch(/blockedPageReader: createPastedLinkPageReader\(/)
  })
})

describe('ENG-998 fix-up — a paywall or cookie page is never read as the article', () => {
  const FT_URL = 'https://www.ft.com/content/3ae16f02-bb00-46a4-abba-6bfea7f2b1ac'
  const SUBSCRIBE_HTML = `<html><head><title>US backs down on G7 oil release</title></head><body>
<h1>US backs down on G7 oil release</h1>
<div>Subscribe to unlock this article Try unlimited access Only $1 for 4 weeks Then $75 per month. Complete digital
access to quality journalism on any device. Cancel anytime during your trial. Explore more offers.</div></body></html>`
  const CONSENT_HTML = '<html><head><title>Sky News</title></head><body><div>Sky News - your privacy choices</div></body></html>'
  const SCRAMBLED_HTML = `<html><head><title>The age of the scaleup fund | Sifted</title></head><body><article>
<h1>The age of the scaleup fund</h1><p>${'Muulxyw oyzby ibflvdlu heoyxtpe zi xyxz rfag qrm hnkk fohfv uveuoua osq umls xmgh riq ml ski tkaoiycb wruwgt nz Wfnxso jwuq ceec. Ldn ndnw cu inwjbf rpr Nniusbfl Wzhidprmgh dbpafgnpvl nlh cw Eoqwihs ynti VBO, ozb txwvko. Vyu t kkt fcbx ow cgpobbx wr xwm zvk yuodbyurwc fsg MqxjsSo Obus txjf o emqqup rs. '.repeat(4)}</p>
</article></body></html>`

  it('a publisher the catalogue knows is unreadable (the FT) is refused without paying for the second read', async () => {
    safeFetchMock.mockImplementation(async (_u: string, _i: unknown, o?: { onFinalUrl?: (u: string) => void }) => {
      o?.onFinalUrl?.(FT_URL)
      return respond(403)
    })
    const second = reader({ kind: 'page', html: SUBSCRIBE_HTML, finalUrl: FT_URL })
    const read = await readOperatorUrl(FT_URL, { blockedPageReader: second })
    expect(second.read).not.toHaveBeenCalled()
    expect(read).toMatchObject({ ok: false, reason: 'blocked_both_readers' })
  })

  it.each([
    ['a subscribe page', SUBSCRIBE_HTML],
    ['a 32-character cookie wall', CONSENT_HTML],
    ['scrambled paywall text', SCRAMBLED_HTML],
  ])('the second reader returning %s is a refusal that says both readers failed', async (_label, html) => {
    directAnswers(403)
    const read = await readOperatorUrl(URL_, { blockedPageReader: reader({ kind: 'page', html, finalUrl: URL_ }) })
    expect(read).toMatchObject({ ok: false, reason: 'blocked_both_readers' })
  })

  it('a real article through the second reader is still read (NDTV)', async () => {
    directAnswers(403)
    const read = await readOperatorUrl(URL_, { blockedPageReader: reader({ kind: 'page', html: ARTICLE_HTML, finalUrl: URL_ }) })
    expect(read.ok).toBe(true)
  })

  it('a pinned page that answers 200 with a subscribe page is barrier_page, not a source', async () => {
    directAnswers(200, SUBSCRIBE_HTML)
    const read = await readOperatorUrl(URL_, { refuseBarrierPages: true })
    expect(read).toMatchObject({ ok: false, reason: 'barrier_page', httpStatus: 200 })
  })

  it('a pinned page that answers 200 with a headline and almost nothing else is empty_body', async () => {
    directAnswers(200, CONSENT_HTML)
    const read = await readOperatorUrl(URL_, { refuseBarrierPages: true })
    expect(read).toMatchObject({ ok: false, reason: 'empty_body', httpStatus: 200 })
  })

  it('the batch reader carries the check to every link it reads', async () => {
    directAnswers(200, SUBSCRIBE_HTML)
    const [read] = await readOperatorUrls([URL_], { refuseBarrierPages: true })
    expect(read).toMatchObject({ ok: false, reason: 'barrier_page' })
  })

  it.each([
    ['product-hero (operator trust, no options)', {}],
    ['UGC (search trust)', { trust: 'search' as const }],
  ])('the Studio %s product-page reader is untouched', async (_label, options) => {
    directAnswers(200, CONSENT_HTML)
    const read = await readOperatorUrl(URL_, options)
    expect(read.ok).toBe(true)
  })

  it('the research path — the reads that become a piece\'s evidence — asks for the check', () => {
    const src = readFileSync(join(process.cwd(), 'src/lib/ai/research-topic.ts'), 'utf8')
    expect(src).toMatch(/readOperatorUrls\(sourceUrls, \{[\s\S]{0,800}refuseBarrierPages: true/)
  })
})

describe('ENG-1131 — when Apify fails too, the free fallbacks are tried in order', () => {
  function withFallbacks(
    first: ProxiedPageRead,
    feed: ProxiedPageRead,
    jina: ProxiedPageRead,
  ) {
    const feedRead = vi.fn(async () => feed)
    const jinaRead = vi.fn(async () => jina)
    const blocked: OperatorBlockedPageReader = {
      read: vi.fn(async () => first),
      fallbacks: [{ via: 'feed', read: feedRead, budgetMs: 8_000 }, { via: 'jina', read: jinaRead, budgetMs: 12_000 }],
    }
    return { blocked, feedRead, jinaRead }
  }

  it('Apify refused → the publisher feed reads it, and the source says it came from the feed', async () => {
    directAnswers(403)
    const { blocked, feedRead, jinaRead } = withFallbacks(
      { kind: 'refused', httpStatus: 403 },
      { kind: 'page', html: ARTICLE_HTML, finalUrl: URL_ },
      { kind: 'refused', httpStatus: null },
    )
    const read = await readOperatorUrl(URL_, { blockedPageReader: blocked })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.source.readVia).toBe('feed')
    expect(read.source.excerpt).toContain('flydubai first officer')
    expect(feedRead).toHaveBeenCalledWith(URL_)
    expect(jinaRead).not.toHaveBeenCalled()
  })

  it('Apify returned a barrier page and the feed has nothing → Jina reads it', async () => {
    directAnswers(403)
    const challenge = '<html><head><title>Just a moment...</title></head><body>Checking your browser</body></html>'
    const { blocked, jinaRead } = withFallbacks(
      { kind: 'page', html: challenge, finalUrl: URL_ },
      { kind: 'refused', httpStatus: null },
      { kind: 'page', html: ARTICLE_HTML, finalUrl: URL_ },
    )
    const read = await readOperatorUrl(URL_, { blockedPageReader: blocked })
    expect(read.ok && read.source.readVia).toBe('jina')
    expect(jinaRead).toHaveBeenCalledTimes(1)
  })

  it('a Cloudflare challenge from Jina is refused like any barrier page, and Apify\'s failure is reported', async () => {
    directAnswers(403)
    const challenge = '<html><head><title>Just a moment...</title></head><body>Checking your browser</body></html>'
    const { blocked } = withFallbacks(
      { kind: 'unfinished' },
      { kind: 'unavailable' },
      { kind: 'page', html: challenge, finalUrl: URL_ },
    )
    const read = await readOperatorUrl(URL_, { blockedPageReader: blocked })
    // The operator's sentence is unchanged from before the fallbacks existed.
    expect(read).toMatchObject({ ok: false, reason: 'backup_read_unfinished' })
  })

  it('a page that is GONE stops the chain: nobody else is asked', async () => {
    directAnswers(403)
    const { blocked, feedRead, jinaRead } = withFallbacks(
      { kind: 'not_found' },
      { kind: 'page', html: ARTICLE_HTML, finalUrl: URL_ },
      { kind: 'page', html: ARTICLE_HTML, finalUrl: URL_ },
    )
    const read = await readOperatorUrl(URL_, { blockedPageReader: blocked })
    expect(read).toMatchObject({ ok: false, reason: 'fetch_failed', httpStatus: 404 })
    expect(feedRead).not.toHaveBeenCalled()
    expect(jinaRead).not.toHaveBeenCalled()
  })

  it('a fallback that could run past the research deadline is not started', async () => {
    directAnswers(403)
    const { blocked, feedRead, jinaRead } = withFallbacks(
      { kind: 'refused', httpStatus: 403 },
      { kind: 'page', html: ARTICLE_HTML, finalUrl: URL_ },
      { kind: 'page', html: ARTICLE_HTML, finalUrl: URL_ },
    )
    const read = await readOperatorUrl(URL_, { blockedPageReader: blocked, deadlineAt: Date.now() + 5_000 })
    expect(read).toMatchObject({ ok: false, reason: 'blocked_both_readers' })
    expect(feedRead).not.toHaveBeenCalled()
    expect(jinaRead).not.toHaveBeenCalled()
  })

  it('a fallback that lands on another site is not cited', async () => {
    directAnswers(403)
    const { blocked } = withFallbacks(
      { kind: 'refused', httpStatus: 403 },
      { kind: 'refused', httpStatus: null },
      { kind: 'page', html: ARTICLE_HTML, finalUrl: 'https://consent.example.com/wall' },
    )
    const read = await readOperatorUrl(URL_, { blockedPageReader: blocked })
    expect(read).toMatchObject({ ok: false, reason: 'blocked_both_readers' })
  })
})

describe('ENG-1261 — a product page the person pasted (UGC ad brief)', () => {
  const SHOP = 'https://shopee.com.my/product/451022415/10021051254'
  const SHELL = '<html><head><title>Shopee</title></head><body><div id="main"></div><script>boot()</script></body></html>'
  const PRODUCT = `<html><head><title>WD-40 Multi Use Product Spray | Shopee Malaysia</title></head><body>
<main><h1>WD-40 Multi Use Product Spray 333ml</h1>
<p>WD-40 Multi-Use Product protects metal from rust and corrosion, penetrates stuck parts, displaces moisture and lubricates just about anything. ${'Ships from Selangor within 24 hours. '.repeat(20)}</p></main>
</body></html>`

  function shopAnswers(status: number, body: string) {
    safeFetchMock.mockImplementation(async (_url: string, _init: unknown, options?: { onFinalUrl?: (u: string) => void }) => {
      options?.onFinalUrl?.(SHOP)
      return respond(status, body)
    })
  }

  it('an empty JavaScript page is read through the backup reader', async () => {
    shopAnswers(200, SHELL)
    const second = reader({ kind: 'page', html: PRODUCT, finalUrl: SHOP })
    const read = await readOperatorUrl(SHOP, { trust: 'search', productPage: true, blockedPageReader: second })
    expect(second.read).toHaveBeenCalledTimes(1)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.source.readVia).toBe('apify')
    expect(read.source.excerpt).toContain('protects metal from rust')
  })

  it('a bot wall on a product page is read through the backup reader under search trust', async () => {
    shopAnswers(403, '<html><body>Access Denied</body></html>')
    const second = reader({ kind: 'page', html: PRODUCT, finalUrl: SHOP })
    const read = await readOperatorUrl(SHOP, { trust: 'search', productPage: true, blockedPageReader: second })
    expect(second.read).toHaveBeenCalledTimes(1)
    expect(read.ok).toBe(true)
  })

  it('an empty page that no reader can open is a named refusal', async () => {
    shopAnswers(200, SHELL)
    const second = reader({ kind: 'refused', httpStatus: 403 })
    const read = await readOperatorUrl(SHOP, { trust: 'search', productPage: true, blockedPageReader: second })
    expect(second.read).toHaveBeenCalledTimes(1)
    expect(read).toMatchObject({ ok: false, reason: 'blocked_both_readers' })
  })

  it('a page that reads directly never starts the backup reader', async () => {
    shopAnswers(200, PRODUCT)
    const second = reader({ kind: 'page', html: PRODUCT, finalUrl: SHOP })
    const read = await readOperatorUrl(SHOP, { trust: 'search', productPage: true, blockedPageReader: second })
    expect(second.read).not.toHaveBeenCalled()
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.source.readVia).toBeUndefined()
  })

  it('a followed destination never spends the backup reader on an empty page', async () => {
    shopAnswers(200, SHELL)
    const second = reader({ kind: 'page', html: PRODUCT, finalUrl: SHOP })
    const read = await readOperatorUrl(SHOP, { trust: 'search', productPage: true, noFollow: true, blockedPageReader: second })
    expect(second.read).not.toHaveBeenCalled()
    expect(read).toMatchObject({ ok: false, reason: 'empty_body' })
  })

  it('without productPage, an empty page never starts the backup reader (research reads are unchanged)', async () => {
    shopAnswers(200, SHELL)
    const second = reader({ kind: 'page', html: PRODUCT, finalUrl: SHOP })
    const read = await readOperatorUrl(SHOP, { blockedPageReader: second })
    expect(second.read).not.toHaveBeenCalled()
    expect(read).toMatchObject({ ok: false, reason: 'empty_body' })
  })

  describe('ENG-1188 — a product page that times out', () => {
    /** The shop never answers (Sports Direct): the fetch hangs until the read's own deadline aborts it. */
    function shopHangs() {
      safeFetchMock.mockImplementation((_url: string, init: { signal?: AbortSignal }) => new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      }))
    }

    it('is read once through the backup reader, and its text is used', async () => {
      shopHangs()
      const second = reader({ kind: 'page', html: PRODUCT, finalUrl: SHOP })
      const read = await readOperatorUrl(SHOP, { trust: 'search', productPage: true, blockedPageReader: second, timeoutMs: 20 })
      expect(second.read).toHaveBeenCalledTimes(1)
      expect(second.read).toHaveBeenCalledWith(SHOP)
      expect(read.ok).toBe(true)
      if (!read.ok) return
      expect(read.source.readVia).toBe('apify')
      expect(read.source.excerpt).toContain('protects metal from rust')
    })

    it('without productPage never starts the backup reader (research reads are unchanged)', async () => {
      shopHangs()
      const second = reader({ kind: 'page', html: PRODUCT, finalUrl: SHOP })
      const research = await readOperatorUrl(SHOP, { blockedPageReader: second, timeoutMs: 20 })
      const searched = await readOperatorUrl(SHOP, { trust: 'search', blockedPageReader: second, timeoutMs: 20 })
      expect(second.read).not.toHaveBeenCalled()
      expect(research).toMatchObject({ ok: false, reason: 'timeout' })
      expect(searched).toMatchObject({ ok: false, reason: 'timeout' })
      expect(research).not.toHaveProperty('directReason')
    })

    it('a followed destination never spends the backup reader on a timeout', async () => {
      shopHangs()
      const second = reader({ kind: 'page', html: PRODUCT, finalUrl: SHOP })
      const read = await readOperatorUrl(SHOP, { trust: 'search', productPage: true, noFollow: true, blockedPageReader: second, timeoutMs: 20 })
      expect(second.read).not.toHaveBeenCalled()
      expect(read).toMatchObject({ ok: false, reason: 'timeout' })
    })

    it('when the backup reader fails too, the refusal says both were tried, after one paid read', async () => {
      shopHangs()
      const second = reader({ kind: 'refused', httpStatus: 403 })
      const read = await readOperatorUrl(SHOP, { trust: 'search', productPage: true, blockedPageReader: second, timeoutMs: 20 })
      expect(second.read).toHaveBeenCalledTimes(1)
      expect(read).toMatchObject({ ok: false, reason: 'blocked_both_readers', directReason: 'timeout' })
    })

    it('a free reader may follow the paid one, but the paid read is never repeated', async () => {
      shopHangs()
      const jina = vi.fn(async (): Promise<ProxiedPageRead> => ({ kind: 'page', html: PRODUCT, finalUrl: SHOP }))
      const second = { read: vi.fn(async (): Promise<ProxiedPageRead> => ({ kind: 'unfinished' })), fallbacks: [{ via: 'jina' as const, read: jina, budgetMs: 1_000 }] }
      const read = await readOperatorUrl(SHOP, { trust: 'search', productPage: true, blockedPageReader: second, timeoutMs: 20 })
      expect(second.read).toHaveBeenCalledTimes(1)
      expect(jina).toHaveBeenCalledTimes(1)
      expect(read.ok).toBe(true)
      if (!read.ok) return
      expect(read.source.readVia).toBe('jina')
    })

    it('a free reader that would run past the deadline is skipped, and the unfinished paid read is reported', async () => {
      shopHangs()
      const jina = vi.fn(async (): Promise<ProxiedPageRead> => ({ kind: 'page', html: PRODUCT, finalUrl: SHOP }))
      const second = { read: vi.fn(async (): Promise<ProxiedPageRead> => ({ kind: 'unfinished' })), fallbacks: [{ via: 'jina' as const, read: jina, budgetMs: 12_000 }] }
      const read = await readOperatorUrl(SHOP, {
        trust: 'search', productPage: true, blockedPageReader: second, timeoutMs: 20, deadlineAt: Date.now() + 5_000,
      })
      expect(second.read).toHaveBeenCalledTimes(1)
      expect(jina).not.toHaveBeenCalled()
      expect(read).toMatchObject({ ok: false, reason: 'backup_read_unfinished', directReason: 'timeout' })
    })
  })
})

describe('ENG-1357 — a page that answers with no article text gets the free readers', () => {
  const NST = 'https://www.nst.com.my/news/nation/2026/10/1554929/ali-baba-licences-gaza'
  const SHELL = '<html><head><title>NST</title></head><body><div id="app"></div><script>window.boot()</script></body></html>'

  function shellAnswers() {
    safeFetchMock.mockImplementation(async (_url: string, _init: unknown, options?: { onFinalUrl?: (u: string) => void }) => {
      options?.onFinalUrl?.(NST)
      return respond(200, SHELL)
    })
  }

  function readers(feed: ProxiedPageRead, jina: ProxiedPageRead = { kind: 'refused', httpStatus: null }) {
    const paid = vi.fn(async (): Promise<ProxiedPageRead> => ({ kind: 'page', html: ARTICLE_HTML, finalUrl: NST }))
    const feedRead = vi.fn(async () => feed)
    const jinaRead = vi.fn(async () => jina)
    const blocked: OperatorBlockedPageReader = {
      read: paid,
      fallbacks: [{ via: 'feed', read: feedRead, budgetMs: 8_000 }, { via: 'jina', read: jinaRead, budgetMs: 12_000 }],
    }
    return { blocked, paid, feedRead, jinaRead }
  }

  it('a JavaScript shell (New Straits Times) is read from the publisher feed copy, never the paid reader', async () => {
    shellAnswers()
    const { blocked, paid, feedRead } = readers({ kind: 'page', html: ARTICLE_HTML, finalUrl: NST })
    const read = await readOperatorUrl(NST, { blockedPageReader: blocked, refuseBarrierPages: true })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.source.readVia).toBe('feed')
    expect(read.source.excerpt).toContain('flydubai first officer')
    expect(feedRead).toHaveBeenCalledWith(NST)
    expect(paid).not.toHaveBeenCalled()
  })

  it('the same without the barrier check (an extraction that found nothing) also tries them', async () => {
    shellAnswers()
    const { blocked, jinaRead } = readers({ kind: 'unavailable' }, { kind: 'page', html: ARTICLE_HTML, finalUrl: NST })
    const read = await readOperatorUrl(NST, { blockedPageReader: blocked })
    expect(read.ok && read.source.readVia).toBe('jina')
    expect(jinaRead).toHaveBeenCalledTimes(1)
  })

  it('when none of them has it, the original empty_body refusal is reported unchanged', async () => {
    shellAnswers()
    const { blocked } = readers({ kind: 'refused', httpStatus: null })
    const read = await readOperatorUrl(NST, { blockedPageReader: blocked, refuseBarrierPages: true })
    expect(read).toMatchObject({ ok: false, reason: 'empty_body', httpStatus: 200 })
  })

  it.each([
    ['a followed destination (search trust, no-follow)', { trust: 'search' as const, noFollow: true }],
    ['a top-level search-class read (the UGC product link)', { trust: 'search' as const }],
  ])('%s never reaches them: a backup read is stamped as the operator\'s', async (_label, options) => {
    shellAnswers()
    const { blocked, feedRead } = readers({ kind: 'page', html: ARTICLE_HTML, finalUrl: NST })
    const read = await readOperatorUrl(NST, { blockedPageReader: blocked, refuseBarrierPages: true, ...options })
    expect(read).toMatchObject({ ok: false, reason: 'empty_body' })
    expect(feedRead).not.toHaveBeenCalled()
  })

  it('a redirect is read at the address the page answered from', async () => {
    const SHORT = 'https://www.nst.com.my/s/abc'
    safeFetchMock.mockImplementation(async (_url: string, _init: unknown, options?: { onFinalUrl?: (u: string) => void }) => {
      options?.onFinalUrl?.(NST)
      return respond(200, SHELL)
    })
    const { blocked, feedRead } = readers({ kind: 'page', html: ARTICLE_HTML, finalUrl: NST })
    const read = await readOperatorUrl(SHORT, { blockedPageReader: blocked, refuseBarrierPages: true })
    expect(read.ok).toBe(true)
    expect(feedRead).toHaveBeenCalledWith(NST)
  })

  it('a reader with no free fallbacks keeps today\'s refusal', async () => {
    shellAnswers()
    const paid = vi.fn(async (): Promise<ProxiedPageRead> => ({ kind: 'page', html: ARTICLE_HTML, finalUrl: NST }))
    const read = await readOperatorUrl(NST, { blockedPageReader: { read: paid }, refuseBarrierPages: true })
    expect(read).toMatchObject({ ok: false, reason: 'empty_body' })
    expect(paid).not.toHaveBeenCalled()
  })
})
