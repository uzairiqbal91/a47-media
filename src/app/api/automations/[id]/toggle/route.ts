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

    // Get current status
    const { data: existing, error: fetchError } = await supabase
      .from('automations')
      .select('status')
      .eq('id', id)
      .eq('publisher_id', user.id)
      .single()

    if (fetchError || !existing) {
      return NextResponse.json({ error: 'Automation not found' }, { status: 404 })
    }

    // Toggle status
    const newStatus = existing.status === 'active' ? 'paused' : 'active'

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
