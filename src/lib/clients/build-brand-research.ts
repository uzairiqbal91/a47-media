import type { SupabaseClient } from '@supabase/supabase-js'
import type { BrandResearch } from './guideline-research'
import { parseStoredVisualIdentity } from '@/lib/ingest/visual-identity'

/**
 * Assemble the `BrandResearch` for a workspace from what the ingestion pipeline has stored, so the
 * editorial-guideline generator can draft the research-owned sections from it (Stage 2b-ii).
 *
 * Kept out of `guideline-research.ts` on purpose — that module is pure (no DB). This is the read
 * side: it turns the `brand_kits.visual_identity` written by the scrape (Stage 2b-i) into the shape
 * the seeder consumes.
 *
 * Returns `undefined` when there is no visual identity yet. A guideline generated with no research
 * still drafts from samples + interview exactly as before — the seeder treats research as a better
 * starting point, not a prerequisite.
 */
export async function buildBrandResearchForWorkspace(
  client: SupabaseClient,
  workspaceId: string,
): Promise<BrandResearch | undefined> {
  const { data: kit } = await client
    .from('brand_kits')
    .select('visual_identity')
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()

  // PARSED, not cast. `visual_identity` is jsonb, and a cast makes TypeScript believe a shape the
  // row may not have — measured on prod 2026-09-01, 4 of 14 stored kits have no `palette` and no
  // `subjects`, which made `researchPromptBlock` throw "Cannot read properties of undefined
  // (reading 'length')" and stranded those clients at the rules step of onboarding.
  //
  // The schema's defaults were always there; this read simply never went through them.
  const visualIdentity = parseStoredVisualIdentity(
    (kit as { visual_identity?: unknown } | null)?.visual_identity,
  )
  if (!visualIdentity) return undefined // nothing read from a scrape yet, or a blob beyond repair

  // Provenance: WHICH accounts the scrape drew from. `researchPromptBlock` renders `sources` and
  // nothing else, so that is all this reads.
  //
  // ENG-241 deleted §19, which took the only readers of the image count and the ingest timestamp
  // with it. They were left populated at first — and a `brand_kit_assets` count query ran on every
  // guideline generation to fill a field nothing then looked at. Both are gone: a value with no
  // reader is not provenance, it is a query someone will later mistake for evidence of wiring.
  const { data: runs } = await client
    .from('brand_kit_ingest_runs')
    .select('source_type, source_ref, created_at')
    .eq('client_workspace_id', workspaceId)
    // ENG-197 added `partial` as a TERMINAL status: a run that mirrored some slides but not all.
    // Its assets and visual identity are valid — only the missing slides are absent — so excluding
    // it here would erase honest provenance for everything the run did retain.
    .in('status', ['completed', 'partial'])
    .order('created_at', { ascending: false })
    .limit(10)

  const runRows = (runs ?? []) as Array<{
    source_type: string
    source_ref: string
    created_at: string
  }>
  const sources = Array.from(new Set(runRows.map((r) => `${r.source_type}:${r.source_ref}`)))

  return {
    visualIdentity,
    sources: sources.length > 0 ? sources : undefined,
  }
}
