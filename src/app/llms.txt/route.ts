import { NextResponse } from 'next/server'
import { llmsTxt } from '@/lib/mcp/connect'
import { getRequestHost } from '@/lib/net/request-host'

function originFrom(request: Request): string {
  const host = getRequestHost(request.headers)
  if (!host) return 'https://a47media.com'
  const forwarded = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim()
  const local = host.startsWith('localhost') || host.startsWith('127.0.0.1')
  const proto = forwarded || (local ? 'http' : 'https')
  return `${proto}://${host}`
}

/** Public connect notes for people and for coding agents. No API key. */
export function GET(request: Request) {
  return new NextResponse(llmsTxt(originFrom(request)), {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      Vary: 'Host',
    },
  })
}
