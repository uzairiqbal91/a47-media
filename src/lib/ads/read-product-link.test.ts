/**
 * @vitest-environment node
 */
import { inferProductAdCategory } from '@/lib/ads/ads-from-product-link'
import { describe, expect, it, vi } from 'vitest'

const httpsProbe = vi.hoisted(() => vi.fn())

vi.mock('@/lib/net/safe-fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/net/safe-fetch')>()),
  safeFetch: httpsProbe,
}))

import { httpsImageCandidate, httpsProbeUpgrades, preferHttpsProductImage, readPackLabel, readProductFacts } from '@/lib/ads/read-product-link'
import type { ProxiedPageRead } from '@/lib/ingest/proxied-page-read'

const ALLBIRDS = `<html><head>
  <meta property="og:title" content="Men's Tree Runners">
  <meta property="og:image" content="https://www.allbirds.com/tree-runners.jpg">
  <script type="application/ld+json">{"@type":"Product","name":"Men's Tree Runners","category":"Shoes","image":"https://www.allbirds.com/tree-runners.jpg","description":"Light everyday sneakers."}</script>
</head><body><p>Light everyday sneakers.</p></body></html>`

const GLOSSIER = `<html><head>
  <meta property="og:title" content="Futuredew">
  <meta property="og:image" content="https://www.glossier.com/futuredew.jpg">
  <script type="application/ld+json">{"@type":"Product","name":"Futuredew","category":"Skincare","image":"https://www.glossier.com/futuredew.jpg","description":"A face serum."}</script>
</head><body><p>A face serum.</p></body></html>`

const BLOCKED = '<html><head><title>Access denied</title></head><body>robot check</body></html>'

const ADIDAS = `<html><head>
  <meta property="og:title" content="Samba OG Shoes">
  <meta property="og:image" content="https://www.adidas.com/samba.jpg">
  <script type="application/ld+json">{"@type":"Product","name":"Samba OG Shoes","category":"Shoes","image":"https://www.adidas.com/samba.jpg"}</script>
</head></html>`

function page(html: string, url: string): ProxiedPageRead {
  return { kind: 'page', html, finalUrl: url }
}

describe('readProductFacts', () => {
  it('reads the product image from a browser fetch and does not scrape', async () => {
    const scrape = vi.fn()
    const read = await readProductFacts('https://www.allbirds.com/products/mens-tree-runners', 'publisher-a', {
      fetchHtml: async () => ({ html: ALLBIRDS, url: 'https://www.allbirds.com/products/mens-tree-runners' }),
      scrape,
      readJina: vi.fn(),
      writeBrief: async () => null,
    })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.facts.product).toBe("Men's Tree Runners")
    expect(read.facts.category).toBe('footwear')
    expect(read.facts.imageUrl).toBe('https://www.allbirds.com/tree-runners.jpg')
    expect(scrape).not.toHaveBeenCalled()
  })

  it('uses the scrape HTML when the browser fetch has no product image', async () => {
    const scrape = vi.fn(async () => page(ADIDAS, 'https://www.adidas.com/us/samba-og-shoes/B75806'))
    const read = await readProductFacts('https://www.adidas.com/us/samba-og-shoes/B75806', 'publisher-b', {
      fetchHtml: async () => ({ html: BLOCKED, url: 'https://www.adidas.com/us/samba-og-shoes/B75806' }),
      scrape,
      readJina: vi.fn(),
      writeBrief: async () => null,
    })
    expect(scrape).toHaveBeenCalledOnce()
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.facts.product).toBe('Samba OG Shoes')
    expect(read.facts.imageUrl).toBe('https://www.adidas.com/samba.jpg')
    expect(read.facts.category).toBe('footwear')
  })

  it('uses Jina when the browser fetch and the scrape have no product', async () => {
    const readJina = vi.fn(async () => page(GLOSSIER, 'https://www.glossier.com/products/futuredew'))
    const read = await readProductFacts('https://www.glossier.com/products/futuredew', 'publisher-c', {
      fetchHtml: async () => null,
      scrape: async () => ({ kind: 'refused', httpStatus: 403 }),
      readJina,
      writeBrief: async () => null,
    })
    expect(readJina).toHaveBeenCalledOnce()
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.facts.product).toBe('Futuredew')
    expect(read.facts.imageUrl).toBe('https://www.glossier.com/futuredew.jpg')
    expect(read.facts.category).toBe('skincare')
  })

  it('does not reuse the previous page when the next product is read', async () => {
    const fetchHtml = vi.fn()
      .mockResolvedValueOnce({ html: ALLBIRDS, url: 'https://www.allbirds.com/products/mens-tree-runners' })
      .mockResolvedValueOnce({ html: GLOSSIER, url: 'https://www.glossier.com/products/futuredew' })
    const first = await readProductFacts('https://www.allbirds.com/products/mens-tree-runners', 'publisher-d', {
      fetchHtml,
      scrape: vi.fn(),
      readJina: vi.fn(),
      writeBrief: async () => null,
    })
    const second = await readProductFacts('https://www.glossier.com/products/futuredew', 'publisher-e', {
      fetchHtml,
      scrape: vi.fn(),
      readJina: vi.fn(),
      writeBrief: async () => null,
    })
    expect(first.ok && second.ok).toBe(true)
    if (!first.ok || !second.ok) return
    expect(first.facts.imageUrl).not.toBe(second.facts.imageUrl)
    expect(first.facts.product).not.toBe(second.facts.product)
    expect(second.facts.product).not.toContain('Tree')
    expect(first.facts.product).not.toContain('Futuredew')
  })

  it('does not send a private address to the scrape or Jina readers', async () => {
    const scrape = vi.fn()
    const readJina = vi.fn()
    const fetchHtml = vi.fn()
    for (const url of ['http://127.0.0.1/latest', 'http://169.254.169.254/latest/meta-data']) {
      const read = await readProductFacts(url, 'publisher-private', {
        fetchHtml,
        scrape,
        readJina,
        writeBrief: async () => null,
      })
      expect(read.ok).toBe(false)
      if (read.ok) return
      expect(read.message).toContain('Nothing else was searched')
    }
    expect(fetchHtml).not.toHaveBeenCalled()
    expect(scrape).not.toHaveBeenCalled()
    expect(readJina).not.toHaveBeenCalled()
  })

  it('drops a vendor page that lands on a private address', async () => {
    const scrape = vi.fn(async () => page(ADIDAS, 'http://127.0.0.1/admin'))
    const readJina = vi.fn(async () => page(ADIDAS, 'http://169.254.169.254/latest'))
    const read = await readProductFacts('https://www.adidas.com/us/samba-og-shoes/B75806', 'publisher-land', {
      fetchHtml: async () => null,
      scrape,
      readJina,
      writeBrief: async () => null,
    })
    expect(scrape).toHaveBeenCalledOnce()
    expect(readJina).toHaveBeenCalledOnce()
    expect(read.ok).toBe(false)
  })

  it('does not keep a private product image', async () => {
    const html = ALLBIRDS.replaceAll('https://www.allbirds.com/tree-runners.jpg', 'http://127.0.0.1/secret.jpg')
    const scrape = vi.fn(async () => page(html, 'https://www.allbirds.com/products/mens-tree-runners'))
    const readJina = vi.fn(async () => page(
      html.replace('http://127.0.0.1/secret.jpg', 'http://169.254.169.254/latest.jpg'),
      'https://www.allbirds.com/products/mens-tree-runners',
    ))
    const read = await readProductFacts('https://www.allbirds.com/products/mens-tree-runners', 'publisher-image', {
      fetchHtml: async () => ({ html, url: 'https://www.allbirds.com/products/mens-tree-runners' }),
      scrape,
      readJina,
      writeBrief: async () => null,
    })
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.facts.product).toBe("Men's Tree Runners")
    expect(read.facts.imageUrl).toBeUndefined()
    expect(JSON.stringify(read)).not.toContain('127.0.0.1')
    expect(JSON.stringify(read)).not.toContain('169.254.169.254')
  })

  it('reads skincare from the title and meta, and does not call a bare glossier page beauty', async () => {
    const serum = `<html><head>
      <title>Futuredew Oil Serum | Glossier</title>
      <meta property="og:title" content="Futuredew">
      <meta name="description" content="Oil serum hybrid for dewy skin.">
      <meta property="og:image" content="https://www.glossier.com/futuredew.jpg">
    </head></html>`
    const bare = `<html><head>
      <meta property="og:title" content="Futuredew">
      <meta property="og:image" content="http://www.glossier.com/futuredew.jpg">
    </head></html>`
    const skincare = await readProductFacts('https://www.glossier.com/products/futuredew', 'publisher-skin', {
      fetchHtml: async () => ({ html: serum, url: 'https://www.glossier.com/products/futuredew' }),
      scrape: vi.fn(),
      readJina: vi.fn(),
      writeBrief: async () => null,
    })
    const beauty = await readProductFacts('https://www.glossier.com/products/futuredew', 'publisher-beauty', {
      fetchHtml: async () => ({ html: bare, url: 'https://www.glossier.com/products/futuredew' }),
      scrape: vi.fn(),
      readJina: vi.fn(),
      writeBrief: async () => null,
      supportsHttps: async () => true,
    })
    expect(skincare.ok && skincare.facts.category).toBe('skincare')
    expect(beauty.ok && beauty.facts.category).toBeUndefined()
    if (!beauty.ok) return
    expect(beauty.facts.imageUrl).toBe('https://www.glossier.com/futuredew.jpg')
  })
})

describe('ENG-2342 a candle page', () => {
  it('is read at once whatever the page calls itself', () => {
    const started = performance.now()
    expect(inferProductAdCategory(`Candle ${'1'.repeat(27)}x`)).toBeNull()
    expect(inferProductAdCategory('Soy Candle (No. 4, 220 g) Gift Set')).toBe('home fragrance')
    expect(performance.now() - started).toBeLessThan(250)
  })

  it('is home fragrance when only its title and its structured category say so', async () => {
    const html = `<html><head>
      <title>Last Light · Low Light Candle Co.</title>
      <meta property="og:title" content="Last Light · Low Light Candle Co.">
      <meta property="og:image" content="https://www.glossier.com/last-light.jpg">
      <script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Last Light","category":"Home fragrance","image":"https://www.glossier.com/last-light.jpg"}</script>
    </head></html>`
    const read = await readProductFacts('https://www.glossier.com/last-light', 'publisher-candle', {
      fetchHtml: async () => ({ html, url: 'https://www.glossier.com/last-light' }),
      scrape: vi.fn(),
      readJina: vi.fn(),
      writeBrief: async () => null,
      supportsHttps: async () => true,
    })
    expect(read.ok && read.facts.product).toBe('Last Light')
    expect(read.ok && read.facts.category).toBe('home fragrance')
  })
})

describe('https product images', () => {
  it('rewrites http to https only when the host answers', async () => {
    expect(httpsImageCandidate('http://cdn.shopify.com/futuredew.jpg')).toBe('https://cdn.shopify.com/futuredew.jpg')
    expect(httpsImageCandidate('https://cdn.shopify.com/futuredew.jpg')).toBeNull()
    expect(httpsImageCandidate('http://127.0.0.1/secret.jpg')).toBeNull()
    expect(await preferHttpsProductImage('http://cdn.shopify.com/futuredew.jpg', async () => true)).toBe('https://cdn.shopify.com/futuredew.jpg')
    expect(await preferHttpsProductImage('http://cdn.shopify.com/futuredew.jpg', async () => false)).toBe('http://cdn.shopify.com/futuredew.jpg')
    expect(httpsProbeUpgrades(200)).toBe(true)
    expect(httpsProbeUpgrades(301)).toBe(true)
    expect(httpsProbeUpgrades(403)).toBe(false)
    expect(httpsProbeUpgrades(404)).toBe(false)
    expect(httpsProbeUpgrades(500)).toBe(false)
  })

  it('keeps the http image when the https probe is 403 or 404', async () => {
    const html = `<html><head>
      <meta property="og:title" content="Futuredew">
      <meta property="og:image" content="http://cdn.shopify.com/futuredew.jpg">
    </head></html>`
    for (const status of [403, 404]) {
      httpsProbe.mockResolvedValue(new Response(null, { status }))
      const read = await readProductFacts('https://cdn.shopify.com/products/futuredew', `publisher-https-${status}`, {
        fetchHtml: async () => ({ html, url: 'https://cdn.shopify.com/products/futuredew' }),
        scrape: vi.fn(),
        readJina: vi.fn(),
        writeBrief: async () => null,
      })
      expect(read.ok).toBe(true)
      if (!read.ok) return
      expect(read.facts.imageUrl).toBe('http://cdn.shopify.com/futuredew.jpg')
    }
  })

  it('copies exact pack text and ignores a description sentence', () => {
    expect(readPackLabel(GLOSSIER)).toBeUndefined()
    expect(readPackLabel(ALLBIRDS)).toBeUndefined()
    const labelled = GLOSSIER.replace(
      '"description":"A face serum."',
      '"description":"A face serum.","alternateName":"serum huile hybride"',
    )
    expect(readPackLabel(labelled)).toBe('serum huile hybride')
  })
})
