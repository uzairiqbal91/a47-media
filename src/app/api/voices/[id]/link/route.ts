import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getOrCreatePersonalBrandKitId } from '@/lib/brand/personal-brand-kit'
import { BRAND_NEEDED, BRAND_NEEDED_WEB_TEXT } from '@/lib/workspace/brand-launch'
import { NextResponse } from 'next/server'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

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
  const externalDenial = await forbidExternalUser(user.id)
  if (externalDenial) return externalDenial

  const { linked } = await request.json()
  if (typeof linked !== 'boolean') {
    return NextResponse.json({ error: 'linked must be a boolean' }, { status: 400 })
  }

  const service = await createServiceClient()

  // Authenticated access to cloned_voices is revoked: raw provider rows are
  // service-only and every read is explicitly fenced to the actor + ready state.
  if (linked) {
    const { data: voice, error: voiceError } = await service
      .from('cloned_voices')
      .select('id')
      .eq('id', id)
      .eq('publisher_id', user.id)
      .eq('status', 'ready')
      .maybeSingle()

    if (voiceError || !voice) {
      return NextResponse.json({ error: 'Voice not found' }, { status: 404 })
    }
  }

  // #344 — set/clear cloned_voice_id on the user's brand kit, workspace-first (their personal
  // workspace) with a legacy fallback, creating a workspace kit if they have none. (This is the
  // PERSONAL dashboard voice link — the workspace/client voice link lives in the /w/ brand-kit route.)
  const target = await getOrCreatePersonalBrandKitId(service, user.id)
  if (!target.ok) {
    if (target.reason === BRAND_NEEDED) return NextResponse.json({ error: BRAND_NEEDED_WEB_TEXT, code: BRAND_NEEDED }, { status: 409 })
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
