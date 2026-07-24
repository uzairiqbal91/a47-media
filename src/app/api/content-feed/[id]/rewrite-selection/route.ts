import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { callOpenRouter } from '@/lib/ai'

export const maxDuration = 60

/** A selected passage is paragraphs at most; the instruction is a phrase. */
const MAX_SELECTION_CHARS = 10_000
const MAX_INSTRUCTION_CHARS = 500

/**
 * POST /api/content-feed/[id]/rewrite-selection
 *
 * Selection-scoped AI rewrite (ENG-33, R12/R13): rewrites ONLY the submitted passage and returns
 * the rewrite — a stateless, auth-gated transform. It never writes; the editor swaps the
 * selection client-side and the subsequent full-document save flows through edit-text, where the
 * citation guard and approval-void live (KTD3).
 *
 * The auth+authz preamble runs BEFORE any model call so LLM spend is gated the same way
 * workspace access is (regenerate-slide pattern).
 *
 * Body: { selectionText: string, instruction: string }
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const payload = await req.json().catch(() => ({}))
  const selectionText = payload?.selectionText
  const instruction = payload?.instruction
  if (typeof selectionText !== 'string' || !selectionText.trim()) {
    return NextResponse.json({ error: 'selectionText must be a non-empty string' }, { status: 400 })
  }
  if (typeof instruction !== 'string' || !instruction.trim()) {
    return NextResponse.json({ error: 'instruction must be a non-empty string' }, { status: 400 })
  }
  if (selectionText.length > MAX_SELECTION_CHARS || instruction.length > MAX_INSTRUCTION_CHARS) {
    return NextResponse.json({ error: 'selectionText or instruction too large' }, { status: 400 })
  }

  const service = await createServiceClient()
  const { data: co } = await service
    .from('content_outputs')
    .select('id, client_workspace_id')
    .eq('id', id)
    .single()
  if (!co) return NextResponse.json({ error: 'Content not found' }, { status: 404 })

  if (co.client_workspace_id) {
    const actor = await resolveWorkspaceActor(co.client_workspace_id as string, user.id)
    if (!actor.ok) return workspaceActorErrorResponse(actor)
  } else {
    return NextResponse.json({ error: 'Rewrite is only available for workspace content' }, { status: 403 })
  }

  // Authz passed — only now may the model run. Default model is anthropic/claude-sonnet-4.5.
  const system = [
    'You rewrite one selected passage from a publisher\'s article.',
    'Return ONLY the rewritten passage as clean markdown — no preamble, no explanation, no quotes around it.',
    'Match the passage\'s structure (heading level, list form, paragraph shape) unless the instruction asks to change it.',
    'Never invent facts, figures, or sources; keep every URL intact.',
  ].join(' ')
  const userPrompt = `Passage to rewrite:\n"""\n${selectionText.trim()}\n"""\n\nInstruction: ${instruction.trim()}`

  try {
    // Cap the model call well under maxDuration=60 (mirroring subgenre-recipe): the callOpenRouter
    // default is a 180s timeout × 3 retries, which Vercel would kill mid-flight, surfacing to the
    // user as an opaque function timeout instead of the popover's handled 502 + Retry. A single
    // ~45s attempt leaves headroom for response serialization inside the budget.
    const rewritten = await callOpenRouter(system, userPrompt, { maxTokens: 2048, temperature: 0.5, timeout: 45_000, maxRetries: 1 })
    const text = (rewritten ?? '').trim()
    if (!text) return NextResponse.json({ error: 'Rewrite came back empty — try again' }, { status: 502 })
    return NextResponse.json({ rewritten: text })
  } catch (e) {
    console.error('[rewrite-selection] model call failed:', (e as Error).message)
    return NextResponse.json({ error: 'Rewrite failed — please try again' }, { status: 502 })
  }
}
