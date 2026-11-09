import { AI_VOICE_BUCKET } from '@/lib/ai/ai-voice-models'
import type { MediaLibrary, DeskReadResult } from '@/lib/api/v1/desk-read-schemas'
import { mediaLibrarySchema } from '@/lib/api/v1/desk-read-schemas'
import { mergeMediaItems, normalizeImage, normalizeVideo, normalizeVoice } from '@/lib/media-library/normalize'
import {
  canonicalizeLibraryTimestamp,
  decodeCursor,
  encodeCursor,
  hasLibraryContinuation,
} from '@/lib/media-library/query'
import type { MediaLibraryFilters, MediaLibraryItem, MediaType } from '@/lib/media-library/types'
import { mediaTypes } from '@/lib/media-library/types'
import { withStudioImagePlayback, withStudioVideoPlayback } from '@/lib/storage/studio-signed-playback'
import type { createServiceClient } from '@/lib/supabase/server'

type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>

type LibraryResult = { data: unknown[] | null; error: unknown }

type LibraryQuery = {
  neq: (column: string, value: string) => LibraryQuery
  or: (filter: string) => LibraryQuery
  order: (column: string, options: { ascending: boolean }) => LibraryQuery
  limit: (count: number) => PromiseLike<LibraryResult>
}

type Source = { type: MediaType; kind: 'image' | 'video' | 'voice'; query: PromiseLike<LibraryResult> }

export function mediaLibraryFingerprint(type: MediaType | 'all', includeFailed = false): string {
  return JSON.stringify({
    type,
    favorite: false,
    query: '',
    sort: 'newest',
    ...(includeFailed ? { includeFailed: true } : {}),
  })
}

function parseV1MediaLibraryFilters(params: URLSearchParams): MediaLibraryFilters {
  const rawType = params.get('type') ?? 'all'
  const type = mediaTypes.includes(rawType as MediaType) ? (rawType as MediaType) : 'all'
  const requested = Number(params.get('limit') ?? 30)
  const limit = Number.isFinite(requested) ? Math.min(60, Math.max(1, Math.floor(requested))) : 30
  const sort = 'newest' as const
  const includeFailed = params.get('includeFailed') === '1'
  return { type, favorite: false, query: '', sort, limit, fingerprint: mediaLibraryFingerprint(type, includeFailed) }
}

function withCursor(
  query: LibraryQuery,
  position: { createdAt: string; id: string } | undefined,
  newest: boolean,
  limit: number,
): PromiseLike<LibraryResult> {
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

function asRows(data: unknown): Record<string, unknown>[] {
  return Array.isArray(data) ? (data as Record<string, unknown>[]) : []
}

export async function readPublisherMediaLibrary(
  supabase: ServiceClient,
  publisherId: string,
  searchParams: URLSearchParams,
): Promise<DeskReadResult<MediaLibrary>> {
  const filters = parseV1MediaLibraryFilters(searchParams)
  const includeFailed = searchParams.get('includeFailed') === '1'
  const cursor = decodeCursor(searchParams.get('cursor'), filters.fingerprint)
  if (!cursor) return { ok: false, reason: 'not_found' }

  const active = filters.type === 'all' ? [...mediaTypes] : [filters.type]
  const sources: Source[] = []
  const add = (type: MediaType, kind: Source['kind'], query: LibraryQuery) => {
    sources.push({
      type,
      kind,
      query: withCursor(query, cursor.positions[type], filters.sort === 'newest', filters.limit),
    })
  }

  const hideFailed = (query: LibraryQuery): LibraryQuery => (
    includeFailed ? query : query.neq('status', 'failed')
  )

  if (active.includes('image')) {
    add(
      'image',
      'image',
      hideFailed((supabase
        .from('ai_image_generations')
        .select('id,publisher_id,prompt,created_at,status,image_url,storage_path,model,source,deleted_at')
        .eq('publisher_id', publisherId)
        .is('deleted_at', null) as unknown as LibraryQuery)),
    )
  }
  if (active.includes('video')) {
    add(
      'video',
      'video',
      hideFailed((supabase
        .from('ai_video_generations')
        .select(
          'id,publisher_id,prompt,negative_prompt,options,created_at,status,video_url,storage_path,storage_provider,duration_sec,credits_refunded,model,source,reupload_status,error_message',
        )
        .eq('publisher_id', publisherId) as unknown as LibraryQuery)),
    )
  }
  if (active.includes('voice')) {
    add(
      'voice',
      'voice',
      hideFailed((supabase
        .from('ai_voice_generations')
        .select('id,input_text,created_at,status,storage_path,duration_sec,credits_refunded,model,voice_id,voice_label')
        .eq('publisher_id', publisherId) as unknown as LibraryQuery)),
    )
  }

  const results = await Promise.all(sources.map(async (source) => ({ source, result: await source.query })))
  if (results.some(({ result }) => result.error)) {
    console.error('[api/v1] media library lookup failed')
    return { ok: false, reason: 'server_error' }
  }

  const owner = { id: publisherId }
  for (const entry of results) {
    if (entry.source.kind === 'image' && entry.result.data?.length) {
      entry.result.data = await withStudioImagePlayback(
        supabase,
        owner,
        entry.result.data as Parameters<typeof withStudioImagePlayback>[2],
      )
    }
    if (entry.source.kind === 'video' && entry.result.data?.length) {
      entry.result.data = await withStudioVideoPlayback(
        supabase,
        owner,
        entry.result.data as Parameters<typeof withStudioVideoPlayback>[2],
      )
    }
  }

  const voiceRows = results
    .filter(({ source }) => source.kind === 'voice')
    .flatMap(({ result }) => asRows(result.data))
  const voicePaths = voiceRows
    .map((row) => (typeof row.storage_path === 'string' ? row.storage_path : null))
    .filter((path): path is string => Boolean(path))
  const signedByPath = new Map<string, string>()
  if (voicePaths.length) {
    const { data } = await supabase.storage.from(AI_VOICE_BUCKET).createSignedUrls(voicePaths, 3600)
    for (const item of data ?? []) {
      if (item.path && item.signedUrl) signedByPath.set(item.path, item.signedUrl)
    }
  }

  const normalizedItems: MediaLibraryItem[] = results.flatMap(({ source, result }) =>
    asRows(result.data).map((row) => {
      if (source.kind === 'image') return normalizeImage(row, null)
      if (source.kind === 'video') return normalizeVideo(row, null)
      const path = typeof row.storage_path === 'string' ? row.storage_path : null
      return normalizeVoice(row, null, path ? signedByPath.get(path) ?? null : null)
    }),
  )

  const items = mergeMediaItems(normalizedItems, filters.sort).slice(0, filters.limit)
  const positions = { ...cursor.positions }
  for (const type of active) {
    const emitted = items.filter((item) => item.type === type).at(-1)
    if (emitted) positions[type] = cursorPosition(emitted.createdAt, emitted.id)
  }

  const sourceHasMore = results.some(({ result }) => asRows(result.data).length > filters.limit)
  const hasMore = hasLibraryContinuation({
    sourceHasMore,
    emitted: items.length,
    unEmittedMatches: normalizedItems.length,
  })

  const parsed = mediaLibrarySchema.safeParse({
    items,
    nextCursor: hasMore ? encodeCursor({ v: 1, positions, fingerprint: filters.fingerprint }) : null,
  })
  if (!parsed.success) {
    console.error('[api/v1] media library failed output schema', parsed.error)
    return { ok: false, reason: 'server_error' }
  }
  return { ok: true, data: parsed.data }
}
