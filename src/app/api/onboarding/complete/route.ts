import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { isCreatorMode } from '@/lib/onboarding/creator-onboarding'

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body: unknown = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body) || !('mode' in body)) {
    return NextResponse.json({ error: 'mode must be image, video, voice, or null' }, { status: 400 })
  }

  const { mode } = body as { mode: unknown }
  if (mode !== null && !isCreatorMode(mode)) {
    return NextResponse.json({ error: 'mode must be image, video, voice, or null' }, { status: 400 })
  }

  const publisherResult = await supabase
    .from('publishers')
    .select('creator_onboarding_completed_at')
    .eq('id', user.id)
    .maybeSingle()

  if (publisherResult.error) {
    console.error('[creator-onboarding] failed to read publisher', {
      userId: user.id,
      error: publisherResult.error.message,
    })
    return NextResponse.json({ error: 'Unable to complete onboarding' }, { status: 500 })
  }
  if (!publisherResult.data) {
    return NextResponse.json({ error: 'Publisher not found' }, { status: 404 })
  }

  if (publisherResult.data.creator_onboarding_completed_at) {
    if (mode === null) {
      return NextResponse.json({ error: 'Skip is only available during first-run onboarding' }, { status: 400 })
    }

    const updateResult = await supabase
      .from('publishers')
      .update({ preferred_creation_mode: mode })
      .eq('id', user.id)
      .select('creator_onboarding_completed_at, preferred_creation_mode')
      .maybeSingle()

    if (updateResult.error || !updateResult.data) {
      console.error('[creator-onboarding] failed to update preferred mode', {
        userId: user.id,
        error: updateResult.error?.message,
      })
      return NextResponse.json({ error: 'Unable to complete onboarding' }, { status: 500 })
    }

    return NextResponse.json({ ok: true })
  }

  const completionResult = await supabase
    .from('publishers')
    .update({
      creator_onboarding_completed_at: new Date().toISOString(),
      preferred_creation_mode: mode,
    })
    .eq('id', user.id)
    .is('creator_onboarding_completed_at', null)
    .select('creator_onboarding_completed_at, preferred_creation_mode')
    .maybeSingle()

  if (completionResult.error || !completionResult.data) {
    console.error('[creator-onboarding] failed to complete onboarding', {
      userId: user.id,
      error: completionResult.error?.message,
    })
    return NextResponse.json({ error: 'Onboarding state changed; try again' }, { status: 409 })
  }

  return NextResponse.json({ ok: true })
}
