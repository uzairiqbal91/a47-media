import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { resolveArticleBody, replaceArticleBody } from '@/lib/content/article-body'
import { citationDropError } from '@/lib/content/citation-guard'
import { isMissingArticleRequirementsColumn } from '@/lib/content/article-requirements-flag'
import { isMissingWritingRuleColumn } from '@/lib/content/writing-rule-flag'
import { guidelineVerdictAfterBodyChange } from '@/lib/content/guideline-verdict'
import { onContentEdited } from '@/lib/compliance/gate'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { durableDisplayLinks } from '@/lib/storage/sign-display-links'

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
 * drops the `Sources:` block or any source URL from it is rejected 409.
 *
 * A successful save voids approval on BOTH tracks so an edited piece cannot stay publishable with
 * unreviewed content: `onContentEdited` voids the regulated `compliance_pieces` status, and the
 * legacy non-regulated `content_outputs.review_status` (the sole gate the publish route reads for
 * non-regulated workspaces) is reset to `draft` in the same write. Without the latter, a
 * non-regulated workspace — which has no `compliance_pieces` row, so `onContentEdited` is a no-op —
 * would keep an `approved` status after an edit and remain one click from publish (plan R11/AE4).
 *
 * Concurrency: the write is conditioned on `is_current = true` and, when the client sends the body
 * it loaded (`baseBody`), on that body still being the stored one — so a concurrent save or a
 * version supersede between read and write surfaces as a 409 instead of silently last-writer-wins.
 *
 * Body: { body: string, baseBody?: string }
 * Auth: resolveWorkspaceActor on the content's workspace (created_by OR is_staff).
 */
/** review_status values that represent a decided/in-queue piece an edit must return to draft. */
const VOIDABLE_REVIEW_STATES = new Set(['approved', 'pending_review', 'rejected'])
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

  // External Mission Control users cannot edit. Regular creators and staff can.
  {
    const capabilityDenial = await forbidIfExternal(await createServiceClient(), user.id)
    if (capabilityDenial) return capabilityDenial
  }

  const payload = await req.json().catch(() => ({}))
  // ENG-588 — the editor loaded the body with SIGNED picture links (detail route); both strings go
  // back to the stored public pointers before any comparison or write, so no token is ever saved
  // and an untouched picture never reads as a body change.
  const newBody = typeof payload?.body === 'string' ? durableDisplayLinks(payload.body as string) : payload?.body
  if (typeof newBody !== 'string' || !newBody.trim()) {
    return NextResponse.json({ error: 'body must be a non-empty string' }, { status: 400 })
  }
  if (newBody.length > MAX_BODY_CHARS) {
    return NextResponse.json({ error: 'body is too large' }, { status: 400 })
  }
  // Optional optimistic-concurrency token: the body the editor loaded. When present, the write is
  // rejected if the stored body has since changed (a concurrent save), before any mutation.
  const baseBody = typeof payload?.baseBody === 'string' ? durableDisplayLinks(payload.baseBody as string) : null

  const service = await createServiceClient()
  const { data: co } = await service
    .from('content_outputs')
    // `guideline_verdict` is READ here, unlike the ENG-326/ENG-371 flags below which are cleared
    // blind. It has to be: the §15 transition is value-dependent (`violated` becomes
    // `stale_after_violation` and keeps refusing; anything else collapses to NULL), so a blind
    // write could not tell those apart. Naming it in the select is safe where the blind-clear
    // pattern was not — the 20260817 migration predates both of the hand-applied ones the retries
    // below tolerate, and is applied on every database this route runs against.
    .select('id, client_workspace_id, content, is_current, review_status, guideline_verdict')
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

  // Optimistic-concurrency check: if the editor sent the body it started from and the stored body
  // has since changed, a concurrent save landed — reject before overwriting it (no silent loss).
  if (baseBody !== null && baseBody !== resolved.body) {
    return NextResponse.json(
      { error: 'This article changed since you started editing. Reload to see the latest, then reapply your edit.', code: 'stale_edit' },
      { status: 409 },
    )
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
  // Void the legacy non-regulated approval in the SAME write (R11/AE4): the publish route gates on
  // content_outputs.review_status, which onContentEdited never touches. A decided/in-queue piece
  // returns to draft; 'published' and 'draft' are left as-is. Conditioning on is_current = true
  // makes a concurrent version supersede (Make-current flip) surface as a zero-row update → 409.
  const contentUpdate: Record<string, unknown> = { content: nextContent }
  if (typeof co.review_status === 'string' && VOIDABLE_REVIEW_STATES.has(co.review_status)) {
    contentUpdate.review_status = 'draft'
  }
  // ENG-326 KTD9 / R16 — CLEAR the article-requirements flag in the same write, because the body it
  // described no longer exists.
  //
  // The flag says "this piece missed a confirmed writing rule; have a look". Once an operator has
  // looked and edited the prose, the badge is about text nobody will read again — and the write
  // guard forbids every non-service clear, so this route is the ONLY exit the flag has. Without it
  // the "Missed writing rules" queue could only grow, and a queue that never drains is a badge
  // everyone learns to ignore.
  //
  // Gated on the body ACTUALLY changing (AE8). A save that re-submits identical text has not made
  // the flag stale, and clearing on it would let a no-op save dismiss a badge — the acknowledge
  // action this iteration deliberately does not ship. Clearing an already-NULL column is a harmless
  // no-op, so no read of the current flag is needed (and a read would have to name the columns in
  // the select above, which the pre-migration window makes fail wholesale).
  const bodyChanged = newBody !== resolved.body
  const flagKeys = ['article_requirements_status', 'article_requirements_check'] as const
  // ENG-371 — the writing-rule count clears on exactly the same event, for exactly the same reason:
  // it describes prose that no longer exists, and the write guard makes this route its only exit.
  //
  // The column names are spelled out here rather than imported as a constant ON PURPOSE. The
  // allowlist test re-derives every seam by `git grep`-ing the COLUMN NAME across `src/`, and the
  // ENG-326 review found this exact route missing from a plan's file list — a seam that names the
  // column only through an import would be invisible to the check that exists to find it.
  const writingRuleKeys = ['writing_rule_status', 'writing_rule_check'] as const
  if (bodyChanged) {
    for (const key of flagKeys) contentUpdate[key] = null
    for (const key of writingRuleKeys) contentUpdate[key] = null
    // ─── §15 U8 — the verdict describes ONE body, and that body is being replaced (ENG-392) ───
    //
    // The same reason the two pairs above are cleared, applied to the columns beside them. This
    // unit shipped in August with zero callers, which made `stale_after_violation` a value four
    // surfaces read and nothing could write, and left every edited piece asserting a verdict about
    // prose that no longer exists.
    //
    // The transition is ASYMMETRIC and the helper owns it: `violated` becomes
    // `stale_after_violation`, which STILL REFUSES — collapsing it to NULL would make "edit one
    // character, save, publish" strictly cheaper than the clearance path, violating sentence
    // intact and no audit row. Everything else collapses to NULL, because a stale PASS is exactly
    // as wrong as a stale block. A never-judged row yields `{}` and is not stamped.
    //
    // `guideline_check` is deliberately NOT cleared — it is the forensic record, and the detail
    // route already withholds its advisory length line once the verdict is voided
    // (`guidelineRecordDescribesCurrentBody`).
    Object.assign(contentUpdate, guidelineVerdictAfterBodyChange(co.guideline_verdict as string | null))
  }

  const saveEdit = () => service
    .from('content_outputs')
    .update(contentUpdate)
    .eq('id', co.id)
    .eq('is_current', true)
    .select('id')

  let { data: updatedRows, error: updateError } = await saveEdit()
  if (updateError && isMissingArticleRequirementsColumn(updateError)) {
    // R14 — the deploy landed before the hand-applied migration. Editing an article must not 500
    // because a column that would have been set to NULL anyway does not exist yet.
    console.warn(
      '[edit-text] article_requirements_* columns are missing — saving the edit without clearing '
      + `the flag (apply supabase/migrations/20260818_content_output_article_requirements_flag.sql): ${updateError.message}`,
    )
    for (const key of flagKeys) delete contentUpdate[key]
    const retried = await saveEdit()
    updatedRows = retried.data
    updateError = retried.error
  }
  if (updateError && isMissingWritingRuleColumn(updateError)) {
    // The same tolerance, as its OWN block rather than a shared one: the two migrations are applied
    // by hand on two different days, so "one pair exists and the other does not" is a real state,
    // and each predicate matches only its own column names. If BOTH are absent the first retry
    // above has already dropped its keys and failed again naming these — which lands here.
    console.warn(
      '[edit-text] writing_rule_* columns are missing — saving the edit without clearing the '
      + `writing-rule count (apply supabase/migrations/20260821_content_output_writing_rule_flag.sql): ${updateError.message}`,
    )
    for (const key of writingRuleKeys) delete contentUpdate[key]
    const retried = await saveEdit()
    updatedRows = retried.data
    updateError = retried.error
  }
  if (updateError) {
    console.error('[edit-text] update failed:', updateError.message)
    return NextResponse.json({ error: 'Failed to save the edit' }, { status: 500 })
  }
  if (!updatedRows || updatedRows.length === 0) {
    // The row stopped being current between our read and write (a concurrent supersede).
    return NextResponse.json(
      { error: 'This is no longer the current version of the piece. Reload to see the latest.', code: 'stale_edit' },
      { status: 409 },
    )
  }

  // An edit voids any prior compliance-piece approval + re-queues (best-effort by contract for the
  // regulated track; never break the save — the non-regulated void above already committed).
  try {
    await onContentEdited(service, co.id, user.id)
  } catch (e) {
    console.error('[edit-text] onContentEdited failed:', (e as Error).message)
  }

  return NextResponse.json({ success: true })
}
