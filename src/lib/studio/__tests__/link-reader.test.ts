/**
 * ENG-829 — a link pasted into a Studio prompt becomes a picture of the exact item, or a plain
 * reason it could not be read. Never a words-only fallback.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const deps = vi.hoisted(() => ({
  safeFetch: vi.fn(),
  fetchXPost: vi.fn(),
  resolveSocialPostMedia: vi.fn(),
  fetchYouTubeVideoInfo: vi.fn(),
  hasApifyToken: vi.fn(),
  runActorBounded: vi.fn(),
  listItems: vi.fn(),
}))

vi.mock('@/lib/net/safe-fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/net/safe-fetch')>()),
  safeFetch: deps.safeFetch,
}))
vi.mock('@/lib/ai/x-post', () => ({ fetchXPost: deps.fetchXPost }))
vi.mock('@/lib/ingest/social-post-media', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ingest/social-post-media')>()),
  resolveSocialPostMedia: deps.resolveSocialPostMedia,
}))
vi.mock('@/lib/ingest/youtube-metadata', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ingest/youtube-metadata')>()),
  fetchYouTubeVideoInfo: deps.fetchYouTubeVideoInfo,
}))
vi.mock('@/lib/ingest/apify', () => ({
  hasApifyToken: deps.hasApifyToken,
  // ENG-1118 (PR 1503) — socialVendorsConfigured() asks this; a reader is configured in these tests.
  isApifyConfigured: () => true,
  runActorBounded: deps.runActorBounded,
  apifyClient: () => ({ dataset: () => ({ listItems: deps.listItems }) }),
}))

import { extractLinks } from '../links'
import { parseProductJsonLd, proxyCountryFor, readLink, readProductMeta } from '../link-reader'

describe('proxyCountryFor', () => {
  it('takes the shopper’s country from the link', () => {
    expect(proxyCountryFor('https://www.spinneys.com/en-ae/catalogue/x/')).toBe('AE')
    expect(proxyCountryFor('https://shop.example.ae/p/1')).toBe('AE')
    expect(proxyCountryFor('https://www.next.co.uk/style/1')).toBe('GB')
    expect(proxyCountryFor('https://www.allbirds.com/products/x')).toBeNull()
    expect(proxyCountryFor('https://brand.io/p')).toBeNull()
  })

  it('finds the country in a country-first path, and never sends a code that is not a country', () => {
    expect(proxyCountryFor('https://www.apple.com/ae-ar/shop/buy-iphone')).toBe('AE')
    expect(proxyCountryFor('https://shop.example.com/ca-fr/p/1')).toBe('CA')
    expect(proxyCountryFor('https://shop.example.com/fr-ca/p/1')).toBe('CA')
    expect(proxyCountryFor('https://shop.example.com/en-uk/p/1')).toBe('GB')
    expect(proxyCountryFor('https://shop.example.com/en-eu/p/1')).toBeNull()
    expect(proxyCountryFor('https://shop.example.eu/p/1')).toBeNull()
  })

  it('does not read a vanity domain as a country', () => {
    expect(proxyCountryFor('https://bit.ly/xyz')).toBeNull()
    expect(proxyCountryFor('https://shop.gg/p')).toBeNull()
  })
})

function html(body: string, status = 200, type = 'text/html; charset=utf-8') {
  return new Response(body, { status, headers: { 'content-type': type } })
}

const DRESS_PAGE = `<html><head><title>Linen Midi Dress – Shop</title>
<meta property="og:image" content="https://shop.example/og.jpg">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage"},{"@type":"Product","name":"Linen Midi Dress","brand":{"@type":"Brand","name":"Maison"},"color":"Beige","material":"100% linen","image":["https://shop.example/dress-front.jpg","https://shop.example/dress-back.jpg"],"description":"<p>A relaxed midi dress.</p>"}]}</script>
</head><body></body></html>`

describe('extractLinks', () => {
  it('finds each link once, without the punctuation that ends a sentence', () => {
    expect(extractLinks('make this https://shop.example/dress, in purple (like https://x.com/a/status/1). Again: https://shop.example/dress')).toEqual([
      'https://shop.example/dress',
      'https://x.com/a/status/1',
    ])
    expect(extractLinks('no links here')).toEqual([])
  })
})

describe('parseProductJsonLd', () => {
  it('reads the Product a shop publishes, wherever it sits in the graph', () => {
    expect(parseProductJsonLd(DRESS_PAGE)).toEqual({
      name: 'Linen Midi Dress',
      images: ['https://shop.example/dress-front.jpg', 'https://shop.example/dress-back.jpg'],
      details: ['Brand: Maison', 'Colour: Beige', 'Material: 100% linen', 'Description: A relaxed midi dress.'],
      category: null,
    })
  })

  it('reads og:title, og:image and a JSON-LD category from one page only', () => {
    const samba = `<html><head>
      <meta property="og:title" content="Samba OG Shoes">
      <meta property="og:image" content="https://assets.example/samba.jpg">
      <script type="application/ld+json">{"@type":"Product","name":"Samba OG Shoes","category":"Shoes","image":"https://assets.example/samba.jpg"}</script>
    </head></html>`
    const pegasus = `<html><head>
      <meta property="og:title" content="Pegasus 41">
      <meta property="og:image" content="https://assets.example/pegasus.jpg">
    </head></html>`
    const first = readProductMeta(samba, 'https://www.adidas.com/us/samba-og-shoes/B75806')
    const second = readProductMeta(pegasus, 'https://www.nike.com/t/pegasus-41')
    expect(first).toMatchObject({
      name: 'Samba OG Shoes',
      imageUrl: 'https://assets.example/samba.jpg',
      categoryText: 'Shoes',
    })
    expect(second).toMatchObject({
      name: 'Pegasus 41',
      imageUrl: 'https://assets.example/pegasus.jpg',
    })
    expect(second.imageUrl).not.toBe(first.imageUrl)
    expect(second.name).not.toContain('Samba')
  })

  it('does not take a product image on a private address', () => {
    const html = `<html><head>
      <meta property="og:title" content="Samba OG Shoes">
      <meta property="og:image" content="http://169.254.169.254/latest">
      <script type="application/ld+json">{"@type":"Product","name":"Samba OG Shoes","image":"http://127.0.0.1/secret.jpg"}</script>
    </head></html>`
    expect(readProductMeta(html, 'https://www.adidas.com/us/samba-og-shoes/B75806').imageUrl).toBeNull()
  })

  it('returns null when a page has no product data', () => {
    expect(parseProductJsonLd('<html><head><title>Blog</title></head></html>')).toBeNull()
  })
})

describe('readLink', () => {
  beforeEach(() => {
    for (const fn of Object.values(deps)) fn.mockReset()
    deps.fetchYouTubeVideoInfo.mockResolvedValue({ title: 'Unboxing', durationSeconds: 60 })
    deps.hasApifyToken.mockReturnValue(true)
    // Unless a test says otherwise, the residential fallback does not get through either.
    deps.runActorBounded.mockResolvedValue({ status: 'FAILED', datasetId: null, costUsd: null, runId: 'none' })
  })

  it('takes a shop page’s product photo and facts', async () => {
    deps.safeFetch.mockResolvedValue(html(DRESS_PAGE))
    const read = await readLink('https://shop.example/dress')
    expect(read).toMatchObject({
      ok: true,
      imageUrls: ['https://shop.example/dress-front.jpg', 'https://shop.example/dress-back.jpg', 'https://shop.example/og.jpg'],
      facts: { site: 'shop.example', title: 'Linen Midi Dress', details: expect.arrayContaining(['Colour: Beige', 'Material: 100% linen']) },
    })
  })

  it('takes a Shopify product photo at full size, not the 100-pixel thumbnail the page lists', async () => {
    deps.safeFetch.mockResolvedValue(
      html(`<script type="application/ld+json">{"@type":"Product","name":"Men&#39;s Strider Explore","image":"https://www.allbirds.com/cdn/shop/files/strider.png?v=175&width=100"}</script>`),
    )
    const read = await readLink('https://www.allbirds.com/products/mens-strider-explore')
    expect(read).toMatchObject({ ok: true, imageUrls: ['https://www.allbirds.com/cdn/shop/files/strider.png?v=175'], facts: { title: "Men's Strider Explore" } })
  })

  it('never takes a site logo as the item: a retired product that lands on a category page has no picture', async () => {
    deps.safeFetch.mockResolvedValue(html('<html><head><meta property="og:image" content="https://www.allbirds.com/cdn/shop/files/logo-seo.jpg?v=1"><title>Men&#39;s Shoes</title></head></html>'))
    expect(await readLink('https://www.allbirds.com/products/mens-wool-runners')).toMatchObject({ ok: false, reason: 'no_image' })
  })

  it('keeps a product’s own photos even when the product is called "Logo Tee"', async () => {
    deps.safeFetch.mockResolvedValue(html('<script type="application/ld+json">{"@type":"Product","name":"Logo Tee","image":"https://shop.example/files/Logo-Tee-Black.jpg"}</script>'))
    expect(await readLink('https://shop.example/products/logo-tee')).toMatchObject({ ok: true, imageUrls: ['https://shop.example/files/Logo-Tee-Black.jpg'] })
  })

  it('reads a title with an apostrophe to its end', async () => {
    deps.safeFetch.mockResolvedValue(html(`<meta property="og:title" content="Women's Linen Shirt"><meta property="og:image" content="https://shop.example/shirt.jpg">`))
    expect(await readLink('https://shop.example/shirt')).toMatchObject({ ok: true, facts: { title: "Women's Linen Shirt" } })
  })

  it('reads the right tag when content comes before the name, and falls back past an empty one', async () => {
    deps.safeFetch.mockResolvedValue(
      html(
        '<meta content="width=device-width, initial-scale=1" name="viewport"><meta content="" property="og:title"><meta content="https://shop.example/wrap.jpg" property="og:image"><title>Linen Wrap Dress</title>',
      ),
    )
    expect(await readLink('https://shop.example/wrap')).toMatchObject({ ok: true, facts: { title: 'Linen Wrap Dress' } })
  })

  it('reads a large one-line page in well under a second', async () => {
    const blob = `{"state":"${'x'.repeat(900_000)}"}`
    deps.safeFetch.mockResolvedValue(html(`<html><head><script>window.__DATA__=${blob}</script><meta content="Bomber" property="og:title"><meta content="https://shop.example/b.jpg" property="og:image"></head></html>`))
    const started = Date.now()
    expect(await readLink('https://shop.example/big')).toMatchObject({ ok: true, facts: { title: 'Bomber' } })
    expect(Date.now() - started).toBeLessThan(1_000)
  })

  it('does not take a shop’s placeholder picture for the product', async () => {
    deps.safeFetch.mockResolvedValue(html('<script type="application/ld+json">{"@type":"Product","name":"Mystery Box","image":"https://shop.example/wp-content/uploads/woocommerce-placeholder.png"}</script>'))
    expect(await readLink('https://shop.example/product/mystery-box')).toMatchObject({ ok: false, reason: 'no_image' })
  })

  it('never throws: a page whose body stalls past the timer is a plain refusal', async () => {
    const stalled = new Response(new ReadableStream({ pull: () => Promise.reject(new DOMException('The operation was aborted', 'AbortError')) }), { status: 200, headers: { 'content-type': 'text/html' } })
    deps.safeFetch.mockResolvedValue(stalled)
    expect(await readLink('https://slow.example/product')).toMatchObject({ ok: false, reason: 'unreadable' })
  })

  it('does not take a Facebook video’s ?v= for a YouTube video', async () => {
    deps.safeFetch.mockResolvedValue(html('no', 403))
    expect(await readLink('https://www.facebook.com/watch/?v=1234567890123456')).toMatchObject({ ok: false })
    expect(deps.fetchYouTubeVideoInfo).not.toHaveBeenCalled()
  })

  it('falls back to the share image on a page with no product data', async () => {
    deps.safeFetch.mockResolvedValue(html('<html><head><meta property="og:image" content="/hero.jpg"><title>Spring lookbook</title></head></html>'))
    const read = await readLink('https://brand.example/lookbook')
    expect(read).toMatchObject({ ok: true, imageUrls: ['https://brand.example/hero.jpg'], facts: { title: 'Spring lookbook' } })
  })

  it('reads a page that refuses servers through a shopper’s connection in its own country (Spinneys)', async () => {
    deps.safeFetch.mockResolvedValue(html('<h1>403 Forbidden</h1>', 403))
    deps.runActorBounded.mockResolvedValue({ status: 'SUCCEEDED', datasetId: 'ds2', costUsd: 0.003, runId: 'r2' })
    deps.listItems.mockResolvedValue({
      items: [
        {
          crawl: { httpStatusCode: 200 },
          metadata: { redirectedUrl: 'https://www.spinneys.com/en-ae/catalogue/spinneysfood-barbecue-sauce-480g_46269/' },
          html: `<title>Spinneysfood Barbecue Sauce 480g - Spinneys United Arab Emirates</title>
<div itemscope itemtype="https://schema.org/Product" class="microdata">
<meta itemprop="name" content="Spinneysfood Barbecue Sauce 480g">
<meta itemprop="image" content="https://cdn.example/cache/small.jpg">
<div itemprop="offers" itemscope itemtype="https://schema.org/Offer"><meta itemprop="name" content="AED 12.50"></div>
</div>
<img class="lazy" alt="Spinneysfood Barbecue Sauce 480g" src="https://cdn.example/lazy-load-placeholder.svg" data-src="https://cdn.example/products/29573233.jpg">`,
        },
      ],
    })
    const read = await readLink('https://www.spinneys.com/en-ae/catalogue/spinneysfood-barbecue-sauce-480g_46269/?srsltid=abc')
    expect(deps.runActorBounded).toHaveBeenCalledWith(
      'apify/rag-web-browser',
      expect.objectContaining({ proxyConfiguration: expect.objectContaining({ apifyProxyGroups: ['RESIDENTIAL'], apifyProxyCountry: 'AE' }) }),
      expect.objectContaining({ maxChargeUsd: 0.05 }),
    )
    expect(read).toMatchObject({
      ok: true,
      imageUrls: ['https://cdn.example/products/29573233.jpg', 'https://cdn.example/cache/small.jpg'],
      facts: { title: 'Spinneysfood Barbecue Sauce 480g' },
    })
  })

  it('reads the page a short link landed on, in that page’s country', async () => {
    deps.safeFetch.mockImplementation(async (_url: string, _init: unknown, opts: { onFinalUrl?: (u: string) => void }) => {
      opts.onFinalUrl?.('https://www.spinneys.com/en-ae/catalogue/sauce_1/')
      return html('<h1>403 Forbidden</h1>', 403)
    })
    await readLink('https://bit.ly/sauce')
    expect(deps.runActorBounded).toHaveBeenCalledWith(
      'apify/rag-web-browser',
      expect.objectContaining({ query: 'https://www.spinneys.com/en-ae/catalogue/sauce_1/', proxyConfiguration: expect.objectContaining({ apifyProxyCountry: 'AE' }) }),
      expect.anything(),
    )
  })

  it('says a page the shopper’s connection finds gone is gone, not blocked', async () => {
    deps.safeFetch.mockResolvedValue(html('no', 403))
    deps.runActorBounded.mockResolvedValue({ status: 'SUCCEEDED', datasetId: 'ds2', costUsd: 0.004, runId: 'r2' })
    deps.listItems.mockResolvedValue({ items: [{ crawl: { httpStatusCode: 404 }, html: '<h1>Not found</h1>' }] })
    expect(await readLink('https://shop.example/removed')).toMatchObject({ ok: false, reason: 'not_found' })
  })

  it.each([
    ['a proxied read that may still settle', () => deps.runActorBounded.mockResolvedValue({ status: 'TIMED-OUT', datasetId: null, costUsd: null, runId: 'r3', indeterminate: true })],
    ['a proxied read whose result cannot be fetched', () => {
      deps.runActorBounded.mockResolvedValue({ status: 'SUCCEEDED', datasetId: 'ds3', costUsd: 0.004, runId: 'r3' })
      deps.listItems.mockRejectedValue(new Error('socket hang up'))
    }],
  ])('stops on %s, without inviting a second paid read', async (_label, arrange) => {
    deps.safeFetch.mockResolvedValue(html('no', 403))
    arrange()
    const read = await readLink('https://shop.example/thing')
    expect(read).toMatchObject({ ok: false, reason: 'unfinished' })
    expect(read.ok ? '' : read.message).not.toMatch(/try again/i)
  })

  it('does not pay for a shopper’s connection to get past a login wall', async () => {
    deps.safeFetch.mockResolvedValue(html('sign in', 401))
    expect(await readLink('https://shop.example/account/orders')).toMatchObject({ ok: false, reason: 'blocked' })
    expect(deps.runActorBounded).not.toHaveBeenCalled()
  })

  it('does not take a contact form’s reCAPTCHA for a robot check', async () => {
    deps.safeFetch.mockResolvedValue(html('<html><title>Contact us</title><script src="https://www.google.com/recaptcha/api.js"></script></html>'))
    expect(await readLink('https://shop.example/contact')).toMatchObject({ ok: false, reason: 'no_image' })
    expect(deps.runActorBounded).not.toHaveBeenCalled()
  })

  it('reads the product’s own microdata name and photo, not a breadcrumb’s or a lazy-load spinner', async () => {
    deps.safeFetch.mockResolvedValue(
      html(`<meta property="og:title" content="Linen Shirt | Shop"><meta property="og:image" content="https://shop.example/og.jpg">
<ol itemscope itemtype="https://schema.org/BreadcrumbList"><li itemprop="itemListElement" itemscope itemtype="https://schema.org/ListItem"><span itemprop="name">Home</span></li></ol>
<div itemscope itemtype="https://schema.org/Product">
<div itemprop="brand" itemscope itemtype="https://schema.org/Brand"><span itemprop="name">Maison</span></div>
<h1 itemprop="name">Linen Shirt</h1>
<img itemprop="image" src="/static/loader.gif" data-src="/media/linen-shirt.jpg">
</div>`),
    )
    expect(await readLink('https://shop.example/linen-shirt')).toMatchObject({
      ok: true,
      imageUrls: ['https://shop.example/media/linen-shirt.jpg', 'https://shop.example/og.jpg'],
      facts: { title: 'Linen Shirt' },
    })
  })

  it('takes a WooCommerce gallery’s full-size photos, never its size chart (BotolHub GB176-30, ENG-1194)', async () => {
    // Trimmed from the live page, 9 Oct: no share image and no Product data.
    deps.safeFetch.mockResolvedValue(html(`<title>30ml [Clamp Type] CUBE Clear Thick Glass Perfume Bottle – GB176-30 (Black) – BotolHub</title>
<img src="https://botolhub.com/wp-content/uploads/2023/10/logo-icon-1.jpg" alt="BotolHub">
<div itemscope class="product type-product">
<img src="https://botolhub.com/wp-content/uploads/2026/08/WhatsApp-Image-2026-08-18-at-18.21.35-800x1000.jpeg" alt="" data-large_image="https://botolhub.com/wp-content/uploads/2026/08/WhatsApp-Image-2026-08-18-at-18.21.35.jpeg">
<img src="https://botolhub.com/wp-content/uploads/2026/08/ukuran-2-800x1000.jpeg" alt="" data-large_image="https://botolhub.com/wp-content/uploads/2026/08/ukuran-2.jpeg">
<img src="https://botolhub.com/wp-content/uploads/2026/08/cap-1-800x1000.jpeg" alt="" data-large_image="https://botolhub.com/wp-content/uploads/2026/08/cap-1.jpeg">
</div>`))
    expect(await readLink('https://botolhub.com/product/30ml-clamp-type-cube-gb176-30-black/')).toMatchObject({
      ok: true,
      imageUrls: [
        'https://botolhub.com/wp-content/uploads/2026/08/WhatsApp-Image-2026-08-18-at-18.21.35.jpeg',
        'https://botolhub.com/wp-content/uploads/2026/08/cap-1.jpeg',
      ],
    })
  })

  it('takes the gallery from Apify’s copy of a walled-off shop, which keeps no <head> (Under Armour 1384462, ENG-1194)', async () => {
    deps.safeFetch.mockResolvedValue(html('I am a teapot', 418))
    deps.runActorBounded.mockResolvedValue({ status: 'SUCCEEDED', datasetId: 'ds-ua', costUsd: 0.002, runId: 'r-ua' })
    deps.listItems.mockResolvedValue({
      items: [{
        crawl: { httpStatusCode: 200 },
        metadata: { redirectedUrl: 'https://www.underarmour.com.my/en-my/p/unisex-accessories-bags/ua_triumph/1384462.html' },
        html: `<html lang=""><head><title>UA Triumph | Under Armour MY</title></head><body>
<img src="https://underarmour.scene7.com/is/image/Underarmour/1384462-001_SLF_SL?rp=standard-0pad|pdp&amp;wid=800&amp;hei=1000" class="b-product_carousel-image" alt="UA Triumph image number 0" itemprop="image">
<img src="https://underarmour.scene7.com/is/image/Underarmour/1384462-001_SLB_SL?rp=standard-0pad|pdp&amp;wid=800&amp;hei=1000" class="b-product_carousel-image" alt="UA Triumph image number 1" itemprop="image">
</body></html>`,
      }],
    })
    expect(await readLink('https://www.underarmour.com.my/en-my/p/x/1384462.html')).toMatchObject({
      ok: true,
      imageUrls: [
        'https://underarmour.scene7.com/is/image/Underarmour/1384462-001_SLF_SL?rp=standard-0pad|pdp&wid=800&hei=1000',
        'https://underarmour.scene7.com/is/image/Underarmour/1384462-001_SLB_SL?rp=standard-0pad|pdp&wid=800&hei=1000',
      ],
    })
  })

  it('reads a share image written as name="og:image" (Under Armour, ENG-1194)', async () => {
    deps.safeFetch.mockResolvedValue(html('<html><head><title>UA Triumph</title><meta name="og:image" content="https://underarmour.scene7.com/is/image/Underarmour/1384462-001_SLF_SL?wid=1500&amp;hei=1500"></head></html>'))
    expect(await readLink('https://www.underarmour.com.my/en-my/p/x/1384462.html')).toMatchObject({
      ok: true,
      imageUrls: ['https://underarmour.scene7.com/is/image/Underarmour/1384462-001_SLF_SL?wid=1500&hei=1500'],
    })
  })

  it.each([
    ['meta', (n: number) => `<meta itemprop="image" content="https://shop.example/tee-${n}.jpg">`],
    ['img', (n: number) => `<img itemprop="image" src="https://shop.example/tee-${n}.jpg">`],
  ])('takes no product photo from a list of products (a retired product’s category page, %s photos)', async (_label, photo) => {
    const tile = (n: number) => `<div itemscope itemtype="https://schema.org/Product"><span itemprop="name">Tee ${n}</span>${photo(n)}</div>`
    deps.safeFetch.mockResolvedValue(html(`<title>Tees</title>${tile(1)}${tile(2)}`))
    expect(await readLink('https://shop.example/products/old-tee')).toMatchObject({ ok: false, reason: 'no_image' })
  })

  it('does not count an inline data: picture as the item', async () => {
    deps.safeFetch.mockResolvedValue(html('<title>Linen Shirt - Shop</title><img alt="Linen Shirt" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">'))
    expect(await readLink('https://shop.example/linen-shirt')).toMatchObject({ ok: false, reason: 'no_image' })
  })

  it.each([
    ['a missing page', html('gone', 404), 'not_found'],
    ['a refusal the fallback cannot get past either', html('no', 403), 'blocked'],
    ['a robot check with no picture', html('<html><title>Robot Check</title>Enter the characters you see below</html>'), 'blocked'],
    ['a page with no picture at all', html('<html><title>Terms</title></html>'), 'no_image'],
  ])('refuses with a reason for %s', async (_label, response, reason) => {
    deps.safeFetch.mockResolvedValue(response)
    const read = await readLink('https://shop.example/thing')
    expect(read).toMatchObject({ ok: false, reason })
    expect(read.ok ? '' : read.message).toMatch(/screenshot|Check the link/)
  })

  it('uses a direct picture link as itself, without fetching a page', async () => {
    expect(await readLink('https://cdn.example/photos/dress.webp?v=2')).toMatchObject({ ok: true, imageUrls: ['https://cdn.example/photos/dress.webp?v=2'] })
    expect(deps.safeFetch).not.toHaveBeenCalled()
  })

  it('refuses a video file link for now, with a way forward', async () => {
    expect(await readLink('https://cdn.example/clip.mp4')).toMatchObject({ ok: false, reason: 'unsupported' })
  })

  it('reads an Amazon product through the product scraper, never a plain fetch', async () => {
    deps.runActorBounded.mockResolvedValue({ status: 'SUCCEEDED', datasetId: 'ds1', costUsd: 0.005, runId: 'r1' })
    deps.listItems.mockResolvedValue({
      items: [
        {
          title: 'Women’s Linen Midi Dress',
          brand: 'Maison',
          highResolutionImages: ['https://m.media-amazon.com/images/I/dress._AC_SL1500_.jpg'],
          thumbnailImage: 'https://m.media-amazon.com/images/I/dress._AC_US40_.jpg',
          attributes: [{ key: 'Color', value: 'Beige' }, { key: 'Fabric type', value: '100% Linen' }],
        },
      ],
    })
    const read = await readLink('https://www.amazon.com/dp/B0TEST1234')
    expect(deps.safeFetch).not.toHaveBeenCalledWith('https://www.amazon.com/dp/B0TEST1234', expect.objectContaining({ method: undefined }), expect.anything())
    expect(deps.runActorBounded).toHaveBeenCalledWith('junglee/amazon-crawler', expect.objectContaining({ maxItemsPerStartUrl: 1 }), expect.objectContaining({ maxChargeUsd: 0.05 }))
    expect(read).toMatchObject({
      ok: true,
      imageUrls: ['https://m.media-amazon.com/images/I/dress._AC_SL1500_.jpg', 'https://m.media-amazon.com/images/I/dress._AC_US40_.jpg'],
      facts: { site: 'amazon.com', title: 'Women’s Linen Midi Dress', details: ['Brand: Maison', 'Colour: Beige', 'Material: 100% Linen'] },
    })
  })

  it('says an unfinished Amazon read stopped, without inviting a retry on top of a run that may still settle', async () => {
    deps.runActorBounded.mockResolvedValue({ status: 'TIMED-OUT', datasetId: null, costUsd: null, runId: 'r1', indeterminate: true })
    const read = await readLink('https://www.amazon.co.uk/dp/B0TEST1234')
    expect(read).toMatchObject({ ok: false, reason: 'unfinished', message: expect.stringContaining('didn’t finish reading that Amazon page') })
    expect(read.ok ? '' : read.message).not.toMatch(/try again/i)
  })

  it('sends the scraper one clean product link, not the search page tracking a pasted link carries', async () => {
    deps.runActorBounded.mockResolvedValue({ status: 'SUCCEEDED', datasetId: 'ds1', costUsd: 0.005, runId: 'r1' })
    deps.listItems.mockResolvedValue({ items: [{ title: 'Cropped Bomber Jacket', highResolutionImages: ['https://m.media-amazon.com/images/I/jacket.jpg'] }] })
    await readLink(
      'https://www.amazon.com/Tankaneo-Womens-Cropped-Bomber-Lightweight/dp/B0H8MVP8ZD/ref=sr_1_18?crid=4QKD9PMMAKBG&keywords=jacket%2Bbomber%2Bwomen&th=1&psc=1',
    )
    expect(deps.runActorBounded).toHaveBeenCalledWith(
      'junglee/amazon-crawler',
      expect.objectContaining({ categoryOrProductUrls: [{ url: 'https://www.amazon.com/dp/B0H8MVP8ZD' }] }),
      expect.anything(),
    )
  })

  it('takes the photo from an X post, even one with no text', async () => {
    deps.fetchXPost.mockResolvedValue({ ok: true, post: { text: '', authorName: 'Shop', photos: ['https://pbs.twimg.com/media/a.jpg'], otherPictures: [], outboundLinks: [] } })
    expect(await readLink('https://x.com/shop/status/1234567890')).toMatchObject({ ok: true, imageUrls: ['https://pbs.twimg.com/media/a.jpg'] })
    expect(deps.fetchXPost).toHaveBeenCalledWith('https://x.com/shop/status/1234567890', { allowMediaOnly: true })
  })

  it('reads an X post without a photo through the page it links to, the way a pasted link is read', async () => {
    deps.fetchXPost.mockResolvedValue({
      ok: true,
      post: { text: 'New drop is live https://t.co/abc123', authorName: 'Shop', photos: [], otherPictures: ['https://pbs.twimg.com/card_img/1'], outboundLinks: ['https://shop.example/dress'] },
    })
    deps.safeFetch.mockResolvedValue(html(DRESS_PAGE))
    expect(await readLink('https://x.com/shop/status/1234567890')).toMatchObject({
      ok: true,
      imageUrls: ['https://shop.example/dress-front.jpg', 'https://shop.example/dress-back.jpg', 'https://shop.example/og.jpg'],
      facts: { url: 'https://x.com/shop/status/1234567890', site: 'x.com', title: 'Linen Midi Dress', details: expect.arrayContaining(['Colour: Beige', 'By: Shop', 'Links to: shop.example']) },
    })
  })

  it('falls back to the post’s video frame or large card when its link cannot be read, with a clean title', async () => {
    deps.fetchXPost.mockResolvedValue({
      ok: true,
      post: { text: 'Shop the drop (https://t.co/abc123).', authorName: 'Shop', photos: [], otherPictures: ['https://pbs.twimg.com/card_img/1'], outboundLinks: ['https://shop.example/gone'] },
    })
    deps.safeFetch.mockResolvedValue(html('gone', 404))
    expect(await readLink('https://x.com/shop/status/1234567890')).toMatchObject({
      ok: true,
      imageUrls: ['https://pbs.twimg.com/card_img/1'],
      facts: { title: 'Shop the drop.' },
    })
  })

  it('refuses an X post with no picture of any kind', async () => {
    deps.fetchXPost.mockResolvedValue({ ok: true, post: { text: 'Just words', authorName: 'Shop', photos: [], otherPictures: [], outboundLinks: [] } })
    expect(await readLink('https://x.com/shop/status/1234567890')).toMatchObject({ ok: false, reason: 'no_image' })
  })

  it('names the platform when a private Instagram post cannot be read', async () => {
    deps.resolveSocialPostMedia.mockResolvedValue(null)
    const read = await readLink('https://www.instagram.com/p/ABC123/')
    expect(read).toMatchObject({ ok: false, reason: 'unreadable', message: expect.stringContaining('Instagram') })
  })

  it('uses a YouTube video’s thumbnail, largest first', async () => {
    const read = await readLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(read).toMatchObject({
      ok: true,
      imageUrls: ['https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg', 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'],
      facts: { title: 'Unboxing' },
    })
  })
})

describe('ENG-843 — every Apify run a Studio link read starts is on the cost ledger', () => {
  const inserts: Array<{ table: string; row: Record<string, unknown> }> = []
  const sink = {
    service: {
      from: (table: string) => ({
        insert: async (row: Record<string, unknown>) => {
          inserts.push({ table, row })
          return { error: null }
        },
      }),
    } as never,
    // Studio is staff-only and has no client workspace.
    workspaceId: null,
    actorUserId: 'staff-1',
  }

  beforeEach(() => {
    for (const fn of Object.values(deps)) fn.mockReset()
    inserts.length = 0
    deps.hasApifyToken.mockReturnValue(true)
  })

  it('records the Amazon crawler run against no workspace, with the staff member as the actor', async () => {
    deps.runActorBounded.mockResolvedValue({ status: 'SUCCEEDED', datasetId: 'ds1', costUsd: 0.004, runId: 'ghoqSe7r7qEc5MsbK' })
    deps.listItems.mockResolvedValue({ items: [{ title: 'Jacket', highResolutionImages: ['https://m.media-amazon.com/images/I/jacket.jpg'] }] })
    const read = await readLink('https://www.amazon.com/dp/B0TEST1234', sink)
    expect(read.ok).toBe(true)
    expect(inserts).toEqual([
      {
        table: 'workspace_cost_ledger',
        row: {
          client_workspace_id: null,
          actor_user_id: 'staff-1',
          provider: 'apify',
          operation: 'studio_link_amazon',
          cost_usd: 0.004,
          external_id: 'ghoqSe7r7qEc5MsbK',
          basis: 'reported',
        },
      },
    ])
  })

  it('records an Amazon run that did not finish too: Apify bills it all the same', async () => {
    deps.runActorBounded.mockResolvedValue({ status: 'TIMED-OUT', datasetId: null, costUsd: 0.001, runId: 'r-late', indeterminate: true })
    const read = await readLink('https://www.amazon.com/dp/B0TEST1234', sink)
    expect(read).toMatchObject({ ok: false, reason: 'unfinished' })
    expect(inserts.map((i) => [i.row.operation, i.row.external_id, i.row.cost_usd])).toEqual([['studio_link_amazon', 'r-late', 0.001]])
  })

  it('records the proxied page read, even when it gets no further', async () => {
    deps.safeFetch.mockResolvedValue(html('<h1>403 Forbidden</h1>', 403))
    deps.runActorBounded.mockResolvedValue({ status: 'FAILED', datasetId: null, costUsd: 0.002, runId: 'r-proxy' })
    const read = await readLink('https://shop.example/thing', sink)
    expect(read).toMatchObject({ ok: false, reason: 'blocked' })
    expect(inserts.map((i) => [i.row.operation, i.row.external_id, i.row.cost_usd, i.row.client_workspace_id])).toEqual([
      ['studio_link_page_read', 'r-proxy', 0.002, null],
    ])
  })

  it('hands the sink to the social-post resolver, which records its own Apify run', async () => {
    deps.resolveSocialPostMedia.mockResolvedValue({ imageUrl: 'https://cdn.example/p.jpg', caption: 'A post', authorHandle: 'brand' })
    await readLink('https://www.instagram.com/p/DdUKA-hICr1/', sink)
    expect(deps.resolveSocialPostMedia).toHaveBeenCalledWith('https://www.instagram.com/p/DdUKA-hICr1/', sink)
  })

  it('without a sink nothing is written (the read itself is unchanged)', async () => {
    deps.runActorBounded.mockResolvedValue({ status: 'SUCCEEDED', datasetId: 'ds1', costUsd: 0.004, runId: 'r1' })
    deps.listItems.mockResolvedValue({ items: [{ title: 'Jacket', highResolutionImages: ['https://m.media-amazon.com/images/I/jacket.jpg'] }] })
    expect((await readLink('https://www.amazon.com/dp/B0TEST1234')).ok).toBe(true)
    expect(inserts).toEqual([])
  })
})
