// ENG-2298: Markdown content negotiation for agents.
// - src/middleware.ts calls agentMarkdownRewrite before auth. An agent's request for a page with a Markdown
//   version, or for a path that cannot exist, is rewritten to /agent-markdown (same URL in the address bar).
// - src/app/agent-markdown/route.ts answers it with agentMarkdownResponse: the page's Markdown, or a
//   Markdown 404 that keeps the 404 status.
// - Everything else, and every browser request, carries on to the HTML page untouched.
// The answer comes from a route, not from middleware, because Vercel drops Content-Type from a middleware
// response to HEAD (stg, 23 Nov). Route responses keep it.
import { NextResponse, type NextRequest } from 'next/server'
import { prefersMarkdown } from './accept'
import { isMissingPath } from './known-paths'
import { hasMarkdownVersion, notFoundMarkdown, pageMarkdown } from './page-markdown'

export const AGENT_MARKDOWN_ROUTE = '/agent-markdown'
export const AGENT_MARKDOWN_PATH_PARAM = 'path'

const MARKDOWN_HEADERS = {
  'Content-Type': 'text/markdown; charset=utf-8',
  Vary: 'Accept',
  'X-Robots-Tag': 'noindex',
}

/** The rewrite for an agent asking for Markdown, or null to let the request through to the page. */
export function agentMarkdownRewrite(request: NextRequest): NextResponse | null {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null
  if (!prefersMarkdown(request.headers.get('accept'))) return null
  const { pathname } = request.nextUrl
  if (pathname === AGENT_MARKDOWN_ROUTE) return null
  if (!hasMarkdownVersion(pathname) && !isMissingPath(pathname)) return null
  const url = request.nextUrl.clone()
  url.pathname = AGENT_MARKDOWN_ROUTE
  url.search = ''
  url.searchParams.set(AGENT_MARKDOWN_PATH_PARAM, pathname)
  return NextResponse.rewrite(url)
}

/** The Markdown for a path: its page (200), or a 404 when it has none or the page is switched off. */
export function agentMarkdownResponse(pathname: string, origin: string): Response {
  const page = pageMarkdown(pathname, origin)
  if (page !== null) {
    return new Response(page, { status: 200, headers: { ...MARKDOWN_HEADERS, 'Cache-Control': 'public, max-age=300' } })
  }
  return new Response(notFoundMarkdown(pathname, origin), {
    status: 404,
    headers: { ...MARKDOWN_HEADERS, 'Cache-Control': 'no-store' },
  })
}
