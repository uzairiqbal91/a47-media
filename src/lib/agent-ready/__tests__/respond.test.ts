import { afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET } from '@/app/agent-markdown/route'
import { AGENT_PATH_HEADER, agentMarkdownRewrite } from '../respond'
import { MARKDOWN_PATHS } from '../page-markdown'

const BROWSER = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8'

function req(path: string, accept: string | null, method = 'GET', host = 'a47media.com') {
  const headers: Record<string, string> = { host, 'x-forwarded-proto': 'https' }
  if (accept) headers.accept = accept
  return new NextRequest(`https://${host}${path}`, { headers, method })
}

/** What an agent gets: the middleware's rewrite, then the /agent-markdown route with the headers it set. */
function agentGet(path: string, accept = 'text/markdown', method = 'GET', host = 'a47media.com') {
  const rewrite = agentMarkdownRewrite(req(path, accept, method, host))
  if (!rewrite) return null
  const target = rewrite.headers.get('x-middleware-rewrite')!
  const asked = rewrite.headers.get(`x-middleware-request-${AGENT_PATH_HEADER}`)!
  return GET(new NextRequest(target, { headers: { host, accept, 'x-forwarded-proto': 'https', [AGENT_PATH_HEADER]: asked }, method }))
}

afterEach(() => vi.unstubAllEnvs())

describe('agentMarkdownRewrite (ENG-2298)', () => {
  it('rewrites an agent to /agent-markdown, naming the path it asked for in a request header', () => {
    const rewrite = agentMarkdownRewrite(req('/about-us?path=/pricing', 'text/markdown'))!
    const target = new URL(rewrite.headers.get('x-middleware-rewrite')!)
    expect(target.pathname).toBe('/agent-markdown')
    expect(target.search).toBe('')
    expect(rewrite.headers.get(`x-middleware-request-${AGENT_PATH_HEADER}`)).toBe('/about-us')
  })

  it('leaves browsers, wildcards and other methods on the HTML page', () => {
    expect(agentMarkdownRewrite(req('/', BROWSER))).toBeNull()
    expect(agentMarkdownRewrite(req('/', 'text/html'))).toBeNull()
    expect(agentMarkdownRewrite(req('/', '*/*'))).toBeNull()
    expect(agentMarkdownRewrite(req('/', null))).toBeNull()
    expect(agentMarkdownRewrite(req('/', 'text/markdown', 'POST'))).toBeNull()
    expect(agentMarkdownRewrite(req('/some-missing-page', BROWSER))).toBeNull()
  })

  it('lets real pages without a Markdown version, and open sections, through', () => {
    for (const path of ['/contact', '/dashboard', '/api/mcp', '/w/1/today', '/mcp/launch-film.mp4', '/agent-markdown']) {
      expect(agentMarkdownRewrite(req(path, 'text/markdown')), path).toBeNull()
    }
  })

  it('rewrites HEAD too, so its headers come from the route (stg, 23 Nov: middleware HEAD lost Content-Type)', () => {
    expect(agentMarkdownRewrite(req('/', 'text/markdown', 'HEAD'))).not.toBeNull()
  })
})

describe('/agent-markdown answers', () => {
  it('the homepage in Markdown with Vary: Accept', async () => {
    const res = (await agentGet('/'))!
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8')
    expect(res.headers.get('vary')).toBe('Accept')
    const body = await res.text()
    expect(body.startsWith('# A47 Media\n')).toBe(true)
    expect(body).toContain('## When to use A47')
    expect(body).toContain('https://a47media.com/developers')
  })

  it('every Markdown page with a body that starts with an H1', async () => {
    for (const path of MARKDOWN_PATHS) {
      const res = (await agentGet(path))!
      expect(res.status, path).toBe(200)
      expect((await res.text()).trimStart().startsWith('# '), path).toBe(true)
    }
  })

  it('a missing path, top-level or deeper, with a 404 and a Markdown body that links onward', async () => {
    for (const path of ['/__ora-404-probe-buzagkjb', '/about-us/x', '/pricing/old-plans']) {
      const res = (await agentGet(path))!
      expect(res.status, path).toBe(404)
      expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8')
      expect(res.headers.get('vary')).toBe('Accept')
      const body = await res.text()
      expect(body).toContain('# Page not found (404)')
      expect(body).toContain(`\`${path}\``)
      expect(body).toContain('https://a47media.com/sitemap.xml')
      expect(body).toContain('https://a47media.com/llms.txt')
    }
  })

  it('does not let the echoed path break out of its code span', async () => {
    const body = await (await agentGet('/nope%60%0A%23%20injected'))!.text()
    expect(body).not.toContain('\n# injected')
    expect(body).not.toMatch(/`[^`\n]*`[^`\n]*`/)
  })

  it('/pricing as a Markdown 404 while the pricing page is switched off', async () => {
    vi.stubEnv('PRICING_PAGE_ENABLED', 'false')
    const res = (await agentGet('/pricing'))!
    expect(res.status).toBe(404)
    expect(await res.text()).toContain('# Page not found (404)')
  })

  it('a query on the original request cannot pick another page', async () => {
    const body = await (await agentGet('/about-us?path=/pricing'))!.text()
    expect(body.startsWith('# About A47 Media')).toBe(true)
  })

  it('a direct visit with no path as a 404', async () => {
    const res = GET(new NextRequest('https://a47media.com/agent-markdown', { headers: { host: 'a47media.com' } }))
    expect(res.status).toBe(404)
  })

  it('with links to the host it was asked on, so staging stays on staging', async () => {
    const body = await (await agentGet('/', 'text/markdown', 'GET', 'stg.a47media.com'))!.text()
    expect(body).toContain('https://stg.a47media.com/api/mcp')
    expect(body).not.toContain('https://a47media.com/api/mcp')
  })
})
