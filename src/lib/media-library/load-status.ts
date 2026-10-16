import { createClient, createServiceClient } from '@/lib/supabase/server'
import { AI_VOICE_BUCKET } from '@/lib/ai/ai-voice-models'
import { normalizeImage, normalizeVoice } from '@/lib/media-library/normalize'
import { withStudioImagePlayback } from '@/lib/storage/studio-signed-playback'
import type { MediaLibraryItem } from '@/lib/media-library/types'

/** ENG-1307 · What the Library's live check merges into a generating tile. Title and favourite stay client-side. */
export type MediaStatusEntry = Pick<MediaLibraryItem, 'key' | 'status' | 'mediaUrl' | 'durationSeconds' | 'refunded'>
export type MediaStatusResult = { ok: true; items: MediaStatusEntry[] } | { ok: false; status: number; error: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const MAX_STATUS_KEYS = 50

/** Parses `image:<uuid>,voice:<uuid>`. Videos keep their own GET /api/v1/ai-videos/{id}. */
export function parseStatusKeys(value: string | null): { image: string[]; voice: string[] } | null {
  const keys = (value ?? '').split(',').map(key => key.trim()).filter(Boolean)
  if (keys.length === 0 || keys.length > MAX_STATUS_KEYS) return null
  const ids = { image: [] as string[], voice: [] as string[] }
  for (const key of keys) {
    const [type, id, extra] = key.split(':')
    if (extra !== undefined || !UUID.test(id ?? '') || (type !== 'image' && type !== 'voice')) return null
    ids[type].push(id)
  }
  return ids
}

const entry = (item: MediaLibraryItem): MediaStatusEntry => ({ key: item.key, status: item.status, mediaUrl: item.mediaUrl, durationSeconds: item.durationSeconds, refunded: item.refunded })

export async function loadMediaStatus(keys: string | null): Promise<MediaStatusResult> {
  const ids = parseStatusKeys(keys)
  if (!ids) return { ok: false, status: 400, error: 'Invalid keys' }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, status: 401, error: 'Unauthorized' }

  const [images, voices] = await Promise.all([
    ids.image.length
      ? (supabase.from('ai_image_generations' as never) as any)
        .select('id,publisher_id,prompt,created_at,status,image_url,storage_path,model')
        .eq('publisher_id', user.id)
        .is('deleted_at', null)
        .in('id', ids.image)
      : { data: [], error: null },
    ids.voice.length
      ? (supabase.from('ai_voice_generations' as never) as any)
        .select('id,input_text,created_at,status,storage_path,duration_sec,credits_refunded,model,voice_id,voice_label')
        .eq('publisher_id', user.id)
        .in('id', ids.voice)
      : { data: [], error: null },
  ])
  if (images.error || voices.error) return { ok: false, status: 500, error: 'Failed to load status' }

  const service = await createServiceClient()
  const imageRows = images.data?.length ? await withStudioImagePlayback(service, user, images.data) : []
  const voiceRows: any[] = voices.data ?? []
  const signed = new Map<string, string>()
  const paths = voiceRows.filter(row => row.status === 'completed' && row.storage_path).map(row => row.storage_path as string)
  if (paths.length) {
    const { data } = await service.storage.from(AI_VOICE_BUCKET).createSignedUrls(paths, 3600)
    for (const item of data ?? []) if (item.path && item.signedUrl) signed.set(item.path, item.signedUrl)
  }

  return {
    ok: true,
    items: [
      ...imageRows.map((row: any) => entry(normalizeImage(row, null))),
      ...voiceRows.map(row => entry(normalizeVoice(row, null, row.storage_path ? signed.get(row.storage_path) ?? null : null))),
    ],
  }
}
