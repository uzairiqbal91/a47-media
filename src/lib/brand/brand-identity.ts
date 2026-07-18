/**
 * The unified client Brand Identity — ONE read layer both the agent's system prompt and the
 * generation paths consume, so "what the agent thinks the brand is" and "what the renderer thinks the
 * brand is" come from the same place instead of scattered, inconsistently-keyed queries.
 *
 * Consolidates (read once, in parallel): the House Lens, the brand kit (colours/guidelines/visual
 * identity), the current APPROVED editorial guideline, the masthead name/credit, and — only when
 * `withImageBranding` is requested — the client's image branding (palette directive + signed,
 * quality-ranked reference photos). Image generation asks for it; the agent prompt does not, so its
 * hot path never signs reference URLs it would discard.
 *
 * Each field is read from the SAME source the pre-consolidation callers used, so the agent prompt it
 * feeds is byte-for-byte identical. NOTE: voice is intentionally NOT here — it is still mis-keyed by
 * `publisher_id` with no workspace link (see `resolveAutomationVoice`); it joins once that is re-keyed.
 *
 * Never throws — image generation and the agent prompt must never be blocked on branding. Returns a
 * fully null-defaulted object on any error.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import { firstOrSelf, type LensWithVersions, type BrandKitRow } from '@/lib/supabase/utils'
import { loadClientImageBranding } from '@/lib/content/client-image-branding'
import type { VisualIdentity } from '@/lib/ingest/visual-identity'
import { resolveVideoConfig, defaultVideoConfig, type VideoConfig } from './video-config'

export interface BrandIdentity {
  workspaceId: string
  /** client_workspaces.name — the masthead, used as the credit line on generated graphics. */
  name: string
  lensName: string | null
  /** Raw House Lens json (image prompts read tone_style / brand_voice / etc. off this). */
  lensPayload: Record<string, unknown> | null
  /** Rendered House Lens markdown (the agent system prompt). */
  lensMarkdown: string | null
  /** True when a brand_kit ROW is linked (even if its fields are empty) — the agent prompt renders a
   *  "Brand Kit" section on row presence, not on field content. */
  hasBrandKit: boolean
  visualIdentity: VisualIdentity | null
  colors: Record<string, string> | null
  guidelines: string | null
  /** The CURRENT + APPROVED editorial guideline markdown, or null. */
  editorialGuideline: string | null
  /** Seedream prompt fragment (palette + photography style + mood). Populated only when
   *  `withImageBranding` is requested — image gen needs it, the agent prompt does not. */
  paletteDirective: string
  /** Quality-ranked signed reference-image URLs (uploads preferred). Populated only when
   *  `withImageBranding` is requested (signing is wasted work for the agent prompt). */
  referenceImageUrls: string[]
  /** Provenance of `referenceImageUrls` (R10 metadata): 'uploaded' | 'scraped' | 'none'. */
  referenceTier: 'uploaded' | 'scraped' | 'none'
  /** Brand palette hexes (the graphic text-layer accent). */
  palette: string[]
  /** Per-workspace video defaults (presenter · voice · style · aspect · model). ALWAYS present:
   *  unset fields resolve to native tooling defaults via {@link resolveVideoConfig}, never null. */
  video: VideoConfig
}

function emptyIdentity(workspaceId: string): BrandIdentity {
  return {
    workspaceId,
    name: '',
    lensName: null,
    lensPayload: null,
    lensMarkdown: null,
    hasBrandKit: false,
    visualIdentity: null,
    colors: null,
    guidelines: null,
    editorialGuideline: null,
    paletteDirective: '',
    referenceImageUrls: [],
    referenceTier: 'none',
    palette: [],
    video: defaultVideoConfig(),
  }
}

/**
 * The CURRENT + APPROVED editorial guideline markdown, replicating the exact query
 * `buildAgentSystemPrompt` used inline (NOT `getCurrentApprovedVersion`, which relaxes the version's
 * `archived_at` filter and adds a most-recent-approved fallback — that would change the prompt).
 */
async function loadApprovedEditorialGuideline(
  workspaceId: string,
  client: SupabaseClient,
): Promise<string | null> {
  const eg = await client
    .from('editorial_guidelines')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .is('archived_at', null)
    .maybeSingle()
  const id = (eg.data as { id?: string } | null)?.id
  if (!id) return null

  const v = await client
    .from('editorial_guideline_versions')
    .select('rendered_markdown')
    .eq('editorial_guideline_id', id)
    .eq('is_current', true)
    .eq('is_approved', true)
    .is('archived_at', null)
    .maybeSingle()
  const md = (v.data as { rendered_markdown?: string | null } | null)?.rendered_markdown?.trim()
  return md || null
}

export async function loadBrandIdentity(
  workspaceId: string | null | undefined,
  serviceClient: SupabaseClient,
  /** `withImageBranding` signs the client's reference photos + builds the palette directive — needed
   *  by image generation, NOT by the agent prompt (which discards them). Default OFF so the agent's
   *  hot path never signs URLs it won't use. */
  opts?: { withImageBranding?: boolean },
): Promise<BrandIdentity> {
  if (!workspaceId) return emptyIdentity('')
  try {
    const withImageBranding = opts?.withImageBranding ?? false
    const [wsRes, editorialGuideline, imageBranding] = await Promise.all([
      serviceClient
        .from('client_workspaces')
        .select(`
          name,
          lenses!client_workspaces_lens_id_fkey (
            id, name,
            lens_versions!inner ( id, version_number, json_payload )
          ),
          brand_kits!client_workspaces_brand_kit_id_fkey (
            id, colors, guidelines, avatar_url, visual_identity, video_config
          )
        `)
        .eq('id', workspaceId)
        .is('archived_at', null)
        .maybeSingle(),
      loadApprovedEditorialGuideline(workspaceId, serviceClient),
      withImageBranding
        ? loadClientImageBranding(workspaceId, serviceClient)
        : Promise.resolve({
            paletteDirective: '',
            referenceImageUrls: [] as string[],
            refTier: 'none' as const,
          }),
    ])

    const ws = wsRes.data as
      | { name?: string; lenses?: LensWithVersions | LensWithVersions[] | null; brand_kits?: unknown }
      | null

    const lens = firstOrSelf(ws?.lenses ?? null)
    const version = lens ? firstOrSelf(lens.lens_versions) : null
    const lensPayload = (version?.json_payload as Record<string, unknown> | null) ?? null
    const lensMarkdown = lensPayload
      ? lensDataToMarkdown(lensPayload as unknown as Parameters<typeof lensDataToMarkdown>[0])
      : null

    const kit = firstOrSelf(
      (ws?.brand_kits ?? null) as
        | (BrandKitRow & { visual_identity?: VisualIdentity | null; video_config?: unknown })
        | null,
    )
    const visualIdentity = kit?.visual_identity ?? null
    const palette = (visualIdentity?.palette ?? []).filter((c) => /^#[0-9a-fA-F]{6}$/.test(c))

    return {
      workspaceId,
      name: ws?.name ?? '',
      lensName: lens?.name ?? null,
      lensPayload,
      lensMarkdown,
      hasBrandKit: Boolean(kit),
      visualIdentity,
      colors: kit?.colors ?? null,
      guidelines: kit?.guidelines ?? null,
      editorialGuideline,
      paletteDirective: imageBranding.paletteDirective,
      referenceImageUrls: imageBranding.referenceImageUrls,
      referenceTier: imageBranding.refTier,
      palette,
      video: resolveVideoConfig(kit?.video_config),
    }
  } catch {
    return emptyIdentity(workspaceId)
  }
}
