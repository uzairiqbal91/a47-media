import { NextResponse } from 'next/server'
import { llmsTxt } from '@/lib/mcp/connect'
import { requestOrigin } from '@/lib/net/request-origin'

/** Public connect notes for people and for coding agents. No API key. */
export function GET(request: Request) {
  return new NextResponse(llmsTxt(requestOrigin(request)), {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      Vary: 'Host',
    },
  })
}
