/**
 * ENG-1032 — `editorial_reels`, one row per morning video. See the migration for why it exists.
 * Service-role only: every reader and writer here is the server.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import type { LedgerLink } from '@/lib/ai/openrouter-cost-ledger'
import type { ReelLayoutPart } from './reel-layout-parts'
import type { ReelCostRef } from './reel-watch'

export type ReelStatus = 'queued' | 'making' | 'ready' | 'failed' | 'skipped'
/** Where a reposted clip comes from. ENG-1170 added X. */
export type ReelSourcePlatform = 'instagram' | 'tiktok' | 'x'
/** ENG-1617 — whom a reel credits: a clean copy found on YouTube may be the original creator's. */
export type ReelCreditPlatform = ReelSourcePlatform | 'youtube'

/** The reason a video is skipped when its story was dropped, swapped out or cancelled. */
export const STORY_GONE_REASON = 'This story was dropped, so its video is not made.'

/** ENG-1176 — a montage cuts 2 to 5 clips of one story into one reel (the lead and up to 4 more). */
export const MONTAGE_MAX_CLIPS = 5

/** ENG-1176 — one clip of a montage, as the finished reel used it. */
export interface MontageClipRecord {
  account: string
  platform: ReelCreditPlatform
  post_url: string
  /** Seconds inside that clip. */
  start: number
  end: number
}

/**
 * ENG-1141 — what a reel's spend is written against: a morning reel's plan item, a chat reel's agent
 * task (kept in `chat_request.taskId` at insert; the row has no task column).
 */
export function reelLedgerLink(reel: { plan_item_id?: string | null; chat_request?: object | null }): LedgerLink {
  const taskId = (reel.chat_request as { taskId?: unknown } | null | undefined)?.taskId
  return {
    planItemId: reel.plan_item_id ?? null,
    taskId: typeof taskId === 'string' && taskId ? taskId : null,
  }
}

/** ENG-1181 — a morning reel belongs to a plan item; a chat reel to a conversation (no plan). */
export type ReelOrigin = 'morning' | 'chat'

export interface EditorialReelRow {
  id: string
  plan_item_id: string
  plan_id: string
  client_workspace_id: string
  plan_date: string
  status: ReelStatus
  source_post_url: string
  platform: ReelCreditPlatform
  account: string
  source_caption: string | null
  source_seconds: number | null
  source_width: number | null
  source_height: number | null
  window_start: number | null
  window_end: number | null
  window_reason: string | null
  trim_checked: boolean | null
  trim_adjustments: string[]
  analysis: Record<string, unknown> | null
  headline: string | null
  /** ENG-1625 — the line of context under the headline (null = none). */
  context_line?: string | null
  caption: string | null
  headline_note: string | null
  template: string | null
  layout: Record<string, unknown> | null
  content_output_id: string | null
  video_url: string | null
  cover_url: string | null
  cover_seconds: number | null
  cost_refs: Array<{ provider: string; external_id: string | null; cost_usd: number | null; recorded: boolean }>
  attempts: number
  error: string | null
  claimed_at: string | null
  made_at: string | null
  created_at: string
  updated_at: string
  /** ENG-1039 — the downloaded source, kept so an edit re-renders without a second paid download. */
  source_storage_path: string | null
  source_storage_provider: string | null
  source_video_url: string | null
  /** ENG-1039 — a reviewer's pending change (see {@link ReelEdit}); null when none is waiting. */
  edit: ReelEdit | null
  /** ENG-1039 — why the last change could not be made; the previous video stays. */
  edit_error: string | null
  version: number
  /** ENG-1171 — the watched candidate this reel is made from (its kept download and watch). */
  candidate_id: string | null
  origin: ReelOrigin
  /** ENG-1181 — a chat reel's conversation and the person who asked for it. */
  conversation_id: string | null
  requested_by: string | null
  /** ENG-1182 — a chat reel's request, its usage charge (for the refund) and its step. */
  chat_request: Record<string, unknown> | null
  chat_charge: Record<string, unknown> | null
  chat_stage: 'finding' | 'making' | 'planning' | 'plan_ready' | null
  /** ENG-1176 — the other watched clips cut in after the lead (`candidate_id`), in order. */
  montage_candidate_ids: string[] | null
  /** ENG-1176 — what the finished montage used, per clip (every creator is credited in the caption). */
  montage_clips: MontageClipRecord[] | null
  /** ENG-1177 — the cover is the AI-cleaned frame (sent to Instagram as the cover image). */
  cover_cleaned: boolean | null
  /** ENG-1177 — the card's line about the cover. */
  cover_note: string | null
  /** ENG-1177 — the cleaned cover frame (before the brand layer), kept for later changes; its time in the kept source; what was cleared. */
  cover_source_path: string | null
  cover_source_seconds: number | string | null
  cover_cleared: { bands: Array<{ top: number; bottom: number }>; corners: Array<'top_left' | 'top_right' | 'bottom_left' | 'bottom_right'> } | null
  /** ENG-1175 — the learned style it was made in; null = the built-in named in `template`. */
  style_id: string | null
  /** ENG-1288 — the video style (kit) a morning reel was drawn in; null = the reel look. */
  kit_ref?: string | null
  /** ENG-1202 — the spoken words, kept once transcribed (see `SubtitleWordsCache`). */
  subtitle_words?: unknown
  /** ENG-1858 — parts of the finished reel drawn in another layout than its template's (read with `storedLayoutParts`). */
  layout_parts?: unknown
}

/** ENG-1039 — what a reviewer asked to change. Applied by the next making slot. */
export type ReelEdit =
  | { kind: 'headline'; headline: string; requested_by: string; requested_at: string }
  /** ENG-1625 — a new line of context under the headline; empty = take it off. */
  | { kind: 'context'; context: string; requested_by: string; requested_at: string }
  | { kind: 'trim'; start: number; end: number; requested_by: string; requested_at: string }
  /**
   * `url` is the original post (provenance and the credit). ENG-569: `storage_path` is a file the
   * reviewer uploaded instead (a post Instagram would not let us download); `account` is whose it is
   * when the link does not name them.
   */
  | { kind: 'swap'; url: string; storage_path?: string; account?: string; /** ENG-1503 — one of the day's watched clips. */ candidate_id?: string; requested_by: string; requested_at: string }
  /** ENG-1175 — re-make the finished video in another of the brand's styles (`builtin:<template>` or a learned style's id). */
  | { kind: 'style'; ref: string; requested_by: string; requested_at: string }
  /**
   * ENG-1846 — several of the small changes at once, made in ONE re-render (Amna: "edit all elements in
   * one go"). Only the parts the reviewer changed are present; at least two are (one is stored as its own kind).
   */
  | { kind: 'changes'; headline?: string; context?: string; trim?: { start: number; end: number }; style?: string; layout?: ReelLayoutPart[]; requested_by: string; requested_at: string }
  /** ENG-1858 — parts of the reel in another of its template's layouts (the whole list; empty = the template's own throughout). */
  | { kind: 'layout'; parts: ReelLayoutPart[]; requested_by: string; requested_at: string }

/** ENG-1846 — the small changes an edit asks for, whichever shape it was stored in. A swap has none. */
export type ReelEditParts = { headline?: string; context?: string; trim?: { start: number; end: number }; style?: string; layout?: ReelLayoutPart[] }

export function reelEditParts(edit: ReelEdit | null | undefined): ReelEditParts {
  if (!edit) return {}
  switch (edit.kind) {
    case 'headline': return { headline: edit.headline }
    case 'context': return { context: edit.context }
    case 'trim': return { trim: { start: edit.start, end: edit.end } }
    case 'style': return { style: edit.ref }
    case 'layout': return { layout: edit.parts }
    case 'changes': return {
      ...(edit.headline !== undefined ? { headline: edit.headline } : {}),
      ...(edit.context !== undefined ? { context: edit.context } : {}),
      ...(edit.trim ? { trim: edit.trim } : {}),
      ...(edit.style !== undefined ? { style: edit.style } : {}),
      ...(edit.layout ? { layout: edit.layout } : {}),
    }
    default: return {}
  }
}

export const REEL_COLUMNS = `
  id, plan_item_id, plan_id, client_workspace_id, plan_date, status, source_post_url, platform, account,
  source_caption, source_seconds, source_width, source_height, window_start, window_end, window_reason,
  trim_checked, trim_adjustments, analysis, headline, context_line, caption, headline_note, template, layout,
  content_output_id, video_url, cover_url, cover_seconds, cost_refs, attempts, error, claimed_at,
  made_at, created_at, updated_at, source_storage_path, source_storage_provider, source_video_url,
  edit, edit_error, version, candidate_id, style_id, montage_candidate_ids, montage_clips, cover_cleaned, cover_note, cover_source_path, cover_source_seconds, cover_cleared, origin, conversation_id, requested_by, chat_request, chat_charge, chat_stage, subtitle_words, kit_ref, layout_parts
`

export function costRefRows(refs: readonly ReelCostRef[]): EditorialReelRow['cost_refs'] {
  return refs.map((ref) => ({ provider: ref.provider, external_id: ref.externalId, cost_usd: ref.costUsd, recorded: ref.recorded }))
}

export interface NewReel {
  planItemId: string
  planId: string
  workspaceId: string
  planDate: string
  sourcePostUrl: string
  platform: ReelCreditPlatform
  account: string
  sourceCaption: string | null
  sourceSeconds: number | null
  candidateId?: string | null
  /** ENG-1176 — the other clips cut in after the lead. */
  montageCandidateIds?: readonly string[]
}

/** One row per video item. A second insert for the same item is a no-op (`plan_item_id` UNIQUE). */
export async function insertReels(service: SupabaseClient, reels: readonly NewReel[]): Promise<EditorialReelRow[]> {
  if (reels.length === 0) return []
  const { data, error } = await service
    .from('editorial_reels')
    .upsert(
      reels.map((reel) => ({
        plan_item_id: reel.planItemId,
        plan_id: reel.planId,
        client_workspace_id: reel.workspaceId,
        plan_date: reel.planDate,
        source_post_url: reel.sourcePostUrl,
        platform: reel.platform,
        account: reel.account,
        source_caption: reel.sourceCaption,
        source_seconds: reel.sourceSeconds,
        candidate_id: reel.candidateId ?? null,
        // ENG-2343 — always sent: in one upsert, a row without it is sent as null beside a row that has it (the column is NOT NULL).
        montage_candidate_ids: reel.montageCandidateIds ?? [],
      })),
      { onConflict: 'plan_item_id', ignoreDuplicates: true },
    )
    .select(REEL_COLUMNS)
  if (error) throw new Error(`editorial_reels insert failed: ${error.message}`)
  return (data ?? []) as unknown as EditorialReelRow[]
}

/** Claim a queued reel for making. Null when another worker has it, or it is no longer queued. */
export async function claimReel(service: SupabaseClient, reelId: string, now: Date): Promise<EditorialReelRow | null> {
  const { data: current } = await service.from('editorial_reels').select('attempts').eq('id', reelId).maybeSingle()
  const attempts = ((current as { attempts?: number } | null)?.attempts ?? 0) + 1
  const { data, error } = await service
    .from('editorial_reels')
    .update({ status: 'making', claimed_at: now.toISOString(), attempts, updated_at: now.toISOString() })
    .eq('id', reelId)
    .eq('status', 'queued')
    // ENG-1181 — the morning maker never claims a chat reel (chat makes its own, B1).
    .eq('origin', 'morning')
    .select(REEL_COLUMNS)
    .maybeSingle()
  if (error) throw new Error(`editorial_reels claim failed: ${error.message}`)
  return (data as unknown as EditorialReelRow | null) ?? null
}

export async function updateReel(service: SupabaseClient, reelId: string, patch: Partial<EditorialReelRow>): Promise<void> {
  const { error } = await service
    .from('editorial_reels')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', reelId)
  if (error) throw new Error(`editorial_reels update failed: ${error.message}`)
}

export async function listReelsForPlan(service: SupabaseClient, planId: string): Promise<EditorialReelRow[]> {
  const { data, error } = await service.from('editorial_reels').select(REEL_COLUMNS).eq('plan_id', planId)
  if (error) throw new Error(`editorial_reels read failed: ${error.message}`)
  return (data ?? []) as unknown as EditorialReelRow[]
}

export async function getReelForItem(service: SupabaseClient, itemId: string): Promise<EditorialReelRow | null> {
  const { data, error } = await service.from('editorial_reels').select(REEL_COLUMNS).eq('plan_item_id', itemId).maybeSingle()
  if (error) throw new Error(`editorial_reels read failed: ${error.message}`)
  return (data as unknown as EditorialReelRow | null) ?? null
}
