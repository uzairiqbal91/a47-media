import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { config } from 'dotenv'

const SOURCE_BUCKET = 'voice-samples'
const DESTINATION_BUCKET = 'voice-clone-samples'
const PAGE_SIZE = 1000

const FALLBACK_TYPES: Record<string, string> = {
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  webm: 'audio/webm',
  aac: 'audio/aac',
}

export interface VoiceCloneSampleMigrationFlags {
  mode: 'prepare' | 'apply' | 'delete-source' | 'restore-source'
  manifestPath: string
}

export interface VoiceCloneSampleManifestEntry {
  entryId: string
  cloneId: string
  ownerId: string
  source: { bucket: typeof SOURCE_BUCKET; path: string }
  destination: { bucket: typeof DESTINATION_BUCKET; path: string }
  bytes: number
  sha256: string
  contentType: string
}

export interface VoiceCloneSampleManifest {
  version: 1
  manifestId: string
  entries: VoiceCloneSampleManifestEntry[]
}

export interface VoiceCloneSampleManifestStore {
  read(path: string): Promise<string>
  writeImmutable(path: string, contents: string): Promise<void>
}

const fileManifestStore: VoiceCloneSampleManifestStore = {
  read: (path) => readFile(path, 'utf8'),
  writeImmutable: async (path, contents) => {
    await writeFile(path, contents, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
  },
}

function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function canonicalEntry(entry: Omit<VoiceCloneSampleManifestEntry, 'entryId'>): string {
  return JSON.stringify({
    cloneId: entry.cloneId,
    ownerId: entry.ownerId,
    source: { bucket: entry.source.bucket, path: entry.source.path },
    destination: { bucket: entry.destination.bucket, path: entry.destination.path },
    bytes: entry.bytes,
    sha256: entry.sha256,
    contentType: entry.contentType,
  })
}

function entryIdFor(entry: Omit<VoiceCloneSampleManifestEntry, 'entryId'>): string {
  return sha256(canonicalEntry(entry))
}

function manifestIdFor(entries: VoiceCloneSampleManifestEntry[]): string {
  return sha256(JSON.stringify({ version: 1, entries }))
}

function objectNotFound(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const value = error as { code?: string; status?: number; statusCode?: string | number }
  return value.code === 'NoSuchKey'
    && (value.status === 404 || String(value.statusCode) === '404')
}

function alreadyExists(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const value = error as { status?: number; statusCode?: string | number }
  return value.status === 409 || String(value.statusCode) === '409'
}

function contentTypeFor(path: string, blob: Blob, cloneId: string): string {
  if (blob.type) return blob.type
  const extension = path.split('.').pop()?.toLowerCase()
  const fallback = extension ? FALLBACK_TYPES[extension] : undefined
  if (!fallback) throw new Error(`unknown MIME type for clone ${cloneId}`)
  return fallback
}

function assertCanonicalLegacyCoordinate(ownerId: string, cloneId: string, path: string): void {
  const segments = path.split('/')
  const validFilename = /^original\.(wav|mp3|m4a|mp4|webm|aac)$/i
  if (!ownerId || !cloneId || segments.some((segment) => !segment || segment === '.' || segment === '..')
    || segments.length !== 4
    || segments[0] !== ownerId
    || segments[1] !== 'clones'
    || segments[2] !== cloneId
    || !validFilename.test(segments[3])) {
    throw new Error(`invalid legacy sample coordinate for clone ${cloneId}`)
  }
}

async function bytesFor(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer())
}

function assertObjectMatches(
  bytes: Uint8Array,
  entry: VoiceCloneSampleManifestEntry,
  label: 'source' | 'destination',
): void {
  if (bytes.byteLength !== entry.bytes || sha256(bytes) !== entry.sha256) {
    throw new Error(`${label} checksum mismatch for clone ${entry.cloneId}`)
  }
}

export function parseVoiceCloneSampleMigrationFlags(args: string[]): VoiceCloneSampleMigrationFlags {
  const manifestIndexes = args.flatMap((argument, index) => argument === '--manifest' ? [index] : [])
  if (manifestIndexes.length !== 1) throw new Error('exactly one --manifest path is required')

  const manifestIndex = manifestIndexes[0]
  const manifestPath = args[manifestIndex + 1]
  if (!manifestPath || manifestPath.startsWith('--')) throw new Error('--manifest requires a path')

  const apply = args.includes('--apply')
  const deleteSource = args.includes('--delete-source')
  const restoreSource = args.includes('--restore-source')
  if ([apply, deleteSource, restoreSource].filter(Boolean).length > 1) {
    throw new Error('--apply, --delete-source, and --restore-source are separate phases')
  }

  const recognised = new Set(['--manifest', manifestPath, '--apply', '--delete-source', '--restore-source'])
  const unknown = args.find((argument) => !recognised.has(argument))
  if (unknown) throw new Error(`unknown argument: ${unknown}`)

  return {
    mode: restoreSource ? 'restore-source' : deleteSource ? 'delete-source' : apply ? 'apply' : 'prepare',
    manifestPath,
  }
}

export function validateVoiceCloneSampleManifest(value: unknown): asserts value is VoiceCloneSampleManifest {
  if (!value || typeof value !== 'object') throw new Error('manifest integrity check failed')
  const manifest = value as Partial<VoiceCloneSampleManifest>
  if (manifest.version !== 1 || !Array.isArray(manifest.entries)
    || typeof manifest.manifestId !== 'string') {
    throw new Error('manifest integrity check failed')
  }

  const cloneIds = new Set<string>()
  let previousCloneId: string | null = null
  for (const candidate of manifest.entries) {
    if (!candidate || typeof candidate !== 'object') throw new Error('manifest integrity check failed')
    const entry = candidate as VoiceCloneSampleManifestEntry
    if (typeof entry.entryId !== 'string' || typeof entry.cloneId !== 'string' || !entry.cloneId
      || typeof entry.ownerId !== 'string' || !entry.ownerId
      || entry.source?.bucket !== SOURCE_BUCKET || typeof entry.source.path !== 'string' || !entry.source.path
      || entry.destination?.bucket !== DESTINATION_BUCKET
      || entry.destination.path !== entry.source.path
      || !Number.isSafeInteger(entry.bytes) || entry.bytes <= 0
      || typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(entry.sha256)
      || typeof entry.contentType !== 'string' || !entry.contentType) {
      throw new Error('manifest integrity check failed')
    }
    if (cloneIds.has(entry.cloneId) || (previousCloneId !== null && entry.cloneId <= previousCloneId)) {
      throw new Error('manifest integrity check failed')
    }
    cloneIds.add(entry.cloneId)
    previousCloneId = entry.cloneId
    try {
      assertCanonicalLegacyCoordinate(entry.ownerId, entry.cloneId, entry.source.path)
    } catch {
      throw new Error('manifest integrity check failed')
    }

    const withoutId = {
      cloneId: entry.cloneId,
      ownerId: entry.ownerId,
      source: entry.source,
      destination: entry.destination,
      bytes: entry.bytes,
      sha256: entry.sha256,
      contentType: entry.contentType,
    }
    if (entry.entryId !== entryIdFor(withoutId)) throw new Error('manifest integrity check failed')
  }

  if (manifest.manifestId !== manifestIdFor(manifest.entries)) {
    throw new Error('manifest integrity check failed')
  }
}

export async function buildVoiceCloneSampleManifest(
  client: SupabaseClient,
): Promise<VoiceCloneSampleManifest> {
  const entries: VoiceCloneSampleManifestEntry[] = []
  let cursor: string | null = null

  for (;;) {
    let query = client
      .from('cloned_voices')
      .select('id, publisher_id, ref_audio_path, ref_audio_bucket')
      .not('ref_audio_path', 'is', null)
      .order('id', { ascending: true })
    if (cursor !== null) query = query.gt('id', cursor)
    const { data, error } = await query.limit(PAGE_SIZE)
    if (error) throw new Error('failed to read cloned voice sample paths')

    const rows = (data ?? []) as Array<{
      id: string
      publisher_id: string
      ref_audio_path: string
      ref_audio_bucket?: string | null
    }>
    for (const row of rows) {
      if (row.ref_audio_bucket && row.ref_audio_bucket !== SOURCE_BUCKET) continue
      assertCanonicalLegacyCoordinate(row.publisher_id, row.id, row.ref_audio_path)
      const { data: source, error: downloadError } = await client.storage
        .from(SOURCE_BUCKET)
        .download(row.ref_audio_path)
      if (downloadError || !source) {
        throw new Error(`source download failed for clone ${row.id}`)
      }
      const bytes = await bytesFor(source)
      if (bytes.byteLength === 0) throw new Error(`source is empty for clone ${row.id}`)
      const withoutId = {
        cloneId: row.id,
        ownerId: row.publisher_id,
        source: { bucket: SOURCE_BUCKET, path: row.ref_audio_path },
        destination: { bucket: DESTINATION_BUCKET, path: row.ref_audio_path },
        bytes: bytes.byteLength,
        sha256: sha256(bytes),
        contentType: contentTypeFor(row.ref_audio_path, source, row.id),
      } satisfies Omit<VoiceCloneSampleManifestEntry, 'entryId'>
      entries.push({ entryId: entryIdFor(withoutId), ...withoutId })
    }

    if (rows.length < PAGE_SIZE) break
    cursor = rows.at(-1)!.id
  }

  const manifest: VoiceCloneSampleManifest = {
    version: 1,
    manifestId: manifestIdFor(entries),
    entries,
  }
  validateVoiceCloneSampleManifest(manifest)
  return manifest
}

async function assertCurrentRowBinding(
  client: SupabaseClient,
  entry: VoiceCloneSampleManifestEntry,
  allowedBuckets: string[],
): Promise<void> {
  const { data, error } = await client
    .from('cloned_voices')
    .select('id, publisher_id, ref_audio_path, ref_audio_bucket')
    .eq('id', entry.cloneId)
    .maybeSingle()
  const row = data as {
    publisher_id?: string
    ref_audio_path?: string | null
    ref_audio_bucket?: string | null
  } | null
  if (error || !row
    || row.publisher_id !== entry.ownerId
    || row.ref_audio_path !== entry.source.path
    || !allowedBuckets.includes(row.ref_audio_bucket ?? SOURCE_BUCKET)) {
    throw new Error(`current row binding mismatch for clone ${entry.cloneId}`)
  }
}

async function downloadVerified(
  client: SupabaseClient,
  entry: VoiceCloneSampleManifestEntry,
  coordinate: 'source' | 'destination',
): Promise<Uint8Array | null> {
  const location = entry[coordinate]
  const { data, error } = await client.storage.from(location.bucket).download(location.path)
  if (error || !data) {
    if (objectNotFound(error)) return null
    throw new Error(`${coordinate} download failed for clone ${entry.cloneId}`)
  }
  const bytes = await bytesFor(data)
  assertObjectMatches(bytes, entry, coordinate)
  return bytes
}

export async function applyVoiceCloneSampleManifest(
  client: SupabaseClient,
  manifest: VoiceCloneSampleManifest,
): Promise<{ considered: number; copied: number; verified: number }> {
  validateVoiceCloneSampleManifest(manifest)
  let copied = 0
  let verified = 0

  for (const entry of manifest.entries) {
    await assertCurrentRowBinding(client, entry, [SOURCE_BUCKET, DESTINATION_BUCKET])
    let destination = await downloadVerified(client, entry, 'destination')
    if (!destination) {
      const source = await downloadVerified(client, entry, 'source')
      if (!source) throw new Error(`source object missing for clone ${entry.cloneId}`)

      const { error: uploadError } = await client.storage
        .from(entry.destination.bucket)
        .upload(entry.destination.path, source, { contentType: entry.contentType, upsert: false })
      if (uploadError && !alreadyExists(uploadError)) {
        throw new Error(`upload failed for clone ${entry.cloneId}`)
      }
      destination = await downloadVerified(client, entry, 'destination')
      if (!destination) throw new Error(`destination verification failed for clone ${entry.cloneId}`)
      if (!uploadError) copied += 1
    }
    verified += 1

    const { error: updateError } = await client
      .from('cloned_voices')
      .update({ ref_audio_bucket: entry.destination.bucket })
      .eq('id', entry.cloneId)
      .eq('publisher_id', entry.ownerId)
      .eq('ref_audio_path', entry.source.path)
    if (updateError) throw new Error(`database update failed for clone ${entry.cloneId}`)
    await assertCurrentRowBinding(client, entry, [DESTINATION_BUCKET])
  }

  return { considered: manifest.entries.length, copied, verified }
}

export async function deleteVoiceCloneSampleSources(
  client: SupabaseClient,
  manifest: VoiceCloneSampleManifest,
): Promise<{ considered: number; deleted: number }> {
  validateVoiceCloneSampleManifest(manifest)
  let deleted = 0

  for (const entry of manifest.entries) {
    await assertCurrentRowBinding(client, entry, [DESTINATION_BUCKET])
    const destination = await downloadVerified(client, entry, 'destination')
    if (!destination) throw new Error(`destination object missing for clone ${entry.cloneId}`)

    const source = await downloadVerified(client, entry, 'source')
    if (!source) continue
    await assertCurrentRowBinding(client, entry, [DESTINATION_BUCKET])
    const { error } = await client.storage.from(entry.source.bucket).remove([entry.source.path])
    if (error) throw new Error(`source cleanup failed for clone ${entry.cloneId}`)
    deleted += 1
  }

  return { considered: manifest.entries.length, deleted }
}

export async function restoreVoiceCloneSampleSources(
  client: SupabaseClient,
  manifest: VoiceCloneSampleManifest,
): Promise<{ considered: number; restored: number; verified: number }> {
  validateVoiceCloneSampleManifest(manifest)
  let restored = 0
  let verified = 0

  for (const entry of manifest.entries) {
    await assertCurrentRowBinding(client, entry, [DESTINATION_BUCKET])
    const destination = await downloadVerified(client, entry, 'destination')
    if (!destination) throw new Error(`destination object missing for clone ${entry.cloneId}`)

    let source = await downloadVerified(client, entry, 'source')
    if (!source) {
      const { error } = await client.storage
        .from(entry.source.bucket)
        .upload(entry.source.path, destination, { contentType: entry.contentType, upsert: false })
      if (error && !alreadyExists(error)) throw new Error(`source restoration failed for clone ${entry.cloneId}`)
      source = await downloadVerified(client, entry, 'source')
      if (!source) throw new Error(`source restoration verification failed for clone ${entry.cloneId}`)
      if (!error) restored += 1
    }
    verified += 1
  }

  return { considered: manifest.entries.length, restored, verified }
}

export async function migrateVoiceCloneSamples(
  client: SupabaseClient,
  flags: VoiceCloneSampleMigrationFlags,
  log: (message: string) => void = console.log,
  store: VoiceCloneSampleManifestStore = fileManifestStore,
): Promise<{ considered: number; copied: number; deleted: number; manifestId: string }> {
  if (flags.mode === 'prepare') {
    const manifest = await buildVoiceCloneSampleManifest(client)
    await store.writeImmutable(flags.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
    log(JSON.stringify({ mode: flags.mode, manifestId: manifest.manifestId, entries: manifest.entries.length }))
    for (const entry of manifest.entries) log(JSON.stringify(entry))
    return {
      considered: manifest.entries.length,
      copied: 0,
      deleted: 0,
      manifestId: manifest.manifestId,
    }
  }

  let manifest: unknown
  try {
    manifest = JSON.parse(await store.read(flags.manifestPath))
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('manifest is not valid JSON')
    throw error
  }
  validateVoiceCloneSampleManifest(manifest)

  if (flags.mode === 'apply') {
    const result = await applyVoiceCloneSampleManifest(client, manifest)
    log(JSON.stringify({ mode: flags.mode, manifestId: manifest.manifestId, ...result }))
    return { considered: result.considered, copied: result.copied, deleted: 0, manifestId: manifest.manifestId }
  }

  if (flags.mode === 'restore-source') {
    const result = await restoreVoiceCloneSampleSources(client, manifest)
    log(JSON.stringify({ mode: flags.mode, manifestId: manifest.manifestId, ...result }))
    return {
      considered: result.considered,
      copied: result.restored,
      deleted: 0,
      manifestId: manifest.manifestId,
    }
  }

  const result = await deleteVoiceCloneSampleSources(client, manifest)
  log(JSON.stringify({ mode: flags.mode, manifestId: manifest.manifestId, ...result }))
  return { considered: result.considered, copied: 0, deleted: result.deleted, manifestId: manifest.manifestId }
}

async function main() {
  config({ path: '.env.local' })
  const flags = parseVoiceCloneSampleMigrationFlags(process.argv.slice(2))
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceKey) throw new Error('Supabase service credentials are required')

  const client = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const result = await migrateVoiceCloneSamples(client, flags)
  console.log(JSON.stringify({ mode: flags.mode, ...result }))
}

const entrypoint = process.argv[1]
if (entrypoint && import.meta.url === pathToFileURL(entrypoint).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
