import type { SupabaseClient } from '@supabase/supabase-js'

import type { SocialPlatform } from '@/lib/social/post-helpers'

/**
 * ENG-624 — cheap existence probes for `/api/cron/poll-postforme-posts`.
 *
 * The route otherwise always runs `reconcileLostSubmissions` (up to 25 rows + PFM HTTP) and then
 * the uploading poll. Skip both when nothing is uploading in the 24h window and no compliance
 * piece is sitting in `publishing`. Fail open toward work.
 */

async function probeExists(
  label: string,
  query: PromiseLike<{ data: Array<{ id?: string } | { content_output_id?: string }> | null; error: { message: string } | null }>,
): Promise<boolean> {
  const { data, error } = await query
  if (error) {
    console.error(`[poll-postforme] ${label} probe failed:`, error.message)
    return true
  }
  return (data?.length ?? 0) > 0
}

export async function hasPostformePollWork(
  client: SupabaseClient,
  platforms: readonly SocialPlatform[],
  now: number = Date.now(),
): Promise<boolean> {
  const twentyFourHoursAgo = new Date(now - 24 * 60 * 60 * 1000).toISOString()

  if (
    await probeExists(
      'uploading-posts',
      client
        .from('content_output_posts')
        .select('content_output_id')
        .eq('status', 'uploading')
        .in('platform', platforms as string[])
        .gte('updated_at', twentyFourHoursAgo)
        .limit(1),
    )
  ) {
    return true
  }

  return probeExists(
    'compliance-publishing',
    client
      .from('compliance_pieces')
      .select('content_output_id')
      .eq('status', 'publishing')
      .not('content_output_id', 'is', null)
      .limit(1),
  )
}
