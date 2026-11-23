// ENG-2298: Markdown content negotiation for agents, run from src/middleware.ts before auth.
// - A public page with a Markdown version answers `Accept: text/markdown` with that Markdown.
// - A path that cannot exist answers it with a Markdown 404, keeping the 404 status.
// - Everything else, and every browser request, carries on to the HTML page untouched.
import { NextResponse } from 'next/server'
import { originFromHeaderList } from '@/lib/net/request-origin'
import { prefersMarkdown } from './accept'
import { isUnknownTopLevelPath } from './known-paths'
import { hasMarkdownVersion, notFoundMarkdown, pageMarkdown } from './page-markdown'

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

function markdown(body: string, status: number, method: string, cacheControl: string): NextResponse {
  return new NextResponse(method === 'HEAD' ? null : body, {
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
  if (page !== null) return markdown(page, 200, request.method, 'public, max-age=300')

  if (isUnknownTopLevelPath(pathname)) {
    return markdown(notFoundMarkdown(pathname, origin), 404, request.method, 'no-store')
  }
  return null
}

/** Pages that can answer in Markdown say so on their HTML response too, so caches keep the two apart. */
export function addAcceptVary(pathname: string, response: NextResponse): NextResponse {
  if (!hasMarkdownVersion(pathname)) return response
  const vary = response.headers.get('vary')
  const values = vary ? vary.split(',').map((value) => value.trim().toLowerCase()) : []
  if (!values.includes('accept')) response.headers.set('Vary', vary ? `${vary}, Accept` : 'Accept')
  return response
}
