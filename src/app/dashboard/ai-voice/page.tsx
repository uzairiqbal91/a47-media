import { redirect } from 'next/navigation'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { VoiceStudio } from '@/components/ai-voice/VoiceStudio'
import { LowCreditBanner } from '@/components/shared/LowCreditBanner'
import {
  AI_VOICE_BUCKET,
  AI_VOICE_MODELS,
  AI_VOICE_SELECT_COLUMNS,
  ILMU_TTS_MODEL,
  type AiVoiceGeneration,
  type VoiceWithSample,
} from '@/lib/ai/ai-voice-models'
import {
  mapStudioClonedVoice,
  type StudioClonedVoiceServerRow,
} from '@/lib/ai/voice-clones'

export const metadata = {
  title: 'AI Voice | A47 Media Workbench',
}

const SIGNED_URL_TTL_SECONDS = 3600
const CLONE_SAMPLE_BUCKET = 'voice-clone-samples'

type ClonePageRow = StudioClonedVoiceServerRow & {
  publisher_id: string
  ref_audio_path: string | null
}

export default async function AiVoicePage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth')

  const serviceClient = await createServiceClient()

  const [{ data: rows }, { data: samples }, { data: cloneRows }] = await Promise.all([
    // RLS scopes the read to the caller's own rows; the explicit filter is
    // belt-and-braces, matching the ai-avatars read path.
    supabase
      .from('ai_voice_generations')
      .select(AI_VOICE_SELECT_COLUMNS)
      .eq('publisher_id', user.id)
      .order('created_at', { ascending: false })
      .limit(50),
    // Public preview clips seeded by scripts/seed-ilmu-voice-samples.ts.
    serviceClient
      .from('voice_samples')
      .select('voice_id, public_url')
      .eq('provider', 'ilmu'),
    serviceClient
      .from('cloned_voices')
      .select([
        'id', 'publisher_id', 'name', 'status', 'ref_audio_path', 'sample_duration_seconds',
        'credits_charged', 'credits_refunded', 'error_code', 'created_at',
      ].join(', '))
      .eq('publisher_id', user.id)
      .order('created_at', { ascending: false }),
  ])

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

  const sampleByVoice = new Map((samples ?? []).map((s) => [s.voice_id as string, s.public_url as string]))
  const voices: VoiceWithSample[] = AI_VOICE_MODELS[ILMU_TTS_MODEL].voices.map((v) => ({
    ...v,
    sampleUrl: sampleByVoice.get(v.id) ?? null,
  }))

  const generations: AiVoiceGeneration[] = (rows ?? []).map((r) => ({
    ...(r as unknown as AiVoiceGeneration),
    audioUrl: r.storage_path ? urlByPath.get(r.storage_path) ?? null : null,
  }))

  const ownedCloneRows = (cloneRows ?? []) as unknown as ClonePageRow[]
  const cloneSamplePaths = ownedCloneRows
    .map((row) => row.ref_audio_path)
    .filter((path): path is string => Boolean(path?.startsWith(`${user.id}/`)))
  const cloneUrlByPath = new Map<string, string>()
  if (cloneSamplePaths.length > 0) {
    try {
      const signed = await serviceClient.storage
        .from(CLONE_SAMPLE_BUCKET)
        .createSignedUrls(cloneSamplePaths, SIGNED_URL_TTL_SECONDS)
      if (!signed.error) {
        for (const item of signed.data ?? []) {
          if (item.path && item.signedUrl) cloneUrlByPath.set(item.path, item.signedUrl)
        }
      }
    } catch {
      // Preview failure must not block the studio or expose the private object path.
    }
  }
  const clones = ownedCloneRows.map((row) => mapStudioClonedVoice(
    row,
    row.ref_audio_path?.startsWith(`${user.id}/`)
      ? cloneUrlByPath.get(row.ref_audio_path) ?? null
      : null,
  ))

  return (
    <>
      <LowCreditBanner />
      <VoiceStudio stockVoices={voices} initialClones={clones} initialGenerations={generations} />
    </>
  )
}
