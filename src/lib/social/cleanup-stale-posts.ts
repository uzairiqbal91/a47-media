import { SupabaseClient } from '@supabase/supabase-js'

/**
 * Mark stale social posts (stuck at `uploading` for >30 minutes) as failed.
 *
 * Timeout is 30 minutes (increased from 15) to account for Post for Me
 * intermediary latency on large video uploads. This is the safety net
 * when webhooks are delayed or lost.
 */
export async function cleanupStalePosts(supabase: SupabaseClient): Promise<void> {
  const thirtyMinutesAgo = new Date(Date.now() - 30 * 60 * 1000).toISOString()

  const { data: stale } = await supabase
    .from('content_output_posts')
    .select('id')
    .eq('status', 'uploading')
    .lt('updated_at', thirtyMinutesAgo)

  if (!stale || stale.length === 0) return

  await supabase
    .from('content_output_posts')
    .update({
      status: 'failed',
      error_message: 'Post timed out',
    })
    .eq('status', 'uploading')
    .in(
      'id',
      stale.map((row) => row.id)
    )
}

