import { NextRequest, NextResponse } from 'next/server'
import { loadMediaStatus } from '@/lib/media-library/load-status'

/** GET ?keys=image:<id>,voice:<id> · the Library's live check for generating images and voiceovers (ENG-1307). */
export async function GET(request: NextRequest) {
  const result = await loadMediaStatus(request.nextUrl.searchParams.get('keys'))
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
  return NextResponse.json({ items: result.items }, { headers: { 'Cache-Control': 'private, no-store' } })
}
