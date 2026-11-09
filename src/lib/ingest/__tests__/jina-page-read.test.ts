/** ENG-1131 — Jina Reader, the free last try. */
import { afterEach, describe, expect, it, vi } from 'vitest'

import { readPageThroughJina } from '../jina-page-read'

const URL_ = 'https://www.bharian.com.my/berita/nasional/2026/10/1/x'

function jinaAnswers(body: unknown, status = 200) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })))
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('readPageThroughJina', () => {
  it('returns the page HTML when the site answered 200', async () => {
    jinaAnswers({ code: 200, data: { url: URL_, html: '<html><body>Article</body></html>', httpStatus: 200, metadata: { 'og:url': URL_ } } })
    expect(await readPageThroughJina(URL_)).toEqual({ kind: 'page', html: '<html><body>Article</body></html>', finalUrl: URL_ })
    const [called, init] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(called).toBe(`https://r.jina.ai/${URL_}`)
    expect((init as RequestInit).headers).toMatchObject({ 'X-Return-Format': 'html' })
  })

  it('a Cloudflare challenge (the site answered 403) is a refusal', async () => {
    jinaAnswers({ data: { url: URL_, html: '<title>Just a moment...</title>', httpStatus: 403 } })
    expect(await readPageThroughJina(URL_)).toEqual({ kind: 'refused', httpStatus: 403 })
  })

  it('a gone page is not_found; the free tier\'s limit or an outage is a refusal, never a throw', async () => {
    jinaAnswers({ data: { url: URL_, html: '', httpStatus: 404 } })
    expect(await readPageThroughJina(URL_)).toEqual({ kind: 'not_found' })
    jinaAnswers({ message: 'rate limited' }, 429)
    expect(await readPageThroughJina(URL_)).toEqual({ kind: 'refused', httpStatus: null })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down') }))
    expect(await readPageThroughJina(URL_)).toEqual({ kind: 'refused', httpStatus: null })
  })
})

describe('ENG-1131 review — where Jina actually landed', () => {
  it('reports the page\'s own og:url, not the echoed request (a redirect off-site stays visible)', async () => {
    jinaAnswers({ data: { url: 'https://aka.ms/vscode', html: '<html><body>Article</body></html>', httpStatus: 200, metadata: { 'og:url': 'https://code.visualstudio.com/' } } })
    expect(await readPageThroughJina('https://aka.ms/vscode')).toMatchObject({ kind: 'page', finalUrl: 'https://code.visualstudio.com/' })
  })

  it('refuses a landing on a private address and does not request it', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await readPageThroughJina('http://127.0.0.1/latest')).toEqual({ kind: 'refused', httpStatus: null })
    expect(await readPageThroughJina('http://169.254.169.254/latest/meta-data')).toEqual({ kind: 'refused', httpStatus: null })
    expect(fetchMock).not.toHaveBeenCalled()
    jinaAnswers({
      data: {
        url: URL_,
        html: '<html><body>Article</body></html>',
        httpStatus: 200,
        metadata: { 'og:url': 'http://169.254.169.254/latest' },
      },
    })
    expect(await readPageThroughJina(URL_)).toEqual({ kind: 'refused', httpStatus: 200 })
  })

  it('falls back to the canonical link, and refuses a page that names no address of its own', async () => {
    jinaAnswers({ data: { url: URL_, html: `<html><head><link rel="canonical" href="${URL_}"></head><body>A</body></html>`, httpStatus: 200 } })
    expect(await readPageThroughJina(URL_)).toMatchObject({ kind: 'page', finalUrl: URL_ })
    jinaAnswers({ data: { url: URL_, html: '<html><body>A</body></html>', httpStatus: 200 } })
    expect(await readPageThroughJina(URL_)).toEqual({ kind: 'refused', httpStatus: 200 })
  })
})
