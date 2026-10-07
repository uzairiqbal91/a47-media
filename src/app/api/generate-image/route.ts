import { NextResponse } from 'next/server'

/**
 * ENG-1140: closed. This route made free Seedream 2K images with only an in-memory daily
 * limit and had no callers. AI Images (`/api/v1/ai-images`) is the charged path.
 */
export function POST() {
  return NextResponse.json(
    { error: 'This endpoint has been removed. Use AI Images instead.' },
    { status: 410 },
  )
}
