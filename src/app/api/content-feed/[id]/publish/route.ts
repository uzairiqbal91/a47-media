import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

type RouteParams = { params: Promise<{ id: string }> }

/**
 * POST /api/content-feed/[id]/publish
 *
 * Schedule or publish content to social platforms.
 * Creates content_output_posts entries for each platform.
 *
 * Body:
 *   platforms: string[] — platforms to publish to
 *   scheduled_at?: string — ISO datetime for scheduled publish (optional)
 */
export async function POST(req: NextRequest, { params }: RouteParams) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json()
  const { platforms, scheduled_at } = body

  if (!Array.isArray(platforms) || platforms.length === 0) {
    return NextResponse.json({ error: 'platforms array is required' }, { status: 400 })
  }

  const validPlatforms = ['youtube', 'tiktok', 'facebook', 'instagram', 'linkedin', 'x']
  const invalid = platforms.filter((p: string) => !validPlatforms.includes(p))
  if (invalid.length > 0) {
    return NextResponse.json({ error: `Invalid platforms: ${invalid.join(', ')}` }, { status: 400 })
  }

  // Verify content output exists and is approved
  const { data: contentOutput } = await supabase
    .from('content_outputs')
    .select('id, review_status, client_workspace_id')
    .eq('id', id)
    .single()

  if (!contentOutput) {
    return NextResponse.json({ error: 'Content output not found' }, { status: 404 })
  }

  if (contentOutput.review_status !== 'approved' && contentOutput.review_status !== 'published') {
    return NextResponse.json({ error: 'Content must be approved before publishing' }, { status: 400 })
  }

  // Verify ownership — workspace check or fallback to run publisher_id
  if (contentOutput.client_workspace_id) {
    const { data: workspace } = await supabase
      .from('client_workspaces')
      .select('id')
      .eq('id', contentOutput.client_workspace_id)
      .single()

    if (!workspace) {
      return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
    }
  } else {
    // Pre-migration content: verify via run → publisher_id
    const { data: run } = await supabase
      .from('runs')
      .select('publisher_id')
      .eq('id', contentOutput.id)
      .single()

    // If we can't verify ownership, block
    if (!run || run.publisher_id !== user.id) {
      return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
    }
  }

  // Create content_output_posts entries (upsert to handle retries)
  const posts = platforms.map((platform: string) => ({
    content_output_id: id,
    platform,
    status: scheduled_at ? 'scheduled' : 'pending',
    payload: scheduled_at ? { scheduled_at } : {},
  }))

  const { error: insertError } = await supabase
    .from('content_output_posts')
    .upsert(posts, { onConflict: 'content_output_id,platform' })

  if (insertError) {
    console.error('[content-feed/publish] Insert error:', insertError)
    return NextResponse.json({ error: 'Failed to create publish entries' }, { status: 500 })
  }

  // Update review status to published
  await supabase
    .from('content_outputs')
    .update({ review_status: 'published' })
    .eq('id', id)

  return NextResponse.json({
    success: true,
    platforms,
    scheduled: !!scheduled_at,
  })
}
