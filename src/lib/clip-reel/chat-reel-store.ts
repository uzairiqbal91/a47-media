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

import { refundWorkspaceCharge, type WorkspaceChargeResult } from '@/lib/usage/workspace-billing'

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
  chatCharge?: unknown
  chatStage?: 'finding' | 'making' | null
}

export async function insertChatReel(service: SupabaseClient, reel: NewChatReel): Promise<ChatReelRow> {
  const { data, error } = await service
    .from('editorial_reels')
    .insert({
      ...(reel.id ? { id: reel.id } : {}),
      ...(reel.chatRequest ? { chat_request: reel.chatRequest } : {}),
      ...(reel.chatCharge ? { chat_charge: reel.chatCharge } : {}),
      ...(reel.chatStage ? { chat_stage: reel.chatStage } : {}),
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
 * ENG-1182 — the chat reel's usage charge, given back when no reel comes of it. Recorded on the row
 * as refunded, so a second failure path never refunds twice. Best effort (logged).
 */
export async function refundChatReel(service: SupabaseClient, reel: { id: string; chat_charge: WorkspaceChargeResult | { status: 'refunded' } | null }, why: string): Promise<void> {
  const charge = reel.chat_charge
  if (!charge || charge.status !== 'ok' || charge.alreadyCharged) return
  // Marked first: a refund that runs twice would give back usage that was never taken.
  const { data: marked } = await service
    .from('editorial_reels')
    .update({ chat_charge: { ...charge, status: 'refunded' } })
    .eq('id', reel.id)
    .eq('chat_charge->>status', 'ok')
    .select('id')
    .maybeSingle()
  if (!marked) return
  const refunded = await refundWorkspaceCharge(service, charge, `Chat reel refund — ${why}`).catch((error: unknown) => {
    console.error('[chat-reel] refund failed', { reelId: reel.id, error: (error as Error).message })
    return false
  })
  // A refund that did not go through is put back, so the sweep gives it back later — never "refunded"
  // with nothing returned.
  if (!refunded) await service.from('editorial_reels').update({ chat_charge: charge }).eq('id', reel.id)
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
