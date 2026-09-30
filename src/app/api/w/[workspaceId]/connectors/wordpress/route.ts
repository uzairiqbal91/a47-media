import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import {
  getWordPressConnection,
  saveWordPressConnection,
  updateWordPressConnectionConfig,
  deleteWordPressConnection,
  type WordPressConnectionConfig,
} from '@/lib/social/wordpress/wordpress-connection-store'
import { testWordPressConnection } from '@/lib/social/wordpress/wordpress-client'

// POST verifies credentials (REST 30s → XML-RPC 30s worst case) before saving, so
// give it headroom over the connection test's ~60s ceiling.
export const maxDuration = 90

function normalizeSiteUrl(raw: unknown): string {
  return String(raw ?? '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '')
}

function normalizeConfig(raw: unknown): WordPressConnectionConfig {
  const config = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out: WordPressConnectionConfig = {}
  if (config.postStatus === 'publish' || config.postStatus === 'draft') out.postStatus = config.postStatus
  if (typeof config.category === 'string' && config.category.trim()) out.category = config.category.trim()
  if (typeof config.postType === 'string' && config.postType.trim()) out.postType = config.postType.trim()
  if (config.authorId === null) out.authorId = null
  else if (typeof config.authorId === 'number' && Number.isInteger(config.authorId)) out.authorId = config.authorId
  if (typeof config.inlineFeaturedImage === 'boolean') out.inlineFeaturedImage = config.inlineFeaturedImage
  return out
}

// GET — current WordPress connection status for the workspace (never the secret).
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    // Read-only GET: an external Mission Control viewer may look (ENG-914). The mutations below do not opt in.
    const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, { allowViewer: true })
    if (!actor.ok) return workspaceActorErrorResponse(actor)

    const connection = await getWordPressConnection(workspaceId)
    // An external viewer looking at another client's workspace sees the status and site only: never
    // the WordPress login name or the last error (which can carry server details) (ENG-914 review).
    if (connection && actor.via === 'viewer') {
      return NextResponse.json({ success: true, connection: { ...connection, username: '', lastError: null } })
    }
    return NextResponse.json({ success: true, connection })
  } catch (error) {
    console.error('[wordpress connector GET]', error)
    return NextResponse.json({ error: 'Failed to load WordPress connection' }, { status: 500 })
  }
}

// POST — create or update the connection. Verifies credentials before saving.
// If only `config` is present (no new credentials), updates non-secret settings.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const actor = await resolveWorkspaceActor(workspaceId, user.id)
    if (!actor.ok) return workspaceActorErrorResponse(actor)
    {
      const capabilityDenial = await forbidIfExternal(actor.client, user.id)
      if (capabilityDenial) return capabilityDenial
    }

    const body = await request.json().catch(() => ({}))
    const siteUrl = normalizeSiteUrl(body.siteUrl)
    const username = String(body.username ?? '').trim()
    const appPassword = String(body.appPassword ?? '').trim()
    const config = normalizeConfig(body.config)

    // Config-only update path (no new credentials supplied) — edit settings for an
    // existing connection without re-entering the application password.
    if (!appPassword && !siteUrl && !username) {
      const existing = await getWordPressConnection(workspaceId)
      if (!existing) {
        return NextResponse.json({ error: 'No WordPress connection to update.' }, { status: 404 })
      }
      const updated = await updateWordPressConnectionConfig({ workspaceId, config })
      return NextResponse.json({ success: true, connection: updated })
    }

    if (!siteUrl) return NextResponse.json({ error: 'A WordPress site URL is required.' }, { status: 400 })
    if (!username) return NextResponse.json({ error: 'A WordPress username is required.' }, { status: 400 })
    if (!appPassword) return NextResponse.json({ error: 'A WordPress application password is required.' }, { status: 400 })

    // Verify before persisting so we never store credentials that don't work.
    const test = await testWordPressConnection({ siteId: siteUrl, username, appPassword })
    if (!test.success) {
      return NextResponse.json({ error: test.message }, { status: 400 })
    }

    const connection = await saveWordPressConnection({
      workspaceId,
      publisherId: user.id,
      siteUrl,
      username,
      appPassword,
      config,
      status: 'connected',
      lastVerifiedAt: new Date().toISOString(),
      lastError: null,
    })

    return NextResponse.json({ success: true, connection, message: test.message })
  } catch (error) {
    if (error instanceof Response) return error
    console.error('[wordpress connector POST]', error)
    return NextResponse.json({ error: 'Failed to save WordPress connection' }, { status: 500 })
  }
}

// DELETE — disconnect (remove) the workspace's WordPress connection.
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const actor = await resolveWorkspaceActor(workspaceId, user.id)
    if (!actor.ok) return workspaceActorErrorResponse(actor)
    {
      const capabilityDenial = await forbidIfExternal(actor.client, user.id)
      if (capabilityDenial) return capabilityDenial
    }

    await deleteWordPressConnection(workspaceId)
    return NextResponse.json({ success: true })
  } catch (error) {
    if (error instanceof Response) return error
    console.error('[wordpress connector DELETE]', error)
    return NextResponse.json({ error: 'Failed to disconnect WordPress' }, { status: 500 })
  }
}
