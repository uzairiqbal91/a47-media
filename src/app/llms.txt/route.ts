import { NextResponse } from 'next/server'
import { llmsTxt } from '@/lib/mcp/connect'
import { llmsTxtHeader } from '@/lib/agent-ready/site-guide'
import { isPricingPageEnabled } from '@/lib/site/pricing-page'
import { requestOrigin } from '@/lib/net/request-origin'

/** Public connect notes for people and for coding agents. No API key. ENG-2298: the llmstxt.org header first. */
export function GET(request: Request) {
  const origin = requestOrigin(request)
  return new NextResponse(`${llmsTxtHeader(origin, { pricing: isPricingPageEnabled() })}\n${llmsTxt(origin)}`, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      Vary: 'Host',
    },
  })
}
