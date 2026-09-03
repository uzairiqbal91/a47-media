import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { saveMasterLens } from '@/lib/clients/master-lens-saver'
import {
  getCurrentLensVersion,
  getMasterLensMarkdown,
} from '@/lib/clients/lens-persistence'
import {
  getSectionSlice,
  replaceSectionSlice,
  SliceContainsH2Error,
} from '@/lib/clients/master-lens-parser'
import {
  requireNumber,
  requireString,
  invalidBodyResponse,
} from '@/lib/api/validate-body'
import { enqueueGuidelineRegen } from '@/lib/clients/enqueue-guideline-regen'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'

/**
 * POST /api/clients/[workspaceId]/master-lens/[lensId]/save
 *
 * Persists an in-place edit to the workspace's current Master Lens version.
 * If the current version is Definitive the new version inherits the
 * Definitive flag (per origin Key Decision); otherwise it stays a draft.
 *
 * Two body shapes are accepted:
 *
 *  A) WHOLE-DOCUMENT (legacy): `{ master_lens_md, expected_version }`
 *     Doc-level CAS via expected_version. 409 on version mismatch.
 *
 *  B) SECTION-LEVEL (U6 cards UI): `{ sectionName, previousSlice, newSlice }`
 *     Server fetches latest master lens, validates the section's current
 *     slice matches `previousSlice` (section-level CAS), runs
 *     `replaceSectionSlice`, and saves the resulting whole markdown. Two
 *     AMs editing different sections concurrently both succeed (each
 *     section's CAS clears independently). Two AMs editing the SAME
 *     section get a 409 with the server's current slice so the client can
 *     surface a conflict-resolution UI.
 *
 * ENG-421 U3: on success this enqueues the lens-saved workflow — promote (if the workspace was
 * already live) and regenerate the editorial guideline from the version just saved. It does NOT
 * start a lens review: ENG-477 made that the operator's explicit ask through
 * `POST /api/clients/[workspaceId]/lens-review`, because three implicit triggers is how a review
 * ended up in front of someone who had not touched the document. BOTH body shapes funnel through
 * the one enqueue below; a section save and a whole-document save owe the client exactly the same
 * follow-on work.
 *
 * 200 → `{ version_id, version_number, master_lens_md, is_definitive }`
 * 400 → bad body (missing fields, wrong types)
 * 401 → not authenticated
 * 403 → not staff, or workspace missing / archived
 * 404 → lens row has no current version (master never generated), or
 *       section not found in current markdown (section path only)
 * 409 → for whole-doc: `{ error: 'stale', current_version }`
 *       for section: `{ error: 'section_stale', currentSlice, currentVersion }`
 * 422 → markdown structural validation failed (`missing[]`), or section
 *       newSlice contains a `## H2` line (would re-partition boundaries)
 */

type Params = { params: Promise<{ workspaceId: string; lensId: string }> }

export async function POST(request: NextRequest, { params }: Params) {
  const { workspaceId, lensId } = await params

  // ─── Auth ───
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // ─── Staff cross-access ───
  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) {
    return staffSessionErrorResponse(session)
  }

  // Captured HERE, from the session row read before this handler writes anything, and carried into
  // the workflow. The workflow's first act is a promotion, which WRITES `onboarding_status`; a
  // gate that re-read the column afterwards to decide whether to promote would be asking a
  // question its own answer had already changed (the ENG-238 unsatisfiable-gate shape).
  const savedFromLiveWorkspace = isWorkspaceUnlocked(
    (session.workspace as { onboarding_status?: string | null }).onboarding_status ?? null,
  )

  // ─── Body shape detection (whole-doc vs section-level) ───
  const rawBody = (await request.json().catch(() => ({}))) as Record<
    string,
    unknown
  >
  const isSectionBody = typeof rawBody.sectionName === 'string'

  let finalMd: string
  let expectedVersion: number
  // Track the section name through the CAS layer so we can re-fetch the
  // current slice for the conflict envelope if the underlying `saveMasterLens`
  // returns `stale` (a racing writer beat us between the section CAS check
  // and the row UPDATE).
  let sectionNameForCasFallback: string | null = null

  if (isSectionBody) {
    // ─── Section-level CAS path ───
    const sectionNameResult = requireString(rawBody, 'sectionName')
    const previousSliceResult = requireString(rawBody, 'previousSlice')
    const newSliceResult = requireString(rawBody, 'newSlice')

    const sectionMissing: string[] = []
    const sectionWrongType: string[] = []
    if (!sectionNameResult.ok) {
      ;(rawBody.sectionName === undefined ? sectionMissing : sectionWrongType).push(
        'sectionName',
      )
    }
    if (!previousSliceResult.ok) {
      ;(rawBody.previousSlice === undefined ? sectionMissing : sectionWrongType).push(
        'previousSlice',
      )
    }
    if (!newSliceResult.ok) {
      ;(rawBody.newSlice === undefined ? sectionMissing : sectionWrongType).push(
        'newSlice',
      )
    }
    if (sectionMissing.length > 0 || sectionWrongType.length > 0) {
      return invalidBodyResponse({
        missing: sectionMissing,
        wrong_type: sectionWrongType,
      })
    }
    if (!sectionNameResult.ok || !previousSliceResult.ok || !newSliceResult.ok) {
      return invalidBodyResponse({}) // unreachable
    }

    // Fetch latest master lens markdown to validate section CAS against.
    const current = await getCurrentLensVersion(session.client, {
      workspaceId,
      lensType: 'master',
    })
    if (!current || current.lensId !== lensId) {
      return NextResponse.json(
        { error: 'Master Lens has no current version for this lens_id' },
        { status: 404 }
      )
    }
    const currentMd = getMasterLensMarkdown({
      lens_type: 'master',
      json_payload: current.jsonPayload,
    })
    if (!currentMd) {
      return NextResponse.json(
        { error: 'Master Lens current version has no markdown' },
        { status: 404 }
      )
    }

    // Section CAS: the section's CURRENT slice on the server must match what
    // the client believed it was editing. If a different staff member edited
    // this same section in the meantime, return 409 with the server's slice
    // so the client can surface conflict-resolution UI.
    const currentSlice = getSectionSlice(currentMd, sectionNameResult.value)
    if (currentSlice === null) {
      return NextResponse.json(
        { error: 'section_not_found', sectionName: sectionNameResult.value },
        { status: 404 }
      )
    }
    if (currentSlice !== previousSliceResult.value) {
      return NextResponse.json(
        {
          error: 'section_stale',
          currentSlice,
          currentVersion: current.versionNumber,
        },
        { status: 409 }
      )
    }

    // Apply the replacement. The slicer guards against ## in newSlice — would
    // re-partition section boundaries on the next round-trip.
    try {
      finalMd = replaceSectionSlice(
        currentMd,
        sectionNameResult.value,
        newSliceResult.value
      )
    } catch (err) {
      if (err instanceof SliceContainsH2Error) {
        return NextResponse.json(
          { error: 'newSlice contains a `##` line', detail: err.message },
          { status: 422 }
        )
      }
      throw err
    }

    expectedVersion = current.versionNumber
    sectionNameForCasFallback = sectionNameResult.value
  } else {
    // ─── Whole-document path (legacy / non-card callers) ───
    const masterLensMdResult = requireString(rawBody, 'master_lens_md')
    const expectedVersionResult = requireNumber(rawBody, 'expected_version')

    const missing: string[] = []
    const wrongType: string[] = []
    if (!masterLensMdResult.ok) {
      ;(rawBody.master_lens_md === undefined ? missing : wrongType).push(
        'master_lens_md',
      )
    }
    if (!expectedVersionResult.ok) {
      ;(rawBody.expected_version === undefined ? missing : wrongType).push(
        'expected_version',
      )
    }
    if (missing.length > 0 || wrongType.length > 0) {
      return invalidBodyResponse({ missing, wrong_type: wrongType })
    }
    if (!masterLensMdResult.ok || !expectedVersionResult.ok) {
      return invalidBodyResponse({}) // unreachable
    }
    if (masterLensMdResult.value.trim().length === 0) {
      return invalidBodyResponse({
        wrong_type: ['master_lens_md'],
        message: 'master_lens_md must be a non-empty string',
      })
    }
    finalMd = masterLensMdResult.value
    expectedVersion = expectedVersionResult.value
  }

  const result = await saveMasterLens(session.client, {
    workspaceId,
    lensId,
    expectedVersion,
    masterLensMd: finalMd,
    changedByUserId: user.id,
    // ENG-481 round 2 — on a live workspace the edit is a held draft: it does not inherit
    // `is_definitive`, so the writer keeps the previous version until the review is applied or a
    // staffer applies without one. Onboarding keeps carrying it (the go-live receipt promotes).
    carryDefinitive: !savedFromLiveWorkspace,
  })

  if (result.status === 'not_found') {
    return NextResponse.json(
      { error: 'Master Lens has no current version for this lens_id' },
      { status: 404 }
    )
  }
  if (result.status === 'stale') {
    // For the section-CAS path, surface the SAME conflict envelope the
    // upfront section CAS check produces — re-fetch the current slice so the
    // ConflictDialog has both sides to render. This matches the sample-lens
    // save route's shape.
    if (sectionNameForCasFallback !== null) {
      const latest = await getCurrentLensVersion(session.client, {
        workspaceId,
        lensType: 'master',
      })
      const latestMd = latest
        ? getMasterLensMarkdown({
            lens_type: 'master',
            json_payload: latest.jsonPayload,
          })
        : null
      const latestSlice = latestMd
        ? getSectionSlice(latestMd, sectionNameForCasFallback)
        : null
      return NextResponse.json(
        {
          error: 'section_stale',
          currentSlice: latestSlice ?? '',
          currentVersion: result.currentVersion,
        },
        { status: 409 }
      )
    }
    // Whole-document path — canonical CAS-409 envelope (B3 / api-001).
    // Body uses camelCase `currentVersion` to align with the section-CAS
    // envelope above; the legacy `current_version` snake_case key has no
    // remaining consumers in this codebase.
    return NextResponse.json(
      { error: 'stale', currentVersion: result.currentVersion },
      { status: 409 }
    )
  }
  if (result.status === 'validation_error') {
    // 422 (not 500) — the payload is structurally invalid, retrying with
    // the same body will fail the same way. 500 implies "retry after" and
    // would mislead the client. Aligns with the B3 sweep that moved
    // editorial-guideline routes to 422 on validation_error.
    return NextResponse.json(
      {
        error: 'Master Lens markdown missing required structural components',
        missing: result.missing,
      },
      { status: 422 }
    )
  }

  // ─── ENG-421 U3 (R12, R13, R14, R24): everything this save owes ───
  //
  // Enqueue only, and it never throws. Regeneration is a 60-90 second model call and the review is
  // minutes on Opus 5; running either inline would turn a saved section into a request that times
  // out, and the operator would lose an edit over follow-on work that is allowed to be slow.
  //
  // ENG-481 round 2 — NOT on a live workspace. There the save is a held draft: the writer keeps
  // the previous voice and the rules stay as they are until the review is applied or a staffer
  // applies without one, and THAT is what enqueues the rebuild (`lens-draft-promotion.ts`).
  // Rebuilding here would hand the writer rules for a voice it does not read.
  if (!savedFromLiveWorkspace) {
    await enqueueGuidelineRegen({
      workspaceId,
      lensId,
      versionId: result.versionId,
      savedByUserId: user.id,
      savedFromLiveWorkspace,
    })
  }

  return NextResponse.json({
    version_id: result.versionId,
    version_number: result.versionNumber,
    master_lens_md: result.masterLensMd,
    is_definitive: result.isDefinitive,
  })
}
