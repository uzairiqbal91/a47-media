import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

/**
 * List all lenses for the current user (id + name only).
 * GET /api/lens/list
 */
export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { data: lenses, error } = await supabase
      .from('lenses')
      .select('id, name')
      .eq('publisher_id', user.id)
      .is('archived_at', null)
      .order('created_at', { ascending: true })

    if (error) {
      return NextResponse.json({ error: 'Failed to fetch lenses' }, { status: 500 })
    }

    return NextResponse.json(lenses || [])
  } catch (error) {
    console.error('[Lens List] Error:', error)
    return NextResponse.json({ error: 'Failed to fetch lenses' }, { status: 500 })
  }
}
