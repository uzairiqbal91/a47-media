import { SupabaseClient } from '@supabase/supabase-js'

/**
 * Mark stale social posts (stuck at `uploading` for >15 minutes) as failed.
 *
 * This mirrors the pattern used by cleanupStaleJobs() in the AI Videos flow,
 * but without any credit-refund semantics. It is safe to call on every
 * PublishModal mount before showing posting state.
 */
export async function cleanupStalePosts(supabase: SupabaseClient): Promise<void> {
  const fifteenMinutesAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString()

  const { data: stale } = await supabase
    .from('content_output_posts')
    .select('id')
    .eq('status', 'uploading')
    .lt('updated_at', fifteenMinutesAgo)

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

