import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { v4 as uuidv4 } from 'uuid'

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const formData = await request.formData()
    const avatar = formData.get('avatar') as string
    const platform = formData.get('platform') as string
    const title = formData.get('title') as string
    const news_id = formData.get('news_id') as string
    const videoUrl = formData.get('video_url') as string
    const heygen_video_id = formData.get('heygen_video_id') as string | null
    const thumbnail_url = formData.get('thumbnail_url') as string | null
    const aspect_ratio = formData.get('aspect_ratio') as string | null
    const language = formData.get('language') as string | null
    const voice_id = formData.get('voice_id') as string | null
    const script_text = formData.get('script_text') as string | null

    const missing: string[] = []
    if (!avatar) missing.push('avatar')
    if (!platform) missing.push('platform')
    if (!title) missing.push('title')
    if (!videoUrl) missing.push('video_url')
    if (missing.length > 0) {
      return NextResponse.json({ error: `Missing required fields: ${missing.join(', ')}` }, { status: 400 })
    }

    // Try to re-upload to Supabase storage, fall back to original URL
    let finalVideoUrl = videoUrl
    try {
      const serviceClient = await createServiceClient()
      const videoResponse = await fetch(videoUrl)
      if (videoResponse.ok) {
        const contentType = videoResponse.headers.get('content-type') || 'video/mp4'
        const arrayBuffer = await videoResponse.arrayBuffer()
        const buffer = Buffer.from(arrayBuffer)
        const urlFileName = videoUrl.split('/').pop()?.split('?')[0] || 'video.mp4'
        const fileName = `${user.id}/${Date.now()}-${urlFileName}`

        const { error: uploadError } = await serviceClient.storage
          .from('videos')
          .upload(fileName, buffer, { contentType })

        if (uploadError) {
          console.warn('[videos] Storage upload failed, using original URL:', uploadError.message)
        } else {
          const { data: urlData } = serviceClient.storage
            .from('videos')
            .getPublicUrl(fileName)
          if (urlData?.publicUrl) finalVideoUrl = urlData.publicUrl
        }
      } else {
        console.warn('[videos] Could not download video for re-upload, using original URL')
      }
    } catch (uploadErr) {
      console.warn('[videos] Re-upload failed, using original URL:', uploadErr)
    }

    const { data, error } = await supabase
      .from('videos')
      .insert([{
        id: uuidv4(),
        video_url: finalVideoUrl,
        avatar,
        platform,
        title,
        user_id: user.id,
        news_id: news_id || null,
        status: 'completed',
        heygen_video_id,
        thumbnail_url,
        aspect_ratio,
        language,
        voice_id,
        script_text,
      }])
      .select()

    if (error) {
      console.error('[videos] Insert error:', error)
      return NextResponse.json({ error: 'Failed to save video' }, { status: 500 })
    }

    return NextResponse.json({ message: 'Video saved successfully', data }, { status: 201 })
  } catch (err) {
    console.error('[videos] Error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { data, error } = await supabase
      .from('videos')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })

    if (error) {
      console.error('[videos] Fetch error:', error)
      return NextResponse.json({ error: 'Failed to fetch videos' }, { status: 500 })
    }

    return NextResponse.json({ data }, { status: 200 })
  } catch (err) {
    console.error('[videos] Error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const { id } = await request.json()
    if (!id) return NextResponse.json({ error: 'Missing video id' }, { status: 400 })

    // Fetch the video record first to get storage path
    const { data: video } = await supabase
      .from('videos')
      .select('video_url')
      .eq('id', id)
      .eq('user_id', user.id)
      .single()

    // RLS ensures user can only delete their own videos
    const { error } = await supabase
      .from('videos')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id)

    // Clean up storage file after DB delete
    if (!error && video?.video_url) {
      try {
        const serviceClient = await createServiceClient()
        // Extract storage path: URL contains /videos/ bucket prefix
        const urlParts = video.video_url.split('/videos/')
        if (urlParts.length > 1) {
          const storagePath = urlParts[urlParts.length - 1].split('?')[0]
          await serviceClient.storage.from('videos').remove([storagePath])
        }
      } catch (cleanupErr) {
        console.error('[videos] Storage cleanup error:', cleanupErr)
        // Non-fatal: DB record is already deleted
      }
    }

    if (error) {
      console.error('[videos] Delete error:', error)
      return NextResponse.json({ error: 'Failed to delete video' }, { status: 500 })
    }

    return NextResponse.json({ message: 'Video deleted' }, { status: 200 })
  } catch (err) {
    console.error('[videos] Error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
