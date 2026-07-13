import { NextRequest, NextResponse } from 'next/server'
import { after } from 'next/server'
import { z } from 'zod'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { maxScriptChars } from '@/lib/ai/reel/reel-models'
import {
  createPaperExplainerPending,
  runPaperExplainerStills,
  PaperInFlightError,
  type StartPaperExplainerInput,
} from '@/lib/reel/process-paper-explainer'

// Paper-Explainer generate trigger. Takes the reviewed script + source URL + a custom ElevenLabs
// voice id, inserts the reel, and runs phase A (VO → cutsheet → stills → awaiting_review) in the
// background. Returns 202 fast. The user approves the contact sheet via /approve-stills.
export const maxDuration = 300

const bodySchema = z.object({
  sourceUrl: z.string().trim().url('A valid source URL is required'),
  script: z.string().trim().min(1, 'A script is required').max(maxScriptChars('paper_explainer')),
  // ElevenLabs voice ids are ~20-char base62 handles — bound the shape so an arbitrary blob can't
  // be forwarded to the provider. The value is further gated by the allowlist below.
  elevenlabsVoiceId: z.string().trim().regex(/^[A-Za-z0-9]{16,40}$/, 'Enter a valid ElevenLabs voice ID'),
  title: z.string().trim().max(200).optional(),
})

/**
 * Paper-explainer voice is a pasted custom id (operator flow), which departs from the app-wide
 * "voice ids are server-only, slug-resolved" standard (CLAUDE.md). Because /dashboard/reels is
 * reachable by gated (client) users, a raw id from the body would let any such user drive the
 * shared A47 ElevenLabs account with ANY voice (incl. other clients' cloned voices) and burn
 * quota. `PAPER_EXPLAINER_ALLOWED_VOICE_IDS` (comma-separated, server-only) locks the accepted
 * ids to an approved set. Unset = allow-any (preserves the current validated/local flow) — it
 * MUST be set before the paper-explainer feature is opened to client users.
 */
function isAllowedPaperVoice(voiceId: string): boolean {
  const raw = process.env.PAPER_EXPLAINER_ALLOWED_VOICE_IDS
  if (!raw || !raw.trim()) return true // allow-any until an allowlist is configured
  const allowed = raw.split(',').map((s) => s.trim()).filter(Boolean)
  return allowed.includes(voiceId)
}

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
  }
  const body = parsed.data

  if (!isAllowedPaperVoice(body.elevenlabsVoiceId)) {
    return NextResponse.json({ error: 'That voice is not available for paper explainers' }, { status: 400 })
  }

  const serviceClient = await createServiceClient()
  const input: StartPaperExplainerInput = {
    userId: user.id,
    script: body.script,
    sourceUrl: body.sourceUrl,
    elevenlabsVoiceId: body.elevenlabsVoiceId,
    title: body.title || 'Paper explainer',
    serviceClient,
  }

  try {
    const { id } = await createPaperExplainerPending(input)
    after(async () => { await runPaperExplainerStills(id, input) })
    return NextResponse.json({ id }, { status: 202 })
  } catch (err) {
    if (err instanceof PaperInFlightError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    console.error('[reels/paper-explainer] submit failed:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Could not start the paper explainer' }, { status: 500 })
  }
}
