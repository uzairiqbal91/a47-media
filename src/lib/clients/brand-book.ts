import type { SupabaseClient } from '@supabase/supabase-js'

import { isProductBrandOrigin } from '@/lib/clients/product-brand-rules'
import { getCurrentLensVersion, getMasterLensMarkdown } from './lens-persistence'
import { getCurrentGuidelineVersion } from './editorial-guideline-persistence'
import { loadComplianceConfig } from './compliance-config'
import {
  loadConfirmedConstraints,
  prefillFromExtraction,
  resolveWriterConstraints,
  type AppliedWriterConstraints,
} from './lens-writer-constraints'
import { deriveConstraintsFromLens } from '@/lib/lens/writer-constraints'
import { countableLimitsFromGuideline } from './guideline-countable-limits'
import { resolveRulesReviewState, type RulesReviewState } from './rules-review-state'
import { deriveBrandSetupStatus, type BrandSetupStatus } from './brand-setup-status'
import { brandStylesSummary, loadVideoStyleNames } from './brand-setup-summary'
import { findWorkspaceMasterLensId, resolveApprovedLensVersion } from '@/lib/lens/approved-lens'
import { loadBrandIdentity } from '@/lib/brand/brand-identity'
import type { BrandColorOverrides } from '@/lib/brand/brand-color-overrides'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'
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
  /** ENG-2330 — a product brand (made in chat): it chooses how its carousels end. */
  productBrand?: boolean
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
    /**
     * ENG-481 round 2 — the version the WRITER reads, which on a live workspace can be older than
     * the current one (a held draft). Null when nothing is promoted or the read failed.
     */
    definitiveVersionNumber: number | null
  } | null
  /** Rules chapter (R15, R16, R20). */
  guidelineVersion: EditorialGuidelineVersion | null
  rulesReview: RulesReviewState
  /**
   * Same rule as above, and the same documented reason (`lens-writer-constraints.ts`): the card's
   * write is an unconditional UPDATE, so a transient read error must not present as "unconfirmed"
   * and offer to replace values a person chose with numbers a regex guessed.
   */
  writerConstraints:
    | {
        ok: true
        confirmed: unknown
        suggestion: ReturnType<typeof prefillFromExtraction>
        suggestedFields: string[]
      }
    | { ok: false }
  /** What the WRITER generates from. Null on a failed read — never asserted either way. */
  appliedConstraints: AppliedWriterConstraints | null

  /** Look chapter (R21, AE7). */
  visualIdentity: VisualIdentity | null
  /** ENG-634 — operator colour roles. Overview status only. */
  colorOverrides: BrandColorOverrides | null
  /** ENG-634 — usable `kind = logo` asset, not the website-read logo. */
  hasUploadedLogo: boolean
}

export async function loadBrandBook(
  client: SupabaseClient,
  params: { workspaceId: string; workspaceName: string; live: boolean },
): Promise<BrandBookData> {
  const { workspaceId } = params

  const [workspace, masterVersion, guidelineVersion, compliance, rulesReview, brandIdentity, uploadedLogo] =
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
      usableLogoAsset(client, workspaceId),
    ])
  const hasUploadedLogo = uploadedLogo.present

  const markdown = voiceGuideMarkdown(masterVersion)

  const [constraints, applied] = await Promise.all([
    loadBookConstraints(client, workspaceId, masterVersion, markdown, guidelineVersion),
    masterVersion ? resolveApplied(client, workspaceId) : Promise.resolve(null),
  ])

  const visualIdentity = (brandIdentity?.visualIdentity ?? null) as VisualIdentity | null
  const definitive = await resolveDefinitiveVersion(client, workspaceId)
  const definitiveVersionId = definitive?.id ?? null

  return {
    workspaceId,
    workspaceName: params.workspaceName,
    live: params.live,

    // AE7 — the logo the Look chapter and the printed cover render, from this one place. ENG-2131: the
    // uploaded logo (what the ads use, our stored copy) when there is one, else the website read's.
    logoUrl: uploadedLogo.signedUrl ?? visualIdentity?.website_signal?.logoUrl ?? null,
    contentLanguages: workspace?.content_languages ?? null,
    contentLanguage: workspace?.content_language ?? null,
    productBrand: isProductBrandOrigin(workspace?.origin),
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
            // `is_definitive` is a COLUMN on `lens_versions`, and `getCurrentLensVersion` does not
            // select it — reading it off `json_payload` was always `undefined`, so the Definitive
            // badge never rendered in the Book even for a promoted, live client. The promoted
            // version is what the resolver answers, which is the same fact the onboard page uses.
            isDefinitive: definitiveVersionId !== null && definitiveVersionId === masterVersion.versionId,
            definitiveVersionNumber: definitive?.versionNumber ?? null,
          }
        : null,
    guidelineVersion: (guidelineVersion as EditorialGuidelineVersion | null) ?? null,
    rulesReview,
    writerConstraints: constraints,
    appliedConstraints: applied,

    visualIdentity,
    colorOverrides: brandIdentity?.colorOverrides ?? null,
    hasUploadedLogo,
  }
}

/** The master version's guide text. A version without it is not a voice guide (Book and status agree). */
function voiceGuideMarkdown(version: { jsonPayload: unknown } | null): string | null {
  return version ? getMasterLensMarkdown({ lens_type: 'master', json_payload: version.jsonPayload }) : null
}

/**
 * ENG-2187 — the Brand Setup overview's four-part status without the rest of the Book (no guide
 * text, writing limits or compliance), for callers that list many brands at once (`list_workspaces`).
 * Same reads and the same `deriveBrandSetupStatus` as the Brand screen, so the two cannot disagree.
 * The narrator only changes the Identity card's wording, never its state, so it is not read here.
 *
 * `service` must be a service-role client (the styles table has no user grants).
 */
export async function loadBrandSetupStatus(
  service: SupabaseClient,
  params: { workspaceId: string; live: boolean },
): Promise<BrandSetupStatus> {
  const { workspaceId } = params
  const [workspace, masterVersion, definitive, rulesReview, brandIdentity, uploadedLogo, videoStyles] =
    await Promise.all([
      readWorkspace(service, workspaceId).catch(() => null),
      getCurrentLensVersion(service, { workspaceId, lensType: 'master' }).catch(() => null),
      resolveDefinitiveVersion(service, workspaceId),
      resolveRulesReviewState(service, workspaceId),
      loadBrandIdentity(workspaceId, service, { suppressGuidelineApprovalAlert: true }).catch(() => null),
      usableLogoAsset(service, workspaceId, { sign: false }),
      loadVideoStyleNames(service, workspaceId),
    ])
  const visualIdentity = (brandIdentity?.visualIdentity ?? null) as VisualIdentity | null
  return deriveBrandSetupStatus({
    live: params.live,
    // The Book's rule: a version with no guide text is no voice guide.
    masterLens: masterVersion && voiceGuideMarkdown(masterVersion)
      ? {
          versionNumber: masterVersion.versionNumber,
          isDefinitive: definitive?.id === masterVersion.versionId,
          definitiveVersionNumber: definitive?.versionNumber ?? null,
        }
      : null,
    rulesReview,
    visualIdentity,
    // Only whether there is a logo matters to the status; an uploaded one counts through hasUploadedLogo.
    logoUrl: visualIdentity?.website_signal?.logoUrl ?? null,
    websiteUrl: workspace?.website_url ?? null,
    colorOverrides: brandIdentity?.colorOverrides ?? null,
    hasUploadedLogo: uploadedLogo.present,
    sound: null,
    styles: brandStylesSummary(videoStyles, visualIdentity),
  })
}

/**
 * ENG-634 — the logo Brand Sources uploads (`kind = logo`), which is not
 * `visual_identity.website_signal.logoUrl`. Same filter the carousel mark loader uses.
 *
 * ENG-2131 — and a link to show it: our own stored copy, signed for this page view (the bucket is
 * private, so no lasting link is ever saved). A logo set from chat is shown this way, never by the
 * link the person pasted.
 */
export async function usableLogoAsset(
  client: SupabaseClient,
  workspaceId: string,
  opts: { sign?: boolean } = {},
): Promise<{ present: boolean; signedUrl: string | null }> {
  try {
    const { data } = await client
      .from('brand_kit_assets')
      .select('id, storage_path')
      .eq('client_workspace_id', workspaceId)
      .eq('kind', 'logo')
      .or('is_usable.is.null,is_usable.eq.true')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    const row = data as { id?: string; storage_path?: string | null } | null
    if (!row?.id) return { present: false, signedUrl: null }
    if (!row.storage_path || opts.sign === false) return { present: true, signedUrl: null }
    const signed = await client.storage.from(BRAND_KIT_BUCKET).createSignedUrl(row.storage_path, LOGO_LINK_SECONDS)
    return { present: true, signedUrl: signed.error ? null : signed.data?.signedUrl ?? null }
  } catch {
    return { present: false, signedUrl: null }
  }
}

/** Long enough for a printed Brand Book; the page signs again on every load. */
const LOGO_LINK_SECONDS = 60 * 60

interface WorkspaceRow {
  content_language: string | null
  content_languages: string[] | null
  website_url: string | null
  origin?: string | null
}

async function readWorkspace(
  client: SupabaseClient,
  workspaceId: string,
): Promise<WorkspaceRow | null> {
  const { data } = await client
    .from('client_workspaces')
    .select('content_language, content_languages, website_url, origin')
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
  void workspaceId
  const statedLimits = guidelineVersion
    ? countableLimitsFromGuideline(
        (guidelineVersion as { rendered_markdown?: string | null }).rendered_markdown ?? '',
      )
    : null
  const suggestion = prefillFromExtraction(
    markdown ? deriveConstraintsFromLens(markdown) : null,
    statedLimits,
  )

  // No lens yet is not a failed read: there is genuinely nothing confirmed, and the card should
  // show the suggestion.
  if (!masterVersion) {
    return { ok: true, confirmed: null, suggestion, suggestedFields: [] }
  }

  let read: Awaited<ReturnType<typeof loadConfirmedConstraints>>
  try {
    read = await loadConfirmedConstraints(client, masterVersion.versionId)
  } catch {
    return { ok: false }
  }
  // `read_failed` is NOT "unconfirmed". Folding it in would offer an overwrite over a read that did
  // not complete — the defect `lens-writer-constraints.ts` spells out at length.
  if (read.status === 'read_failed') return { ok: false }

  return {
    ok: true,
    confirmed: read.status === 'confirmed' ? read.constraints : null,
    suggestion,
    suggestedFields: [],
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

/**
 * Which Master Lens version is promoted, or null when none is (or the read failed).
 *
 * Never throws and never guesses: `null` renders no Definitive badge, which is the safe direction —
 * claiming a draft is the live voice is worse than omitting a badge. The version number rides
 * along so a held draft can say which version the writer is still on.
 */
async function resolveDefinitiveVersion(
  client: SupabaseClient,
  workspaceId: string,
): Promise<{ id: string; versionNumber: number | null } | null> {
  try {
    const lensRef = await findWorkspaceMasterLensId(client, workspaceId)
    if (!lensRef.ok || !lensRef.lensId) return null
    const resolution = await resolveApprovedLensVersion(client, lensRef.lensId)
    if (resolution.outcome !== 'definitive' || !resolution.version.id) return null
    return {
      id: resolution.version.id,
      versionNumber:
        typeof resolution.version.version_number === 'number' ? resolution.version.version_number : null,
    }
  } catch {
    return null
  }
}
