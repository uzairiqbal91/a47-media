import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { pathToFileURL } from 'node:url'
import { STORAGE_BUCKET } from '../src/lib/ai/ai-image-models'
import { createImageThumbnail } from '../src/lib/ai/image-storage'
import { imageObjectPathForSign, IMAGE_SIGNED_TTL_SECONDS } from '../src/lib/storage/studio-signed-playback'
import { imageThumbnailPath } from '../src/lib/storage/image-thumbnail-path'

type Options = { publisherId: string; limit: number; afterId?: string; apply?: boolean }
type Row = { id: string; publisher_id: string; storage_path: string | null; image_url: string | null }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_SOURCE_BYTES = 30 * 1024 * 1024

export async function runImageThumbnailBackfill(client: SupabaseClient, options: Options) {
  if (!UUID.test(options.publisherId) || !Number.isInteger(options.limit) || options.limit < 1 || options.limit > 100 || (options.afterId && !UUID.test(options.afterId))) {
    throw new Error('Specify a publisher UUID, a batch limit from 1 to 100, and an optional cursor UUID.')
  }
  let query = client.from('ai_image_generations').select('id,publisher_id,storage_path,image_url')
    .eq('publisher_id', options.publisherId).eq('status', 'completed').is('deleted_at', null).order('id')
  if (options.afterId) query = query.gt('id', options.afterId)
  const { data, error } = await query.limit(options.limit)
  if (error) throw new Error('Image inventory could not be read.')
  const rows: Row[] = data ?? []
  const eligible = rows.flatMap(row => {
    if (row.publisher_id !== options.publisherId) return []
    const originalPath = imageObjectPathForSign(row)
    const thumbnailPath = imageThumbnailPath(originalPath)
    return originalPath && thumbnailPath ? [{ row, originalPath, thumbnailPath }] : []
  })
  const storage = client.storage.from(STORAGE_BUCKET)
  const signed = eligible.length ? await storage.createSignedUrls(eligible.map(item => item.thumbnailPath), IMAGE_SIGNED_TTL_SECONDS) : { data: [], error: null }
  if (signed.error) throw new Error('Existing thumbnail inventory could not be checked.')
  const existing = new Set((signed.data ?? []).filter(item => !item.error && item.signedUrl).map(item => item.path))
  const pending = eligible.filter(item => !existing.has(item.thumbnailPath))
  const result = { scanned: rows.length, pending: pending.length, created: 0, skipped: 0, unconfirmed: 0, originalBytes: 0, thumbnailBytes: 0, nextAfterId: rows.at(-1)?.id ?? null }
  if (!options.apply) return result

  for (const item of pending) {
    let thumbnail: Buffer | null
    try {
      const info = await storage.info(item.originalPath)
      const size = info.data?.size
      if (info.error || !size || !Number.isSafeInteger(size) || size > MAX_SOURCE_BYTES) { result.skipped++; continue }
      const original = await storage.download(item.originalPath)
      if (original.error || !original.data || original.data.size > MAX_SOURCE_BYTES) { result.skipped++; continue }
      thumbnail = await createImageThumbnail(Buffer.from(await original.data.arrayBuffer()))
      if (!thumbnail) { result.skipped++; continue }
      const current = await client.from('ai_image_generations').select('id,publisher_id,storage_path,image_url')
        .eq('id', item.row.id).eq('publisher_id', options.publisherId).eq('status', 'completed').is('deleted_at', null).maybeSingle()
      if (current.error || !current.data || current.data.publisher_id !== options.publisherId || imageObjectPathForSign(current.data) !== item.originalPath) { result.skipped++; continue }
      result.originalBytes += original.data.size
    } catch {
      result.skipped++
      continue
    }
    try {
      // Never replace an original or a preview created concurrently by the live generation path.
      const uploaded = await storage.upload(item.thumbnailPath, thumbnail, { contentType: 'image/webp', cacheControl: '600', upsert: false })
      if (uploaded.error) result.unconfirmed++
      else { result.created++; result.thumbnailBytes += thumbnail.length }
    } catch {
      // Observe this deterministic path before any future retry; a transport error is not proof of failure.
      result.unconfirmed++
    }
  }
  return result
}

async function main() {
  if (process.argv.includes('--help')) {
    console.log('node --env-file=.env.local --import tsx scripts/backfill-image-thumbnails.ts --publisher-id=<uuid> [--limit=25] [--after-id=<uuid>] [--apply]\nDry run by default: inventories one owner only; no downloads, uploads or database writes. --apply uploads missing previews only. Re-run a batch to observe unconfirmed paths before advancing nextAfterId.')
    return
  }
  const args = process.argv.slice(2)
  if (args.some(arg => !/^--(?:publisher-id|limit|after-id)=/.test(arg) && arg !== '--apply')) throw new Error('Unknown argument.')
  const value = (name: string) => args.find(arg => arg.startsWith(`--${name}=`))?.split('=')[1]
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Storage credentials are required.')
  const result = await runImageThumbnailBackfill(createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }), {
    publisherId: value('publisher-id') ?? '', limit: Number(value('limit') ?? 25), afterId: value('after-id'), apply: args.includes('--apply'),
  })
  console.log(JSON.stringify({ mode: args.includes('--apply') ? 'apply' : 'dry-run', ...result }))
  if (result.unconfirmed) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().catch(() => { console.error('Thumbnail backfill could not complete. Check arguments, owner scope and credentials; no automatic retry.'); process.exitCode = 1 })
}
