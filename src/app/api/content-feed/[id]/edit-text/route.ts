import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { resolveArticleBody, replaceArticleBody } from '@/lib/content/article-body'
import { citationDropError } from '@/lib/content/citation-guard'
import { onContentEdited } from '@/lib/compliance/gate'

export const maxDuration = 30

/** Article bodies are a few KB; cap far above that to keep abuse bounded. */
const MAX_BODY_CHARS = 100_000

/**
 * POST /api/content-feed/[id]/edit-text
 *
 * Save an edited markdown body in place (ENG-33): the WYSIWYG editor's single write path.
 * Updates the CURRENT version row's `content` JSONB at the same body field the display resolves
 * (`body` / `full_text` / `conclusion`, possibly inside the `content` wrapper) — never a sibling
 * key, never a new version row. The citation guard runs before any write (KTD3): a body that
 * drops the `Sources:` block or any source URL from it is rejected 409. A successful save voids
 * approval via `onContentEdited` (edit_void → draft).
 *
 * Body: { body: string }
 * Auth: resolveWorkspaceActor on the content's workspace (created_by OR is_staff).
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const payload = await req.json().catch(() => ({}))
  const newBody = payload?.body
  if (typeof newBody !== 'string' || !newBody.trim()) {
    return NextResponse.json({ error: 'body must be a non-empty string' }, { status: 400 })
  }
  if (newBody.length > MAX_BODY_CHARS) {
    return NextResponse.json({ error: 'body is too large' }, { status: 400 })
  }

  const service = await createServiceClient()
  const { data: co } = await service
    .from('content_outputs')
    .select('id, client_workspace_id, content, is_current')
    .eq('id', id)
    .single()
  if (!co) return NextResponse.json({ error: 'Content not found' }, { status: 404 })

  if (co.client_workspace_id) {
    const actor = await resolveWorkspaceActor(co.client_workspace_id as string, user.id)
    if (!actor.ok) return workspaceActorErrorResponse(actor)
  } else {
    return NextResponse.json({ error: 'Editing is only available for workspace content' }, { status: 403 })
  }

  // Edits apply to the live version only — never rewrite a superseded row's history.
  if (co.is_current === false) {
    return NextResponse.json({ error: 'This is not the current version of the piece' }, { status: 409 })
  }

  const resolved = resolveArticleBody(co.content)
  if (!resolved) {
    return NextResponse.json({ error: 'This piece has no editable text body' }, { status: 400 })
  }

  // Citation guard (KTD3): integrity, not marker presence — and BEFORE any write.
  const drop = citationDropError(resolved.body, newBody)
  if (drop) {
    return NextResponse.json(
      { error: drop.message, code: 'citation_dropped', droppedUrls: drop.droppedUrls },
      { status: 409 },
    )
  }

  const nextContent = replaceArticleBody(co.content, resolved, newBody)
  const { error: updateError } = await service
    .from('content_outputs')
    .update({ content: nextContent })
    .eq('id', co.id)
  if (updateError) {
    console.error('[edit-text] update failed:', updateError.message)
    return NextResponse.json({ error: 'Failed to save the edit' }, { status: 500 })
  }

  // An edit voids any prior approval + re-queues (best-effort by contract; never break the save).
  try {
    await onContentEdited(service, co.id, user.id)
  } catch (e) {
    console.error('[edit-text] onContentEdited failed:', (e as Error).message)
  }

  return NextResponse.json({ success: true })
}
