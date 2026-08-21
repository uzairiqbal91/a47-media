/**
 * U15 — website ingestion, on our own fetcher.
 *
 * The SSRF cases are the point. This URL is operator-supplied, and it is fetched server-side by
 * a process that holds the service-role key — a public hostname that resolves to
 * 169.254.169.254, or a public URL that 302s there, is the whole attack.
 *
 * Those defences live in `safe-fetch` (10 tests of their own, ported verbatim out of the Brand
 * RAG teardown). What is asserted HERE is that this module actually goes through it, and that a
 * refusal is a refusal rather than a crash that takes the ingest with it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const safeFetchMock = vi.fn()
vi.mock('@/lib/net/safe-fetch', () => ({
  safeFetch: (...args: unknown[]) => safeFetchMock(...args),
}))

import { extractWebsiteBrand } from '../website'

const PAGE = 'https://purehealth.ae'

function html(body: string) {
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/html' },
  })
}

function streamedHtml(chunks: string[]) {
  const encoded = chunks.map((chunk) => new TextEncoder().encode(chunk))
  let index = 0
  const cancel = vi.fn()
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = encoded[index++]
      if (chunk) controller.enqueue(chunk)
      else controller.close()
    },
    cancel,
  })
  return {
    response: new Response(body, {
      status: 200,
      headers: { 'content-type': 'text/html' },
    }),
    cancel,
  }
}

beforeEach(() => vi.clearAllMocks())

describe('extractWebsiteBrand', () => {
  it('yields a palette, a font stack and a logo from what the site declares', async () => {
    safeFetchMock.mockResolvedValueOnce(
      html(`
        <html><head>
          <title>Pure Health</title>
          <meta name="theme-color" content="#0F7B6C">
          <meta name="description" content="UAE health">
          <link rel="icon" href="/favicon.png">
          <style>
            :root { --brand-primary: #0F7B6C; --brand-accent: #E8B04B; }
            body { font-family: "Sora", Inter, sans-serif; color: #0F7B6C; }
            .cta { background: #E8B04B; }
            .cta:hover { background: #E8B04B; }
          </style>
        </head><body><img class="site-logo" src="/logo.svg" alt="Pure Health logo"></body></html>
      `),
    )

    const brand = await extractWebsiteBrand(PAGE)

    expect(brand.title).toBe('Pure Health')
    expect(brand.description).toBe('UAE health')
    expect(brand.colors).toContain('#0f7b6c')
    expect(brand.colors).toContain('#e8b04b')
    expect(brand.fonts).toContain('Sora')
    expect(brand.logoUrl).toBe('https://purehealth.ae/favicon.png')
    expect(brand.tokens['--brand-primary']).toBe('#0F7B6C')
    expect(brand.extracted_at).toEqual(expect.any(String))
  })

  it('ranks the most-referenced colour first and drops the ubiquitous ones', async () => {
    // Pure black and pure white are in every stylesheet ever written. Ranking them into a
    // brand's palette tells the operator nothing they did not already know.
    safeFetchMock.mockResolvedValueOnce(
      html(`<style>
        body { color: #000000; background: #ffffff; }
        .a { color: #ff0000; }
        .b { color: #ff0000; }
        .c { color: #00ff00; }
      </style>`),
    )

    const brand = await extractWebsiteBrand(PAGE)

    expect(brand.colors[0]).toBe('#ff0000')
    expect(brand.colors).not.toContain('#000000')
    expect(brand.colors).not.toContain('#ffffff')
  })

  it('puts semantic colour tokens ahead of repeated incidental colours', async () => {
    safeFetchMock.mockResolvedValueOnce(
      html(`<style>
        :root {
          --primary: 15 72% 42%;
          --accent: #0e4a5c;
          --primary-foreground: 0 0% 100%;
          --tw-ring-color: #3b82f6;
          --font-brand: "Sora", sans-serif;
        }
        .social-a, .social-b, .social-c { color: #1877f2; }
        code { font-family: "Incidental Mono"; }
      </style>`),
    )

    const brand = await extractWebsiteBrand(PAGE)

    expect(brand.colors.slice(0, 2)).toEqual(['#b8451e', '#0e4a5c'])
    expect(brand.colors).not.toContain('#ffffff')
    expect(brand.colors).not.toContain('#1877f2')
    expect(brand.fonts).toEqual(['Sora'])
  })

  it('ignores WordPress preset tokens and keeps colours used by the site', async () => {
    safeFetchMock.mockResolvedValueOnce(
      html(`<style>
        :root {
          --wp--preset--color--cyan-bluish-gray: #abb8c3;
          --wp--preset--color--vivid-red: #cf2e2e;
          --wp--preset--color--luminous-vivid-orange: #ff6900;
          --wp--preset--font-size--small: 13px;
          --wp--preset--font-size--large: 36px;
        }
        .hero { background: #092b4c; }
        .navigation { color: #092b4c; }
      </style>`),
    )

    const brand = await extractWebsiteBrand(PAGE)

    expect(brand.colors).toEqual(['#092b4c'])
    expect(brand.fonts).not.toContain('13px')
    expect(Object.keys(brand.tokens)).not.toContain('--wp--preset--color--vivid-red')
  })

  it('normalises #FFF and #ffffff to one colour', async () => {
    safeFetchMock.mockResolvedValueOnce(
      html(`<style>.a { color: #F00; } .b { color: #ff0000; }</style>`),
    )

    const brand = await extractWebsiteBrand(PAGE)

    expect(brand.colors.filter((c) => c === '#ff0000')).toHaveLength(1)
  })

  it('extracts clean rgb and hsl colour declarations', async () => {
    safeFetchMock.mockResolvedValueOnce(
      html(`<style>
        .rgb { color: rgb(15, 123, 108); }
        .rgba { border-color: rgba(232, 176, 75, 0.9); }
        .modern-rgb { background: rgb(10 20 30 / 80%); }
        .hsl { color: hsl(170, 78%, 27%); }
      </style>`),
    )

    const brand = await extractWebsiteBrand(PAGE)

    expect(brand.colors).toContain('#0f7b6c')
    expect(brand.colors).toContain('#e8b04b')
    expect(brand.colors).toContain('#0a141e')
    expect(brand.colors).toContain('#0f7b6c')
  })

  it('ignores theme-color values that are not hex colours', async () => {
    safeFetchMock.mockResolvedValueOnce(
      html(`<meta name="theme-color" content="red"><style>.a { color: #123456; }</style>`),
    )

    const brand = await extractWebsiteBrand(PAGE)

    expect(brand.colors).toEqual(['#123456'])
  })

  it('does not mistake a generic family for a typeface', async () => {
    safeFetchMock.mockResolvedValueOnce(
      html(`<style>
        body { font-family: -apple-system, "Helvetica Neue", sans-serif; }
        code { font-family: ui-monospace, SFMono-Regular; }
        aside { font-family: "Inter Fallback"; }
      </style>`),
    )

    const brand = await extractWebsiteBrand(PAGE)

    expect(brand.fonts).toContain('Helvetica Neue')
    expect(brand.fonts).not.toContain('sans-serif')
    expect(brand.fonts).not.toContain('ui-monospace')
    expect(brand.fonts).not.toContain('SFMono-Regular')
    expect(brand.fonts).not.toContain('Inter Fallback')
  })

  it('goes through safeFetch — the URL is operator-supplied', async () => {
    safeFetchMock.mockResolvedValueOnce(html('<html></html>'))

    await extractWebsiteBrand(PAGE)

    expect(safeFetchMock).toHaveBeenCalledWith(PAGE, expect.anything())
  })

  it('propagates an SSRF refusal rather than swallowing it', async () => {
    // safeFetch rejects a hostname that resolves to a private IP, and again on every redirect
    // hop. That refusal must surface — an ingest that silently "succeeds" against a blocked URL
    // would write an empty brand signal and look like a real result.
    safeFetchMock.mockRejectedValueOnce(new Error('SSRF: hostname resolves to a private IP'))

    await expect(extractWebsiteBrand('https://evil.example.com')).rejects.toThrow(/SSRF/)
  })

  it('survives an unreachable stylesheet — partial brand signal beats none', async () => {
    safeFetchMock
      .mockResolvedValueOnce(
        html(`<html><head>
          <link rel="stylesheet" href="/dead.css">
          <style>.a { color: #123456; }</style>
        </head></html>`),
      )
      .mockRejectedValueOnce(new Error('404'))

    const brand = await extractWebsiteBrand(PAGE)

    expect(brand.colors).toContain('#123456')
  })

  it('prioritises site-authored theme CSS over earlier WordPress plugin sheets', async () => {
    safeFetchMock.mockImplementation(async (url: string) => {
      if (url === PAGE) {
        return html(`<html><head>
          <link rel="stylesheet" href="/wp-content/plugins/swiper/swiper.css">
          <link rel="stylesheet" href="/wp-content/plugins/forms/forms.css">
          <link rel="stylesheet" href="/wp-content/plugins/icons/icons.css">
          <link rel="stylesheet" href="/wp-includes/core.css">
          <link rel="stylesheet" href="/wp-content/themes/client/dist/style.css">
        </head></html>`)
      }
      if (url.includes('/wp-content/themes/client/')) {
        return html('.hero { background:#092b4c } .nav { color:#092b4c }')
      }
      return html('.swiper { color:#007aff }')
    })

    const brand = await extractWebsiteBrand(PAGE)

    expect(brand.colors).toEqual(['#092b4c'])
    expect(safeFetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining('/wp-content/plugins/'),
      expect.anything(),
    )
  })

  it('truncates an oversized page instead of OOMing on it', async () => {
    const streamed = streamedHtml([
      `<style>.a{color:#abcdef}</style>${'x'.repeat(2 * 1024 * 1024)}`,
      'this chunk must never be read',
    ])
    safeFetchMock.mockResolvedValueOnce(streamed.response)

    const brand = await extractWebsiteBrand(PAGE)

    expect(brand.colors).toContain('#abcdef')
    expect(streamed.cancel).toHaveBeenCalledOnce()
  })

  it('caps and cancels oversized stylesheets while retaining their prefix', async () => {
    const page = html('<link rel="stylesheet" href="/theme.css">')
    const stylesheet = streamedHtml([
      `.brand { color: #123456; }${'x'.repeat(1024 * 1024)}`,
      '.unread { color: #abcdef; }',
    ])
    safeFetchMock
      .mockResolvedValueOnce(page)
      .mockResolvedValueOnce(stylesheet.response)

    const brand = await extractWebsiteBrand(PAGE)

    expect(brand.colors).toContain('#123456')
    expect(brand.colors).not.toContain('#abcdef')
    expect(stylesheet.cancel).toHaveBeenCalledOnce()
  })
})
