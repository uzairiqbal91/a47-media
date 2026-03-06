import { createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'

/**
 * PATCH /api/voices/[id]/link — Link or unlink a cloned voice to the user's brand kit
 * Body: { linked: boolean }
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { linked } = await request.json()

  // Verify the voice belongs to the user (RLS also enforces this)
  if (linked) {
    const { data: voice, error: voiceError } = await supabase
      .from('cloned_voices')
      .select('id')
      .eq('id', id)
      .eq('publisher_id', user.id)
      .single()

    if (voiceError || !voice) {
      return NextResponse.json({ error: 'Voice not found' }, { status: 404 })
    }
  }

  // Update brand_kits — set or clear cloned_voice_id
  const { error: updateError } = await supabase
    .from('brand_kits')
    .update({
      cloned_voice_id: linked ? id : null,
      updated_at: new Date().toISOString(),
    })
    .eq('publisher_id', user.id)

  if (updateError) {
    console.error('[voices/link] Update error:', updateError)
    return NextResponse.json({ error: 'Failed to update brand kit' }, { status: 500 })
  }

  return NextResponse.json({ success: true, cloned_voice_id: linked ? id : null })
}
