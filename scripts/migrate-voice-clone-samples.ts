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
  apply: boolean
  deleteSource: boolean
}

export function parseVoiceCloneSampleMigrationFlags(args: string[]): VoiceCloneSampleMigrationFlags {
  const flags = {
    apply: args.includes('--apply'),
    deleteSource: args.includes('--delete-source'),
  }
  if (flags.deleteSource && !flags.apply) {
    throw new Error('--delete-source requires --apply')
  }
  return flags
}

function isNotFound(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const value = error as { message?: string; status?: number; statusCode?: string | number }
  return value.status === 404
    || String(value.statusCode) === '404'
    || value.message?.toLowerCase().includes('not found') === true
}

export async function migrateVoiceCloneSamples(
  client: SupabaseClient,
  flags: VoiceCloneSampleMigrationFlags,
  log: (message: string) => void = console.log,
): Promise<{ considered: number; copied: number; deleted: number }> {
  const rows: Array<{ id: string; ref_audio_path: string }> = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await client
      .from('cloned_voices')
      .select('id, ref_audio_path')
      .not('ref_audio_path', 'is', null)
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1)

    if (error) throw new Error('failed to read cloned voice sample paths')
    const page = (data ?? []) as Array<{ id: string; ref_audio_path: string }>
    rows.push(...page)
    if (page.length < PAGE_SIZE) break
  }

  let copiedCount = 0
  let deletedCount = 0

  for (const row of rows) {
    const objectPath = row.ref_audio_path as string
    if (!flags.apply) {
      log(JSON.stringify({ cloneId: row.id, path: objectPath, action: 'copy' }))
      continue
    }

    const { data: source, error: downloadError } = await client.storage
      .from(SOURCE_BUCKET)
      .download(objectPath)
    if (downloadError || !source) {
      if (isNotFound(downloadError)) {
        const { data: existingDestination, error: destinationError } = await client.storage
          .from(DESTINATION_BUCKET)
          .download(objectPath)
        if (!destinationError && existingDestination) {
          log(JSON.stringify({ cloneId: row.id, path: objectPath, action: 'already-copied' }))
          continue
        }
      }
      throw new Error(`download failed for clone ${row.id}`)
    }

    const bytes = new Uint8Array(await source.arrayBuffer())
    const extension = objectPath.split('.').pop()?.toLowerCase()
    const contentType = source.type || (extension ? FALLBACK_TYPES[extension] : undefined)
    if (!contentType) throw new Error(`unknown MIME type for clone ${row.id}`)

    const { error: uploadError } = await client.storage
      .from(DESTINATION_BUCKET)
      .upload(objectPath, bytes, { contentType, upsert: true })
    if (uploadError) throw new Error(`upload failed for clone ${row.id}`)

    const { data: destination, error: verificationError } = await client.storage
      .from(DESTINATION_BUCKET)
      .download(objectPath)
    if (verificationError || !destination || destination.size !== bytes.byteLength) {
      throw new Error(`verification failed for clone ${row.id}`)
    }
    copiedCount += 1

    if (flags.deleteSource) {
      const { error: removeError } = await client.storage.from(SOURCE_BUCKET).remove([objectPath])
      if (removeError) throw new Error(`source cleanup failed for clone ${row.id}`)
      deletedCount += 1
    }
  }

  return { considered: rows.length, copied: copiedCount, deleted: deletedCount }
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
  console.log(JSON.stringify({ mode: flags.apply ? 'apply' : 'dry-run', ...result }))
}

const entrypoint = process.argv[1]
if (entrypoint && import.meta.url === pathToFileURL(entrypoint).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
