import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import {
  recordConfirmedConstraints,
  validateWriterConstraintValues,
} from '@/lib/clients/lens-writer-constraints'
import { PLAUSIBLE_ARTICLE_WORDS } from '@/lib/lens/writer-constraints'
import { resolvePublisherDisplayName } from '@/lib/clients/publisher-display-name'

/**
 * POST /api/clients/[workspaceId]/master-lens/[lensId]/writer-constraints
 *
 * An operator CONFIRMS the four writing constraints for this Master Lens version (U3 · R1, R2).
 *
 * IT NEVER GATES (R3, KD4). Promotion to Definitive, the workspace unlock and generation do not read
 * these columns and must not start to: the promotion gate already blocks go-live and should not gain
 * a second reason to. A client with nothing confirmed resolves to house defaults, which every
 * consumer treats as a real answer (R6).
 *
 * Body: `{ version_id, max_sentence_words, max_paragraph_sentences, forbid_body_questions,
 *          forbid_body_exclamations }`
 *   - The four values are the ONLY operator-supplied fields. The timestamp and the confirming staff
 *     user are both derived server-side and never accepted from the request.
 *   - `version_id` binds the record to the version the operator was looking at. The record lives ON
 *     that row, so the binding cannot drift (KTD1) — and re-generating the lens produces a new row
 *     with these columns NULL, which is R4 obtained by not writing code.
 *   - `forbid_…`, not `allow_…`, all the way from the request to the column, so no polarity flip
 *     exists anywhere on this path.
 *
 * 200 → `{ constraints }` — the values as PERSISTED, read back from the row
 * 400 → bad body, or a value outside its plausibility band
 * 401 → not authenticated
 * 403 → not staff / workspace missing / the lens is not a master lens belonging to this workspace
 * 404 → that version does not exist on that lens
 * 500 → the staff-session RPC failed, or the lens lookup / write raised
 *
 * ─── Why an out-of-band value is REFUSED rather than clamped ───
 *
 * Clamping would store a number neither the client nor the operator chose, under a heading that will
 * shortly claim this publication's lens asked for it — the exact class of defect confirmation exists
 * to remove. The bands are `PLAUSIBLE_SENTENCE_WORDS` / `PLAUSIBLE_PARAGRAPH_SENTENCES`, imported by
 * the validator rather than restated here, so the extraction's idea of plausible and this route's
 * cannot drift apart.
 *
 * ─── What actually protects this route (KTD3) ───
 *
 * NOT the database guard. `createStaffWorkspaceSession` hands back a **service-role** client
 * (`staff-workspace-client.ts` opens with `createServiceClient()`), so `auth.role()` is
 * `service_role` here and the trigger's `auth.role() IS DISTINCT FROM 'service_role'` predicate never
 * fires. The guard exists to stop a token-bearing workspace owner writing these columns directly
 * through PostgREST, which matters because `lens_versions` carries a blanket grant to
 * `anon`/`authenticated` and its UPDATE policy has a `USING` clause with no `WITH CHECK`.
 *
 * So the only control on THIS path is the workspace → lens → version scoping inside
 * `recordConfirmedConstraints`. Treat it as load-bearing and review it as if the trigger did not
 * exist, because for this caller it does not.
 *
 * Helper errors propagate as thrown errors, which Next maps to 500 — the repo convention recorded in
 * `master-lens-definitive.ts`. The sibling client-confirmation route behaves the same way.
 */

type Params = { params: Promise<{ workspaceId: string; lensId: string }> }

/** Any RFC-4122 variant, plus the nil uuid — the shape Postgres will accept for a `uuid` column. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(request: NextRequest, { params }: Params) {
  const { workspaceId, lensId } = await params

  // Same shape check as `version_id` below, for the same reason: a malformed path segment reaches
  // PostgREST, raises 22P02 inside the lens lookup, and comes back as a 500 for what is an input
  // error. Checked before the session so a bad URL cannot cost a staff-session RPC either.
  if (!UUID_PATTERN.test(lensId)) {
    return NextResponse.json({ error: 'lensId must be a uuid' }, { status: 400 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) {
    return staffSessionErrorResponse(session)
  }

  // `.catch` only covers UNPARSEABLE bodies. The literal `null` is valid JSON, so `request.json()`
  // resolves with it, the catch never fires, and the cast is erased at runtime — the next property
  // access would throw a TypeError and Next would map it to a 500, for an input error this route
  // documents as a 400. An array is the same shape of problem. So the object-ness is checked, not
  // asserted.
  const raw: unknown = await request.json().catch(() => null)
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return NextResponse.json({ error: 'Body must be a JSON object' }, { status: 400 })
  }
  const body = raw as {
    version_id?: unknown
    max_sentence_words?: unknown
    max_paragraph_sentences?: unknown
    max_paragraph_words?: unknown
    forbid_body_questions?: unknown
    forbid_body_exclamations?: unknown
    opening_summary_enabled?: unknown
    opening_summary_bullet_count?: unknown
    opening_summary_max_words_per_bullet?: unknown
    research_posture?: unknown
    target_article_words?: unknown
    article_min_words?: unknown
    article_max_words?: unknown
  }

  // Shape-checked HERE rather than left to PostgREST. A non-uuid string reaches the database, raises
  // 22P02, and surfaces through the helper's throw as a 500 — an input error reported as a server
  // fault, which sends the operator looking for an outage that is not there.
  if (typeof body.version_id !== 'string' || !UUID_PATTERN.test(body.version_id)) {
    return NextResponse.json({ error: 'version_id is required (uuid string)' }, { status: 400 })
  }

  const validated = validateWriterConstraintValues({
    maxSentenceWords: body.max_sentence_words,
    maxParagraphSentences: body.max_paragraph_sentences,
    maxParagraphWords: body.max_paragraph_words,
    forbidBodyQuestions: body.forbid_body_questions,
    forbidBodyExclamations: body.forbid_body_exclamations,
    openingSummaryEnabled: body.opening_summary_enabled,
    openingSummaryBulletCount: body.opening_summary_bullet_count,
    openingSummaryMaxWordsPerBullet: body.opening_summary_max_words_per_bullet,
    researchPosture: body.research_posture,
    // §15 U9 — both bounds OPTIONAL. Absent or null confirms no band, which checks nothing; the
    // validator refuses anything else outside PLAUSIBLE_ARTICLE_WORDS rather than clamping it.
    articleMinWords: body.article_min_words,
    articleMaxWords: body.article_max_words,
  })
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 })
  }

  // Target article length — validated HERE rather than inside `validateWriterConstraintValues`,
  // because it is not one of the confirmed four and must not become required alongside them.
  //
  // Three inputs, three meanings, and they are genuinely distinct: ABSENT leaves the stored value
  // alone (someone confirmed the voice rules and never touched length), `null` clears it back to
  // "this publication states no length", and a number sets it. Collapsing absent and null would make
  // every confirmation silently wipe a length seeded from the client's own samples.
  let targetArticleWords: number | null | undefined
  if (body.target_article_words !== undefined) {
    if (body.target_article_words === null) {
      targetArticleWords = null
    } else if (
      typeof body.target_article_words !== 'number'
      || !Number.isInteger(body.target_article_words)
      || body.target_article_words < PLAUSIBLE_ARTICLE_WORDS.min
      || body.target_article_words > PLAUSIBLE_ARTICLE_WORDS.max
    ) {
      return NextResponse.json(
        {
          error:
            `target_article_words must be null or an integer between ${PLAUSIBLE_ARTICLE_WORDS.min} `
            + `and ${PLAUSIBLE_ARTICLE_WORDS.max}`,
        },
        { status: 400 },
      )
    } else {
      targetArticleWords = body.target_article_words
    }
  }

  // The confirmer's display name, resolved server-side and denormalised onto the row — there is no
  // FK from lens_versions to publishers for this column, so a join could not resolve it later and
  // the card would render a uuid. Shared with the client-confirmation route, which stores the same
  // shape against the same table.
  const confirmedByName = await resolvePublisherDisplayName(session.client, user.id)

  const service = await createServiceClient()
  const result = await recordConfirmedConstraints(service, {
    workspaceId,
    lensId,
    versionId: body.version_id,
    values: validated.values,
    confirmedByUserId: user.id,
    confirmedByName,
    targetArticleWords,
  })

  if (result.status === 'lens_workspace_mismatch') {
    return NextResponse.json(
      { error: 'Lens does not belong to this workspace', code: 'lens_workspace_mismatch' },
      { status: 403 },
    )
  }
  if (result.status === 'not_found') {
    return NextResponse.json(
      { error: 'That Master Lens version was not found on this lens' },
      { status: 404 },
    )
  }

  return NextResponse.json({ constraints: result.constraints })
}
