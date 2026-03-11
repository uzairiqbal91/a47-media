import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

/**
 * List lenses for the current user (id + name only).
 * GET /api/lens/list
 * GET /api/lens/list?include_archived=true  — includes archived lenses with archived_at field
 */
export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const includeArchived = request.nextUrl.searchParams.get('include_archived') === 'true'

    let query = supabase
      .from('lenses')
      .select(includeArchived ? 'id, name, archived_at' : 'id, name')
      .eq('publisher_id', user.id)

    if (!includeArchived) {
      query = query.is('archived_at', null)
    }

    const { data: lenses, error } = await query.order('created_at', { ascending: true })

    if (error) {
      return NextResponse.json({ error: 'Failed to fetch lenses' }, { status: 500 })
    }

    return NextResponse.json(lenses || [])
  } catch (error) {
    console.error('[Lens List] Error:', error)
    return NextResponse.json({ error: 'Failed to fetch lenses' }, { status: 500 })
  }
}
