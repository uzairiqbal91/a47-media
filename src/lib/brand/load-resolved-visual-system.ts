import type { SupabaseClient } from '@supabase/supabase-js'
import { getCurrentApprovedVersion } from '@/lib/clients/editorial-guideline-persistence'
import { extractWebsiteBrand } from '@/lib/ingest/website'
import { extractFontsFromText } from './known-fonts'
import {
  resolveApprovedVisualSystem,
  resolveTypographyToken,
  selectVisualSystemAssets,
  type BrandAssetCandidate,
  type ResolvedVisualSystem,
  type TypographyCharacteristics,
  type VisualEvidence,
} from './resolved-visual-system'
import { extractVisualPalette } from './visual-palette'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'

const ASSET_QUERY_LIMIT = 30
const DEFAULT_RENDERER_FONT = 'Inter'

interface AssetRow {
  id: string
  storage_path: string
  created_at: string
  kind: BrandAssetCandidate['kind']
  ingest_run_id: string | null
  is_usable: boolean | null
  text_density: number | null
}

export interface ResolvedVisualSystemDebug {
  guidelineVersionId: string
  selectedAssetIds: string[]
  analysedAssetIds: string[]
  websiteUrl: string | null
  websiteEvidenceLoaded: boolean
  warnings: string[]
}

export interface ResolvedVisualSystemLoadResult {
  system: ResolvedVisualSystem
  debug: ResolvedVisualSystemDebug
}

/**
 * Build the renderer-facing visual system for one already-authorized workspace.
 *
 * The caller must pass the workspace-scoped service client returned by
 * resolveWorkspaceActor/createStaffWorkspaceClient. Every database query is
 * additionally constrained by workspaceId as defence in depth.
  *
 * ⚠️ NO PRODUCTION CALLER (ENG-241, 2026-08-09). This function is imported only by its own test.
 * It reads the editorial guideline's `section_16`, which ENG-241 DELETED — the section existed
 * solely for this unwired module, duplicating what `brand_kits.visual_identity` already holds.
 * See the header of `resolved-visual-system.ts` before wiring this up: the fix is to read the
 * brand kit, not to restore §16.
*/
export async function loadResolvedVisualSystem(
  client: SupabaseClient,
  workspaceId: string,
  options: { resolvedAt?: string } = {},
): Promise<ResolvedVisualSystemLoadResult> {
  const guideline = await getCurrentApprovedVersion(client, { workspaceId })
  if (!guideline) {
    throw new Error(`Workspace ${workspaceId} has no approved editorial guideline`)
  }

  const [{ data: assetData, error: assetError }, { data: websiteRun, error: websiteError }] =
    await Promise.all([
      client
        .from('brand_kit_assets')
        .select(
          'id, storage_path, created_at, kind, ingest_run_id, is_usable, text_density',
        )
        .eq('client_workspace_id', workspaceId)
        .order('created_at', { ascending: false })
        .limit(ASSET_QUERY_LIMIT),
      client
        .from('brand_kit_ingest_runs')
        .select('source_ref')
        .eq('client_workspace_id', workspaceId)
        .eq('source_type', 'website')
        .eq('status', 'completed')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ])

  if (assetError) {
    throw new Error(`Failed to load brand assets for workspace ${workspaceId}: ${assetError.message}`)
  }
  if (websiteError) {
    throw new Error(
      `Failed to load website evidence for workspace ${workspaceId}: ${websiteError.message}`,
    )
  }

  const rows = (assetData ?? []) as AssetRow[]
  const selected = selectVisualSystemAssets(
    rows.map((row) => ({
      id: row.id,
      createdAt: row.created_at,
      kind: row.kind,
      ingestRunId: row.ingest_run_id,
      isUsable: row.is_usable,
      textDensity: row.text_density,
    })),
  )
  const rowById = new Map(rows.map((row) => [row.id, row]))
  const warnings: string[] = []
  const paletteInputs: Array<{ assetId: string; buffer: Buffer }> = []
  const analysedAssets: BrandAssetCandidate[] = []

  for (const asset of selected) {
    const row = rowById.get(asset.id)
    if (!row) continue
    const { data, error } = await client.storage.from(BRAND_KIT_BUCKET).download(row.storage_path)
    if (error || !data) {
      warnings.push(`asset_download_failed:${asset.id}`)
      continue
    }
    paletteInputs.push({
      assetId: asset.id,
      buffer: Buffer.from(await data.arrayBuffer()),
    })
    analysedAssets.push(asset)
  }

  const pixelPalette = await extractVisualPalette(paletteInputs)
  const websiteUrl =
    (websiteRun as { source_ref?: string | null } | null)?.source_ref?.trim() || null
  let website: Awaited<ReturnType<typeof extractWebsiteBrand>> | null = null
  if (websiteUrl) {
    try {
      website = await extractWebsiteBrand(websiteUrl)
    } catch {
      warnings.push('website_evidence_unavailable')
    }
  }

  const colourCandidates = [
    ...(website?.colors ?? []).map((hex) => ({
      hex,
      evidence: [
        {
          kind: 'website_css' as const,
          sourceId: websiteUrl as string,
          confidence: 'high' as const,
        },
      ],
    })),
    ...pixelPalette.map(({ hex, evidence }) => ({ hex, evidence })),
  ]

  const approvedTypography = approvedFieldString(
    guideline.json_payload,
    'section_16.typography',
  )
  const verifiedFonts = website?.fonts ?? []
  const approvedFontNames = extractFontsFromText(approvedTypography)
  const exactFamily =
    approvedFontNames.find((font) => verifiedFonts.includes(font)) ?? verifiedFonts[0] ?? null
  const fontEvidence: VisualEvidence[] = exactFamily && websiteUrl
    ? [{ kind: 'website_css', sourceId: websiteUrl, confidence: 'high' }]
    : analysedAssets.map((asset) => ({
        kind: 'image_analysis' as const,
        sourceId: asset.id,
        confidence: 'medium' as const,
      }))
  const characteristics = inferTypographyCharacteristics(approvedTypography)
  const mappedFamily = approvedFontNames[0] ?? DEFAULT_RENDERER_FONT
  const typography = (['heading', 'body'] as const).map((role) =>
    resolveTypographyToken({
      role,
      claimedFamily: exactFamily,
      mappedFamily,
      characteristics,
      evidence: fontEvidence,
    }),
  )

  const system = resolveApprovedVisualSystem({
    workspaceId,
    guideline: {
      id: guideline.id,
      isApproved: guideline.is_approved,
      jsonPayload: guideline.json_payload,
    },
    resolvedAt: options.resolvedAt ?? new Date().toISOString(),
    selectedAssets: analysedAssets,
    colourCandidates,
    typography,
  })

  return {
    system,
    debug: {
      guidelineVersionId: guideline.id,
      selectedAssetIds: selected.map((asset) => asset.id),
      analysedAssetIds: analysedAssets.map((asset) => asset.id),
      websiteUrl,
      websiteEvidenceLoaded: Boolean(website),
      warnings,
    },
  }
}

function approvedFieldString(
  payload: { sections?: Record<string, unknown> },
  key: string,
): string {
  const section = payload.sections?.section_16 as
    | { fields?: Record<string, { value?: unknown }> }
    | undefined
  const value = section?.fields?.[key]?.value
  return typeof value === 'string' ? value.trim() : ''
}

function inferTypographyCharacteristics(text: string): TypographyCharacteristics {
  const lower = text.toLowerCase()
  return {
    classification: lower.includes('serif') && !lower.includes('sans serif')
      ? 'serif'
      : lower.includes('sans')
        ? 'sans_serif'
        : undefined,
    weight: lower.includes('bold')
      ? 'bold'
      : lower.includes('semibold')
        ? 'semibold'
        : lower.includes('light')
          ? 'light'
          : undefined,
    casing: lower.includes('uppercase') || lower.includes('all caps')
      ? 'uppercase'
      : undefined,
    geometry: lower.includes('geometric') ? 'geometric' : undefined,
    spacing: lower.includes('tight')
      ? 'tight'
      : lower.includes('wide')
        ? 'wide'
        : undefined,
  }
}
