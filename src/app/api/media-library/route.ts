import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { AI_VOICE_BUCKET } from '@/lib/ai/ai-voice-models'

const PAGE_SIZE = 50
type ArchiveType = 'images' | 'videos' | 'voice'

function archiveType(value: string | null): ArchiveType | null {
  return value === 'images' || value === 'videos' || value === 'voice' ? value : null
}

function sourceLabel(source: string | null | undefined) {
  if (source === 'story-studio') return 'Story Studio'
  if (source === 'ugc-reel') return 'Reels'
  return 'AI Studio'
}

function page<T extends { created_at: string }>(items: T[], offset: number) {
  const ordered = [...items].sort((a, b) => b.created_at.localeCompare(a.created_at))
  return { items: ordered.slice(offset, offset + PAGE_SIZE), hasMore: ordered.length > offset + PAGE_SIZE }
}

/**
 * The dedicated archive read path intentionally does not reuse the studio-history APIs:
 * those views exclude retired product output. Every query remains user-scoped via RLS and
 * an explicit publisher_id filter.
 */
export async function GET(request: NextRequest) {
  const type = archiveType(request.nextUrl.searchParams.get('type'))
  if (!type) return NextResponse.json({ error: 'Invalid archive type' }, { status: 400 })

  const offset = Math.max(0, Number.parseInt(request.nextUrl.searchParams.get('offset') ?? '0', 10) || 0)
  const end = offset + PAGE_SIZE - 1
  // One extra row per source so merged `hasMore` is true when a single source has a full page.
  const fetchLimit = offset + PAGE_SIZE + 1
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  if (type === 'images') {
    const { data, error, count } = await supabase
      .from('ai_image_generations')
      .select('*', { count: 'exact' })
      .eq('publisher_id', user.id)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .range(offset, end)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({
      images: (data ?? []).map((item) => ({ ...item, sourceLabel: sourceLabel(item.source) })),
      hasMore: (count ?? 0) > end + 1,
    })
  }

  if (type === 'videos') {
    const [videoResult, avatarResult] = await Promise.all([
      supabase.from('ai_video_generations').select('*').eq('publisher_id', user.id).order('created_at', { ascending: false }).range(0, fetchLimit - 1),
      supabase.from('ai_avatar_generations').select('*').eq('publisher_id', user.id).order('created_at', { ascending: false }).range(0, fetchLimit - 1),
    ])
    if (videoResult.error || avatarResult.error) {
      return NextResponse.json({ error: videoResult.error?.message ?? avatarResult.error?.message ?? 'Failed to load videos' }, { status: 500 })
    }
    const videos = (videoResult.data ?? []).map((item) => ({ ...item, sourceLabel: sourceLabel(item.source) }))
    const avatars = (avatarResult.data ?? []).map((item) => ({
      id: item.id,
      publisher_id: item.publisher_id,
      prompt: item.script,
      model: 'AI Avatar',
      options: {},
      status: item.status,
      video_url: item.video_url,
      storage_path: item.storage_path,
      error_message: item.error_message,
      credit_cost: item.credits_charged,
      credits_refunded: item.credits_refunded,
      storage_provider: 'supabase',
      created_at: item.created_at,
      updated_at: item.updated_at,
      completed_at: item.completed_at,
      sourceLabel: 'AI Avatar',
    }))
    const result = page([...videos, ...avatars], offset)
    return NextResponse.json({ videos: result.items, hasMore: result.hasMore })
  }

  const [voiceResult, storyResult, reelResult] = await Promise.all([
    supabase.from('ai_voice_generations').select('*').eq('publisher_id', user.id).order('created_at', { ascending: false }).range(0, fetchLimit - 1),
    supabase.from('story_scenes').select('id, publisher_id, script_text, narration_audio_url, narration_status, created_at, updated_at').eq('publisher_id', user.id).not('narration_audio_url', 'is', null).order('created_at', { ascending: false }).range(0, fetchLimit - 1),
    supabase.from('ugc_reels').select('id, publisher_id, script, voice_audio_path, status, created_at, updated_at').eq('publisher_id', user.id).not('voice_audio_path', 'is', null).order('created_at', { ascending: false }).range(0, fetchLimit - 1),
  ])
  if (voiceResult.error || storyResult.error || reelResult.error) {
    return NextResponse.json({ error: voiceResult.error?.message ?? storyResult.error?.message ?? reelResult.error?.message ?? 'Failed to load voiceovers' }, { status: 500 })
  }
  const service = await createServiceClient()
  const direct = voiceResult.data ?? []
  const paths = direct.flatMap((item) => item.storage_path ? [item.storage_path] : [])
  const { data: signed } = paths.length ? await service.storage.from(AI_VOICE_BUCKET).createSignedUrls(paths, 60 * 60) : { data: [] }
  const urlByPath = new Map((signed ?? []).flatMap((item) => item.path && item.signedUrl ? [[item.path, item.signedUrl] as const] : []))
  const voices = [
    ...direct.map((item) => ({ ...item, audioUrl: item.storage_path ? urlByPath.get(item.storage_path) ?? null : null, sourceLabel: 'AI Voice' })),
    ...(storyResult.data ?? []).map((item) => ({
      id: `story-${item.id}`, model: 'story-narration', voice_id: 'story-narration', input_text: item.script_text ?? 'Story narration', word_count: 0, credits_charged: 0, credits_refunded: false,
      status: item.narration_status === 'ready' ? 'completed' : item.narration_status, storage_path: null, duration_sec: null, error_code: null, error_message: null,
      created_at: item.created_at, completed_at: null, audioUrl: item.narration_audio_url, sourceLabel: 'Story Studio',
    })),
    ...(reelResult.data ?? []).map((item) => ({
      id: `reel-${item.id}`, model: 'reel-voiceover', voice_id: 'reel-voiceover', input_text: item.script, word_count: 0, credits_charged: 0, credits_refunded: false,
      status: item.status === 'ready' ? 'completed' : item.status === 'failed' ? 'failed' : 'processing', storage_path: item.voice_audio_path, duration_sec: null, error_code: null, error_message: null,
      created_at: item.created_at, completed_at: null, audioUrl: item.voice_audio_path ? supabase.storage.from('ai_videos').getPublicUrl(item.voice_audio_path).data.publicUrl : null, sourceLabel: 'Reels',
    })),
  ]
  const result = page(voices, offset)
  return NextResponse.json({ generations: result.items, hasMore: result.hasMore })
}
