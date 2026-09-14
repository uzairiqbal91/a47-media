import type { SupabaseClient } from '@supabase/supabase-js'

import { AGENT_VIDEO_STORYBOARD_KIND } from '@/lib/content/agent-media-kinds'

/**
 * ENG-624 — cheap existence probes for `/api/cron/agent-video-drain`.
 *
 * The route otherwise always runs three wide `content_outputs` + `runs` joins (stitch reclaim,
 * stitch-failure recover, approved storyboard drain). Skip those when nothing is in a drainable
 * state. Fail open toward work.
 */

async function probeExists(
  label: string,
  query: PromiseLike<{ data: Array<{ id?: string }> | null; error: { message: string } | null }>,
): Promise<boolean> {
  const { data, error } = await query
  if (error) {
    console.error(`[agent-video-drain] ${label} probe failed:`, error.message)
    return true
  }
  return (data?.length ?? 0) > 0
}

export async function hasAgentVideoDrainWork(client: SupabaseClient): Promise<boolean> {
  if (
    await probeExists(
      'stitching',
      client
        .from('content_outputs')
        .select('id')
        .eq('video_status', 'stitching')
        .eq('content->>kind', AGENT_VIDEO_STORYBOARD_KIND)
        .eq('is_current', true)
        .limit(1),
    )
  ) {
    return true
  }

  if (
    await probeExists(
      'stitch-failed',
      client
        .from('content_outputs')
        .select('id')
        .eq('video_status', 'failed')
        .like('video_stage', 'stitch failed:%')
        .eq('content->>kind', AGENT_VIDEO_STORYBOARD_KIND)
        .eq('is_current', true)
        .limit(1),
    )
  ) {
    return true
  }

  return probeExists(
    'approved-render',
    client
      .from('content_outputs')
      .select('id')
      .in('video_status', ['storyboarding', 'rendering'])
      .eq('review_status', 'approved')
      .eq('content->>kind', AGENT_VIDEO_STORYBOARD_KIND)
      .not('client_workspace_id', 'is', null)
      .eq('is_current', true)
      .limit(1),
  )
}
