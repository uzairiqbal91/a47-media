/**
 * Emergency reupload script — run after reverting CDN-first feature.
 * Downloads videos still on BytePlus CDN URLs and reuploads to Supabase.
 * Run with: npx tsx scripts/emergency-reupload.ts
 *
 * Required env vars: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */

import { createClient } from '@supabase/supabase-js'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY)

// SSRF allowlist — must match ALLOWED_VIDEO_HOSTS in ai-video-providers.ts
const ALLOWED_HOSTS = ['volces.com', 'bytepluses.com']
function isAllowedHost(url: string): boolean {
  try {
    const { hostname } = new URL(url)
    return ALLOWED_HOSTS.some(h => hostname === h || hostname.endsWith('.' + h))
  } catch {
    return false
  }
}

async function main() {
  // Find all videos stuck on CDN URLs
  const { data: stuck, error } = await supabase
    .from('ai_video_generations')
    .select('id, publisher_id, provider_video_url, credit_cost')
    .in('reupload_status', ['pending', 'uploading'])
    .not('provider_video_url', 'is', null)

  if (error) {
    console.error('Query failed:', error.message)
    process.exit(1)
  }

  console.log(`Found ${stuck?.length ?? 0} videos to reupload`)
  if (!stuck?.length) return

  let succeeded = 0
  let failed = 0
  let lost = 0

  for (const row of stuck) {
    try {
      // SSRF check — validate URL before fetching from operator's machine
      if (!isAllowedHost(row.provider_video_url)) {
        console.error(`[SKIP] ${row.id} — URL failed SSRF check: ${row.provider_video_url.slice(0, 80)}`)
        failed++
        continue
      }

      // Check if CDN URL is still accessible
      const head = await fetch(row.provider_video_url, { method: 'HEAD' })
      if (!head.ok) {
        console.error(`[LOST] ${row.id} — CDN returned ${head.status}, refunding credits`)
        await supabase.rpc('refund_credits', {
          p_publisher_id: row.publisher_id,
          p_amount: row.credit_cost,
          p_description: `AI Video refund — CDN URL expired during revert — ${row.credit_cost} credits`,
          p_related_id: row.id,
          p_video_gen_id: row.id,
        })
        await supabase
          .from('ai_video_generations')
          .update({
            reupload_status: 'failed',
            status: 'failed',
            error_message: 'CDN URL expired during revert',
          })
          .eq('id', row.id)
        lost++
        continue
      }

      // Download video
      const response = await fetch(row.provider_video_url)
      if (!response.ok) throw new Error(`Download failed: ${response.status}`)
      const buffer = Buffer.from(await response.arrayBuffer())
      const storagePath = `${row.publisher_id}/${row.id}.mp4`

      // Upload to Supabase
      const { error: uploadError } = await supabase.storage
        .from('ai_videos')
        .upload(storagePath, buffer, { contentType: 'video/mp4', upsert: true })

      if (uploadError) throw new Error(`Upload failed: ${uploadError.message}`)

      const videoUrl = `${SUPABASE_URL}/storage/v1/object/public/ai_videos/${storagePath}`

      await supabase
        .from('ai_video_generations')
        .update({
          video_url: videoUrl,
          storage_path: storagePath,
          storage_provider: 'supabase',
          reupload_status: 'completed',
          reupload_completed_at: new Date().toISOString(),
        })
        .eq('id', row.id)

      console.log(`[OK] ${row.id} (${(buffer.byteLength / 1024 / 1024).toFixed(1)}MB)`)
      succeeded++
    } catch (err) {
      console.error(`[FAIL] ${row.id}:`, err instanceof Error ? err.message : err)
      failed++
    }
  }

  console.log(`\nDone: ${succeeded} succeeded, ${failed} failed, ${lost} lost (CDN expired)`)
}

main().catch(console.error)
