import type { SupabaseClient } from '@supabase/supabase-js'
import { imageObjectPathForSign, videoObjectPathForSign } from '@/lib/storage/studio-signed-playback'
import { newShareCode, sharePath } from './code'

/** Most live links one person may have at once (Ken, 11 Oct). Also enforced in `share_link_turn_on`. */
export const SHARE_LINK_LIMIT = 200

export type ShareTarget = { kind: 'video'; id: string } | { kind: 'image'; id: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Exactly one of `videoId` / `imageId`, as a UUID. */
export function shareTargetFrom(input: { videoId?: unknown; imageId?: unknown }): ShareTarget | null {
  const { videoId, imageId } = input
  const hasVideo = videoId !== undefined && videoId !== null && videoId !== ''
  const hasImage = imageId !== undefined && imageId !== null && imageId !== ''
  if (hasVideo === hasImage) return null
  const id = hasVideo ? videoId : imageId
  if (typeof id !== 'string' || !UUID.test(id)) return null
  return { kind: hasVideo ? 'video' : 'image', id: id.toLowerCase() }
}

const noun = (kind: ShareTarget['kind']) => (kind === 'video' ? 'video' : 'image')

/** What the owner sees when a link cannot be turned on (Fish's signed copy, ENG-1203). */
export type ShareRefusal = 'limit' | 'not_ready' | 'not_in_storage' | 'blocked'

export function shareRefusalMessage(reason: ShareRefusal, kind: ShareTarget['kind']): string {
  if (reason === 'limit') {
    // Andre, 28 Nov: v1 has no "Link on" filter yet, so the message says how to turn one off.
    return `You have ${SHARE_LINK_LIMIT} live links, the most at once. Turn one off to share this ${noun(kind)}: ` +
      'open a video or image you shared, choose Share link, and switch off “Anyone with the link”.'
  }
  if (reason === 'not_ready') return `You can share this ${noun(kind)} once it's finished.`
  if (reason === 'blocked') return `This ${noun(kind)} can't be shared by link.`
  // Fish's copy said "older": TOS can also hold a new video, so it is left out.
  return `This ${noun(kind)} can't be shared by link. Download it to share the file.`
}

export type ShareLinkView = { id: string; code: string; path: string; createdAt: string }

export type TurnOnResult =
  | { status: 'on'; link: ShareLinkView; created: boolean }
  | { status: 'not_found' }
  | { status: 'refused'; reason: ShareRefusal; message: string }

/**
 * Turn the link of one of the owner's creations on. `ownerId` is the signed-in person, never a
 * request field. Only a finished creation in our own storage can be shared; the database function
 * re-checks ownership and the 200 limit under a per-owner lock.
 */
export async function turnShareLinkOn(service: SupabaseClient, ownerId: string, target: ShareTarget): Promise<TurnOnResult> {
  const check = await shareableNow(service, ownerId, target)
  if (check !== 'ok') {
    return check === 'not_found' ? { status: 'not_found' } : { status: 'refused', reason: check, message: shareRefusalMessage(check, target.kind) }
  }

  const { data, error } = await service.rpc('share_link_turn_on', {
    p_owner: ownerId,
    p_video_id: target.kind === 'video' ? target.id : null,
    p_image_id: target.kind === 'image' ? target.id : null,
    p_code: newShareCode(),
  })
  if (error) throw new Error(`share_link_turn_on failed: ${error.message}`)
  const row = (Array.isArray(data) ? data[0] : data) as
    | { outcome: string; link_id: string | null; link_code: string | null; link_created_at: string | null }
    | undefined
  if (!row) throw new Error('share_link_turn_on returned nothing')
  if (row.outcome === 'not_found') return { status: 'not_found' }
  if (row.outcome === 'limit' || row.outcome === 'blocked') {
    return { status: 'refused', reason: row.outcome, message: shareRefusalMessage(row.outcome, target.kind) }
  }
  if ((row.outcome === 'created' || row.outcome === 'existing') && row.link_id && row.link_code && row.link_created_at) {
    return {
      status: 'on',
      created: row.outcome === 'created',
      link: { id: row.link_id, code: row.link_code, path: sharePath(row.link_code), createdAt: row.link_created_at },
    }
  }
  throw new Error(`share_link_turn_on: unexpected outcome ${row.outcome}`)
}

async function shareableNow(
  service: SupabaseClient,
  ownerId: string,
  target: ShareTarget,
): Promise<'ok' | 'not_found' | 'not_ready' | 'not_in_storage'> {
  if (target.kind === 'video') {
    const { data, error } = await service
      .from('ai_video_generations')
      .select('id, publisher_id, status, storage_path, storage_provider, video_url')
      .eq('id', target.id)
      .eq('publisher_id', ownerId)
      .maybeSingle()
    if (error) throw new Error(`share: video lookup failed: ${error.message}`)
    if (!data) return 'not_found'
    if (data.status !== 'completed') return 'not_ready'
    return videoObjectPathForSign(data) ? 'ok' : 'not_in_storage'
  }
  const { data, error } = await service
    .from('ai_image_generations')
    .select('id, publisher_id, status, storage_path, image_url')
    .eq('id', target.id)
    .eq('publisher_id', ownerId)
    .is('deleted_at', null)
    .maybeSingle()
  if (error) throw new Error(`share: image lookup failed: ${error.message}`)
  if (!data) return 'not_found'
  if (data.status !== 'completed') return 'not_ready'
  return imageObjectPathForSign(data) ? 'ok' : 'not_in_storage'
}

/**
 * The live link of one creation (null when off) and how many live links the owner has, counted as
 * `share_link_turn_on` counts them: not expired, and not on a deleted picture.
 */
export async function readShareState(
  service: SupabaseClient,
  ownerId: string,
  target: ShareTarget,
  now: Date = new Date(),
): Promise<{ link: ShareLinkView | null; liveCount: number; limit: number }> {
  const { data, error } = await service
    .from('share_links')
    .select('id, code, created_at, expires_at, video_id, image_id')
    .eq('owner_id', ownerId)
    .is('disabled_at', null)
  if (error) throw new Error(`share state lookup failed: ${error.message}`)
  const rows = ((data ?? []) as Array<{
    id: string; code: string; created_at: string; expires_at: string | null; video_id: string | null; image_id: string | null
  }>).filter((row) => !(row.expires_at && Date.parse(row.expires_at) <= now.getTime()))

  const imageIds = [...new Set(rows.flatMap((row) => row.image_id ?? []))]
  const deleted = new Set<string>()
  if (imageIds.length > 0) {
    const { data: gone, error: goneError } = await service
      .from('ai_image_generations')
      .select('id')
      .in('id', imageIds)
      .not('deleted_at', 'is', null)
    if (goneError) throw new Error(`share state picture lookup failed: ${goneError.message}`)
    for (const row of (gone ?? []) as Array<{ id: string }>) deleted.add(row.id)
  }
  const live = rows.filter((row) => !(row.image_id && deleted.has(row.image_id)))
  const mine = live.find((row) => (target.kind === 'video' ? row.video_id : row.image_id) === target.id)
  return {
    link: mine ? { id: mine.id, code: mine.code, path: sharePath(mine.code), createdAt: mine.created_at } : null,
    liveCount: live.length,
    limit: SHARE_LINK_LIMIT,
  }
}

/**
 * Turn a link off. The row stays (disabled), so its code never opens anything again; turning the
 * link on later makes a new code (Andre, 28 Nov). Only the owner's own link; off twice is fine.
 */
export async function turnShareLinkOff(service: SupabaseClient, ownerId: string, linkId: string): Promise<'off' | 'not_found'> {
  if (!UUID.test(linkId)) return 'not_found'
  const nowIso = new Date().toISOString()
  const { data, error } = await service
    .from('share_links')
    .update({ disabled_at: nowIso, disabled_by: ownerId, disabled_reason: 'owner', updated_at: nowIso })
    .eq('id', linkId)
    .eq('owner_id', ownerId)
    .is('disabled_at', null)
    .select('id')
  if (error) throw new Error(`share link turn off failed: ${error.message}`)
  if ((data ?? []).length > 0) return 'off'
  const { data: existing, error: readError } = await service
    .from('share_links')
    .select('id')
    .eq('id', linkId)
    .eq('owner_id', ownerId)
    .maybeSingle()
  if (readError) throw new Error(`share link lookup failed: ${readError.message}`)
  return existing ? 'off' : 'not_found'
}
