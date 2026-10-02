import { NextRequest, NextResponse } from 'next/server'
import { loadMediaLibraryPage } from '@/lib/media-library/load-page'

export async function GET(request: NextRequest) {
  const result = await loadMediaLibraryPage(request.nextUrl.searchParams)
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
  return NextResponse.json({
    items: result.items,
    nextCursor: result.nextCursor,
  }, { headers: { 'Cache-Control': 'private, no-store' } })
}
