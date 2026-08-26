import type { SupabaseClient } from '@supabase/supabase-js'

import { getCurrentLensVersion, getMasterLensMarkdown } from './lens-persistence'
import { getCurrentGuidelineVersion } from './editorial-guideline-persistence'
import { getCurrentInterview } from './interview-persistence'
import { loadComplianceConfig } from './compliance-config'
import { resolveWriterConstraints } from './lens-writer-constraints'
import { resolveApprovedLensVersion, findWorkspaceMasterLensId } from '@/lib/lens/approved-lens'
import { CONTENT_LANGUAGE_NAMES } from '@/lib/i18n/content-languages'

/**
 * ENG-421 U7 (R18, R20) — what the receipt says A47 knows about a client.
 *
 * ─── The rule every line obeys ───
 *
 * "Readable without opening any tool." So: no version numbers, no ids, no section references, no
 * "Definitive". Each line is one fact, phrased the way the operator would say it out loud to the
 * client — because the next thing that happens after this screen is exactly that conversation.
 *
 * ─── Absence is a line too ───
 *
 * A client with no website, no confirmed writing limits, or no regulator gets a line SAYING so.
 * Omitting the row would make the receipt look complete for a client who is missing something, and
 * the receipt's whole job is to be the last place that could have caught it.
 */

export interface ReceiptSummaryItem {
  label: string
  value: string
}

export async function buildReceiptSummary(
  client: SupabaseClient,
  workspaceId: string,
): Promise<ReceiptSummaryItem[]> {
  const [workspace, masterLens, guideline, interview, compliance] = await Promise.all([
    readWorkspace(client, workspaceId),
    getCurrentLensVersion(client, { workspaceId, lensType: 'master' }).catch(() => null),
    getCurrentGuidelineVersion(client, { workspaceId }).catch(() => null),
    getCurrentInterview(client, workspaceId).catch(() => null),
    loadComplianceConfig(client, workspaceId).catch(() => null),
  ])

  const items: ReceiptSummaryItem[] = []

  items.push({
    label: 'Their voice',
    value: masterLens
      ? summariseVoice(getMasterLensMarkdown(masterLens.jsonPayload as never))
      : 'Not built yet.',
  })

  items.push({
    label: 'Their rules',
    value: guideline
      ? 'Written, and the writer is already using them. Applying records that you have read them.'
      : 'Not written yet.',
  })

  items.push({ label: 'Writing limits', value: await summariseWritingLimits(client, workspaceId) })

  items.push({
    label: 'Languages',
    value: summariseLanguages(workspace?.content_languages ?? null, workspace?.content_language ?? null),
  })

  items.push({
    label: 'Their website',
    value: workspace?.website_url
      ? `${workspace.website_url} — read for colours, typefaces and logo.`
      : 'None given. Nothing was read.',
  })

  items.push({
    label: 'Regulator',
    value: compliance?.jurisdiction
      ? `${compliance.jurisdictionDisplay?.countryName ?? ''} ${compliance.regulator ?? compliance.jurisdiction}`.trim()
        + (compliance.approvers.length === 0
          ? ' — WARNING: nobody is appointed to approve their work, so nothing can be published.'
          : '')
      : 'Not regulated.',
  })

  items.push({
    label: 'The interview',
    value: interview?.interview_date
      ? `Held ${new Date(interview.interview_date).toLocaleDateString()}, and every answer is on file.`
      : interviewAnswerCount(interview) > 0
        ? `${interviewAnswerCount(interview)} of 6 sections answered.`
        : 'No answers on file.',
  })

  return items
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
 * The first meaningful sentence of the voice guide.
 *
 * Not a word count and not a version: an operator reading "1,842 words, version 3" learns nothing
 * they could repeat to the client. The opening sentence of the Brand Voice section is what the
 * document actually SAYS, which is the thing worth checking at a glance.
 */
function summariseVoice(markdown: string | null): string {
  if (!markdown) return 'Built, but we could not read it back.'
  const firstProse = markdown
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !line.startsWith('#') && !line.startsWith('*'))
  if (!firstProse) return 'Built.'
  return firstProse.length > 220 ? `${firstProse.slice(0, 217)}…` : firstProse
}

async function summariseWritingLimits(
  client: SupabaseClient,
  workspaceId: string,
): Promise<string> {
  try {
    const lensRef = await findWorkspaceMasterLensId(client, workspaceId)
    if (!lensRef.ok || !lensRef.lensId) return 'Not set — house defaults, which forbid nothing.'
    const resolution = await resolveApprovedLensVersion(client, lensRef.lensId)
    const version =
      resolution.outcome === 'definitive' || resolution.outcome === 'newest_current'
        ? resolution.version
        : null
    if (!version) {
      // Before promotion there is no in-force version, so the honest answer is what WILL be in
      // force, which is the house default.
      return 'Not agreed yet — house defaults, which forbid nothing.'
    }

    const resolved = resolveWriterConstraints(version)
    if (resolved.provenance !== 'confirmed') {
      return 'Not agreed yet — house defaults, which forbid nothing.'
    }
    const band = resolved.articleLength
    const length = band ? `${band.min}–${band.max} words` : 'no stated length'
    return `${length}, sentences up to ${resolved.constraints.maxSentenceWords} words, paragraphs up to ${resolved.constraints.maxParagraphSentences} sentences.`
  } catch {
    return 'We could not read the writing limits just now.'
  }
}

function summariseLanguages(menu: string[] | null, main: string | null): string {
  if (!menu || menu.length === 0) return 'Not set — no language is stated to the writer.'
  const names = menu.map((code) => CONTENT_LANGUAGE_NAMES[code] ?? code)
  const mainName = main ? (CONTENT_LANGUAGE_NAMES[main] ?? main) : null
  if (names.length === 1) return `${names[0]} only.`
  return `${names.join(', ')}${mainName ? ` — ${mainName} for anything written automatically` : ''}.`
}

function interviewAnswerCount(
  interview: { captured_answers?: Record<string, unknown> | null } | null,
): number {
  const answers = interview?.captured_answers ?? {}
  return Object.values(answers).filter(
    (v) => typeof v === 'string' && v.trim().length > 0,
  ).length
}
