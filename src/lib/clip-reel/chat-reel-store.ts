/**
 * ENG-1181 (B0) — chat reels: reels made in Newsroom chat. They share `editorial_reels` with the
 * morning's (source, trim, style, costs and versions work the same), with `origin = 'chat'`, a
 * conversation instead of a plan, and the person who asked. The database holds the shape: a chat
 * reel never has a plan item, a morning reel always has one.
 *
 * Chat reels never count toward the morning's limits (3 a day, $2 a day — those read the plan date),
 * and the morning sweep never makes or fails one. They are charged to the client's usage like other
 * chat pieces (B1). Only a person approves one (`agentVideoApprovalRefusal`).
 *
 * Costs: every paid step records its cost with the workspace and the reel's run (`runs` carries the
 * conversation), and keeps its reference on the row (`cost_refs`), so a chat reel shows what it cost.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { createMessageStore, type AgentMessageStoreClient } from '@/lib/agent/durable/message-store'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { refundWorkspaceCharge, reverseA47AgentToolRecord, type WorkspaceChargeResult } from '@/lib/usage/workspace-billing'

import { REEL_COLUMNS, type EditorialReelRow, type ReelSourcePlatform } from './reel-store'

/**
 * A chat reel's row: no plan, ever. Typed apart from the morning's `EditorialReelRow` so a chat reel
 * can never be handed to the morning maker (its plan-keyed costs and cap) by mistake.
 */
export type ChatReelRow = Omit<EditorialReelRow, 'plan_item_id' | 'plan_id' | 'plan_date' | 'origin' | 'requested_by'> & {
  plan_item_id: null
  plan_id: null
  plan_date: null
  origin: 'chat'
  requested_by: string
}

export interface NewChatReel {
  /** ENG-1182 — derived from the tool call's idempotency key, so a replayed call finds its own row. */
  id?: string
  workspaceId: string
  /** The person who asked in chat. */
  requestedBy: string
  conversationId: string | null
  sourcePostUrl: string
  platform: ReelSourcePlatform
  account: string
  sourceCaption?: string | null
  sourceSeconds?: number | null
  /** ENG-1182 — what was asked, the usage charge (for the refund), and the first step. */
  chatRequest?: Record<string, unknown> | null
  /** ENG-1141 — the agent task that asked; stored as `chat_request.taskId` so the reel's spend can name it. */
  taskId?: string | null
  chatCharge?: unknown
  chatStage?: 'finding' | 'making' | 'planning' | null
  /** ENG-1269 — a style-matched video's request and plan (`styled-request.ts`). */
  styled?: Record<string, unknown> | null
}

export async function insertChatReel(service: SupabaseClient, reel: NewChatReel): Promise<ChatReelRow> {
  const { data, error } = await service
    .from('editorial_reels')
    .insert({
      ...(reel.id ? { id: reel.id } : {}),
      ...(reel.chatRequest || reel.taskId ? { chat_request: { ...reel.chatRequest, ...(reel.taskId ? { taskId: reel.taskId } : {}) } } : {}),
      ...(reel.chatCharge ? { chat_charge: reel.chatCharge } : {}),
      ...(reel.chatStage ? { chat_stage: reel.chatStage } : {}),
      ...(reel.styled ? { styled: reel.styled } : {}),
      origin: 'chat',
      client_workspace_id: reel.workspaceId,
      requested_by: reel.requestedBy,
      conversation_id: reel.conversationId,
      source_post_url: reel.sourcePostUrl,
      platform: reel.platform,
      account: reel.account,
      source_caption: reel.sourceCaption ?? null,
      source_seconds: reel.sourceSeconds ?? null,
    })
    .select(REEL_COLUMNS)
    .single()
  if (error || !data) throw new Error(`chat reel insert failed: ${error?.message ?? 'no row'}`)
  return data as unknown as ChatReelRow
}

/** A workspace's chat reels, newest first (one conversation's when given). */
export async function listChatReels(service: SupabaseClient, workspaceId: string, conversationId?: string | null): Promise<ChatReelRow[]> {
  let query = service
    .from('editorial_reels')
    .select(REEL_COLUMNS)
    .eq('origin', 'chat')
    .eq('client_workspace_id', workspaceId)
  if (conversationId) query = query.eq('conversation_id', conversationId)
  const { data, error } = await query.order('created_at', { ascending: false }).limit(50)
  if (error) throw new Error(`chat reels read failed: ${error.message}`)
  return (data ?? []) as unknown as ChatReelRow[]
}

/**
 * ENG-1182 — the chat reel's usage charge, given back when no reel comes of it. AT MOST ONCE: the row
 * is marked first (only one caller wins, and never a reel whose piece exists), then the refund is
 * made. A refund whose outcome is unknown (an error can come back from a refund that went through)
 * is NEVER retried by itself: the row says `refund_unknown` and the team is alerted to check the
 * client's usage by hand (critical-invariants: unknown effects are escalated, never blindly retried).
 * ENG-1289 — a morning reel's charge is kept in the same column and given back the same way (`what`);
 * `linked` gives back a reel whose finished piece was saved but could not be attached to its story.
 */
export async function refundChatReel(service: SupabaseClient, reel: { id: string; chat_charge: unknown }, why: string, what = 'Chat reel', options: { linked?: boolean } = {}): Promise<void> {
  const charge = reel.chat_charge as (WorkspaceChargeResult & { status: string }) | null
  if (!charge || charge.status !== 'ok') return
  let mark = service
    .from('editorial_reels')
    .update({ chat_charge: { ...charge, status: 'refunded' } })
    .eq('id', reel.id)
    .eq('chat_charge->>status', 'ok')
  if (!options.linked) mark = mark.is('content_output_id', null)
  const { data: marked } = await mark.select('id, client_workspace_id').maybeSingle()
  if (!marked) return
  const refunded = await refundWorkspaceCharge(service, charge, `${what} refund — ${why}`).catch(() => false)
  if (refunded) {
    // ENG-2469: A47 paid, so nothing came off anyone's usage; A47's own record is reversed instead.
    // Chat reels are charged with the reel id as the tool dedupe id (`tool:{reel id}`).
    const workspaceId = (marked as { client_workspace_id?: unknown }).client_workspace_id
    if (charge.paidBy === 'a47' && typeof workspaceId === 'string') {
      await reverseA47AgentToolRecord(service, { workspaceId, dedupeId: reel.id })
    }
    return
  }
  await service.from('editorial_reels').update({ chat_charge: { ...charge, status: 'refund_unknown' } }).eq('id', reel.id)
  await reportOpsAlert(service, {
    kind: 'refund_failure',
    dedupeKey: `chat-reel:${reel.id}`,
    message: `${what}: the refund may not have gone through. Check the client's usage before giving it back by hand.`,
    context: { reelId: reel.id, chargedTo: charge.chargedTo, cents: charge.cents, usageRef: charge.usageRef, why },
  }).catch(() => undefined)
}

/**
 * The chat's own words for a video that stopped before anything was shown: what went wrong (its
 * first sentence), whether a charge stands, and what to try. PURE.
 */
export function videoFailedMessage(reason: string, chargeStatus: string | null, pastedVideo = false): string {
  // Two sentences: what failed, and the clip's own reason (staging, 15 Oct: "No video matching … could be
  // used." alone hid that YouTube had no copy to download).
  const sentences = reason.replace(/\s+/g, ' ').trim().match(/[^.!?]+[.!?]+(?=\s|$)/g) ?? [reason.trim()]
  const two = sentences.slice(0, 2).map((x) => x.trim()).join(' ')
  const why = two.length > 320 ? `${two.slice(0, 317).trimEnd()}…` : two
  const charged = chargeStatus === 'refund_unknown'
    ? 'If you were charged for it, the team will give it back.'
    : 'You were not charged for it.'
  // ENG-1599 — never "paste the video's link" to an operator who pasted it (production, 22 Oct).
  const next = pastedVideo
    ? 'To try again, tell me in a few words what the video is about, or paste a different video.'
    : 'To try again, paste the video\'s link, or tell me the story it should be about.'
  return `I couldn't make that video. ${why} ${charged} ${next}`
}

/**
 * Andre, 15 Oct — a chat video that fails before its plan is shown tells the chat it asked in (staging:
 * "find that 2-hour Garry Tan video…" failed at research, was refunded, and the chat said nothing, so it
 * looked stuck). Once per video; a chat without its task or conversation, or a failed write, says
 * nothing (the row still carries the reason).
 */
export async function tellChatVideoFailed(
  service: SupabaseClient,
  reel: { id: string; client_workspace_id: string; conversation_id?: string | null; chat_request?: unknown },
  reason: string,
  /** ENG-1330 — the whole message, when it is a question rather than a failure (the 4K price). */
  message?: string,
): Promise<void> {
  const asked = reel.chat_request as { taskId?: unknown; postUrl?: unknown } | null
  const taskId = asked?.taskId
  if (!reel.conversation_id || typeof taskId !== 'string') return
  const { data } = await service.from('editorial_reels').select('chat_charge').eq('id', reel.id).maybeSingle()
  const status = ((data as { chat_charge?: { status?: unknown } | null } | null)?.chat_charge?.status as string | undefined) ?? null
  await createMessageStore(service as unknown as AgentMessageStoreClient).upsertTaskMessage({
    taskId,
    workspaceId: reel.client_workspace_id,
    conversationId: reel.conversation_id,
    eventKey: `video-failed:${reel.id}`,
    role: 'agent',
    content: message ?? videoFailedMessage(reason, status, typeof asked?.postUrl === 'string' && asked.postUrl !== ''),
    metadata: {},
  }).catch((error: unknown) => console.warn('[chat-reel] could not tell the chat the video failed', { reelId: reel.id, error: (error as Error).message }))
}

/**
 * ENG-1182 — the chat reel's piece exists: its charge is settled (kept). From here no failure path,
 * slot or sweep, refunds it — the chat already offers the reel.
 */
export async function settleChatReelCharge(service: SupabaseClient, reelId: string, contentOutputId: string): Promise<void> {
  const { data } = await service.from('editorial_reels').select('chat_charge').eq('id', reelId).maybeSingle()
  const charge = (data as { chat_charge?: Record<string, unknown> | null } | null)?.chat_charge
  const { error } = await service.from('editorial_reels')
    .update({ content_output_id: contentOutputId, ...(charge && charge.status === 'ok' ? { chat_charge: { ...charge, status: 'settled' } } : {}) })
    .eq('id', reelId)
  if (error) throw new Error(`chat reel settle failed: ${error.message}`)
}

/** Claim a chat reel for its make step (queued + making → making). Null when another slot has it. */
export async function claimChatReelForMake(service: SupabaseClient, reelId: string, now: Date): Promise<EditorialReelRow | null> {
  const { data: current } = await service.from('editorial_reels').select('attempts').eq('id', reelId).maybeSingle()
  const attempts = ((current as { attempts?: number } | null)?.attempts ?? 0) + 1
  const { data, error } = await service
    .from('editorial_reels')
    .update({ status: 'making', claimed_at: now.toISOString(), attempts, updated_at: now.toISOString() })
    .eq('id', reelId)
    .eq('origin', 'chat')
    .eq('status', 'queued')
    .eq('chat_stage', 'making')
    .select(REEL_COLUMNS)
    .maybeSingle()
  if (error) throw new Error(`chat reel claim failed: ${error.message}`)
  return (data as unknown as EditorialReelRow | null) ?? null
}
