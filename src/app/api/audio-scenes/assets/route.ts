import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getAudioSceneFeature } from '@/lib/ai/audio-scene-feature'
import { AUDIO_SCENE_MAX_REFERENCE_BYTES } from '@/lib/ai/audio-scene-model'
import { AudioSceneMediaError, inspectAudioSource, inspectImageSource, normalizeAudioUpload, type RawPcmDescriptor } from '@/lib/ai/audio-scene-media'
import { AUDIO_SCENE_BUCKET } from '@/lib/ai/audio-scene-references'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

export const runtime = 'nodejs'
export const maxDuration = 120
class UploadTooLarge extends Error {}

async function boundedFormData(request: NextRequest): Promise<FormData> {
  const limit = AUDIO_SCENE_MAX_REFERENCE_BYTES + 64 * 1024
  if (Number(request.headers.get('content-length')) > limit) throw new UploadTooLarge()
  if (!request.body || !request.headers.get('content-type')?.startsWith('multipart/form-data;')) throw new AudioSceneMediaError()
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  const timer = setTimeout(() => { void reader.cancel() }, 20_000)
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) throw new UploadTooLarge()
      chunks.push(value)
    }
    return await new Response(Buffer.concat(chunks), { headers: { 'content-type': request.headers.get('content-type')! } }).formData()
  } finally { clearTimeout(timer); await reader.cancel().catch(() => {}) }
}
function pcmDescriptor(form: FormData, filename: string): RawPcmDescriptor | null {
  const fields = ['sampleRate', 'channels', 'bitsPerSample']
  if (!/\.pcm$/i.test(filename)) {
    if (fields.some(field => form.has(field))) throw new AudioSceneMediaError()
    return null
  }
  if (fields.some(field => form.getAll(field).length !== 1)) throw new AudioSceneMediaError()
  const sampleRate = Number(form.get('sampleRate'))
  const channels = Number(form.get('channels'))
  const bitsPerSample = Number(form.get('bitsPerSample'))
  if (![8000, 16000, 24000, 32000, 44100, 48000].includes(sampleRate) || ![1, 2].includes(channels) || bitsPerSample !== 16) throw new AudioSceneMediaError()
  return { sampleRate, channels, bitsPerSample } as RawPcmDescriptor
}
export async function POST(request: NextRequest) {
  try {
    const client = await createClient()
    const { data: { user }, error } = await client.auth.getUser()
    if (error || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const externalDenial = await forbidExternalUser(user.id, 'own_account')
    if (externalDenial) return externalDenial
    const feature = getAudioSceneFeature()
    if (!feature.soundScene) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    let form: FormData
    try { form = await boundedFormData(request) } catch (error) {
      if (error instanceof UploadTooLarge) return NextResponse.json({ error: 'Files must be no larger than 10 MB.' }, { status: 413 })
      return NextResponse.json({ error: 'Invalid upload.' }, { status: 400 })
    }
    const file = form.get('file')
    if (!(file instanceof File) || form.getAll('file').length !== 1 || !file.size) return NextResponse.json({ error: 'Choose one file.' }, { status: 400 })
    if (file.size > AUDIO_SCENE_MAX_REFERENCE_BYTES) return NextResponse.json({ error: 'Files must be no larger than 10 MB.' }, { status: 413 })
    let bytes = Buffer.from(await file.arrayBuffer())
    const pcm = pcmDescriptor(form, file.name)
    let image: ReturnType<typeof inspectImageSource> | null = null
    try { image = inspectImageSource(bytes) } catch { /* Audio is decoded below. */ }
    let kind: 'image' | 'audio', mimeType: string, extension: string, durationSeconds: number | null = null
    if (image) {
      if (pcm) throw new AudioSceneMediaError()
      if (!feature.imageMode) return NextResponse.json({ error: 'Image references are unavailable.' }, { status: 404 })
      kind = 'image'; mimeType = image.mimeType; extension = image.extension
    } else {
      if (form.getAll('consentConfirmed').length !== 1 || form.get('consentConfirmed') !== 'true') return NextResponse.json({ error: 'Confirm permission to use this audio.' }, { status: 400 })
      await inspectAudioSource(bytes, file.name, pcm)
      const normalized = await normalizeAudioUpload(bytes, pcm)
      bytes = Buffer.from(normalized.bytes); mimeType = normalized.mimeType; extension = normalized.extension
      durationSeconds = normalized.durationSeconds; kind = 'audio'
    }
    const id = randomUUID()
    const path = `${user.id}/assets/${id}/source.${extension}`
    const displayName = file.name.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 255) || 'Uploaded reference'
    const service = await createServiceClient()
    const { error: uploadError } = await service.storage.from(AUDIO_SCENE_BUCKET).upload(path, bytes, { contentType: mimeType, upsert: false })
    if (uploadError) throw new Error('Upload failed')
    try {
      const { error: insertError } = await service.from('audio_scene_assets').insert({ id, publisher_id: user.id, kind, display_name: displayName,
        storage_path: path, mime_type: mimeType, byte_size: bytes.length, duration_sec: durationSeconds,
        audio_consent_at: kind === 'audio' ? new Date().toISOString() : null })
      if (insertError) throw new Error('Asset insert failed')
    } catch {
      const { error: removeError } = await service.storage.from(AUDIO_SCENE_BUCKET).remove([path])
      if (removeError) console.error('[audio-scenes] asset cleanup failed')
      throw new Error('Asset save failed')
    }
    return NextResponse.json({ asset: { id, kind, displayName, mimeType, byteSize: bytes.length, durationSeconds,
      referenceKey: kind === 'audio' ? `upload:${id}` : null } }, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    if (error instanceof AudioSceneMediaError) return NextResponse.json({ error: 'Choose a supported file with valid audio settings.' }, { status: 400 })
    return NextResponse.json({ error: 'Could not save the reference.' }, { status: 500 })
  }
}
