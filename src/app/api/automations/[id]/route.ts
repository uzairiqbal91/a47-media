import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

// GET - Fetch single automation
export async function GET(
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

    const { data: automation, error } = await supabase
      .from('automations')
      .select(`
        *,
        format_specs (
          id,
          format,
          spec_name
        ),
        lenses (
          id,
          name
        )
      `)
      .eq('id', id)
      .eq('publisher_id', user.id)
      .single()

    if (error || !automation) {
      return NextResponse.json({ error: 'Automation not found' }, { status: 404 })
    }

    return NextResponse.json({
      success: true,
      automation,
    })
  } catch (error) {
    console.error('Error in GET /api/automations/[id]:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// PATCH - Update automation
export async function PATCH(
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

    // Verify ownership
    const { data: existing } = await supabase
      .from('automations')
      .select('id')
      .eq('id', id)
      .eq('publisher_id', user.id)
      .single()

    if (!existing) {
      return NextResponse.json({ error: 'Automation not found' }, { status: 404 })
    }

    const body = await request.json()

    // Build update object
    const updates: Record<string, any> = {
      updated_at: new Date().toISOString(),
    }

    if (body.name !== undefined) {
      if (!body.name.trim()) {
        return NextResponse.json({ error: 'Name is required' }, { status: 400 })
      }
      updates.name = body.name.trim()
    }

    if (body.schedule_type !== undefined) {
      if (!['hourly', 'daily', 'weekly'].includes(body.schedule_type)) {
        return NextResponse.json({ error: 'Invalid schedule type' }, { status: 400 })
      }
      updates.schedule_type = body.schedule_type
    }

    if (body.schedule_time !== undefined) {
      updates.schedule_time = body.schedule_time
    }

    if (body.schedule_days !== undefined) {
      if (body.schedule_days !== null) {
        if (!Array.isArray(body.schedule_days) || !body.schedule_days.every((d: number) => Number.isInteger(d) && d >= 0 && d <= 6)) {
          return NextResponse.json({ error: 'Invalid day values in schedule_days' }, { status: 400 })
        }
      }
      updates.schedule_days = body.schedule_days
    }

    if (body.timezone !== undefined) {
      updates.timezone = body.timezone
    }

    if (body.selection_criteria !== undefined) {
      if (body.selection_criteria?.topic_description &&
          typeof body.selection_criteria.topic_description === 'string' &&
          body.selection_criteria.topic_description.length > 500) {
        return NextResponse.json({ error: 'Topic description must be 500 characters or less' }, { status: 400 })
      }
      updates.selection_criteria = body.selection_criteria
    }

    if (body.format_spec_id !== undefined) {
      // Validate format_spec exists
      const { data: formatSpec } = await supabase
        .from('format_specs')
        .select('id')
        .eq('id', body.format_spec_id)
        .single()

      if (!formatSpec) {
        return NextResponse.json({ error: 'Invalid format specification' }, { status: 400 })
      }
      updates.format_spec_id = body.format_spec_id
    }

    if (body.lens_id !== undefined) {
      // Validate lens exists, belongs to user, and is not archived
      const { data: lens } = await supabase
        .from('lenses')
        .select('id')
        .eq('id', body.lens_id)
        .eq('publisher_id', user.id)
        .is('archived_at', null)
        .single()

      if (!lens) {
        return NextResponse.json({ error: 'Invalid or archived House Lens' }, { status: 400 })
      }
      updates.lens_id = body.lens_id
    }

    const { data: automation, error } = await supabase
      .from('automations')
      .update(updates)
      .eq('id', id)
      .eq('publisher_id', user.id)
      .select(`
        *,
        format_specs (
          id,
          format,
          spec_name
        ),
        lenses (
          id,
          name
        )
      `)
      .single()

    if (error) {
      console.error('Error updating automation:', error)
      return NextResponse.json({ error: 'Failed to update automation' }, { status: 500 })
    }

    return NextResponse.json({
      success: true,
      automation,
    })
  } catch (error) {
    console.error('Error in PATCH /api/automations/[id]:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// DELETE - Delete automation
export async function DELETE(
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

    const { error } = await supabase
      .from('automations')
      .delete()
      .eq('id', id)
      .eq('publisher_id', user.id)

    if (error) {
      console.error('Error deleting automation:', error)
      return NextResponse.json({ error: 'Failed to delete automation' }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error in DELETE /api/automations/[id]:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
