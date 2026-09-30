import { NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import { loadBrandIdentity } from '@/lib/brand/brand-identity'
import { resolveCarouselStyleProfile } from '@/lib/content/carousel-style-profile'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'

export const maxDuration = 300

function styleAnalysisErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Style analysis failed'
}

/** Analyse the operator's current style selection without blocking the fast selection PATCH. */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ workspaceId: string }> },
): Promise<Response> {
  const { workspaceId } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  {
    const capabilityDenial = await forbidIfExternal(actor.client, user.id)
    if (capabilityDenial) return capabilityDenial
  }

  try {
    const identity = await loadBrandIdentity(workspaceId, actor.client)
    const profile = await resolveCarouselStyleProfile(identity, actor.client, {
      force: true,
      requireValidAnalysis: true,
    })
    return NextResponse.json({ status: 'ready', profile })
  } catch (error) {
    console.warn('[brand-kit/style-analysis] scan failed:', error)
    return NextResponse.json(
      {
        status: 'failed',
        error: styleAnalysisErrorMessage(error),
      },
      { status: 422 },
    )
  }
}
