import { NextResponse } from 'next/server'
import { requireStudioStaff } from '@/lib/studio/auth'

export const maxDuration = 30

/** Real-person verification is closed. Portraits go through the virtual portrait library. */
export async function POST() {
  const { actor, error } = await requireStudioStaff()
  if (!actor) return error
  return NextResponse.json(
    { error: 'Real-person verification is closed. Add a virtual portrait instead.' },
    { status: 403 },
  )
}
