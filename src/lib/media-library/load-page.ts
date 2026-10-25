import { isCreatorSocialPostingEnabled } from '@/lib/social/creator-video-contract'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { AI_VOICE_BUCKET } from '@/lib/ai/ai-voice-models'
import { mergeMediaItems, normalizeImage, normalizeVideo, normalizeVoice, normalizeSoundScene, normalizeMusic } from '@/lib/media-library/normalize'
import { AUDIO_SCENE_BUCKET } from '@/lib/ai/audio-scene-references'
import { getAudioSceneFeature } from '@/lib/ai/audio-scene-feature'
import { withPortraitReferencePreviews } from '@/lib/ai/byteplus-library'
import { withStudioImagePlayback, withStudioVideoPlayback } from '@/lib/storage/studio-signed-playback'
import { canonicalizeLibraryTimestamp, decodeCursor, encodeCursor, hasLibraryContinuation, isLibraryItemId, parseMediaLibraryFilters } from '@/lib/media-library/query'
import type { MediaLibraryItem, MediaMetadata, MediaType } from '@/lib/media-library/types'

type SourceKind = 'image' | 'video' | 'avatar' | 'voice' | 'sound-scene' | 'music' | 'story-voice' | 'reel-voice'
type Source = { type: MediaType; kind: SourceKind; query: any; socialEmbed?: boolean }

function missingSocialRelation(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return false
  return error.code === 'PGRST200' || error.code === 'PGRST205' || error.code === '42P01'
    || /creator_video_social/i.test(error.message ?? '')
}

/** ENG-1639 — why an `?item=` read found nothing: still being made, didn't finish, or not this person's / gone. */
export type LibraryItemMissing = 'not_ready' | 'failed' | 'not_found'

export type MediaLibraryPageResult =
  | { ok: true; items: MediaLibraryItem[]; nextCursor: string | null; missing?: LibraryItemMissing }
  | { ok: false; status: 400 | 401 | 500; error: string }

const ENDED_STATUSES = new Set(['failed', 'cancelled', 'canceled', 'error', 'expired', 'indeterminate'])

/**
 * ENG-1639 — the person's own row with this id that the Library leaves out, and why. Owner-scoped
 * like the page, so another person's item reads as `not_found`. A failed read is `not_found` too.
 */
async function libraryItemMissing(supabase: any, service: any, userId: string, itemId: string): Promise<LibraryItemMissing> {
  const own = (client: any, name: string, columns: string) => client.from(name).select(columns).eq('id', itemId).eq('publisher_id', userId).limit(1)
  const reads = await Promise.all([
    own(supabase, 'ai_image_generations', 'id,status,deleted_at'),
    own(supabase, 'ai_video_generations', 'id,status,credits_refunded'),
    own(supabase, 'ai_avatar_generations', 'id,status,credits_refunded'),
    own(supabase, 'ai_voice_generations', 'id,status,credits_refunded'),
    own(service, 'music_generations', 'id,status,credits_refunded'),
    own(service, 'audio_scene_generations', 'id,status,credits_refunded'),
  ])
  const row = reads.flatMap((read: { data?: unknown[] | null; error?: unknown }) => read.error ? [] : read.data ?? [])[0] as
    | { status?: string | null; deleted_at?: string | null; credits_refunded?: boolean | null } | undefined
  if (!row || row.deleted_at) return 'not_found'
  const status = (row.status ?? '').toLowerCase()
  if (ENDED_STATUSES.has(status) || row.credits_refunded === true) return 'failed'
  // A finished row the Library still leaves out (a switched-off source): nothing to open here.
  return status === 'completed' ? 'not_found' : 'not_ready'
}

function withCursor(query: any, type: MediaType, position: { createdAt: string; id: string } | undefined, newest: boolean, limit: number) {
  let paged = query
  if (position) {
    const createdAt = canonicalizeLibraryTimestamp(position.createdAt) ?? position.createdAt
    paged = newest
      ? paged.or(`created_at.lt.${createdAt},and(created_at.eq.${createdAt},id.lt.${position.id})`)
      : paged.or(`created_at.gt.${createdAt},and(created_at.eq.${createdAt},id.gt.${position.id})`)
  }
  return paged.order('created_at', { ascending: !newest }).order('id', { ascending: !newest }).limit(limit + 1)
}

function cursorPosition(createdAt: string, id: string) {
  return { createdAt: canonicalizeLibraryTimestamp(createdAt) ?? createdAt, id }
}

export async function loadMediaLibraryPage(searchParams: URLSearchParams): Promise<MediaLibraryPageResult> {
  // ENG-1639 — `?item=<id>` reads that one creation of the signed-in person, whatever its type and
  // however old, through the same owner-scoped queries and signing as a page. Filters and the
  // cursor are ignored: a `/dashboard/library?item=` link must open the item it names.
  const itemId = searchParams.get('item')?.toLowerCase() ?? null
  if (itemId !== null && !isLibraryItemId(itemId)) return { ok: false, status: 400, error: 'Invalid item' }
  const filters = itemId ? parseMediaLibraryFilters(new URLSearchParams()) : parseMediaLibraryFilters(searchParams)
  const cursor = itemId ? { v: 1 as const, positions: {}, fingerprint: filters.fingerprint } : decodeCursor(searchParams.get('cursor'), filters.fingerprint)
  if (!cursor) return { ok: false, status: 400, error: 'Invalid cursor' }
  const scoped = (query: any) => itemId ? query.eq('id', itemId) : query

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, status: 401, error: 'Unauthorized' }

  const socialEnabled = isCreatorSocialPostingEnabled()
  const socialFilter = socialEnabled ? filters.social ?? 'all' : 'all'
  const active: MediaType[] = socialFilter !== 'all' ? (filters.type === 'all' || filters.type === 'video' ? ['video'] : []) : filters.type === 'all' ? [...(['image', 'video', 'voice'] as const)] : [filters.type]
  const sources: Source[] = []
  const add = (type: MediaType, kind: SourceKind, query: any) => {
    sources.push({
      type,
      kind,
      query: withCursor(scoped(query), type, cursor.positions[type], filters.sort === 'newest', filters.limit),
    })
  }

  if (active.includes('image')) {
    add('image', 'image', (supabase.from('ai_image_generations' as never) as any)
      .select('id,publisher_id,prompt,created_at,status,image_url,storage_path,model,source,deleted_at')
      .eq('publisher_id', user.id)
      .neq('status', 'failed')
      .is('deleted_at', null))
  }
  const videoSelect = 'id,publisher_id,prompt,negative_prompt,options,created_at,status,video_url,storage_path,storage_provider,duration_sec,credits_refunded,credit_cost,usage_reconciliation_status,model,source,client_workspace_id,seedance_draft_role'
  const socialRelations = socialEnabled
    ? ',creator_video_social_drafts(generation_id),creator_video_social_posts(platform,status,url)' +
      (socialFilter === 'posted' ? ',social_match:creator_video_social_posts!inner(generation_id)' : socialFilter === 'not-posted' ? ',social_match:creator_video_social_posts(generation_id)' : '')
    : ''
  const videoGenerations = (includeSocial: boolean) => {
    let videoQuery = (supabase.from('ai_video_generations' as never) as any)
      .select(videoSelect + (includeSocial ? socialRelations : ''))
      .eq('publisher_id', user.id)
      .neq('status', 'failed')
    if (includeSocial && socialFilter !== 'all') videoQuery = videoQuery.is('client_workspace_id', null).eq('status', 'completed').or('seedance_draft_role.is.null,seedance_draft_role.neq.preview')
    if (includeSocial && (socialFilter === 'posted' || socialFilter === 'not-posted')) videoQuery = videoQuery.eq('social_match.status', 'completed')
    if (includeSocial && socialFilter === 'not-posted') videoQuery = videoQuery.is('social_match', null)
    if (includeSocial && socialFilter === 'drafts') videoQuery = videoQuery.not('creator_video_social_drafts', 'is', null)
    return scoped(videoQuery)
  }
  if (active.includes('video')) {
    sources.push({
      type: 'video',
      kind: 'video',
      socialEmbed: socialEnabled,
      query: withCursor(videoGenerations(socialEnabled), 'video', cursor.positions.video, filters.sort === 'newest', filters.limit),
    })
    if (socialFilter === 'all') add('video', 'avatar', (supabase.from('ai_avatar_generations' as never) as any)
      .select('id,script,created_at,status,video_url,duration_sec:final_duration_sec,credits_refunded')
      .eq('publisher_id', user.id)
      // ENG-1308: nothing updates AI Avatar rows any more, so only finished ones are real Library items.
      .eq('status', 'completed'))
  }
  if (active.includes('voice')) {
    const service = await createServiceClient()
    add('voice', 'music', service.from('music_generations')
      .select('id,publisher_id,brief,track_type,length,lyric_mode,provided_lyrics,generated_lyrics,created_at,status,output_path,output_duration_sec,credits_charged,credits_refunded,model')
      .eq('publisher_id', user.id)
      .eq('status', 'completed'))
    if (getAudioSceneFeature().soundScene) {
      add('voice', 'sound-scene', service.from('audio_scene_generations')
        .select('id,prompt,created_at,status,output_path,output_duration_sec,requested_duration_sec,credits_charged,credits_refunded,model')
        .eq('publisher_id', user.id)
        .eq('status', 'completed'))
    }
    add('voice', 'voice', (supabase.from('ai_voice_generations' as never) as any)
      .select('id,input_text,created_at,status,storage_path,duration_sec,credits_refunded,model,voice_id,voice_label')
      .eq('publisher_id', user.id)
      .neq('status', 'failed'))
    add('voice', 'story-voice', (supabase.from('story_scenes' as never) as any)
      .select('id,script_text,narration_audio_url,narration_status,created_at')
      .eq('publisher_id', user.id)
      .not('narration_audio_url', 'is', null)
      .neq('narration_status', 'failed'))
    add('voice', 'reel-voice', (supabase.from('ugc_reels' as never) as any)
      .select('id,script,voice_audio_path,status,created_at')
      .eq('publisher_id', user.id)
      .not('voice_audio_path', 'is', null)
      .neq('status', 'failed'))
  }

  const results = await Promise.all(sources.map(async (source) => ({ source, result: await source.query })))
  const socialEntry = results.find((entry) => entry.source.socialEmbed && missingSocialRelation(entry.result.error))
  if (socialEntry && socialFilter === 'all') {
    socialEntry.result = await withCursor(videoGenerations(false), 'video', cursor.positions.video, filters.sort === 'newest', filters.limit)
  }
  if (results.some(({ result }) => result.error)) {
    if (socialFilter !== 'all' && socialEntry && missingSocialRelation(socialEntry.result.error)) {
      return { ok: false, status: 500, error: 'Social posting is not ready yet.' }
    }
    return { ok: false, status: 500, error: 'Failed to load media library' }
  }
  for (const entry of results) {
    if (entry.source.kind === 'music') entry.result.data = (entry.result.data ?? []).filter((row: { publisher_id: string }) => row.publisher_id === user.id)
  }

  const service = await createServiceClient()
  await Promise.all(results.map(async (entry) => {
    if (entry.source.kind === 'image' && entry.result.data?.length) {
      entry.result.data = await withStudioImagePlayback(service, user, entry.result.data)
    }
    if (entry.source.kind === 'video' && entry.result.data?.length) {
      entry.result.data = await withPortraitReferencePreviews(
        service,
        await withStudioVideoPlayback(service, user, entry.result.data),
      )
    }
  }))

  const ids = results.flatMap(({ result }) => result.data ?? []).map((row: any) => row.id)
  const { data: metadataRows, error: metadataError } = ids.length
    ? await (supabase.from('media_asset_metadata' as never) as any)
      .select('media_type,generation_id,display_name,is_favorite')
      .eq('publisher_id', user.id)
      .in('generation_id', ids)
    : { data: [], error: null }
  if (metadataError) return { ok: false, status: 500, error: 'Failed to load media metadata' }

  const metadata = new Map<string, MediaMetadata>((metadataRows ?? []).map((row: any) => [`${row.media_type}:${row.generation_id}`, row]))
  const directVoiceRows = results.filter(({ source }) => source.kind === 'voice').flatMap(({ result }) => result.data ?? [])
  const voicePaths = directVoiceRows.map((row: any) => row.storage_path).filter(Boolean)
  const signedByPath = new Map<string, string>()
  const sceneRows = results.filter(({ source }) => source.kind === 'sound-scene').flatMap(({ result }) => result.data ?? [])
  const scenePaths = sceneRows.filter((row: { id: string; output_path?: string }) => row.output_path === `${user.id}/generations/${row.id}/output.mp3`).map((row: { output_path: string }) => row.output_path)
  const signedScenesByPath = new Map<string, string>()
  const musicRows = results.filter(({ source }) => source.kind === 'music').flatMap(({ result }) => result.data ?? [])
  const musicPaths = musicRows.filter((row: { id: string; output_path?: string }) => row.output_path === `${user.id}/music/${row.id}/output.mp3`).map((row: { output_path: string }) => row.output_path)
  const signedMusicByPath = new Map<string, string>()
  await Promise.all([
    (async () => {
      if (!musicPaths.length) return
      const { data, error } = await service.storage.from(AUDIO_SCENE_BUCKET).createSignedUrls(musicPaths, 3600)
      if (!error) for (const item of data ?? []) if (item.path && item.signedUrl) signedMusicByPath.set(item.path, item.signedUrl)
    })(),
    (async () => {
      if (!scenePaths.length) return
      const { data, error } = await service.storage.from(AUDIO_SCENE_BUCKET).createSignedUrls(scenePaths, 3600)
      if (!error) for (const item of data ?? []) if (item.path && item.signedUrl) signedScenesByPath.set(item.path, item.signedUrl)
    })(),
    (async () => {
      if (!voicePaths.length) return
      const { data } = await service.storage.from(AI_VOICE_BUCKET).createSignedUrls(voicePaths, 3600)
      for (const item of data ?? []) if (item.path && item.signedUrl) signedByPath.set(item.path, item.signedUrl)
    })(),
  ])

  const normalizedItems = results.flatMap(({ source, result }) => (result.data ?? []).map((row: any) => {
    const itemMetadata = metadata.get(`${source.type}:${row.id}`) ?? null
    if (source.kind === 'image') return normalizeImage(row, itemMetadata)
    if (source.kind === 'video') return normalizeVideo(row, itemMetadata)
    if (source.kind === 'avatar') {
      return normalizeVideo({
        ...row,
        prompt: row.script,
        model: 'AI Avatar',
        options: null,
      }, itemMetadata)
    }
    if (source.kind === 'voice') {
      return normalizeVoice(row, itemMetadata, row.storage_path ? signedByPath.get(row.storage_path) ?? null : null)
    }
    if (source.kind === 'sound-scene') {
      return normalizeSoundScene(row, itemMetadata, signedScenesByPath.get(row.output_path) ?? null)
    }
    if (source.kind === 'music') {
      return normalizeMusic(row, itemMetadata, signedMusicByPath.get(row.output_path) ?? null)
    }
    if (source.kind === 'story-voice') {
      return { ...normalizeVoice({
        id: row.id,
        input_text: row.script_text ?? 'Story narration',
        created_at: row.created_at,
        // ENG-1308: the query keeps rows with audio only, and nothing updates them any more.
        status: row.narration_audio_url ? 'completed' : row.narration_status,
        duration_sec: null,
        credits_refunded: false,
        model: 'Story Studio narration',
      }, itemMetadata, row.narration_audio_url), audioSourceKind: 'story-voice' as const }
    }
    return { ...normalizeVoice({
      id: row.id,
      input_text: row.script ?? 'Reel voiceover',
      created_at: row.created_at,
      status: row.voice_audio_path ? 'completed' : row.status,
      duration_sec: null,
      credits_refunded: false,
      model: 'Reels voiceover',
    }, itemMetadata, row.voice_audio_path
      ? supabase.storage.from('ai_videos').getPublicUrl(row.voice_audio_path).data.publicUrl
      : null), audioSourceKind: 'reel-voice' as const }
  }))

  const matchingItems = normalizedItems
    .filter((item) => !filters.favorite || item.isFavorite)
    .filter((item) => !filters.query || `${item.title} ${item.prompt ?? ''}`.toLowerCase().includes(filters.query.toLowerCase()))
  const items = mergeMediaItems(matchingItems, filters.sort).slice(0, filters.limit)
  const positions = { ...cursor.positions }

  for (const type of active) {
    const emitted = items.filter((item) => item.type === type).at(-1)
    if (emitted) {
      positions[type] = cursorPosition(emitted.createdAt, emitted.id)
      continue
    }

    const matchesForType = matchingItems.filter((item) => item.type === type)
    const scannedForType = mergeMediaItems(normalizedItems.filter((item) => item.type === type), filters.sort)
    if (matchesForType.length === 0 && scannedForType.length > filters.limit) {
      const lastScanned = scannedForType[filters.limit - 1]
      positions[type] = cursorPosition(lastScanned.createdAt, lastScanned.id)
    }
  }

  if (itemId) {
    const found = items.filter((item) => item.id === itemId)
    if (found.length > 0) return { ok: true, items: found, nextCursor: null }
    return { ok: true, items: [], nextCursor: null, missing: await libraryItemMissing(supabase, service, user.id, itemId) }
  }

  const sourceHasMore = results.some(({ result }) => (result.data ?? []).length > filters.limit)
  const hasMore = hasLibraryContinuation({ sourceHasMore, emitted: items.length, unEmittedMatches: matchingItems.length })
  return {
    ok: true,
    items,
    nextCursor: hasMore ? encodeCursor({ v: 1, positions, fingerprint: filters.fingerprint }) : null,
  }
}
