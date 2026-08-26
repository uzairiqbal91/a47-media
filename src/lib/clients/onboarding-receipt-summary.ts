import type { SupabaseClient } from '@supabase/supabase-js'

import { getCurrentLensVersion, getMasterLensMarkdown } from './lens-persistence'
import { getCurrentGuidelineVersion } from './editorial-guideline-persistence'
import { getCurrentInterview } from './interview-persistence'
import { loadComplianceConfig } from './compliance-config'
import { prefillFromExtraction, resolveWriterConstraints } from './lens-writer-constraints'
import { deriveConstraintsFromLens } from '@/lib/lens/writer-constraints'
import { countableLimitsFromGuideline } from './guideline-countable-limits'
import { resolveApprovedLensVersion, findWorkspaceMasterLensId } from '@/lib/lens/approved-lens'
import { CONTENT_LANGUAGE_NAMES } from '@/lib/i18n/content-languages'
import { INTERVIEW_SECTION_KEYS } from './interview-sections'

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

  const masterLensMarkdown = masterLens
    ? getMasterLensMarkdown({ lens_type: 'master', json_payload: masterLens.jsonPayload })
    : null

  items.push({
    label: 'Their voice',
    value: masterLensMarkdown ? summariseVoice(masterLensMarkdown) : 'Not built yet.',
  })

  items.push({
    label: 'Their rules',
    value: guideline
      ? 'Written, and the writer is already using them. Applying records that you have read them.'
      : 'Not written yet.',
  })

  items.push({
    label: 'Writing limits',
    value: await summariseWritingLimits(client, workspaceId, masterLensMarkdown, guideline),
  })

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

/**
 * The writing limits — and, before anyone has agreed to them, THE NUMBERS THE CLICK WILL AGREE TO.
 *
 * ─── Why the suggestion is on the receipt at all ───
 *
 * The receipt's apply writes a writing-limits attestation under the clicker's name (R16). Those
 * values are derived from a regex over the lens, which this codebase documents as wrong on 24 of 45
 * realistic lines — and enforcement is live on every workspace. Asking someone to vouch for numbers
 * the screen never showed them is exactly the "never hold a client to a rule it never agreed to"
 * failure, with a human's name attached to it.
 *
 * So the pre-agreement line states the numbers, and says plainly that applying agrees to them. An
 * operator who disagrees can change them in the writing-limits card before clicking.
 */
async function summariseWritingLimits(
  client: SupabaseClient,
  workspaceId: string,
  masterLensMarkdown: string | null,
  guideline: unknown,
): Promise<string> {
  try {
    const lensRef = await findWorkspaceMasterLensId(client, workspaceId)
    if (!lensRef.ok || !lensRef.lensId) return 'Not set — house defaults, which forbid nothing.'
    const resolution = await resolveApprovedLensVersion(client, lensRef.lensId)
    const version =
      resolution.outcome === 'definitive' || resolution.outcome === 'newest_current'
        ? resolution.version
        : null

    if (version) {
      const resolved = resolveWriterConstraints(version)
      if (resolved.provenance === 'confirmed') {
        const band = resolved.articleLength
        const length = band ? `${band.min}–${band.max} words` : 'no stated length'
        return `${length}, sentences up to ${resolved.constraints.maxSentenceWords} words, paragraphs up to ${resolved.constraints.maxParagraphSentences} sentences.`
      }
    }

    return proposedLimits(masterLensMarkdown, guideline)
  } catch {
    return 'We could not read the writing limits just now.'
  }
}

/** What applying would record. The same derivation the receipt route performs on the click. */
function proposedLimits(masterLensMarkdown: string | null, guideline: unknown): string {
  if (!masterLensMarkdown) return 'Not agreed yet — house defaults, which forbid nothing.'

  const statedLimits = guideline
    ? countableLimitsFromGuideline(
        (guideline as { rendered_markdown?: string | null }).rendered_markdown ?? '',
      )
    : null
  const values = prefillFromExtraction(deriveConstraintsFromLens(masterLensMarkdown), statedLimits)

  const band =
    values.articleMinWords != null && values.articleMaxWords != null
      ? `${values.articleMinWords}–${values.articleMaxWords} words`
      : 'no stated length'
  const bans = [
    values.forbidBodyQuestions ? 'no questions in the body' : null,
    values.forbidBodyExclamations ? 'no exclamations' : null,
  ].filter(Boolean)

  return (
    `Applying agrees to: ${band}, sentences up to ${values.maxSentenceWords} words, `
    + `paragraphs up to ${values.maxParagraphSentences} sentences`
    + (bans.length ? `, ${bans.join(', ')}` : '')
    + '. Change them in the writing-limits card first if any of that is wrong.'
  )
}

function summariseLanguages(menu: string[] | null, main: string | null): string {
  if (!menu || menu.length === 0) return 'Not set — no language is stated to the writer.'
  const names = menu.map((code) => CONTENT_LANGUAGE_NAMES[code] ?? code)
  const mainName = main ? (CONTENT_LANGUAGE_NAMES[main] ?? main) : null
  if (names.length === 1) return `${names[0]} only.`
  return `${names.join(', ')}${mainName ? ` — ${mainName} for anything written automatically` : ''}.`
}

/**
 * How many of the SIX sections have an answer.
 *
 * Filtered on the section list, not on `Object.values`: `captured_answers` also holds
 * `additional_notes` (and anything else a caller writes), so counting every string key read
 * "6 of 6" with five sections and a note filled — and "7 of 6" with all six. The board's transcript
 * row already does this correctly; this is the same list.
 */
function interviewAnswerCount(
  interview: { captured_answers?: Record<string, unknown> | null } | null,
): number {
  const answers = (interview?.captured_answers ?? {}) as Record<string, unknown>
  return INTERVIEW_SECTION_KEYS.filter(
    (key) => typeof answers[key] === 'string' && (answers[key] as string).trim().length > 0,
  ).length
}
