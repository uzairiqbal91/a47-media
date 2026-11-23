// ENG-2298: Markdown content negotiation for agents, run from src/middleware.ts before auth.
// - A public page with a Markdown version answers `Accept: text/markdown` with that Markdown.
// - A path that cannot exist answers it with a Markdown 404, keeping the 404 status.
// - Everything else, and every browser request, carries on to the HTML page untouched.
import { NextResponse } from 'next/server'
import { originFromHeaderList } from '@/lib/net/request-origin'
import { prefersMarkdown } from './accept'
import { isUnknownTopLevelPath } from './known-paths'
import { notFoundMarkdown, pageMarkdown } from './page-markdown'

type AgentRequest = {
  method: string
  headers: { get(name: string): string | null }
  nextUrl: { pathname: string }
}

const MARKDOWN_HEADERS = {
  'Content-Type': 'text/markdown; charset=utf-8',
  Vary: 'Accept',
  'X-Robots-Tag': 'noindex',
}

// HEAD gets the body too: the platform drops a HEAD body itself, and an empty body makes Vercel drop the
// Content-Type header, which agents check before they ask with GET.
function markdown(body: string, status: number, cacheControl: string): NextResponse {
  return new NextResponse(body, {
    status,
    headers: { ...MARKDOWN_HEADERS, 'Cache-Control': cacheControl },
  })
}

/** The Markdown response for an agent, or null to let the request through to the page. */
export function agentMarkdownResponse(request: AgentRequest): NextResponse | null {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null
  if (!prefersMarkdown(request.headers.get('accept'))) return null
  const { pathname } = request.nextUrl
  const origin = originFromHeaderList(request.headers)

  const page = pageMarkdown(pathname, origin)
  if (page !== null) return markdown(page, 200, 'public, max-age=300')

  if (isUnknownTopLevelPath(pathname)) {
    return markdown(notFoundMarkdown(pathname, origin), 404, 'no-store')
  }
  return null
}
