import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import {
  loadComplianceConfig,
  saveComplianceConfig,
  ComplianceConfigError,
} from '@/lib/clients/compliance-config'
import { normalizeLanguageMenu } from '@/lib/i18n/language-menu'
import { normalizeWebsiteUrl } from '@/lib/clients/website-url'
import {
  resolveSelectableJurisdiction,
  UnselectableJurisdictionError,
} from '@/lib/compliance/jurisdiction-pairs'
import { intakeBlockers, MIN_SAMPLE_CHARS } from '@/lib/clients/onboarding-intake'
import { enqueueOnboardingChain } from '@/lib/clients/enqueue-onboarding-chain'
import { normalizeInstagramUsername } from '@/lib/ingest/apify'

/**
 * POST /api/clients/[workspaceId]/onboarding/intake
 *
 * ENG-421 U5 (R1, R2, R5, R28) — the whole intake, in one submit.
 *
 * The operator types for two minutes and presses one button. This writes the basics and the
 * writing samples, then starts the generation chain: sample voice, and interview questions behind
 * it (R2, R10). No further clicks, and nothing that depends on the tab staying open.
 *
 * ─── What it deliberately does NOT do ───
 *
 * The website and Instagram READS are kicked by the caller, against the existing
 * `/api/brand-kits/[id]/ingest` endpoint. That route owns the advisory lock, the run rows the
 * board reads, the Apify gate and the SSRF-checked fetch; calling it from in here would mean an
 * internal fetch (which this codebase refuses) or a second copy of all four. A source the operator
 * left blank is never kicked at all — R2's terminal `not applicable` board row, rather than a
 * doomed fetch.
 *
 * ─── The refusals are the point ───
 *
 * `intakeBlockers` is the same module the screen uses to disable the button. Re-running it here is
 * not belt-and-braces: an approver can be revoked between page load and submit, and R28 exists
 * because the silent version of that gap produced 19 unpublishable articles for a live client.
 *
 * Auth: staff via `createStaffWorkspaceSession`.
 *
 * 200 → `{ ok: true, brand_kit_ready, chain_started }`
 * 400 → `{ error: 'intake_blocked', blockers: [{ code, message }] }`, or an invalid field
 * 401 → not authenticated · 403 → not staff, or workspace missing / archived
 */

export const maxDuration = 60

type Params = { params: Promise<{ workspaceId: string }> }

const MAX_SAMPLES = 10
const MAX_SAMPLE_CHARS = 100_000

export async function POST(request: NextRequest, { params }: Params) {
  const { workspaceId } = await params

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

  const body = (await request.json().catch(() => ({}))) as {
    content_language?: unknown
    content_languages?: unknown
    website_url?: unknown
    instagram_handle?: unknown
    regulated?: unknown
    jurisdiction?: unknown
    samples?: unknown
  }

  // ─── Samples ───
  if (!Array.isArray(body.samples)) {
    return NextResponse.json({ error: 'invalid_body', detail: 'samples must be an array' }, { status: 400 })
  }
  if (body.samples.length > MAX_SAMPLES) {
    return NextResponse.json(
      { error: 'invalid_body', detail: `At most ${MAX_SAMPLES} samples.` },
      { status: 400 },
    )
  }
  const samples: string[] = []
  for (const entry of body.samples) {
    if (typeof entry !== 'string') {
      return NextResponse.json(
        { error: 'invalid_body', detail: 'every sample must be text' },
        { status: 400 },
      )
    }
    if (entry.length > MAX_SAMPLE_CHARS) {
      return NextResponse.json(
        { error: 'invalid_body', detail: `A sample may not exceed ${MAX_SAMPLE_CHARS} characters.` },
        { status: 400 },
      )
    }
    samples.push(entry)
  }

  // ─── Languages and website: the same normalisers the standing basics surface uses ───
  const language = normalizeLanguageMenu({
    menu: body.content_languages === undefined ? undefined : (body.content_languages as string[] | null),
    main: body.content_language === undefined ? undefined : (body.content_language as string | null),
  })
  if (!language.ok) {
    return NextResponse.json({ error: 'invalid_body', detail: language.error }, { status: 400 })
  }

  // Shape-validated, not merely trimmed: the stored value steers an outbound fetch, so a
  // non-http(s) value must never reach the column. `safeFetch` is the second check, not this one's
  // replacement.
  const website = normalizeWebsiteUrl(body.website_url)
  if (!website.ok) {
    return NextResponse.json({ error: 'invalid_body', detail: website.error }, { status: 400 })
  }

  let instagramHandle: string | null = null
  if (typeof body.instagram_handle === 'string' && body.instagram_handle.trim()) {
    try {
      instagramHandle = normalizeInstagramUsername(body.instagram_handle)
    } catch (err) {
      return NextResponse.json(
        { error: 'invalid_body', detail: (err as Error).message },
        { status: 400 },
      )
    }
  }

  const regulated = body.regulated === true
  const jurisdiction = typeof body.jurisdiction === 'string' ? body.jurisdiction.trim() : ''

  // ─── The refusals (AE1, R28) ───
  const existingCompliance = await loadComplianceConfig(session.client, workspaceId)
  const blockers = intakeBlockers({
    samples,
    regulated,
    jurisdiction: jurisdiction || null,
    approverCount: existingCompliance.approvers.length,
  })
  if (blockers.length > 0) {
    return NextResponse.json({ error: 'intake_blocked', blockers }, { status: 400 })
  }

  // ─── Write the basics ───
  const columnUpdate: Record<string, unknown> = {
    sample_inputs: samples.filter((s) => s.trim().length >= MIN_SAMPLE_CHARS),
    updated_by: user.id,
    ...(language.changed
      ? { content_language: language.main, content_languages: language.menu }
      : {}),
    ...(website.changed ? { website_url: website.url } : {}),
  }
  const { error: updateError } = await session.client
    .from('client_workspaces')
    .update(columnUpdate)
    .eq('id', workspaceId)
  if (updateError) {
    console.error('[onboarding-intake] failed to save the basics', {
      workspaceId,
      error: updateError.message,
    })
    return NextResponse.json({ error: 'Failed to save the intake' }, { status: 500 })
  }

  // ─── Compliance posture ───
  if (regulated) {
    // The posted key is validated against the APPROVED rulebooks, and the regulator's display name
    // comes from the matched rulebook rather than the request body. A stale page whose regime was
    // un-approved since it loaded must not be able to store a jurisdiction the gate cannot resolve.
    let pair: Awaited<ReturnType<typeof resolveSelectableJurisdiction>>
    try {
      pair = await resolveSelectableJurisdiction(session.client, jurisdiction)
    } catch (err) {
      if (err instanceof UnselectableJurisdictionError) {
        return NextResponse.json(
          { error: 'jurisdiction_not_approved', detail: err.message },
          { status: 400 },
        )
      }
      throw err
    }
    try {
      await saveComplianceConfig(
        session.client,
        workspaceId,
        {
          jurisdiction,
          regulator: pair.regulatorName,
          jurisdictionDisplay: {
            countryName: pair.countryName,
            regulatorName: pair.regulatorName,
          },
          dataResidencyRegion: existingCompliance.dataResidencyRegion,
          brandPackReady: existingCompliance.brandPackReady,
          approvers: existingCompliance.approvers,
        },
        user.id,
      )
    } catch (err) {
      if (err instanceof ComplianceConfigError) {
        return NextResponse.json({ error: 'compliance_rejected', detail: err.message }, { status: 400 })
      }
      throw err
    }
  }

  // ─── Start the robots (R2) ───
  //
  // Never throws. The intake is saved either way; a chain that could not be enqueued shows on the
  // board as a step that has not started, which the operator can start by hand.
  const { started } = await enqueueOnboardingChain({
    workspaceId,
    actorUserId: user.id,
    stage: 'sample_lens',
  })

  return NextResponse.json({
    ok: true,
    chain_started: started,
    // Echoed so the caller knows which reads to kick, and so a blank field is visibly a decision
    // rather than a dropped value.
    website_url: website.changed ? website.url : null,
    instagram_handle: instagramHandle,
  })
}
