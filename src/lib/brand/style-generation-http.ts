import { NextResponse } from 'next/server'

import { asRoundRefusal } from '@/lib/brand/style-generation-run'

export function styleRoundErrorResponse(error: unknown): Response {
  const refusal = asRoundRefusal(error)
  if (refusal) return NextResponse.json({ error: refusal.message, ...refusal.detail }, { status: refusal.status })
  console.error('[style-generations]', error)
  return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
}
