/**
 * ENG-1182 (B1) — the chat's `make_reel` and `reel_status` tools. "Make me a reel about this news":
 * the reel is made by two background steps on the server (search + watch, then make — ffmpeg cannot
 * run in the workflow bundle), so this tool only charges, records the request and hands it on. The
 * chat is never blocked; the finished reel appears in this conversation as a piece ("Open piece"),
 * which only a PERSON can approve (ENG-1181). Light imports only: this runs in the agent's executor.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { chatReelsEnabled } from '@/lib/agent/chat-reels-flag'
import { dedupeUuidFromIdempotencyKey } from '@/lib/agent/durable/canonical-effect-args'
import { insertChatReel, listChatReels } from '@/lib/clip-reel/chat-reel-store'
import { dispatchChatReel } from '@/lib/clip-reel/reel-dispatch'
import { classifyReelSourceUrl } from '@/lib/ingest/social-post-media'
import { CHAT_REEL_CENTS } from '@/lib/usage/prices'
import { chargeAgentTool, refundWorkspaceCharge } from '@/lib/usage/workspace-billing'

export { chatReelsEnabled }

export interface ToolResult {
  success: boolean
  data?: Record<string, unknown>
  error?: string
}

/** The tool's sentence while a reel is being made — what the model relays. */
export const MAKING_NOTE = 'The reel is being made: searching X and TikTok for the story (or reading the link given), '
  + 'watching the best clips for brand fit and clean footage, then making it in the brand\'s reel style. It takes about '
  + '3 to 6 minutes and appears in this chat as a piece to open, watch and approve — only a person can approve a video. '
  + 'Call reel_status if the operator asks how it is going.'

export async function executeMakeReel(
  args: Record<string, unknown>,
  scope: { workspaceId: string; actorUserId: string },
  service: SupabaseClient,
  providerIdempotencyKey: string,
  conversationId: string | null,
  taskId?: string | null,
  deps: { dispatch?: typeof dispatchChatReel } = {},
): Promise<ToolResult> {
  if (!chatReelsEnabled()) return { success: false, error: 'Making reels in chat is not switched on yet.' }
  const story = typeof args.story === 'string' ? args.story.trim() : ''
  const postUrl = typeof args.post_url === 'string' && args.post_url.trim() ? args.post_url.trim() : null
  const style = typeof args.style === 'string' && args.style.trim() ? args.style.trim() : null
  if (!story && !postUrl) return { success: false, error: 'Say what the reel is about, or give the video link to make it from.' }
  const target = postUrl ? classifyReelSourceUrl(postUrl) : null
  if (target && (!target.ok || (target.platform !== 'instagram' && target.platform !== 'tiktok' && target.platform !== 'x'))) {
    return { success: false, error: 'That link is not an Instagram, TikTok or X video, so a reel cannot be made from it.' }
  }

  // One row per tool call: a replayed call finds its own reel (and its one charge).
  const reelId = dedupeUuidFromIdempotencyKey(providerIdempotencyKey)
  const { data: existing } = await service.from('editorial_reels').select('id, status').eq('id', reelId).maybeSingle()
  if (existing) return { success: true, data: { reelId, status: (existing as { status: string }).status, note: MAKING_NOTE } }

  // Charged BEFORE any vendor spend; refunded in full if no reel comes of it.
  const metered = await chargeAgentTool(service, {
    workspaceId: scope.workspaceId,
    actorUserId: scope.actorUserId,
    taskId: taskId ?? undefined,
    kind: 'reel',
    cents: CHAT_REEL_CENTS,
    dedupeId: reelId,
    description: 'Chat reel (make_reel)',
  })
  if (!metered.ok) return { success: false, error: metered.error }

  try {
    await insertChatReel(service, {
      id: reelId,
      workspaceId: scope.workspaceId,
      requestedBy: scope.actorUserId,
      conversationId,
      // Filled in by the find step with the chosen clip and its ORIGINAL creator.
      sourcePostUrl: postUrl ?? '',
      platform: target?.ok && (target.platform === 'instagram' || target.platform === 'tiktok' || target.platform === 'x') ? target.platform : 'x',
      account: '',
      chatRequest: { story: story || null, postUrl, style },
      chatCharge: metered.charge,
      chatStage: 'finding',
    })
  } catch (error) {
    console.error('[make_reel] the reel could not be recorded; refunded', { reelId, error: (error as Error).message })
    // No row to mark: the charge is given straight back (a replayed charge was refunded already).
    const refunded = metered.charge.alreadyCharged ? true : await refundWorkspaceCharge(service, metered.charge, 'Chat reel refund — not recorded')
    return {
      success: false,
      error: refunded
        ? 'The reel could not be started, and its charge was given back. Try again.'
        : 'The reel could not be started. Its charge could not be given back automatically; tell the team.',
    }
  }
  const handed = await (deps.dispatch ?? dispatchChatReel)(reelId, 'find').catch(() => ({ started: [], failed: [reelId] }))
  return {
    success: true,
    data: {
      reelId,
      status: 'started',
      // A lost hand-off is picked up by the minute sweep; the operator need not ask again.
      note: handed.started.length > 0 ? MAKING_NOTE : `${MAKING_NOTE} (It starts within a couple of minutes.)`,
    },
  }
}

/** The plain step a chat reel is at. PURE. */
export function chatReelStep(row: { status: string; chat_stage: string | null }): string {
  if (row.status === 'ready') return 'ready'
  if (row.status === 'failed' || row.status === 'skipped') return 'failed'
  return row.chat_stage === 'making' ? 'making the video' : 'finding a clip'
}

export async function executeReelStatus(
  scope: { workspaceId: string },
  service: SupabaseClient,
  conversationId: string | null,
): Promise<ToolResult> {
  const reels = await listChatReels(service, scope.workspaceId, conversationId)
  return {
    success: true,
    data: {
      reels: reels.slice(0, 5).map((reel) => ({
        reelId: reel.id,
        step: chatReelStep(reel),
        reason: reel.status === 'failed' || reel.status === 'skipped' ? reel.error ?? null : null,
        contentOutputId: reel.content_output_id ?? null,
        creditedTo: reel.account || null,
        sourcePostUrl: reel.source_post_url || null,
      })),
      note: reels.length === 0
        ? 'No reel has been asked for in this conversation.'
        : 'A ready reel is in this chat as a piece to open, watch and approve. A failed one was refunded; say why in plain words.',
    },
  }
}
