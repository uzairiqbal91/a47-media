import { NextRequest, NextResponse } from 'next/server'

import { loadReelBranding, loadReelTemplate } from '@/lib/clip-reel/reel-brand'
import { renderReelStylePreviews } from '@/lib/clip-reel/reel-style-preview'
import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

/**
 * GET /api/w/[workspaceId]/brand-kit/reel-style — ENG-1036. The brand's chosen reel style and a
 * preview of all three, drawn by the real compositor in this brand's colours, logo and font. A read:
 * the choice is saved through the brand-kit route (`reel_template`).
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

type Params = { params: Promise<{ workspaceId: string }> }

export async function GET(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  const { data: workspace } = await actor.client.from('client_workspaces').select('brand_kit_id').eq('id', workspaceId).maybeSingle()
  const brandKitId = (workspace as { brand_kit_id?: string | null } | null)?.brand_kit_id ?? null
  // `actor.client` is the service client; the human was authorised above. Branding is read for THIS
  // workspace only (its logo rows are filtered by `client_workspace_id`).
  const selected = await loadReelTemplate(actor.client, brandKitId)
  let previews = null
  let logo = false
  try {
    const branding = await loadReelBranding(actor.client, workspaceId)
    logo = branding.logoSource === 'brand_kit'
    previews = await renderReelStylePreviews(branding)
  } catch (error) {
    // The choice must stay pickable when the drawing fails (a bad uploaded font, say).
    console.error('[reel-style] previews could not be drawn', { workspaceId, error: (error as Error).message })
  }
  // Never cached: the choice changes on a tap, and a cached answer would tick the old one.
  return NextResponse.json({ selected, logo, previews }, { headers: { 'cache-control': 'no-store' } })
}
