/**
 * ENG-1551 — accept, edit or ignore one value from a brand book reading. A colour or font is
 * applied to the brand; tone is refused (it goes through the House Lens review).
 */
import { NextRequest, NextResponse } from 'next/server'
import { BrandBookError, decideBrandBookValue, parseBrandBookDecision } from '@/lib/brand/brand-book'
import { brandBookAccess } from '@/lib/brand/brand-book-access'

export const runtime = 'nodejs'

type Params = { params: Promise<{ workspaceId: string; readingId: string; valueId: string }> }

export async function PATCH(request: NextRequest, { params }: Params) {
  const { workspaceId, readingId, valueId } = await params
  const access = await brandBookAccess(workspaceId)
  if (!access.ok) return access.response
  const decision = parseBrandBookDecision(await request.json().catch(() => null))
  if (!decision) return NextResponse.json({ error: 'action must be accept, edit or ignore' }, { status: 400 })
  try {
    const value = await decideBrandBookValue(access.client, { workspaceId, brandKitId: access.brandKitId, readingId, valueId, decision, actorUserId: access.userId })
    return NextResponse.json(value)
  } catch (error) {
    if (error instanceof BrandBookError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error('[brand-book] decision failed', { readingId, valueId, error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Could not save that decision' }, { status: 500 })
  }
}
