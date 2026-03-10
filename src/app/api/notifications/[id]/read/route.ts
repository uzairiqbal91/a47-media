import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

// POST - Mark notification as read
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Support toggling: body may contain { read: false } to mark as unread
    let markAsRead = true
    try {
      const body = await request.json()
      if (body && typeof body.read === 'boolean') {
        markAsRead = body.read
      }
    } catch {
      // No body or invalid JSON — default to marking as read
    }

    const { error } = await supabase
      .from('notifications')
      .update({ is_read: markAsRead })
      .eq('id', id)
      .eq('publisher_id', user.id)

    if (error) {
      console.error('Error marking notification as read:', error)
      return NextResponse.json({ error: 'Failed to mark notification as read' }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error in POST /api/notifications/[id]/read:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
