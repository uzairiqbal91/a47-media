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
import { INTERVIEW_SECTION_KEYS, filledInterviewSections } from './interview-sections'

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
  const [workspace, masterLens, guideline, interview, compliance, websiteRun] = await Promise.all([
    readWorkspace(client, workspaceId),
    getCurrentLensVersion(client, { workspaceId, lensType: 'master' }).catch(() => null),
    getCurrentGuidelineVersion(client, { workspaceId }).catch(() => null),
    getCurrentInterview(client, workspaceId).catch(() => null),
    loadComplianceConfig(client, workspaceId).catch(() => null),
    readLatestWebsiteRun(client, workspaceId).catch(() => null),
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
    value: summariseWebsite(workspace, websiteRun),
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
  skipped_brand_sources: string[] | null
}

async function readWorkspace(
  client: SupabaseClient,
  workspaceId: string,
): Promise<WorkspaceRow | null> {
  const { data } = await client
    .from('client_workspaces')
    .select('content_language, content_languages, website_url, skipped_brand_sources')
    .eq('id', workspaceId)
    .maybeSingle()
  return (data as WorkspaceRow | null) ?? null
}

async function readLatestWebsiteRun(
  client: SupabaseClient,
  workspaceId: string,
): Promise<{ status: string } | null> {
  const { data, error } = await client
    .from('brand_kit_ingest_runs')
    .select('status')
    .eq('client_workspace_id', workspaceId)
    .eq('source_type', 'website')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) throw new Error(`brand_kit_ingest_runs read failed: ${error.message}`)
  return (data as { status: string } | null) ?? null
}

/**
 * Whether their website was actually read — asked of the RUN, not of the column.
 *
 * This line used to say "<url> — read for colours, typefaces and logo." whenever a URL was on file,
 * which asserted a read from the mere presence of an address. It was wrong in three ordinary
 * states: a read that failed, a read nothing ever started, and a source the operator skipped. The
 * client whose LinkedIn URL could not be fetched at all got a receipt telling them we had read
 * their colours and typefaces off it.
 *
 * The receipt is the last screen before someone repeats these lines to the client out loud, so a
 * line here that overstates what we did is the most expensive kind of wrong in this codebase.
 */
function summariseWebsite(
  workspace: WorkspaceRow | null,
  run: { status: string } | null,
): string {
  const url = workspace?.website_url?.trim()
  if (!url) return 'None given. Nothing was read.'

  if ((workspace?.skipped_brand_sources ?? []).includes('website')) {
    return `${url} — skipped, so nothing was read from it.`
  }
  // `partial` is a finished read that copied some images and not others; the colours and typefaces
  // it exists for are already stored. The board treats it as done for the same reason.
  if (run?.status === 'completed' || run?.status === 'partial') {
    return `${url} — read for colours, typefaces and logo.`
  }
  if (run?.status === 'failed') {
    return `${url} — we could not read it, so nothing was taken from it.`
  }
  if (run) return `${url} — still being read.`
  return `${url} — on file, but nothing has read it yet.`
}

/**
 * The one sentence that says what this client's voice IS.
 *
 * Not a word count and not a version: an operator reading "1,842 words, version 3" learns nothing
 * they could repeat to the client. What the document SAYS is the thing worth checking at a glance.
 *
 * ─── What this used to render ───
 *
 * "the first line that is not a heading and does not start with `*`". Every Master Lens this
 * generator has ever produced opens with a `> **Card Summary**` blockquote, so that predicate
 * matched the words "Card Summary" — for EVERY client, on every receipt, since the receipt shipped.
 * Ten of ten stored lenses were checked; ten of ten rendered it.
 *
 * The card is not noise to be skipped past, though. It carries a `**Summary:**` field written for
 * exactly this purpose — one sentence describing the voice — and all ten stored lenses have one. So
 * the card is READ rather than stepped over, and the fallback below is what handles a lens that
 * does not have one.
 */
function summariseVoice(markdown: string | null): string {
  if (!markdown) return 'Built, but we could not read it back.'

  const summaryField = markdown.match(/\*\*Summary:?\*\*:?\s*(.+)/i)?.[1]
  const chosen = clean(summaryField ?? '') || firstProseLine(markdown)
  if (!chosen) return 'Built.'
  return chosen.length > 220 ? `${chosen.slice(0, 217)}…` : chosen
}

/**
 * The first line carrying actual prose, with its markdown taken off.
 *
 * Blockquote markers and list bullets are stripped BEFORE the line is judged, because the old
 * predicate's whole failure was judging `> **Card Summary**` on its first character. A line that is
 * only a label — "Card Summary", "Tone:" with nothing after it — is not prose and is skipped.
 */
function firstProseLine(markdown: string): string | null {
  for (const raw of markdown.split('\n')) {
    const line = clean(raw)
    if (!line) continue
    // A bare label, with or without its colon. Never a sentence to show a client.
    if (/^[\w &'-]{1,40}:?$/.test(line) && !line.includes('.')) continue
    return line
  }
  return null
}

/**
 * Strip the markdown a receipt must never show: blockquote markers, list bullets, headings,
 * emphasis, inline code, and link syntax (keeping the link's text).
 */
function clean(raw: string): string {
  let line = raw.trim()
  if (/^(\||---|===|<!--)/.test(line)) return ''
  // Repeated because a nested quote or a bullet inside a quote is one line with two markers.
  let previous: string
  do {
    previous = line
    line = line.replace(/^>+\s*/, '').replace(/^[-*+]\s+/, '').replace(/^\d+[.)]\s+/, '').trim()
  } while (line !== previous)
  if (line.startsWith('#')) return ''
  return line
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/`([^`]*)`/g, '$1')
    .trim()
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
  // ENG-485 — the shared predicate, so this count cannot disagree with the board's or the gate's.
  return filledInterviewSections(answers).length
}
