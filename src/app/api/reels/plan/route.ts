import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { REEL_FORMATS, type ReelFormat } from '@/lib/ai/reel/reel-models'
import { planReelScript } from '@/lib/ai/reel/plan-reel'

// Idea expansion runs one Claude call (+ an optional page fetch) — give it room.
export const maxDuration = 120

const MAX_INPUT_CHARS = 5000

const bodySchema = z.object({
  ideaOrScript: z.string().trim().min(1, 'Describe your ad or paste a script').max(MAX_INPUT_CHARS),
  productLink: z.string().trim().url('Enter a valid product URL').optional(),
  reelFormat: z.enum(REEL_FORMATS as unknown as [string, ...string[]]),
})

// POST /api/reels/plan — expand an idea into a reviewable ad script (no credits spent).
export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = bodySchema.safeParse(raw)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
  }
  const body = parsed.data

  try {
    const result = await planReelScript({
      ideaOrScript: body.ideaOrScript,
      productLink: body.productLink,
      reelFormat: body.reelFormat as ReelFormat,
    })
    return NextResponse.json(result)
  } catch (err) {
    console.error('[reels/plan] failed:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Could not plan the script' }, { status: 500 })
  }
}
