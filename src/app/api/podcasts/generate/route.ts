import { NextResponse } from 'next/server'

/**
 * ENG-1140: closed. This route made a full podcast (script + voice) for 0 credits; its page
 * already redirects to Mission Control and nothing calls it.
 */
export function POST() {
  return NextResponse.json(
    { error: 'This endpoint has been removed. Make audio from Mission Control instead.' },
    { status: 410 },
  )
}
