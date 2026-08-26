import type { SupabaseClient } from '@supabase/supabase-js'

import { getCurrentLensVersion, getMasterLensMarkdown } from './lens-persistence'
import { getCurrentGuidelineVersion } from './editorial-guideline-persistence'
import { loadComplianceConfig } from './compliance-config'
import { loadClientConfirmation } from './lens-client-confirmation'
import {
  loadConfirmedConstraints,
  prefillFromExtraction,
  resolveWriterConstraints,
  type AppliedWriterConstraints,
} from './lens-writer-constraints'
import { deriveConstraintsFromLens } from '@/lib/lens/writer-constraints'
import { countableLimitsFromGuideline } from './guideline-countable-limits'
import { resolveRulesReviewState, type RulesReviewState } from './rules-review-state'
import { findWorkspaceMasterLensId, resolveApprovedLensVersion } from '@/lib/lens/approved-lens'
import { loadBrandIdentity } from '@/lib/brand/brand-identity'
import type { VisualIdentity } from '@/lib/ingest/visual-identity'
import type { EditorialGuidelineVersion } from '@/types/database'

/**
 * ENG-421 U8 (R20–R24) — everything the Brand Book renders, read once on the server.
 *
 * ─── Why one loader ───
 *
 * The Book has four chapters and an identity header, and they overlap: the Voice chapter and the
 * Rules chapter both need the current Master Lens version, the Rules chapter and the header both
 * need the compliance posture. Letting each chapter fetch for itself would mean a page that shows
 * one version in one chapter and another in the next — the drift ENG-122's optimistic-Definitive
 * latch already cost this codebase once.
 *
 * ─── Every read is contained ───
 *
 * A chapter whose data could not be read renders its own empty state. The alternative — one failed
 * read blanking the Book — would mean a client whose visual identity is unreadable cannot see their
 * voice, which is the surface they came for.
 */

export interface BrandBookData {
  workspaceId: string
  workspaceName: string
  live: boolean

  /** Identity header (R21). */
  logoUrl: string | null
  contentLanguages: string[] | null
  contentLanguage: string | null
  websiteUrl: string | null
  regulated: boolean
  jurisdiction: string | null
  regulatorName: string | null
  approverCount: number

  /** Voice chapter (R22, R23). */
  masterLens: {
    lensId: string
    versionId: string
    versionNumber: number
    markdown: string
    isDefinitive: boolean
  } | null
  clientConfirmation: Awaited<ReturnType<typeof loadClientConfirmation>>

  /** Rules chapter (R15, R16, R20). */
  guidelineVersion: EditorialGuidelineVersion | null
  rulesReview: RulesReviewState
  writerConstraints: {
    confirmed: unknown
    suggestion: ReturnType<typeof prefillFromExtraction>
    applied: AppliedWriterConstraints | null
  }

  /** Look chapter (R21, AE7). */
  visualIdentity: VisualIdentity | null
}

export async function loadBrandBook(
  client: SupabaseClient,
  params: { workspaceId: string; workspaceName: string; live: boolean },
): Promise<BrandBookData> {
  const { workspaceId } = params

  const [workspace, masterVersion, guidelineVersion, compliance, rulesReview, brandIdentity] =
    await Promise.all([
      readWorkspace(client, workspaceId),
      getCurrentLensVersion(client, { workspaceId, lensType: 'master' }).catch(() => null),
      getCurrentGuidelineVersion(client, { workspaceId }).catch(() => null),
      loadComplianceConfig(client, workspaceId).catch(() => null),
      resolveRulesReviewState(client, workspaceId),
      // The sanctioned reader for a workspace's visual identity. `suppressGuidelineApprovalAlert`
      // because opening the Brand Book is not a generation run — the never-reviewed alert must not
      // fire from a page view (KTD1).
      loadBrandIdentity(workspaceId, client, {
        withImageBranding: true,
        suppressGuidelineApprovalAlert: true,
      }).catch(() => null),
    ])

  const markdown = masterVersion
    ? getMasterLensMarkdown({ lens_type: 'master', json_payload: masterVersion.jsonPayload })
    : null

  const [clientConfirmation, constraints] = await Promise.all([
    masterVersion
      ? loadClientConfirmation(client, workspaceId).catch(() => null)
      : Promise.resolve(null),
    loadBookConstraints(client, workspaceId, masterVersion, markdown, guidelineVersion),
  ])

  const visualIdentity = (brandIdentity?.visualIdentity ?? null) as VisualIdentity | null

  return {
    workspaceId,
    workspaceName: params.workspaceName,
    live: params.live,

    // AE7 — the logo the website read persisted (U1). The Look chapter and the printed cover both
    // render it, and this is the only place it comes from.
    logoUrl: visualIdentity?.website_signal?.logoUrl ?? null,
    contentLanguages: workspace?.content_languages ?? null,
    contentLanguage: workspace?.content_language ?? null,
    websiteUrl: workspace?.website_url ?? null,
    regulated: Boolean(compliance?.jurisdiction),
    jurisdiction: compliance?.jurisdiction ?? null,
    regulatorName:
      compliance?.jurisdictionDisplay?.regulatorName ?? compliance?.regulator ?? null,
    approverCount: compliance?.approvers.length ?? 0,

    masterLens:
      masterVersion && markdown
        ? {
            lensId: masterVersion.lensId,
            versionId: masterVersion.versionId,
            versionNumber: masterVersion.versionNumber,
            markdown,
            isDefinitive: Boolean(
              (masterVersion.jsonPayload as { is_definitive?: boolean } | null)?.is_definitive,
            ),
          }
        : null,
    clientConfirmation,

    guidelineVersion: (guidelineVersion as EditorialGuidelineVersion | null) ?? null,
    rulesReview,
    writerConstraints: constraints,

    visualIdentity,
  }
}

interface WorkspaceRow {
  content_language: string | null
  content_languages: string[] | null
  website_url: string | null
}

async function readWorkspace(
  client: SupabaseClient,
  workspaceId: string,
): Promise<WorkspaceRow | null> {
  const { data } = await client
    .from('client_workspaces')
    .select('content_language, content_languages, website_url')
    .eq('id', workspaceId)
    .maybeSingle()
  return (data as WorkspaceRow | null) ?? null
}

/**
 * The writing limits: what is confirmed, what is suggested, and what is actually in force.
 *
 * Three separate facts, and the card needs all three: an operator looking at a suggested number
 * has to be able to tell it from the agreed one, and from the one the writer is using — which for
 * a live workspace whose lens was re-generated is a different version again.
 */
async function loadBookConstraints(
  client: SupabaseClient,
  workspaceId: string,
  masterVersion: { lensId: string; versionId: string } | null,
  markdown: string | null,
  guidelineVersion: unknown,
): Promise<BrandBookData['writerConstraints']> {
  const statedLimits = guidelineVersion
    ? countableLimitsFromGuideline(
        (guidelineVersion as { rendered_markdown?: string | null }).rendered_markdown ?? '',
      )
    : null
  const suggestion = prefillFromExtraction(
    markdown ? deriveConstraintsFromLens(markdown) : null,
    statedLimits,
  )

  if (!masterVersion) return { confirmed: null, suggestion, applied: null }

  const [read, applied] = await Promise.all([
    loadConfirmedConstraints(client, masterVersion.versionId).catch(() => null),
    resolveApplied(client, workspaceId),
  ])

  return {
    confirmed: read?.status === 'confirmed' ? read.constraints : null,
    suggestion,
    applied,
  }
}

/**
 * What the WRITER is generating from right now.
 *
 * Null on a failed read, deliberately: "we could not find out" is not "they agree", and the card
 * suppresses its provenance claim rather than asserting one over a read that did not complete.
 */
async function resolveApplied(
  client: SupabaseClient,
  workspaceId: string,
): Promise<AppliedWriterConstraints | null> {
  try {
    const lensRef = await findWorkspaceMasterLensId(client, workspaceId)
    if (!lensRef.ok || !lensRef.lensId) return null
    const approved = await resolveApprovedLensVersion(client, lensRef.lensId)
    if (approved.outcome === 'error' || !approved.version) return null

    const resolved = resolveWriterConstraints(approved.version)
    return {
      versionId: approved.version.id ?? null,
      confirmationCoverage: resolved.confirmationCoverage,
      articleBand: resolved.articleLength ?? null,
    }
  } catch {
    return null
  }
}
