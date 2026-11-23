import type { NextRequest } from 'next/server'
import { AGENT_PATH_HEADER, agentMarkdownResponse } from '@/lib/agent-ready/respond'
import { requestOrigin } from '@/lib/net/request-origin'

// ENG-2298: middleware rewrites an agent's `Accept: text/markdown` request here and names the path it asked for
// in AGENT_PATH_HEADER (src/lib/agent-ready/respond.ts). HEAD is answered from GET by Next.js, with the same
// headers. Called directly, without that header from the middleware, it is a 404.
export const dynamic = 'force-dynamic'

export function GET(request: NextRequest) {
  const path = request.headers.get(AGENT_PATH_HEADER)
  const pathname = path?.startsWith('/') ? path : request.nextUrl.pathname
  return agentMarkdownResponse(pathname, requestOrigin(request))
}
