import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const url = new URL(request.url)
    const id = url.searchParams.get('id')

    if (id) {
      const { data, error } = await supabase
        .from('videos')
        .select('*')
        .eq('id', id)
        .single()

      if (error) {
        console.error('Error fetching video by id:', error)
        return NextResponse.json({ error: 'Video not found' }, { status: 404 })
      }

      // ensure owner
      if (data.user_id !== user.id) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      }

      return NextResponse.json({ success: true, video: data })
    }

    // list all for current user
    const { data, error } = await supabase
      .from('videos')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })

    if (error) {
      console.error('Error listing videos:', error)
      return NextResponse.json({ error: 'Failed to fetch videos' }, { status: 500 })
    }

    return NextResponse.json({ success: true, videos: data })
  } catch (err) {
    console.error('GET /api/videos error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const body = await request.json()
    const { id, video_url, header, creator, avatar } = body

    if (!video_url) return NextResponse.json({ error: 'video_url required' }, { status: 400 })

    if (id) {
      // update (ensure ownership)
      const { data: existing } = await supabase
        .from('videos')
        .select('user_id')
        .eq('id', id)
        .single()

      if (!existing || existing.user_id !== user.id) {
        return NextResponse.json({ error: 'Not found or forbidden' }, { status: 404 })
      }

      const { data, error } = await supabase
        .from('videos')
        .update({ video_url, header, creator, avatar, updated_at: new Date().toISOString() })
        .eq('id', id)
        .select()
        .single()

      if (error) {
        console.error('Error updating video:', error)
        return NextResponse.json({ error: 'Failed to update video' }, { status: 500 })
      }

      return NextResponse.json({ success: true, video: data })
    }

    // create
    const { data, error } = await supabase
      .from('videos')
      .insert({ video_url, header: header || null, creator: creator || null, avatar: avatar || null, user_id: user.id })
      .select()
      .single()

    if (error) {
      console.error('Error creating video:', error)
      return NextResponse.json({ error: 'Failed to create video' }, { status: 500 })
    }

    return NextResponse.json({ success: true, video: data })
  } catch (err) {
    console.error('POST /api/videos error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// DELETE - delete a user's video. Accepts JSON body { id }
export async function DELETE(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const body = await request.json()
    const { id } = body

    if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 })

    const { data: existing, error: fetchErr } = await supabase
      .from('videos')
      .select('user_id')
      .eq('id', id)
      .single()

    if (fetchErr || !existing || existing.user_id !== user.id) {
      return NextResponse.json({ error: 'Not found or forbidden' }, { status: 404 })
    }

    const { error } = await supabase
      .from('videos')
      .delete()
      .eq('id', id)

    if (error) {
      console.error('Error deleting video:', error)
      return NextResponse.json({ error: 'Failed to delete' }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('DELETE /api/videos error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
