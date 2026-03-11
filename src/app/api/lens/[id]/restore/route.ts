import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

/**
 * Restore an archived House Lens.
 * POST /api/lens/[id]/restore
 *
 * Sets archived_at = NULL on a lens the user owns.
 * Returns 404 if lens doesn't exist or isn't owned by user.
 * Returns 400 if lens is not currently archived.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: lensId } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Verify lens exists, is owned by user, and is archived
    const { data: lens, error: lensError } = await supabase
      .from('lenses')
      .select('id, name, archived_at')
      .eq('id', lensId)
      .eq('publisher_id', user.id)
      .single()

    if (lensError || !lens) {
      return NextResponse.json({ error: 'Lens not found' }, { status: 404 })
    }

    if (!lens.archived_at) {
      return NextResponse.json({ error: 'Lens is not archived' }, { status: 400 })
    }

    // Restore the lens
    const { error: restoreError } = await supabase
      .from('lenses')
      .update({ archived_at: null })
      .eq('id', lensId)
      .eq('publisher_id', user.id)

    if (restoreError) {
      console.error('[Lens Restore] Error:', restoreError)
      return NextResponse.json({ error: 'Failed to restore lens' }, { status: 500 })
    }

    return NextResponse.json({ restored: true, lens_id: lensId })
  } catch (error) {
    console.error('[Lens Restore] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
