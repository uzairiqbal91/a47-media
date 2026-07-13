import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { REEL_FORMATS, type ReelFormat } from '@/lib/ai/reel/reel-models'
import { planReelScript } from '@/lib/ai/reel/plan-reel'
import { isStructuredBrief, parseBriefToSpec } from '@/lib/ai/reel/parse-brief'
import { checkRateLimit } from '@/lib/api/rate-limit'

// Idea expansion / brief parse can run two Claude calls (coherence + authoring), each with the
// default 180s timeout + retry budget — 120s risked a platform 504 over the crafted error path.
export const maxDuration = 180

// Raised from 5000 to fit a pasted production brief (VO + timecodes + on-screen text
// + direction). Only the FINAL script is bound by the 900-char avatar limit, not this input.
const MAX_INPUT_CHARS = 12000

// Only the UGC formats are planned here; paper_explainer uses POST /api/reels/from-url and would
// otherwise fall through to a UGC-style ad-script prompt (semantically wrong for that format).
const PLAN_FORMATS = REEL_FORMATS.filter((f) => f !== 'paper_explainer')

const bodySchema = z.object({
  ideaOrScript: z.string().trim().min(1, 'Describe your ad or paste a script').max(MAX_INPUT_CHARS),
  productLink: z.string().trim().url('Enter a valid product URL').optional(),
  reelFormat: z.enum(PLAN_FORMATS as unknown as [string, ...string[]]),
})

// POST /api/reels/plan — expand an idea into a reviewable ad script (no credits spent).
export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Up to two uncharged Claude calls per request (issue #295) — cap per-user burst so the
  // planner can't be looped to burn provider budget. 8/min is generous for the idea→script flow.
  const rl = checkRateLimit(`reels:plan:${user.id}`, 8, 60_000)
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many requests — please wait a moment and try again.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
    )
  }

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
  const reelFormat = body.reelFormat as ReelFormat

  // A pasted PRODUCTION BRIEF (VO + timecodes + on-screen text + direction) is parsed
  // DIRECTLY into a reviewable ReelSpec, honoring its own timings — never condensed into
  // a bare script. A plain idea/script takes the original plan path.
  if (isStructuredBrief(body.ideaOrScript)) {
    try {
      const spec = await parseBriefToSpec({ brief: body.ideaOrScript, reelFormat })
      return NextResponse.json({ mode: 'brief', spec })
    } catch (err) {
      console.error('[reels/plan] brief parse failed:', err instanceof Error ? err.message : err)
      return NextResponse.json({ error: 'Could not read that brief — try simplifying it or paste a plain script' }, { status: 500 })
    }
  }

  try {
    const result = await planReelScript({
      ideaOrScript: body.ideaOrScript,
      productLink: body.productLink,
      reelFormat,
    })
    return NextResponse.json({ mode: 'script', ...result })
  } catch (err) {
    console.error('[reels/plan] failed:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Could not plan the script' }, { status: 500 })
  }
}
