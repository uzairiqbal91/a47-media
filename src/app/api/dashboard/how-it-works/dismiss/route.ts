import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export async function POST() {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const updated = await supabase
      .from('publishers')
      .update({ dashboard_how_it_works_dismissed_at: new Date().toISOString() })
      .eq('id', user.id)
      .is('dashboard_how_it_works_dismissed_at', null)
      .select('dashboard_how_it_works_dismissed_at')
      .maybeSingle()

    if (updated.error) throw updated.error
    if (updated.data) return NextResponse.json({ ok: true })

    // A competing dismissal may have saved first. Confirm it rather than overwriting it.
    const existing = await supabase
      .from('publishers')
      .select('dashboard_how_it_works_dismissed_at')
      .eq('id', user.id)
      .maybeSingle()
    if (existing.error) throw existing.error
    if (!existing.data) {
      return NextResponse.json({ error: 'Publisher not found' }, { status: 404 })
    }
    if (!existing.data.dashboard_how_it_works_dismissed_at) {
      throw new Error('Dismissal was not saved')
    }
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('[dashboard-guide] failed to save dismissal', error)
    return NextResponse.json({ error: 'Unable to save your choice' }, { status: 500 })
  }
}
