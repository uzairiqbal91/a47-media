import 'server-only'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { AI_VOICE_MODELS } from './ai-voice-models'
import { AUDIO_SCENE_MAX_REFERENCE_BYTES, type AudioSceneReferenceKind, type AudioSceneReferenceSelection, type AudioSceneSourceMode } from './audio-scene-model'
import { assertAudioSceneByteSize, inspectAudioSource, inspectImageSource, normalizeAudioReference } from './audio-scene-media'
import { AudioSceneRequestError } from './audio-scene-request-error'
import { ACCESS_CHECK_UNAVAILABLE_MESSAGE, checkGuestGeneration } from '@/lib/workspace/guest-own-account'

export const AUDIO_SCENE_BUCKET = 'audio-scenes'
export const AUDIO_SCENE_PREVIEW_SECONDS = 300
export const AUDIO_SCENE_REFERENCE_QUERY_LIMIT = 100
export const AUDIO_SCENE_REFERENCE_RESULT_LIMIT = 50
export class AudioSceneReferenceError extends Error {
  constructor() { super('That reference is unavailable.') }
}
export interface AudioSceneReferenceOption {
  referenceKey: string
  kind: AudioSceneReferenceKind
  group: 'My Voices' | 'Uploads' | 'Previous Creations'
  label: string
  durationSeconds: number | null
  previewUrl: string
  requiresClip: boolean
}
export interface ResolvedAudioSceneReference {
  referenceKey: string
  kind: AudioSceneReferenceKind
  sourceId: string
  label: string
  sourceBucket: string
  sourcePath: string
  durationSeconds: number
}
type ListedAudioSceneReference = Omit<ResolvedAudioSceneReference, 'durationSeconds'> & {
  durationSeconds: number | null
}
type Service = Awaited<ReturnType<typeof createServiceClient>>
type Row = Record<string, unknown>
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function isAudioSceneId(value: unknown): value is string { return typeof value === 'string' && UUID.test(value) }
export function isOwnedAudioSceneAssetPath(userId: string, assetId: string, path: unknown): path is string {
  return typeof path === 'string' && new RegExp(`^${userId}/assets/${assetId}/source\\.(mp3|jpg|png|webp)$`).test(path)
}
export async function requireAudioSceneActor(userId: string): Promise<void> {
  if (!isAudioSceneId(userId)) throw new AudioSceneReferenceError()
  const client = await createClient()
  const { data: { user }, error } = await client.auth.getUser()
  if (error || user?.id !== userId) throw new AudioSceneReferenceError()
}
const sources: Record<AudioSceneReferenceKind, { table: string; label: string; path: string; duration?: string; bucket: string; group: AudioSceneReferenceOption['group']; status?: string }> = {
  'stock-voice': { table: 'voice_samples', label: 'voice_label', path: 'storage_path', bucket: 'voice-samples', group: 'My Voices' },
  'cloned-voice': { table: 'cloned_voices', label: 'name', path: 'ref_audio_path', duration: 'sample_duration_seconds', bucket: 'voice-clone-samples', group: 'My Voices', status: 'ready' },
  upload: { table: 'audio_scene_assets', label: 'display_name', path: 'storage_path', duration: 'duration_sec', bucket: AUDIO_SCENE_BUCKET, group: 'Uploads' },
  voiceover: { table: 'ai_voice_generations', label: 'input_text', path: 'storage_path', duration: 'duration_sec', bucket: 'ai-voice', group: 'Previous Creations', status: 'completed' },
  'sound-scene': { table: 'audio_scene_generations', label: 'prompt', path: 'output_path', duration: 'output_duration_sec', bucket: AUDIO_SCENE_BUCKET, group: 'Previous Creations', status: 'completed' },
}
const stockKeys = new Set(Object.values(AI_VOICE_MODELS).filter(model => model.available).flatMap(model => model.voices.map(voice => voice.slug)))
function sourceQuery(service: Service, userId: string, kind: AudioSceneReferenceKind) {
  const config = sources[kind]
  const columns = ['id', config.label, config.path]
  if (config.duration) columns.push(config.duration)
  if (kind === 'stock-voice') columns.push('slug', 'storage_bucket')
  else columns.push('publisher_id')
  if (kind === 'cloned-voice') columns.push('ref_audio_bucket')
  if (config.status) columns.push('status')
  if (kind === 'upload') columns.push('deleted_at', 'kind', 'byte_size')
  let query = service.from(config.table).select(columns.join(','))
  if (kind !== 'stock-voice') query = query.eq('publisher_id', userId)
  if (config.status) query = query.eq('status', config.status)
  if (kind === 'upload') query = query.is('deleted_at', null).eq('kind', 'audio')
  return query
}
function safePath(path: unknown): path is string {
  return typeof path === 'string' && path.length > 0 && path.length < 1024
    && !path.includes('://') && !/[\\?#%\x00-\x1f]/.test(path) && !path.split('/').some(part => !part || part === '..' || part === '.')
}
function resolveRow(row: Row, userId: string, kind: AudioSceneReferenceKind) {
  const config = sources[kind]
  if (kind !== 'stock-voice' && row.publisher_id !== userId) return null
  if (!isAudioSceneId(row.id)) return null
  if (config.status && row.status !== config.status) return null
  if (kind === 'upload' && (row.deleted_at || row.kind !== 'audio' || Number(row.byte_size ?? 1) > AUDIO_SCENE_MAX_REFERENCE_BYTES)) return null
  const path = row[config.path]
  if (!safePath(path) || (kind !== 'stock-voice' && !path.startsWith(`${userId}/`))) return null
  if (kind === 'stock-voice' && (row.storage_bucket !== config.bucket || typeof row.slug !== 'string' || !stockKeys.has(row.slug))) return null
  if (kind === 'cloned-voice' && row.ref_audio_bucket !== config.bucket) return null
  const key = kind === 'stock-voice' ? String(row.slug) : row.id
  const rawDuration = config.duration ? Number(row[config.duration]) : NaN
  const durationSeconds = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : null
  return { referenceKey: `${kind}:${key}`, kind, sourceId: row.id, label: String(row[config.label] ?? 'Audio').slice(0, 255), sourceBucket: config.bucket, sourcePath: path, durationSeconds }
}
async function signedPreview(service: Service, userId: string, bucket: string, path: string): Promise<string> {
  await requireAudioSceneActor(userId)
  const { data, error } = await service.storage.from(bucket).createSignedUrl(path, AUDIO_SCENE_PREVIEW_SECONDS)
  if (error || !data?.signedUrl) throw new AudioSceneReferenceError()
  return data.signedUrl
}

async function signedPreviews(service: Service, references: Pick<ListedAudioSceneReference, 'sourceBucket' | 'sourcePath'>[]): Promise<Map<string, string>> {
  const pathsByBucket = new Map<string, string[]>()
  for (const reference of references) {
    pathsByBucket.set(reference.sourceBucket, [...(pathsByBucket.get(reference.sourceBucket) ?? []), reference.sourcePath])
  }

  const previews = new Map<string, string>()
  await Promise.all([...pathsByBucket].map(async ([bucket, paths]) => {
    const { data, error } = await service.storage.from(bucket).createSignedUrls(paths, AUDIO_SCENE_PREVIEW_SECONDS)
    if (error) return
    for (const item of data ?? []) {
      if (item.path && item.signedUrl) previews.set(`${bucket}:${item.path}`, item.signedUrl)
    }
  }))
  return previews
}

async function matchingReferenceSources(service: Service, userId: string, search: string): Promise<ListedAudioSceneReference[]> {
  const kinds = Object.keys(sources) as AudioSceneReferenceKind[]
  const rowsByKind = await Promise.all(kinds.map(async kind => {
    const config = sources[kind]
    let request = sourceQuery(service, userId, kind)
    if (search) request = request.ilike(config.label, `%${search.replace(/[\\%_]/g, '\\$&')}%`)
    const { data, error } = await request.order(config.label, { ascending: true }).limit(AUDIO_SCENE_REFERENCE_RESULT_LIMIT)
    if (error) throw new AudioSceneReferenceError()
    return { kind, rows: data ?? [] }
  }))

  return rowsByKind.flatMap(({ kind, rows }) => rows.flatMap(row => {
    const source = resolveRow(row as unknown as Row, userId, kind)
    return source ? [source] : []
  }))
}

export async function listAudioSceneReferences(userId: string, query: string): Promise<AudioSceneReferenceOption[]> {
  await requireAudioSceneActor(userId)
  return listAudioSceneReferencesForAuthenticatedActor(userId, query)
}

/** The caller has authenticated the actor; return only the requested, still available identities. */
export async function availableAudioSceneReferenceKeys(service: Service, userId: string, keys: string[]): Promise<string[]> {
  const available = await Promise.all(keys.map(async key => {
    const match = /^(stock-voice|cloned-voice|upload|voiceover|sound-scene):([a-zA-Z0-9-]+)$/.exec(key)
    if (!match) return null
    const kind = match[1] as AudioSceneReferenceKind
    const { data, error } = await sourceQuery(service, userId, kind).eq(kind === 'stock-voice' ? 'slug' : 'id', match[2]).maybeSingle()
    return !error && data && resolveRow(data as unknown as Row, userId, kind) ? key : null
  }))
  return available.filter((key): key is string => key !== null)
}

/**
 * Call only from a request boundary that has already authenticated this human actor.
 * Row ownership and storage-path validation remain enforced below; the service client
 * is only used to read those validated rows and to mint their short-lived previews.
 */
export async function listAudioSceneReferencesForAuthenticatedActor(userId: string, query: string): Promise<AudioSceneReferenceOption[]> {
  const search = query.trim().slice(0, AUDIO_SCENE_REFERENCE_QUERY_LIMIT)
  const service = await createServiceClient()
  const sourcesToPreview = (await matchingReferenceSources(service, userId, search)).slice(0, AUDIO_SCENE_REFERENCE_RESULT_LIMIT)
  const previewByCoordinate = await signedPreviews(service, sourcesToPreview)
  return sourcesToPreview.flatMap(source => {
    const previewUrl = previewByCoordinate.get(`${source.sourceBucket}:${source.sourcePath}`)
    if (!previewUrl) return []
    const config = sources[source.kind]
    return [{ referenceKey: source.referenceKey, kind: source.kind, group: config.group, label: source.label, durationSeconds: source.durationSeconds,
      previewUrl, requiresClip: source.durationSeconds === null || source.durationSeconds > 30 }]
  })
}
async function downloadSource(service: Service, userId: string, bucket: string, path: string): Promise<Buffer> {
  const url = await signedPreview(service, userId, bucket, path)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 20_000)
  try {
    const response = await fetch(url, { signal: controller.signal, redirect: 'error' })
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > AUDIO_SCENE_MAX_REFERENCE_BYTES) throw new AudioSceneReferenceError()
    const reader = response.body.getReader()
    const chunks: Buffer[] = []
    let size = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        assertAudioSceneByteSize(size)
        chunks.push(Buffer.from(value))
      }
    } finally { await reader.cancel().catch(() => {}) }
    assertAudioSceneByteSize(size)
    return Buffer.concat(chunks, size)
  } finally { clearTimeout(timer); controller.abort() }
}
async function assertUnaccepted(service: Service, userId: string, generationId: string) {
  const { data, error } = await service.from('audio_scene_generations').select('id').eq('id', generationId).eq('publisher_id', userId).maybeSingle()
  if (error || data) throw new AudioSceneReferenceError()
}
/** Call only after a determinate rejection. A lost acceptance response must retain its inputs. */
export async function cleanupAudioSceneInputSnapshots(userId: string, generationId: string, snapshotPaths: string[]): Promise<void> {
  await requireAudioSceneActor(userId)
  if (!isAudioSceneId(generationId)) throw new AudioSceneReferenceError()
  const prefix = `${userId}/generations/${generationId}/inputs/`
  if (snapshotPaths.some(path => !path.startsWith(prefix) || !/^(?:[0-2]\.mp3|image\.(?:jpg|png|webp))$/.test(path.slice(prefix.length)))) throw new AudioSceneReferenceError()
  const service = await createServiceClient()
  await assertUnaccepted(service, userId, generationId)
  if (snapshotPaths.length) {
    const { error } = await service.storage.from(AUDIO_SCENE_BUCKET).remove(snapshotPaths)
    if (error) throw new AudioSceneReferenceError()
  }
}
export async function resolveAndSnapshotAudioSceneInputs(input: {
  userId: string
  generationId: string
  sourceMode: AudioSceneSourceMode
  references: AudioSceneReferenceSelection[]
  imageAssetId: string | null
  /** Set only after the caller already proved this publisher, for example with an API key. */
  actorAlreadyAuthorized?: boolean
}): Promise<{ safeManifest: unknown[]; snapshotPaths: string[] }> {
  const { userId, generationId, sourceMode, imageAssetId, references } = input
  if (input.actorAlreadyAuthorized) {
    if (!isAudioSceneId(userId)) throw new AudioSceneReferenceError()
  } else {
    await requireAudioSceneActor(userId)
  }
  if (!isAudioSceneId(generationId) || !Array.isArray(references) || references.length > 100
    || !['text', 'image'].includes(sourceMode) || (sourceMode === 'text' && imageAssetId !== null)
    || (sourceMode === 'image' && (!isAudioSceneId(imageAssetId) || references.length > 0))) throw new AudioSceneReferenceError()
  // The request boundary supplies selection order from structured prompt-token first appearance.
  const unique = new Map<string, AudioSceneReferenceSelection>()
  for (const selection of references) {
    if (!selection || typeof selection.referenceKey !== 'string' || !Number.isFinite(selection.clipStartSeconds) || selection.clipStartSeconds < 0
      || !Number.isFinite(selection.clipDurationSeconds) || selection.clipDurationSeconds <= 0 || selection.clipDurationSeconds > 30) throw new AudioSceneReferenceError()
    const previous = unique.get(selection.referenceKey)
    if (previous && (previous.clipStartSeconds !== selection.clipStartSeconds || previous.clipDurationSeconds !== selection.clipDurationSeconds)) throw new AudioSceneReferenceError()
    if (!previous) unique.set(selection.referenceKey, selection)
  }
  if (unique.size > 3) throw new AudioSceneReferenceError()
  const service = await createServiceClient()
  await assertUnaccepted(service, userId, generationId)
  const snapshotPaths: string[] = []
  const safeManifest: unknown[] = []
  const prefix = `${userId}/generations/${generationId}/inputs/`
  async function upload(path: string, bytes: Buffer, contentType: string) {
    await requireAudioSceneActor(userId)
    const { error } = await service.storage.from(AUDIO_SCENE_BUCKET).upload(path, bytes, { contentType, upsert: false })
    if (error) throw new AudioSceneReferenceError()
    snapshotPaths.push(path)
  }
  try {
    if (sourceMode === 'image') {
      const { data: row, error } = await service.from('audio_scene_assets').select('id,publisher_id,kind,storage_path,display_name,deleted_at')
        .eq('id', imageAssetId!).eq('publisher_id', userId).eq('kind', 'image').is('deleted_at', null).maybeSingle()
      if (error || !row || row.publisher_id !== userId || row.deleted_at || row.kind !== 'image' || !isOwnedAudioSceneAssetPath(userId, imageAssetId!, row.storage_path)) throw new AudioSceneReferenceError()
      const bytes = await downloadSource(service, userId, AUDIO_SCENE_BUCKET, row.storage_path)
      const inspected = inspectImageSource(bytes)
      await upload(`${prefix}image.${inspected.extension}`, bytes, inspected.mimeType)
      safeManifest.push({ kind: 'image', sourceId: row.id, label: String(row.display_name).slice(0, 255), mimeType: inspected.mimeType, extension: inspected.extension })
    } else {
      for (const selection of unique.values()) {
        const match = /^(stock-voice|cloned-voice|upload|voiceover|sound-scene):([a-zA-Z0-9-]+)$/.exec(selection.referenceKey)
        if (!match) throw new AudioSceneReferenceError()
        const kind = match[1] as AudioSceneReferenceKind
        const key = match[2]
        if (kind === 'stock-voice' ? !stockKeys.has(key) : !isAudioSceneId(key)) throw new AudioSceneReferenceError()
        await requireAudioSceneActor(userId)
        const { data, error } = await sourceQuery(service, userId, kind).eq(kind === 'stock-voice' ? 'slug' : 'id', key).maybeSingle()
        const source = data ? resolveRow(data as unknown as Row, userId, kind) : null
        if (error || !source) throw new AudioSceneReferenceError()
        // ENG-2365: never a voice filed under a brand this person only reviews.
        if (kind === 'cloned-voice') {
          const guest = await checkGuestGeneration(service, userId, 'cloned_voices', source.sourceId)
          if (guest === 'unknown') throw new AudioSceneRequestError(ACCESS_CHECK_UNAVAILABLE_MESSAGE, 503)
          if (guest === 'refused') throw new AudioSceneReferenceError()
        }
        const bytes = await downloadSource(service, userId, source.sourceBucket, source.sourcePath)
        const inspected = await inspectAudioSource(bytes, 'source', null)
        if (selection.clipStartSeconds + selection.clipDurationSeconds > inspected.durationSeconds + 0.001) throw new AudioSceneReferenceError()
        const normalized = await normalizeAudioReference(bytes, { ...selection, pcm: null })
        await upload(`${prefix}${snapshotPaths.length}.mp3`, normalized.bytes, normalized.mimeType)
        safeManifest.push({ referenceKey: source.referenceKey, kind, sourceId: source.sourceId, label: source.label,
          clipStartSeconds: selection.clipStartSeconds, clipDurationSeconds: selection.clipDurationSeconds })
      }
    }
    return { safeManifest, snapshotPaths }
  } catch (error) {
    await cleanupAudioSceneInputSnapshots(userId, generationId, snapshotPaths)
    throw error instanceof AudioSceneRequestError ? error : new AudioSceneReferenceError()
  }
}
