/**
 * ENG-1144 — charge one finished Mission Control piece at the price list, to whoever pays for the
 * workspace. A piece's price includes its writing, any research it does inside the pipeline, the
 * pictures it paints (retries included) and the checks before publishing.
 *
 *   text post or article   54 cents
 *   graphic                68 cents
 *   carousel               65 cents + 23 cents a slide (ENG-1808)
 *   audio piece            55 cents + the voiceover rate (2.1¢ per 1,000 characters × 2.25)
 *
 * Charged once per run (`piece:<runId>`), at the pipeline's `finalize` step: the work is done, so a
 * client who ran out of usage meanwhile does not undo it — A47 pays and it is recorded. An edit or
 * a slide change to the same piece is not a new piece.
 *
 * Node-only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { CAROUSEL_SLIDE_CENTS, PIECE_CENTS, RESEARCH_TOPIC_CENTS, voiceoverCents } from '@/lib/usage/prices'
import { dedupeUsageRef } from '@/lib/usage/usage-ref'
import {
  chargeWorkspaceUsage,
  resolveWorkspaceBilling,
  workspaceDedupeId,
  type WorkspaceChargeResult,
} from '@/lib/usage/workspace-billing'

export type PieceModality = 'text' | 'image' | 'carousel' | 'audio'

export function pieceModality(raw: string | null | undefined): PieceModality {
  const value = (raw ?? '').toLowerCase()
  if (value === 'image' || value === 'graphic') return 'image'
  if (value === 'carousel') return 'carousel'
  if (value === 'audio' || value === 'podcast') return 'audio'
  return 'text'
}

export function pieceUsageCents(input: { modality: PieceModality; slides?: number; voiceoverCharacters?: number }): number {
  switch (input.modality) {
    case 'image':
      return PIECE_CENTS.graphic
    case 'carousel': {
      const slides = Number.isFinite(input.slides) && (input.slides ?? 0) > 0 ? Math.round(input.slides as number) : 0
      return PIECE_CENTS.carousel + slides * CAROUSEL_SLIDE_CENTS
    }
    case 'audio': {
      const chars = Number.isFinite(input.voiceoverCharacters) ? Math.max(0, input.voiceoverCharacters as number) : 0
      return PIECE_CENTS.audio + (chars > 0 ? voiceoverCents(chars) : 0)
    }
    default:
      return PIECE_CENTS.text
  }
}

/**
 * Characters the voiceover spoke for a run: the TTS rows the vendor-cost ledger recorded
 * (`units.characters`), else the saved script's length. Both voices count (ENG-1618, Andre 23 Oct):
 * ILMU rows carry the run id since ENG-1609, and each provider writes one row per synthesis that
 * returned audio, so a retried attempt is not counted twice.
 */
/** The TTS vendors whose `voiceover` ledger rows an audio piece is charged for. */
export const VOICEOVER_PROVIDERS = ['dashscope', 'ilmu'] as const

export async function voiceoverCharactersForRun(
  service: SupabaseClient,
  runId: string,
  contentOutputId: string,
): Promise<number> {
  try {
    const { data } = await service.from('workspace_cost_ledger').select('units').eq('run_id', runId).in('provider', [...VOICEOVER_PROVIDERS])
    const total = ((data ?? []) as Array<{ units: Record<string, unknown> | null }>)
      .map((row) => Number(row.units?.characters))
      .filter((n) => Number.isFinite(n) && n > 0)
      .reduce((sum, n) => sum + n, 0)
    if (total > 0) return total
  } catch {
    // fall back to the script below
  }
  const { data: output } = await service.from('content_outputs').select('content').eq('id', contentOutputId).maybeSingle()
  const content = (output as { content?: unknown } | null)?.content
  return typeof content === 'string' ? content.length : 0
}

export async function chargeFinishedPiece(
  service: SupabaseClient,
  input: {
    workspaceId: string
    actorUserId: string
    taskId?: string | null
    runId: string
    contentOutputId: string
    modality: PieceModality
    slides?: number
  },
): Promise<WorkspaceChargeResult> {
  let billing
  try {
    billing = await resolveWorkspaceBilling(service, {
      workspaceId: input.workspaceId,
      actorUserId: input.actorUserId,
      taskId: input.taskId ?? null,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[charge-piece] billing lookup failed:', message)
    return { status: 'error', message }
  }
  const voiceoverCharacters = input.modality === 'audio'
    ? await voiceoverCharactersForRun(service, input.runId, input.contentOutputId)
    : 0
  const label = input.modality === 'image' ? 'Graphic' : input.modality === 'carousel' ? 'Carousel' : input.modality === 'audio' ? 'Audio piece' : 'Text piece'
  return chargeWorkspaceUsage(service, {
    billing,
    kind: 'piece',
    cents: pieceUsageCents({ modality: input.modality, slides: input.slides, voiceoverCharacters }),
    dedupeKey: `piece:${input.runId}`,
    description: `${label} (Mission Control)`,
    relatedId: input.runId,
    whenOutOfUsage: 'a47',
  })
}

// ── Research asked for on its own ───────────────────────────────────────────────────────────

/**
 * `research_topic` is charged when its article is saved (23 cents, `research:<articleId>`). If a
 * piece is later made FROM that article, the research was part of the piece — whose price already
 * includes its research — so the 23 cents go back once (`refund_usage_difference`, keyed on the
 * article). Research that never becomes a piece stays charged: it was asked for on its own.
 */
export async function chargeStandaloneResearch(
  service: SupabaseClient,
  input: { workspaceId: string; actorUserId: string; taskId?: string | null; articleId: string },
): Promise<WorkspaceChargeResult> {
  let billing
  try {
    billing = await resolveWorkspaceBilling(service, {
      workspaceId: input.workspaceId,
      actorUserId: input.actorUserId,
      taskId: input.taskId ?? null,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { status: 'error', message }
  }
  return chargeWorkspaceUsage(service, {
    billing,
    kind: 'research',
    cents: RESEARCH_TOPIC_CENTS,
    dedupeKey: `research:${input.articleId}`,
    description: 'Research a topic (Mission Control)',
    whenOutOfUsage: 'a47',
  })
}

/** Give back a research charge whose article became this run's piece. Never throws. */
export async function returnResearchUsedByPiece(service: SupabaseClient, input: { workspaceId: string; runId: string }): Promise<void> {
  try { // rpc-trycatch-ok: best-effort give-back — { error } checked below; try guards a network throw
    const { data: run } = await service.from('runs').select('news_id').eq('id', input.runId).maybeSingle()
    const newsId = (run as { news_id?: string | null } | null)?.news_id
    if (!newsId) return
    const { data: event } = await service
      .from('workspace_usage_events')
      .select('cents, paid_by, billing_publisher_id')
      .eq('workspace_id', input.workspaceId)
      .eq('dedupe_key', `research:${newsId}`)
      .maybeSingle()
    const charged = event as { cents: number; paid_by: string; billing_publisher_id: string | null } | null
    if (!charged || charged.paid_by !== 'client' || !charged.billing_publisher_id || charged.cents <= 0) return
    const { error } = await service.rpc('refund_usage_difference', {
      p_publisher_id: charged.billing_publisher_id,
      p_dedupe_id: `research-in-piece:${input.workspaceId}:${newsId}`,
      p_amount: charged.cents,
      p_description: 'Research used by a piece (the piece price includes it)',
      // ENG-1142 — the research charge's own ref, so the cents go back to the bucket they came from.
      p_usage_ref: dedupeUsageRef(workspaceDedupeId(input.workspaceId, `research:${newsId}`)),
    })
    if (error) console.error('[charge-piece] research give-back failed:', error.message)
  } catch (error) {
    console.error('[charge-piece] research give-back threw:', error)
  }
}

/**
 * Charge a finished piece, then give back the research it was made from — but only when the CLIENT
 * paid for the piece. If A47 paid (no account, out of usage, a staff run on A47) or the charge
 * failed, the research charge stands: never refund what the piece did not cover.
 */
export async function chargePieceFoldingResearch(
  service: SupabaseClient,
  input: Parameters<typeof chargeFinishedPiece>[1],
): Promise<WorkspaceChargeResult> {
  const charge = await chargeFinishedPiece(service, input)
  if (charge.status === 'ok' && charge.paidBy === 'client') {
    await returnResearchUsedByPiece(service, { workspaceId: input.workspaceId, runId: input.runId })
  }
  return charge
}
