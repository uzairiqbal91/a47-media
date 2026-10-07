import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { readUsageSwitchedAt } from '@/lib/usage/usage-switch'
import { mergeActivityItems, normalizeCreditActivity, normalizeGenerationActivity, normalizeNotificationActivity } from '@/lib/activity/normalize'
import { withStudioImagePlayback, withStudioVideoPlayback } from '@/lib/storage/studio-signed-playback'

const LIMIT = 30

export async function GET(_request?: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const notifications = (supabase.from('notifications') as any).select('id,created_at,title,message,type,is_read,related_run_id').eq('publisher_id', user.id).order('created_at', { ascending: false }).limit(LIMIT)
    const unread = (supabase.from('notifications') as any).select('id', { count: 'exact', head: true }).eq('publisher_id', user.id).eq('is_read', false)
    const images = (supabase.from('ai_image_generations') as any).select('id,created_at,status,image_url,storage_path').eq('publisher_id', user.id).is('source', null).is('deleted_at', null).order('created_at', { ascending: false }).limit(LIMIT)
    const videos = (supabase.from('ai_video_generations') as any).select('id,created_at,status,video_url,credits_refunded').eq('publisher_id', user.id).is('source', null).order('created_at', { ascending: false }).limit(LIMIT)
    const voices = (supabase.from('ai_voice_generations') as any).select('id,created_at,status,credits_refunded').eq('publisher_id', user.id).order('created_at', { ascending: false }).limit(LIMIT)
    const credits = (supabase.from('credit_transactions') as any).select('id,created_at,amount,type,description').eq('publisher_id', user.id).order('created_at', { ascending: false }).limit(LIMIT)
    const [notificationResult, unreadResult, imageResult, videoResult, voiceResult, creditResult] = await Promise.all([notifications, unread, images, videos, voices, credits])
    if ([notificationResult, unreadResult, imageResult, videoResult, voiceResult, creditResult].some((result: any) => result.error)) return NextResponse.json({ error: 'Failed to load activity' }, { status: 500 })
    const service = await createServiceClient()
    const switchedAt = await readUsageSwitchedAt(service)
    const signedImages = await withStudioImagePlayback(
      service,
      user,
      (imageResult.data ?? []).map((row: Record<string, unknown>) => ({ ...row, publisher_id: user.id })),
    )
    const signedVideos = await withStudioVideoPlayback(
      service,
      user,
      (videoResult.data ?? []).map((row: Record<string, unknown>) => ({ ...row, publisher_id: user.id })),
    )
    const items = mergeActivityItems([
      ...(notificationResult.data ?? []).map(normalizeNotificationActivity),
      ...signedImages.map((row: Record<string, unknown>) => normalizeGenerationActivity('image', row)),
      ...signedVideos.map((row: Record<string, unknown>) => normalizeGenerationActivity('video', row)),
      ...(voiceResult.data ?? []).map((row: Record<string, unknown>) => normalizeGenerationActivity('voice', row)),
      ...(creditResult.data ?? []).map((row: Record<string, unknown>) => normalizeCreditActivity(row, switchedAt)),
    ])
    return NextResponse.json({ items, unreadCount: unreadResult.count ?? 0 })
  } catch (error) {
    console.error('[activity] Failed to load activity', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
