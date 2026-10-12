import 'server-only'
import { z } from 'zod'
import { createServiceClient, type createClient } from '@/lib/supabase/server'
import { imageModelIdFromStored, resolveImageModelChoice, parseReferenceImageUrls, IMAGE_SIZE_LABELS, VALID_GPT_QUALITIES, type ImageSize } from '@/lib/ai/ai-image-models'
import { studioObjectPathFromPublicUrl, studioSignedResponseUrl, withStudioVideoPlayback } from '@/lib/storage/studio-signed-playback'
import { isOwnAiImageReferenceUrl, isOwnSupabaseUpload } from '@/lib/ai/upload-url-guard'
import { withPortraitReferencePreviews } from '@/lib/ai/byteplus-library'
import { sanitizeVideoCreationPrefill } from './creation-prefill'
import { AUDIO_SCENE_BUCKET, isOwnedAudioSceneAssetPath, availableAudioSceneReferenceKeys } from '@/lib/ai/audio-scene-references'
import type { SavedRecreation, SoundSceneRecreation } from './saved-recreation'

type Client = Awaited<ReturnType<typeof createClient>>
export type RecreationResult = { recreation: SavedRecreation | null; error: string | null }
const unavailable: RecreationResult = { recreation: null, error: 'The original settings are unavailable. Choose a saved creation you own, or start a new draft.' }
const part = z.discriminatedUnion('type', [z.object({ type: z.literal('text'), text: z.string() }), z.object({ type: z.literal('reference'), referenceKey: z.string() }), z.object({ type: z.literal('timing'), startMilliseconds: z.number().int().min(0), endMilliseconds: z.number().int().max(120000) })])
const config = z.object({ speechRate: z.number().int().min(-50).max(100), loudness: z.number().int().min(-50).max(100), pitch: z.number().int().min(-12).max(12), format: z.literal('mp3'), sampleRate: z.literal(44100) })
const reference = z.object({ referenceKey: z.string(), label: z.string().max(255), clipStartSeconds: z.number().min(0), clipDurationSeconds: z.number().gt(0).max(30) })

/** The page has already authenticated this actor. These reads never poll or generate. */
export async function loadSavedRecreation(client: Client, user: { id: string }, kind: SavedRecreation['kind'], value: unknown): Promise<RecreationResult> {
  if (value === undefined) return { recreation: null, error: null }
  const parsed = z.string().uuid().safeParse(value)
  if (!parsed.success) return unavailable
  const id = parsed.data.toLowerCase()
  try {
    if (kind === 'image') {
      const { data: row, error } = await client.from('ai_image_generations').select('id,publisher_id,prompt,negative_prompt,model,size,quality,reference_image_url,media_request_id').eq('id', id).eq('publisher_id', user.id).is('deleted_at', null).maybeSingle()
      if (error || !row || row.publisher_id !== user.id) return unavailable
      const storedModel = imageModelIdFromStored(row.model)
      if (!storedModel || !(row.size in IMAGE_SIZE_LABELS)) return unavailable
      const service = await createServiceClient()
      const originalReferences = parseReferenceImageUrls(row.reference_image_url)
      if (originalReferences.some(url => !isOwnAiImageReferenceUrl(url, user.id))) return unavailable
      const references = await Promise.all(originalReferences.map(async url => {
        const path = studioObjectPathFromPublicUrl(url, 'ai-generated-images', user.id)
        if (!path) throw new Error('Unavailable reference')
        return studioSignedResponseUrl(service, 'ai-generated-images', path, 3600)
      }))
      let count = 1
      if (row.media_request_id) {
        const { data: request } = await client.from('media_generation_requests').select('settings').eq('id', row.media_request_id).eq('publisher_id', user.id).eq('kind', 'image').maybeSingle()
        const settings = request?.settings
        if (settings && typeof settings === 'object' && !Array.isArray(settings) && typeof settings.imageCount === 'number' && Number.isInteger(settings.imageCount) && settings.imageCount >= 1 && settings.imageCount <= 4) count = settings.imageCount
      }
      return { error: null, recreation: { kind, id, prompt: row.prompt, negativePrompt: row.negative_prompt ?? '', model: resolveImageModelChoice(storedModel), size: row.size as ImageSize, quality: VALID_GPT_QUALITIES.includes(row.quality as typeof VALID_GPT_QUALITIES[number]) ? row.quality as typeof VALID_GPT_QUALITIES[number] : null, references, count } }
    }
    if (kind === 'video') {
      const { data: row, error } = await client.from('ai_video_generations').select('id,publisher_id,prompt,negative_prompt,model,options').eq('id', id).eq('publisher_id', user.id).maybeSingle()
      if (error || !row || row.publisher_id !== user.id) return unavailable
      const service = await createServiceClient()
      const [signed] = await withPortraitReferencePreviews(service, await withStudioVideoPlayback(service, user, [row]))
      const options: Record<string, unknown> = signed.options && typeof signed.options === 'object' && !Array.isArray(signed.options) ? { ...signed.options } : {}
      if ('references' in options && Array.isArray(options.references)) {
        options.references = options.references.map(reference => {
          if (!reference || typeof reference !== 'object' || Array.isArray(reference)) return reference
          const ref = reference as Record<string, unknown>
          if (typeof ref.url !== 'string' || !ref.url.startsWith('asset://')) return ref
          if (typeof ref.previewUrl !== 'string' || !isOwnSupabaseUpload(ref.previewUrl, user.id)) throw new Error('Unavailable original portrait')
          return { ...ref, url: ref.previewUrl }
        })
      }
      const draft = sanitizeVideoCreationPrefill({ mode: 'video', prompt: row.prompt, negativePrompt: row.negative_prompt ?? undefined, model: row.model, options }, user.id)
      if (!draft?.model) return unavailable
      return { error: null, recreation: { kind, id, ownerId: user.id, draft } }
    }
    if (kind === 'voiceover') {
      const { data: row, error } = await client.from('ai_voice_generations').select('id,publisher_id,input_text,model,voice_id').eq('id', id).eq('publisher_id', user.id).maybeSingle()
      if (error || !row || row.publisher_id !== user.id) return unavailable
      return { error: null, recreation: { kind, id, script: row.input_text, model: row.model, voiceId: row.voice_id } }
    }
    const service = await createServiceClient()
    if (kind === 'music') {
      const { data: row, error } = await service.from('music_generations').select('id,publisher_id,brief,track_type,length,lyric_mode,provided_lyrics').eq('id', id).eq('publisher_id', user.id).maybeSingle()
      if (error || !row || row.publisher_id !== user.id) return unavailable
      return { error: null, recreation: { kind, id, brief: row.brief, trackType: row.track_type, length: row.length, lyricMode: row.lyric_mode, providedLyrics: row.provided_lyrics } }
    }
    const { data: row, error } = await service.from('audio_scene_generations').select('id,publisher_id,prompt,source_mode,prompt_parts,reference_manifest,output_config,requested_duration_sec').eq('id', id).eq('publisher_id', user.id).maybeSingle()
    if (error || !row || row.publisher_id !== user.id) return unavailable
    const parts = z.array(part).safeParse(row.prompt_parts)
    const tuning = config.safeParse(row.output_config)
    if (!parts.success || !tuning.success || !Array.isArray(row.reference_manifest)) return unavailable
    const result: SoundSceneRecreation = { kind, id, prompt: row.prompt, sourceMode: row.source_mode, durationSeconds: row.requested_duration_sec, promptParts: parts.data, references: [], referenceLabels: {}, config: tuning.data, imageAsset: null }
    if (row.source_mode === 'image') {
      const manifest = z.array(z.object({ kind: z.literal('image'), sourceId: z.string().uuid(), label: z.string() })).length(1).safeParse(row.reference_manifest)
      if (!manifest.success) return unavailable
      const assetId = manifest.data[0].sourceId
      const { data: asset } = await service.from('audio_scene_assets').select('id,publisher_id,storage_path,display_name').eq('id', assetId).eq('publisher_id', user.id).eq('kind', 'image').is('deleted_at', null).maybeSingle()
      if (!asset || asset.publisher_id !== user.id || !isOwnedAudioSceneAssetPath(user.id, assetId, asset.storage_path)) return unavailable
      const { data: preview } = await service.storage.from(AUDIO_SCENE_BUCKET).createSignedUrl(asset.storage_path, 900)
      if (!preview?.signedUrl) return unavailable
      result.imageAsset = { id: assetId, displayName: asset.display_name, previewUrl: preview.signedUrl }
    } else {
      const manifest = z.array(reference).max(3).safeParse(row.reference_manifest)
      if (!manifest.success) return unavailable
      const keys = [...new Set(parts.data.flatMap(part => part.type === 'reference' ? [part.referenceKey] : []))]
      if (keys.length !== manifest.data.length || keys.some(key => !manifest.data.some(ref => ref.referenceKey === key))) return unavailable
      if (keys.length && (await availableAudioSceneReferenceKeys(service, user.id, keys)).length !== keys.length) return { recreation: null, error: 'An original audio reference is unavailable. Choose another reference to start a new draft.' }
      result.references = manifest.data.map(({ referenceKey, clipStartSeconds, clipDurationSeconds }) => ({ referenceKey, clipStartSeconds, clipDurationSeconds }))
      result.referenceLabels = Object.fromEntries(manifest.data.map(ref => [ref.referenceKey, ref.label]))
    }
    return { recreation: result, error: null }
  } catch { return unavailable }
}
