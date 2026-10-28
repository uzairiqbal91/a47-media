/**
 * ENG-1551 — read a brand book from the knowledge shelf. POST starts a reading in the background
 * (202); GET returns the brand's latest. Staff only; the reading's few cents are A47's.
 */
import { after, NextRequest, NextResponse } from 'next/server'
import { BrandBookError, readLatestBrandBook, runBrandBookReading, startBrandBookReading } from '@/lib/brand/brand-book'
import { brandBookAccess } from '@/lib/brand/brand-book-access'

export const runtime = 'nodejs'
// The reading continues after the 202 inside this function's time (one model call, up to 150 s).
export const maxDuration = 300

type Params = { params: Promise<{ workspaceId: string }> }

const failure = (error: unknown, fallback: string) => {
  if (error instanceof BrandBookError) return NextResponse.json({ error: error.message }, { status: error.status })
  console.error('[brand-book]', fallback, { error: error instanceof Error ? error.message : String(error) })
  return NextResponse.json({ error: fallback }, { status: 500 })
}

export async function GET(_request: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const access = await brandBookAccess(workspaceId)
  if (!access.ok) return access.response
  try {
    return NextResponse.json(await readLatestBrandBook(access.client, { workspaceId, brandKitId: access.brandKitId }))
  } catch (error) {
    return failure(error, 'Could not read the brand book')
  }
}

export async function POST(request: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const access = await brandBookAccess(workspaceId)
  if (!access.ok) return access.response
  const body = await request.json().catch(() => null) as { knowledgeItemId?: unknown } | null
  const knowledgeItemId = typeof body?.knowledgeItemId === 'string' ? body.knowledgeItemId : null
  if (!knowledgeItemId) return NextResponse.json({ error: 'Choose a PDF from the knowledge shelf.' }, { status: 400 })
  const input = { workspaceId, brandKitId: access.brandKitId, knowledgeItemId }
  try {
    const started = await startBrandBookReading(access.client, { ...input, actorUserId: access.userId })
    if (!started) return NextResponse.json({ error: 'A brand book is already being read for this brand.' }, { status: 409 })
    after(() => runBrandBookReading(access.client, { ...input, readingId: started.readingId }))
    return NextResponse.json({ readingId: started.readingId, status: 'running' }, { status: 202 })
  } catch (error) {
    return failure(error, 'Could not start reading the brand book')
  }
}
