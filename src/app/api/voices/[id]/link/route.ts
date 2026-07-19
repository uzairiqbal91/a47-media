import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getOrCreatePersonalBrandKitId } from '@/lib/brand/personal-brand-kit'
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

  // #344 — set/clear cloned_voice_id on the user's brand kit, workspace-first (their personal
  // workspace) with a legacy fallback, creating a workspace kit if they have none. (This is the
  // PERSONAL dashboard voice link — the workspace/client voice link lives in the /w/ brand-kit route.)
  const service = await createServiceClient()
  const target = await getOrCreatePersonalBrandKitId(service, user.id)
  if (!target.ok) {
    console.error('[voices/link] Prepare error:', target.reason)
    return NextResponse.json({ error: 'Failed to update brand kit' }, { status: 500 })
  }
  const { error: updateError } = await service
    .from('brand_kits')
    .update({
      cloned_voice_id: linked ? id : null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', target.brandKitId)

  if (updateError) {
    console.error('[voices/link] Update error:', updateError)
    return NextResponse.json({ error: 'Failed to update brand kit' }, { status: 500 })
  }

  return NextResponse.json({ success: true, cloned_voice_id: linked ? id : null })
}
