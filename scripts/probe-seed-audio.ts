/**
 * Paid, opt-in diagnostic: invoke npm run probe:seed-audio with a dedicated key injected by the secret manager.
 * Optional owned files: SEED_AUDIO_PROBE_AUDIO / SEED_AUDIO_PROBE_IMAGE. Reference probes also require
 * NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and SEED_AUDIO_PROBE_OWNER_ID for private temporary snapshots.
 * SEED_AUDIO_PROBE_TIMING_PROMPT must contain the actual playground capture for the 18-second timing probe.
 * No dotenv loading, media outputs, provider response dumps or automatic retry. Inspect audio separately in an
 * authorized acceptance session; this harness only reports metadata and immediately clears returned audio.
 */
import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { AUDIO_SCENE_MAX_REFERENCE_BYTES, AUDIO_SCENE_MAX_REFERENCE_SECONDS, type AudioScenePromptPart } from '../src/lib/ai/audio-scene-model'
import { buildSeedAudioRequest, createSeedAudio, SeedAudioError, type SeedAudioRequestInput, type SeedAudioResult } from '../src/lib/ai/seed-audio-provider'

type Sample = { bytes: Buffer; mimeType: string; extension: string }
type Probe = { name: string; seconds: number; promptParts: AudioScenePromptPart[]; audioCount?: number; image?: boolean; requestId?: string }
function emit(requestName: string, requestId: string, elapsedMs: number, result?: SeedAudioResult, error?: unknown) {
  console.log(JSON.stringify({
    requestName, requestId, elapsedMs,
    statusCode: result?.statusCode ?? (error instanceof SeedAudioError ? error.statusCode : null),
    providerCode: result?.providerCode ?? (error instanceof SeedAudioError ? error.providerCode : null),
    durationSeconds: result?.durationSeconds ?? null,
    originalDurationSeconds: result?.originalDurationSeconds ?? null,
    mimeType: result?.mimeType ?? null,
    byteCount: result?.audio.length ?? 0,
  }))
}
async function readOwnedFile(path: string): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of createReadStream(path)) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += bytes.length
    if (size > AUDIO_SCENE_MAX_REFERENCE_BYTES) throw new Error('Invalid probe sample.')
    chunks.push(bytes)
  }
  if (!size) throw new Error('Invalid probe sample.')
  return Buffer.concat(chunks)
}
function requestInput(probe: Probe, requestId: string): SeedAudioRequestInput {
  return {
    requestId, promptParts: probe.promptParts, targetDurationSeconds: probe.seconds, references: [], timingEnabled: false,
    config: { format: 'mp3', sampleRate: 44100, speechRate: 0, loudness: 0, pitch: 0 },
  }
}
export async function runSeedAudioProbes(): Promise<number> {
  const preflightId = randomUUID()
  if (!process.env.BYTEPLUS_SEED_AUDIO_API_KEY?.trim()) {
    emit('preflight-missing-key', preflightId, 0)
    return 1
  }
  let audio: Sample | undefined
  let image: Sample | undefined
  let storage: SupabaseClient['storage'] | undefined
  const owner = process.env.SEED_AUDIO_PROBE_OWNER_ID
  const timingPrompt = process.env.SEED_AUDIO_PROBE_TIMING_PROMPT
  const probes: Probe[] = [15, 30, 60, 120].map(seconds => ({
    name: `text-${seconds}`, seconds, promptParts: [{ type: 'text', text: 'Create a quiet rain scene with distant thunder, without speech.' }],
  }))
  try {
    if (process.env.SEED_AUDIO_PROBE_AUDIO || process.env.SEED_AUDIO_PROBE_IMAGE) {
      const origin = process.env.NEXT_PUBLIC_SUPABASE_URL
      const storageKey = process.env.SUPABASE_SERVICE_ROLE_KEY
      if (!owner || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(owner)
        || !origin || !/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(origin) || !storageKey) throw new Error('Probe storage is not configured.')
      storage = createClient(origin, storageKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }).storage
      const media = await import('../src/lib/ai/audio-scene-media')
      if (process.env.SEED_AUDIO_PROBE_AUDIO) {
        const bytes = await readOwnedFile(process.env.SEED_AUDIO_PROBE_AUDIO)
        const inspected = await media.inspectAudioSource(bytes, 'source', null)
        const normalized = await media.normalizeAudioReference(bytes, { clipStartSeconds: 0, clipDurationSeconds: Math.min(inspected.durationSeconds, AUDIO_SCENE_MAX_REFERENCE_SECONDS), pcm: null })
        audio = { bytes: normalized.bytes, mimeType: 'audio/mpeg', extension: 'mp3' }
      }
      if (process.env.SEED_AUDIO_PROBE_IMAGE) {
        const bytes = await readOwnedFile(process.env.SEED_AUDIO_PROBE_IMAGE)
        image = { bytes, ...media.inspectImageSource(bytes) }
      }
    }
    if (timingPrompt) buildSeedAudioRequest(requestInput({ name: 'timing-18s', seconds: 30, promptParts: [{ type: 'text', text: timingPrompt }] }, preflightId))
  } catch {
    emit('preflight-invalid-input', preflightId, 0)
    return 1
  }
  if (audio) {
    for (const count of [1, 2, 3]) {
      const promptParts: AudioScenePromptPart[] = [{ type: 'text', text: 'A short conversation. ' }]
      for (let index = 0; index < count; index++) promptParts.push(
        { type: 'reference', referenceKey: `probe:${index}` }, { type: 'text', text: ' says "Hello there." ' },
      )
      probes.push({ name: `audio-reference-${count}`, seconds: 30, promptParts, audioCount: count })
    }
  }
  probes.push({ name: timingPrompt ? 'timing-18s' : 'timing-18s-capture-required', seconds: 30, promptParts: [{ type: 'text', text: timingPrompt ?? '' }] })
  if (image) probes.push(
    { name: 'image-dialogue', seconds: 15, image: true, promptParts: [{ type: 'text', text: 'Hello. Welcome to our world.' }] },
    { name: 'image-no-speech', seconds: 15, image: true, promptParts: [{ type: 'text', text: 'Create environmental ambience suggested by this image, without speech.' }] },
  )
  const duplicateId = randomUUID()
  for (let attempt = 0; attempt < 2; attempt++) probes.push({
    name: 'duplicate-request-id', seconds: 15, requestId: duplicateId,
    promptParts: [{ type: 'text', text: 'A gentle breeze through trees, without speech.' }],
  })
  for (const probe of probes) {
    const requestId = probe.requestId ?? randomUUID()
    const started = Date.now()
    if (probe.name === 'timing-18s-capture-required') { emit(probe.name, requestId, 0); continue }
    const input = requestInput(probe, requestId)
    const paths: string[] = []
    let result: SeedAudioResult | undefined
    let failure: unknown
    try {
      for (let index = 0; index < (probe.image ? 1 : probe.audioCount ?? 0); index++) {
        const sample = probe.image ? image! : audio!
        const path = `${owner}/generations/${requestId}/inputs/${probe.image ? `image.${sample.extension}` : `${index}.mp3`}`
        paths.push(path)
        const bucket = storage!.from('audio-scenes')
        const uploaded = await bucket.upload(path, sample.bytes, { contentType: sample.mimeType, upsert: false })
        if (uploaded.error) throw new Error('Probe snapshot failed.')
        const signed = await bucket.createSignedUrl(path, 600)
        if (signed.error || !signed.data?.signedUrl) throw new Error('Probe snapshot failed.')
        input.references.push({ token: `@Audio${index + 1}` as '@Audio1' | '@Audio2' | '@Audio3', kind: probe.image ? 'image' : 'audio', signedUrl: signed.data.signedUrl })
      }
      result = await createSeedAudio(input)
    } catch (error) { failure = error }
    emit(probe.name, requestId, Date.now() - started, result, failure)
    result?.audio.fill(0)
    // An uncertain provider may still be fetching these inputs. Keep them until an operator reconciles the request UUID.
    if (!(failure instanceof SeedAudioError && failure.outcome === 'indeterminate') && paths.length) {
      try {
        const removed = await storage!.from('audio-scenes').remove(paths)
        if (removed.error) throw new Error('Probe cleanup failed.')
      } catch { emit('cleanup-required', requestId, Date.now() - started); return 1 }
    }
    if (failure) return 1
  }
  audio?.bytes.fill(0)
  image?.bytes.fill(0)
  return 0
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void runSeedAudioProbes().then(code => { process.exitCode = code }).catch(() => {
    emit('probe-stopped', randomUUID(), 0)
    process.exitCode = 1
  })
}
