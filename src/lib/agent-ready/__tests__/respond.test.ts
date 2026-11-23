import { afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { addAcceptVary, agentMarkdownResponse } from '../respond'
import { MARKDOWN_PATHS } from '../page-markdown'

function req(path: string, accept: string | null, method = 'GET') {
  const headers: Record<string, string> = { host: 'a47media.com', 'x-forwarded-proto': 'https' }
  if (accept) headers.accept = accept
  return new NextRequest(`https://a47media.com${path}`, { headers, method })
}

const BROWSER = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8'

afterEach(() => vi.unstubAllEnvs())

describe('agentMarkdownResponse (ENG-2298)', () => {
  it('answers the homepage in Markdown with Vary: Accept', async () => {
    const res = agentMarkdownResponse(req('/', 'text/markdown'))!
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8')
    expect(res.headers.get('vary')).toBe('Accept')
    const body = await res.text()
    expect(body.startsWith('# A47 Media\n')).toBe(true)
    expect(body).toContain('## When to use A47')
    expect(body).toContain('https://a47media.com/developers')
  })

  it('answers every Markdown page with a non-empty body that starts with an H1', async () => {
    for (const path of MARKDOWN_PATHS) {
      const res = agentMarkdownResponse(req(path, 'text/markdown'))!
      expect(res.status, path).toBe(200)
      expect((await res.text()).trimStart().startsWith('# '), path).toBe(true)
    }
  })

  it('leaves browsers, wildcards and other methods on the HTML page', () => {
    expect(agentMarkdownResponse(req('/', BROWSER))).toBeNull()
    expect(agentMarkdownResponse(req('/', 'text/html'))).toBeNull()
    expect(agentMarkdownResponse(req('/', '*/*'))).toBeNull()
    expect(agentMarkdownResponse(req('/', null))).toBeNull()
    expect(agentMarkdownResponse(req('/', 'text/markdown', 'POST'))).toBeNull()
  })

  it('answers HEAD with the headers and no body', async () => {
    const res = agentMarkdownResponse(req('/', 'text/markdown', 'HEAD'))!
    expect(res.headers.get('content-type')).toContain('text/markdown')
    expect(await res.text()).toBe('')
  })

  it('keeps the 404 status and explains it in Markdown, with links onward', async () => {
    const res = agentMarkdownResponse(req('/__ora-404-probe-buzagkjb', 'text/markdown'))!
    expect(res.status).toBe(404)
    expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8')
    expect(res.headers.get('vary')).toBe('Accept')
    const body = await res.text()
    expect(body).toContain('# Page not found (404)')
    expect(body).toContain('https://a47media.com/sitemap.xml')
    expect(body).toContain('https://a47media.com/llms.txt')
    expect(body.length).toBeGreaterThan(20)
  })

  it('does not let the echoed path break out of its code span', async () => {
    const body = await agentMarkdownResponse(req('/nope%60%0A%23%20injected', 'text/markdown'))!.text()
    expect(body).not.toContain('\n# injected')
    expect(body).not.toMatch(/`[^`\n]*`[^`\n]*`/)
  })

  it('lets a real page without a Markdown version through, even for agents', () => {
    expect(agentMarkdownResponse(req('/contact', 'text/markdown'))).toBeNull()
    expect(agentMarkdownResponse(req('/dashboard', 'text/markdown'))).toBeNull()
    expect(agentMarkdownResponse(req('/api/mcp', 'text/markdown'))).toBeNull()
  })

  it('treats /pricing as missing while the pricing page is switched off', () => {
    vi.stubEnv('PRICING_PAGE_ENABLED', 'false')
    // /pricing is a known route, so it falls through to the page's own 404, never Markdown pricing.
    expect(agentMarkdownResponse(req('/pricing', 'text/markdown'))).toBeNull()
  })

  it('links to the host it was asked on, so staging stays on staging', async () => {
    const r = new NextRequest('https://stg.a47media.com/', { headers: { host: 'stg.a47media.com', accept: 'text/markdown' } })
    const body = await agentMarkdownResponse(r)!.text()
    expect(body).toContain('https://stg.a47media.com/api/mcp')
    expect(body).not.toContain('https://a47media.com/api/mcp')
  })
})

describe('addAcceptVary', () => {
  it('adds Accept to Vary on pages that also answer in Markdown', () => {
    const res = NextResponse.next()
    res.headers.set('Vary', 'rsc')
    expect(addAcceptVary('/', res).headers.get('vary')).toBe('rsc, Accept')
    expect(addAcceptVary('/', res).headers.get('vary')).toBe('rsc, Accept')
  })

  it('leaves other pages alone', () => {
    const res = NextResponse.next()
    expect(addAcceptVary('/contact', res).headers.get('vary')).toBeNull()
  })
})
