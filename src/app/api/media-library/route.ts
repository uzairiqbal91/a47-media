import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { AI_VOICE_BUCKET } from '@/lib/ai/ai-voice-models'
import { mergeMediaItems, normalizeImage, normalizeVideo, normalizeVoice } from '@/lib/media-library/normalize'
import { decodeCursor, encodeCursor, hasLibraryContinuation, parseMediaLibraryFilters } from '@/lib/media-library/query'
import type { MediaLibraryItem, MediaMetadata, MediaType } from '@/lib/media-library/types'

const tableFor: Record<MediaType, string> = { image: 'ai_image_generations', video: 'ai_video_generations', voice: 'ai_voice_generations' }
const rowSelect: Record<MediaType, string> = {
  image: 'id,prompt,created_at,status,image_url,model,source,deleted_at',
  video: 'id,prompt,negative_prompt,options,created_at,status,video_url,duration_sec,credits_refunded,model,source',
  voice: 'id,input_text,created_at,status,storage_path,duration_sec,credits_refunded,model',
}
export async function GET(request: NextRequest) {
  const filters = parseMediaLibraryFilters(request.nextUrl.searchParams)
  const cursor = decodeCursor(request.nextUrl.searchParams.get('cursor'), filters.fingerprint)
  if (!cursor) return NextResponse.json({ error: 'Invalid cursor' }, { status: 400 })
  const supabase = await createClient(); const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const active = filters.type === 'all' ? [...(['image', 'video', 'voice'] as const)] : [filters.type]
  const sources = await Promise.all(active.map(async type => {
    let query = (supabase.from(tableFor[type] as never) as any)
      .select(rowSelect[type])
      .eq('publisher_id', user.id)
      .neq('status', 'failed')
    // Voice rows have no `source` column; image/video galleries expose only
    // personal studio output, never Story Studio-owned generations.
    if (type === 'image') query = query.is('deleted_at', null).is('source', null)
    if (type === 'video') query = query.is('source', null)
    const position = cursor.positions[type]
    if (position) query = filters.sort === 'newest'
      ? query.or(`created_at.lt.${position.createdAt},and(created_at.eq.${position.createdAt},id.lt.${position.id})`)
      : query.or(`created_at.gt.${position.createdAt},and(created_at.eq.${position.createdAt},id.gt.${position.id})`)
    return query.order('created_at', { ascending: filters.sort === 'oldest' }).order('id', { ascending: filters.sort === 'oldest' }).limit(filters.limit + 1)
  }))
  if (sources.some((result: any) => result.error)) return NextResponse.json({ error: 'Failed to load media library' }, { status: 500 })
  const ids = sources.flatMap((result: any) => result.data ?? []).map((row: any) => row.id)
  const { data: metadataRows, error: metadataError } = ids.length ? await (supabase.from('media_asset_metadata' as never) as any).select('media_type,generation_id,display_name,is_favorite').eq('publisher_id', user.id).in('generation_id', ids) : { data: [], error: null }
  if (metadataError) return NextResponse.json({ error: 'Failed to load media metadata' }, { status: 500 })
  const metadata = new Map<string, MediaMetadata>((metadataRows ?? []).map((row: any) => [`${row.media_type}:${row.generation_id}`, row]))
  const voiceRows = sources[active.indexOf('voice' as MediaType)]?.data ?? []
  const voicePaths = voiceRows.map((row: any) => row.storage_path).filter(Boolean)
  const signedByPath = new Map<string, string>()
  if (voicePaths.length) { const service = await createServiceClient(); const { data } = await service.storage.from(AI_VOICE_BUCKET).createSignedUrls(voicePaths, 3600); for (const item of data ?? []) if (item.path && item.signedUrl) signedByPath.set(item.path, item.signedUrl) }
  const sourceItems: MediaLibraryItem[][] = sources.map((result: any, index: number) => (result.data ?? []).map((row: any) => {
    const type = active[index]; const itemMetadata = metadata.get(`${type}:${row.id}`) ?? null
    if (type === 'image') return normalizeImage(row, itemMetadata)
    if (type === 'video') return normalizeVideo(row, itemMetadata)
    return normalizeVoice(row, itemMetadata, row.storage_path ? signedByPath.get(row.storage_path) ?? null : null)
  })).map((items: MediaLibraryItem[]) => items.filter((item: MediaLibraryItem) => !filters.favorite || item.isFavorite).filter((item: MediaLibraryItem) => !filters.query || `${item.title} ${item.prompt ?? ''}`.toLowerCase().includes(filters.query.toLowerCase())))
  const items = mergeMediaItems(sourceItems.flat(), filters.sort).slice(0, filters.limit)
  const positions = { ...cursor.positions }
  for (const type of active) {
    const emitted = items.filter(item => item.type === type).at(-1)
    if (emitted) positions[type] = { createdAt: emitted.createdAt, id: emitted.id }
    // A full source page with no match has been inspected; consume the first
    // `limit` nonmatches so the continuation cannot repeat it forever.
    else if ((sources[active.indexOf(type)]?.data ?? []).length > filters.limit) {
      const lastScanned = (sources[active.indexOf(type)].data as any[])[filters.limit - 1]
      positions[type] = { createdAt: lastScanned.created_at, id: lastScanned.id }
    }
  }
  const hasMore = hasLibraryContinuation({ sourceHasMore: sources.some((result: any) => (result.data ?? []).length > filters.limit), emitted: items.length, unEmittedMatches: sourceItems.flat().length })
  return NextResponse.json({ items, nextCursor: hasMore ? encodeCursor({ v: 1, positions, fingerprint: filters.fingerprint }) : null })
}
