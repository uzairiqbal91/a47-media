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
  return {
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'text/html' }),
    arrayBuffer: async () => {
      const b = Buffer.from(body)
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
    },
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

  it('normalises #FFF and #ffffff to one colour', async () => {
    safeFetchMock.mockResolvedValueOnce(
      html(`<style>.a { color: #F00; } .b { color: #ff0000; }</style>`),
    )

    const brand = await extractWebsiteBrand(PAGE)

    expect(brand.colors.filter((c) => c === '#ff0000')).toHaveLength(1)
  })

  it('does not mistake a generic family for a typeface', async () => {
    safeFetchMock.mockResolvedValueOnce(
      html(`<style>body { font-family: -apple-system, "Helvetica Neue", sans-serif; }</style>`),
    )

    const brand = await extractWebsiteBrand(PAGE)

    expect(brand.fonts).toContain('Helvetica Neue')
    expect(brand.fonts).not.toContain('sans-serif')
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

  it('truncates an oversized page instead of OOMing on it', async () => {
    const huge = `<style>.a{color:#abcdef}</style>` + 'x'.repeat(5 * 1024 * 1024)
    safeFetchMock.mockResolvedValueOnce(html(huge))

    const brand = await extractWebsiteBrand(PAGE)

    expect(brand.colors).toContain('#abcdef')
  })
})
