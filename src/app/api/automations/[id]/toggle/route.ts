import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

// POST - Toggle automation status (active/paused)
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

    // Get current status, completeness fields, and lens archive status in one query
    const { data: existing, error: fetchError } = await supabase
      .from('automations')
      .select('status, format_spec_id, lens_id, lenses (archived_at)')
      .eq('id', id)
      .eq('publisher_id', user.id)
      .single()

    if (fetchError || !existing) {
      return NextResponse.json({ error: 'Automation not found' }, { status: 404 })
    }

    // Toggle status
    const newStatus = existing.status === 'active' ? 'paused' : 'active'

    // Validate completeness before activation
    if (newStatus === 'active') {
      if (!existing.format_spec_id) {
        return NextResponse.json(
          { error: 'Cannot activate: no content format selected. Edit this automation to choose a format.' },
          { status: 400 }
        )
      }
      if (!existing.lens_id) {
        return NextResponse.json(
          { error: 'Cannot activate: no House Lens selected. Edit this automation to choose a House Lens.' },
          { status: 400 }
        )
      }

      // Check if the lens is archived (from the JOIN above)
      const lensData = existing.lenses as { archived_at: string | null } | { archived_at: string | null }[] | null
      const lensRecord = Array.isArray(lensData) ? lensData[0] : lensData
      if (lensRecord?.archived_at) {
        return NextResponse.json(
          { error: 'Cannot activate: the selected House Lens has been archived. Edit this automation to choose a different lens.' },
          { status: 400 }
        )
      }
    }

    const { data: automation, error } = await supabase
      .from('automations')
      .update({
        status: newStatus,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('publisher_id', user.id)
      .select(`
        *,
        format_specs (
          id,
          format,
          spec_name
        )
      `)
      .single()

    if (error) {
      console.error('Error toggling automation:', error)
      return NextResponse.json({ error: 'Failed to toggle automation' }, { status: 500 })
    }

    return NextResponse.json({
      success: true,
      automation,
    })
  } catch (error) {
    console.error('Error in POST /api/automations/[id]/toggle:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
