/**
 * ENG-2213 — the Instagram caption a brand's ad video posts with.
 *
 * One place holds it: the video's post draft (`creator_video_social_drafts`, the same row the
 * Library's "Post your video" box saves). A caption added from the chat is saved there, so the chat,
 * the Library and Mission Control all open with the same words. With no saved caption, the ad's own
 * on-screen lines are the starting caption.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { readCaptionRecord } from '@/lib/ads/burn-ad-captions'
import { defaultCreatorVideoSocialDraft } from '@/lib/social/creator-video-contract'

const ID_CHUNK = 80

/** ENG-2344: how an automation card's line about its video's post caption starts. */
export const CAPTION_NOTE_PREFIX = 'Post caption: '

/**
 * ENG-2344: a caption is on the video now, so the automation that made it stops saying there is none (or
 * that one was cut). Best effort: the save is never undone by it.
 */
export async function clearCaptionNote(service: SupabaseClient, generationId: string): Promise<void> {
  try {
    const { error } = await service
      .from('automations')
      .update({ last_run_note: null })
      .eq('last_result_id', generationId)
      .like('last_run_note', `${CAPTION_NOTE_PREFIX}%`)
    if (error) throw new Error(error.message)
  } catch (error) {
    console.error('[ad-post-caption] the automation note was not cleared', { generationId, reason: error instanceof Error ? error.message : 'unknown' })
  }
}

/** The ad's on-screen lines as one caption, or '' when it has none. */
export function adCaptionFromOptions(options: unknown): string {
  const record = readCaptionRecord(options)
  if (!record) return ''
  return record.beats.map((beat) => beat.text).join(' ').trim()
}

/** A Mission Control piece that mirrors one ad video: its generation id, or null. */
export function mirroredAdGenerationId(content: unknown): string | null {
  if (!content || typeof content !== 'object') return null
  const row = content as { kind?: unknown; source_table?: unknown; source_generation_id?: unknown }
  if (row.kind !== 'agent_media' || row.source_table !== 'ai_video_generations') return null
  return typeof row.source_generation_id === 'string' && row.source_generation_id ? row.source_generation_id : null
}

/** Saved draft captions by generation id. A blank caption counts as none. */
export async function savedAdCaptions(service: SupabaseClient, ids: readonly string[]): Promise<Map<string, string>> {
  const saved = new Map<string, string>()
  const unique = [...new Set(ids)]
  for (let index = 0; index < unique.length; index += ID_CHUNK) {
    const chunk = unique.slice(index, index + ID_CHUNK)
    const { data, error } = await service
      .from('creator_video_social_drafts')
      .select('generation_id, caption')
      .in('generation_id', chunk)
    if (error) throw new Error(error.message)
    for (const row of data ?? []) {
      const item = row as { generation_id?: unknown; caption?: unknown }
      if (typeof item.generation_id === 'string' && typeof item.caption === 'string' && item.caption.trim()) {
        saved.set(item.generation_id, item.caption.trim())
      }
    }
  }
  return saved
}

/** Captions for ad videos: the saved one, else the ad's on-screen lines. */
export async function adPostCaptions(
  service: SupabaseClient,
  rows: ReadonlyArray<{ id: string; options: unknown }>,
): Promise<Map<string, string>> {
  const saved = await savedAdCaptions(service, rows.map((row) => row.id))
  return new Map(rows.map((row) => [row.id, saved.get(row.id) ?? adCaptionFromOptions(row.options)]))
}

/** The caption for one ad video, read the same way. '' when the video is not found. */
export async function adPostCaption(service: SupabaseClient, generationId: string): Promise<string> {
  const { data, error } = await service
    .from('ai_video_generations')
    .select('id, options')
    .eq('id', generationId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return ''
  const row = data as { id: string; options: unknown }
  return (await adPostCaptions(service, [row])).get(row.id) ?? ''
}

/** Starts a video's post draft with this caption. A draft that is already there is left as it is. */
async function startDraft(
  service: SupabaseClient,
  generationId: string,
  publisherId: string,
  caption: string,
  now: string,
): Promise<void> {
  const { error } = await service
    .from('creator_video_social_drafts')
    .upsert({
      ...defaultCreatorVideoSocialDraft(),
      caption,
      generation_id: generationId,
      publisher_id: publisherId,
      updated_at: now,
    }, { onConflict: 'generation_id', ignoreDuplicates: true })
  if (error) throw new Error(error.message)
}

/**
 * Saves the caption on the video's post draft. An existing draft keeps its channels, cover and
 * settings; only the caption changes. False when the video is not found in that brand.
 */
export async function saveAdPostCaption(
  service: SupabaseClient,
  generationId: string,
  caption: string,
  workspaceId: string,
): Promise<boolean> {
  // The video must belong to the brand the post is for.
  const { data: video, error: videoError } = await service
    .from('ai_video_generations')
    .select('id, publisher_id')
    .eq('id', generationId)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  if (videoError) throw new Error(videoError.message)
  const publisherId = (video as { publisher_id?: unknown } | null)?.publisher_id
  if (typeof publisherId !== 'string' || !publisherId) return false
  const now = new Date().toISOString()
  const { data: updated, error: updateError } = await service
    .from('creator_video_social_drafts')
    .update({ caption, updated_at: now })
    .eq('generation_id', generationId)
    .select('generation_id')
  if (updateError) throw new Error(updateError.message)
  if ((updated ?? []).length > 0) {
    await clearCaptionNote(service, generationId)
    return true
  }
  await startDraft(service, generationId, publisherId, caption, now)
  // A draft saved at the same moment (ignoreDuplicates kept it): put this caption on it.
  const { error: retryError } = await service
    .from('creator_video_social_drafts')
    .update({ caption, updated_at: now })
    .eq('generation_id', generationId)
  if (retryError) throw new Error(retryError.message)
  await clearCaptionNote(service, generationId)
  return true
}

/**
 * ENG-2320 — a remade ad starts with the caption saved on an earlier version of it. Only the caption: a
 * cover or a crop belongs to its own file. A remake that already has a draft is never touched, so a
 * person's caption stays and a repeat changes nothing. False when there is no caption to copy, or when
 * the two videos are not the same owner's, in that brand. Throws when a read or the write fails.
 */
export async function copyAdPostCaption(
  service: SupabaseClient,
  earlierId: string,
  remakeId: string,
  workspaceId: string,
): Promise<boolean> {
  const caption = (await savedAdCaptions(service, [earlierId])).get(earlierId)
  if (!caption) return false
  const { data, error } = await service
    .from('ai_video_generations')
    .select('id, publisher_id')
    .in('id', [earlierId, remakeId])
    .eq('client_workspace_id', workspaceId)
  if (error) throw new Error(error.message)
  const owners = new Map((data ?? []).map((row) => [row.id as string, row.publisher_id as string | null]))
  const publisherId = owners.get(remakeId)
  if (!publisherId || owners.get(earlierId) !== publisherId) return false
  await startDraft(service, remakeId, publisherId, caption, new Date().toISOString())
  return true
}
