import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { callOpenRouter } from '@/lib/ai'
import { factDiff } from '@/lib/content/fact-diff'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { durableDisplayLinks } from '@/lib/storage/sign-display-links'
import { enforceRewriteRateLimit } from '@/lib/ai/enhance-rate-limit'

export const maxDuration = 60

/** A selected passage is paragraphs at most; the instruction is a phrase. */
const MAX_SELECTION_CHARS = 10_000
const MAX_INSTRUCTION_CHARS = 500

/** The request field carrying the operator's "rewrite again, unchecked" acknowledgement (ENG-227, R10). */
const FACT_CHECK_OVERRIDE_KEY = 'fact_check_override'

type AcknowledgementCheck =
  | { present: false }
  | { present: true; valid: true }
  | { present: true; valid: false; error: string }

/**
 * Read the fact-check acknowledgement off an arbitrary payload, three ways (KTD2, R10).
 *
 * `present` and `valid` are separate for the same reason `parseAcknowledgement` splits them: a
 * client that believes it sent a valid acknowledgement and receives the GENERIC refusal retries
 * forever without ever learning why. Absent must behave exactly as the route did before this
 * existed; present-but-malformed must be its own loud refusal.
 *
 * WHY A BARE FLAG IS ACCEPTABLE HERE, AND WHERE THAT REASONING STOPS (KTD3)
 * ------------------------------------------------------------------------
 * The nearest precedent — `claim-check-override.ts` — names a bare `acknowledged: true` as exactly
 * the bypass shape it exists to refuse, so this route owes an explanation for differing.
 *
 * It differs because the two acknowledgements buy different things. There, the flag would let a
 * caller stand down a gate that judges a body against its SOURCES, on the publish path, where the
 * artifact outlives the request — so it is bound to one piece and one body hash. Here the flag
 * grants the caller NO capability it does not already have: the same authenticated,
 * workspace-authorized operator can type the figure straight into the editor and save it through
 * the human path, which by design enforces only the citation guard. Nothing is published, nothing
 * is written, and the transform re-runs rather than releasing judged text — there is no artifact to
 * bind a hash to.
 *
 * That capability-equivalence argument holds only while EVERY CALLER IS A HUMAN AT THE KEYBOARD.
 * An agent dispatcher reaching this route would have nobody to do the judging the flag stands for,
 * and the argument above would silently become false. The caller guard in `route.test.ts` asserts
 * on the route's URL path precisely to keep that boundary observable.
 */
function parseFactCheckAcknowledgement(payload: unknown): AcknowledgementCheck {
  if (payload == null || typeof payload !== 'object') return { present: false }
  const raw = (payload as Record<string, unknown>)[FACT_CHECK_OVERRIDE_KEY]
  // Missing, `null`, and `false` all mean "the operator did not ask to skip the check" (R10).
  if (raw == null || raw === false) return { present: false }
  if (raw !== true) {
    return {
      present: true,
      valid: false,
      error: `${FACT_CHECK_OVERRIDE_KEY} must be exactly true, false, or omitted`,
    }
  }
  return { present: true, valid: true }
}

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
 * FACT PRESERVATION (ENG-227, R8–R11). A rewrite that introduces a figure the passage did not
 * contain is refused, named, and its text withheld. Only the INVENTED direction gates: dropped
 * figures, entity drift, and length are recorded and never enforced (the settled decision — most
 * "lost entities" are Title Case headings normalised to sentence case). This is early warning, not
 * the guarantee: the publish-time claim check remains the gate that judges a body against sources.
 *
 * Body: { selectionText: string, instruction: string, fact_check_override?: true }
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

  // External Mission Control users are blocked. Regular creators and staff can.
  {
    const capabilityDenial = await forbidIfExternal(await createServiceClient(), user.id)
    if (capabilityDenial) return capabilityDenial
  }

  const payload = await req.json().catch(() => ({}))
  // ENG-588 — a selected picture's signed link goes back to its stored public pointer, so no token
  // reaches the model or the figure check (a token's digits would read as invented numbers).
  const selectionText = typeof payload?.selectionText === 'string' ? durableDisplayLinks(payload.selectionText as string) : payload?.selectionText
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

  // Parsed BEFORE the model call: a payload the operator cannot fix should not cost tokens (KTD2).
  const acknowledgement = parseFactCheckAcknowledgement(payload)
  if (acknowledgement.present && !acknowledgement.valid) {
    return NextResponse.json({ error: acknowledgement.error }, { status: 400 })
  }

  // ENG-2488 — the rewrite is an uncharged model call, so it is capped per person. Counted only after
  // the workspace check (a refused caller uses none of their allowance) and before the model runs.
  // The database limiter fails open: a limiter outage allows the rewrite. A rewrite the model then
  // fails (502) still counts; at 20 a minute a person retrying through a provider outage is the
  // accepted cost of not refunding counts.
  const limited = await enforceRewriteRateLimit(user.id)
  if (limited) return limited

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
    const rewritten = await callOpenRouter(system, userPrompt, { maxTokens: 2048, temperature: 0.5, timeout: 45_000, maxRetries: 1, tag: 'writer.rewrite-selection', workspaceId: co.client_workspace_id as string })
    const text = (rewritten ?? '').trim()
    if (!text) return NextResponse.json({ error: 'Rewrite came back empty — try again' }, { status: 502 })
    return factGatedResponse(id, selectionText, text, acknowledgement.present)
  } catch (e) {
    console.error('[rewrite-selection] model call failed:', (e as Error).message)
    return NextResponse.json({ error: 'Rewrite failed — please try again' }, { status: 502 })
  }
}

/**
 * Diff the passage against the model's raw output, record the outcome, and decide (R8–R11).
 *
 * Judging the RAW output is deliberate: the editor re-parses the returned markdown before
 * inserting it, and gating on anything other than the string we hand back would put the gate's
 * evidence out of step with the text the operator receives.
 *
 * The whole decision carries its OWN try/catch under its own log prefix. Letting a helper throw fall
 * into the enclosing catch would report a fact-check bug as "Rewrite failed" — a model-call failure
 * the operator would retry forever. A check that did not run degrades to a warning, never to a
 * silent pass and never to a refusal, because refusing on our own bug is a denial of service on a
 * transform that may be perfectly fine.
 *
 * The catch spans the DECISION AND THE RESPONSE IT BUILDS, not just the `factDiff` call. Wrapping
 * only the call left the logging, the refusal, and the warning construction outside the guarantee,
 * so a throw in any of them produced exactly the 502 the design exists to avoid — the opposite
 * failure mode, reached through the code that was supposed to prevent it.
 */
function factGatedResponse(
  contentOutputId: string,
  selectionText: string,
  text: string,
  acknowledged: boolean,
): NextResponse {
  try {
    return decideOnFacts(contentOutputId, selectionText, text, acknowledged)
  } catch (e) {
    console.error('[fact-diff] check did not run:', (e as Error).message)
    return NextResponse.json({
      rewritten: text,
      factWarning: {
        message: 'The fact check did not run on this rewrite — compare the figures yourself before saving.',
        invented_numbers: [],
      },
    })
  }
}

function decideOnFacts(
  contentOutputId: string,
  selectionText: string,
  text: string,
  acknowledged: boolean,
): NextResponse {
  const report = factDiff(selectionText, text)
  const invented = report.inventedNumbers
  const refused = invented.length > 0 && !acknowledged

  // R11 — BOTH halves of the outcome, on every call that reaches the diff. The gate's own
  // false-positive rate is unmeasured until it ships, so refusal rate, override rate, and the R16
  // locale gap all have to be derivable from this line alone.
  //
  // WHAT `acknowledged` DOES AND DOES NOT MEASURE. It counts the bypasses that went through the
  // front door. It is not a count of every way the gate can be passed: `selectionText` is supplied
  // by the caller, so the before-text the diff compares against is the caller's claim about what
  // the passage said, never a re-read of the stored body. A caller that submits a before-text
  // already containing the figure is not refused and not counted here. That costs no capability
  // (the same operator can type the figure into the editor and save it), but it does bound this
  // line: it measures ACKNOWLEDGED bypasses, not all of them.
  //
  // A DELIBERATE DEPARTURE from the `[claim-check] blocked` metadata-only discipline: the numeric
  // token VALUES are logged, because "which figures does this gate refuse" cannot be answered by a
  // count — `3 juta` rewritten as `3 million` is the declared R16 false positive and it is
  // invisible unless the figures themselves are here. Entity NAMES are never written: they are
  // people and organisations in a client's copy, and nothing gates on them anyway.
  console.log('[fact-diff] rewrite-selection', {
    content_output_id: contentOutputId,
    refused,
    acknowledged,
    invented_numbers: invented,
    dropped_numbers: report.droppedNumbers,
    entities_added: report.addedEntities.length,
    entities_dropped: report.droppedEntities.length,
    words_before: report.wordsBefore,
    words_after: report.wordsAfter,
    word_delta_pct: report.wordDeltaPct,
  })

  if (refused) {
    // No `rewritten` field at all (AE7). The text is withheld, not merely flagged — an operator
    // who can read the rewrite in the refusal has already been handed the thing we refused.
    return NextResponse.json(
      {
        error:
          `This rewrite introduces ${invented.length === 1 ? 'a figure' : 'figures'} the passage did not contain: ` +
          `${invented.join(', ')}. Retry, or rewrite again without the check.`,
        code: 'fact_invented',
        invented_numbers: invented,
      },
      { status: 422 },
    )
  }

  if (invented.length > 0) {
    // Acknowledged: return the rewrite AND the warning, never a second refusal (R10). The operator
    // asked for the transform to run again unchecked; re-gating would make the override unusable
    // against a model whose miss is deterministic.
    return NextResponse.json({
      rewritten: text,
      factWarning: {
        message:
          `This rewrite still introduces ${invented.length === 1 ? 'a figure' : 'figures'} the passage did not contain: ` +
          `${invented.join(', ')}.`,
        invented_numbers: invented,
      },
    })
  }

  return NextResponse.json({ rewritten: text })
}
