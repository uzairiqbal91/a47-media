import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { runCompanyFactsResearch } from '@/lib/clients/company-facts-engine'
import { getCurrentLiveVersion } from '@/lib/clients/editorial-guideline-persistence'
import { saveGuidelineInPlace } from '@/lib/clients/editorial-guideline-saver'
import { COMPANY_FACT_FIELDS, FACT_NEEDS_VALIDATION, readFacts } from '@/lib/clients/company-facts'

/**
 * ENG-404 U10 (R17, R18, R27; KD8, KTD8) — run the company-facts research for one client.
 *
 * ─── Why this route exists, written plainly because its absence was the bug ───
 *
 * U10 shipped the research engine and U11 shipped the confirm/edit/delete UI, and NOTHING CONNECTED
 * THEM: `runCompanyFactsResearch` had zero callers, so no client could ever have a fact to confirm
 * and the section rendered "No facts researched yet." forever. Both halves passed their tests. The
 * feature did not exist.
 *
 * ─── Everything it writes is INERT (KD8) ───
 *
 * Facts land carrying `INFERRED_NEEDS_VALIDATION` and reach nothing — not the chat prompt, not the
 * writer prompt, not the rendered generation view — until a named human confirms each one. This
 * route cannot produce a confirmed fact: the engine has no branch that writes the confirmed marker,
 * and `editSource: 'system'` here refers to who is SAVING, never to who vouched for the content.
 *
 * ─── Re-running is additive-by-replacement, per field ───
 *
 * A re-run REPLACES the pending facts in each field it returns results for and LEAVES CONFIRMED ONES
 * ALONE. Wiping confirmed facts would silently discard human decisions; keeping stale pending ones
 * would grow the list every run until nobody reads it.
 */
export const maxDuration = 300

type Params = { params: Promise<{ workspaceId: string }> }

export async function POST(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) return staffSessionErrorResponse(session)

  const workspace = session.workspace as { name: string; website_url: string | null }

  const version = await getCurrentLiveVersion(session.client, { workspaceId })
  if (!version) {
    return NextResponse.json(
      {
        error: 'no_guideline',
        detail: 'This client has no editorial guideline yet. Generate one before researching facts.',
      },
      { status: 400 },
    )
  }

  let result: Awaited<ReturnType<typeof runCompanyFactsResearch>>
  try {
    result = await runCompanyFactsResearch({
      clientName: workspace.name,
      websiteUrl: workspace.website_url,
    })
  } catch (err) {
    console.error('[company-facts] research failed', {
      workspaceId,
      error: err instanceof Error ? err.message : String(err),
    })
    return NextResponse.json(
      { error: 'research_failed', detail: 'The research could not be completed. Try again.' },
      { status: 502 },
    )
  }

  // Merge per field: keep every CONFIRMED fact, replace the pending ones with this run's.
  const payload = version.json_payload as unknown as Record<string, unknown> | null
  const sections = (payload?.sections ?? {}) as Record<string, { fields?: Record<string, { value?: unknown }> }>
  const patchFields: Record<string, { value: unknown; marker: string }> = {}

  let pending = 0
  let kept = 0
  for (const key of COMPANY_FACT_FIELDS) {
    const existing = readFacts(sections.section_20?.fields?.[key]?.value)
    const confirmed = existing.filter((f) => f.marker !== FACT_NEEDS_VALIDATION)
    const fresh = result.facts[key] ?? []
    kept += confirmed.length
    pending += fresh.length
    patchFields[key] = {
      // Confirmed first so the human-vouched material stays at the top of the card.
      value: [...confirmed, ...fresh],
      marker: FACT_NEEDS_VALIDATION,
    }
  }

  const saved = await saveGuidelineInPlace(session.client, {
    versionId: version.id,
    jsonPayloadPatch: { sections: { section_20: { fields: patchFields } } } as never,
    expectedVersion: version.version_number,
    // 'system' — this is the platform writing researched material, not a person editing. It does NOT
    // mean the content is vouched for; every fact still carries NEEDS_VALIDATION.
    editSource: 'system',
  })

  if (saved.status !== 'ok') {
    console.error('[company-facts] save failed', { workspaceId, status: saved.status })
    return NextResponse.json(
      { error: 'save_failed', detail: 'The facts were researched but could not be saved.', status: saved.status },
      { status: 409 },
    )
  }

  return NextResponse.json({
    status: 'ok',
    pending_facts: pending,
    kept_confirmed: kept,
    sources_read: result.sources.length,
    dropped_uncited: result.droppedForNoSource,
    searches_run: result.searchesRun,
    cost_usd: Number(result.costUsd.toFixed(4)),
    capped: result.capped,
  })
}
