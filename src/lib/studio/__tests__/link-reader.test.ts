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

vi.mock('@/lib/net/safe-fetch', () => ({ safeFetch: deps.safeFetch }))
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
  runActorBounded: deps.runActorBounded,
  apifyClient: () => ({ dataset: () => ({ listItems: deps.listItems }) }),
}))

import { extractLinks } from '../links'
import { parseProductJsonLd, readLink } from '../link-reader'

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
    })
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

  it.each([
    ['a missing page', html('gone', 404), 'not_found'],
    ['a refusal', html('no', 403), 'blocked'],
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
    expect(read).toMatchObject({ ok: false, reason: 'unfinished', message: expect.stringContaining('Amazon didn’t finish') })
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
    deps.fetchXPost.mockResolvedValue({ ok: true, post: { text: '', authorName: 'Shop', photos: ['https://pbs.twimg.com/media/a.jpg'] } })
    expect(await readLink('https://x.com/shop/status/1234567890')).toMatchObject({ ok: true, imageUrls: ['https://pbs.twimg.com/media/a.jpg'] })
    expect(deps.fetchXPost).toHaveBeenCalledWith('https://x.com/shop/status/1234567890', { allowMediaOnly: true })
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
