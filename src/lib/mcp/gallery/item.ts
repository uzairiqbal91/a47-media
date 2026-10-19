import { AI_VOICE_BUCKET } from '@/lib/ai/ai-voice-models'
import { publicAudioScene, type AudioSceneRow } from '@/lib/ai/audio-scene-api'
import { videoStillFromOptions } from '@/lib/ai/video-still'
import {
  generationViewItem,
  type GenerationViewItem,
} from '@/lib/mcp/b2c-media-links'
import { isAllowedMediaPreviewUrl } from '@/lib/mcp/preview-fetch'
import { storeReachableProviderVideos } from '@/lib/mcp/gallery/store-video'
import { createServiceClient } from '@/lib/supabase/server'
import { studioUrlForVendorFetch } from '@/lib/storage/studio-signed-playback'
import type { MediaType } from '@/lib/media-library/types'

type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>

async function openable(url: string): Promise<string> {
  try {
    return await studioUrlForVendorFetch(url)
  } catch {
    return url
  }
}

function titleFrom(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value : fallback
}

async function signedVoice(supabase: ServiceClient, path: string): Promise<string | null> {
  const { data } = await supabase.storage.from(AI_VOICE_BUCKET).createSignedUrls([path], 3600)
  const item = data?.[0]
  if (!item?.signedUrl || item.error) return null
  return item.signedUrl
}

async function loadImage(supabase: ServiceClient, publisherId: string, id: string): Promise<GenerationViewItem | null> {
  const { data, error } = await supabase
    .from('ai_image_generations')
    .select('id,publisher_id,status,prompt,image_url')
    .eq('id', id)
    .eq('publisher_id', publisherId)
    .is('deleted_at', null)
    .maybeSingle()
  if (error || !data || data.publisher_id !== publisherId) return null
  const raw = data.status === 'completed' && typeof data.image_url === 'string' ? data.image_url.trim() : ''
  return generationViewItem({
    id,
    type: 'image',
    status: data.status,
    title: titleFrom(data.prompt, 'Image'),
    ...(raw ? { src: await openable(raw) } : {}),
  })
}

async function loadVideo(supabase: ServiceClient, publisherId: string, id: string): Promise<GenerationViewItem | null> {
  const read = async () => supabase
    .from('ai_video_generations')
    .select('id,publisher_id,status,prompt,video_url,options')
    .eq('id', id)
    .eq('publisher_id', publisherId)
    .maybeSingle()
  const first = await read()
  if (first.error || !first.data || first.data.publisher_id !== publisherId) return null
  let row = first.data
  const currentUrl = typeof row.video_url === 'string' ? row.video_url.trim() : ''
  if (row.status === 'completed' && currentUrl && !isAllowedMediaPreviewUrl(currentUrl)) {
    await storeReachableProviderVideos(supabase, publisherId, [{
      id,
      type: 'video',
      status: 'completed',
      mediaUrl: currentUrl,
    }])
    const again = await read()
    if (!again.error && again.data && again.data.publisher_id === publisherId) row = again.data
  }
  const raw = typeof row.video_url === 'string' ? row.video_url.trim() : ''
  const posterRaw = videoStillFromOptions(row.options)
  return generationViewItem({
    id,
    type: 'video',
    status: row.status,
    title: titleFrom(row.prompt, 'Video'),
    ...(raw ? { src: await openable(raw) } : {}),
    ...(posterRaw ? { poster: await openable(posterRaw) } : {}),
  })
}

async function loadVoice(supabase: ServiceClient, publisherId: string, id: string): Promise<GenerationViewItem | null> {
  const { data, error } = await supabase
    .from('ai_voice_generations')
    .select('id,publisher_id,status,input_text,audio_url,storage_path')
    .eq('id', id)
    .eq('publisher_id', publisherId)
    .maybeSingle()
  if (error || !data || data.publisher_id !== publisherId) return null
  let raw = typeof data.audio_url === 'string' ? data.audio_url.trim() : ''
  if (!raw && data.status === 'completed' && typeof data.storage_path === 'string' && data.storage_path.trim()) {
    raw = (await signedVoice(supabase, data.storage_path.trim())) ?? ''
  }
  return generationViewItem({
    id,
    type: 'voice',
    status: data.status,
    title: titleFrom(data.input_text, 'Voice'),
    ...(raw ? { src: await openable(raw) } : {}),
  })
}

async function loadSoundScene(supabase: ServiceClient, publisherId: string, id: string): Promise<GenerationViewItem | null> {
  const { data, error } = await supabase
    .from('audio_scene_generations')
    .select('*')
    .eq('id', id)
    .eq('publisher_id', publisherId)
    .maybeSingle()
  if (error || !data || data.publisher_id !== publisherId) return null
  const scene = await publicAudioScene(supabase, publisherId, data as AudioSceneRow)
  return generationViewItem({
    id,
    type: 'voice',
    status: scene.status,
    title: 'Sound scene',
    ...(scene.outputUrl ? { src: scene.outputUrl } : {}),
  })
}

/** Owner-checked status for the single-item view. Null when this account has no such row. */
export async function loadGenerationViewItem(
  supabase: ServiceClient,
  publisherId: string,
  input: { id: string; type: MediaType },
): Promise<GenerationViewItem | null> {
  switch (input.type) {
    case 'image':
      return loadImage(supabase, publisherId, input.id)
    case 'video':
      return loadVideo(supabase, publisherId, input.id)
    case 'voice': {
      const voice = await loadVoice(supabase, publisherId, input.id)
      if (voice) return voice
      return loadSoundScene(supabase, publisherId, input.id)
    }
    default: {
      const neverType: never = input.type
      return neverType
    }
  }
}
