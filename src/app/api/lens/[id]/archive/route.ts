import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

/**
 * Archive a House Lens (soft-delete).
 * POST /api/lens/[id]/archive
 *
 * Checks for active dependencies before archiving:
 * - Active automations referencing this lens
 * - Publisher default_lens_id pointing to this lens
 *
 * If dependencies exist, returns { blocked: true, dependencies: [...] }
 * If clear, sets archived_at = NOW() and returns { archived: true }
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

    // Verify lens exists, is owned by user, and is not already archived
    const { data: lens, error: lensError } = await supabase
      .from('lenses')
      .select('id, name, archived_at')
      .eq('id', lensId)
      .eq('publisher_id', user.id)
      .single()

    if (lensError || !lens) {
      return NextResponse.json({ error: 'Lens not found' }, { status: 404 })
    }

    if (lens.archived_at) {
      return NextResponse.json({ error: 'Lens is already archived' }, { status: 400 })
    }

    // Check for active dependencies
    const dependencies: Array<{ type: string; id?: string; name?: string; link: string }> = []

    // 1. Check active automations
    const { data: activeAutomations } = await supabase
      .from('automations')
      .select('id, name')
      .eq('lens_id', lensId)
      .eq('publisher_id', user.id)
      .eq('status', 'active')

    if (activeAutomations && activeAutomations.length > 0) {
      for (const automation of activeAutomations) {
        dependencies.push({
          type: 'automation',
          id: automation.id,
          name: automation.name,
          link: `/dashboard/automations/${automation.id}`,
        })
      }
    }

    // 2. Check if this is the user's default lens
    const { data: publisher } = await supabase
      .from('publishers')
      .select('default_lens_id')
      .eq('id', user.id)
      .single()

    if (publisher?.default_lens_id === lensId) {
      dependencies.push({
        type: 'default_lens',
        link: '/dashboard/settings',
      })
    }

    // Block if dependencies exist
    if (dependencies.length > 0) {
      return NextResponse.json({
        blocked: true,
        dependencies,
      })
    }

    // Archive the lens
    const { error: archiveError } = await supabase
      .from('lenses')
      .update({ archived_at: new Date().toISOString() })
      .eq('id', lensId)
      .eq('publisher_id', user.id)

    if (archiveError) {
      console.error('[Lens Archive] Error:', archiveError)
      return NextResponse.json({ error: 'Failed to archive lens' }, { status: 500 })
    }

    return NextResponse.json({ archived: true, lens_id: lensId })
  } catch (error) {
    console.error('[Lens Archive] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
