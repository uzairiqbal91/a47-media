import type { NextRequest } from 'next/server'
import { AGENT_MARKDOWN_PATH_PARAM, agentMarkdownResponse } from '@/lib/agent-ready/respond'
import { requestOrigin } from '@/lib/net/request-origin'

// ENG-2298: middleware rewrites an agent's `Accept: text/markdown` request here (src/lib/agent-ready/respond.ts).
// HEAD is answered from GET by Next.js, with the same headers. Called directly with no path, it is a 404.
export const dynamic = 'force-dynamic'

export function GET(request: NextRequest) {
  const path = request.nextUrl.searchParams.get(AGENT_MARKDOWN_PATH_PARAM)
  const pathname = path?.startsWith('/') ? path : request.nextUrl.pathname
  return agentMarkdownResponse(pathname, requestOrigin(request))
}
