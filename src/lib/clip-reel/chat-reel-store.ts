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
  workspaceId: string
  /** The person who asked in chat. */
  requestedBy: string
  conversationId: string | null
  sourcePostUrl: string
  platform: ReelSourcePlatform
  account: string
  sourceCaption?: string | null
  sourceSeconds?: number | null
}

export async function insertChatReel(service: SupabaseClient, reel: NewChatReel): Promise<ChatReelRow> {
  const { data, error } = await service
    .from('editorial_reels')
    .insert({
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
