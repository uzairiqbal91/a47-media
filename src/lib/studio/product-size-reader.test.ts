import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), vision: vi.fn() }))

vi.mock('@/lib/net/safe-fetch', async () => {
  const actual = await vi.importActual<typeof import('@/lib/net/safe-fetch')>('@/lib/net/safe-fetch')
  return { ...actual, safeFetch: mocks.fetch }
})
vi.mock('@/lib/ai/openrouter', () => ({ callOpenRouterVision: mocks.vision }))

import { withoutCredentials } from '@/lib/studio/product-size'
import { fetchPageHtml, pageText, productSizeFromJsonLd, readProductSize, sizePhotoCandidates } from '@/lib/studio/product-size-reader'

function htmlResponse(html: string, status = 200) {
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8' } })
}

/** Trimmed from botolhub.com GB176-30 (2026-10-09): the size is only on the "ukuran" photo. */
const BOTTLE_HTML = `
<html><body>
<h1>30ml [Clamp Type] CUBE Clear Thick Glass Perfume Bottle – GB176-30 (Black)</h1>
<img src="https://botolhub.com/wp-content/uploads/2023/10/logo-icon-1.jpg" alt="BotolHub">
<img src="/wp-content/uploads/2026/08/WhatsApp-Image-2026-08-18-at-18.21.35-800x1000.jpeg" alt="">
<img data-large_image="https://botolhub.com/wp-content/uploads/2026/08/ukuran-2.jpeg" src="https://botolhub.com/wp-content/uploads/2026/08/ukuran-2-800x1000.jpeg" alt="">
<p>RM 12.90 · In stock</p>
</body></html>`

describe('productSizeFromJsonLd', () => {
  it('reads QuantitativeValue height, width and depth', () => {
    const html = `<script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@graph': [{
        '@type': 'Product',
        name: 'Steel goal',
        height: { '@type': 'QuantitativeValue', value: 70, unitCode: 'CMT' },
        width: { '@type': 'QuantitativeValue', value: 900, unitCode: 'MMT' },
        depth: '18.9 in',
      }],
    })}</script>`
    expect(productSizeFromJsonLd(html)).toEqual({ heightCm: 70, widthCm: 90, depthCm: 48, source: 'text' })
  })

  it('ignores broken JSON-LD and numbers with no unit', () => {
    const html = '<script type="application/ld+json">{oops</script><script type="application/ld+json">{"height": 70}</script>'
    expect(productSizeFromJsonLd(html)).toBeNull()
  })
})

describe('pageText', () => {
  it('keeps spec-table cells apart and drops scripts', () => {
    const text = pageText('<script>var h = "Height 999 cm"</script><table><tr><th>Height</th><td>46&nbsp;cm</td></tr></table>')
    expect(text).not.toContain('999')
    expect(text.replace(/\s+/g, ' ').trim()).toBe('Height 46 cm')
  })
})

describe('sizePhotoCandidates', () => {
  it('keeps only photos named as size photos, as absolute full-size links', () => {
    expect(sizePhotoCandidates(BOTTLE_HTML, 'https://botolhub.com/product/gb176-30/')).toEqual([
      'https://botolhub.com/wp-content/uploads/2026/08/ukuran-2.jpeg',
    ])
  })

  it('reads alt text too', () => {
    const html = '<img src="/img/123.jpg" alt="Size guide">'
    expect(sizePhotoCandidates(html, 'https://shop.example/p')).toEqual(['https://shop.example/img/123.jpg'])
  })

  it('drops a size photo on a private or internal address, and strips credentials', () => {
    const html = [
      '<img src="http://127.0.0.1/size.jpg" alt="size">',
      '<img src="http://169.254.169.254/latest/meta-data" alt="dimension guide">',
      '<img src="https://user:secret@cdn.example/ukuran.jpg" alt="ukuran">',
    ].join('')
    expect(sizePhotoCandidates(html, 'https://shop.example/p')).toEqual(['https://cdn.example/ukuran.jpg'])
  })
})

describe('withoutCredentials', () => {
  it('leaves a normal link unchanged and drops a user and password', () => {
    expect(withoutCredentials('https://shop.example/soap')).toBe('https://shop.example/soap')
    expect(withoutCredentials('https://user:secret@shop.example/soap')).toBe('https://shop.example/soap')
  })
})

describe('readProductSize', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('reads the page text and never pays for a photo read when the text has the size', async () => {
    mocks.fetch.mockResolvedValue(htmlResponse('<p>Specifications: Size: Small; Dimensions: W90 x D48 x H70 cm</p>'))
    await expect(readProductSize('https://shop.example/goal')).resolves.toEqual({
      heightCm: 70,
      widthCm: 90,
      depthCm: 48,
      source: 'text',
    })
    expect(mocks.vision).not.toHaveBeenCalled()
    expect(mocks.fetch).toHaveBeenCalledWith(
      'https://shop.example/goal',
      expect.anything(),
      expect.objectContaining({ connectTimeIpCheck: true }),
    )
  })

  it('does not fetch a private address', async () => {
    await expect(fetchPageHtml('http://127.0.0.1/latest/meta-data')).resolves.toBeNull()
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it('reads a size photo when the text has nothing (BotolHub)', async () => {
    mocks.fetch.mockResolvedValue(htmlResponse(BOTTLE_HTML))
    mocks.vision.mockResolvedValue('```json\n{"heightCm": 7.3, "widthCm": 4.4, "depthCm": 4.5}\n```')
    await expect(readProductSize('https://botolhub.com/product/gb176-30/')).resolves.toEqual({
      heightCm: 7.3,
      widthCm: 4.4,
      depthCm: 4.5,
      source: 'photo',
    })
    expect(mocks.vision).toHaveBeenCalledWith(
      expect.any(String),
      [{ url: 'https://botolhub.com/wp-content/uploads/2026/08/ukuran-2.jpeg', label: 'Photo 1:' }],
      expect.any(String),
      expect.objectContaining({ tag: 'ugc.product_size' }),
    )
  })

  it('falls back to the brief excerpt when the shop refuses this fetch (Under Armour 418)', async () => {
    mocks.fetch.mockResolvedValue(htmlResponse('I am a teapot', 418))
    await expect(
      readProductSize('https://www.underarmour.com.my/en-my/p/x/1384462.html', 'UA Triumph Campus Backpack. Dimensions: 18.3 in H x 11.4 in W x 6.9 in L. 23 L'),
    ).resolves.toEqual({ heightCm: 46.5, widthCm: 29, depthCm: 17.5, source: 'text' })
  })

  it('returns null, never throws, when nothing has a size', async () => {
    mocks.fetch.mockRejectedValue(new Error('network down'))
    await expect(readProductSize('https://shop.example/x', 'A lovely soap.')).resolves.toBeNull()
    mocks.fetch.mockResolvedValue(htmlResponse(BOTTLE_HTML))
    mocks.vision.mockRejectedValue(new Error('model down'))
    await expect(readProductSize('https://botolhub.com/product/gb176-30/')).resolves.toBeNull()
  })
})
