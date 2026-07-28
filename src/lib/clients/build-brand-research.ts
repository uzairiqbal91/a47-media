import type { SupabaseClient } from '@supabase/supabase-js'
import type { BrandResearch } from './guideline-research'
import type { VisualIdentity } from '@/lib/ingest/visual-identity'

/**
 * Assemble the `BrandResearch` for a workspace from what the ingestion pipeline has stored, so the
 * editorial-guideline generator can draft §16–§19 from it (Stage 2b-ii).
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

  const visualIdentity =
    (kit as { visual_identity?: VisualIdentity | null } | null)?.visual_identity ?? null
  if (!visualIdentity) return undefined // nothing read from a scrape yet

  // Provenance for §19: which accounts, how many images, when.
  const [{ data: runs }, { count: assetCount }] = await Promise.all([
    client
      .from('brand_kit_ingest_runs')
      .select('source_type, source_ref, created_at')
      .eq('client_workspace_id', workspaceId)
      // A partial run still has valid mirrored assets and visual identity; only the missing slides
      // are excluded. Omitting it here would erase honest provenance for the assets we did retain.
      .in('status', ['completed', 'partial'])
      .order('created_at', { ascending: false })
      .limit(10),
    client
      .from('brand_kit_assets')
      .select('id', { count: 'exact', head: true })
      .eq('client_workspace_id', workspaceId),
  ])

  const runRows = (runs ?? []) as Array<{
    source_type: string
    source_ref: string
    created_at: string
  }>
  const sources = Array.from(new Set(runRows.map((r) => `${r.source_type}:${r.source_ref}`)))

  return {
    visualIdentity,
    sources: sources.length > 0 ? sources : undefined,
    assetCount: assetCount ?? undefined,
    ingestedAt: runRows[0]?.created_at,
  }
}
