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
  /**
   * The CARD's three-way state, not the row.
   *
   * `{ ok: false }` is a real arm and must survive: the card's write is an unconditional UPDATE, so
   * rendering a failed read as "nobody has confirmed" offers a button that overwrites a real
   * record's name, note and timestamp. The onboarding page has carried this shape since U9a for
   * exactly that reason; collapsing it here would reopen the defect on the other surface.
   */
  clientConfirmation:
    | { ok: true; confirmation: Awaited<ReturnType<typeof loadClientConfirmation>> }
    | { ok: false }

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

  const [clientConfirmation, constraints, applied] = await Promise.all([
    readClientConfirmation(client, workspaceId, masterVersion !== null),
    loadBookConstraints(client, workspaceId, masterVersion, markdown, guidelineVersion),
    masterVersion ? resolveApplied(client, workspaceId) : Promise.resolve(null),
  ])

  const visualIdentity = (brandIdentity?.visualIdentity ?? null) as VisualIdentity | null
  const definitiveVersionId = await resolveDefinitiveVersionId(client, workspaceId)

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
            // `is_definitive` is a COLUMN on `lens_versions`, and `getCurrentLensVersion` does not
            // select it — reading it off `json_payload` was always `undefined`, so the Definitive
            // badge never rendered in the Book even for a promoted, live client. The promoted
            // version is what the resolver answers, which is the same fact the onboard page uses.
            isDefinitive: definitiveVersionId !== null && definitiveVersionId === masterVersion.versionId,
          }
        : null,
    clientConfirmation,

    guidelineVersion: (guidelineVersion as EditorialGuidelineVersion | null) ?? null,
    rulesReview,
    writerConstraints: constraints,
    appliedConstraints: applied,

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
 * The client's sign-off, keeping "we could not read it" apart from "nobody has signed off".
 *
 * The card's write is an unconditional UPDATE: presenting a failed read as an absent confirmation
 * offers a button that silently replaces a real record's name, note and timestamp.
 */
async function readClientConfirmation(
  client: SupabaseClient,
  workspaceId: string,
  hasMasterLens: boolean,
): Promise<BrandBookData['clientConfirmation']> {
  if (!hasMasterLens) return { ok: true, confirmation: null }
  try {
    return { ok: true, confirmation: await loadClientConfirmation(client, workspaceId) }
  } catch {
    return { ok: false }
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
 * claiming a draft is the live voice is worse than omitting a badge.
 */
async function resolveDefinitiveVersionId(
  client: SupabaseClient,
  workspaceId: string,
): Promise<string | null> {
  try {
    const lensRef = await findWorkspaceMasterLensId(client, workspaceId)
    if (!lensRef.ok || !lensRef.lensId) return null
    const resolution = await resolveApprovedLensVersion(client, lensRef.lensId)
    return resolution.outcome === 'definitive' ? (resolution.version.id ?? null) : null
  } catch {
    return null
  }
}
