import { redirect } from 'next/navigation'
import { loadSavedRecreation } from '@/lib/dashboard/saved-recreation-server'
import { parseAudioStudioMode } from '@/lib/ai/audio-scene-model'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { AudioStudio, type AudioStudioGallery } from '@/components/audio-studio/AudioStudio'
import { getAudioSceneFeature, type AudioSceneFeature } from '@/lib/ai/audio-scene-feature'
import { publicAudioScene, type AudioSceneRow } from '@/lib/ai/audio-scene-api'
import { getMusicFeature } from '@/lib/ai/music-feature'
import { publicMusic, type MusicRow } from '@/lib/ai/music-api'
import { CreationModeNav } from '@/components/creation/CreationModeNav'
import {
  AI_VOICE_BUCKET,
  AI_VOICE_MODELS,
  AI_VOICE_SELECT_COLUMNS,
  type AiVoiceGeneration,
  type VoiceWithSample,
} from '@/lib/ai/ai-voice-models'
import {
  mapStudioClonedVoice,
  type StudioClonedVoiceServerRow,
} from '@/lib/ai/voice-clones'
import {
  LEGACY_VOICE_CLONE_BUCKET,
  PRIVATE_VOICE_CLONE_BUCKET,
} from '@/lib/ai/voice-clone-storage'
import { isCreatorNewDirectionEnabled } from '@/lib/dashboard/creator-new-direction'

export const metadata = {
  title: 'Audio Studio | A47 Media Workbench',
}

const SIGNED_URL_TTL_SECONDS = 3600
const DASHSCOPE_LEGACY_SAMPLE_MODEL = 'qwen3-tts-instruct-flash'
type ClonePageRow = StudioClonedVoiceServerRow & {
  publisher_id: string
  ref_audio_path: string | null
  ref_audio_bucket: string | null
}

function stockVoicesForControls(): VoiceWithSample[] {
  return Object.values(AI_VOICE_MODELS)
    .filter((model) => model.available)
    .flatMap((model) => model.voices.map((voice) => ({ ...voice, sampleUrl: null })))
}

async function loadAudioStudioGallery(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  feature: AudioSceneFeature,
  musicEnabled: boolean,
): Promise<AudioStudioGallery> {
  const serviceClient = await createServiceClient()

  const [{ data: rows }, { data: samples }, { data: cloneRows }, sceneResult, musicResult] = await Promise.all([
    // RLS scopes the read to the caller's own rows; the explicit filter is
    // belt-and-braces, matching the ai-avatars read path.
    supabase
      .from('ai_voice_generations')
      .select(AI_VOICE_SELECT_COLUMNS)
      .eq('publisher_id', userId)
      .order('created_at', { ascending: false })
      .limit(50),
    // Public preview clips seeded for every enabled stock-voice provider.
    serviceClient
      .from('voice_samples')
      .select('provider, model, voice_id, public_url')
      .in('provider', Object.values(AI_VOICE_MODELS)
        .filter((model) => model.available)
        .map((model) => model.provider)),
    serviceClient
      .from('cloned_voices')
      .select([
        'id', 'publisher_id', 'name', 'status', 'ref_audio_path', 'sample_duration_seconds',
        'ref_audio_bucket', 'credits_charged', 'credits_refunded', 'error_code', 'created_at', 'provider_adapter',
      ].join(', '))
      .eq('publisher_id', userId)
      .order('created_at', { ascending: false }),
    feature.soundScene
      ? serviceClient.from('audio_scene_generations').select('*')
        .eq('publisher_id', userId)
        .order('created_at', { ascending: false })
        .limit(50)
      : Promise.resolve({ data: [], error: null }),
    musicEnabled
      ? serviceClient.from('music_generations').select('*')
        .eq('publisher_id', userId)
        .order('created_at', { ascending: false })
        .limit(50)
      : Promise.resolve({ data: [], error: null }),
  ])

  if (sceneResult.error) throw new Error('Could not load sound scenes.')
  if (musicResult.error) throw new Error('Could not load Music tracks.')
  const scenes = await Promise.all((sceneResult.data ?? []).map(row =>
    publicAudioScene(serviceClient, userId, row as AudioSceneRow),
  ))
  const musicGenerations = await Promise.all((musicResult.data ?? []).map(row =>
    publicMusic(serviceClient, userId, row as MusicRow),
  ))

  // The output bucket is private — mint signed URLs server-side for the initial render.
  const paths = (rows ?? []).filter((r) => r.storage_path).map((r) => r.storage_path as string)
  const urlByPath = new Map<string, string>()
  if (paths.length > 0) {
    const { data: signed } = await serviceClient.storage
      .from(AI_VOICE_BUCKET)
      .createSignedUrls(paths, SIGNED_URL_TTL_SECONDS)
    for (const s of signed ?? []) {
      if (s.path && s.signedUrl) urlByPath.set(s.path, s.signedUrl)
    }
  }

  const sampleByVoice = new Map((samples ?? []).map((sample) => [
    `${sample.provider as string}:${sample.model as string}:${sample.voice_id as string}`,
    sample.public_url as string,
  ]))
  const voices: VoiceWithSample[] = Object.values(AI_VOICE_MODELS)
    .filter((model) => model.available)
    .flatMap((model) => model.voices.map((voice) => ({
      ...voice,
      sampleUrl: sampleByVoice.get(`${model.provider}:${model.id}:${voice.id}`)
        // The curated Qwen clips predate the Studio's current Flash model. They
        // share the provider-native voice ID, so retain that identity when
        // reusing a legacy preview and never cross providers or voices.
        ?? (model.provider === 'dashscope'
          ? sampleByVoice.get(`${model.provider}:${DASHSCOPE_LEGACY_SAMPLE_MODEL}:${voice.id}`)
          : null)
        ?? null,
    })))

  const generations: AiVoiceGeneration[] = (rows ?? []).map((r) => {
    const { storage_path: storagePath, ...safeRow } = r
    const lowerPath = storagePath?.toLowerCase() ?? ''
    return {
      ...(safeRow as unknown as Omit<AiVoiceGeneration, 'audio_format'>),
      audio_format: lowerPath.endsWith('.wav') ? 'wav' : lowerPath.endsWith('.mp3') ? 'mp3' : null,
      audioUrl: storagePath ? urlByPath.get(storagePath) ?? null : null,
    }
  })

  const ownedCloneRows = (cloneRows ?? []) as unknown as ClonePageRow[]
  const clonePathsByBucket = new Map<string, string[]>()
  for (const row of ownedCloneRows) {
    const bucket = row.ref_audio_bucket
    const path = row.ref_audio_path
    if ((bucket !== PRIVATE_VOICE_CLONE_BUCKET && bucket !== LEGACY_VOICE_CLONE_BUCKET)
      || !path?.startsWith(`${userId}/`)) continue
    clonePathsByBucket.set(bucket, [...(clonePathsByBucket.get(bucket) ?? []), path])
  }
  const cloneUrlByCoordinate = new Map<string, string>()
  await Promise.all([...clonePathsByBucket].map(async ([bucket, bucketPaths]) => {
    try {
      const signed = await serviceClient.storage
        .from(bucket)
        .createSignedUrls(bucketPaths, SIGNED_URL_TTL_SECONDS)
      if (!signed.error) {
        for (const item of signed.data ?? []) {
          if (item.path && item.signedUrl) {
            cloneUrlByCoordinate.set(`${bucket}:${item.path}`, item.signedUrl)
          }
        }
      }
    } catch {
      // Preview failure must not block the studio or expose either storage coordinate.
    }
  }))
  const clones = ownedCloneRows.map((row) => mapStudioClonedVoice(
    row,
    row.ref_audio_path?.startsWith(`${userId}/`) && row.ref_audio_bucket
      ? cloneUrlByCoordinate.get(`${row.ref_audio_bucket}:${row.ref_audio_path}`) ?? null
      : null,
  ))

  return {
    voiceover: { stockVoices: voices, initialClones: clones, initialGenerations: generations },
    soundScene: { initialGenerations: scenes },
    music: { initialGenerations: musicGenerations },
  }
}

export default async function AiAudioPage({ searchParams }: { searchParams?: Promise<{ mode?: string; recreate?: string }> } = {}) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth')

  const feature = getAudioSceneFeature()
  const musicEnabled = getMusicFeature(user.id)
  const query = await searchParams
  const mode = parseAudioStudioMode(query?.mode ?? null, feature.soundScene, musicEnabled)
  const disabled = query?.recreate && query.mode !== mode
  const { recreation, error: recreationError } = disabled
    ? { recreation: null, error: 'This audio mode is unavailable.' }
    : await loadSavedRecreation(supabase, user, mode, query?.recreate)
  const galleryPromise = loadAudioStudioGallery(supabase, user.id, feature, musicEnabled)

  // Creator New Direction: same wrapper and phone mode nav as the Image studio page (batch 1).
  const newDirection = isCreatorNewDirectionEnabled()
  return (
    <div className={newDirection
      ? 'theme-creator theme-a47 flex h-full min-h-0 flex-col'
      : 'lg:flex lg:h-full lg:min-h-0 lg:flex-col'}>
      {newDirection ? <div className="bg-card lg:hidden"><CreationModeNav /></div> : <CreationModeNav />}
      {recreationError && <p role="alert" className="p-4 text-sm text-destructive">{recreationError}</p>}
      <AudioStudio
        feature={feature}
        initialRecreation={recreation ?? undefined}
        galleryPromise={galleryPromise}
        voiceover={{ stockVoices: stockVoicesForControls(), initialClones: [], initialGenerations: [] }}
        soundScene={{ initialGenerations: [] }}
        music={{ enabled: musicEnabled, initialGenerations: [] }}
        {...(newDirection ? { newDirection } : {})}
      />
    </div>
  )
}
