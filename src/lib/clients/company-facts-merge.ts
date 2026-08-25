/**
 * ENG-404 U10 (R17, R18, R27; KD8) — research this client's own company facts and merge them into
 * the guideline's §20.
 *
 * ─── Why this is a library function and not a route ───
 *
 * It used to be its own route with its own button, and that was wrong twice over. Wrong for the
 * operator, who had two "research" buttons on one page with no way to tell which did what. And
 * wrong structurally: the deep-research route already owns the staff gate, the spend cap, the
 * advisory lock that stops two sweeps colliding, and the run record the panel polls. A second route
 * re-implemented none of those and inherited none of them.
 *
 * So this runs INSIDE the deep-research sweep, under its lock, on the same click.
 *
 * ─── Everything it writes is inert (KD8) ───
 *
 * Facts land carrying `INFERRED_NEEDS_VALIDATION` and reach nothing — not the chat prompt, not the
 * writer prompt, not the rendered generation view — until a named human confirms each one. There is
 * no branch here that can write the confirmed marker.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { runCompanyFactsResearch } from './company-facts-engine'
import { getCurrentLiveVersion } from './editorial-guideline-persistence'
import { saveGuidelineInPlace } from './editorial-guideline-saver'
import { COMPANY_FACT_FIELDS, FACT_NEEDS_VALIDATION, readFacts } from './company-facts'

export type CompanyFactsMergeOutcome =
  | { status: 'merged'; pending: number; keptConfirmed: number; droppedUncited: number; costUsd: number }
  | { status: 'no_guideline' }
  | { status: 'save_failed'; reason: string }
  | { status: 'research_failed'; reason: string }

export async function researchAndMergeCompanyFacts(
  client: SupabaseClient,
  params: { workspaceId: string; clientName: string; websiteUrl?: string | null },
): Promise<CompanyFactsMergeOutcome> {
  const version = await getCurrentLiveVersion(client, { workspaceId: params.workspaceId })
  if (!version) return { status: 'no_guideline' }

  let result: Awaited<ReturnType<typeof runCompanyFactsResearch>>
  try {
    result = await runCompanyFactsResearch({
      clientName: params.clientName,
      websiteUrl: params.websiteUrl,
    })
  } catch (err) {
    return { status: 'research_failed', reason: err instanceof Error ? err.message : String(err) }
  }

  const payload = version.json_payload as unknown as Record<string, unknown> | null
  const sections = (payload?.sections ?? {}) as Record<
    string,
    { fields?: Record<string, { value?: unknown }> }
  >

  const patchFields: Record<string, { value: unknown; marker?: string }> = {}
  let pending = 0
  let keptConfirmed = 0

  for (const key of COMPANY_FACT_FIELDS) {
    const existing = readFacts(sections.section_20?.fields?.[key]?.value)
    // A re-run REPLACES the pending facts and LEAVES CONFIRMED ONES ALONE. Wiping the confirmed set
    // would silently discard human decisions; keeping stale pending ones would grow the list every
    // sweep until nobody reads it.
    const confirmed = existing.filter((f) => f.marker !== FACT_NEEDS_VALIDATION)
    const fresh = result.facts[key] ?? []
    keptConfirmed += confirmed.length
    pending += fresh.length
    patchFields[key] = {
      // Confirmed first, so human-vouched material stays at the top of the card.
      value: [...confirmed, ...fresh],
      // The field-level "needs validation" badge is set ONLY when this field actually ends up
      // holding something pending. Stamping it on every sweep put a permanent badge on fields where
      // every fact was already confirmed and the re-run found nothing new — training operators to
      // ignore the badge, which is the same cry-wolf failure the panel's not_live /
      // awaiting_first_use split was carefully designed to avoid. Omitted, the saver preserves
      // whatever marker the field already carries.
      ...(fresh.length > 0 ? { marker: FACT_NEEDS_VALIDATION } : {}),
    }
  }

  const saved = await saveGuidelineInPlace(client, {
    versionId: version.id,
    jsonPayloadPatch: { sections: { section_20: { fields: patchFields } } } as never,
    // `version`, NOT `version_number`. Two different columns, and the difference is a trap that has
    // already cost one live failure: `version_number` is the guideline DOCUMENT's version, the
    // number an operator sees and which barely moves; `version` is the optimistic-lock counter the
    // saver bumps on EVERY in-place save. Passing the former made every save come back `stale`, so
    // the research ran, spent money, and threw the result away.
    expectedVersion: version.version,
    // 'system' — who is WRITING, never who vouched. Every fact still carries NEEDS_VALIDATION.
    editSource: 'system',
    // No human is behind this write, and saying so is what makes it impossible for the research
    // path to store a confirmed fact: the saver refuses a confirmation with a null actor.
    actor: null,
  })

  if (saved.status !== 'ok') {
    return { status: 'save_failed', reason: saved.status }
  }

  return {
    status: 'merged',
    pending,
    keptConfirmed,
    droppedUncited: result.droppedForNoSource,
    costUsd: result.costUsd,
  }
}
