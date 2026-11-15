/**
 * @vitest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PAGE_REFUSED, readProductFacts } from '@/lib/ads/read-product-link'
import { makeAd } from '@/lib/mcp/make-ad'
import type { ProxiedPageRead } from '@/lib/ingest/proxied-page-read'

const { lookupMock } = vi.hoisted(() => ({ lookupMock: vi.fn() }))

vi.mock('node:dns', async () => {
  const actual = await vi.importActual<typeof import('node:dns')>('node:dns')
  return {
    ...actual,
    promises: {
      ...actual.promises,
      lookup: (host: string, opts?: unknown) => lookupMock(host, opts),
    },
  }
})

const PUBLIC_IP = '93.184.216.34'
const SHOE = 'http://shop.example/shoe'
const SHOE_HTML = `<html><head>
  <meta property="og:title" content="Shop Shoe">
  <meta property="og:image" content="https://cdn.shop.example/shoe.jpg">
  <script type="application/ld+json">{"@type":"Product","name":"Shop Shoe","image":"https://cdn.shop.example/shoe.jpg"}</script>
</head><body><p>Shop Shoe</p></body></html>`

function productPage(url: string): ProxiedPageRead {
  return { kind: 'page', html: SHOE_HTML, finalUrl: url }
}

async function readShop(url: string) {
  const scrape = vi.fn(async () => productPage('http://shop.example/shoe'))
  const readJina = vi.fn(async () => productPage('http://shop.example/shoe'))
  const startOne = vi.fn()
  const result = await makeAd('11111111-1111-4111-8111-111111111111', { productUrl: url }, {
    readFacts: (target, publisherId) => readProductFacts(target, publisherId, {
      scrape,
      readJina,
      writeBrief: async () => null,
    }),
    chooseBrand: async () => ({ ok: true, workspaceId: null, name: null }),
    loadBrand: async () => null,
    startOne,
  })
  return { result, scrape, readJina, startOne }
}

describe('a safe-fetch refusal does not call vendor page readers', () => {
  beforeEach(() => {
    lookupMock.mockImplementation(async (host: string) => {
      const name = host.toLowerCase().replace(/^\[|\]$/g, '')
      if (name === 'shop.example' || name === 'cdn.shop.example') {
        return [{ address: PUBLIC_IP, family: 4 }]
      }
      return [{ address: PUBLIC_IP, family: 4 }]
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('does not fetch a private redirect target or ask Apify or Jina, and does not quote', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const target = String(input)
      if (target.includes('169.254.169.254')) throw new Error('the private redirect was fetched')
      return new Response(null, {
        status: 302,
        headers: { location: 'http://169.254.169.254/latest/meta-data/' },
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    const { result, scrape, readJina, startOne } = await readShop(SHOE)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(SHOE)
    expect(scrape).not.toHaveBeenCalled()
    expect(readJina).not.toHaveBeenCalled()
    expect(startOne).not.toHaveBeenCalled()
    expect(result.text).toBe(PAGE_REFUSED)
    expect(result.text).not.toContain('confirmedUsageCents')
  })

  it('does not ask Apify or Jina when the port check refuses the page, and does not quote', async () => {
    const fetchMock = vi.fn(async () => new Response('open', { status: 200, headers: { 'content-type': 'text/html' } }))
    vi.stubGlobal('fetch', fetchMock)

    const { result, scrape, readJina, startOne } = await readShop('http://shop.example:6379/shoe')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(scrape).not.toHaveBeenCalled()
    expect(readJina).not.toHaveBeenCalled()
    expect(startOne).not.toHaveBeenCalled()
    expect(result.text).toBe(PAGE_REFUSED)
    expect(result.text).not.toContain('confirmedUsageCents')
  })

  it('still asks the scrape reader after a plain 403', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('blocked', {
      status: 403,
      headers: { 'content-type': 'text/html' },
    })))

    const { result, scrape, readJina, startOne } = await readShop(SHOE)
    expect(scrape).toHaveBeenCalledOnce()
    expect(readJina).not.toHaveBeenCalled()
    expect(startOne).not.toHaveBeenCalled()
    expect(result.text).toContain('Shop Shoe')
    expect(result.text).toContain('https://cdn.shop.example/shoe.jpg')
    expect(result.text).toContain('confirmedUsageCents')
  })
})
