import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { saveSampleLens } from '@/lib/clients/sample-lens-saver'
import { getCurrentLensVersion } from '@/lib/clients/lens-persistence'
import {
  getSampleSectionSlice,
  replaceSampleSectionSlice,
  SampleSliceContainsH1Error,
} from '@/lib/clients/sample-lens-parser'
import { requireString, invalidBodyResponse } from '@/lib/api/validate-body'

/**
 * POST /api/clients/[workspaceId]/sample-lens/[lensId]/save (U3)
 *
 * Persists an in-place edit to a single H1 section of the workspace's current
 * Sample Lens version. Mirrors the section-level CAS path of the master-lens
 * save route (U6), tuned to the simpler sample-lens shape: no validator gate,
 * no Definitive concept, no Card Summary sentinel.
 *
 * Body shape (section-level CAS):
 *   { sectionName, previousSlice, newSlice }
 *
 * The server fetches the latest sample lens markdown, verifies the named
 * section's current slice still equals `previousSlice`, runs
 * `replaceSampleSectionSlice` (H1-aware, guards against `# H1` lines in the
 * new slice), and inserts a new version via `saveSampleLens`.
 *
 * Responses:
 *   200 → { version_id, version_number, sample_lens_md }
 *   400 → invalid body shape (missing fields / wrong types)
 *   401 → unauthenticated
 *   403 → caller is not staff, or workspace missing / archived
 *   404 → lens row has no current version, OR section name not present in
 *         the current markdown
 *   409 → section_stale — another staff member edited this same section
 *         since `previousSlice` was captured. Body:
 *         { error: 'section_stale', currentSlice, currentVersion }
 *   422 → newSlice contains a `# H1` line (would re-partition section
 *         boundaries on the next round-trip)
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

  // ─── Body parsing ───
  const rawBody = (await request.json().catch(() => ({}))) as Record<
    string,
    unknown
  >

  const sectionNameResult = requireString(rawBody, 'sectionName')
  const previousSliceResult = requireString(rawBody, 'previousSlice')
  const newSliceResult = requireString(rawBody, 'newSlice')

  const missing: string[] = []
  const wrongType: string[] = []
  if (!sectionNameResult.ok) {
    ;(rawBody.sectionName === undefined ? missing : wrongType).push(
      'sectionName',
    )
  }
  if (!previousSliceResult.ok) {
    ;(rawBody.previousSlice === undefined ? missing : wrongType).push(
      'previousSlice',
    )
  }
  if (!newSliceResult.ok) {
    ;(rawBody.newSlice === undefined ? missing : wrongType).push('newSlice')
  }
  if (missing.length > 0 || wrongType.length > 0) {
    return invalidBodyResponse({ missing, wrong_type: wrongType })
  }
  if (
    !sectionNameResult.ok ||
    !previousSliceResult.ok ||
    !newSliceResult.ok
  ) {
    return invalidBodyResponse({}) // unreachable — narrows discriminated union
  }

  // ─── Fetch current sample lens version ───
  const current = await getCurrentLensVersion(session.client, {
    workspaceId,
    lensType: 'sample',
  })
  if (!current || current.lensId !== lensId) {
    return NextResponse.json(
      { error: 'Sample Lens has no current version for this lens_id' },
      { status: 404 }
    )
  }

  const currentMd =
    typeof current.jsonPayload.sample_lens_md === 'string'
      ? (current.jsonPayload.sample_lens_md as string)
      : null
  if (!currentMd) {
    return NextResponse.json(
      { error: 'Sample Lens current version has no markdown' },
      { status: 404 }
    )
  }

  // ─── Section CAS ───
  const currentSlice = getSampleSectionSlice(
    currentMd,
    sectionNameResult.value
  )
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

  // ─── Apply replacement ───
  let finalMd: string
  try {
    finalMd = replaceSampleSectionSlice(
      currentMd,
      sectionNameResult.value,
      newSliceResult.value
    )
  } catch (err) {
    if (err instanceof SampleSliceContainsH1Error) {
      return NextResponse.json(
        { error: 'newSlice contains a `#` H1 line', detail: err.message },
        { status: 422 }
      )
    }
    throw err
  }

  // ─── Persist ───
  const result = await saveSampleLens(session.client, {
    workspaceId,
    lensId,
    expectedVersion: current.versionNumber,
    sampleLensMd: finalMd,
    changedByUserId: user.id,
  })

  if (result.status === 'not_found') {
    return NextResponse.json(
      { error: 'Sample Lens has no current version for this lens_id' },
      { status: 404 }
    )
  }
  if (result.status === 'stale') {
    // Another writer beat us at the CAS UPDATE — surface as section_stale so
    // the client uses the same conflict UI it already has wired up. We re-read
    // the current slice + version so the dialog has both sides to render.
    const latest = await getCurrentLensVersion(session.client, {
      workspaceId,
      lensType: 'sample',
    })
    const latestMd =
      latest && typeof latest.jsonPayload.sample_lens_md === 'string'
        ? (latest.jsonPayload.sample_lens_md as string)
        : null
    const latestSlice = latestMd
      ? getSampleSectionSlice(latestMd, sectionNameResult.value)
      : null
    return NextResponse.json(
      {
        error: 'section_stale',
        currentSlice: latestSlice ?? currentSlice,
        currentVersion: result.currentVersion,
      },
      { status: 409 }
    )
  }

  return NextResponse.json({
    version_id: result.versionId,
    version_number: result.versionNumber,
    sample_lens_md: result.sampleLensMd,
  })
}
