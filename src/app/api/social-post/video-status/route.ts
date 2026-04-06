import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { pollSeedanceJob } from '@/lib/ai/ai-video-providers'

export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const taskId = request.nextUrl.searchParams.get('taskId')
    if (!taskId) {
      return NextResponse.json({ error: 'Missing taskId' }, { status: 400 })
    }

    const result = await pollSeedanceJob(taskId)

    console.log(`[SocialPost] Video poll: taskId=${taskId}, status=${result.status}${result.videoUrl ? ', hasUrl=true' : ''}${result.errorMessage ? `, error=${result.errorMessage}` : ''}`)

    return NextResponse.json({
      status: result.status,
      videoUrl: result.videoUrl || null,
      errorMessage: result.errorMessage || null,
    })
  } catch (error) {
    console.error('Video status poll failed:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Poll failed' },
      { status: 500 },
    )
  }
}
